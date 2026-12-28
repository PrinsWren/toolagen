/**
 * Toolagen — Skill & Build Optimizer API Loader (v1.0.87-dev)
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
  trpcBatchGet,
  sessionCache,
  extractUserIdFromInput,
  searchPlayerSuggestions,
  normalizePlayer,
  extractFoodConfigs,
} from '../../js/warera-api.js?v=1.0.87-dev';
import {
  SCRAPS_AT_100,
  FALLBACK_MARKET_MULT,
  GEAR_CATALOG,
  SKILL_DEFS,
  masteryBonusFor,
  militaryRankBonusPct,
} from './engine.js?v=1.0.87-dev';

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
    cookedFish: 8.26,
    lightAmmo: 0.206,
    ammo: 0.42,
    heavyAmmo: 0.85,
    cocain: 33.91,
  },
  itemMarketByCode: {
    knife: { price: 1.48, n: 10 },
    sniper: { price: 55.54, n: 10 },
    tank: { price: 155.1, n: 10 },
    helmet3: { price: 13.4, n: 10 },
    helmet4: { price: 66.54, n: 10 },
    chest3: { price: 13.4, n: 10 },
    chest4: { price: 66.91, n: 10 },
    gloves3: { price: 13.43, n: 10 },
    gloves4: { price: 58.25, n: 10 },
    pants3: { price: 13.36, n: 10 },
    pants4: { price: 66.55, n: 10 },
    boots3: { price: 13.44, n: 10 },
    boots4: { price: 53.84, n: 10 },
  },
  itemMarketByRarity: {},
  itemCatalogStats: {},
  caseEv: 3.8,
  eliteCaseEv: 35.0,
  ppCoinValue: 0.1045,
  companyBaseNetPerDay: 31.49,
  autoEnginePerComp: 15.09,
  employeesPerComp: 16.40,
  companyProfiles: null,
  companyNetSource: 'fallback',
  leaguesDailyIncome: 8.67,
  battleLootPer1M: 0,
  battleLootDailyBase: 0,
  battleLootMeta: null,
  autoEnergyReserve: null,
  defaultBountyPer1M: 0,
  defaultBattleBonusPct: 50,
  autoLootPer1M: 110,
  equippedRolledStats: {},
  liveSkillOffsets: {
    precision: 10,
    health: 20,
    lootChance: 4,
    energy: 20,
    production: 6,
  },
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
  const rawAmmo = typeof equip.ammo === 'string' ? equip.ammo : equip.ammo?.code;
  const gear = {
    weapon: matchGearId('weapon', equip.weapon?.code) || 'none',
    ammo: matchGearId('ammo', rawAmmo) || 'none',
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
    if (Array.isArray(spec) && spec.length >= 2) {
      const lo = Number(spec[0]);
      const hi = Number(spec[1]);
      if (Number.isFinite(lo) && Number.isFinite(hi)) return Math.round(lo + (hi - lo) * 0.65);
    }
    if (spec && typeof spec === 'object') {
      const lo = Number(spec.min);
      const hi = Number(spec.max);
      if (Number.isFinite(lo) && Number.isFinite(hi)) return Math.round(lo + (hi - lo) * 0.65);
      if (Number.isFinite(Number(spec.value))) return Number(spec.value);
    }
    return null;
  };
  for (const [code, cfg] of Object.entries(items)) {
    const sources = [cfg?.dynamicStats, cfg?.flatStats, cfg?.skills, cfg?.stats, cfg?.bonuses].filter(
      (o) => o && typeof o === 'object'
    );
    if (!sources.length) continue;
    const entry = {};
    for (const k of ['attack', 'criticalChance', 'criticalDamages', 'armor', 'precision', 'dodge']) {
      for (const ds of sources) {
        const val = mid(ds[k]);
        if (val !== null && val > 0) {
          entry[k] = Math.round(val * 10) / 10;
          break;
        }
      }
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
  return samples[Math.floor(samples.length * 0.75)];
}

function robustMedianOrTrim(arr) {
  if (!arr || !arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const midIdx = Math.floor(s.length / 2);
  if (s.length <= 6) {
    return s.length % 2 === 1 ? s[midIdx] : (s[midIdx - 1] + s[midIdx]) / 2;
  }
  const cut = Math.max(1, Math.floor(s.length * 0.15));
  const mid = s.slice(cut, s.length - cut);
  return mid.reduce((x, y) => x + y, 0) / mid.length;
}

/**
 * Exponentially time-weighted percentile (default 65th pct, 12h half-life).
 * Tracks realistic mid-roll market buy prices better than a raw median,
 * which is pulled low by scrap-fodder rolls.
 */
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function weightedPercentile(samples, q = 0.65, halfLifeHours = 12, nowMs = Date.now()) {
  if (!samples || !samples.length) return 0;
  const valid = samples.filter((s) => s && Number.isFinite(s.v) && s.v > 0);
  if (!valid.length) return 0;
  const hasTs = valid.some((s) => Number.isFinite(s.ts) && s.ts > 0);
  if (!hasTs) {
    const vals = valid.map((s) => s.v).sort((a, b) => a - b);
    const pos = clamp(q, 0, 1) * (vals.length - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(vals.length - 1, lo + 1);
    return vals[lo] + (vals[hi] - vals[lo]) * (pos - lo);
  }
  const weighted = valid.map((s) => {
    const ageH = s.ts > 0 ? Math.max(0, (nowMs - s.ts) / 3_600_000) : halfLifeHours;
    const w = Math.pow(0.5, ageH / halfLifeHours);
    return { v: s.v, w: Math.max(1e-4, w) };
  }).sort((a, b) => a.v - b.v);
  const totalW = weighted.reduce((acc, x) => acc + x.w, 0);
  if (totalW <= 0) return robustMedianOrTrim(valid.map((s) => s.v));
  const target = clamp(q, 0, 1) * totalW;
  let cum = 0;
  for (let i = 0; i < weighted.length; i++) {
    cum += weighted[i].w;
    if (cum >= target) return weighted[i].v;
  }
  return weighted[weighted.length - 1].v;
}

const MARKET_TTL_MS = 5 * 60_000;

async function loadLightItemMarket(cleanKey, itemsCfg = {}, prices = {}, { force = false } = {}) {
  const now = Date.now();
  // Reuse builder's own TTL-cached payload unless forced
  if (
    !force &&
    sessionCache.builderItemMarket?.isLive &&
    now - (Number(sessionCache.builderItemMarketFetchedAt) || 0) < MARKET_TTL_MS
  ) {
    return sessionCache.builderItemMarket;
  }
  if (!cleanKey) {
    return { byRarity: {}, byCode: {}, isLive: false };
  }

  const scrapUnit = Math.max(0.01, Number(prices?.scraps ?? prices?.scrap) || 0.25);
  const byRarSamples = {};
  const byCodeSamples = {};
  const byCodeAvgVals = {};
  const byRarAvgVals = {};
  let cursor;
  let sampleCount = 0;

  for (let page = 0; page < 4; page++) {
    const inp = { transactionType: 'itemMarket', limit: 100 };
    if (cursor) inp.cursor = cursor;
    const res = await trpcGet('transaction.getPaginatedTransactions', inp, cleanKey).catch(() => null);
    const items = Array.isArray(res?.items) ? res.items : [];
    if (!items.length) break;
    for (const t of items) {
      const it = t?.item || {};
      const code = String(it.code || t?.itemCode || '');
      const money = Number(t?.money) || 0;
      const mAvg = Number(t?.marketAvgPrice ?? it?.marketAvgPrice) || 0;
      const state = it.state != null ? Number(it.state) : 100;
      const tsRaw = t?.createdAt ? Date.parse(t.createdAt) : NaN;
      const ts = Number.isFinite(tsRaw) ? tsRaw : 0;
      if (!code) continue;
      const rar = String(itemsCfg?.[code]?.rarity || '').toLowerCase();
      if (!rar) continue;
      const scrapFloor = (SCRAPS_AT_100[rar] || 6) * scrapUnit;
      if (mAvg > 0 && mAvg >= 0.65 * scrapFloor) {
        (byCodeAvgVals[code] ||= []).push(mAvg);
        (byRarAvgVals[rar] ||= []).push(mAvg);
      }
      if (money <= 0 || state < 90 || money < 0.65 * scrapFloor) continue;
      (byRarSamples[rar] ||= []).push({ v: money, ts });
      (byCodeSamples[code] ||= []).push({ v: money, ts });
      sampleCount += 1;
    }
    cursor = res?.nextCursor;
    if (!cursor) break;
  }

  const byRarity = {};
  const allRars = new Set([...Object.keys(byRarSamples), ...Object.keys(byRarAvgVals)]);
  for (const r of allRars) {
    const samps = byRarSamples[r] || [];
    const avgVals = byRarAvgVals[r] || [];
    if (samps.length >= 3) {
      byRarity[r] = { price: weightedPercentile(samps, 0.65, 12, now), n: samps.length, fromAvg: false };
    } else if (avgVals.length > 0) {
      byRarity[r] = { price: robustMedianOrTrim(avgVals), n: avgVals.length, fromAvg: true };
    } else if (samps.length > 0) {
      byRarity[r] = { price: weightedPercentile(samps, 0.65, 12, now), n: samps.length, fromAvg: false };
    }
  }

  const byCode = {};
  const allCodes = new Set([...Object.keys(byCodeSamples), ...Object.keys(byCodeAvgVals)]);
  for (const c of allCodes) {
    const rar = String(itemsCfg?.[c]?.rarity || '').toLowerCase();
    const rarMed = byRarity[rar]?.price || 0;
    const rawSamps = byCodeSamples[c] || [];
    const bounded = rarMed > 0 ? rawSamps.filter((s) => s.v <= rarMed * 3.5) : rawSamps;
    const avgVals = byCodeAvgVals[c] || [];
    if (bounded.length >= 3) {
      byCode[c] = { price: weightedPercentile(bounded, 0.65, 12, now), n: bounded.length, fromAvg: false };
    } else if (avgVals.length > 0) {
      byCode[c] = { price: robustMedianOrTrim(avgVals), n: avgVals.length, fromAvg: true };
    } else if (bounded.length > 0) {
      byCode[c] = { price: weightedPercentile(bounded, 0.65, 12, now), n: bounded.length, fromAvg: false };
    }
  }

  const payload = { byRarity, byCode, isLive: sampleCount >= 8 || Object.keys(byCodeAvgVals).length > 0, sampleCount };
  if (payload.isLive) {
    sessionCache.builderItemMarket = payload;
    sessionCache.builderItemMarketFetchedAt = now;
  }
  return payload;
}

function computeItemCcPerPPMap(gameConfig, prices) {
  const items = gameConfig?.items || {};
  const map = {};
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
    map[code] = (outPrice - matCost) / pp;
  }
  return map;
}

