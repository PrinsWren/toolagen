/**
 * Toolagen — Skill & Build Optimizer Pure Simulation Engine
 *
 * Clean-room daily combat & economy EV model grounded in verified WarEra rules:
 * - Military rank bonus % multiplies with situational battle bonus %.
 * - Precision > 100% converts to +4 flat Attack per 1% overflow.
 * - Misses deal 0.5x base Attack and cannot crit (matches tools/loot/engine.js).
 * - Armor & Dodge effectiveness: 100 * val / (val + 40), Armor capped at 90%.
 * - Weapon loses 1% durability per attack; armor wears only on non-dodged hits.
 * - Broken gear yields 6 * 3^tier scraps (matches tools/cases/engine.js).
 * - Derived efficiency metric: Cost / 1M dmg.
 * - Realistic default bounty rate: 50 cc / 1M dmg (0.05 cc / 1k dmg).
 */

import { SCRAPS_AT_100, FALLBACK_MARKET_MULT } from '../cases/engine.js?v=1.0.79-dev';
import { getGearIconSvg } from '../loot/engine.js?v=1.0.79-dev';

export { SCRAPS_AT_100, FALLBACK_MARKET_MULT, getGearIconSvg };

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
  { id: 'criticalChance', group: 'fight', name: 'Crit Chance', short: 'CRIT', base: 5, perLvl: 3, perMast: 2, unit: '%', maxLvl: 10 },
  { id: 'criticalDamages', group: 'fight', name: 'Crit Damage', short: 'CDMG', base: 60, perLvl: 15, perMast: 10, unit: '%', maxLvl: 10 },
  { id: 'armor', group: 'fight', name: 'Armor', short: 'ARM', base: 0, perLvl: 8, perMast: 5, unit: '', maxLvl: 10 },
  { id: 'dodge', group: 'fight', name: 'Dodge', short: 'DOD', base: 0, perLvl: 8, perMast: 5, unit: '', maxLvl: 10 },
  { id: 'health', group: 'fight', name: 'Health', short: 'HP', base: 50, perLvl: 20, perMast: 15, unit: '', maxLvl: 10 },
  { id: 'lootChance', group: 'fight', name: 'Loot Chance', short: 'LOOT', base: 5, perLvl: 1, perMast: 1, unit: '%', maxLvl: 10 },
  { id: 'hunger', group: 'fight', name: 'Hunger', short: 'HUN', base: 4, perLvl: 1, perMast: 0.5, unit: '', maxLvl: 10 },
  // Economy (4)
  { id: 'energy', group: 'eco', name: 'Energy', short: 'ENG', base: 30, perLvl: 10, perMast: 5, unit: '', maxLvl: 10 },
  { id: 'production', group: 'eco', name: 'Production', short: 'PROD', base: 10, perLvl: 3, perMast: 2, unit: ' PP', maxLvl: 10 },
  { id: 'companies', group: 'eco', name: 'Companies', short: 'COMP', base: 2, perLvl: 1, perMast: 0.5, unit: '', maxLvl: 10 },
  { id: 'management', group: 'eco', name: 'Management', short: 'MGMT', base: 0, perLvl: 6, perMast: 4, unit: '%', maxLvl: 10 },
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

