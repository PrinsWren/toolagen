/**
 * Toolagen — Skill & Build Optimizer API Loader
 *
 * Strictly read-only GET queries via WarEra's official public tRPC API.
 * Hydrates player level, all 13 skills & mastery levels, equipped gear,
 * live item prices, and static gameConfig into a pure BuilderSnapshot.
 */

import {
  trpcGet,
  sessionCache,
  extractUserIdFromInput,
  searchPlayerSuggestions,
} from '../../js/warera-api.js?v=1.0.77-dev';
import { GEAR_CATALOG, SKILL_DEFS } from './engine.js?v=1.0.77-dev';

export const DEFAULT_DEMO_SNAPSHOT = {
  source: 'demo',
  username: 'Demo Commander',
  level: 37,
  masteryPoints: 0,
  prices: {
    knife: 18,
    gun: 72,
    rifle: 310,
    sniper: 890,
    tank: 2600,
    jet: 7800,
    lightAmmo: 0.08,
    ammo: 0.16,
    heavyAmmo: 0.34,
    bread: 2.1,
    steak: 4.2,
    cookedFish: 7.4,
    cocain: 85,
    scrap: 0.65,
  },
  caseEv: 2.15,
  eliteCaseEv: 28.0,
  ppCoinValue: 0.48,
  companyBaseNetPerDay: 34.0,
  autoLootPer1M: 240,
};

function matchGearId(slot, rawCode) {
  const code = String(rawCode || '').trim();
  if (!code) return null;
  const list = GEAR_CATALOG[slot] || [];
  const exact = list.find((item) => item.id === code || item.code === code);
  return exact ? exact.id : null;
}

function extractSkillsAndMastery(rawUser) {
  const skillsObj = rawUser?.skills || {};
  const skills = {};
  const mastery = {};
  let spentSum = 0;

  for (const def of SKILL_DEFS) {
    const entry = skillsObj[def.id];
    const lvl = Math.max(0, Math.min(def.maxLvl, Math.round(Number(entry?.level ?? 0))));
    const mast = Math.max(0, Math.min(10, Math.round(Number(entry?.masteryLevel ?? entry?.mastery ?? 0))));
    skills[def.id] = lvl;
    mastery[def.id] = mast;
    spentSum += (lvl * (lvl + 1)) / 2;
  }

  return { skills, mastery, spentSum };
}

function extractGear(equip) {
  if (!equip || typeof equip !== 'object') return null;
  return {
    weapon: matchGearId('weapon', equip.weapon?.code) || 'knife',
    ammo: matchGearId('ammo', equip.ammo?.code) || 'none',
    helmet: matchGearId('helmet', equip.helmet?.code) || 'none',
    chest: matchGearId('chest', equip.chest?.code) || 'none',
    gloves: matchGearId('gloves', equip.gloves?.code) || 'none',
    pants: matchGearId('pants', equip.pants?.code) || 'none',
    boots: matchGearId('boots', equip.boots?.code) || 'none',
    food: 'steak',
    pill: 'off',
  };
}

function normalizePrices(rawPrices) {
  const merged = { ...DEFAULT_DEMO_SNAPSHOT.prices };
  if (rawPrices && typeof rawPrices === 'object') {
    for (const [k, v] of Object.entries(rawPrices)) {
      const n = Number(v);
      if (Number.isFinite(n) && n > 0) merged[k] = n;
    }
  }
  return merged;
}

export async function loadBuilderSnapshot(
  player,
  apiKey = '',
  { playerIdentifier = '', force = false } = {}
) {
  const clean = (apiKey || '').trim();
  let userId = extractUserIdFromInput(playerIdentifier) || '';
  if (!userId && playerIdentifier.trim()) {
    const sug = await searchPlayerSuggestions(playerIdentifier.trim(), clean).catch(() => []);
    const exact = sug.find((s) => (s.username || '').toLowerCase() === playerIdentifier.trim().toLowerCase());
    userId = exact?.id || sug[0]?.id || '';
  }
  if (!userId && player?.userId) userId = String(player.userId);

  const PRICES_TTL_MS = 3 * 60_000;
  const pricesFresh =
    !force &&
    sessionCache.itemPrices &&
    Date.now() - (Number(sessionCache.itemPricesFetchedAt) || 0) < PRICES_TTL_MS;

  const cfgPromise = sessionCache.gameConfig
    ? Promise.resolve(sessionCache.gameConfig)
    : trpcGet('gameConfig.getGameConfig', undefined, clean)
        .then((cfg) => {
          sessionCache.gameConfig = cfg;
          return cfg;
        })
        .catch(() => null);

  const pricesPromise = pricesFresh
    ? Promise.resolve(sessionCache.itemPrices)
    : trpcGet('itemTrading.getPrices', {}, clean)
        .then((p) => {
          sessionCache.itemPrices = p;
          sessionCache.itemPricesFetchedAt = Date.now();
          return p;
        })
        .catch(() => ({}));

  const userPromise = userId
    ? trpcGet('user.getUserById', { userId }, clean).catch(() => null)
    : Promise.resolve(null);

  const equipPromise = userId
    ? trpcGet('inventory.fetchCurrentEquipment', { userId }, clean).catch(() => null)
    : Promise.resolve(null);

  const [, rawPrices, rawUser, equip] = await Promise.all([
    cfgPromise,
    pricesPromise,
    userPromise,
    equipPromise,
  ]);

  const prices = normalizePrices(rawPrices);

  if (!rawUser || !rawUser.skills) {
    return {
      ...DEFAULT_DEMO_SNAPSHOT,
      prices,
      fetchedAt: Date.now(),
    };
  }

  const level = Math.max(1, Math.round(Number(rawUser.leveling?.level ?? 1)));
  const availableSp = Number(rawUser.leveling?.availableSkillPoints ?? rawUser.skills?.availablePoints);
  const { skills, mastery, spentSum } = extractSkillsAndMastery(rawUser);
  const playerSpBudget = Number.isFinite(availableSp)
    ? spentSum + Math.max(0, Math.round(availableSp))
    : Math.max(spentSum, Math.min(50, level) * 4);

  const masteryPoints = Math.max(0, Math.round(Number(rawUser.leveling?.masteryPoints ?? Math.max(0, level - 50))));
  const masterySpent = Object.values(mastery).reduce((s, v) => s + v, 0);

  return {
    source: 'live',
    userId: String(rawUser._id || rawUser.id || userId),
    username: String(rawUser.username || player?.username || 'Player'),
    level,
    skills,
    mastery,
    gear: extractGear(equip),
    playerSpBudget,
    masteryPoints,
    masteryPointsTotal: masterySpent + masteryPoints,
    prices,
    caseEv: DEFAULT_DEMO_SNAPSHOT.caseEv,
    eliteCaseEv: DEFAULT_DEMO_SNAPSHOT.eliteCaseEv,
    ppCoinValue: Number(sessionCache.ppMoneyValue) > 0 ? Number(sessionCache.ppMoneyValue) : DEFAULT_DEMO_SNAPSHOT.ppCoinValue,
    companyBaseNetPerDay: DEFAULT_DEMO_SNAPSHOT.companyBaseNetPerDay,
    autoLootPer1M: DEFAULT_DEMO_SNAPSHOT.autoLootPer1M,
    fetchedAt: Date.now(),
  };
}