function estimateLeaguesDailyIncome(rawUser) {
  if (!rawUser || typeof rawUser !== 'object') return DEFAULT_DEMO_SNAPSHOT.leaguesDailyIncome;
  const groupRank = Number(rawUser.league?.rank ?? rawUser.rankings?.personalLeague?.rank);
  if (Number.isFinite(groupRank) && groupRank > 0 && groupRank <= 50) {
    const weeklyReward =
      groupRank <= 1 ? 80 :
      groupRank <= 2 ? 60 :
      groupRank <= 3 ? 45 :
      groupRank <= 5 ? 32 :
      groupRank <= 8 ? 22 :
      groupRank <= 10 ? 15 : 8;
    return Math.round((weeklyReward / 7) * 100) / 100;
  }
  return DEFAULT_DEMO_SNAPSHOT.leaguesDailyIncome;
}

async function loadPlayerCompaniesAndEmployees(userId, initialCompsRes, rawUser, gameConfig, prices, cleanKey, ppCoinValue) {
  if (!userId) return { companyProfiles: null, ownedCompaniesCount: 0, autoEnergyReserve: null };

  const rawCompItems = Array.isArray(initialCompsRes?.items)
    ? [...initialCompsRes.items]
    : Array.isArray(initialCompsRes)
      ? [...initialCompsRes]
      : [];
  let compCursor = initialCompsRes?.nextCursor;
  let compPage = 1;
  while (compCursor && compPage < 4) {
    const nxt = await trpcGet('company.getCompanies', { userId, perPage: 50, cursor: compCursor }, cleanKey).catch(() => null);
    const items = Array.isArray(nxt?.items) ? nxt.items : [];
    if (!items.length) break;
    rawCompItems.push(...items);
    compCursor = nxt?.nextCursor;
    compPage += 1;
  }
  const compIds = Array.from(new Set(
    rawCompItems.map((c) => (typeof c === 'string' ? c : c?._id || c?.id)).filter(Boolean).map(String)
  ));
  if (!compIds.length) {
    return { companyProfiles: null, ownedCompaniesCount: 0, autoEnergyReserve: 0 };
  }

  const regionsPromise = sessionCache.regionsObject
    ? Promise.resolve(sessionCache.regionsObject)
    : trpcGet('region.getRegionsObject', {}, cleanKey)
        .then((r) => {
          if (r) sessionCache.regionsObject = r;
          return r || {};
        })
        .catch(() => ({}));

  const ownEmpPromise = cleanKey
    ? trpcGet('employee.getMyEmployees', undefined, cleanKey).catch(() => null)
    : Promise.resolve(null);

  const [regions, ownEmpRaw] = await Promise.all([regionsPromise, ownEmpPromise]);
  const ownEmpList = Array.isArray(ownEmpRaw)
    ? ownEmpRaw
    : ownEmpRaw?.employees || ownEmpRaw?.items || [];

  const ownByComp = new Map();
  for (const e of ownEmpList) {
    const owner = String((typeof e?.owner === 'object' ? e.owner?._id || e.owner?.id : e?.owner) || '');
    if (owner && owner !== String(userId)) continue;
    const cid = String((typeof e?.company === 'object' ? e.company?._id || e.company?.id : e?.company) || e?.companyId || '');
    if (!cid) continue;
    if (!ownByComp.has(cid)) ownByComp.set(cid, []);
    ownByComp.get(cid).push(e);
  }
  const useOwnToken = ownByComp.size > 0;

  const ownerMgmtSkill = rawUser?.skills?.management;
  const ownerMgmtPts = Number(
    ownerMgmtSkill?.total ??
    ownerMgmtSkill?.value ??
    (ownerMgmtSkill?.level != null ? Number(ownerMgmtSkill.level) + 1 : 1)
  ) || 1;
  const itemCcPerPP = computeItemCcPerPPMap(gameConfig, prices);
  const depositBonusPct = Number(gameConfig?.company?.depositResourceBonus ?? 30) || 30;
  const profiles = [];

  for (let i = 0; i < compIds.length; i += 4) {
    const batch = compIds.slice(i, i + 4);
    const calls = [];
    for (const cid of batch) {
      calls.push({ procedure: 'company.getById', input: { companyId: cid } });
      calls.push({ procedure: 'manager.getByCompanyId', input: { companyId: cid } });
      if (!useOwnToken) {
        calls.push({ procedure: 'employee.getCompanyRoster', input: { companyId: cid } });
      }
    }
    const stride = useOwnToken ? 2 : 3;
    const batchRes = await trpcBatchGet(calls, cleanKey).catch(() => []);
    for (let bi = 0; bi < batch.length; bi++) {
      const cid = batch[bi];
      const base = bi * stride;
      const c = batchRes[base];
      const mgr = batchRes[base + 1] || null;
      const roster = useOwnToken ? null : (batchRes[base + 2] || null);
      if (!c) continue;

      const itemCode = String(c.itemCode || '');
      const rawCcPerPP = Number(itemCcPerPP[itemCode]);
      const ccPerPP = Number.isFinite(rawCcPerPP) && rawCcPerPP > 0 ? rawCcPerPP : ppCoinValue;

      const regionId = String(typeof c.region === 'object' ? c.region?._id || c.region?.id : c.region || '');
      const reg = regionId ? regions?.[regionId] : null;
      const depositItem = reg?.deposit?.type || reg?.deposit?.itemCode || (typeof reg?.deposit === 'string' ? reg.deposit : null);
      const hasDeposit = Boolean(depositItem && depositItem === itemCode);
      const coreCountry = String(reg?.initialCountry ?? reg?.country ?? '');
      const regCountry = String(reg?.country ?? '');
      const isCore = Boolean(coreCountry && regCountry === coreCountry);

      const breakRoomLvl = Math.max(1, Number(c.activeUpgradeLevels?.breakRoom) || 1);
      const autoEngineLvl = Number(c.activeUpgradeLevels?.automatedEngine) || 0;
      const aeNetPerDay = autoEngineLvl * 24 * ccPerPP;
      const rosterOk = Boolean(useOwnToken || (roster && Array.isArray(roster.employees)));

      const mgrActive = Boolean(mgr && !mgr.isInactive);
      const mgrLvl = mgrActive ? (Number(mgr.managementLevel ?? 0) || 0) : 0;
      const mgrPts = mgrActive ? mgrLvl + 1 : 0;
      const mgrBonusPct = Math.min(22, mgrPts * 2);
      const mgrDailyWage = mgrActive ? (Number(mgr.hourlyWage ?? 0) || 0) * 24 : 0;
      let curTotalMgmtPct = Math.min(44, ownerMgmtPts * 2 + mgrBonusPct);

      const rawEmps = useOwnToken
        ? (ownByComp.get(String(c._id || cid)) || [])
        : (Array.isArray(roster?.employees) ? roster.employees : []);

      // Calibrate live total management % from productionBonus.contributions if exposed
      const sampleContribs = rawEmps[0]?.productionBonus?.contributions;
      if (Array.isArray(sampleContribs)) {
        let obsMgmt = 0;
        let sawMgmt = false;
        for (const ch of sampleContribs) {
          if (ch?.source === 'management') {
            obsMgmt += Number(ch.percent) || 0;
            sawMgmt = true;
          }
        }
        if (sawMgmt) curTotalMgmtPct = obsMgmt;
      }

      const employees = [];
      for (const e of rawEmps) {
        if (!e || typeof e !== 'object') continue;
        const ptsH = Number(e.estimate?.production ?? 0) || 0;
        const bCur = Number(e.productionBonus?.total ?? (isCore ? 5 : 0) + (hasDeposit ? depositBonusPct : 0) + curTotalMgmtPct) || 0;
        const rawWage = Number(e.wage ?? 0) || 0;
        const rawHourlyWage = Number(e.hourlyWage ?? 0) || 0;
        // WarEra v0.27 stores employee wage as hourly cc (e.g. ~0.2-5 c/hr).
        // Fall back carefully if rawWage looks like a per-PP rate (<0.25 with high ptsH) only when wageUnit says so.
        const wagePerHour = rawHourlyWage > 0
          ? rawHourlyWage
          : (e.wageUnit === 'pp' ? rawWage * ptsH : rawWage);
        if (ptsH <= 0 && wagePerHour <= 0) continue;
        employees.push({
          ptsH,
          bCur,
          dailyWage: wagePerHour * 24,
        });
      }

      profiles.push({
        id: String(c._id || cid),
        itemCode,
        isDisabled: Boolean(c.disabledAt),
        autoEngineLvl,
        breakRoomLvl,
        ccPerPP,
        aeNetPerDay,
        mgrBonusPct,
        curTotalMgmtPct,
        mgrDailyWage,
        hasEmployees: employees.length > 0,
        rosterAvailable: rosterOk,
        employees,
      });
    }
  }

  const activeCount = profiles.filter((c) => !c.isDisabled).length;
  const autoEnergyReserve = Math.min(21, activeCount || profiles.length || compIds.length);
  return {
    companyProfiles: profiles.length > 0 ? profiles : null,
    ownedCompaniesCount: profiles.length || compIds.length,
    autoEnergyReserve,
  };
}

