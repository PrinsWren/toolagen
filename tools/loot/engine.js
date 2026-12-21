/**
 * Toolagen — Loot Vulture Pure Calculation Engine
 *
 * Computes a player's real current burst combat capability (HP, Food, Armor,
 * Dodge, Precision, Crit, Ammo, Loot Chance) and ranks active WarEra battle
 * sides by easy-loot potential, close-round snipes, and bounty payouts.
 */

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export const FOOD_OPTIONS = [
  { id: 'bread', label: 'Bread (+10% HP)', healPct: 10 },
  { id: 'steak', label: 'Steak (+15% HP)', healPct: 15 },
  { id: 'cookedFish', label: 'Cooked Fish (+25% HP)', healPct: 25 },
];

export const AMMO_OPTIONS = [
  { id: 'none', label: 'No Ammo (+0%)', bonusPct: 0 },
  { id: 'lightAmmo', label: 'Light Ammo (+10%)', bonusPct: 10 },
  { id: 'ammo', label: 'Ammo (+20%)', bonusPct: 20 },
  { id: 'heavyAmmo', label: 'Heavy Ammo (+40%)', bonusPct: 40 },
];

/**
 * Estimates a player's immediate burst combat capability using real WarEra stats.
 */
export function computePlayerCombatCapability(
  combatStats,
  { foodHealPct = 15, ammoBonusPct = 0, useFood = true } = {}
) {
  if (!combatStats) {
    return {
      hasStats: false,
      hpCostPerHit: 10,
      avgHpPerClick: 10,
      availableHpNow: 0,
      foodUnitsUsable: 0,
      maxHitsNow: 0,
      fullBarHits: 0,
      avgDmgPerHit: 0,
      maxBurstDamage: 0,
      fullBarDamage: 0,
      caseDropChancePerHitPct: 5,
      eliteCaseChancePerHitPct: 0.05,
      expectedCasesNow: 0,
      expectedEliteNow: 0,
    };
  }

  const hpCur = Math.max(0, Number(combatStats.hpCur) || 0);
  const hpMax = Math.max(10, Number(combatStats.hpMax) || 100);
  const foodCur = Math.max(0, Number(combatStats.foodCur) || 0);
  const armorPct = clamp(Number(combatStats.armorPct) || 0, 0, 90);
  const dodgePct = clamp(Number(combatStats.dodgePct) || 0, 0, 90);
  const precisionPct = clamp(Number(combatStats.precisionPct) || 0, 0, 100);
  const critChance = clamp(Number(combatStats.critChance) || 0, 0, 100);
  const critDmg = Math.max(0, Number(combatStats.critDmg) || 100);
  const attackTotal = Math.max(1, Number(combatStats.attackTotal) || 100);
  const lootChancePct = Math.max(0, Number(combatStats.lootChancePct) || 5);

  const hpCostPerHit = Math.max(1, 10 * (1 - armorPct / 100));
  const avgHpPerClick = Math.max(0.5, hpCostPerHit * (1 - dodgePct / 100));

  const baseHpAvail = Math.max(0, hpCur - 9);
  const foodUnitsUsable = useFood ? Math.floor(foodCur + 1e-6) : 0;
  const foodHealHp = foodUnitsUsable * (hpMax * (Math.max(0, Number(foodHealPct) || 0) / 100));
  const availableHpNow = hpCur >= 10 || foodHealHp >= 10 ? baseHpAvail + foodHealHp : 0;

  const maxHitsNow = availableHpNow > 0 ? Math.floor(availableHpNow / avgHpPerClick) : 0;
  const fullBarHits = Math.floor(Math.max(0, hpMax - 9) / avgHpPerClick);

  const baseAtk = attackTotal * (1 + Math.max(0, Number(ammoBonusPct) || 0) / 100);
  // WarEra miss deals 50% damage on graze/miss
  const hitFactor = precisionPct / 100 + (1 - precisionPct / 100) * 0.5;
  const critMult = 1 + (critChance / 100) * (critDmg / 100);
  const avgDmgPerHit = baseAtk * hitFactor * critMult;

  const maxBurstDamage = maxHitsNow * avgDmgPerHit;
  const fullBarDamage = fullBarHits * avgDmgPerHit;

  const caseDropChancePerHitPct = lootChancePct;
  const eliteCaseChancePerHitPct = lootChancePct * 0.01;
  const expectedCasesNow = maxHitsNow * (caseDropChancePerHitPct / 100);
  const expectedEliteNow = maxHitsNow * (eliteCaseChancePerHitPct / 100);

  return {
    hasStats: true,
    hpCostPerHit,
    avgHpPerClick,
    availableHpNow,
    foodUnitsUsable,
    maxHitsNow,
    fullBarHits,
    avgDmgPerHit,
    maxBurstDamage,
    fullBarDamage,
    caseDropChancePerHitPct,
    eliteCaseChancePerHitPct,
    expectedCasesNow,
    expectedEliteNow,
  };
}

