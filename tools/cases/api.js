/**
 * Toolagen — Case Analyser API Loader
 *
 * Fetches live market orderbooks & prices for Case 1, Case 2, Wooden Case, and Scraps,
 * live `itemMarket` fresh-gear sale prices per rarity (for true optimal
 * Sell-vs-Scrap EV), and a player's FULL lifetime `openCase` history (up to
 * 150 pages = 15,000 openings) with incremental localStorage caching.
 */
import {
  trpcGet,
  trpcBatchGet,
  sessionCache,
  normalizePlayer,
  extractUserIdFromInput,
  searchPlayerSuggestions,
} from '../../js/warera-api.js?v=1.0.87-dev';

const ITEM_MARKET_CACHE_TTL_MS = 5 * 60_000;
const CASE_HIST_CACHE_KEY = 'toolagen_case_hist_v4';
const MAX_CACHED_USERS = 5;
const TRACKED_CASES = new Set(['case1', 'case2', 'woodenCase', 'toolbox']);
const RARITY_LIST = ['common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic'];
const TOOL_PROD_MEAN = {
  common: 4.5,
  uncommon: 9.5,
  rare: 16.5,
  epic: 25.5,
  legendary: 38.0,
  mythic: 55.5,
};
const RARITY_RANK_MAP = {
  common: 0,
  uncommon: 1,
  rare: 2,
  epic: 3,
  legendary: 4,
  mythic: 5,
};

function makeEmptyCounts() {
  return {
    case1: { common: 0, uncommon: 0, rare: 0, epic: 0, legendary: 0, mythic: 0 },
    case2: { common: 0, uncommon: 0, rare: 0, epic: 0, legendary: 0, mythic: 0 },
    woodenCase: { common: 0, uncommon: 0, rare: 0, epic: 0, legendary: 0, mythic: 0 },
    toolbox: { common: 0, uncommon: 0, rare: 0, epic: 0, legendary: 0, mythic: 0 },
  };
}

function makeEmptyNotables() {
  return { case1: [], case2: [], woodenCase: [], toolbox: [] };
}

