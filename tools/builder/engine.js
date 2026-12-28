/**
 * Toolagen — Skill & Build Optimizer Pure Simulation Engine (v1.0.87-dev)
 *
 * Clean-room daily combat & economy EV model verified against live WarEra mechanics:
 * - Exact 13 skill curves (matched 1:1 to live WarEra profiles):
 *   ATK 100+25L, PREC 50+5L, CRIT 10+5L, CDMG 100+20L, ARM 6L, DOD 4L,
 *   HP 100+10L, LOOT 5+2L, HUN 4+L, ENG 100+10L, PROD 30+3L, COMP 2+L, MGMT 1+L.
 * - Weapon boosts BOTH Attack and Crit Chance; Helmet boosts Crit Damage (%).
 * - Armor & Dodge effective %: 100 * raw / (raw + 40), Armor capped at 90%.
 * - Precision > 100% converts to +4 flat Attack per 1% overflow.
 * - Misses deal 0.5x base Attack and cannot crit (matches tools/loot/engine.js).
 * - Weapon wears 1%/hit; each armor piece wears 1% per non-dodged hit.
 * - Broken gear (0% durability) yields 1/3 dismantle scrap (2 * 3^tier scraps).
 * - Defaults: Bounty 0 cc/1M, Battle Bonus +50%, Active Hours 18h/day.
 */

import { SCRAPS_AT_100, FALLBACK_MARKET_MULT } from '../cases/engine.js?v=1.0.87-dev';
import { getGearIconSvg } from '../loot/engine.js?v=1.0.87-dev';

export { SCRAPS_AT_100, FALLBACK_MARKET_MULT, getGearIconSvg };

export const LEGAL_FIREARM_AMMO = ['lightAmmo', 'ammo', 'heavyAmmo'];

