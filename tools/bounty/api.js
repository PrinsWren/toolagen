/**
 * Toolagen — Bounty Hunter API Scanner
 */
import { trpcGet, sessionCache, normalizePlayer } from '../../js/warera-api.js?v=1.0.87-dev';

/**
 * Scans live WarEra battles, MU/Country battle orders, active/upcoming bounties,
 * and won MU mercenary contracts for a player.
 */
export async function scanBountyHunterData(player, apiKey = '', { refreshPlayer = false } = {}) {
  const clean = (apiKey || '').trim();
  const userId = String(player?.userId || '');

  const regionsPromise = sessionCache.regionsObject
    ? Promise.resolve(sessionCache.regionsObject)
    : trpcGet('region.getRegionsObject', {}, clean)
        .then((r) => {
          sessionCache.regionsObject = r;
          return r;
        })
        .catch(() => ({}));

  const countriesPromise =
    sessionCache.countriesById && Date.now() - (Number(sessionCache.countriesByIdFetchedAt) || 0) < 5 * 60_000
      ? Promise.resolve(sessionCache.countriesById)
    : trpcGet('country.getAllCountries', {}, clean)
        .then((list) => {
          const map = {};
          for (const c of Array.isArray(list) ? list : []) {
            if (c?._id) map[c._id] = c;
          }
          sessionCache.countriesById = map;
          sessionCache.countriesByIdFetchedAt = Date.now();
          return map;
        })
        .catch(() => ({}));

  const userPromise =
    refreshPlayer && userId
      ? trpcGet('user.getUserById', { userId }, clean)
          .then((u) => (u ? normalizePlayer(u) : null))
          .catch(() => null)
      : Promise.resolve(null);

  const [freshPlayer, battlesRes, regions, countriesById] = await Promise.all([
    userPromise,
    trpcGet('battle.getBattles', { isActive: true, limit: 100 }, clean),
    regionsPromise,
    countriesPromise,
  ]);

  const activePlayer = freshPlayer || player || {};
  const muId = String(activePlayer.muId || '');
  const countryId = String(activePlayer.countryId || '');

  let muInfo = null;
  if (muId) {
    if (sessionCache.muById[muId]) {
      muInfo = sessionCache.muById[muId];
    } else {
      muInfo = await trpcGet('mu.getById', { muId }, clean).catch(() => null);
      if (muInfo) sessionCache.muById[muId] = muInfo;
    }
  }

  const battles = Array.isArray(battlesRes?.items)
    ? battlesRes.items
    : Array.isArray(battlesRes)
      ? battlesRes
      : [];
  const battlesById = new Map(battles.map((b) => [String(b._id), b]));

  const countryName = (cid) => countriesById?.[cid]?.name || (cid ? `Country ${String(cid).slice(-4)}` : 'Unknown');
  const regionName = (rid) => regions?.[rid]?.name || (rid ? `Region ${String(rid).slice(-4)}` : '');

  const nowMs = Date.now();
  const muContracts = [];
  const orderedBounties = [];
  const otherBounties = [];

  const CONTRACT_BASELINE_KEY = 'toolagen_contract_baselines_v1';
  const CONTRACT_BASELINE_TTL_MS = 48 * 3600_000;
  const loadContractBaselines = () => {
    const out = {};
    try {
      const raw = JSON.parse(localStorage.getItem(CONTRACT_BASELINE_KEY) || 'null');
      if (raw && typeof raw === 'object') {
        for (const [k, v] of Object.entries(raw)) {
          if (v && typeof v === 'object' && nowMs - (Number(v.capturedAtMs) || 0) <= CONTRACT_BASELINE_TTL_MS) {
            out[k] = v;
          }
        }
      }
    } catch (_) {}
    if (sessionCache.contractDmgBaseline && typeof sessionCache.contractDmgBaseline === 'object') {
      for (const [k, v] of Object.entries(sessionCache.contractDmgBaseline)) {
        if (v && typeof v === 'object' && !out[k]) out[k] = v;
      }
    }
    return out;
  };
  const saveContractBaselines = (map) => {
    sessionCache.contractDmgBaseline = map;
    try {
      localStorage.setItem(CONTRACT_BASELINE_KEY, JSON.stringify(map));
    } catch (_) {}
  };
  const isHourlyMuCronMs = (ms) => {
    if (!Number.isFinite(ms) || ms <= 0) return false;
    const d = new Date(ms);
    const m = d.getUTCMinutes();
    const s = d.getUTCSeconds();
    // WarEra updates MU ranking timestamps in an hourly batch around HH:01:30–HH:02:30 UTC
    return (m === 1 && s >= 30) || (m === 2 && s <= 30);
  };

  const pushContractItem = (
    c,
    battle,
    {
      verifiedActive = true,
      canNotify = true,
      currentDamages = null,
      roundMuDamages = null,
      carriedOver = false,
      isBattleWide = false,
      settledAtMs = null,
    } = {}
  ) => {
    const bid = String(battle._id || c.battle || '');
    const attCid = String(battle.attacker?.country || '');
    const defCid = String(battle.defender?.country || '');
    const forCid = String(c.forCountry || '');
    const targetSide =
      c.forCountrySide === 'defender' || (forCid && forCid === defCid && forCid !== attCid)
        ? 'defender'
        : 'attacker';
    const defReg = regionName(battle.defender?.region);
    const minDmg = Number(c.minimumDamage ?? 0) || 0;
    const payout = Number(c.moneyPool ?? c.currentPayout ?? c.budget ?? 0) || 0;
    const rawPerK = Number(c.moneyPer1kDamages ?? c.currentPerK ?? c.initialPerK ?? 0) || 0;
    const perK = rawPerK > 0 ? rawPerK : (payout > 0 && minDmg > 0 ? (payout / minDmg) * 1000 : 0);
    const settledMs = settledAtMs ?? (Date.parse(c.expiresAt || c.updatedAt || c.createdAt || '') || nowMs);

    muContracts.push({
      key: `contract:${c._id}`,
      kind: 'contract',
      contractId: String(c._id),
      battleId: bid,
      url: `https://app.warera.io/battle/${bid}`,
      side: targetSide,
      attackerName: countryName(attCid),
      defenderName: countryName(defCid),
      forCountryName: countryName(forCid || (targetSide === 'attacker' ? attCid : defCid)),
      regionName: defReg,
      roundNumber: Number(battle.currentRound?.number ?? battle.rounds?.length ?? c.roundNumber ?? 1),
      perK,
      payout,
      minimumDamage: minDmg,
      currentDamages,
      roundMuDamages,
      carriedOver,
      isBattleWide,
      verifiedActive,
      canNotify,
      isLive: true,
      effectiveAtMs: settledMs,
    });
  };

  // 1. Check active MU mercenary contracts using WarEra's supported API endpoints:
  //    - mercenaryContractAuction.getPaginatedAuctions({ status: 'won' })
  //    - c.round check to immediately drop round-specific contracts from finished rounds
  //    - battleRanking.getRanking({ roundId | battleId, dataType: 'damage', type: 'mu', side })
  //      for cumulative post-settle damage across rounds (battle-wide contracts carry across rounds)
  //    - fresh mu.getById({ muId }) for mercenaryReputation & updatedAt completion signals
  //    - persisted localStorage baselines (battleDmg + mercenaryReputation) that survive reloads & round changes
  //    (Note: WarEra's mercenaryContract.* endpoints are browser-session-only and reject X-API-Key.)
  if (muId) {
    const wonContracts = [];
    let wonCursor;
    for (let page = 0; page < 3; page++) {
      const inp = { status: 'won', limit: 50 };
      if (wonCursor) inp.cursor = wonCursor;
      const wonContractsRes = await trpcGet(
        'mercenaryContractAuction.getPaginatedAuctions',
        inp,
        clean
      ).catch(() => ({ items: [] }));
      const pageItems = Array.isArray(wonContractsRes?.items) ? wonContractsRes.items : [];
      if (!pageItems.length) break;
      wonContracts.push(...pageItems);
      wonCursor = wonContractsRes?.nextCursor;
      if (!wonCursor) break;
    }
    const matchingWon = wonContracts.filter(
      (c) => c && String(c.currentWinner || '') === muId && battlesById.has(String(c.battle || ''))
    );

    if (matchingWon.length > 0) {
      // Refresh MU document live so updatedAt & mercenaryReputation reflect recent contract completions
      const freshMu = await trpcGet('mu.getById', { muId }, clean).catch(() => null);
      if (freshMu) {
        muInfo = freshMu;
        sessionCache.muById[muId] = freshMu;
      }
      const muUpdatedMs = muInfo?.updatedAt ? Date.parse(muInfo.updatedAt) || 0 : 0;
      const muLastAnnMs = muInfo?.lastAnnouncementAt ? Date.parse(muInfo.lastAnnouncementAt) || 0 : 0;
      const muRepRaw = Number(muInfo?.mercenaryReputation);
      const muRep = Number.isFinite(muRepRaw) ? muRepRaw : null;

      sessionCache.roundCreatedAtById ||= {};
      const baselines = loadContractBaselines();
      let baselinesDirty = false;
      const roundRankingCache = new Map(); // `${roundId}:${side}` -> items[]
      const battleRankingCache = new Map(); // `${battleId}:${side}` -> items[]

      const getRoundCreatedMs = async (rid, knownCreatedAt = null) => {
        if (!rid) return 0;
        if (knownCreatedAt) {
          const parsed = Date.parse(knownCreatedAt) || 0;
          if (parsed > 0) {
            sessionCache.roundCreatedAtById[rid] = parsed;
            return parsed;
          }
        }
        if (sessionCache.roundCreatedAtById[rid] != null) {
          return sessionCache.roundCreatedAtById[rid];
        }
        const rd = await trpcGet('round.getById', { roundId: rid }, clean).catch(() => null);
        const ms = rd?.createdAt ? Date.parse(rd.createdAt) || 0 : 0;
        sessionCache.roundCreatedAtById[rid] = ms;
        return ms;
      };

      const getRoundMuEntry = async (rid, side) => {
        if (!rid) return { dmg: null, createdMs: 0 };
        const rkKey = `${rid}:${side}`;
        let rkItems = roundRankingCache.get(rkKey);
        if (rkItems === undefined) {
          const rkRes = await trpcGet(
            'battleRanking.getRanking',
            { roundId: rid, dataType: 'damage', type: 'mu', side, limit: 100 },
            clean
          ).catch(() => null);
          rkItems = Array.isArray(rkRes?.items) ? rkRes.items : null;
          roundRankingCache.set(rkKey, rkItems);
        }
        if (!Array.isArray(rkItems)) return { dmg: null, createdMs: 0 };
        const muEntry = rkItems.find((it) => String(it?.mu || '') === muId);
        return {
          dmg: muEntry ? Math.max(0, Number(muEntry.value) || 0) : 0,
          createdMs: muEntry?.createdAt ? Date.parse(muEntry.createdAt) || 0 : 0,
        };
      };

      const getBattleMuEntry = async (bid, side) => {
        if (!bid) return { dmg: null, createdMs: 0 };
        const rkKey = `${bid}:${side}`;
        let rkItems = battleRankingCache.get(rkKey);
        if (rkItems === undefined) {
          const rkRes = await trpcGet(
            'battleRanking.getRanking',
            { battleId: bid, dataType: 'damage', type: 'mu', side, limit: 100 },
            clean
          ).catch(() => null);
          rkItems = Array.isArray(rkRes?.items) ? rkRes.items : null;
          battleRankingCache.set(rkKey, rkItems);
        }
        if (!Array.isArray(rkItems)) return { dmg: null, createdMs: 0 };
        const muEntry = rkItems.find((it) => String(it?.mu || '') === muId);
        return {
          dmg: muEntry ? Math.max(0, Number(muEntry.value) || 0) : 0,
          createdMs: muEntry?.createdAt ? Date.parse(muEntry.createdAt) || 0 : 0,
        };
      };

      for (const c of matchingWon) {
        const bid = String(c.battle || '');
        const battle = battlesById.get(bid);
        if (!battle) continue;

        const attCid = String(battle.attacker?.country || '');
        const defCid = String(battle.defender?.country || '');
        const forCid = String(c.forCountry || '');
        const targetSide =
          c.forCountrySide === 'defender' || (forCid && forCid === defCid && forCid !== attCid)
            ? 'defender'
            : 'attacker';

        const curRoundObj = battle.currentRound && typeof battle.currentRound === 'object' ? battle.currentRound : null;
        const lastRound = battle.rounds?.[battle.rounds.length - 1];
        const lastRoundId = typeof lastRound === 'string' ? lastRound : (lastRound?._id || lastRound?.id || '');
        const curRoundId =
          typeof battle.currentRound === 'string'
            ? battle.currentRound
            : String(curRoundObj?._id || lastRoundId || '');

        // Round-specific contracts (c.round set) end strictly when their round ends
        const contractRoundId = c.round ? String(c.round) : '';
        if (contractRoundId && curRoundId && contractRoundId !== curRoundId) {
          continue;
        }

        const roundCreatedAtMs = await getRoundCreatedMs(curRoundId, curRoundObj?.createdAt || null);
        const settledAtMs = Date.parse(c.expiresAt || c.updatedAt || c.createdAt || '') || 0;
        const isBattleWide = !contractRoundId;
        const carriedOver = isBattleWide && roundCreatedAtMs > 0 && settledAtMs > 0 && settledAtMs < roundCreatedAtMs;

        const minDmg = Number(c.minimumDamage ?? 0) || 0;
        const payout = Number(c.moneyPool ?? c.currentPayout ?? c.budget ?? 0) || 0;

        // Fetch current-round MU damage and (for battle-wide contracts) monotonic battle-wide MU damage
        const roundStat = await getRoundMuEntry(curRoundId, targetSide);
        const battleStat = isBattleWide ? await getBattleMuEntry(bid, targetSide) : { dmg: null, createdMs: 0 };

        // Compute eligible cumulative MU damage from the round in which the contract settled through curRoundId
        let eligibleDmg = roundStat.dmg;
        let earliestHitMs = roundStat.createdMs;
        if (carriedOver) {
          const roundsList = Array.isArray(battle.rounds) ? battle.rounds.map(String).filter(Boolean) : [];
          if (roundsList.length <= 2) {
            // Battle only has R1 + R2 and contract settled before R2 -> settled in R1 -> full battle damage applies
            eligibleDmg = battleStat.dmg;
            earliestHitMs = battleStat.createdMs;
          } else {
            // 3+ rounds: find which round the contract settled in and sum from that round onward
            let settleIdx = 0;
            for (let i = 0; i < roundsList.length - 1; i++) {
              const rMs = await getRoundCreatedMs(roundsList[i]);
              if (rMs > 0 && rMs <= settledAtMs) settleIdx = i;
            }
            if (settleIdx === 0) {
              eligibleDmg = battleStat.dmg;
              earliestHitMs = battleStat.createdMs;
            } else {
              let sum = 0;
              let minCreated = 0;
              let allOk = true;
              for (let i = settleIdx; i < roundsList.length; i++) {
                const st = i === roundsList.length - 1 ? roundStat : await getRoundMuEntry(roundsList[i], targetSide);
                if (st.dmg == null) {
                  allOk = false;
                  break;
                }
                sum += st.dmg;
                if (st.createdMs > 0 && (minCreated === 0 || st.createdMs < minCreated)) {
                  minCreated = st.createdMs;
                }
              }
              eligibleDmg = allOk ? sum : battleStat.dmg;
              earliestHitMs = allOk ? minCreated : battleStat.createdMs;
            }
          }
        }

        // Persist monotonic baseline (battleDmg for battle-wide contracts, roundDmg for round-only contracts) + MU rep
        const cid = String(c._id || '');
        const trackDmg = isBattleWide ? battleStat.dmg : roundStat.dmg;
        const provablyUntouchedByMuDoc = muUpdatedMs > 0 && settledAtMs > 0 && muUpdatedMs < settledAtMs;
        const provablyUnderMin = minDmg > 0 && eligibleDmg != null && eligibleDmg < minDmg;
        let baseline = cid ? baselines[cid] || null : null;

        if (cid && !baseline) {
          const nearSettle = settledAtMs > 0 && nowMs - settledAtMs <= 3 * 60_000;
          if ((nearSettle || eligibleDmg === 0) && trackDmg != null) {
            baseline = { dmg: trackDmg, rep: muRep, settledAtMs, capturedAtMs: nowMs };
            baselines[cid] = baseline;
            baselinesDirty = true;
          } else if (muRep != null && (provablyUnderMin || provablyUntouchedByMuDoc)) {
            baseline = { dmg: null, rep: muRep, settledAtMs, capturedAtMs: nowMs };
            baselines[cid] = baseline;
            baselinesDirty = true;
          }
        } else if (cid && baseline && baseline.rep == null && muRep != null && (provablyUnderMin || provablyUntouchedByMuDoc)) {
          baseline.rep = muRep;
          baselinesDirty = true;
        }

        // Rule 1: Persisted mercenaryReputation jump confirms completion (rep gains payout / 1000 on fulfillment)
        if (
          baseline?.rep != null &&
          muRep != null &&
          payout > 0 &&
          (minDmg <= 0 || eligibleDmg == null || eligibleDmg >= minDmg)
        ) {
          const expectedRepGain = payout / 1000;
          const repGain = muRep - baseline.rep;
          const dmgDeltaOk =
            baseline.dmg == null ||
            trackDmg == null ||
            matchingWon.length <= 1 ||
            trackDmg - baseline.dmg >= minDmg * 0.5;
          if (repGain >= Math.max(0.0005, expectedRepGain * 0.8) && dmgDeltaOk) {
            continue; // Fulfilled (confirmed by MU mercenaryReputation credit)
          }
        }

        // Rule 2: Cumulative eligible damage since settle round is still below minimumDamage -> provably active
        if (provablyUnderMin) {
          const exact =
            eligibleDmg === 0 || (earliestHitMs > 0 && settledAtMs > 0 && earliestHitMs >= settledAtMs - 15_000);
          pushContractItem(c, battle, {
            verifiedActive: true,
            canNotify: true,
            currentDamages: exact ? eligibleDmg : null,
            roundMuDamages: eligibleDmg,
            carriedOver,
            isBattleWide,
            settledAtMs,
          });
          continue;
        }

        // Rule 3: First MU hit in eligible window occurred after settle and reached minimumDamage -> provably fulfilled
        if (
          minDmg > 0 &&
          eligibleDmg != null &&
          eligibleDmg >= minDmg &&
          earliestHitMs > 0 &&
          settledAtMs > 0 &&
          earliestHitMs >= settledAtMs - 15_000
        ) {
          continue; // Already fulfilled (including across rounds)
        }

        // Rule 4: Persisted damage baseline delta (monotonic across rounds for battle-wide contracts)
        if (minDmg > 0 && baseline?.dmg != null && trackDmg != null) {
          const delta = Math.max(0, trackDmg - baseline.dmg);
          if (delta >= minDmg) continue; // Fulfilled since baseline
          pushContractItem(c, battle, {
            verifiedActive: true,
            canNotify: true,
            currentDamages: delta,
            roundMuDamages: eligibleDmg,
            carriedOver,
            isBattleWide,
            settledAtMs,
          });
          continue;
        }

        // Rule 5: MU document has not been updated since contract settled -> rep cannot have been credited yet -> active
        if (provablyUntouchedByMuDoc) {
          pushContractItem(c, battle, {
            verifiedActive: true,
            canNotify: true,
            currentDamages: null,
            roundMuDamages: eligibleDmg,
            carriedOver,
            isBattleWide,
            settledAtMs,
          });
          continue;
        }

        // Rule 6: MU document updated after settle (outside hourly rankings cron & announcements) with eligibleDmg >= minDmg -> fulfilled
        const isCronTouch = isHourlyMuCronMs(muUpdatedMs);
        const isAnnTouch = muLastAnnMs > 0 && Math.abs(muUpdatedMs - muLastAnnMs) <= 5_000;
        if (
          minDmg > 0 &&
          eligibleDmg != null &&
          eligibleDmg >= minDmg &&
          muUpdatedMs > 0 &&
          settledAtMs > 0 &&
          muUpdatedMs >= settledAtMs + 5_000 &&
          !isCronTouch &&
          !isAnnTouch
        ) {
          continue; // Fulfilled (MU reputation update detected after settle)
        }

        // Rule 7: Carried-over contract from an earlier round with eligibleDmg >= minDmg and no active proof -> hide
        if (carriedOver && (minDmg <= 0 || eligibleDmg == null || eligibleDmg >= minDmg)) {
          continue;
        }

        // Rule 8: Same-round unverified fallback (e.g. cold open after hourly cron wiped mu.updatedAt).
        // Only show while freshly won (<= 20 min) so completed contracts never linger for hours.
        const ageMs = settledAtMs > 0 ? Math.max(0, nowMs - settledAtMs) : Infinity;
        if (ageMs > 20 * 60_000) {
          continue;
        }
        pushContractItem(c, battle, {
          verifiedActive: false,
          canNotify: ageMs <= 10 * 60_000,
          currentDamages: null,
          roundMuDamages: eligibleDmg,
          carriedOver,
          isBattleWide,
          settledAtMs,
        });
      }

      if (baselinesDirty) {
        saveContractBaselines(baselines);
      }
    }
  }

  // 2. Scan all active battles for bounties on sides with MU or Country orders (and collect other bounties)
  for (const battle of battles) {
    const bid = String(battle._id || '');
    if (!bid) continue;
    const attCid = String(battle.attacker?.country || '');
    const defCid = String(battle.defender?.country || '');
    const defReg = regionName(battle.defender?.region);
    const roundNumber = Number(battle.currentRound?.number ?? battle.rounds?.length ?? 1);

    for (const side of ['attacker', 'defender']) {
      const sObj = battle[side];
      if (!sObj) continue;

      const moneyPool = Number(sObj.moneyPool ?? 0) || 0;
      const moneyPoolTotal = Number(sObj.moneyPoolTotal ?? moneyPool) || 0;
      const perK = Number(sObj.moneyPer1kDamages ?? 0) || 0;
      if (moneyPool <= 0 || perK <= 0) continue;

      const muOrders = Array.isArray(sObj.muOrders) ? sObj.muOrders.map(String) : [];
      const countryOrders = Array.isArray(sObj.countryOrders) ? sObj.countryOrders.map(String) : [];
      const hasMuOrder = Boolean(muId && muOrders.includes(muId));
      const hasCountryOrder = Boolean(countryId && countryOrders.includes(countryId));

      const effectiveAtMs = sObj.bountyEffectiveAt ? Date.parse(sObj.bountyEffectiveAt) : 0;
      const isLive = !effectiveAtMs || effectiveAtMs <= nowMs;

      const entry = {
        key: `bounty:${bid}:${side}:${effectiveAtMs || 0}`,
        kind: 'bounty',
        battleId: bid,
        url: `https://app.warera.io/battle/${bid}`,
        side,
        attackerName: countryName(attCid),
        defenderName: countryName(defCid),
        forCountryName: countryName(side === 'attacker' ? attCid : defCid),
        regionName: defReg,
        roundNumber,
        perK,
        moneyPool,
        moneyPoolTotal,
        isLive,
        effectiveAtMs: Number.isFinite(effectiveAtMs) && effectiveAtMs > 0 ? effectiveAtMs : null,
        hasMuOrder,
        hasCountryOrder,
      };

      if (hasMuOrder || hasCountryOrder) {
        orderedBounties.push(entry);
      } else {
        otherBounties.push(entry);
      }
    }
  }

  // Sort: live first, then highest cc/1k dmg
  const sortBounties = (a, b) => {
    if (a.isLive !== b.isLive) return a.isLive ? -1 : 1;
    return b.perK - a.perK;
  };
  muContracts.sort((a, b) => {
    if (a.isLive !== b.isLive) return a.isLive ? -1 : 1;
    if ((b.perK || 0) !== (a.perK || 0)) return (b.perK || 0) - (a.perK || 0);
    return (b.payout || 0) - (a.payout || 0);
  });
  orderedBounties.sort(sortBounties);
  otherBounties.sort(sortBounties);

  return {
    player: freshPlayer,
    muName: muInfo?.name || (muId ? `MU ${muId.slice(-4)}` : 'No MU'),
    muId,
    countryName: countryName(countryId),
    activeBattlesCount: battles.length,
    muContracts,
    orderedBounties,
    otherBounties,
    fetchedAt: Date.now(),
  };
}
