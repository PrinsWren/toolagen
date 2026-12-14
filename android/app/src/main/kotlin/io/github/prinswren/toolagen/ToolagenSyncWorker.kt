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

                        if (targetMs == null || targetMs <= nowMs) {
                            AlertScheduler.cancelAlarm(applicationContext, AlertScheduler.REQ_BUFF)
                            AlertStorage.setFiredBuff(applicationContext, buffSessionKey)
                            NotificationHelper.showNotification(
                                context = applicationContext,
                                channelKey = "edging",
                                title = "Toolagen — Buffed Fill Tick Reached!",
                                body = "$username: Your buff is active and your last fill tick has landed — dump hits now!",
                                tag = "toolagen-edge-buff-$buffSessionKey"
                            )
                        } else {
                            AlertScheduler.scheduleAlarm(
                                context = applicationContext,
                                requestCode = AlertScheduler.REQ_BUFF,
                                triggerAtMs = targetMs,
                                kind = "buff",
                                dedupKey = buffSessionKey,
                                title = "Toolagen — Buffed Fill Tick Reached!",
                                body = "$username: Your buff is active and your last fill tick has landed — dump hits now!"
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

        // Check genuinely ACTIVE MU mercenary contracts (never ping on fulfilled or previous-round contracts)
        if (wantContracts && muId.isNotEmpty()) {
            fun isActiveContract(c: JSONObject?, battle: JSONObject?): Boolean {
                if (c == null || battle == null) return false
                val st = c.optString("status", "").lowercase(Locale.US)
                if (st.isNotEmpty() && st != "active") return false
                if (c.has("moneyPool") && !c.isNull("moneyPool") && optDouble(c, "moneyPool", 0.0) <= 0.0) return false
                val minDmg = optDouble(c, "minimumDamage", 0.0)
                if (minDmg > 0.0 && c.has("currentDamages") && !c.isNull("currentDamages") && optDouble(c, "currentDamages", 0.0) >= minDmg) {
                    return false
                }
                val bRounds = battle.optJSONArray("rounds")?.length() ?: 0
                val bRoundNum = battle.optJSONObject("currentRound")?.optInt("number", bRounds) ?: bRounds
                if (c.has("roundNumber") && !c.isNull("roundNumber") && bRoundNum > 0 && c.optInt("roundNumber", 0) != bRoundNum) {
                    return false
                }
                return true
            }

            fun enqueueContractAlert(c: JSONObject, bid: String, battle: JSONObject) {
                val cid = c.optString("_id", "")
                val key = "contract:$cid"
                if (cid.isEmpty() || seenKeys.contains(key)) return
                val perK = optDouble(c, "moneyPer1kDamages", optDouble(c, "currentPerK", optDouble(c, "initialPerK", 0.0)))
                val payout = optDouble(c, "moneyPool", optDouble(c, "currentPayout", optDouble(c, "budget", 0.0)))
                val forCid = c.optString("forCountry", "")
                val defCid = battle.optJSONObject("defender")?.optString("country", "") ?: ""
                val attCid = battle.optJSONObject("attacker")?.optString("country", "") ?: ""
                val side = if (c.optString("forCountrySide", "") == "defender" || (forCid.isNotEmpty() && forCid == defCid && forCid != attCid)) {
                    "defender"
                } else {
                    "attacker"
                }
                val url = "https://app.warera.io/battle/$bid"
                freshAlerts.add(Triple(key, url, side))
                freshMeta.add(
                    Pair(
                        "Toolagen — MU Contract Live!",
                        "Your MU has an active contract (${String.format(Locale.US, "%.3f", perK)} cc/1k · Pool ${String.format(Locale.US, "%.1f", payout)} cc). Tap to open battle."
                    )
                )
            }

            var verifiedByApi = false
            if (apiKey.isNotEmpty()) {
                val activeRes = trpcGetSingle(
                    "mercenaryContract.getContracts",
                    JSONObject().put("muId", muId).put("status", "active").put("limit", 20),
                    apiKey
                )
                if (activeRes.data != null) {
                    verifiedByApi = true
                    val activeItems: JSONArray = when (val d = activeRes.data) {
                        is JSONArray -> d
                        is JSONObject -> d.optJSONArray("items") ?: JSONArray()
                        else -> JSONArray()
                    }
                    for (i in 0 until activeItems.length()) {
                        val c = activeItems.optJSONObject(i) ?: continue
                        val bid = c.optString("battle", "")
                        val battle = battlesById[bid] ?: continue
                        if (!isActiveContract(c, battle)) continue
                        enqueueContractAlert(c, bid, battle)
                    }
                }
            }

            if (!verifiedByApi) {
                val wonRaw = trpcGet(
                    "mercenaryContractAuction.getPaginatedAuctions",
                    JSONObject().put("status", "won").put("limit", 50),
                    apiKey
                ).data as? JSONObject
                val wonItems = wonRaw?.optJSONArray("items") ?: JSONArray()
                val checkedBattleIds = HashSet<String>()
                val roundCreatedCache = HashMap<String, Long>()

                for (i in 0 until wonItems.length()) {
                    val c = wonItems.optJSONObject(i) ?: continue
                    if (c.optString("currentWinner", "") != muId) continue
                    val bid = c.optString("battle", "")
                    val battle = battlesById[bid] ?: continue

                    // If keyed, double-check directly with getActiveForBattle once per battle
                    if (apiKey.isNotEmpty() && checkedBattleIds.add(bid)) {
                        val liveRes = trpcGetSingle(
                            "mercenaryContract.getActiveForBattle",
                            JSONObject().put("muId", muId).put("battleId", bid),
                            apiKey
                        )
                        if (liveRes.data != null || !liveRes.retryable) {
                            val liveContract = liveRes.data as? JSONObject
                            if (liveContract != null) {
                                verifiedByApi = true
                                if (isActiveContract(liveContract, battle)) {
                                    enqueueContractAlert(liveContract, bid, battle)
                                }
                                continue
                            } else if (liveRes.data == JSONObject.NULL) {
                                // Authoritatively null -> contract already fulfilled/gone
                                verifiedByApi = true
                                continue
                            }
                        }
                    } else if (verifiedByApi && checkedBattleIds.contains(bid)) {
                        continue
                    }

                    // Public fallback: filter out previous-round auctions & stale (>10m) unverified auctions
                    val curRoundObj = battle.optJSONObject("currentRound")
                    val roundsArr = battle.optJSONArray("rounds")
                    val curRoundId = curRoundObj?.optString("_id", "")?.takeIf { it.isNotEmpty() }
                        ?: battle.optString("currentRound", "").takeIf { it.isNotEmpty() && !it.startsWith("{") }
                        ?: (if (roundsArr != null && roundsArr.length() > 0) roundsArr.optString(roundsArr.length() - 1, "") else "")

                    var roundCreatedMs = 0L
                    if (curRoundId.isNotEmpty()) {
                        roundCreatedMs = roundCreatedCache[curRoundId] ?: run {
                            val rd = trpcGet("round.getById", JSONObject().put("roundId", curRoundId), apiKey).data as? JSONObject
                            val ms = parseIsoMs(rd?.optString("createdAt", "")) ?: 0L
                            roundCreatedCache[curRoundId] = ms
                            ms
                        }
                    }

                    val settledAtMs = parseIsoMs(c.optString("expiresAt", ""))
                        ?: parseIsoMs(c.optString("updatedAt", ""))
                        ?: parseIsoMs(c.optString("createdAt", ""))
                        ?: 0L
                    if (roundCreatedMs > 0L && settledAtMs > 0L && settledAtMs < roundCreatedMs) {
                        continue
                    }
                    // Without live fulfillment verification, only notify if won within the last 10 minutes
                    if (settledAtMs <= 0L || nowMs - settledAtMs > 10 * 60_000L) {
                        continue
                    }
                    enqueueContractAlert(c, bid, battle)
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

    private fun jsonArrayContains(arr: JSONArray?, target: String): Boolean {
        if (arr == null || target.isEmpty()) return false
        for (i in 0 until arr.length()) {
            if (arr.optString(i, "") == target) return true
        }
        return false
    }
}
