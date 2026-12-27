/**
 * Toolagen — Skill & Build Optimizer API Loader (v1.0.82-dev)
 *
 * Strictly read-only GET queries via WarEra's official public tRPC API.
 * Auto-loads:
 * - Player level, all 13 skills & mastery levels, unspent SP
 * - Military Rank & exact damage bonus % (WarEra wiki formula)
 * - MU membership (`hasMu` -> auto-fills MU Help HP)
 * - Active Buff / Pill status
 * - Equipped gear & actual rolled stats (Weapon ATK + Crit%, Helmet CDmg%, Chest/Pants Arm%, Gloves Prec%, Boots Dod%)
 * - Owned company count (`companiesPolicy: 'cap'` default for live players)
 * - Live official prices (`scraps`, `case1`, `case2`, foods, ammo, `cocain`)
 * - Cached / live fresh `itemMarket` gear prices
 * - Live `gameConfig` item stat midpoints & passive skill offsets
 */

import {
  trpcGet,
  sessionCache,
  extractUserIdFromInput,
  searchPlayerSuggestions,
} from '../../js/warera-api.js?v=1.0.82-dev';
import {
  GEAR_CATALOG,
  SKILL_DEFS,
  militaryRankBonusPct,
} from './engine.js?v=1.0.82-dev';

