/**
 * Toolagen — Loot Sniper Pure Calculation Engine
 *
 * Shows a dead-simple answer: "For X damage, you can currently get: Y gear"
 * built directly from live WarEra `battleRanking.getRanking` `lootItem` slots.
 */

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export const FOOD_OPTIONS = [
  { id: 'bread', label: 'Bread (+10% HP)', healPct: 10 },
  { id: 'steak', label: 'Steak (+15% HP)', healPct: 15 },
  { id: 'cookedFish', label: 'Cooked Fish (+20% HP)', healPct: 20 },
];

export function extractFoodOptions(itemsCfg = {}) {
  if (!itemsCfg || typeof itemsCfg !== 'object') return FOOD_OPTIONS;
  const fallbackById = new Map(FOOD_OPTIONS.map((f) => [f.id, f]));
  const found = [];
  for (const [code, cfg] of Object.entries(itemsCfg)) {
    if (!cfg || typeof cfg !== 'object') continue;
    const isFood = cfg.usage === 'hunger' || fallbackById.has(code);
    if (!isFood) continue;
    const fb = fallbackById.get(code);
    const rawPct =
      cfg.flatStats?.healthRegenPercent ??
      cfg.flatStats?.health ??
      cfg.healPercent ??
      cfg.healthRegen ??
      cfg.health ??
      fb?.healPct;
    const rawNum = Number(rawPct);
    const healPct = Number.isFinite(rawNum) && rawNum > 0
      ? (rawNum <= 1 ? rawNum * 100 : rawNum)
      : 0;
    if (!Number.isFinite(healPct) || healPct <= 0) continue;
    const prettyName = code
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/^./, (ch) => ch.toUpperCase());
    found.push({
      id: code,
      label: `${prettyName} (+${healPct}% HP)`,
      healPct,
    });
  }
  if (found.length === 0) return FOOD_OPTIONS;
  found.sort((a, b) => a.healPct - b.healPct || a.id.localeCompare(b.id));
  return found;
}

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

