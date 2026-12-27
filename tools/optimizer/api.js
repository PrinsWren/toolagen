/**
 * Toolagen — Company Optimizer v2.0 API Loader
 *
 * Self-contained loader that fetches:
 *  1. Player workforce, equipped hammers, traits, specializations, contract locks
 *     (`employee.getMyEmployees` with public `employee.getCompanyRoster` fallback).
 *  2. All active companies, managers, regions (deposits, core country), and taxes.
 *  3. Live orderbooks (`tradingOrder.getTopOrders`) for all 20 producible items,
 *     official averages (`itemTrading.getPrices`), and shared 14-day price history
 *     (`market-data` branch) for stability-aware company optimization.
 */

import {
  trpcGet,
  trpcBatchGet,
  sessionCache,
  fetchGameConfig,
  extractFoodConfigs,
  extractUserIdFromInput,
  searchPlayerSuggestions,
  normalizePlayer,
} from '../../js/warera-api.js?v=1.0.86-dev';

const SHARED_HISTORY_URL =
  'https://raw.githubusercontent.com/PrinsWren/toolagen/market-data/market-history.json';
const HAMMER_RARITIES = ['common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic'];

function inferHammerRarity(code, bonusPct) {
  const m = /(\d)$/.exec(String(code || ''));
  if (m) {
    const idx = Math.max(0, Math.min(5, Number(m[1]) - 1));
    return HAMMER_RARITIES[idx];
  }
  const p = Number(bonusPct) || 0;
  if (p >= 46) return 'mythic';
  if (p >= 31) return 'legendary';
  if (p >= 21) return 'epic';
  if (p >= 13) return 'rare';
  if (p >= 7) return 'uncommon';
  return 'common';
}

function aggregateOrderLevels(rawOrders, side) {
  if (!Array.isArray(rawOrders) || rawOrders.length === 0) return [];
  const byPrice = new Map();
  for (const o of rawOrders) {
    const price = Number(o?.price);
    const qty = Number(o?.quantity);
    if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(qty) || qty <= 0) continue;
    const key = price.toFixed(6);
    const cur = byPrice.get(key) || { price, quantity: 0, orderCount: 0 };
    cur.quantity += qty;
    cur.orderCount += 1;
    byPrice.set(key, cur);
  }
  const levels = Array.from(byPrice.values());
  levels.sort((a, b) => (side === 'buy' ? b.price - a.price : a.price - b.price));
  return levels;
}