/**
 * Scores and ranks every active battle side (attacker & defender) for easy-loot
 * farming, close-round snipes, and active bounties.
 */
export function scoreBattleOpportunities(
  battles = [],
  {
    regions = {},
    countriesById = {},
    lootConfig = {},
    capability = null,
    limitToCapability = false,
    minBountyPerK = 0,
    sortBy = 'vulture',
  } = {}
) {
  const dmgPerRoundLoot = Math.max(10_000, Number(lootConfig?.damagePerLootItem) || 200_000);
  const dmgPerBattleLoot = Math.max(10_000, Number(lootConfig?.battleLootDamagePerLootItem) || 500_000);
  const countryName = (cid) => countriesById?.[cid]?.name || (cid ? `Country ${String(cid).slice(-4)}` : 'Unknown');
  const regionName = (rid) => regions?.[rid]?.name || (rid ? `Region ${String(rid).slice(-4)}` : '');

  const cap = capability && capability.hasStats ? capability : null;
  const burstDmg = cap ? cap.maxBurstDamage : 0;
  const burstHits = cap ? cap.maxHitsNow : 0;

  const rows = [];

  for (const b of Array.isArray(battles) ? battles : []) {
    const bid = String(b?._id || '');
    if (!bid) continue;

    const liveRound = b._live?.round || null;
    const liveBattle = b._live?.battle || null;
    const curRound = b.currentRound || {};

    const attCid = String(b.attacker?.country || '');
    const defCid = String(b.defender?.country || '');
    const attName = countryName(attCid);
    const defName = countryName(defCid);
    const regName = regionName(b.defender?.region);
    const roundNumber = Number(curRound.number ?? b.rounds?.length ?? 1) || 1;

    const attRoundDmg = Number(liveRound?.attackerDamages ?? curRound.attacker?.damages ?? 0) || 0;
    const defRoundDmg = Number(liveRound?.defenderDamages ?? curRound.defender?.damages ?? 0) || 0;
    const totalRoundDmg = attRoundDmg + defRoundDmg;

    const attBattleDmg = Number(b.attacker?.damages ?? 0) || attRoundDmg;
    const defBattleDmg = Number(b.defender?.damages ?? 0) || defRoundDmg;
    const totalBattleDmg = Math.max(totalRoundDmg, attBattleDmg + defBattleDmg);

    const attPts = Number(liveRound?.attackerPoints ?? curRound.attacker?.points ?? 0) || 0;
    const defPts = Number(liveRound?.defenderPoints ?? curRound.defender?.points ?? 0) || 0;
    const pointsDiff = Math.abs(attPts - defPts);
    const roundLootItems = Math.floor(totalRoundDmg / dmgPerRoundLoot);
    const battleLootItems = Math.floor(totalBattleDmg / dmgPerBattleLoot);

    const sides = [
      {
        side: 'attacker',
        sideName: attName,
        oppName: defName,
        sideDmg: attRoundDmg,
        oppDmg: defRoundDmg,
        sidePts: attPts,
        oppPts: defPts,
        perK: Number(liveBattle?.attackerMoneyPer1kDamages ?? b.attacker?.moneyPer1kDamages ?? 0) || 0,
        pool: Number(liveBattle?.attackerMoneyPool ?? b.attacker?.moneyPool ?? 0) || 0,
      },
      {
        side: 'defender',
        sideName: defName,
        oppName: attName,
        sideDmg: defRoundDmg,
        oppDmg: attRoundDmg,
        sidePts: defPts,
        oppPts: attPts,
        perK: Number(liveBattle?.defenderMoneyPer1kDamages ?? b.defender?.moneyPer1kDamages ?? 0) || 0,
        pool: Number(liveBattle?.defenderMoneyPool ?? b.defender?.moneyPool ?? 0) || 0,
      },
    ];

    for (const s of sides) {
      if (minBountyPerK > 0 && s.perK < minBountyPerK) continue;

      const damageGap = Math.abs(attRoundDmg - defRoundDmg);
      const isTrailing = s.sideDmg < s.oppDmg;
      const isCloseRound = totalRoundDmg === 0 || damageGap <= Math.max(50_000, totalRoundDmg * 0.25);

      const shareIfBurstPct =
        cap && burstDmg > 0 ? Math.min(100, (burstDmg / (s.sideDmg + burstDmg)) * 100) : null;
      const canSwingRound = Boolean(cap && isTrailing && burstDmg >= damageGap && damageGap > 0);
      const hitsTo10PctShare =
        cap && cap.avgDmgPerHit > 0
          ? Math.ceil((s.sideDmg / 9) / cap.avgDmgPerHit)
          : null;
      const estBountyCC = cap && s.perK > 0 && s.pool > 0
        ? Math.min(s.pool, (burstDmg / 1000) * s.perK)
        : 0;

      // Vulture Score (0–100+): rewards low competition, loot pool presence, close snipes & active bounties
      let vultureScore = 0;
      // Low competition bonus (up to 45 pts)
      if (s.sideDmg <= 50_000) vultureScore += 45;
      else if (s.sideDmg <= 200_000) vultureScore += 36;
      else if (s.sideDmg <= 600_000) vultureScore += 25;
      else if (s.sideDmg <= 1_500_000) vultureScore += 14;
      else vultureScore += 4;

      // Loot pool bonus (up to 25 pts)
      vultureScore += Math.min(25, roundLootItems * 2.5 + battleLootItems * 0.5);

      // Close round / snipe bonus (up to 20 pts)
      if (isCloseRound) vultureScore += 12;
      if (canSwingRound) vultureScore += 14;

      // Bounty bonus (up to 30 pts)
      if (s.perK > 0 && s.pool > 0) {
        vultureScore += Math.min(30, s.perK * 300 + (s.pool >= 50 ? 6 : 2));
      }

      // Capability share bonus (up to 15 pts when player is loaded)
      if (shareIfBurstPct !== null) {
        vultureScore += Math.min(15, shareIfBurstPct * 0.6);
      }

      // Reachable by current HP / Food / Skills / Armor
      let reachableByCurrentCap = true;
      let filterReason = '';
      if (cap) {
        if (burstHits <= 0) {
          reachableByCurrentCap = false;
          filterReason = 'Not enough HP/Food for 1 hit';
        } else if (
          !canSwingRound &&
          (shareIfBurstPct === null || shareIfBurstPct < 1) &&
          cap.expectedCasesNow < 0.5 &&
          s.sideDmg > burstDmg * 10
        ) {
          reachableByCurrentCap = false;
          filterReason = 'Round competition exceeds current burst';
        }
      }

      rows.push({
        key: `${bid}:${s.side}`,
        battleId: bid,
        url: `https://app.warera.io/battle/${bid}`,
        side: s.side,
        sideName: s.sideName,
        oppName: s.oppName,
        attackerName: attName,
        defenderName: defName,
        regionName: regName,
        roundNumber,
        attPts,
        defPts,
        sidePts: s.sidePts,
        oppPts: s.oppPts,
        pointsDiff,
        attRoundDmg,
        defRoundDmg,
        sideDmg: s.sideDmg,
        oppDmg: s.oppDmg,
        totalRoundDmg,
        damageGap,
        isTrailing,
        isCloseRound,
        roundLootItems,
        battleLootItems,
        bountyPerK: s.perK,
        bountyPool: s.pool,
        estBountyCC,
        shareIfBurstPct,
        canSwingRound,
        hitsTo10PctShare,
        expectedCasesNow: cap ? cap.expectedCasesNow : null,
        vultureScore: Math.round(vultureScore),
        reachableByCurrentCap,
        filterReason,
      });
    }
  }

  const totalCount = rows.length;
  const filteredRows = limitToCapability && cap ? rows.filter((r) => r.reachableByCurrentCap) : rows;
  const hiddenCount = totalCount - filteredRows.length;

  filteredRows.sort((a, b) => {
    if (sortBy === 'competition') return a.sideDmg - b.sideDmg || b.vultureScore - a.vultureScore;
    if (sortBy === 'snipe') return a.damageGap - b.damageGap || b.vultureScore - a.vultureScore;
    if (sortBy === 'bounty') return b.bountyPerK - a.bountyPerK || b.bountyPool - a.bountyPool || b.vultureScore - a.vultureScore;
    return b.vultureScore - a.vultureScore || a.sideDmg - b.sideDmg;
  });

  return {
    rows: filteredRows,
    totalCount,
    hiddenCount,
  };
}
