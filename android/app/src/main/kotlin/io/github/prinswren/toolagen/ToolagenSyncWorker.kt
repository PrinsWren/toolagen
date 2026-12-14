package io.github.prinswren.toolagen

import android.content.Context
import androidx.work.Worker
import androidx.work.WorkerParameters
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.time.Instant
import java.time.ZoneOffset
import java.util.Locale
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

class ToolagenSyncWorker(
    appContext: Context,
    params: WorkerParameters
) : Worker(appContext, params) {

    companion object {
        private const val API_BASE = "https://api2.warera.io/trpc"
        private const val HOUR_MS = 3_600_000L
        private const val MIN_ATTACK_HP = 10.0
    }

    override fun doWork(): Result {
        val cfg = AlertStorage.getConfig(applicationContext) ?: return Result.success()
        val userId = cfg.optString("userId", "").trim()
        if (userId.isEmpty()) return Result.success()

        val apiKey = cfg.optString("apiKey", "").trim()
        val edging = cfg.optJSONObject("edging")
        val bounty = cfg.optJSONObject("bounty")
        val muHelper = cfg.optJSONObject("muHelper")

        val wantEdgingFull = edging?.optBoolean("full", false) == true
        val wantEdgingBuff = edging?.optBoolean("buff", false) == true
        val wantBounty = bounty?.optBoolean("enabled", false) == true
        val wantMuHelper = muHelper?.optBoolean("enabled", false) == true && apiKey.isNotEmpty()
        if (!wantEdgingFull && !wantEdgingBuff && !wantBounty && !wantMuHelper) return Result.success()

        val userRes = trpcGet("user.getUserById", JSONObject().put("userId", userId), apiKey)
        val user = userRes.data as? JSONObject
        if (user == null) {
            return if (userRes.retryable) Result.retry() else Result.success()
        }

        val nowMs = System.currentTimeMillis()
        val username = user.optString("username", cfg.optString("username", "Player"))
        val muId = user.optString("mu", "")
        val countryId = user.optString("country", "")

        val skills = user.optJSONObject("skills")
        val health = skills?.optJSONObject("health")
        val hunger = skills?.optJSONObject("hunger")
        val attack = skills?.optJSONObject("attack")

        val hpMax = max(1.0, optDouble(health, "total", optDouble(health, "value", 50.0)))
        val hpCur = optDouble(health, "currentBarValue", hpMax).coerceIn(0.0, hpMax)
        val hpRegen = max(0.01, optDouble(health, "hourlyBarRegen", hpMax * 0.1))

        val foodMax = max(1.0, optDouble(hunger, "total", optDouble(hunger, "value", 4.0)))
        val foodCur = optDouble(hunger, "currentBarValue", foodMax).coerceIn(0.0, foodMax)
        val foodRegen = max(0.01, optDouble(hunger, "hourlyBarRegen", foodMax * 0.1))

        val buffsObj = user.optJSONObject("buffs")
        val buffCodes = buffsObj?.optJSONArray("buffCodes")
        val debuffCodes = buffsObj?.optJSONArray("debuffCodes")
        val buffEndAtMs = parseIsoMs(buffsObj?.optString("buffEndAt", ""))
        val debuffEndAtMs = parseIsoMs(buffsObj?.optString("debuffEndAt", ""))
        val buffsPercent = optDouble(attack, "buffsPercent", 0.0)
        val debuffsPercent = optDouble(attack, "debuffsPercent", 0.0)
        val hasBuff = buffsPercent > 0.0 ||
            ((buffCodes != null && buffCodes.length() > 0) && (buffEndAtMs == null || buffEndAtMs > nowMs)) ||
            (buffEndAtMs != null && buffEndAtMs > nowMs)
        val hasDebuff = abs(debuffsPercent) > 0.0 ||
            ((debuffCodes != null && debuffCodes.length() > 0) && (debuffEndAtMs == null || debuffEndAtMs > nowMs)) ||
            (debuffEndAtMs != null && debuffEndAtMs > nowMs)

        val storedNextRegen = cfg.optLong("nextRegenAtMs", 0L).takeIf { it > 0L }
        val nextTickMs = computeNextTickMs(nowMs, storedNextRegen)

        // 1. Evaluate & schedule Edging alerts (set-and-forget across days & buff cycles)
        if (wantEdgingFull || wantEdgingBuff) {
            val hpTicks = ticksToFull(hpCur, hpMax, hpRegen)
            val foodTicks = ticksToFull(foodCur, foodMax, foodRegen)
            val minTicks = min(hpTicks, foodTicks)
            val isAlreadyFull = minTicks == 0
            val fineTillMs = when {
                minTicks == 0 -> nowMs
                minTicks < Int.MAX_VALUE -> nextTickMs + (minTicks - 1).toLong() * HOUR_MS
                else -> null
            }

            if (wantEdgingFull) {
                val fullCycleKey = "$userId:full"
                if (isAlreadyFull || (fineTillMs != null && fineTillMs - nowMs <= HOUR_MS)) {
                    AlertScheduler.cancelAlarm(applicationContext, AlertScheduler.REQ_FULL)
                    if (AlertStorage.getFiredFull(applicationContext) != fullCycleKey) {
                        AlertStorage.setFiredFull(applicationContext, fullCycleKey)
                        val title = if (isAlreadyFull) "Toolagen — Bars Full!" else "Toolagen — Next Tick Will Overflow"
                        val body = if (isAlreadyFull) {
                            "$username: Health (${hpCur.toInt()}/${hpMax.toInt()}) or Food (${String.format(Locale.US, "%.1f", foodCur)}/${foodMax.toInt()}) is already full."
                        } else {
                            "$username: Next regen tick will cap your Health or Food. Spend now to avoid waste!"
                        }
                        NotificationHelper.showNotification(
                            context = applicationContext,
                            channelKey = "edging",
                            title = title,
                            body = body,
                            tag = "toolagen-edge-full"
                        )
                    }
                } else if (fineTillMs != null) {
                    // Player spent HP & Food -> automatically re-arm for the next fill cycle!
                    if (AlertStorage.getFiredFull(applicationContext) == fullCycleKey) {
                        AlertStorage.setFiredFull(applicationContext, "")
                    }
                    val alertAtMs = fineTillMs - HOUR_MS
                    if (alertAtMs > nowMs + 5_000L) {
                        AlertScheduler.scheduleAlarm(
                            context = applicationContext,
                            requestCode = AlertScheduler.REQ_FULL,
                            triggerAtMs = alertAtMs,
                            kind = "full",
                            dedupKey = fullCycleKey,
                            title = "Toolagen — Next Tick Will Overflow",
                            body = "$username: Next regen tick will cap your Health or Food. Spend now to avoid waste!"
                        )
                    }
                }
            }

            if (wantEdgingBuff) {
                if (!hasBuff) {
                    AlertScheduler.cancelAlarm(applicationContext, AlertScheduler.REQ_BUFF)
                } else {
                    val buffSessionKey = if (buffEndAtMs != null) {
                        "$userId:buff:${buffEndAtMs / 60_000L}"
                    } else {
                        "$userId:buff:${nowMs / 86_400_000L}"
                    }

                    if (AlertStorage.getFiredBuff(applicationContext) != buffSessionKey) {
                        var targetMs: Long? = if (isAlreadyFull) nowMs else fineTillMs
                        if (buffEndAtMs != null && buffEndAtMs > nowMs) {
                            val ticksBeforeEnd = floor((buffEndAtMs - nextTickMs).toDouble() / HOUR_MS.toDouble()).toLong()
                            val lastBuffTickMs = if (ticksBeforeEnd >= 0L) nextTickMs + ticksBeforeEnd * HOUR_MS else 0L
                            targetMs = if (targetMs != null) min(targetMs, lastBuffTickMs) else lastBuffTickMs
                        }

                        val tightWindowMs = 5L * 60_000L
                        val remainingAtTriggerMs = if (buffEndAtMs != null) {
                            val triggerRef = if (targetMs == null || targetMs <= nowMs) nowMs else targetMs
                            buffEndAtMs - triggerRef
                        } else {
                            Long.MAX_VALUE
                        }
                        val isTightBuff = remainingAtTriggerMs in 0L until tightWindowMs
                        val remMins = (remainingAtTriggerMs.coerceAtLeast(0L) / 60_000L)
                        val remSecs = ((remainingAtTriggerMs.coerceAtLeast(0L) % 60_000L) / 1_000L)
                        val tightTitle = if (isTightBuff) {
                            "Toolagen — Buffed Fill Tick (Be Fast!)"
                        } else {
                            "Toolagen — Buffed Fill Tick Reached!"
                        }
                        val tightBody = if (isTightBuff) {
                            "$username: Last fill tick landed — buff ends in ${remMins}m ${remSecs}s, dump hits fast!"
                        } else {
                            "$username: Your buff is active and your last fill tick has landed — dump hits now!"
                        }

                        if (targetMs == null || targetMs <= nowMs) {
                            AlertScheduler.cancelAlarm(applicationContext, AlertScheduler.REQ_BUFF)
                            AlertStorage.setFiredBuff(applicationContext, buffSessionKey)
                            NotificationHelper.showNotification(
                                context = applicationContext,
                                channelKey = "edging",
                                title = tightTitle,
                                body = tightBody,
                                tag = "toolagen-edge-buff-$buffSessionKey"
                            )
                        } else {
                            AlertScheduler.scheduleAlarm(
                                context = applicationContext,
                                requestCode = AlertScheduler.REQ_BUFF,
                                triggerAtMs = targetMs,
                                kind = "buff",
                                dedupKey = buffSessionKey,
                                title = tightTitle,
                                body = tightBody
                            )
                        }
                    }
                }
            }
        }

        // 2. Evaluate Bounty Hunter background alerts (MU contracts & ordered battle bounties)
        if (wantBounty) {
            val bountyCfg = bounty!!
            val buffOnly = bountyCfg.optBoolean("buffOnly", false)
            val readyOnly = bountyCfg.optBoolean("readyOnly", true)
            val buffOk = !buffOnly || hasBuff
            val readyOk = !readyOnly || (hpCur >= MIN_ATTACK_HP || foodCur >= 1.0)
            if (buffOk && readyOk) {
                checkBountiesAndContracts(
                    bounty = bountyCfg,
                    muId = muId,
                    countryId = countryId,
                    apiKey = apiKey,
                    nowMs = nowMs
                )
            }
        }

        // 3. Evaluate MU Helper background alerts (unhelped MU help requests with buff/debuff filters)
        if (wantMuHelper && muId.isNotEmpty()) {
            val muCfg = muHelper!!
            val selfBuffOnly = muCfg.optBoolean("selfBuffOnly", false)
            val selfNotDebuffed = muCfg.optBoolean("selfNotDebuffed", false)
            val selfBuffOk = !selfBuffOnly || hasBuff
            val selfDebuffOk = !selfNotDebuffed || !hasDebuff
            if (selfBuffOk && selfDebuffOk) {
                checkMuHelpRequests(
                    muCfg = muCfg,
                    userId = userId,
                    muId = muId,
                    apiKey = apiKey,
                    nowMs = nowMs
                )
            }
        }

        return Result.success()
    }

    private fun checkBountiesAndContracts(
        bounty: JSONObject,
        muId: String,
        countryId: String,
        apiKey: String,
        nowMs: Long
    ) {
        val wantContracts = bounty.optBoolean("contracts", true)
        val wantOrders = bounty.optBoolean("orders", true)
        if (!wantContracts && !wantOrders) return

        val battlesRaw = trpcGet(
            "battle.getBattles",
            JSONObject().put("isActive", true).put("limit", 100),
            apiKey
        ).data ?: return

        val battlesArr: JSONArray = when (battlesRaw) {
            is JSONArray -> battlesRaw
            is JSONObject -> battlesRaw.optJSONArray("items") ?: JSONArray()
            else -> JSONArray()
        }

        val battlesById = HashMap<String, JSONObject>()
        for (i in 0 until battlesArr.length()) {
            val b = battlesArr.optJSONObject(i) ?: continue
            val id = b.optString("_id", "")
            if (id.isNotEmpty()) battlesById[id] = b
        }

        val seenKeys = AlertStorage.getFiredBountyKeys(applicationContext)
        val freshAlerts = ArrayList<Triple<String, String, String>>() // key, title+body, url
        val freshMeta = ArrayList<Pair<String, String>>() // title, body

        // Check genuinely ACTIVE MU mercenary contracts using supported WarEra API endpoints
        // (mercenaryContractAuction.getPaginatedAuctions + round.getById + battleRanking.getRanking).
        // Note: WarEra's mercenaryContract.* endpoints are browser-session-only and reject X-API-Key.
        if (wantContracts && muId.isNotEmpty()) {
            val wonRaw = trpcGet(
                "mercenaryContractAuction.getPaginatedAuctions",
                JSONObject().put("status", "won").put("limit", 50),
                apiKey
            ).data as? JSONObject
            val wonItems = wonRaw?.optJSONArray("items") ?: JSONArray()
            val matchingWon = ArrayList<JSONObject>()
            for (i in 0 until wonItems.length()) {
                val c = wonItems.optJSONObject(i) ?: continue
                if (c.optString("currentWinner", "") != muId) continue
                val bid = c.optString("battle", "")
                if (!battlesById.containsKey(bid)) continue
                matchingWon.add(c)
            }

            if (matchingWon.isNotEmpty()) {
                val muObj = trpcGet("mu.getById", JSONObject().put("muId", muId), apiKey).data as? JSONObject
                val muUpdatedMs = parseIsoMs(muObj?.optString("updatedAt", "")) ?: 0L
                val muLastAnnMs = parseIsoMs(muObj?.optString("lastAnnouncementAt", "")) ?: 0L

                val roundCreatedCache = HashMap<String, Long>()
                val roundRankingCache = HashMap<String, JSONArray?>()
                val battleRankingCache = HashMap<String, JSONArray?>()

                fun getRoundCreatedMs(rid: String, knownIso: String? = null): Long {
                    if (rid.isEmpty()) return 0L
                    val knownMs = parseIsoMs(knownIso)
                    if (knownMs != null && knownMs > 0L) {
                        roundCreatedCache[rid] = knownMs
                        return knownMs
                    }
                    return roundCreatedCache[rid] ?: run {
                        val rd = trpcGet("round.getById", JSONObject().put("roundId", rid), apiKey).data as? JSONObject
                        val ms = parseIsoMs(rd?.optString("createdAt", "")) ?: 0L
                        roundCreatedCache[rid] = ms
                        ms
                    }
                }

                fun extractMuEntry(arr: JSONArray?): Pair<Double?, Long> {
                    if (arr == null) return Pair(null, 0L)
                    for (j in 0 until arr.length()) {
                        val it = arr.optJSONObject(j) ?: continue
                        if (it.optString("mu", "") == muId) {
                            return Pair(max(0.0, optDouble(it, "value", 0.0)), parseIsoMs(it.optString("createdAt", "")) ?: 0L)
                        }
                    }
                    return Pair(0.0, 0L)
                }

                fun getRoundMuStat(rid: String, side: String): Pair<Double?, Long> {
                    if (rid.isEmpty()) return Pair(null, 0L)
                    val rkKey = "$rid:$side"
                    val rkItems = if (roundRankingCache.containsKey(rkKey)) {
                        roundRankingCache[rkKey]
                    } else {
                        val rkData = trpcGet(
                            "battleRanking.getRanking",
                            JSONObject()
                                .put("roundId", rid)
                                .put("dataType", "damage")
                                .put("type", "mu")
                                .put("side", side)
                                .put("limit", 100),
                            apiKey
                        ).data as? JSONObject
                        val arr = rkData?.optJSONArray("items")
                        roundRankingCache[rkKey] = arr
                        arr
                    }
                    return extractMuEntry(rkItems)
                }

                fun getBattleMuStat(bid: String, side: String): Pair<Double?, Long> {
                    if (bid.isEmpty()) return Pair(null, 0L)
                    val rkKey = "$bid:$side"
                    val rkItems = if (battleRankingCache.containsKey(rkKey)) {
                        battleRankingCache[rkKey]
                    } else {
                        val rkData = trpcGet(
                            "battleRanking.getRanking",
                            JSONObject()
                                .put("battleId", bid)
                                .put("dataType", "damage")
                                .put("type", "mu")
                                .put("side", side)
                                .put("limit", 100),
                            apiKey
                        ).data as? JSONObject
                        val arr = rkData?.optJSONArray("items")
                        battleRankingCache[rkKey] = arr
                        arr
                    }
                    return extractMuEntry(rkItems)
                }

                for (c in matchingWon) {
                    val bid = c.optString("battle", "")
                    val battle = battlesById[bid] ?: continue
                    val cid = c.optString("_id", "")
                    val key = "contract:$cid"
                    if (cid.isEmpty() || seenKeys.contains(key)) continue

                    val forCid = c.optString("forCountry", "")
                    val defCid = battle.optJSONObject("defender")?.optString("country", "") ?: ""
                    val attCid = battle.optJSONObject("attacker")?.optString("country", "") ?: ""
                    val side = if (c.optString("forCountrySide", "") == "defender" || (forCid.isNotEmpty() && forCid == defCid && forCid != attCid)) {
                        "defender"
                    } else {
                        "attacker"
                    }

                    val curRoundObj = battle.optJSONObject("currentRound")
                    val roundsArr = battle.optJSONArray("rounds")
                    val curRoundId = curRoundObj?.optString("_id", "")?.takeIf { it.isNotEmpty() }
                        ?: battle.optString("currentRound", "").takeIf { it.isNotEmpty() && !it.startsWith("{") }
                        ?: (if (roundsArr != null && roundsArr.length() > 0) roundsArr.optString(roundsArr.length() - 1, "") else "")

                    // Round-specific contracts (c.round set) end strictly when their round ends
                    val contractRoundId = if (c.isNull("round")) "" else c.optString("round", "")
                    if (contractRoundId.isNotEmpty() && curRoundId.isNotEmpty() && contractRoundId != curRoundId) {
                        continue
                    }

                    val roundCreatedMs = getRoundCreatedMs(curRoundId, curRoundObj?.optString("createdAt", ""))
                    val settledAtMs = parseIsoMs(c.optString("expiresAt", ""))
                        ?: parseIsoMs(c.optString("updatedAt", ""))
                        ?: parseIsoMs(c.optString("createdAt", ""))
                        ?: 0L
                    val isBattleWide = contractRoundId.isEmpty()
                    val carriedOver = isBattleWide && roundCreatedMs > 0L && settledAtMs > 0L && settledAtMs < roundCreatedMs

                    val minDmg = optDouble(c, "minimumDamage", 0.0)
                    val roundStat = getRoundMuStat(curRoundId, side)
                    val battleStat = if (isBattleWide) getBattleMuStat(bid, side) else Pair(null, 0L)

                    var eligibleDmg = roundStat.first
                    var earliestHitMs = roundStat.second
                    if (carriedOver) {
                        val roundIds = ArrayList<String>()
                        if (roundsArr != null) {
                            for (rIdx in 0 until roundsArr.length()) {
                                val rid = roundsArr.optString(rIdx, "")
                                if (rid.isNotEmpty()) roundIds.add(rid)
                            }
                        }
                        if (roundIds.size <= 2) {
                            eligibleDmg = battleStat.first
                            earliestHitMs = battleStat.second
                        } else {
                            var settleIdx = 0
                            for (rIdx in 0 until roundIds.size - 1) {
                                val rMs = getRoundCreatedMs(roundIds[rIdx])
                                if (rMs > 0L && rMs <= settledAtMs) settleIdx = rIdx
                            }
                            if (settleIdx == 0) {
                                eligibleDmg = battleStat.first
                                earliestHitMs = battleStat.second
                            } else {
                                var sum = 0.0
                                var minCreated = 0L
                                var allOk = true
                                for (rIdx in settleIdx until roundIds.size) {
                                    val st = if (rIdx == roundIds.size - 1) roundStat else getRoundMuStat(roundIds[rIdx], side)
                                    val dVal = st.first
                                    if (dVal == null) {
                                        allOk = false
                                        break
                                    }
                                    sum += dVal
                                    if (st.second > 0L && (minCreated == 0L || st.second < minCreated)) {
                                        minCreated = st.second
                                    }
                                }
                                eligibleDmg = if (allOk) sum else battleStat.first
                                earliestHitMs = if (allOk) minCreated else battleStat.second
                            }
                        }
                    }

                    var verifiedUnfulfilled = false
                    if (minDmg > 0.0 && eligibleDmg != null) {
                        if (eligibleDmg < minDmg) {
                            verifiedUnfulfilled = true
                        } else if (earliestHitMs > 0L && settledAtMs > 0L && earliestHitMs >= settledAtMs - 15_000L) {
                            // MU started hitting after settle and reached minimumDamage -> provably fulfilled
                            continue
                        }
                    }

                    if (!verifiedUnfulfilled && muUpdatedMs > 0L && settledAtMs > 0L && muUpdatedMs < settledAtMs) {
                        // MU document untouched since settle -> reputation cannot have been credited yet
                        verifiedUnfulfilled = true
                    }

                    if (!verifiedUnfulfilled) {
                        val isCronTouch = isHourlyMuCronMs(muUpdatedMs)
                        val isAnnTouch = muLastAnnMs > 0L && abs(muUpdatedMs - muLastAnnMs) <= 5_000L
                        if (
                            minDmg > 0.0 &&
                            eligibleDmg != null &&
                            eligibleDmg >= minDmg &&
                            muUpdatedMs > 0L &&
                            settledAtMs > 0L &&
                            muUpdatedMs >= settledAtMs + 5_000L &&
                            !isCronTouch &&
                            !isAnnTouch
                        ) {
                            continue
                        }
                        if (carriedOver && (minDmg <= 0.0 || eligibleDmg == null || eligibleDmg >= minDmg)) {
                            continue
                        }
                        if (settledAtMs <= 0L || nowMs - settledAtMs > 10 * 60_000L) {
                            continue
                        }
                    }

                    val perK = optDouble(c, "moneyPer1kDamages", optDouble(c, "currentPerK", optDouble(c, "initialPerK", 0.0)))
                    val payout = optDouble(c, "moneyPool", optDouble(c, "currentPayout", optDouble(c, "budget", 0.0)))
                    val url = "https://app.warera.io/battle/$bid"
                    freshAlerts.add(Triple(key, url, side))
                    freshMeta.add(
                        Pair(
                            "Toolagen — MU Contract Live!",
                            "Your MU has an active contract (${String.format(Locale.US, "%.3f", perK)} cc/1k · Pool ${String.format(Locale.US, "%.1f", payout)} cc). Tap to open battle."
                        )
                    )
                }
            }
        }

        // Check live bounties on MU/Country ordered battles
        if (wantOrders && (muId.isNotEmpty() || countryId.isNotEmpty())) {
            for (b in battlesById.values) {
                val bid = b.optString("_id", "")
                if (bid.isEmpty()) continue
                for (side in listOf("attacker", "defender")) {
                    val sObj = b.optJSONObject(side) ?: continue
                    val moneyPool = optDouble(sObj, "moneyPool", 0.0)
                    val perK = optDouble(sObj, "moneyPer1kDamages", 0.0)
                    if (moneyPool <= 0.0 || perK <= 0.0) continue

                    val hasMuOrder = muId.isNotEmpty() && jsonArrayContains(sObj.optJSONArray("muOrders"), muId)
                    val hasCountryOrder = countryId.isNotEmpty() && jsonArrayContains(sObj.optJSONArray("countryOrders"), countryId)
                    if (!hasMuOrder && !hasCountryOrder) continue

                    val effectiveAtMs = parseIsoMs(sObj.optString("bountyEffectiveAt", "")) ?: 0L
                    if (effectiveAtMs > nowMs) continue

                    val key = "bounty:$bid:$side:$effectiveAtMs"
                    if (seenKeys.contains(key)) continue

                    val orderTag = if (hasMuOrder) "MU Order" else "Country Order"
                    val url = "https://app.warera.io/battle/$bid"
                    freshAlerts.add(Triple(key, url, side))
                    freshMeta.add(
                        Pair(
                            "Toolagen — Bounty Live (${String.format(Locale.US, "%.3f", perK)} cc/1k)",
                            "$orderTag ($side) · Pool ${String.format(Locale.US, "%.1f", moneyPool)} cc. Tap to open battle."
                        )
                    )
                }
            }
        }

        if (freshAlerts.isNotEmpty()) {
            AlertStorage.addFiredBountyKeys(applicationContext, freshAlerts.map { it.first })
            val firstAlert = freshAlerts[0]
            val firstMeta = freshMeta[0]
            val body = if (freshAlerts.size > 1) {
                "${freshAlerts.size} live MU contracts/bounties match your orders! Tap to jump in."
            } else {
                firstMeta.second
            }
            NotificationHelper.showNotification(
                context = applicationContext,
                channelKey = "bounty",
                title = firstMeta.first,
                body = body,
                tag = firstAlert.first,
                openUrl = firstAlert.second
            )
        }
    }

    private fun checkMuHelpRequests(
        muCfg: JSONObject,
        userId: String,
        muId: String,
        apiKey: String,
        nowMs: Long
    ) {
        val reqBuffOnly = muCfg.optBoolean("reqBuffOnly", false)
        val reqNotDebuffed = muCfg.optBoolean("reqNotDebuffed", false)
        val helpExpiryMs = 24L * HOUR_MS

        val res = trpcGetSingle(
            "muHelp.getManyPaginated",
            JSONObject().put("muId", muId).put("limit", 50),
            apiKey
        ).data ?: return

        val items: JSONArray = when (res) {
            is JSONArray -> res
            is JSONObject -> res.optJSONArray("items") ?: JSONArray()
            else -> JSONArray()
        }

        val seenKeys = AlertStorage.getFiredMuHelpKeys(applicationContext)
        val userCache = HashMap<String, JSONObject?>()
        val freshKeys = ArrayList<String>()
        val freshNames = ArrayList<String>()

        for (i in 0 until items.length()) {
            val item = items.optJSONObject(i) ?: continue
            val id = item.optString("_id", "")
            if (id.isEmpty()) continue
            val key = "muhelp:$id"
            if (seenKeys.contains(key)) continue

            if (item.optBoolean("isCompleted", false)) continue
            val askFor = item.optInt("askFor", 0)
            val helpedBy = item.optJSONArray("helpedBy")
            val helpedCount = helpedBy?.length() ?: 0
            val received = max(helpedCount, item.optInt("received", helpedCount))
            if (askFor > 0 && (helpedCount >= askFor || received >= askFor)) continue

            val createdAtMs = parseIsoMs(item.optString("createdAt", "")) ?: 0L
            if (createdAtMs > 0L && createdAtMs + helpExpiryMs <= nowMs) continue

            val reqUserObj = item.optJSONObject("user")
            val reqUserId = reqUserObj?.optString("_id", "")?.takeIf { it.isNotEmpty() }
                ?: item.optString("user", "")
            if (reqUserId.isEmpty() || reqUserId == userId) continue
            if (jsonArrayContains(helpedBy, userId)) continue

            var reqName = reqUserObj?.optString("username", "")?.takeIf { it.isNotEmpty() }
                ?: "MU teammate"

            if (reqBuffOnly || reqNotDebuffed || freshNames.size < 3) {
                val reqUser = userCache.getOrPut(reqUserId) {
                    trpcGet("user.getUserById", JSONObject().put("userId", reqUserId), apiKey).data as? JSONObject
                }
                if (reqUser != null) {
                    reqName = reqUser.optString("username", reqName).ifEmpty { reqName }
                    val rAttack = reqUser.optJSONObject("skills")?.optJSONObject("attack")
                    val rBuffs = reqUser.optJSONObject("buffs")
                    val rBuffCodes = rBuffs?.optJSONArray("buffCodes")
                    val rDebuffCodes = rBuffs?.optJSONArray("debuffCodes")
                    val rBuffEnd = parseIsoMs(rBuffs?.optString("buffEndAt", ""))
                    val rDebuffEnd = parseIsoMs(rBuffs?.optString("debuffEndAt", ""))
                    val rBuffPct = optDouble(rAttack, "buffsPercent", 0.0)
                    val rDebuffPct = optDouble(rAttack, "debuffsPercent", 0.0)

                    val rHasBuff = rBuffPct > 0.0 ||
                        ((rBuffCodes != null && rBuffCodes.length() > 0) && (rBuffEnd == null || rBuffEnd > nowMs)) ||
                        (rBuffEnd != null && rBuffEnd > nowMs)
                    val rHasDebuff = abs(rDebuffPct) > 0.0 ||
                        ((rDebuffCodes != null && rDebuffCodes.length() > 0) && (rDebuffEnd == null || rDebuffEnd > nowMs)) ||
                        (rDebuffEnd != null && rDebuffEnd > nowMs)

                    if (reqBuffOnly && !rHasBuff) continue
                    if (reqNotDebuffed && rHasDebuff) continue
                } else if (reqBuffOnly) {
                    continue
                }
            }

            freshKeys.add(key)
            freshNames.add(reqName)
        }

        if (freshKeys.isNotEmpty()) {
            AlertStorage.addFiredMuHelpKeys(applicationContext, freshKeys)
            val title = if (freshKeys.size == 1) {
                "MU Help Needed — ${freshNames[0]}"
            } else {
                "${freshKeys.size} MU Help Requests Waiting"
            }
            val body = if (freshKeys.size == 1) {
                "${freshNames[0]} asked for help in your MU. Tap to open MU and help (+1 HP)!"
            } else {
                val preview = freshNames.take(3).joinToString(", ")
                val more = if (freshNames.size > 3) " +${freshNames.size - 3} more" else ""
                "$preview$more need help in your MU. Tap to open MU!"
            }
            NotificationHelper.showNotification(
                context = applicationContext,
                channelKey = "muhelper",
                title = title,
                body = body,
                tag = freshKeys[0],
                openUrl = "https://app.warera.io/mu/$muId"
            )
        }
    }

    private data class TrpcResult(val data: Any?, val retryable: Boolean)

    private fun trpcGet(procedure: String, input: JSONObject?, apiKey: String): TrpcResult {
        val first = trpcGetSingle(procedure, input, apiKey)
        // If an optional API key expired/failed auth on a public endpoint, fall back to Public API
        if (first.data == null && apiKey.isNotEmpty() && !first.retryable) {
            return trpcGetSingle(procedure, input, "")
        }
        return first
    }

    private fun trpcGetSingle(procedure: String, input: JSONObject?, apiKey: String): TrpcResult {
        val urlStr = if (input != null) {
            val enc = URLEncoder.encode(input.toString(), "UTF-8")
            "$API_BASE/$procedure?input=$enc"
        } else {
            "$API_BASE/$procedure"
        }

        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 10_000
                readTimeout = 15_000
                setRequestProperty("Accept", "application/json")
                if (apiKey.isNotEmpty()) {
                    setRequestProperty("X-API-Key", apiKey)
                }
            }
            val code = conn.responseCode
            if (code !in 200..299) {
                val retryable = code == 429 || code >= 500
                return TrpcResult(null, retryable)
            }
            val text = conn.inputStream.bufferedReader().use { it.readText() }
            val root = JSONObject(text)
            val result = root.optJSONObject("result") ?: return TrpcResult(null, false)
            TrpcResult(result.opt("data"), false)
        } catch (_: Exception) {
            TrpcResult(null, true)
        } finally {
            conn?.disconnect()
        }
    }

    private fun computeNextTickMs(nowMs: Long, nextRegenAtMs: Long?): Long {
        if (nextRegenAtMs != null && nextRegenAtMs > 0L) {
            val offset = ((nextRegenAtMs % HOUR_MS) + HOUR_MS) % HOUR_MS
            val baseHour = nowMs - (nowMs % HOUR_MS)
            var candidate = baseHour + offset
            while (candidate <= nowMs) candidate += HOUR_MS
            return candidate
        }
        return ((nowMs / HOUR_MS) + 1L) * HOUR_MS
    }

    private fun ticksToFull(cur: Double, maxVal: Double, regen: Double): Int {
        val deficit = max(0.0, maxVal - cur)
        if (deficit <= 1e-6) return 0
        if (regen <= 0.0) return Int.MAX_VALUE
        return ceil((deficit - 1e-9) / regen).toInt()
    }

    private fun optDouble(obj: JSONObject?, key: String, fallback: Double): Double {
        if (obj == null || !obj.has(key) || obj.isNull(key)) return fallback
        val v = obj.optDouble(key, Double.NaN)
        return if (v.isNaN() || v.isInfinite()) fallback else v
    }

    private fun parseIsoMs(iso: String?): Long? {
        if (iso.isNullOrBlank()) return null
        return try {
            Instant.parse(iso).toEpochMilli()
        } catch (_: Exception) {
            null
        }
    }

    private fun isHourlyMuCronMs(ms: Long): Boolean {
        if (ms <= 0L) return false
        val zdt = Instant.ofEpochMilli(ms).atZone(ZoneOffset.UTC)
        val m = zdt.minute
        val s = zdt.second
        return (m == 1 && s >= 30) || (m == 2 && s <= 30)
    }

    private fun jsonArrayContains(arr: JSONArray?, target: String): Boolean {
        if (arr == null || target.isEmpty()) return false
        for (i in 0 until arr.length()) {
            if (arr.optString(i, "") == target) return true
        }
        return false
    }
}