export const GEAR_CATALOG = {
  weapon: [
    { id: 'knife', code: 'knife', label: 'Knife', rarity: 'common', atk: 65, usesAmmo: false, fallbackPrice: 4 },
    { id: 'gun', code: 'gun', label: 'Gun', rarity: 'uncommon', atk: 120, usesAmmo: true, fallbackPrice: 12 },
    { id: 'rifle', code: 'rifle', label: 'Rifle', rarity: 'rare', atk: 185, usesAmmo: true, fallbackPrice: 39 },
    { id: 'sniper', code: 'sniper', label: 'Sniper', rarity: 'epic', atk: 245, usesAmmo: true, fallbackPrice: 134 },
    { id: 'tank', code: 'tank', label: 'Tank', rarity: 'legendary', atk: 280, usesAmmo: true, fallbackPrice: 414 },
    { id: 'jet', code: 'jet', label: 'Jet', rarity: 'mythic', atk: 300, usesAmmo: true, fallbackPrice: 1052 },
  ],
  ammo: [
    { id: 'none', code: 'none', label: 'No Ammo', rarity: 'common', bonusPct: 0, fallbackPrice: 0 },
    { id: 'lightAmmo', code: 'lightAmmo', label: 'Light Ammo', rarity: 'uncommon', bonusPct: 10, fallbackPrice: 0.04 },
    { id: 'ammo', code: 'ammo', label: 'Ammo', rarity: 'rare', bonusPct: 20, fallbackPrice: 0.09 },
    { id: 'heavyAmmo', code: 'heavyAmmo', label: 'Heavy Ammo', rarity: 'epic', bonusPct: 40, fallbackPrice: 0.22 },
  ],
  helmet: [
    { id: 'none', code: 'helmet1', label: 'None', rarity: 'common', critChance: 0, fallbackPrice: 0 },
    { id: 'helmet1', code: 'helmet1', label: 'Common Helm', rarity: 'common', critChance: 4, fallbackPrice: 4 },
    { id: 'helmet2', code: 'helmet2', label: 'Uncommon Helm', rarity: 'uncommon', critChance: 8, fallbackPrice: 12 },
    { id: 'helmet3', code: 'helmet3', label: 'Rare Helm', rarity: 'rare', critChance: 14, fallbackPrice: 39 },
    { id: 'helmet4', code: 'helmet4', label: 'Epic Helm', rarity: 'epic', critChance: 20, fallbackPrice: 134 },
    { id: 'helmet5', code: 'helmet5', label: 'Leg. Helm', rarity: 'legendary', critChance: 28, fallbackPrice: 414 },
    { id: 'helmet6', code: 'helmet6', label: 'Mythic Helm', rarity: 'mythic', critChance: 36, fallbackPrice: 1052 },
  ],
  chest: [
    { id: 'none', code: 'chest1', label: 'None', rarity: 'common', armor: 0, fallbackPrice: 0 },
    { id: 'chest1', code: 'chest1', label: 'Common Chest', rarity: 'common', armor: 8, fallbackPrice: 4 },
    { id: 'chest2', code: 'chest2', label: 'Uncommon Chest', rarity: 'uncommon', armor: 16, fallbackPrice: 12 },
    { id: 'chest3', code: 'chest3', label: 'Rare Chest', rarity: 'rare', armor: 28, fallbackPrice: 39 },
    { id: 'chest4', code: 'chest4', label: 'Epic Chest', rarity: 'epic', armor: 40, fallbackPrice: 134 },
    { id: 'chest5', code: 'chest5', label: 'Leg. Chest', rarity: 'legendary', armor: 55, fallbackPrice: 414 },
    { id: 'chest6', code: 'chest6', label: 'Mythic Chest', rarity: 'mythic', armor: 72, fallbackPrice: 1052 },
  ],
  gloves: [
    { id: 'none', code: 'gloves1', label: 'None', rarity: 'common', precision: 0, fallbackPrice: 0 },
    { id: 'gloves1', code: 'gloves1', label: 'Common Gloves', rarity: 'common', precision: 5, fallbackPrice: 4 },
    { id: 'gloves2', code: 'gloves2', label: 'Uncommon Gloves', rarity: 'uncommon', precision: 10, fallbackPrice: 12 },
    { id: 'gloves3', code: 'gloves3', label: 'Rare Gloves', rarity: 'rare', precision: 16, fallbackPrice: 39 },
    { id: 'gloves4', code: 'gloves4', label: 'Epic Gloves', rarity: 'epic', precision: 22, fallbackPrice: 134 },
    { id: 'gloves5', code: 'gloves5', label: 'Leg. Gloves', rarity: 'legendary', precision: 30, fallbackPrice: 414 },
    { id: 'gloves6', code: 'gloves6', label: 'Mythic Gloves', rarity: 'mythic', precision: 38, fallbackPrice: 1052 },
  ],
  pants: [
    { id: 'none', code: 'pants1', label: 'None', rarity: 'common', armor: 0, fallbackPrice: 0 },
    { id: 'pants1', code: 'pants1', label: 'Common Pants', rarity: 'common', armor: 8, fallbackPrice: 4 },
    { id: 'pants2', code: 'pants2', label: 'Uncommon Pants', rarity: 'uncommon', armor: 16, fallbackPrice: 12 },
    { id: 'pants3', code: 'pants3', label: 'Rare Pants', rarity: 'rare', armor: 24, fallbackPrice: 39 },
    { id: 'pants4', code: 'pants4', label: 'Epic Pants', rarity: 'epic', armor: 36, fallbackPrice: 134 },
    { id: 'pants5', code: 'pants5', label: 'Leg. Pants', rarity: 'legendary', armor: 48, fallbackPrice: 414 },
    { id: 'pants6', code: 'pants6', label: 'Mythic Pants', rarity: 'mythic', armor: 64, fallbackPrice: 1052 },
  ],
  boots: [
    { id: 'none', code: 'boots1', label: 'None', rarity: 'common', dodge: 0, fallbackPrice: 0 },
    { id: 'boots1', code: 'boots1', label: 'Common Boots', rarity: 'common', dodge: 6, fallbackPrice: 4 },
    { id: 'boots2', code: 'boots2', label: 'Uncommon Boots', rarity: 'uncommon', dodge: 12, fallbackPrice: 12 },
    { id: 'boots3', code: 'boots3', label: 'Rare Boots', rarity: 'rare', dodge: 20, fallbackPrice: 39 },
    { id: 'boots4', code: 'boots4', label: 'Epic Boots', rarity: 'epic', dodge: 28, fallbackPrice: 134 },
    { id: 'boots5', code: 'boots5', label: 'Leg. Boots', rarity: 'legendary', dodge: 38, fallbackPrice: 414 },
    { id: 'boots6', code: 'boots6', label: 'Mythic Boots', rarity: 'mythic', dodge: 50, fallbackPrice: 1052 },
  ],
  food: [
    { id: 'bread', code: 'bread', label: 'Bread', rarity: 'common', healPct: 10, fallbackPrice: 0.9 },
    { id: 'steak', code: 'steak', label: 'Steak', rarity: 'uncommon', healPct: 15, fallbackPrice: 1.9 },
    { id: 'cookedFish', code: 'cookedFish', label: 'Cooked Fish', rarity: 'rare', healPct: 20, fallbackPrice: 3.4 },
  ],
  pill: [
    { id: 'off', code: 'cocain', label: 'Off', rarity: 'common', active: false, fallbackPrice: 0 },
    { id: 'on', code: 'cocain', label: 'Pill Cycle', rarity: 'epic', active: true, fallbackPrice: 35 },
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

export function getScrapPrice(snapshot) {
  const p = snapshot?.prices;
  const v = Number(p?.scraps ?? p?.scrap);
  return Number.isFinite(v) && v > 0 ? v : 0.65;
}

export function resolveItemPrice(slot, item, snapshot = null) {
  if (!item || item.id === 'none' || item.id === 'off') return 0;

  if (EQUIP_GEAR_SLOTS.includes(slot)) {
    const byCode = Number(snapshot?.itemMarketByCode?.[item.id]?.price ?? snapshot?.itemMarketByCode?.[item.code]?.price);
    if (Number.isFinite(byCode) && byCode > 0) return byCode;
    const byRarity = Number(snapshot?.itemMarketByRarity?.[item.rarity]?.price);
    if (Number.isFinite(byRarity) && byRarity > 0) return byRarity;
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
 * Returns the effective primary stat of a gear slot, using the player's actual
 * rolled item stat when the slot still holds their live equipped item.
 */
export function resolveGearStat(slot, item, snapshot = null) {
  if (!item) return { value: 0, isRolled: false };
  const rolled = snapshot?.equippedRolledStats?.[slot];
  const isEquippedMatch = Boolean(
    snapshot?.source === 'live' &&
    snapshot?.gear?.[slot] &&
    snapshot.gear[slot] === item.id &&
    Number.isFinite(Number(rolled))
  );
  if (isEquippedMatch) {
    return { value: Number(rolled), isRolled: true };
  }
  if (slot === 'weapon') return { value: item.atk || 0, isRolled: false };
  if (slot === 'helmet') return { value: item.critChance || 0, isRolled: false };
  if (slot === 'chest' || slot === 'pants') return { value: item.armor || 0, isRolled: false };
  if (slot === 'gloves') return { value: item.precision || 0, isRolled: false };
  if (slot === 'boots') return { value: item.dodge || 0, isRolled: false };
  return { value: 0, isRolled: false };
}

export function cloneState(state) {
  return {
    level: Number(state.level) || 1,
    masteryPoints: Number(state.masteryPoints) || 0,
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
  // Realistic Lv.37 sample build: 146 / 148 SP (2 SP unspent)
  const defaultSkills = {
    attack: 6,
    precision: 6,
    criticalChance: 2,
    criticalDamages: 3,
    armor: 5,
    dodge: 3,
    health: 4,
    lootChance: 5,
    hunger: 3,
    energy: 4,
    production: 5,
    companies: 5,
    management: 2,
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
        food: snapshot.gear.food || 'steak',
        pill: snapshot.gear.pill || (snapshot.hasActiveBuff ? 'on' : 'off'),
      }
    : {
        weapon: 'knife',
        ammo: 'none',
        helmet: 'helmet3',
        chest: 'chest3',
        gloves: 'gloves2',
        pants: 'pants2',
        boots: 'boots1',
        food: 'steak',
        pill: 'off',
      };

  const level = isLive ? clamp(Math.round(Number(snapshot.level) || 37), 1, 120) : 37;
  const masteryPoints = isLive
    ? Math.max(0, Math.round(Number(snapshot.masteryPoints) || 0))
    : Math.max(0, level - 50);

  const milBonus = Number.isFinite(Number(snapshot?.militaryRankBonusPct))
    ? Number(snapshot.militaryRankBonusPct)
    : militaryRankBonusPct(snapshot?.militaryRank || 33);

  const ownedComp = Number(snapshot?.ownedCompaniesCount);
  const compCapDefault = Number.isFinite(ownedComp) && ownedComp > 0
    ? ownedComp
    : Math.max(1, 2 + (skills.companies || 0));

  return {
    level,
    masteryPoints,
    skills,
    mastery,
    gear,
    settings: {
      minNetPerDay: 0,
      minDamagePerDay: 0,
      militaryRankBonusPct: milBonus,
      battleBonusPct: 20,
      bountyPer1M: Number.isFinite(Number(snapshot?.defaultBountyPer1M))
        ? Number(snapshot.defaultBountyPer1M)
        : 50,
      energyWork: 70,
      energyAuto: false,
      companiesPolicy: 'auto', // 'auto' | 'keep' | 'cap'
      companiesCap: compCapDefault,
      muHelpHp: 10, // 0 | 10 | 20
      includeScrap: true,
      includeCases: true,
      includeMissions: true,
      includeLeagues: true,
      autoLootEv: true,
      customLootPer1M: 40,
      strategicBonus: false,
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
  if (
    snapshot?.source === 'live' &&
    Number.isFinite(Number(snapshot.masteryPointsTotal)) &&
    lvl === Math.round(Number(snapshot.level) || lvl)
  ) {
    return Math.max(0, Math.round(Number(snapshot.masteryPointsTotal)));
  }
  return Math.max(0, lvl - 50) + Math.max(0, Math.round(Number(extraMastery) || 0));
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
 * Pure deterministic simulation of a WarEra build over 24 hours.
 */
export function evaluateBuild(state, snapshot = null) {
  const s = state.settings || {};
  const sk = (id) => clamp(Math.round(Number(state.skills?.[id]) || 0), 0, getSkillDef(id, snapshot)?.maxLvl ?? 10);
  const ms = (id) => clamp(Math.round(Number(state.mastery?.[id]) || 0), 0, 10);
  const statOf = (id) => {
    const def = getSkillDef(id, snapshot);
    return def.base + sk(id) * def.perLvl + ms(id) * def.perMast;
  };

  // Gear items & live prices
  const weapon = getGearItem('weapon', state.gear?.weapon);
  const rawAmmo = getGearItem('ammo', state.gear?.ammo);
  const ammo = weapon.usesAmmo ? rawAmmo : getGearItem('ammo', 'none');
  const helmet = getGearItem('helmet', state.gear?.helmet);
  const chest = getGearItem('chest', state.gear?.chest);
  const gloves = getGearItem('gloves', state.gear?.gloves);
  const pants = getGearItem('pants', state.gear?.pants);
  const boots = getGearItem('boots', state.gear?.boots);
  const food = getGearItem('food', state.gear?.food);
  const pill = getGearItem('pill', state.gear?.pill);

  const wStat = resolveGearStat('weapon', weapon, snapshot);
  const hStat = resolveGearStat('helmet', helmet, snapshot);
  const cStat = resolveGearStat('chest', chest, snapshot);
  const gStat = resolveGearStat('gloves', gloves, snapshot);
  const pStat = resolveGearStat('pants', pants, snapshot);
  const bStat = resolveGearStat('boots', boots, snapshot);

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
  const liveCase1 = Number(snapshot?.prices?.case1);
  const liveCase2 = Number(snapshot?.prices?.case2);
  const caseEv = Number.isFinite(liveCase1) && liveCase1 > 0
    ? liveCase1
    : (Number(snapshot?.caseEv) > 0 ? Number(snapshot.caseEv) : 3.2);
  const eliteCaseEv = Number.isFinite(liveCase2) && liveCase2 > 0
    ? liveCase2
    : (Number(snapshot?.eliteCaseEv) > 0 ? Number(snapshot.eliteCaseEv) : 28.0);
  const ppCoinValue = Number(snapshot?.ppCoinValue) > 0 ? Number(snapshot.ppCoinValue) : 0.48;
  const companyBaseNetPerDay = Number(snapshot?.companyBaseNetPerDay) > 0 ? Number(snapshot.companyBaseNetPerDay) : 34.0;

  // Derived combat stats
  const skillAtk = statOf('attack');
  const precisionRaw = statOf('precision') + gStat.value;
  const overflowAtk = Math.max(0, precisionRaw - 100) * 4;
  const p = clamp(precisionRaw, 0, 100) / 100;

  const critChanceRaw = statOf('criticalChance') + hStat.value;
  const critChancePct = clamp(critChanceRaw, 0, 100);
  const c = critChancePct / 100;
  const critDmgPct = Math.max(0, statOf('criticalDamages'));
  const d = critDmgPct / 100;

  const ammoBonusPct = weapon.usesAmmo ? ammo.bonusPct : 0;
  const baseAtk = (skillAtk + wStat.value + overflowAtk) * (1 + ammoBonusPct / 100);

  // Military Rank Bonus % multiplies with situational Battle Bonus % (WarEra wiki rule)
  const milRankBonusPct = Math.max(0, Number(s.militaryRankBonusPct) || 0);
  const battleBonusPct = Number(s.battleBonusPct) || 0;
  const extraBonusPct = (s.strategicBonus ? 8 : 0) + (s.tournamentBonus ? 12 : 0);
  const milMult = 1 + milRankBonusPct / 100;
  const sitMult = Math.max(0.1, 1 + (battleBonusPct + extraBonusPct) / 100);
  const bonusMult = milMult * sitMult;
  // Pill gives +60% for 8h and -60% for 16h; players fighting timed bursts on buff realize ~1.25x daily effective output
  const pillMult = pill.active ? 1.25 : 1.0;

  // WarEra combat: misses deal 0.5x baseAtk and cannot crit (matches tools/loot/engine.js)
  const avgDmgPerHit = baseAtk * ((1 - p) * 0.5 + p * (1 + c * d)) * bonusMult * pillMult;

  const armorRaw = Math.max(0, statOf('armor') + cStat.value + pStat.value);
  const armorEff = Math.min(90, (100 * armorRaw) / (armorRaw + 40));
  const dodgeRaw = Math.max(0, statOf('dodge') + bStat.value);
  const dodgeEff = Math.min(90, (100 * dodgeRaw) / (dodgeRaw + 40));

  const hpMax = Math.max(10, statOf('health'));
  const hungerCap = Math.max(1, statOf('hunger'));
  const lootChancePct = Math.max(0, statOf('lootChance'));

  const hpCostPerHit = Math.max(1, 10 * (1 - armorEff / 100));
  const avgHpPerClick = Math.max(0.5, hpCostPerHit * (1 - dodgeEff / 100));

  const muHelpHp = clamp(Number(s.muHelpHp) || 0, 0, 40);
  const foodUnitsPerDay = hungerCap * 2.4;
  const dailyHpNatural = hpMax * 2.4;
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

  // Economy skills & daily income
  const energyCap = Math.max(30, statOf('energy'));
  const dailyEnergy = energyCap * 2.4;
  const energyWorkCap = Math.min(dailyEnergy, 140);
  const energyWork = clamp(Number(s.energyWork) || 0, 0, energyWorkCap);
  const productionPp = Math.max(1, statOf('production'));
  const mgmtPct = Math.max(0, statOf('management'));
  const companiesOwnedCap = Math.max(1, Math.floor(statOf('companies')));
  const companiesCount = s.companiesPolicy === 'cap'
    ? Math.min(companiesOwnedCap, clamp(Math.round(Number(s.companiesCap) || companiesOwnedCap), 1, 12))
    : companiesOwnedCap;

  const selfWorkIncome = (energyWork / 10) * productionPp * ppCoinValue;
  const companiesIncome = companiesCount * companyBaseNetPerDay * (1 + mgmtPct / 100);
  const strategicEco = s.strategicBonus ? companiesIncome * 0.08 : 0;
  const ecoIncome = selfWorkIncome + companiesIncome + strategicEco;

  // Fighting income (bountyPer1M is realistic WarEra cc / 1M dmg, e.g. 50 cc/1M)
  const bountyPer1M = Math.max(0, Number(s.bountyPer1M) || 0);
  const bountyIncome = damageMillions * bountyPer1M;
  const casesIncome = s.includeCases !== false
    ? hitsPerDay * (lootChancePct / 100) * caseEv +
      hitsPerDay * (lootChancePct / 10_000) * eliteCaseEv
    : 0;
  const lootPer1M = s.autoLootEv !== false
    ? (Number(snapshot?.autoLootPer1M) > 0 ? Number(snapshot.autoLootPer1M) : 40)
    : Math.max(0, Number(s.customLootPer1M) || 0);
  const battleLootIncome = damageMillions * lootPer1M;
  const missionsIncome = s.includeMissions !== false ? 25 : 0;
  const leaguesIncome = s.includeLeagues !== false ? 40 : 0;
  const fightIncome = bountyIncome + casesIncome + battleLootIncome + scrapRefund + missionsIncome + leaguesIncome;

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
      overflowAtk,
      baseAtk,
      precisionRaw,
      precisionPct: p * 100,
      critChancePct,
      critDmgPct,
      ammoBonusPct,
      milRankBonusPct,
      battleBonusPct,
      extraBonusPct,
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
      foodUnitsPerDay,
      energyCap,
      energyWork,
      energyWorkCap,
      productionPp,
      companiesCount,
      mgmtPct,
    },
    ledger: {
      foodCost,
      ammoCost,
      pillCost,
      weaponWear,
      armorWear,
      fightCost,
      selfWorkIncome,
      companiesIncome: companiesIncome + strategicEco,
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
      formulaBaseAtk: `(${Math.round(skillAtk)} skill + ${Math.round(wStat.value)} weap${wStat.isRolled ? ' [rolled]' : ''} + ${Math.round(overflowAtk)} prec overflow) × (1 + ${ammoBonusPct}%) = ${Math.round(baseAtk)}`,
      formulaAvgDmg: `${Math.round(baseAtk)} × [(1 - ${(p * 100).toFixed(0)}%)×0.5 + ${(p * 100).toFixed(0)}%×(1 + ${critChancePct}%×${critDmgPct}%)] × (1+${milRankBonusPct.toFixed(1)}% rank) × (1+${battleBonusPct + extraBonusPct}% battle) × ${pillMult.toFixed(2)}× pill = ${Math.round(avgDmgPerHit)}`,
      formulaHpPerHit: `max(1, 10×(1 - ${armorEff.toFixed(1)}%)) × (1 - ${dodgeEff.toFixed(1)}%) = ${avgHpPerClick.toFixed(2)} HP/hit`,
      formulaDailyHits: `(${Math.round(dailyHpNatural)} natural + ${Math.round(dailyHpFood)} food + ${muHelpHp} MU) / ${avgHpPerClick.toFixed(2)} = ${Math.round(hitsPerDay)} hits/day`,
      formulaCostPer1M: `${fightCost.toFixed(1)}c / ${damageMillions.toFixed(3)}M = ${Math.round(costPer1M)}c per 1M dmg · Cases: ${Math.round(hitsPerDay)}×${lootChancePct.toFixed(1)}%×${caseEv.toFixed(2)}c = ${casesIncome.toFixed(1)}c/d`,
      note: pill.active
        ? 'Pill cycle assumes burst fighting on the 8h +60% buff window (~1.25× effective daily multiplier).'
        : 'All values are clean-room expected daily averages using verified WarEra formulas & live prices.',
    },
  };
}