function normalizeEmployeeObject(raw, gameItems = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw._id || raw.id || '');
  const companyId = String(
    (typeof raw.company === 'object' ? raw.company?._id || raw.company?.id : raw.company) ||
      raw.companyId ||
      ''
  );
  const ownerId = String(
    (typeof raw.owner === 'object' ? raw.owner?._id || raw.owner?.id : raw.owner) ||
      (typeof raw.user === 'object' ? raw.user?._id || raw.user?.id : raw.user) ||
      raw.ownerId ||
      raw.userId ||
      ''
  );
  const name = String(
    raw.name ||
      [raw.firstName, raw.lastName].filter(Boolean).join(' ') ||
      raw.username ||
      `Employee ${id.slice(-4)}`
  ).trim();

  const prodBreak = raw.breakdown?.production || {};
  const flatContribs = {};
  for (const c of prodBreak.contributions || []) {
    if (c && !c.percent && c.code) {
      flatContribs[c.code] = (flatContribs[c.code] || 0) + (Number(c.delta) || 0);
    }
  }

  const pctContribs = {};
  for (const c of raw.productionBonus?.contributions || []) {
    if (c && c.source) {
      pctContribs[c.source] = (pctContribs[c.source] || 0) + (Number(c.percent) || 0);
    }
  }

  const baseProd = Number(prodBreak.base ?? raw.stats?.production ?? raw.production ?? 0) || 0;
  const trainedProd = Number(prodBreak.trained ?? 0) || 0;
  const ownProdS = baseProd + trainedProd;
  const totalProdP = Number(prodBreak.total ?? (ownProdS || baseProd)) || 0;
  const totalBonusB = Number(raw.productionBonus?.total ?? 0) || 0;
  const happinessH = Number(raw.happinessBreakdown?.value ?? raw.happiness ?? 50);
  const estimatePtsH = Number(raw.estimate?.production ?? 0) || 0;

  const rawTraits = Array.isArray(raw.traits) ? raw.traits : [];
  const traits = rawTraits
    .map((t) => {
      if (!t) return null;
      if (typeof t === 'string') return { code: t, arg: null };
      const code = String(t.code || t.id || t.name || '').trim();
      return code ? { code, arg: t.arg ?? null } : null;
    })
    .filter(Boolean);

  const toolCode = raw.toolItem?.code || raw.tool?.code || null;
  const toolPct = Number(pctContribs.tool ?? raw.toolItem?.stats?.production ?? raw.tool?.bonusPct ?? 0) || 0;
  let tool = null;
  if (toolCode || toolPct > 0) {
    const code = String(toolCode || 'hammer');
    const rarity = raw.toolItem?.rarity || gameItems?.[code]?.rarity || inferHammerRarity(code, toolPct);
    const durability = raw.toolItem?.durability ?? null;
    const isBroken = Boolean(
      (durability !== null && Number(durability) <= 0) ||
      (toolCode && toolPct <= 0)
    );
    tool = {
      id: String(raw.toolItem?._id || `eq_${id}_${code}`),
      code,
      family: 'hammer',
      rarity: String(rarity).toLowerCase(),
      bonusPct: Math.max(0, toolPct),
      durability,
      isBroken,
    };
  }

  const rawContractObj =
    (raw.contract && typeof raw.contract === 'object' ? raw.contract : null) ||
    (raw.longTermContract && typeof raw.longTermContract === 'object' ? raw.longTermContract : null);
  const rawLockDate =
    raw.contractEndsAt ??
    raw.contractEndAt ??
    raw.contractUntil ??
    raw.contractExpiresAt ??
    raw.longTermContractEndsAt ??
    raw.longTermContractEndAt ??
    raw.longTermContractUntil ??
    raw.lockedUntil ??
    raw.transferLockedUntil ??
    raw.moveLockedUntil ??
    raw.canTransferAt ??
    raw.canMoveAt ??
    rawContractObj?.endsAt ??
    rawContractObj?.endAt ??
    rawContractObj?.until ??
    rawContractObj?.expiresAt ??
    rawContractObj?.lockedUntil ??
    rawContractObj?.canEndAt ??
    null;
  const parsedLockMs = rawLockDate ? Date.parse(rawLockDate) : NaN;
  const contractLockedUntilMs = Number.isFinite(parsedLockMs) ? parsedLockMs : null;
  const explicitContractFlag = Boolean(
    raw.hasLongTermContract === true ||
      raw.longTermContract === true ||
      raw.isContractLocked === true ||
      raw.contractLocked === true ||
      rawContractObj?.isActive === true
  );
  const isContractLocked = Boolean(
    (contractLockedUntilMs && contractLockedUntilMs > Date.now()) ||
      (explicitContractFlag && (!contractLockedUntilMs || contractLockedUntilMs > Date.now()))
  );

  return {
    id: id || `${name}_${companyId}`,
    name,
    companyId,
    ownerId,
    gender: raw.gender || null,
    nationality: raw.nationality || null,
    age: raw.age ?? null,
    P: totalProdP,
    S: ownProdS || totalProdP,
    B: totalBonusB,
    H: Number.isFinite(happinessH) ? happinessH : 50,
    ptsH: estimatePtsH,
    flat: flatContribs,
    pct: pctContribs,
    specializations: raw.specializations && typeof raw.specializations === 'object' ? raw.specializations : {},
    traits,
    tool,
    wage: Number(raw.wage ?? 0) || 0,
    wageExpectation: Number(raw.wageExpectation ?? 1) || 1,
    createdAtMs: raw.createdAt ? Date.parse(raw.createdAt) : null,
    lastMovedAtMs: raw.lastMovedAt ? Date.parse(raw.lastMovedAt) : null,
    contractLockedUntilMs,
    isContractLocked,
  };
}

async function fetchSharedHistorySafe() {
  try {
    const bucket = Math.floor(Date.now() / 300_000);
    const res = await fetch(`${SHARED_HISTORY_URL}?t=${bucket}`, {
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
    });
    if (!res.ok) return {};
    const json = await res.json();
    return json && typeof json.items === 'object' ? json.items : {};
  } catch (_) {
    return {};
  }
}

