/**
 * Toolagen — Loot Vulture Pure Calculation Engine
 *
 * Shows a dead-simple answer: "For X damage, you can currently get: Y gear"
 * built directly from live WarEra `battleRanking.getRanking` `lootItem` slots.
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

export const RARITY_ORDER = ['common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic'];
export const RARITY_RANK = {
  common: 1,
  uncommon: 2,
  rare: 3,
  epic: 4,
  legendary: 5,
  mythic: 6,
};
export const RARITY_LABELS = {
  common: 'Common',
  uncommon: 'Uncommon',
  rare: 'Rare',
  epic: 'Epic',
  legendary: 'Legendary',
  mythic: 'Mythic',
};

const GEAR_BASE_LABELS = {
  knife: 'Knife',
  gun: 'Gun',
  rifle: 'Rifle',
  sniper: 'Sniper',
  tank: 'Tank',
  jet: 'Jet',
  helmet: 'Helmet',
  chest: 'Chest',
  boots: 'Boots',
  gloves: 'Gloves',
  pants: 'Pants',
};

export function inferGearRarity(code, itemsCfg = {}) {
  const fromCfg = itemsCfg?.[code]?.rarity;
  if (fromCfg && RARITY_RANK[String(fromCfg).toLowerCase()]) {
    return String(fromCfg).toLowerCase();
  }
  const c = String(code || '').toLowerCase();
  if (c === 'jet' || c.endsWith('6')) return 'mythic';
  if (c === 'tank' || c.endsWith('5')) return 'legendary';
  if (c === 'sniper' || c.endsWith('4')) return 'epic';
  if (c === 'rifle' || c.endsWith('3')) return 'rare';
  if (c === 'gun' || c.endsWith('2')) return 'uncommon';
  return 'common';
}

export function formatGearLabel(code, itemsCfg = {}) {
  const c = String(code || '');
  if (!c) return 'Gear';
  const rar = inferGearRarity(c, itemsCfg);
  const rarLabel = RARITY_LABELS[rar] || 'Gear';
  const m = /^([a-z]+?)(\d)?$/i.exec(c);
  if (m) {
    const base = m[1].toLowerCase();
    const prettyBase = GEAR_BASE_LABELS[base] || (base.charAt(0).toUpperCase() + base.slice(1));
    return `${rarLabel} ${prettyBase}`;
  }
  return `${rarLabel} ${c.replace(/([a-z])([A-Z])/g, '$1 $2')}`;
}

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
 * Builds clean, human-readable gear-for-damage ladders from live WarEra battle rankings.
 */