export const SCRAPS_AT_0 = {
  common: 2,
  uncommon: 6,
  rare: 18,
  epic: 54,
  legendary: 162,
  mythic: 486,
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export const RARITY_ORDER = ['common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic'];

export const RARITY_COLORS = {
  common: '#9ca3af',
  uncommon: '#22c55e',
  rare: '#3b82f6',
  epic: '#a855f7',
  legendary: '#f59e0b',
  mythic: '#ef4444',
};

export const SKILL_DEFS = [
  // Fighting (9)
  { id: 'attack', group: 'fight', name: 'Attack', short: 'ATK', base: 100, perLvl: 25, perMast: 15, unit: '', maxLvl: 10 },
  { id: 'precision', group: 'fight', name: 'Precision', short: 'PREC', base: 50, perLvl: 5, perMast: 3, unit: '%', maxLvl: 10 },
  { id: 'criticalChance', group: 'fight', name: 'Crit Chance', short: 'CRIT', base: 10, perLvl: 5, perMast: 2, unit: '%', maxLvl: 10 },
  { id: 'criticalDamages', group: 'fight', name: 'Crit Damage', short: 'CDMG', base: 100, perLvl: 20, perMast: 10, unit: '%', maxLvl: 10 },
  { id: 'armor', group: 'fight', name: 'Armor', short: 'ARM', base: 0, perLvl: 6, perMast: 3, unit: '', maxLvl: 10 },
  { id: 'dodge', group: 'fight', name: 'Dodge', short: 'DOD', base: 0, perLvl: 4, perMast: 2, unit: '', maxLvl: 10 },
  { id: 'health', group: 'fight', name: 'Health', short: 'HP', base: 100, perLvl: 10, perMast: 10, unit: '', maxLvl: 10 },
  { id: 'lootChance', group: 'fight', name: 'Loot Chance', short: 'LOOT', base: 5, perLvl: 2, perMast: 1, unit: '%', maxLvl: 10 },
  { id: 'hunger', group: 'fight', name: 'Hunger', short: 'HUN', base: 4, perLvl: 1, perMast: 0.5, unit: '', maxLvl: 10 },
  // Economy (4)
  { id: 'energy', group: 'eco', name: 'Energy', short: 'ENG', base: 100, perLvl: 10, perMast: 5, unit: '', maxLvl: 10 },
  { id: 'production', group: 'eco', name: 'Production', short: 'PROD', base: 30, perLvl: 3, perMast: 2, unit: ' PP', maxLvl: 10 },
  { id: 'companies', group: 'eco', name: 'Companies', short: 'COMP', base: 2, perLvl: 1, perMast: 0.5, unit: '', maxLvl: 10 },
  { id: 'management', group: 'eco', name: 'Management', short: 'MGMT', base: 1, perLvl: 1, perMast: 0.5, unit: '', maxLvl: 10 },
];

export const SKILL_BY_ID = Object.fromEntries(SKILL_DEFS.map((s) => [s.id, s]));

/**
 * Verified WarEra wiki military rank damage bonus formula:
 * Rank 1: 0%, +0.5% per star (0..3), +2.5% per class tier (every 4 ranks).
 */
export function militaryRankBonusPct(rank) {
  const r = Math.max(1, Math.floor(Number(rank) || 1));
  const tier = Math.floor((r - 1) / 4);
  const star = (r - 1) % 4;
  return tier * 2.5 + star * 0.5;
}

export function skillSpCostForLevel(lvl) {
  const n = Math.max(0, Math.floor(Number(lvl) || 0));
  return (n * (n + 1)) / 2;
}

export function skillUpgradeCost(currentLvl) {
  return Math.max(1, Math.floor(Number(currentLvl) || 0) + 1);
}

// Realistic WarEra mid-roll gear catalog (Weapon: ATK + Crit%; Helmet: Crit Damage%)
export const GEAR_CATALOG = {
  weapon: [
    { id: 'knife', code: 'knife', label: 'Knife', rarity: 'common', atk: 39, critChance: 2, usesAmmo: false, fallbackPrice: 1.5 },
    { id: 'gun', code: 'gun', label: 'Gun', rarity: 'uncommon', atk: 62, critChance: 6, usesAmmo: true, fallbackPrice: 4.5 },
    { id: 'rifle', code: 'rifle', label: 'Rifle', rarity: 'rare', atk: 90, critChance: 11, usesAmmo: true, fallbackPrice: 14.5 },
    { id: 'sniper', code: 'sniper', label: 'Sniper', rarity: 'epic', atk: 122, critChance: 17, usesAmmo: true, fallbackPrice: 51 },
    { id: 'tank', code: 'tank', label: 'Tank', rarity: 'legendary', atk: 168, critChance: 29, usesAmmo: true, fallbackPrice: 159 },
    { id: 'jet', code: 'jet', label: 'Jet', rarity: 'mythic', atk: 220, critChance: 32, usesAmmo: true, fallbackPrice: 405 },
  ],
  ammo: [
    { id: 'none', code: 'none', label: 'No Ammo', rarity: 'common', bonusPct: 0, fallbackPrice: 0 },
    { id: 'lightAmmo', code: 'lightAmmo', label: 'Light Ammo', rarity: 'uncommon', bonusPct: 10, fallbackPrice: 0.05 },
    { id: 'ammo', code: 'ammo', label: 'Ammo', rarity: 'rare', bonusPct: 20, fallbackPrice: 0.11 },
    { id: 'heavyAmmo', code: 'heavyAmmo', label: 'Heavy Ammo', rarity: 'epic', bonusPct: 40, fallbackPrice: 0.25 },
  ],
  helmet: [
    { id: 'none', code: 'helmet1', label: 'None', rarity: 'common', critDamages: 0, fallbackPrice: 0 },
    { id: 'helmet1', code: 'helmet1', label: 'Common Helm', rarity: 'common', critDamages: 18, fallbackPrice: 1.5 },
    { id: 'helmet2', code: 'helmet2', label: 'Uncommon Helm', rarity: 'uncommon', critDamages: 35, fallbackPrice: 4.5 },
    { id: 'helmet3', code: 'helmet3', label: 'Rare Helm', rarity: 'rare', critDamages: 58, fallbackPrice: 14.5 },
    { id: 'helmet4', code: 'helmet4', label: 'Epic Helm', rarity: 'epic', critDamages: 86, fallbackPrice: 51 },
    { id: 'helmet5', code: 'helmet5', label: 'Leg. Helm', rarity: 'legendary', critDamages: 120, fallbackPrice: 159 },
    { id: 'helmet6', code: 'helmet6', label: 'Mythic Helm', rarity: 'mythic', critDamages: 160, fallbackPrice: 405 },
  ],
  chest: [
    { id: 'none', code: 'chest1', label: 'None', rarity: 'common', armor: 0, fallbackPrice: 0 },
    { id: 'chest1', code: 'chest1', label: 'Common Chest', rarity: 'common', armor: 5, fallbackPrice: 1.5 },
    { id: 'chest2', code: 'chest2', label: 'Uncommon Chest', rarity: 'uncommon', armor: 9, fallbackPrice: 4.5 },
    { id: 'chest3', code: 'chest3', label: 'Rare Chest', rarity: 'rare', armor: 14, fallbackPrice: 14.5 },
    { id: 'chest4', code: 'chest4', label: 'Epic Chest', rarity: 'epic', armor: 29, fallbackPrice: 51 },
    { id: 'chest5', code: 'chest5', label: 'Leg. Chest', rarity: 'legendary', armor: 40, fallbackPrice: 159 },
    { id: 'chest6', code: 'chest6', label: 'Mythic Chest', rarity: 'mythic', armor: 60, fallbackPrice: 405 },
  ],
  gloves: [
    { id: 'none', code: 'gloves1', label: 'None', rarity: 'common', precision: 0, fallbackPrice: 0 },
    { id: 'gloves1', code: 'gloves1', label: 'Common Gloves', rarity: 'common', precision: 5, fallbackPrice: 1.5 },
    { id: 'gloves2', code: 'gloves2', label: 'Uncommon Gloves', rarity: 'uncommon', precision: 9, fallbackPrice: 4.5 },
    { id: 'gloves3', code: 'gloves3', label: 'Rare Gloves', rarity: 'rare', precision: 14, fallbackPrice: 14.5 },
    { id: 'gloves4', code: 'gloves4', label: 'Epic Gloves', rarity: 'epic', precision: 24, fallbackPrice: 51 },
    { id: 'gloves5', code: 'gloves5', label: 'Leg. Gloves', rarity: 'legendary', precision: 40, fallbackPrice: 159 },
    { id: 'gloves6', code: 'gloves6', label: 'Mythic Gloves', rarity: 'mythic', precision: 60, fallbackPrice: 405 },
  ],
  pants: [
    { id: 'none', code: 'pants1', label: 'None', rarity: 'common', armor: 0, fallbackPrice: 0 },
    { id: 'pants1', code: 'pants1', label: 'Common Pants', rarity: 'common', armor: 5, fallbackPrice: 1.5 },
    { id: 'pants2', code: 'pants2', label: 'Uncommon Pants', rarity: 'uncommon', armor: 9, fallbackPrice: 4.5 },
    { id: 'pants3', code: 'pants3', label: 'Rare Pants', rarity: 'rare', armor: 14, fallbackPrice: 14.5 },
    { id: 'pants4', code: 'pants4', label: 'Epic Pants', rarity: 'epic', armor: 29, fallbackPrice: 51 },
    { id: 'pants5', code: 'pants5', label: 'Leg. Pants', rarity: 'legendary', armor: 39, fallbackPrice: 159 },
    { id: 'pants6', code: 'pants6', label: 'Mythic Pants', rarity: 'mythic', armor: 58, fallbackPrice: 405 },
  ],
  boots: [
    { id: 'none', code: 'boots1', label: 'None', rarity: 'common', dodge: 0, fallbackPrice: 0 },
    { id: 'boots1', code: 'boots1', label: 'Common Boots', rarity: 'common', dodge: 5, fallbackPrice: 1.5 },
    { id: 'boots2', code: 'boots2', label: 'Uncommon Boots', rarity: 'uncommon', dodge: 9, fallbackPrice: 4.5 },
    { id: 'boots3', code: 'boots3', label: 'Rare Boots', rarity: 'rare', dodge: 14, fallbackPrice: 14.5 },
    { id: 'boots4', code: 'boots4', label: 'Epic Boots', rarity: 'epic', dodge: 23, fallbackPrice: 51 },
    { id: 'boots5', code: 'boots5', label: 'Leg. Boots', rarity: 'legendary', dodge: 40, fallbackPrice: 159 },
    { id: 'boots6', code: 'boots6', label: 'Mythic Boots', rarity: 'mythic', dodge: 60, fallbackPrice: 405 },
  ],
  food: [
    { id: 'bread', code: 'bread', label: 'Bread', rarity: 'common', healPct: 10, fallbackPrice: 1.5 },
    { id: 'steak', code: 'steak', label: 'Steak', rarity: 'uncommon', healPct: 15, fallbackPrice: 4.0 },
    { id: 'cookedFish', code: 'cookedFish', label: 'Cooked Fish', rarity: 'rare', healPct: 20, fallbackPrice: 8.2 },
  ],
  pill: [
    { id: 'off', code: 'cocain', label: 'Off', rarity: 'common', active: false, fallbackPrice: 0 },
    { id: 'on', code: 'cocain', label: 'Pill (+60%)', rarity: 'epic', active: true, fallbackPrice: 34 },
  ],
};

export const ARMOR_SLOTS = ['helmet', 'chest', 'gloves', 'pants', 'boots'];
export const EQUIP_GEAR_SLOTS = ['weapon', 'helmet', 'chest', 'gloves', 'pants', 'boots'];
export const ALL_GEAR_SLOTS = ['weapon', 'ammo', 'helmet', 'chest', 'gloves', 'pants', 'boots', 'food', 'pill'];

export const GEAR_BY_SLOT_ID = Object.fromEntries(
  Object.entries(GEAR_CATALOG).map(([slot, list]) => [
    slot,
    Object.fromEntries(list.map((it) => [it.id, it])),
  ])
);

export function getGearItem(slot, id) {
  return GEAR_BY_SLOT_ID[slot]?.[id] || GEAR_CATALOG[slot]?.[0] || null;
}

/**
 * Enforces WarEra's strict weapon+ammo legality rule:
 * - Knife cannot equip ammo -> 'none'
 * - Firearms (gun/rifle/sniper/tank/jet) MUST equip lightAmmo, ammo, or heavyAmmo
 */
export function normalizeGearAmmo(gear) {
  if (!gear || typeof gear !== 'object') return gear;
  const weapon = getGearItem('weapon', gear.weapon);
  if (!weapon?.usesAmmo) {
    gear.ammo = 'none';
  } else if (!LEGAL_FIREARM_AMMO.includes(gear.ammo)) {
    gear.ammo = 'lightAmmo';
  }
  return gear;
}

export function getScrapPrice(snapshot) {
  const p = snapshot?.prices;
  const v = Number(p?.scraps ?? p?.scrap);
  return Number.isFinite(v) && v > 0 ? v : 0.25;
}

export function resolveItemPrice(slot, item, snapshot = null) {
  if (!item || item.id === 'none' || item.id === 'off') return 0;

  if (EQUIP_GEAR_SLOTS.includes(slot)) {
    const codeEntry = snapshot?.itemMarketByCode?.[item.id] ?? snapshot?.itemMarketByCode?.[item.code];
    const codeOk = codeEntry && Number(codeEntry.price) > 0 && (Number(codeEntry.n) >= 3 || codeEntry.fromAvg);
    if (codeOk) return Number(codeEntry.price);
    const rarEntry = snapshot?.itemMarketByRarity?.[item.rarity];
    const rarOk = rarEntry && Number(rarEntry.price) > 0 && (Number(rarEntry.n) >= 3 || rarEntry.fromAvg);
    if (rarOk) return Number(rarEntry.price);
    const scrapUnit = getScrapPrice(snapshot);
    const scraps = SCRAPS_AT_100[item.rarity] || 6;
    const mult = FALLBACK_MARKET_MULT[item.rarity] || 1.0;
    return scraps * scrapUnit * mult;
  }

  const prices = snapshot?.prices || {};
  const live = Number(prices[item.id] ?? prices[item.code]);
  if (Number.isFinite(live) && live > 0) return live;
  return Number(item.fallbackPrice) || 0;
}

export function getSkillDef(id, snapshot = null) {
  const baseDef = SKILL_BY_ID[id];
  if (!baseDef) return null;
  const ov = snapshot?.skillConfig?.[id];
  if (!ov || typeof ov !== 'object') return baseDef;
  return {
    ...baseDef,
    base: Number.isFinite(Number(ov.base)) ? Number(ov.base) : baseDef.base,
    perLvl: Number.isFinite(Number(ov.perLvl)) ? Number(ov.perLvl) : baseDef.perLvl,
    perMast: Number.isFinite(Number(ov.perMast)) ? Number(ov.perMast) : baseDef.perMast,
    maxLvl: Number.isFinite(Number(ov.maxLvl)) ? Number(ov.maxLvl) : baseDef.maxLvl,
  };
}

/**
 * Resolves primary (and secondary weapon crit) stat for a gear slot, using:
 * 1) player's exact rolled item stat when equipped slot matches live snapshot,
 * 2) gameConfig midpoint if present,
 * 3) verified GEAR_CATALOG mid-roll default.
 */
export function resolveGearStat(slot, item, snapshot = null, { useMarketAvg = false } = {}) {
  if (!item) return { value: 0, critChance: 0, isRolled: false };
  const rolled = snapshot?.equippedRolledStats?.[slot];
  const rolledCrit = slot === 'weapon' ? snapshot?.equippedRolledStats?.weaponCrit : null;
  const isEquippedMatch = Boolean(
    !useMarketAvg &&
    snapshot?.source === 'live' &&
    snapshot?.gear?.[slot] &&
    snapshot.gear[slot] === item.id
  );
  if (isEquippedMatch && Number.isFinite(Number(rolled))) {
    return {
      value: Number(rolled),
      critChance: slot === 'weapon'
        ? (Number.isFinite(Number(rolledCrit)) ? Number(rolledCrit) : (item.critChance || 0))
        : 0,
      isRolled: true,
    };
  }

  const cat = snapshot?.itemCatalogStats?.[item.id];
  if (slot === 'weapon') {
    return {
      value: Number.isFinite(Number(cat?.attack)) ? Number(cat.attack) : (item.atk || 0),
      critChance: Number.isFinite(Number(cat?.criticalChance)) ? Number(cat.criticalChance) : (item.critChance || 0),
      isRolled: false,
    };
  }
  if (slot === 'helmet') {
    return { value: Number.isFinite(Number(cat?.criticalDamages)) ? Number(cat.criticalDamages) : (item.critDamages || 0), critChance: 0, isRolled: false };
  }
  if (slot === 'chest' || slot === 'pants') {
    return { value: Number.isFinite(Number(cat?.armor)) ? Number(cat.armor) : (item.armor || 0), critChance: 0, isRolled: false };
  }
  if (slot === 'gloves') {
    return { value: Number.isFinite(Number(cat?.precision)) ? Number(cat.precision) : (item.precision || 0), critChance: 0, isRolled: false };
  }
  if (slot === 'boots') {
    return { value: Number.isFinite(Number(cat?.dodge)) ? Number(cat.dodge) : (item.dodge || 0), critChance: 0, isRolled: false };
  }
  return { value: 0, critChance: 0, isRolled: false };
}

export function cloneState(state) {
  return {
    level: Number(state.level) || 1,
    masteryPoints: Number(state.masteryPoints) || 0,
    gearUseMarketAvg: Boolean(state.gearUseMarketAvg),
    skills: { ...(state.skills || {}) },
    mastery: { ...(state.mastery || {}) },
    gear: { ...(state.gear || {}) },
    settings: { ...(state.settings || {}) },
    locks: {
      allSkills: Boolean(state.locks?.allSkills),
      allGear: Boolean(state.locks?.allGear),
      skills: { ...(state.locks?.skills || {}) },
      gear: { ...(state.locks?.gear || {}) },
    },
  };
}

export function createDefaultState(snapshot = null) {
  const isLive = Boolean(snapshot?.source === 'live' && snapshot?.skills);
  const skills = {};
  const mastery = {};
  // Realistic Lv.37 sample build: 143 / 148 SP (5 SP unspent)
  const defaultSkills = {
    attack: 0,
    precision: 5,
    criticalChance: 0,
    criticalDamages: 0,
    armor: 6,
    dodge: 5,
    health: 6,
    lootChance: 9,
    hunger: 4,
    energy: 2,
    production: 2,
    companies: 4,
    management: 0,
  };

  for (const def of SKILL_DEFS) {
    skills[def.id] = isLive
      ? clamp(Math.round(Number(snapshot.skills[def.id]) || 0), 0, def.maxLvl)
      : defaultSkills[def.id];
    mastery[def.id] = isLive
      ? clamp(Math.round(Number(snapshot.mastery?.[def.id]) || 0), 0, 10)
      : 0;
  }

  const gear = isLive && snapshot.gear
    ? {
        weapon: snapshot.gear.weapon || 'knife',
        ammo: snapshot.gear.ammo || 'none',
        helmet: snapshot.gear.helmet || 'none',
        chest: snapshot.gear.chest || 'none',
        gloves: snapshot.gear.gloves || 'none',
        pants: snapshot.gear.pants || 'none',
        boots: snapshot.gear.boots || 'none',
        food: snapshot.gear.food || 'cookedFish',
        pill: snapshot.gear.pill || (snapshot.hasActiveBuff ? 'on' : 'off'),
      }
    : {
        weapon: 'knife',
        ammo: 'none',
        helmet: 'none',
        chest: 'chest3',
        gloves: 'gloves3',
        pants: 'pants3',
        boots: 'boots3',
        food: 'cookedFish',
        pill: 'on',
      };
  normalizeGearAmmo(gear);

  const level = isLive ? clamp(Math.round(Number(snapshot.level) || 37), 1, 120) : 37;
  // masteryPoints represents EXTRA bonus mastery points on top of level-derived (max(0, level - 50))
  const masteryPoints = 0;

  const milBonus = Number.isFinite(Number(snapshot?.militaryRankBonusPct))
    ? Number(snapshot.militaryRankBonusPct)
    : militaryRankBonusPct(snapshot?.militaryRank || 88);

  const ownedComp = Number(snapshot?.ownedCompaniesCount);
  const compCapDefault = Number.isFinite(ownedComp) && ownedComp > 0
    ? ownedComp
    : Math.max(1, 2 + (skills.companies || 0));

  const energyOff = Number(snapshot?.liveSkillOffsets?.energy) || 0;
  const energyCap = 100 + (skills.energy || 0) * 10 + energyOff;
  const defaultEnergyWork = Math.max(0, energyCap - (compCapDefault > 0 ? 21 : 0));
  const hasMu = snapshot?.hasMu !== undefined ? Boolean(snapshot.hasMu) : true;

  return {
    level,
    masteryPoints,
    gearUseMarketAvg: false,
    skills,
    mastery,
    gear,
    settings: {
      minNetPerDay: 0,
      minDamagePerDay: 0,
      militaryRankBonusPct: milBonus,
      battleBonusPct: Number.isFinite(Number(snapshot?.defaultBattleBonusPct))
        ? Number(snapshot.defaultBattleBonusPct)
        : 50,
      bountyPer1M: Number.isFinite(Number(snapshot?.defaultBountyPer1M))
        ? Number(snapshot.defaultBountyPer1M)
        : 0,
      activeHours: 24, // 24h full cycle when Pill OFF; auto-caps to 1.8x (8h buff window) when Pill ON
      energyWork: defaultEnergyWork,
      energyAuto: true,
      companiesPolicy: 'cap',
      companiesCap: compCapDefault,
      muHelpHp: hasMu ? 20 : 0, // 0 | 10 | 20
      includeScrap: true,
      includeCases: true,
      includeMissions: true,
      includeLeagues: true,
      autoLootEv: true,
      customLootPer1M: 238,
      strategicBonus: true,
      tournamentBonus: false,
    },
    locks: {
      allSkills: false,
      allGear: false,
      skills: {},
      gear: {},
    },
  };
}

export function computeSpBudget(level, snapshot = null) {
  const lvl = clamp(Math.round(Number(level) || 1), 1, 120);
  if (
    snapshot?.source === 'live' &&
    Number.isFinite(Number(snapshot.playerSpBudget)) &&
    lvl === Math.round(Number(snapshot.level) || lvl)
  ) {
    return Math.max(0, Math.round(Number(snapshot.playerSpBudget)));
  }
  return Math.min(50, lvl) * 4;
}

export function computeMasteryBudget(level, extraMastery = 0, snapshot = null) {
  const lvl = clamp(Math.round(Number(level) || 1), 1, 120);
  const extra = Math.max(0, Math.round(Number(extraMastery) || 0));
  if (snapshot?.source === 'live' && snapshot.masteryPointsTotal != null && Number.isFinite(Number(snapshot.masteryPointsTotal))) {
    const snapLvl = Math.round(Number(snapshot.level) || lvl);
    const lvlDelta = Math.max(0, lvl - 50) - Math.max(0, snapLvl - 50);
    return Math.max(0, Math.round(Number(snapshot.masteryPointsTotal)) + lvlDelta + extra);
  }
  return Math.max(0, lvl - 50) + extra;
}

export function isSkillLocked(state, skillId) {
  if (state.locks?.allSkills) return true;
  if (state.locks?.skills?.[skillId]) return true;
  if (skillId === 'companies' && state.settings?.companiesPolicy === 'keep') return true;
  return false;
}

export function isGearLocked(state, slot) {
  if (state.locks?.allGear) return true;
  return Boolean(state.locks?.gear?.[slot]);
}

/**
 * Pure deterministic simulation of a WarEra build over one day.
 */
export function evaluateBuild(state, snapshot = null) {
  const s = state.settings || {};
  const offsets = s.strategicBonus !== false ? (snapshot?.liveSkillOffsets || {}) : {};
  const sk = (id) => clamp(Math.round(Number(state.skills?.[id]) || 0), 0, getSkillDef(id, snapshot)?.maxLvl ?? 10);
  const ms = (id) => clamp(Math.round(Number(state.mastery?.[id]) || 0), 0, 10);
  const statOf = (id) => {
    const def = getSkillDef(id, snapshot);
    const off = Number.isFinite(Number(offsets[id])) ? Number(offsets[id]) : 0;
    return def.base + sk(id) * def.perLvl + ms(id) * def.perMast + off;
  };

  // Gear items & live prices (enforce strict weapon+ammo rule without mutating caller)
  const weapon = getGearItem('weapon', state.gear?.weapon);
  const rawAmmoId = weapon.usesAmmo
    ? (LEGAL_FIREARM_AMMO.includes(state.gear?.ammo) ? state.gear.ammo : 'lightAmmo')
    : 'none';
  const ammo = getGearItem('ammo', rawAmmoId);
  const helmet = getGearItem('helmet', state.gear?.helmet);
  const chest = getGearItem('chest', state.gear?.chest);
  const gloves = getGearItem('gloves', state.gear?.gloves);
  const pants = getGearItem('pants', state.gear?.pants);
  const boots = getGearItem('boots', state.gear?.boots);
  const food = getGearItem('food', state.gear?.food);
  const pill = getGearItem('pill', state.gear?.pill);

  const useAvgFor = (slot) => Boolean(state.gearUseMarketAvg) && !isGearLocked(state, slot);
  const wStat = resolveGearStat('weapon', weapon, snapshot, { useMarketAvg: useAvgFor('weapon') });
  const hStat = resolveGearStat('helmet', helmet, snapshot, { useMarketAvg: useAvgFor('helmet') });
  const cStat = resolveGearStat('chest', chest, snapshot, { useMarketAvg: useAvgFor('chest') });
  const gStat = resolveGearStat('gloves', gloves, snapshot, { useMarketAvg: useAvgFor('gloves') });
  const pStat = resolveGearStat('pants', pants, snapshot, { useMarketAvg: useAvgFor('pants') });
  const bStat = resolveGearStat('boots', boots, snapshot, { useMarketAvg: useAvgFor('boots') });

  const weaponPrice = resolveItemPrice('weapon', weapon, snapshot);
  const ammoPrice = resolveItemPrice('ammo', ammo, snapshot);
  const helmetPrice = resolveItemPrice('helmet', helmet, snapshot);
  const chestPrice = resolveItemPrice('chest', chest, snapshot);
  const glovesPrice = resolveItemPrice('gloves', gloves, snapshot);
  const pantsPrice = resolveItemPrice('pants', pants, snapshot);
  const bootsPrice = resolveItemPrice('boots', boots, snapshot);
  const foodPrice = resolveItemPrice('food', food, snapshot);
  const pillPrice = pill.active ? resolveItemPrice('pill', pill, snapshot) : 0;

  const scrapPrice = getScrapPrice(snapshot);
  // Official WarEra Case 1 expected scrap yield (0.62*6 + 0.30*18 + 0.071*54 + 0.0085*162 + 0.0004*486 + 0.0001*1458)
  const case1ScrapFloor = 14.6712 * scrapPrice;
  const liveCase1 = Number(snapshot?.prices?.case1);
  const liveCase2 = Number(snapshot?.prices?.case2);
  const rawCase1 = Number.isFinite(liveCase1) && liveCase1 > 0
    ? liveCase1
    : (Number(snapshot?.caseEv) > 0 ? Number(snapshot.caseEv) : 3.8);
  const caseEv = Math.max(rawCase1, case1ScrapFloor);
  const eliteCaseEv = Number.isFinite(liveCase2) && liveCase2 > 0
    ? liveCase2
    : (Number(snapshot?.eliteCaseEv) > 0 ? Number(snapshot.eliteCaseEv) : 35.0);
  const ppCoinValue = Number(snapshot?.ppCoinValue) > 0 ? Number(snapshot.ppCoinValue) : 0.1045;
  const companyBaseNetPerDay = Number(snapshot?.companyBaseNetPerDay) > 0 ? Number(snapshot.companyBaseNetPerDay) : 31.49;

  // Derived combat stats
  const skillAtk = statOf('attack');
  const precisionRaw = statOf('precision') + gStat.value;
  const overflowAtk = Math.max(0, precisionRaw - 100) * 4;
  const p = clamp(precisionRaw, 0, 100) / 100;

  // Weapon adds Crit Chance; Helmet adds Crit Damage (exact WarEra wiki rule)
  // Crit Chance overflow >100% converts to +4% Crit Damage per 1% overflow
  const critChanceRaw = statOf('criticalChance') + (wStat.critChance || 0);
  const critChancePct = clamp(critChanceRaw, 0, 100);
  const critOverflowCdmg = Math.max(0, critChanceRaw - 100) * 4;
  const c = critChancePct / 100;
  const critDmgPct = Math.max(0, statOf('criticalDamages') + hStat.value + critOverflowCdmg);
  const d = critDmgPct / 100;

  const ammoBonusPct = weapon.usesAmmo ? ammo.bonusPct : 0;
  const rawBaseAtk = (skillAtk + wStat.value + overflowAtk) * (1 + ammoBonusPct / 100);

  // Multiplicative WarEra damage modifiers: Pill (+60%) × Military Rank × Battle Bonus
  const milRankBonusPct = Math.max(0, Number(s.militaryRankBonusPct) || 0);
  const battleBonusPct = Number(s.battleBonusPct) || 0;
  const extraBonusPct = s.tournamentBonus ? 12 : 0;
  const milMult = 1 + milRankBonusPct / 100;
  const sitMult = Math.max(0.1, 1 + (battleBonusPct + extraBonusPct) / 100);
  const pillMult = pill.active ? 1.60 : 1.0;
  const bonusMult = milMult * sitMult;
  const effectiveAtk = rawBaseAtk * pillMult * bonusMult;

  // WarEra combat: misses deal 0.5x baseAtk and cannot crit (matches tools/loot/engine.js)
  const avgDmgPerHit = effectiveAtk * ((1 - p) * 0.5 + p * (1 + c * d));

  // Armor & Dodge soft-cap diminishing returns: Math.round(100 * raw / (raw + 40)), capped at 90% (matches WarEra totalAfterSoftCap)
  const armorRaw = Math.max(0, statOf('armor') + cStat.value + pStat.value);
  const armorEff = Math.round(Math.min(90, (100 * armorRaw) / (armorRaw + 40)));
  const dodgeRaw = Math.max(0, statOf('dodge') + bStat.value);
  const dodgeEff = Math.round(Math.min(90, (100 * dodgeRaw) / (dodgeRaw + 40)));

  const hpMax = Math.max(10, statOf('health'));
  const hungerCap = Math.max(1, statOf('hunger'));
  const lootChancePct = Math.max(0, statOf('lootChance'));

  const hpCostPerHit = Math.max(1, 10 * (1 - armorEff / 100));
  const avgHpPerClick = Math.max(0.1, hpCostPerHit * (1 - dodgeEff / 100));

  // Active hours & Pill 8h buff window:
  // HP & Hunger regen 10%/h (bar holds 10h). Pill ON caps burst window to 1 full bar + 8h = 1.8x.
  const rawHrs = Number(s.activeHours);
  const activeHours = clamp(s.activeHours !== '' && s.activeHours != null && Number.isFinite(rawHrs) ? rawHrs : 24, 8, 24);
  const rawTicks = activeHours / 10;
  const effTicks = pill.active ? Math.min(rawTicks, 1.8) : rawTicks;
  const muHelpHp = clamp(Number(s.muHelpHp) || 0, 0, 40);
  const foodUnitsPerDay = Math.floor(hungerCap * effTicks + 1e-9);
  const dailyHpNatural = hpMax * effTicks;
  const dailyHpFood = foodUnitsPerDay * (hpMax * (food.healPct / 100));
  const dailyHpTotal = dailyHpNatural + dailyHpFood + muHelpHp;

  const hitsPerDay = dailyHpTotal / avgHpPerClick;
  const nonDodgedHits = hitsPerDay * (1 - dodgeEff / 100);
  const damagePerDay = hitsPerDay * avgDmgPerHit;
  const damageMillions = damagePerDay / 1_000_000;

  // Daily fighting costs
  const foodCost = foodUnitsPerDay * foodPrice;
  const ammoCost = weapon.usesAmmo ? hitsPerDay * ammoPrice : 0;
  const pillCost = pill.active ? pillPrice : 0;

  const armorPiecesPriceSum = helmetPrice + chestPrice + glovesPrice + pantsPrice + bootsPrice;
  const weaponWear = (hitsPerDay / 100) * weaponPrice;
  // Each equipped armor piece loses 1% durability per non-dodged hit (verified in-game)
  const armorWear = (nonDodgedHits / 100) * armorPiecesPriceSum;
  const fightCost = foodCost + ammoCost + pillCost + weaponWear + armorWear;

  // Scrap refund at 0% durability = 1/3 of fresh dismantle (2 * 3^tier scraps per broken piece)
  const weapScrapsPerBreak = SCRAPS_AT_0[weapon.rarity] || 2;
  const armorScrapsSum = [helmet, chest, gloves, pants, boots].reduce(
    (sum, piece) => sum + (piece.id === 'none' ? 0 : (SCRAPS_AT_0[piece.rarity] || 2)),
    0
  );
  const scrapRefund = s.includeScrap !== false
    ? ((hitsPerDay / 100) * weapScrapsPerBreak + (nonDodgedHits / 100) * armorScrapsSum) * scrapPrice
    : 0;

  // Economy skills & daily income (AE unaffected by Management; Employees +0.8%/MGMT pt additive over bonus)
  const energyCap = Math.max(100, statOf('energy'));
  const energyWorkCap = energyCap;
  const mgmtLevelVal = Math.max(0, statOf('management'));
  const companiesOwnedCap = Math.max(1, Math.floor(statOf('companies')));
  const rawCompCap = Number(s.companiesCap);
  const compCapInput = s.companiesCap !== '' && s.companiesCap != null && Number.isFinite(rawCompCap) ? rawCompCap : companiesOwnedCap;
  const companiesCount = s.companiesPolicy === 'cap'
    ? Math.min(companiesOwnedCap, clamp(Math.round(compCapInput), 1, 12))
    : companiesOwnedCap;
  const autoEnergyReserve = companiesCount > 0 ? 21 : 0;
  const energyWork = s.energyAuto
    ? Math.max(0, energyWorkCap - autoEnergyReserve)
    : clamp(Number(s.energyWork) || 0, 0, energyWorkCap);
  const productionPp = Math.max(1, statOf('production'));

  const energyRegenMult = activeHours / 10; // 2.4x at 24h (10%/h regen)
  const selfWorkIncome = ((energyWork * energyRegenMult) / 10) * productionPp * ppCoinValue;
  // Split company income into Automated Engine (unaffected by Management) + Employees (+0.8%/MGMT net)
  const autoEnginePerComp = companyBaseNetPerDay * (15.09 / 31.49);
  const employeesPerComp = companyBaseNetPerDay * (16.40 / 31.49);
  const autoEngineIncome = companiesCount * autoEnginePerComp;
  const employeesIncome = companiesCount * employeesPerComp * (1 + Math.max(0, mgmtLevelVal - 1) * 0.008);
  const companiesIncome = autoEngineIncome + employeesIncome;
  const missionsIncome = s.includeMissions !== false ? 72.89 : 0;
  const leaguesIncome = s.includeLeagues !== false ? 8.67 : 0;
  const ecoIncome = selfWorkIncome + companiesIncome + missionsIncome + leaguesIncome;

  // Fighting income (missed hits do NOT drop cases; 99% standard / 1% elite roll per drop; bounty defaults to 0)
  const bountyPer1M = Math.max(0, Number(s.bountyPer1M) || 0);
  const bountyIncome = damageMillions * bountyPer1M;
  const landedHits = hitsPerDay * p;
  const blendedCaseEv = caseEv * 0.99 + eliteCaseEv * 0.01;
  const casesIncome = s.includeCases !== false
    ? landedHits * (lootChancePct / 100) * blendedCaseEv
    : 0;
  const lootPer1M = s.autoLootEv !== false
    ? (Number(snapshot?.autoLootPer1M) > 0 ? Number(snapshot.autoLootPer1M) : 238)
    : Math.max(0, Number(s.customLootPer1M) || 0);
  const battleLootIncome = damageMillions * lootPer1M;
  const fightIncome = bountyIncome + casesIncome + battleLootIncome + scrapRefund;

  const netPerDay = ecoIncome + fightIncome - fightCost;
  const costPer1M = damageMillions > 0 ? fightCost / damageMillions : 0;

  // SP & Mastery accounting
  const spUsed = SKILL_DEFS.reduce((sum, def) => sum + skillSpCostForLevel(sk(def.id)), 0);
  const spBudget = computeSpBudget(state.level, snapshot);
  const spLeft = spBudget - spUsed;

  const masteryUsed = SKILL_DEFS.reduce((sum, def) => sum + ms(def.id), 0);
  const masteryBudget = computeMasteryBudget(state.level, state.masteryPoints, snapshot);
  const masteryLeft = masteryBudget - masteryUsed;

  return {
    kpis: {
      damagePerDay,
      damageK: damagePerDay / 1000,
      damageM: damageMillions,
      ecoIncome,
      fightIncome,
      fightCost,
      netPerDay,
      costPer1M,
    },
    combatStats: {
      skillAtk,
      weaponAtk: wStat.value,
      weaponCrit: wStat.critChance || 0,
      overflowAtk,
      baseAtk: rawBaseAtk,
      effectiveAtk,
      precisionRaw,
      precisionPct: p * 100,
      critChancePct,
      critDmgPct,
      ammoBonusPct,
      milRankBonusPct,
      battleBonusPct,
      extraBonusPct,
      pillMult,
      bonusMult,
      armorRaw,
      armorEff,
      dodgeRaw,
      dodgeEff,
      hpMax,
      hungerCap,
      lootChancePct,
      hpCostPerHit,
      avgHpPerClick,
      avgDmgPerHit,
      hitsPerDay,
      nonDodgedHits,
      dailyHpNatural,
      dailyHpFood,
      muHelpHp,
      activeHours,
      foodUnitsPerDay,
      energyCap,
      energyWork,
      energyWorkCap,
      productionPp,
      companiesCount,
      mgmtVal: mgmtLevelVal,
    },
    ledger: {
      foodCost,
      ammoCost,
      pillCost,
      weaponWear,
      armorWear,
      fightCost,
      selfWorkIncome,
      autoEngineIncome,
      employeesIncome,
      companiesIncome,
      ecoIncome,
      bountyIncome,
      casesIncome,
      battleLootIncome,
      scrapRefund,
      missionsIncome,
      leaguesIncome,
      fightIncome,
      totalIncome: ecoIncome + fightIncome,
      netPerDay,
    },
    sp: {
      used: spUsed,
      budget: spBudget,
      left: spLeft,
      masteryUsed,
      masteryBudget,
      masteryLeft,
    },
    gearResolved: {
      weapon,
      ammo,
      helmet,
      chest,
      gloves,
      pants,
      boots,
      food,
      pill,
      stats: {
        weapon: wStat,
        helmet: hStat,
        chest: cStat,
        gloves: gStat,
        pants: pStat,
        boots: bStat,
      },
      prices: {
        weapon: weaponPrice,
        ammo: ammoPrice,
        helmet: helmetPrice,
        chest: chestPrice,
        gloves: glovesPrice,
        pants: pantsPrice,
        boots: bootsPrice,
        food: foodPrice,
        pill: pillPrice,
      },
    },
    breakdown: {
      formulaBaseAtk: `(${Math.round(skillAtk)} skill + ${Math.round(wStat.value)} weap${wStat.isRolled ? ' [rolled]' : ''} + ${Math.round(overflowAtk)} prec overflow) × (1+${ammoBonusPct}% ammo) × ${pillMult.toFixed(2)}× pill × (1+${milRankBonusPct.toFixed(1)}% rank) × (1+${battleBonusPct + extraBonusPct}% battle) = ${Math.round(effectiveAtk)} eff. ATK`,
      formulaAvgDmg: `${Math.round(effectiveAtk)} × [(1 - ${(p * 100).toFixed(0)}%)×0.5 + ${(p * 100).toFixed(0)}%×(1 + ${critChancePct}%×${critDmgPct}%)] = ${Math.round(avgDmgPerHit)} avg/hit`,
      formulaHpPerHit: `max(1, 10×(1 - ${Math.round(armorEff)}%)) × (1 - ${Math.round(dodgeEff)}%) = ${avgHpPerClick.toFixed(2)} HP/hit (round(100×raw/(raw+40)))`,
      formulaDailyHits: `(${Math.round(dailyHpNatural)} natural [${effTicks.toFixed(1)}×] + ${Math.round(dailyHpFood)} food + ${muHelpHp} MU) / ${avgHpPerClick.toFixed(2)} = ${Math.round(hitsPerDay)} hits (${foodUnitsPerDay} food)`,
      formulaCostPer1M: `${fightCost.toFixed(1)}c / ${damageMillions.toFixed(3)}M = ${Math.round(costPer1M)}c per 1M · Cases: ${Math.round(landedHits)} landed × ${lootChancePct.toFixed(1)}% × ${blendedCaseEv.toFixed(2)}c (99% std / 1% elite) = ${casesIncome.toFixed(1)}c/d`,
      note: pill.active
        ? 'Pill active (+60% ATK multiplier). Set Battle Bonus to match your front (country, orders, bunker, alliance).'
        : 'Clean-room WarEra EV model using verified wiki formulas & live market prices.',
    },
  };
}