async function loadPlayerBattleLootHistory(userId, rawUser, itemMarket, itemsCfg = {}, prices = {}, cleanKey = '') {
  if (!userId) return { battleLootPer1M: 0, battleLootDailyBase: 0, battleLootMeta: null };
  const res = await trpcGet(
    'transaction.getPaginatedTransactions',
    { userId, transactionType: 'battleLoot', limit: 100 },
    cleanKey
  ).catch(() => null);
  const items = Array.isArray(res?.items) ? res.items : [];
  if (!items.length) return { battleLootPer1M: 0, battleLootDailyBase: 0, battleLootMeta: null };

  const scrapUnit = Math.max(0.01, Number(prices?.scraps ?? prices?.scrap) || 0.25);
  let totalValue = 0;
  let count = 0;
  let minTs = Infinity;
  let maxTs = 0;

  for (const t of items) {
    const ts = t?.createdAt ? Date.parse(t.createdAt) : NaN;
    if (Number.isFinite(ts) && ts > 0) {
      if (ts < minTs) minTs = ts;
      if (ts > maxTs) maxTs = ts;
    }
    const money = Number(t?.money) || 0;
    const it = t?.item || {};
    const code = String(it.code || t?.itemCode || '');
    const qty = Math.max(1, Number(t?.quantity ?? it?.quantity) || 1);
    let val = money;
    if (val <= 0 && code) {
      const mCode = itemMarket?.byCode?.[code];
      const rar = String(itemsCfg?.[code]?.rarity || '').toLowerCase();
      const mRar = rar ? itemMarket?.byRarity?.[rar] : null;
      const directP = Number(prices?.[code]);
      if (mCode?.price > 0) val = mCode.price * qty;
      else if (mRar?.price > 0) val = mRar.price * qty;
      else if (Number.isFinite(directP) && directP > 0) val = directP * qty;
      else if (rar) val = (SCRAPS_AT_100[rar] || 6) * scrapUnit * (FALLBACK_MARKET_MULT[rar] || 1) * qty;
    }
    if (val > 0) {
      totalValue += val;
      count += 1;
    }
  }

  if (count < 3 || totalValue <= 0 || !Number.isFinite(minTs) || maxTs <= 0) {
    return { battleLootPer1M: 0, battleLootDailyBase: 0, battleLootMeta: null };
  }
  const spanDays = Math.min(30, Math.max(1, (maxTs - minTs) / 86_400_000));
  const recentDmgM = ((Number(rawUser?.rankings?.weeklyUserDamages?.value) || 0) * (spanDays / 7)) / 1_000_000;
  const battleLootPer1M = recentDmgM >= 0.05
    ? Math.round(clamp(totalValue / recentDmgM, 40, 350) * 100) / 100
    : 0;
  return {
    battleLootPer1M,
    battleLootDailyBase: 0,
    battleLootMeta: { items: count, days: Math.round(spanDays * 10) / 10, totalValue: Math.round(totalValue * 100) / 100, recentDmgM: Math.round(recentDmgM * 100) / 100 },
  };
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
  const itemMarket = await loadLightItemMarket(clean, gameConfig?.items || {}, prices, { force });
  const itemCatalogStats = parseItemCatalogStats(gameConfig);
  const ppCoinValue = estimatePpCoinValue(gameConfig, prices);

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

  const levelMastCap = Math.max(0, level - 50);
  const masterySpent = Object.values(mastery).reduce((s, v) => s + v, 0);
  const hasExplicitAvailMast = rawUser.leveling?.availableMasteryPoints != null;
  const rawMastField = Number(hasExplicitAvailMast ? rawUser.leveling.availableMasteryPoints : rawUser.leveling?.masteryPoints);
  let masteryPoints;
  let masteryPointsTotal;
  if (hasExplicitAvailMast && Number.isFinite(rawMastField)) {
    masteryPoints = Math.max(0, Math.round(rawMastField));
    masteryPointsTotal = masterySpent + masteryPoints;
  } else if (Number.isFinite(rawMastField)) {
    const v = Math.max(0, Math.round(rawMastField));
    masteryPointsTotal = (v === levelMastCap && masterySpent > 0) ? v : (masterySpent + v);
    masteryPoints = Math.max(0, masteryPointsTotal - masterySpent);
  } else {
    masteryPointsTotal = Math.max(masterySpent, levelMastCap);
    masteryPoints = Math.max(0, masteryPointsTotal - masterySpent);
  }

  const rawRank = Number(
    rawUser.militaryRank ??
    rawUser.rankings?.militaryRank ??
    rawUser.leveling?.militaryRank ??
    1
  );
  const militaryRank = Math.max(1, Math.round(rawRank));
  const apiRankPct = Number(rawUser.skills?.attack?.militaryRankPercent);
  const milBonusPct = Number.isFinite(apiRankPct) && apiRankPct >= 0
    ? apiRankPct
    : militaryRankBonusPct(militaryRank);
  const hasMu = Boolean(rawUser.mu);

  const buffPct = Number(rawUser.skills?.attack?.buffsPercent ?? 0) || 0;
  const debuffPct = Number(rawUser.skills?.attack?.debuffsPercent ?? 0) || 0;
  const buffEndAtMs = rawUser.buffs?.buffEndAt ? Date.parse(rawUser.buffs.buffEndAt) : 0;
  const hasActiveBuff = buffPct > 0 || (Number.isFinite(buffEndAtMs) && buffEndAtMs > Date.now());
  const hasActiveDebuff = debuffPct > 0;

  const { gear, rolled } = extractGearAndRolledStats(equip);
  if (gear && hasActiveBuff) gear.pill = 'on';

  const resolvedUserId = String(rawUser._id || rawUser.id || userId);
  const [compData, lootData] = await Promise.all([
    loadPlayerCompaniesAndEmployees(resolvedUserId, compsRes, rawUser, gameConfig, prices, clean, ppCoinValue).catch(() => ({
      companyProfiles: null,
      ownedCompaniesCount: 0,
      autoEnergyReserve: null,
    })),
    loadPlayerBattleLootHistory(resolvedUserId, rawUser, itemMarket, gameConfig?.items || {}, prices, clean).catch(() => ({
      battleLootPer1M: 0,
      battleLootDailyBase: 0,
      battleLootMeta: null,
    })),
  ]);

  const ownedCompaniesCount = compData.ownedCompaniesCount > 0
    ? compData.ownedCompaniesCount
    : (Array.isArray(compsRes?.items) && compsRes.items.length > 0
        ? compsRes.items.length
        : Math.max(1, 2 + (skills.companies || 0)));
  const leaguesDailyIncome = estimateLeaguesDailyIncome(rawUser);

  // Compute exact strategic/passive offsets from rawUser.skills[id].total minus base curve + mastery + equipped gear
  const liveSkillOffsets = {};
  const gearBackedSkills = new Set(['attack', 'criticalChance', 'criticalDamages', 'armor', 'precision', 'dodge']);
  const gearBonusForSkill = {
    attack: Number(rolled.weapon) || 0,
    criticalChance: Number(rolled.weaponCrit) || 0,
    criticalDamages: Number(rolled.helmet) || 0,
    armor: (Number(rolled.chest) || 0) + (Number(rolled.pants) || 0),
    precision: Number(rolled.gloves) || 0,
    dodge: Number(rolled.boots) || 0,
  };
  for (const def of SKILL_DEFS) {
    const rawEntry = rawUser.skills?.[def.id];
    // Prefer exact API `strategic` field directly (never loses bonus when precision/crit cap at 100%!)
    if (rawEntry && rawEntry.strategic !== undefined && Number.isFinite(Number(rawEntry.strategic))) {
      const strat = Math.round(Number(rawEntry.strategic) * 10) / 10;
      if (strat > 0.05 && strat <= 60) liveSkillOffsets[def.id] = strat;
      continue;
    }
    // Fallback for older payloads without explicit `strategic`
    if (!equip && gearBackedSkills.has(def.id)) continue;
    const apiTotal = Number(rawEntry?.total ?? rawEntry?.value);
    if (!Number.isFinite(apiTotal)) continue;
    const expected =
      def.base +
      (skills[def.id] || 0) * def.perLvl +
      masteryBonusFor(def, mastery[def.id] || 0) +
      (gearBonusForSkill[def.id] || 0);
    const diff = Math.round((apiTotal - expected) * 10) / 10;
    if (diff > 0.05 && diff <= 60) {
      liveSkillOffsets[def.id] = diff;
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
    hasActiveDebuff,
    debuffPct,
    ownedCompaniesCount,
    skills,
    mastery,
    skillConfig: {},
    liveSkillOffsets,
    gear,
    equippedRolledStats: rolled,
    itemCatalogStats,
    liveApiTotals: extractLiveApiTotals(rawUser),
    playerSpBudget,
    masteryPoints,
    masteryPointsTotal,
    prices,
    itemMarketByCode: itemMarket.byCode,
    itemMarketByRarity: itemMarket.byRarity,
    caseEv: Math.max(Number(prices.case1) || 0, DEFAULT_DEMO_SNAPSHOT.caseEv),
    eliteCaseEv: Number(prices.case2) > 0 ? Number(prices.case2) : DEFAULT_DEMO_SNAPSHOT.eliteCaseEv,
    ppCoinValue,
    companyBaseNetPerDay: DEFAULT_DEMO_SNAPSHOT.companyBaseNetPerDay,
    autoEnginePerComp: DEFAULT_DEMO_SNAPSHOT.autoEnginePerComp,
    employeesPerComp: DEFAULT_DEMO_SNAPSHOT.employeesPerComp,
    companyProfiles: compData.companyProfiles,
    companyNetSource: compData.companyProfiles ? 'live' : 'fallback',
    autoEnergyReserve: compData.autoEnergyReserve,
    leaguesDailyIncome,
    battleLootPer1M: lootData.battleLootPer1M || 0,
    battleLootDailyBase: 0,
    battleLootMeta: lootData.battleLootMeta,
    defaultBountyPer1M: 0,
    defaultBattleBonusPct: DEFAULT_DEMO_SNAPSHOT.defaultBattleBonusPct,
    autoLootPer1M: DEFAULT_DEMO_SNAPSHOT.autoLootPer1M,
    normalizedPlayer: normalizePlayer(rawUser),
    foods: extractFoodConfigs(gameConfig),
    fetchedAt: Date.now(),
  };
}