export const DEFAULT_DEMO_SNAPSHOT = {
  source: 'demo',
  username: 'Demo Commander',
  level: 37,
  militaryRank: 88,
  militaryRankBonusPct: militaryRankBonusPct(88), // +54.0%
  hasMu: true,
  hasActiveBuff: true,
  ownedCompaniesCount: 6,
  masteryPoints: 0,
  prices: {
    scraps: 0.25,
    case1: 3.8,
    case2: 35.0,
    bread: 1.5,
    steak: 4.0,
    cookedFish: 8.2,
    lightAmmo: 0.05,
    ammo: 0.11,
    heavyAmmo: 0.25,
    cocain: 34.0,
  },
  itemMarketByCode: {
    knife: { price: 1.48, n: 10 },
    chest3: { price: 13.4, n: 10 },
    gloves3: { price: 13.43, n: 10 },
    pants3: { price: 13.36, n: 10 },
    boots3: { price: 13.44, n: 10 },
    helmet3: { price: 13.4, n: 10 },
  },
  itemMarketByRarity: {},
  itemCatalogStats: {},
  caseEv: 3.8,
  eliteCaseEv: 35.0,
  ppCoinValue: 0.29,
  companyBaseNetPerDay: 31.5,
  defaultBountyPer1M: 0,
  defaultBattleBonusPct: 50,
  autoLootPer1M: 240,
  equippedRolledStats: {},
  liveSkillOffsets: {},
  liveApiTotals: null,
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

function extractGearAndRolledStats(equip) {
  if (!equip || typeof equip !== 'object') return { gear: null, rolled: {} };
  const gear = {
    weapon: matchGearId('weapon', equip.weapon?.code) || 'knife',
    ammo: matchGearId('ammo', equip.ammo?.code) || 'none',
    helmet: matchGearId('helmet', equip.helmet?.code) || 'none',
    chest: matchGearId('chest', equip.chest?.code) || 'none',
    gloves: matchGearId('gloves', equip.gloves?.code) || 'none',
    pants: matchGearId('pants', equip.pants?.code) || 'none',
    boots: matchGearId('boots', equip.boots?.code) || 'none',
    food: 'cookedFish',
    pill: 'off',
  };

  const numIfPos = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const rolled = {};
  const wAtk = numIfPos(equip.weapon?.skills?.attack);
  if (wAtk !== null) rolled.weapon = wAtk;
  const wCrit = numIfPos(equip.weapon?.skills?.criticalChance);
  if (wCrit !== null) rolled.weaponCrit = wCrit;
  const hCdmg = numIfPos(equip.helmet?.skills?.criticalDamages ?? equip.helmet?.skills?.criticalDamage);
  if (hCdmg !== null) rolled.helmet = hCdmg;
  const cArm = numIfPos(equip.chest?.skills?.armor);
  if (cArm !== null) rolled.chest = cArm;
  const gPrec = numIfPos(equip.gloves?.skills?.precision);
  if (gPrec !== null) rolled.gloves = gPrec;
  const pArm = numIfPos(equip.pants?.skills?.armor);
  if (pArm !== null) rolled.pants = pArm;
  const bDod = numIfPos(equip.boots?.skills?.dodge);
  if (bDod !== null) rolled.boots = bDod;

  return { gear, rolled };
}

function parseItemCatalogStats(gameConfig) {
  const items = gameConfig?.items;
  if (!items || typeof items !== 'object') return {};
  const out = {};
  const mid = (spec) => {
    if (typeof spec === 'number' && Number.isFinite(spec)) return spec;
    if (spec && typeof spec === 'object') {
      const lo = Number(spec.min);
      const hi = Number(spec.max);
      if (Number.isFinite(lo) && Number.isFinite(hi)) return (lo + hi) / 2;
      if (Number.isFinite(Number(spec.value))) return Number(spec.value);
    }
    return null;
  };
  for (const [code, cfg] of Object.entries(items)) {
    const ds = cfg?.dynamicStats || cfg?.flatStats || cfg?.skills;
    if (!ds || typeof ds !== 'object') continue;
    const entry = {};
    for (const k of ['attack', 'criticalChance', 'criticalDamages', 'armor', 'precision', 'dodge']) {
      const val = mid(ds[k]);
      if (val !== null && val > 0) entry[k] = val;
    }
    if (Object.keys(entry).length > 0) out[code] = entry;
  }
  return out;
}

function extractLiveApiTotals(rawUser) {
  const s = rawUser?.skills;
  if (!s) return null;
  const n = (obj, k = 'total') => {
    const v = Number(obj?.[k] ?? obj?.total ?? obj?.value);
    return Number.isFinite(v) ? v : null;
  };
  return {
    attack: n(s.attack),
    precision: n(s.precision),
    criticalChance: n(s.criticalChance),
    criticalDamages: n(s.criticalDamages),
    armor: n(s.armor, 'totalAfterSoftCap'),
    dodge: n(s.dodge, 'totalAfterSoftCap'),
    health: n(s.health),
    hunger: n(s.hunger),
    lootChance: n(s.lootChance),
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

function estimatePpCoinValue(gameConfig, prices) {
  const items = gameConfig?.items;
  if (!items || typeof items !== 'object') return DEFAULT_DEMO_SNAPSHOT.ppCoinValue;
  const samples = [];
  for (const [code, cfg] of Object.entries(items)) {
    const pp = Number(cfg?.productionPoints);
    const outPrice = Number(prices?.[code]);
    if (!Number.isFinite(pp) || pp <= 0 || !Number.isFinite(outPrice) || outPrice <= 0) continue;
    if (cfg.type !== 'raw' && cfg.type !== 'product') continue;
    let matCost = 0;
    let ok = true;
    for (const [mCode, qty] of Object.entries(cfg.productionNeeds || {})) {
      const mp = Number(prices?.[mCode]);
      if (!Number.isFinite(mp) || mp <= 0) {
        ok = false;
        break;
      }
      matCost += mp * (Number(qty) || 0);
    }
    if (!ok) continue;
    const netPerPp = (outPrice - matCost) / pp;
    if (netPerPp > 0.05 && netPerPp < 2.0) samples.push(netPerPp);
  }
  if (!samples.length) return DEFAULT_DEMO_SNAPSHOT.ppCoinValue;
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length * 0.7)];
}

function trimmedMean(arr) {
  const s = [...arr].sort((a, b) => a - b);
  if (s.length <= 2) return s.reduce((x, y) => x + y, 0) / s.length;
  const cut = Math.floor(s.length * 0.15);
  const mid = s.slice(cut, s.length - cut);
  return mid.reduce((x, y) => x + y, 0) / mid.length;
}

async function loadLightItemMarket(cleanKey, itemsCfg = {}) {
  if (sessionCache.caseItemMarket?.isLive) {
    return sessionCache.caseItemMarket;
  }
  if (!cleanKey) {
    return { byRarity: {}, byCode: {}, isLive: false };
  }
  const byRarVals = {};
  const byCodeVals = {};
  let cursor;
  let sampleCount = 0;

  for (let page = 0; page < 2; page++) {
    const inp = { transactionType: 'itemMarket', limit: 100 };
    if (cursor) inp.cursor = cursor;
    const res = await trpcGet('transaction.getPaginatedTransactions', inp, cleanKey).catch(() => null);
    const items = Array.isArray(res?.items) ? res.items : [];
    if (!items.length) break;
    for (const t of items) {
      const it = t?.item || {};
      const code = String(it.code || t?.itemCode || '');
      const money = Number(t?.money) || 0;
      const state = it.state != null ? Number(it.state) : 100;
      if (money <= 0 || state < 90 || !code) continue;
      const rar = String(itemsCfg?.[code]?.rarity || '').toLowerCase();
      if (!rar) continue;
      (byRarVals[rar] ||= []).push(money);
      (byCodeVals[code] ||= []).push(money);
      sampleCount += 1;
    }
    cursor = res?.nextCursor;
    if (!cursor) break;
  }

  const byRarity = {};
  for (const [r, vals] of Object.entries(byRarVals)) {
    byRarity[r] = { price: trimmedMean(vals), n: vals.length };
  }
  const byCode = {};
  for (const [c, vals] of Object.entries(byCodeVals)) {
    byCode[c] = { price: trimmedMean(vals), n: vals.length };
  }
  const payload = { byRarity, byCode, isLive: sampleCount >= 8, sampleCount };
  if (payload.isLive) {
    sessionCache.caseItemMarket = payload;
    sessionCache.caseItemMarketFetchedAt = Date.now();
  }
  return payload;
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
          if (cfg) sessionCache.gameConfig = cfg;
          return cfg;
        })
        .catch(() => null);

  const pricesPromise = pricesFresh
    ? Promise.resolve(sessionCache.itemPrices)
    : trpcGet('itemTrading.getPrices', {}, clean)
        .then((p) => {
          if (p && typeof p === 'object') {
            sessionCache.itemPrices = p;
            sessionCache.itemPricesFetchedAt = Date.now();
          }
          return p;
        })
        .catch(() => ({}));

  const userPromise = userId
    ? trpcGet('user.getUserById', { userId }, clean).catch(() => null)
    : Promise.resolve(null);

  const equipPromise = userId
    ? trpcGet('inventory.fetchCurrentEquipment', { userId }, clean).catch(() => null)
    : Promise.resolve(null);

  const compsPromise = userId
    ? trpcGet('company.getCompanies', { userId, perPage: 50 }, clean).catch(() => null)
    : Promise.resolve(null);

  const [gameConfig, rawPrices, rawUser, equip, compsRes] = await Promise.all([
    cfgPromise,
    pricesPromise,
    userPromise,
    equipPromise,
    compsPromise,
  ]);

  const prices = normalizePrices(rawPrices);
  const itemMarket = await loadLightItemMarket(clean, gameConfig?.items || {});
  const itemCatalogStats = parseItemCatalogStats(gameConfig);
  const ppCoinValue = Number(sessionCache.ppMoneyValue) > 0
    ? Number(sessionCache.ppMoneyValue)
    : estimatePpCoinValue(gameConfig, prices);

  if (!rawUser || !rawUser.skills) {
    return {
      ...DEFAULT_DEMO_SNAPSHOT,
      prices,
      itemMarketByCode: { ...DEFAULT_DEMO_SNAPSHOT.itemMarketByCode, ...itemMarket.byCode },
      itemMarketByRarity: itemMarket.byRarity,
      itemCatalogStats,
      ppCoinValue,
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

  const rawRank = Number(
    rawUser.militaryRank ??
    rawUser.rankings?.militaryRank ??
    rawUser.leveling?.militaryRank ??
    1
  );
  const militaryRank = Math.max(1, Math.round(rawRank));
  const milBonusPct = militaryRankBonusPct(militaryRank);
  const hasMu = Boolean(rawUser.mu);

  const buffPct = Number(rawUser.skills?.attack?.buffsPercent ?? 0) || 0;
  const buffEndAtMs = rawUser.buffs?.buffEndAt ? Date.parse(rawUser.buffs.buffEndAt) : 0;
  const hasActiveBuff = buffPct > 0 || (Number.isFinite(buffEndAtMs) && buffEndAtMs > Date.now());

  const { gear, rolled } = extractGearAndRolledStats(equip);
  if (gear && hasActiveBuff) gear.pill = 'on';

  const compItems = Array.isArray(compsRes?.items)
    ? compsRes.items
    : Array.isArray(compsRes)
      ? compsRes
      : [];
  const ownedCompaniesCount = compItems.length > 0 ? compItems.length : Math.max(1, 2 + (skills.companies || 0));

  // Calibrate Loot Chance scaling directly from live profile if API returns a slightly different rate
  const skillConfig = {};
  const liveLootLvl = Number(rawUser.skills?.lootChance?.level ?? 0);
  const liveLootVal = Number(rawUser.skills?.lootChance?.total ?? rawUser.skills?.lootChance?.value ?? 0);
  if (liveLootLvl > 0 && Number.isFinite(liveLootVal) && liveLootVal > 5) {
    const inferredPerLvl = (liveLootVal - 5) / liveLootLvl;
    if (inferredPerLvl > 0 && inferredPerLvl <= 5) {
      skillConfig.lootChance = { base: 5, perLvl: inferredPerLvl };
    }
  }

  return {
    source: 'live',
    userId: String(rawUser._id || rawUser.id || userId),
    username: String(rawUser.username || player?.username || 'Player'),
    level,
    militaryRank,
    militaryRankBonusPct: milBonusPct,
    hasMu,
    hasActiveBuff,
    ownedCompaniesCount,
    skills,
    mastery,
    skillConfig,
    gear,
    equippedRolledStats: rolled,
    itemCatalogStats,
    liveApiTotals: extractLiveApiTotals(rawUser),
    playerSpBudget,
    masteryPoints,
    masteryPointsTotal: masterySpent + masteryPoints,
    prices,
    itemMarketByCode: itemMarket.byCode,
    itemMarketByRarity: itemMarket.byRarity,
    caseEv: Number(prices.case1) > 0 ? Number(prices.case1) : DEFAULT_DEMO_SNAPSHOT.caseEv,
    eliteCaseEv: Number(prices.case2) > 0 ? Number(prices.case2) : DEFAULT_DEMO_SNAPSHOT.eliteCaseEv,
    ppCoinValue,
    companyBaseNetPerDay: DEFAULT_DEMO_SNAPSHOT.companyBaseNetPerDay,
    defaultBountyPer1M: 0,
    defaultBattleBonusPct: DEFAULT_DEMO_SNAPSHOT.defaultBattleBonusPct,
    autoLootPer1M: DEFAULT_DEMO_SNAPSHOT.autoLootPer1M,
    fetchedAt: Date.now(),
  };
}
