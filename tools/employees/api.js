/**
 * Toolagen — Employee Manager API Loader
 */
import {
  trpcGet,
  sessionCache,
  fetchGameConfig,
  extractFoodConfigs,
  extractUserIdFromInput,
  searchPlayerSuggestions,
  normalizePlayer,
} from '../../js/warera-api.js?v=1.0.28-dev';

const HAMMER_RARITIES = ['common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic'];

function inferHammerRarity(code, bonusPct) {
  const m = /(\d)$/.exec(String(code || ''));
  if (m) {
    const idx = Math.max(0, Math.min(5, Number(m[1]) - 1));
    return HAMMER_RARITIES[idx];
  }
  const p = Number(bonusPct) || 0;
  if (p >= 51) return 'mythic';
  if (p >= 36) return 'legendary';
  if (p >= 23) return 'epic';
  if (p >= 13) return 'rare';
  if (p >= 7) return 'uncommon';
  return 'common';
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

  // Exact WarEra v0.28 breakdown fields from employee.getMyEmployees / employee.getCompanyRoster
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
  const ownProdS = baseProd + trainedProd; // Base + trained (used by Mentor / Rival)
  const totalProdP = Number(prodBreak.total ?? (ownProdS || baseProd)) || 0;
  const totalBonusB = Number(raw.productionBonus?.total ?? 0) || 0;
  const happinessH = Number(raw.happinessBreakdown?.value ?? raw.happiness ?? 50);
  const estimatePtsH = Number(raw.estimate?.production ?? 0) || 0;

  // Normalize traits preserving both `code` and optional `arg` (e.g. specialist good, friend/nemesis id)
  const rawTraits = Array.isArray(raw.traits) ? raw.traits : [];
  const traits = rawTraits
    .map((t) => {
      if (!t) return null;
      if (typeof t === 'string') return { code: t, arg: null };
      const code = String(t.code || t.id || t.name || '').trim();
      return code ? { code, arg: t.arg ?? null } : null;
    })
    .filter(Boolean);

  // Equipped universal tool (hammer1..hammer6): code lives on `raw.toolItem.code`,
  // while the exact rolled % bonus lives in `productionBonus.contributions` under `source === 'tool'`!
  const toolCode = raw.toolItem?.code || raw.tool?.code || null;
  const toolPct = Number(pctContribs.tool ?? raw.toolItem?.stats?.production ?? raw.tool?.bonusPct ?? 0) || 0;
  let tool = null;
  if (toolCode || toolPct > 0) {
    const code = String(toolCode || 'hammer');
    const rarity = raw.toolItem?.rarity || gameItems?.[code]?.rarity || inferHammerRarity(code, toolPct);
    const durability = raw.toolItem?.durability ?? null;
    const isBroken = Boolean(toolCode && toolPct <= 0 && (durability !== null ? Number(durability) <= 0 : true));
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

  // Long-term contract lock (WarEra 10-day contract prevents moving or firing)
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
    contractLockedUntilMs,
    isContractLocked,
  };
}

/**
 * Loads the player's workforce, equipped tools, companies, active managers,
 * countries (taxes), regions (core/home country), and live item prices.
 *
 * Uses `employee.getMyEmployees` when the API key belongs to the target player
 * (unlocking equipped tool % and hidden traits), and automatically falls back
 * to `employee.getCompanyRoster` per company when inspecting another player.
 */