export async function loadCompanyOptimizerData(
  apiKey,
  { playerIdentifier = '', fallbackUserId = '', fallbackIdentifier = '', onProgress = null } = {}
) {
  const clean = (apiKey || '').trim();
  const ident = (playerIdentifier || '').trim();

  if (!clean && !ident && !fallbackIdentifier && !fallbackUserId) {
    const err = new Error('Enter a player username/ID or add your Player API key in the top-right API menu.');
    err.code = 'AUTH_ERROR';
    throw err;
  }

  const report = (msg) => {
    if (typeof onProgress === 'function') onProgress(msg);
  };

  const resolveIdentToId = async (rawIdent) => {
    const direct = extractUserIdFromInput(rawIdent);
    if (direct) return direct;
    const ranked = await searchPlayerSuggestions(rawIdent, clean, { limit: 5 }).catch(() => []);
    if (ranked.length > 0) return String(ranked[0].id);
    const searchRes = await trpcGet('search.searchAnything', { searchText: rawIdent }, clean);
    const ids = Array.isArray(searchRes?.userIds) ? searchRes.userIds : [];
    if (ids.length === 0) {
      throw new Error(`No WarEra player found matching "${rawIdent}".`);
    }
    return String(ids[0]);
  };

  report('Resolving player & fetching game config…');
  let targetUserId = ident ? await resolveIdentToId(ident) : '';

  let ownEmpRaw = null;
  if (clean) {
    try {
      ownEmpRaw = await trpcGet('employee.getMyEmployees', undefined, clean);
    } catch (_) {
      ownEmpRaw = null;
    }
  }
  const ownEmpList = Array.isArray(ownEmpRaw)
    ? ownEmpRaw
    : ownEmpRaw?.employees || ownEmpRaw?.items || [];
  const firstNorm = ownEmpList[0] ? normalizeEmployeeObject(ownEmpList[0]) : null;
  const tokenOwnerId = firstNorm?.ownerId || '';

  let effectiveUserId = targetUserId || tokenOwnerId || fallbackUserId || '';
  if (!effectiveUserId && fallbackIdentifier) {
    effectiveUserId = await resolveIdentToId(fallbackIdentifier).catch(() => '');
  }
  if (!effectiveUserId) {
    throw new Error('Enter your WarEra username or User ID in the Player box so Toolagen can load your companies.');
  }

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

  const [gameConfig, pricesRes, regionsRes, countriesById, sharedHistoryByCode, ownerUser, compListRes] =
    await Promise.all([
      fetchGameConfig(clean).catch(() => null),
      trpcGet('itemTrading.getPrices', {}, clean).catch(() => ({})),
      regionsPromise,
      countriesPromise,
      fetchSharedHistorySafe(),
      trpcGet('user.getUserById', { userId: effectiveUserId }, clean).catch(() => null),
      trpcGet('company.getCompanies', { userId: effectiveUserId, perPage: 50 }, clean).catch(() => null),
    ]);

  const gameItems = gameConfig?.items || {};
  const companyConfig = gameConfig?.company || {};
  const changeItemCost = Number(companyConfig.changeItemCost ?? 5) || 5;
  const depositResourceBonus = Number(companyConfig.depositResourceBonus ?? 30) || 30;
  const officialPrices = pricesRes && typeof pricesRes === 'object' ? pricesRes : {};
  const regions = regionsRes && typeof regionsRes === 'object' ? regionsRes : {};

  // Owner Management, Production & Energy skills (for Self-Work fallback in Self-Sufficiency mode)
  const mgmtSkill = ownerUser?.skills?.management;
  const ownerMgmtLvl = Number(mgmtSkill?.level ?? 0) || 0;
  const ownerMgmtPts = Number(mgmtSkill?.total ?? mgmtSkill?.value ?? (mgmtSkill?.level != null ? ownerMgmtLvl + 1 : 0)) || 0;
  const ownerCountryId = String(ownerUser?.country || '');

  const prodSkill = ownerUser?.skills?.production || {};
  const energySkill = ownerUser?.skills?.energy || {};
  const ownerSkills = {
    prodLevel: Number(prodSkill.level ?? 0) || 0,
    prodTotal: Number(prodSkill.total ?? prodSkill.value ?? 30) || 30,
    prodHourlyRegen: Number(prodSkill.hourlyBarRegen ?? 3) || 3,
    energyLevel: Number(energySkill.level ?? 0) || 0,
    energyTotal: Number(energySkill.total ?? energySkill.value ?? 100) || 100,
    energyHourlyRegen: Number(energySkill.hourlyBarRegen ?? 10) || 10,
  };

  const rawCompIds = Array.isArray(compListRes?.items)
    ? [...compListRes.items]
    : Array.isArray(compListRes)
      ? [...compListRes]
      : [];
  // Paginate if player owns more than 50 companies
  let compCursor = compListRes?.nextCursor;
  let compPage = 1;
  while (compCursor && compPage < 4) {
    const nextCompRes = await trpcGet('company.getCompanies', { userId: effectiveUserId, perPage: 50, cursor: compCursor }, clean).catch(() => null);
    const nextItems = Array.isArray(nextCompRes?.items) ? nextCompRes.items : [];
    if (!nextItems.length) break;
    rawCompIds.push(...nextItems);
    compCursor = nextCompRes?.nextCursor;
    compPage += 1;
  }
  const companyIdSet = new Set(
    rawCompIds.map((c) => (typeof c === 'string' ? c : c?._id || c?.id)).filter(Boolean).map(String)
  );

  const usingOwnToken = Boolean(ownEmpList.length > 0 && (!targetUserId || tokenOwnerId === effectiveUserId));
  if (usingOwnToken) {
    for (const e of ownEmpList) {
      if (e?.company) companyIdSet.add(String(e.company));
    }
  }

  // Pre-index own-token employees by companyId to calibrate live management/coreRegion bonus directly
  const ownEmpByCompId = new Map();
  if (usingOwnToken) {
    for (const e of ownEmpList) {
      const ec = String((typeof e?.company === 'object' ? e.company?._id || e.company?.id : e?.company) || '');
      if (!ec) continue;
      if (!ownEmpByCompId.has(ec)) ownEmpByCompId.set(ec, []);
      ownEmpByCompId.get(ec).push(e);
    }
  }

  // Hydrate companies, managers & rosters via batched tRPC calls (prevents HTTP 429 burst!)
  const companyIds = Array.from(companyIdSet);
  const companies = [];
  const rosterEmployeesRaw = [];

  report(`Loading ${companyIds.length} companies & managers…`);
  for (let i = 0; i < companyIds.length; i += 4) {
    const batch = companyIds.slice(i, i + 4);
    const batchCalls = [];
    for (const cid of batch) {
      batchCalls.push({ procedure: 'company.getById', input: { companyId: cid } });
      batchCalls.push({ procedure: 'manager.getByCompanyId', input: { companyId: cid } });
      if (!usingOwnToken) {
        batchCalls.push({ procedure: 'employee.getCompanyRoster', input: { companyId: cid } });
      }
    }
    const stride = usingOwnToken ? 2 : 3;
    const batchRes = await trpcBatchGet(batchCalls, clean).catch(() => []);
    for (let bi = 0; bi < batch.length; bi++) {
      const cid = batch[bi];
      const baseIdx = bi * stride;
      const c = batchRes[baseIdx];
      const mgr = batchRes[baseIdx + 1] || null;
      const roster = usingOwnToken ? null : (batchRes[baseIdx + 2] || null);
      if (!c || c.disabledAt) continue;

      if (!usingOwnToken && Array.isArray(roster?.employees)) {
        rosterEmployeesRaw.push(...roster.employees);
      }

      const regionId = String(typeof c.region === 'object' ? c.region?._id || c.region?.id : c.region || '');
      const reg = regionId ? regions[regionId] : null;
      const countryId = String(reg?.country || '');
      const coreCountryId = String(reg?.initialCountry ?? reg?.country ?? '');
      const countryObj = countryId ? countriesById[countryId] : null;
      const taxPct = Number(countryObj?.taxes?.income ?? 0) || 0;
      const marketTaxPct = Number(countryObj?.taxes?.market ?? 0) || 0;

      const depositItemCode =
        reg?.deposit?.type || reg?.deposit?.itemCode || (typeof reg?.deposit === 'string' ? reg.deposit : null);

      const breakRoom = Math.max(1, Number(c.activeUpgradeLevels?.breakRoom) || 1);
      const autoEngineLvl = Number(c.activeUpgradeLevels?.automatedEngine) || 0;
      const storageLvl = Number(c.activeUpgradeLevels?.storage) || 0;

      const mgrActive = Boolean(mgr && !mgr.isInactive);
      const mgrLvl = mgrActive ? Number(mgr.managementLevel ?? 0) || 0 : 0;
      const mgrPts = mgrActive ? mgrLvl + 1 : 0;
      const mgrBonusPct = Math.min(22, mgrPts * 2);
      const combinedMgmtPct = Math.min(44, ownerMgmtPts * 2 + mgrBonusPct);
      const isHomeCountry = Boolean(ownerCountryId && countryId === ownerCountryId);
      const isCoreRegion = Boolean(coreCountryId && countryId === coreCountryId);

      // Calibrate directly from live employee productionBonus.contributions when available
      let baseCompanyBonusPct = combinedMgmtPct + (isCoreRegion ? 5 : 0);
      let effectiveCorePct = isCoreRegion ? 5 : 0;
      const sampleRawEmp = ownEmpByCompId.get(String(c._id || cid))?.[0];
      const sampleContribs = sampleRawEmp?.productionBonus?.contributions;
      if (Array.isArray(sampleContribs) && sampleContribs.length > 0) {
        let obsMgmt = null;
        let obsCore = null;
        for (const ch of sampleContribs) {
          if (ch?.source === 'management') obsMgmt = (obsMgmt ?? 0) + (Number(ch.percent) || 0);
          else if (ch?.source === 'coreRegion') obsCore = (obsCore ?? 0) + (Number(ch.percent) || 0);
        }
        if (obsCore !== null) effectiveCorePct = obsCore;
        if (obsMgmt !== null || obsCore !== null) {
          baseCompanyBonusPct = (obsMgmt ?? combinedMgmtPct) + effectiveCorePct;
        }
      }

      const hasActiveDeposit = Boolean(depositItemCode && depositItemCode === c.itemCode);
      const companyBonusPct = baseCompanyBonusPct + (hasActiveDeposit ? depositResourceBonus : 0);
      // Owner self-work uses region/deposit bonuses, NOT employee-only management bonus
      const selfWorkBonusPct = effectiveCorePct + (hasActiveDeposit ? depositResourceBonus : 0);

      const itemCfg = gameItems[c.itemCode] || {};
      companies.push({
        id: String(c._id || cid),
        name: String(c.name || `${c.itemCode || 'Company'} #${cid.slice(-4)}`),
        itemCode: String(c.itemCode || ''),
        isRaw: itemCfg.type === 'raw',
        isFull: Boolean(c.isFull),
        regionId,
        regionName: String(reg?.name || ''),
        countryId,
        coreCountryId,
        isHomeCountry,
        isCoreRegion,
        depositItemCode: depositItemCode ? String(depositItemCode) : null,
        depositBonusPct: depositResourceBonus,
        taxPct,
        marketTaxPct,
        baseCompanyBonusPct,
        companyBonusPct,
        selfWorkBonusPct,
        maxSlots: breakRoom,
        breakRoomLvl: breakRoom,
        autoEngineLvl,
        storageLvl,
        manager: mgr ? { level: mgrLvl, active: mgrActive, hourlyWage: Number(mgr.hourlyWage ?? 0) || 0 } : null,
      });
    }
  }

  // Batch-fetch live orderbooks for all 20 producible items (2 batch HTTP calls instead of 20!)
  const producibleCodes = Object.keys(officialPrices)
    .filter((code) => {
      const cfg = gameItems[code];
      return cfg && (cfg.type === 'raw' || cfg.type === 'product') && Number(cfg.productionPoints) > 0;
    })
    .sort();

  const orderbooksByCode = {};
  let obDone = 0;
  for (let i = 0; i < producibleCodes.length; i += 10) {
    const batch = producibleCodes.slice(i, i + 10);
    report(`Fetching live orderbooks (${obDone}/${producibleCodes.length} items)…`);
    const batchRes = await trpcBatchGet(
      batch.map((itemCode) => ({ procedure: 'tradingOrder.getTopOrders', input: { itemCode, limit: 12 } })),
      clean
    ).catch(() => []);
    for (let k = 0; k < batch.length; k++) {
      const itemCode = batch[k];
      const raw = batchRes[k] || null;
      orderbooksByCode[itemCode] = {
        itemCode,
        buyLevels: aggregateOrderLevels(raw?.buyOrders, 'buy'),
        sellLevels: aggregateOrderLevels(raw?.sellOrders, 'sell'),
      };
      obDone += 1;
    }
  }

  const activeCompanyIds = new Set(companies.map((c) => c.id));
  const sourceEmpRaw = usingOwnToken ? ownEmpList : rosterEmployeesRaw;
  const employees = sourceEmpRaw
    .map((e) => normalizeEmployeeObject(e, gameItems))
    .filter((e) => e && activeCompanyIds.has(e.companyId));

  const equippedToolsCount = employees.filter((e) => e.tool && !e.tool.isBroken).length;

  return {
    employees,
    companies,
    gameItems,
    producibleCodes,
    officialPrices,
    orderbooksByCode,
    sharedHistoryByCode,
    changeItemCost,
    depositResourceBonus,
    ownerUser: ownerUser
      ? { id: String(ownerUser._id || effectiveUserId), username: ownerUser.username || ident }
      : { id: effectiveUserId, username: ident },
    normalizedPlayer: ownerUser ? normalizePlayer(ownerUser) : null,
    foods: extractFoodConfigs(gameConfig),
    ownerManagementLvl: ownerMgmtLvl,
    ownerManagementPts: ownerMgmtPts,
    ownerSkills,
    usingOwnToken,
    equippedToolsCount,
    fetchedAt: Date.now(),
  };
}