export function getGearIconSvg(code, size = 20) {
  const c = String(code || '').toLowerCase();
  const m = /^([a-z]+?)(\d)?$/i.exec(c);
  const base = m ? m[1] : c;
  let body = '';
  if (base === 'knife') {
    body = '<path d="M19 5 9 15"/><path d="M14 4c3 0 6 3 6 6l-6 6-4-4 4-8Z"/><path d="m9 15-4 4"/>';
  } else if (base === 'gun') {
    body = '<path d="M4 10h13l3-2v4h-3v2h-3l-2 4H9l1-4H4z"/><path d="M8 10V7h4"/>';
  } else if (base === 'rifle' || base === 'sniper') {
    body = '<path d="M3 13h14l4-1v2l-4 1-3 3h-2l1-3H8l-2 3H4l1-3H3z"/><path d="M10 10h5"/><path d="M12.5 10v3"/>';
  } else if (base === 'tank') {
    body = '<rect x="3" y="13" width="18" height="6" rx="3"/><path d="M7 13v-3h8v3"/><path d="M15 11h6"/>';
  } else if (base === 'jet') {
    body = '<path d="M12 3 9 11l-6 4v2l6-2 1 5h4l1-5 6 2v-2l-6-4-3-8Z"/>';
  } else if (base === 'helmet') {
    body = '<path d="M4 14a8 8 0 0 1 16 0v3H4z"/><path d="M4 14h16"/><path d="M10 14v3"/><path d="M14 14v3"/>';
  } else if (base === 'chest') {
    body = '<path d="M8 4 4 7l2 4 2-1v10h8V10l2 1 2-4-4-3-2 2h-4L8 4Z"/>';
  } else if (base === 'boots') {
    body = '<path d="M7 5h6v9l5 2v3H5v-3l2-1V5Z"/><path d="M5 16h13"/>';
  } else if (base === 'gloves') {
    body = '<path d="M7 13V7a1.5 1.5 0 0 1 3 0v4"/><path d="M10 10V5.5a1.5 1.5 0 0 1 3 0V10"/><path d="M13 10V6.5a1.5 1.5 0 0 1 3 0V13a5 5 0 0 1-5 5H9a4 4 0 0 1-4-4v-2a1.5 1.5 0 0 1 2-1.4"/>';
  } else if (base === 'pants') {
    body = '<path d="M6 4h12l1 16h-5l-2-9-2 9H5L6 4Z"/><path d="M6 8h12"/>';
  } else {
    body = '<path d="M12 3 5 6v6c0 5 3.5 8 7 9 3.5-1 7-4 7-9V6l-7-3Z"/>';
  }
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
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
  const avgHpPerClick = Math.max(0.1, hpCostPerHit * (1 - dodgePct / 100));

  const foodUnitsUsable = useFood ? Math.floor(foodCur + 1e-6) : 0;
  const foodHealHp = foodUnitsUsable * (hpMax * (Math.max(0, Number(foodHealPct) || 0) / 100));
  const totalHp = hpCur + foodHealHp;
  const maxHitsNow = totalHp < 10 ? 0 : 1 + Math.floor((totalHp - 10) / avgHpPerClick);
  const fullBarHits = hpMax < 10 ? 0 : 1 + Math.floor((hpMax - 10) / avgHpPerClick);
  const availableHpNow = maxHitsNow * avgHpPerClick;

  const rawPrecision = Number(combatStats.precisionPct) || 0;
  const precisionOverflowAtk = Math.max(0, rawPrecision - 100) * 4;
  const rawCritChance = Number(combatStats.critChance) || 0;
  const critOverflowCdmg = Math.max(0, rawCritChance - 100) * 4;
  const baseAtk = (attackTotal + precisionOverflowAtk) * (1 + Math.max(0, Number(ammoBonusPct) || 0) / 100);
  const p = clamp(rawPrecision, 0, 100) / 100;
  const c = clamp(rawCritChance, 0, 100) / 100;
  const d = (critDmg + critOverflowCdmg) / 100;
  // WarEra combat: misses deal flat 0.5x baseAtk and cannot crit
  const avgDmgPerHit = baseAtk * ((1 - p) * 0.5 + p * (1 + c * d));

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
 * Builds friendly (cannot fight AGAINST) and hostile (cannot fight FOR) country
 * sets from live WarEra country diplomacy fields: own country, allies, defensive
 * pacts, shared coalition (`allianceId`), active non-aggression pacts, `warsWith`
 * (checked symmetrically), and `enemy`.
 */
export function buildDiplomacySets(playerCountryId, countriesById = {}, nowMs = Date.now()) {
  const cid = String(playerCountryId || '');
  const mc = cid ? countriesById?.[cid] : null;
  if (!cid || !mc) {
    return {
      hasDiplomacy: false,
      friendly: new Set(),
      hostile: new Set(),
      countryName: '',
    };
  }

  const friendly = new Set([cid]);
  for (const x of Array.isArray(mc.allies) ? mc.allies : []) {
    if (x) friendly.add(String(x));
  }
  for (const x of Array.isArray(mc.defensivePacts) ? mc.defensivePacts : []) {
    if (x) friendly.add(String(x));
  }
  const myAlliance = mc.allianceId ? String(mc.allianceId) : '';
  const hostile = new Set();
  for (const x of Array.isArray(mc.warsWith) ? mc.warsWith : []) {
    if (x) hostile.add(String(x));
  }
  if (mc.enemy) hostile.add(String(mc.enemy));

  for (const [otherId, iso] of Object.entries(mc.nonAggressionUntil || {})) {
    const expMs = typeof iso === 'string' ? Date.parse(iso) : Number(iso);
    if (otherId && Number.isFinite(expMs) && expMs > nowMs) {
      friendly.add(String(otherId));
    }
  }

  for (const c of Object.values(countriesById)) {
    const otherId = c?._id ? String(c._id) : '';
    if (!otherId || otherId === cid) continue;
    if (myAlliance && c.allianceId && String(c.allianceId) === myAlliance) {
      friendly.add(otherId);
    }
    if (Array.isArray(c.allies) && c.allies.some((a) => String(a) === cid)) {
      friendly.add(otherId);
    }
    if (Array.isArray(c.defensivePacts) && c.defensivePacts.some((p) => String(p) === cid)) {
      friendly.add(otherId);
    }
    const revNap = c.nonAggressionUntil?.[cid];
    if (revNap) {
      const expMs = typeof revNap === 'string' ? Date.parse(revNap) : Number(revNap);
      if (Number.isFinite(expMs) && expMs > nowMs) friendly.add(otherId);
    }
    if (Array.isArray(c.warsWith) && c.warsWith.some((w) => String(w) === cid)) {
      hostile.add(otherId);
    }
    if (c.enemy && String(c.enemy) === cid) hostile.add(otherId);
  }

  return {
    hasDiplomacy: true,
    friendly,
    hostile,
    countryName: String(mc.name || ''),
  };
}

/**
 * Returns true if the player belongs to a tournament side (by userId, MU, or country)
 * using the fetched `tournamentTeam` doc and falling back to side order lists.
 */
export function isPlayerInTournamentTeam(team, sideObj, { userId = '', muId = '', countryId = '' } = {}) {
  const uid = String(userId || '');
  const mid = String(muId || '');
  const cid = String(countryId || '');
  if (!uid && !mid && !cid) return false;

  const hasId = (list, target) => Boolean(target && Array.isArray(list) && list.some((x) => String(x) === target));

  if (team) {
    if (hasId(team.participants, uid)) return true;
    if (hasId(team.users, uid)) return true;
    if (hasId(team.mus, mid)) return true;
    if (hasId(team.countries, cid)) return true;
  }
  if (sideObj) {
    if (hasId(sideObj.muOrders, mid)) return true;
    if (hasId(sideObj.countryOrders, cid)) return true;
  }
  return false;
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
    playerUserId = '',
    playerMuId = '',
    playerCountryId = '',
    honorDiplomacy = true,
    nowMs = Date.now(),
  } = {}
) {
  const countryName = (cid) => countriesById?.[cid]?.name || (cid ? `Country ${String(cid).slice(-4)}` : 'Unknown');
  const regionName = (rid) => regions?.[rid]?.name || (rid ? `Region ${String(rid).slice(-4)}` : '');

  const cap = capability && capability.hasStats ? capability : null;
  const burstDmg = cap ? cap.maxBurstDamage : 0;
  const avgDmg = cap && cap.avgDmgPerHit > 0 ? cap.avgDmgPerHit : 0;
  const minRarityRank = RARITY_RANK[minRarity] || 0;
  const dip = honorDiplomacy
    ? buildDiplomacySets(playerCountryId, countriesById, nowMs)
    : { hasDiplomacy: false, friendly: new Set(), hostile: new Set(), countryName: '' };

  const rows = [];
  let hiddenUnreachableCount = 0;
  let hiddenDiplomacyCount = 0;
  let hiddenTournamentCount = 0;

  for (const b of Array.isArray(battles) ? battles : []) {
    const bid = String(b?._id || '');
    if (!bid) continue;

    const curRound = b.currentRound || {};
    const isTournament = b.type === 'tournament';
    const attCountryId = isTournament ? '' : String(b.attacker?.country || '');
    const defCountryId = isTournament ? '' : String(b.defender?.country || '');
    const attTeam = isTournament ? b._tournamentTeams?.attacker || null : null;
    const defTeam = isTournament ? b._tournamentTeams?.defender || null : null;
    const attName = isTournament && !b.attacker?.country
      ? attTeam?.number != null
        ? `Team #${attTeam.number}`
        : 'Team A (Tournament)'
      : countryName(attCountryId);
    const defName = isTournament && !b.defender?.country
      ? defTeam?.number != null
        ? `Team #${defTeam.number}`
        : 'Team B (Tournament)'
      : countryName(defCountryId);
    const regName = isTournament
      ? `Tournament${b.tournamentRoundNumber ? ` · Bracket R${b.tournamentRoundNumber}` : ''}`
      : regionName(b.defender?.region);
    const roundNumber = Number(curRound.number ?? b.rounds?.length ?? 1) || 1;
    const attRoundDmg = Number(curRound.attacker?.damages ?? 0) || 0;
    const defRoundDmg = Number(curRound.defender?.damages ?? 0) || 0;

    const sides = [
      {
        side: 'attacker',
        team: attTeam,
        sideObj: b.attacker,
        sideCountryId: attCountryId,
        oppCountryId: defCountryId,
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
        team: defTeam,
        sideObj: b.defender,
        sideCountryId: defCountryId,
        oppCountryId: attCountryId,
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
      if (isTournament) {
        const eligible = isPlayerInTournamentTeam(s.team, s.sideObj, {
          userId: playerUserId,
          muId: playerMuId,
          countryId: playerCountryId,
        });
        if (!eligible) {
          hiddenTournamentCount += 1;
          continue;
        }
        if (s.team?.number != null) {
          s.sideName = `Your Team (#${s.team.number})`;
        }
      } else if (honorDiplomacy && dip.hasDiplomacy) {
        const isCivilWar = Boolean(s.sideCountryId && s.oppCountryId && s.sideCountryId === s.oppCountryId);
        if (!isCivilWar) {
          const fightingAgainstFriendly = s.oppCountryId && dip.friendly.has(s.oppCountryId);
          const fightingForHostile = s.sideCountryId && dip.hostile.has(s.sideCountryId);
          if (fightingAgainstFriendly || fightingForHostile) {
            hiddenDiplomacyCount += 1;
            continue;
          }
        }
      }

      const withLoot = s.ranking.filter((it) => it && it.lootItem && it.lootItem.code);
      if (withLoot.length === 0) continue;
      const myEntry = playerUserId
        ? s.ranking.find(
            (it) => String(it?.user?._id || it?.user?.id || it?.user || it?.userId || '') === String(playerUserId)
          )
        : null;
      const myRoundDmg = myEntry ? Math.max(0, Number(myEntry.value) || 0) : 0;

      // Build loot ladder grouped by rarity: lowest damage currently holding each tier
      const tierMap = new Map();
      for (const entry of withLoot) {
        const code = String(entry.lootItem.code);
        const rarity = inferGearRarity(code, itemsCfg);
        const rankScore = RARITY_RANK[rarity] || 1;
        const dmgVal = Math.max(0, Number(entry.value) || 0);
        const isMySlot =
          Boolean(playerUserId) &&
          String(entry.user?._id || entry.user?.id || entry.user || entry.userId || '') === String(playerUserId);
        const minDmgNeeded = isMySlot ? 0 : Math.max(0, dmgVal + 1 - myRoundDmg);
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

      const fullLadder = Array.from(tierMap.values())
        .sort((a, b) => b.rarityRank - a.rarityRank || a.minDmgNeeded - b.minDmgNeeded)
        .map((t) => ({
          ...t,
          claimableNow: t.minDmgNeeded === 0 ? true : Boolean(cap && cap.maxHitsNow > 0 && burstDmg >= t.minDmgNeeded),
          hitsNeeded: t.minDmgNeeded === 0 ? 0 : (avgDmg > 0 ? Math.max(1, Math.ceil(t.minDmgNeeded / avgDmg)) : null),
        }));

      const rawTotalLootSlots = withLoot.length;

      // Apply strict filters BEFORE picking cheapest/highest/primary tiers so
      // excluded rarities or unreachable tiers NEVER appear inside a card.
      let lootLadder = fullLadder;
      if (minRarityRank > 0) {
        lootLadder = lootLadder.filter((t) => t.rarityRank >= minRarityRank);
        if (lootLadder.length === 0) continue;
      }

      const reachableLadder = lootLadder.filter((t) => t.claimableNow);
      const reachableByCurrentCap = cap
        ? reachableLadder.length > 0
        : true;

      if (limitToCapability && cap) {
        if (!reachableByCurrentCap) {
          hiddenUnreachableCount += 1;
          continue;
        }
        lootLadder = reachableLadder;
      }

      const totalLootSlots = lootLadder.reduce((sum, t) => sum + t.countInTier, 0);
      const cheapestTier =
        lootLadder.length > 0
          ? [...lootLadder].sort((a, b) => a.minDmgNeeded - b.minDmgNeeded)[0]
          : null;
      const highestTier = lootLadder.length > 0 ? lootLadder[0] : null;
      const bestClaimableTier = lootLadder.find((t) => t.claimableNow) || null;
      const primaryTier = bestClaimableTier || cheapestTier;

      // Simple Value Score for ranking: rewards high gear rarity for minimal damage + bounty bonus
      const refDmg = primaryTier ? primaryTier.minDmgNeeded : Math.max(1, s.sideDmg);
      const refRank = primaryTier ? primaryTier.rarityRank : 0;
      const bountyBonus = s.perK > 0 && s.pool > 0 ? Math.min(20, s.perK * 200) : 0;
      const claimBonus = bestClaimableTier ? bestClaimableTier.rarityRank * 18 : 0;
      const efficiencyScore =
        Math.round(
          (refRank > 0 ? (refRank * 24) / Math.max(0.5, Math.log10(refDmg + 10) - 1.0) : 0) +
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
        rawTotalLootSlots,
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

  const filteredRows = rows;
  const hiddenCount = hiddenUnreachableCount;
  const totalCount = filteredRows.length + hiddenCount + hiddenDiplomacyCount + hiddenTournamentCount;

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
      const aEff = a.bountyPool > 0 ? a.bountyPerK : 0;
      const bEff = b.bountyPool > 0 ? b.bountyPerK : 0;
      return bEff - aEff || b.bountyPool - a.bountyPool || b.efficiencyScore - a.efficiencyScore;
    }
    return b.efficiencyScore - a.efficiencyScore || (a.primaryTier?.minDmgNeeded ?? 1e12) - (b.primaryTier?.minDmgNeeded ?? 1e12);
  });

  return {
    rows: filteredRows,
    totalCount,
    hiddenCount,
    hiddenDiplomacyCount,
    hiddenTournamentCount,
  };
}