function readHistoryCacheMap() {
  try {
    const raw = JSON.parse(localStorage.getItem(CASE_HIST_CACHE_KEY) || '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch (_) {
    return {};
  }
}

function writeHistoryCacheEntry(entry) {
  try {
    const map = readHistoryCacheMap();
    map[entry.userId] = entry;
    const keys = Object.keys(map);
    if (keys.length > MAX_CACHED_USERS) {
      keys
        .sort((a, b) => (Number(map[a]?.updatedAt) || 0) - (Number(map[b]?.updatedAt) || 0))
        .slice(0, keys.length - MAX_CACHED_USERS)
        .forEach((k) => delete map[k]);
    }
    localStorage.setItem(CASE_HIST_CACHE_KEY, JSON.stringify(map));
  } catch (_) {}
}

function cloneCounts(src) {
  const out = makeEmptyCounts();
  for (const code of TRACKED_CASES) {
    for (const r of RARITY_LIST) {
      out[code][r] = Math.max(0, Number(src?.[code]?.[r]) || 0);
    }
  }
  return out;
}

function cloneNotables(src) {
  const out = makeEmptyNotables();
  for (const code of TRACKED_CASES) {
    if (Array.isArray(src?.[code])) {
      out[code] = src[code].slice(0, 8).map((p) => ({ ...p }));
    }
  }
  return out;
}

function countAllTracked(countsByCase) {
  let total = 0;
  for (const code of TRACKED_CASES) {
    for (const r of RARITY_LIST) {
      total += Number(countsByCase?.[code]?.[r]) || 0;
    }
  }
  return total;
}

function mergePullIntoNotables(list, pull) {
  const rank = RARITY_RANK_MAP[pull.dropRarity] ?? 0;
  if (rank < 2) return; // Rare+ only
  if (list.some((x) => x.id === pull.id)) return;
  list.push(pull);
  list.sort(
    (a, b) =>
      (RARITY_RANK_MAP[b.dropRarity] ?? 0) - (RARITY_RANK_MAP[a.dropRarity] ?? 0) ||
      (Number(b.createdAtMs) || 0) - (Number(a.createdAtMs) || 0)
  );
  if (list.length > 8) list.length = 8;
}

function summarizeOrderbook(raw) {
  const buyLevels = Array.isArray(raw?.buyOrders) ? raw.buyOrders : [];
  const sellLevels = Array.isArray(raw?.sellOrders) ? raw.sellOrders : [];
  const bestBid = buyLevels.length > 0 ? Math.max(...buyLevels.map((l) => Number(l.price) || 0)) : null;
  const bestAsk =
    sellLevels.length > 0 ? Math.min(...sellLevels.map((l) => Number(l.price) || 0).filter((p) => p > 0)) : null;
  return {
    bestBid: Number.isFinite(bestBid) && bestBid > 0 ? bestBid : null,
    bestAsk: Number.isFinite(bestAsk) && bestAsk > 0 ? bestAsk : null,
  };
}

function trimmedMean(values) {
  if (!Array.isArray(values) || values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const k = sorted.length >= 10 ? Math.floor(sorted.length * 0.05) : 0;
  const slice = k > 0 ? sorted.slice(k, sorted.length - k) : sorted;
  return slice.reduce((a, b) => a + b, 0) / Math.max(1, slice.length);
}

async function fetchLiveItemMarketByRarity(cleanKey, itemsCfg = {}, { force = false } = {}) {
  const now = Date.now();
  if (
    !force &&
    sessionCache.caseItemMarket &&
    now - (Number(sessionCache.caseItemMarketFetchedAt) || 0) < ITEM_MARKET_CACHE_TTL_MS
  ) {
    return sessionCache.caseItemMarket;
  }
  if (!cleanKey) {
    return { byRarity: {}, byCode: {}, isLive: false, sampleCount: 0 };
  }

  const byRarVals = {};
  const byCodeVals = {};
  const avgByCode = {};
  let cursor = undefined;
  let sampleCount = 0;

  for (let page = 0; page < 4; page++) {
    const inp = { transactionType: 'itemMarket', limit: 100 };
    if (cursor) inp.cursor = cursor;
    const res = await trpcGet('transaction.getPaginatedTransactions', inp, cleanKey).catch(() => null);
    const items = Array.isArray(res?.items) ? res.items : [];
    if (items.length === 0) break;
    for (const t of items) {
      const it = t?.item || {};
      const code = String(it.code || t?.itemCode || '');
      const money = Number(t?.money) || 0;
      const state = it.state !== undefined && it.state !== null ? Number(it.state) : 100;
      if (money <= 0 || state < 90 || !code) continue; // Fresh case-like drops only
      const rar = String(itemsCfg?.[code]?.rarity || '').toLowerCase();
      if (!rar) continue;
      if (!byRarVals[rar]) byRarVals[rar] = [];
      byRarVals[rar].push(money);
      if (!byCodeVals[code]) byCodeVals[code] = [];
      byCodeVals[code].push(money);
      const mAvg = Number(t?.marketAvgPrice);
      if (Number.isFinite(mAvg) && mAvg > 0 && !avgByCode[code]) {
        avgByCode[code] = mAvg;
      }
      sampleCount += 1;
    }
    cursor = res?.nextCursor || undefined;
    if (!cursor) break;
  }

  const byRarity = {};
  for (const [rar, vals] of Object.entries(byRarVals)) {
    if (vals.length > 0) {
      byRarity[rar] = { price: trimmedMean(vals), n: vals.length };
    }
  }
  const byCode = {};
  for (const [code, vals] of Object.entries(byCodeVals)) {
    if (vals.length > 0) {
      byCode[code] = { price: trimmedMean(vals), n: vals.length };
    }
  }
  for (const [code, mAvg] of Object.entries(avgByCode)) {
    if (!byCode[code]) {
      byCode[code] = { price: mAvg, n: 1, fromAvg: true };
    }
  }

  const payload = { byRarity, byCode, isLive: sampleCount >= 10, sampleCount };
  if (payload.isLive) {
    sessionCache.caseItemMarket = payload;
    sessionCache.caseItemMarketFetchedAt = now;
  }
  return payload;
}

export async function loadCaseMarketOnly(apiKey = '', { force = false } = {}) {
  const clean = (apiKey || '').trim();
  const cfgPromise = sessionCache.gameConfig
    ? Promise.resolve(sessionCache.gameConfig)
    : trpcGet('gameConfig.getGameConfig', undefined, clean)
        .then((cfg) => {
          if (cfg) sessionCache.gameConfig = cfg;
          return cfg;
        })
        .catch(() => null);

  const now = Date.now();
  const useCachedPrices = !force && sessionCache.itemPrices && now - (Number(sessionCache.itemPricesFetchedAt) || 0) < 60_000;
  const batchCalls = [
    ...(useCachedPrices ? [] : [{ procedure: 'itemTrading.getPrices', input: {} }]),
    { procedure: 'tradingOrder.getTopOrders', input: { itemCode: 'case1', limit: 10 } },
    { procedure: 'tradingOrder.getTopOrders', input: { itemCode: 'case2', limit: 10 } },
    { procedure: 'tradingOrder.getTopOrders', input: { itemCode: 'scraps', limit: 10 } },
  ];
  const [gameConfig, batchRes] = await Promise.all([
    cfgPromise,
    trpcBatchGet(batchCalls, clean).catch(() => []),
  ]);
  const off = useCachedPrices ? 0 : 1;
  const pricesRes = useCachedPrices
    ? sessionCache.itemPrices
    : (batchRes[0] && typeof batchRes[0] === 'object' ? batchRes[0] : null);
  if (!useCachedPrices && pricesRes && Object.keys(pricesRes).length > 0) {
    sessionCache.itemPrices = pricesRes;
    sessionCache.itemPricesFetchedAt = now;
  }
  const ob1 = batchRes[off] || null;
  const ob2 = batchRes[off + 1] || null;
  const obScraps = batchRes[off + 2] || null;

  const itemMarket = await fetchLiveItemMarketByRarity(clean, gameConfig?.items || {}, { force });
  const ob1Sum = summarizeOrderbook(ob1);
  const ob2Sum = summarizeOrderbook(ob2);
  const scrapsSum = summarizeOrderbook(obScraps);
  const hasMarketData = Boolean(
    (pricesRes && Object.keys(pricesRes).length > 0) ||
      ob1Sum.bestBid || ob1Sum.bestAsk ||
      ob2Sum.bestBid || ob2Sum.bestAsk ||
      scrapsSum.bestBid || scrapsSum.bestAsk
  );

  return {
    officialPrices: pricesRes || {},
    orderbooks: {
      case1: ob1Sum,
      case2: ob2Sum,
      scraps: scrapsSum,
    },
    hasMarketData,
    itemMarketByRarity: itemMarket.byRarity,
    itemMarketByCode: itemMarket.byCode,
    weaponChancePct: Number(gameConfig?.loot?.weaponChancePercent) || 30,
    isLiveItemMarket: itemMarket.isLive,
    itemMarketSampleCount: itemMarket.sampleCount,
    fetchedAt: Date.now(),
  };
}

export async function loadCaseLuckData(
  apiKey = '',
  {
    playerIdentifier = '',
    fallbackUserId = '',
    fallbackUsername = '',
    maxPages = 150,
    forceFullResync = false,
    onProgress = null,
  } = {}
) {
  const clean = (apiKey || '').trim();
  if (onProgress) onProgress('Fetching live case, scrap & gear market prices…');

  const cfgPromise = sessionCache.gameConfig
    ? Promise.resolve(sessionCache.gameConfig)
    : trpcGet('gameConfig.getGameConfig', undefined, clean)
        .then((cfg) => {
          if (cfg) sessionCache.gameConfig = cfg;
          return cfg;
        })
        .catch(() => null);

  const marketPromise = loadCaseMarketOnly(clean);

  // Resolve target userId
  let userId = extractUserIdFromInput(playerIdentifier) || '';
  if (!userId && playerIdentifier.trim()) {
    const sug = await searchPlayerSuggestions(playerIdentifier.trim(), clean).catch(() => []);
    const exact = sug.find((s) => (s.username || '').toLowerCase() === playerIdentifier.trim().toLowerCase());
    userId = exact?.id || sug[0]?.id || '';
    if (!userId) {
      throw new Error(`No WarEra player found matching "${playerIdentifier.trim()}".`);
    }
  }
  if (!userId && fallbackUserId) userId = String(fallbackUserId);
  if (!userId && clean) {
    const ownEmps = await trpcGet('employee.getMyEmployees', undefined, clean).catch(() => null);
    const items = Array.isArray(ownEmps?.items) ? ownEmps.items : Array.isArray(ownEmps) ? ownEmps : [];
    userId = String(items[0]?.owner || items[0]?.employer || '');
  }

  const [gameConfig, market] = await Promise.all([cfgPromise, marketPromise]);
  const itemsCfg = gameConfig?.items || {};

  if (!userId) {
    return {
      user: null,
      normalizedPlayer: null,
      countsByCase: makeEmptyCounts(),
      notablePulls: makeEmptyNotables(),
      toolboxProdSum: 0,
      woodenCCSum: 0,
      totalOpenings: 0,
      skippedLegacyCount: 0,
      reachedHistoryEnd: true,
      usedCache: false,
      newSyncedCount: 0,
      ...market,
    };
  }

  const rawUser = await trpcGet('user.getUserById', { userId }, clean).catch(() => null);
  const normalizedPlayer = rawUser ? normalizePlayer(rawUser) : null;

  const cacheMap = readHistoryCacheMap();
  const cached = !forceFullResync ? cacheMap[userId] : null;
  const useIncremental = Boolean(cached && cached.reachedEnd && cached.latestTxId && cached.countsByCase);

  const countsByCase = useIncremental ? cloneCounts(cached.countsByCase) : makeEmptyCounts();
  const notablePulls = useIncremental ? cloneNotables(cached.notablePulls) : makeEmptyNotables();
  let toolboxProdSum = useIncremental ? Number(cached.toolboxProdSum) || 0 : 0;
  let woodenCCSum = useIncremental ? Number(cached.woodenCCSum) || 0 : 0;
  let skippedLegacyCount = useIncremental ? Number(cached.skippedLegacyCount) || 0 : 0;

  let cursor = undefined;
  let reachedHistoryEnd = false;
  let newestTxId = useIncremental ? cached.latestTxId : '';
  let newSyncedCount = 0;
  let fetchedError = false;
  let hitKnownTx = false;

  for (let page = 1; page <= maxPages; page++) {
    const runningTotal = countAllTracked(countsByCase);
    if (onProgress) {
      onProgress(
        useIncremental
          ? `Checking new openings since last sync (${newSyncedCount} new)…`
          : `Scanning lifetime history (${runningTotal.toLocaleString()} cases, page ${page})…`
      );
    }
    const inp = { userId, transactionType: 'openCase', limit: 100 };
    if (cursor) inp.cursor = cursor;
    const res = await trpcGet('transaction.getPaginatedTransactions', inp, clean).catch(() => null);
    if (!res) {
      fetchedError = true;
      break;
    }
    const pageItems = Array.isArray(res?.items) ? res.items : [];
    if (pageItems.length === 0) {
      reachedHistoryEnd = true;
      break;
    }

    for (const t of pageItems) {
      const txId = String(t?._id || '');
      if (page === 1 && newSyncedCount === 0 && txId && !hitKnownTx) {
        if (!useIncremental || txId !== cached.latestTxId) {
          newestTxId = txId;
        }
      }
      if (useIncremental && txId && txId === cached.latestTxId) {
        hitKnownTx = true;
        break;
      }

      const rawCode = String(t?.itemCode || '');
      const dropItem = t?.item || {};
      const itemType = String(itemsCfg[rawCode]?.type || '').toLowerCase();
      const isWoodenDrop =
        rawCode === 'woodenCase' ||
        (!dropItem.code && rawCode && !TRACKED_CASES.has(rawCode) && (itemType === 'raw' || itemType === 'product'));

      if (!isWoodenDrop && !TRACKED_CASES.has(rawCode)) {
        skippedLegacyCount += 1;
        newSyncedCount += 1;
        continue;
      }

      const caseCode = isWoodenDrop ? 'woodenCase' : rawCode;
      const dropCode = isWoodenDrop ? String(dropItem.code || rawCode) : String(dropItem.code || '');
      const cfg = itemsCfg[dropCode] || {};
      const rawRar = String(cfg.rarity || 'common').toLowerCase();
      const dropRarity = RARITY_LIST.includes(rawRar) ? rawRar : 'common';
      const qty = Math.max(1, Number(t?.quantity) || 1);

      countsByCase[caseCode][dropRarity] += 1;
      newSyncedCount += 1;

      if (caseCode === 'toolbox') {
        const prodRoll = Number(dropItem?.skills?.production);
        toolboxProdSum += Number.isFinite(prodRoll) && prodRoll > 0 ? prodRoll : TOOL_PROD_MEAN[dropRarity] || 4.5;
      } else if (caseCode === 'woodenCase') {
        const unitPrice = Number(market?.officialPrices?.[dropCode]) || 0;
        woodenCCSum += qty * unitPrice;
      }

      if ((RARITY_RANK_MAP[dropRarity] ?? 0) >= 2) {
        mergePullIntoNotables(notablePulls[caseCode], {
          id: txId || `${caseCode}_${t.createdAt || newSyncedCount}`,
          caseCode,
          dropCode,
          dropRarity,
          quantity: qty,
          createdAtMs: t.createdAt ? Date.parse(t.createdAt) || 0 : 0,
        });
      }
    }

    if (hitKnownTx) {
      reachedHistoryEnd = true;
      break;
    }
    cursor = res?.nextCursor || undefined;
    if (!cursor) {
      reachedHistoryEnd = true;
      break;
    }
  }

  const totalOpenings = countAllTracked(countsByCase);

  // If incremental sync exhausted maxPages without finding cached.latestTxId, refuse to double-count!
  const incrementalMissedAnchor = useIncremental && !hitKnownTx && Boolean(cursor);
  const safeToPersist = !fetchedError && !incrementalMissedAnchor && totalOpenings > 0 && newestTxId;
  if (safeToPersist) {
    writeHistoryCacheEntry({
      userId,
      latestTxId: newestTxId,
      reachedEnd: reachedHistoryEnd,
      skippedLegacyCount,
      countsByCase,
      notablePulls,
      toolboxProdSum,
      woodenCCSum,
      updatedAt: Date.now(),
    });
  }

  return {
    user: rawUser
      ? { id: String(rawUser._id || userId), username: String(rawUser.username || fallbackUsername || 'Player') }
      : { id: userId, username: fallbackUsername || (extractUserIdFromInput(playerIdentifier) ? 'Player' : playerIdentifier) || 'Player' },
    normalizedPlayer,
    countsByCase,
    notablePulls,
    toolboxProdSum,
    woodenCCSum,
    totalOpenings,
    skippedLegacyCount,
    reachedHistoryEnd,
    usedCache: useIncremental && !fetchedError,
    newSyncedCount,
    ...market,
  };
}