export async function loadEmployeeManagerData(
  apiKey,
  { playerIdentifier = '', fallbackUserId = '', fallbackIdentifier = '' } = {}
) {
  const clean = (apiKey || '').trim();
  const ident = (playerIdentifier || '').trim();

  if (!clean && !ident && !fallbackIdentifier && !fallbackUserId) {
    const err = new Error('Enter a player username/ID or add your Player API key in the top-right API menu.');
    err.code = 'AUTH_ERROR';
    throw err;
  }

  const resolveIdentToId = async (rawIdent) => {
    const direct = extractUserIdFromInput(rawIdent);
    if (direct) return direct;
    const ranked = await searchPlayerSuggestions(rawIdent, clean, 5).catch(() => []);
    if (ranked.length > 0) return String(ranked[0].id);
    const searchRes = await trpcGet('search.searchAnything', { searchText: rawIdent }, clean);
    const ids = Array.isArray(searchRes?.userIds) ? searchRes.userIds : [];
    if (ids.length === 0) {
      throw new Error(`No WarEra player found matching "${rawIdent}".`);
    }
    return String(ids[0]);
  };

  // 1. Resolve target userId if an explicit username / ID was entered in Employee Manager
  let targetUserId = ident ? await resolveIdentToId(ident) : '';

  // 2. Try `employee.getMyEmployees` if an API key is set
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

  // 3. Load shared reference data (cached per session) + target user + company IDs
  const nowMs = Date.now();
  const pricesPromise =
    sessionCache.itemPrices && nowMs - sessionCache.itemPricesFetchedAt < 300_000
      ? Promise.resolve(sessionCache.itemPrices)
      : trpcGet('itemTrading.getPrices', {}, clean)
          .then((p) => {
            sessionCache.itemPrices = p;
            sessionCache.itemPricesFetchedAt = Date.now();
            return p;
          })
          .catch(() => ({}));

  const regionsPromise = sessionCache.regionsObject
    ? Promise.resolve(sessionCache.regionsObject)
    : trpcGet('region.getRegionsObject', {}, clean)
        .then((r) => {
          sessionCache.regionsObject = r;
          return r;
        })
        .catch(() => ({}));

  const countriesPromise = sessionCache.countriesById
    ? Promise.resolve(sessionCache.countriesById)
    : trpcGet('country.getAllCountries', {}, clean)
        .then((list) => {
          const map = {};
          for (const c of Array.isArray(list) ? list : []) {
            if (c?._id) map[c._id] = c;
          }
          sessionCache.countriesById = map;
          return map;
        })
        .catch(() => ({}));

  const ppValPromise =
    sessionCache.ppMoneyValue !== null
      ? Promise.resolve(sessionCache.ppMoneyValue)
      : trpcGet('gameStat.getPpMoneyValue', {}, clean)
          .then((v) => {
            const num = typeof v === 'number' ? v : Number(v?.value ?? v?.ppValue ?? 0) || 0;
            sessionCache.ppMoneyValue = num;
            return num;
          })
          .catch(() => 0);

  const [gameConfig, pricesRes, regionsRes, countriesById, ppValue, ownerUser, compListRes] = await Promise.all([
    fetchGameConfig(clean).catch(() => null),
    pricesPromise,
    regionsPromise,
    countriesPromise,
    ppValPromise,
    trpcGet('user.getUserById', { userId: effectiveUserId }, clean).catch(() => null),
    trpcGet('company.getCompanies', { userId: effectiveUserId, perPage: 50 }, clean).catch(() => null),
  ]);

  const gameItems = gameConfig?.items || {};
  const prices = pricesRes && typeof pricesRes === 'object' ? pricesRes : {};
  const regions = regionsRes && typeof regionsRes === 'object' ? regionsRes : {};

  // Owner Management points: in WarEra, `skills.management.value` = level + 1 (each point = +2%, up to +22%)
  const mgmtSkill = ownerUser?.skills?.management;
  const ownerMgmtLvl = Number(mgmtSkill?.level ?? 0) || 0;
  const ownerMgmtPts = Number(mgmtSkill?.value ?? (mgmtSkill?.level != null ? ownerMgmtLvl + 1 : 0)) || 0;
  const ownerCountryId = String(ownerUser?.country || '');

  const rawCompIds = Array.isArray(compListRes?.items) ? compListRes.items : Array.isArray(compListRes) ? compListRes : [];
  const companyIdSet = new Set(
    rawCompIds.map((c) => (typeof c === 'string' ? c : c?._id || c?.id)).filter(Boolean).map(String)
  );

  const usingOwnToken = Boolean(ownEmpList.length > 0 && (!targetUserId || tokenOwnerId === effectiveUserId));
  if (usingOwnToken) {
    for (const e of ownEmpList) {
      if (e?.company) companyIdSet.add(String(e.company));
    }
  }

  // 4. Hydrate companies, active managers, and (if not using own token) public company rosters in polite batches of 4
  const companyIds = Array.from(companyIdSet);
  const companies = [];
  const rosterEmployeesRaw = [];

  for (let i = 0; i < companyIds.length; i += 4) {
    const batch = companyIds.slice(i, i + 4);
    const hydrated = await Promise.all(
      batch.map(async (cid) => {
        try {
          const [c, mgr, roster] = await Promise.all([
            trpcGet('company.getById', { companyId: cid }, clean),
            trpcGet('manager.getByCompanyId', { companyId: cid }, clean).catch(() => null),
            usingOwnToken
              ? Promise.resolve(null)
              : trpcGet('employee.getCompanyRoster', { companyId: cid }, clean).catch(() => null),
          ]);
          if (!c || c.disabledAt) return null;

          if (!usingOwnToken && Array.isArray(roster?.employees)) {
            rosterEmployeesRaw.push(...roster.employees);
          }

          const regionId = String(typeof c.region === 'object' ? c.region?._id || c.region?.id : c.region || '');
          const reg = regionId ? regions[regionId] : null;
          const countryId = String(reg?.country || '');
          const coreCountryId = String(reg?.initialCountry ?? reg?.country ?? '');
          const countryObj = countryId ? countriesById[countryId] : null;
          const taxPct = Number(countryObj?.taxes?.income ?? 0) || 0;

          const breakRoom = Math.max(1, Number(c.activeUpgradeLevels?.breakRoom) || 1);
          const autoEngineLvl = Number(c.activeUpgradeLevels?.automatedEngine) || 0;
          const storageLvl = Number(c.activeUpgradeLevels?.storage) || 0;

          const mgrActive = Boolean(mgr && !mgr.isInactive);
          const mgrLvl = mgrActive ? Number(mgr.managementLevel ?? 0) || 0 : 0;
          const mgrPts = mgrActive ? mgrLvl + 1 : 0;
          const mgrBonusPct = Math.min(22, mgrPts * 2);
          const combinedMgmtPct = Math.min(44, ownerMgmtPts * 2 + mgrBonusPct);
          const isHomeCountry = Boolean(ownerCountryId && countryId === ownerCountryId);
          const companyBonusPct = combinedMgmtPct + (isHomeCountry ? 5 : 0);

          const itemCfg = gameItems[c.itemCode] || {};
          return {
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
            taxPct,
            companyBonusPct,
            maxSlots: breakRoom,
            breakRoomLvl: breakRoom,
            autoEngineLvl,
            storageLvl,
            manager: mgr ? { level: mgrLvl, active: mgrActive, hourlyWage: Number(mgr.hourlyWage ?? 0) || 0 } : null,
          };
        } catch (_) {
          return null;
        }
      })
    );
    for (const comp of hydrated) {
      if (comp) companies.push(comp);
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
    prices,
    ppValue,
    ownerUser: ownerUser ? { id: String(ownerUser._id || effectiveUserId), username: ownerUser.username || ident } : { id: effectiveUserId, username: ident },
    normalizedPlayer: ownerUser ? normalizePlayer(ownerUser) : null,
    foods: extractFoodConfigs(gameConfig),
    ownerManagementLvl: ownerMgmtLvl,
    ownerManagementPts: ownerMgmtPts,
    usingOwnToken,
    equippedToolsCount,
    rawSample: {
      usingOwnToken,
      equippedToolsDetected: equippedToolsCount,
      employeeSample: sourceEmpRaw[0] || null,
    },
    fetchedAt: Date.now(),
  };
}