export function scoreBattleOpportunities(
  battles = [],
  {
    regions = {},
    countriesById = {},
    itemsCfg = {},
    capability = null,
    limitToCapability = false,
    minRarity = 'all',
    sortBy = 'best_loot',
  } = {}
) {
  const countryName = (cid) => countriesById?.[cid]?.name || (cid ? `Country ${String(cid).slice(-4)}` : 'Unknown');
  const regionName = (rid) => regions?.[rid]?.name || (rid ? `Region ${String(rid).slice(-4)}` : '');

  const cap = capability && capability.hasStats ? capability : null;
  const burstDmg = cap ? cap.maxBurstDamage : 0;
  const avgDmg = cap && cap.avgDmgPerHit > 0 ? cap.avgDmgPerHit : 0;
  const minRarityRank = RARITY_RANK[minRarity] || 0;

  const rows = [];

  for (const b of Array.isArray(battles) ? battles : []) {
    const bid = String(b?._id || '');
    if (!bid) continue;

    const curRound = b.currentRound || {};
    const isTournament = b.type === 'tournament';
    const attName = isTournament && !b.attacker?.country
      ? 'Team A (Tournament)'
      : countryName(String(b.attacker?.country || ''));
    const defName = isTournament && !b.defender?.country
      ? 'Team B (Tournament)'
      : countryName(String(b.defender?.country || ''));
    const regName = isTournament
      ? `Tournament${b.tournamentRoundNumber ? ` · Bracket R${b.tournamentRoundNumber}` : ''}`
      : regionName(b.defender?.region);
    const roundNumber = Number(curRound.number ?? b.rounds?.length ?? 1) || 1;
    const attRoundDmg = Number(curRound.attacker?.damages ?? 0) || 0;
    const defRoundDmg = Number(curRound.defender?.damages ?? 0) || 0;

    const sides = [
      {
        side: 'attacker',
        sideName: attName,
        oppName: defName,
        sideDmg: attRoundDmg,
        oppDmg: defRoundDmg,
        perK: Number(b.attacker?.moneyPer1kDamages ?? 0) || 0,
        pool: Number(b.attacker?.moneyPool ?? 0) || 0,
        ranking: Array.isArray(b._rankings?.attacker) ? b._rankings.attacker : [],
      },
      {
        side: 'defender',
        sideName: defName,
        oppName: attName,
        sideDmg: defRoundDmg,
        oppDmg: attRoundDmg,
        perK: Number(b.defender?.moneyPer1kDamages ?? 0) || 0,
        pool: Number(b.defender?.moneyPool ?? 0) || 0,
        ranking: Array.isArray(b._rankings?.defender) ? b._rankings.defender : [],
      },
    ];

    for (const s of sides) {
      const withLoot = s.ranking.filter((it) => it && it.lootItem && it.lootItem.code);

      // Build loot ladder grouped by rarity: lowest damage currently holding each tier
      const tierMap = new Map();
      for (const entry of withLoot) {
        const code = String(entry.lootItem.code);
        const rarity = inferGearRarity(code, itemsCfg);
        const rankScore = RARITY_RANK[rarity] || 1;
        const dmgVal = Math.max(0, Number(entry.value) || 0);
        const minDmgNeeded = dmgVal + 1;
        const existing = tierMap.get(rarity);
        if (!existing) {
          tierMap.set(rarity, {
            rarity,
            rarityRank: rankScore,
            rarityLabel: RARITY_LABELS[rarity] || rarity,
            sampleItemCode: code,
            sampleItemLabel: formatGearLabel(code, itemsCfg),
            minDmgNeeded,
            rankSlot: Number(entry.rank) || 0,
            countInTier: 1,
          });
        } else {
          existing.countInTier += 1;
          if (minDmgNeeded < existing.minDmgNeeded) {
            existing.minDmgNeeded = minDmgNeeded;
            existing.sampleItemCode = code;
            existing.sampleItemLabel = formatGearLabel(code, itemsCfg);
            existing.rankSlot = Number(entry.rank) || 0;
          }
        }
      }

      const lootLadder = Array.from(tierMap.values())
        .sort((a, b) => b.rarityRank - a.rarityRank || a.minDmgNeeded - b.minDmgNeeded)
        .map((t) => ({
          ...t,
          claimableNow: Boolean(cap && cap.maxHitsNow > 0 && burstDmg >= t.minDmgNeeded),
          hitsNeeded: avgDmg > 0 ? Math.max(1, Math.ceil(t.minDmgNeeded / avgDmg)) : null,
        }));

      const totalLootSlots = withLoot.length;
      const cheapestTier =
        lootLadder.length > 0
          ? [...lootLadder].sort((a, b) => a.minDmgNeeded - b.minDmgNeeded)[0]
          : null;
      const highestTier = lootLadder.length > 0 ? lootLadder[0] : null;
      const bestClaimableTier = lootLadder.find((t) => t.claimableNow) || null;
      const primaryTier = bestClaimableTier || cheapestTier;

      // Filter by minRarity if selected
      if (minRarityRank > 0) {
        const hasMinRarity = lootLadder.some((t) => t.rarityRank >= minRarityRank);
        if (!hasMinRarity) continue;
      }

      // Skip empty sides with zero loot slots if other real loot fronts exist (still kept unless capped)
      const reachableByCurrentCap = cap
        ? cap.maxHitsNow > 0 && (bestClaimableTier !== null || (totalLootSlots === 0 && s.sideDmg <= burstDmg * 2))
        : true;

      // Simple Value Score for ranking: rewards high gear rarity for minimal damage + bounty bonus
      const refDmg = primaryTier ? primaryTier.minDmgNeeded : Math.max(1, s.sideDmg);
      const refRank = primaryTier ? primaryTier.rarityRank : 0;
      const bountyBonus = s.perK > 0 && s.pool > 0 ? Math.min(20, s.perK * 200) : 0;
      const claimBonus = bestClaimableTier ? bestClaimableTier.rarityRank * 18 : 0;
      const efficiencyScore =
        Math.round(
          (refRank > 0 ? (refRank * 24) / Math.max(1, Math.log10(refDmg + 10) - 2.5) : 0) +
            claimBonus +
            bountyBonus
        );

      rows.push({
        key: `${bid}:${s.side}`,
        battleId: bid,
        url: `https://app.warera.io/battle/${bid}`,
        side: s.side,
        sideName: s.sideName,
        oppName: s.oppName,
        regionName: regName,
        roundNumber,
        sideDmg: s.sideDmg,
        oppDmg: s.oppDmg,
        bountyPerK: s.perK,
        bountyPool: s.pool,
        totalLootSlots,
        lootLadder,
        cheapestTier,
        highestTier,
        bestClaimableTier,
        primaryTier,
        efficiencyScore,
        reachableByCurrentCap,
      });
    }
  }

  const totalCount = rows.length;
  const filteredRows = limitToCapability && cap ? rows.filter((r) => r.reachableByCurrentCap) : rows;
  const hiddenCount = totalCount - filteredRows.length;

  filteredRows.sort((a, b) => {
    if (sortBy === 'lowest_dmg') {
      const da = a.cheapestTier?.minDmgNeeded ?? Number.MAX_SAFE_INTEGER;
      const db = b.cheapestTier?.minDmgNeeded ?? Number.MAX_SAFE_INTEGER;
      return da - db || (b.highestTier?.rarityRank || 0) - (a.highestTier?.rarityRank || 0);
    }
    if (sortBy === 'highest_rarity') {
      const ra = a.highestTier?.rarityRank || 0;
      const rb = b.highestTier?.rarityRank || 0;
      return rb - ra || (a.highestTier?.minDmgNeeded ?? 1e12) - (b.highestTier?.minDmgNeeded ?? 1e12);
    }
    if (sortBy === 'bounty') {
      return b.bountyPerK - a.bountyPerK || b.bountyPool - a.bountyPool || b.efficiencyScore - a.efficiencyScore;
    }
    return b.efficiencyScore - a.efficiencyScore || (a.primaryTier?.minDmgNeeded ?? 1e12) - (b.primaryTier?.minDmgNeeded ?? 1e12);
  });

  return {
    rows: filteredRows,
    totalCount,
    hiddenCount,
  };
}
