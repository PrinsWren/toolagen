/**
 * Toolagen — Case Luck API Loader
 *
 * Fetches live market orderbooks & prices for Case 1, Case 2, and Scraps,
 * live `itemMarket` fresh-gear sale prices per rarity (for true optimal
 * Sell-vs-Scrap EV), and up to 1,000 of a player's historical `openCase` pulls.
 */
import {
  trpcGet,
  sessionCache,
  normalizePlayer,
  extractUserIdFromInput,
  searchPlayerSuggestions,
} from '../../js/warera-api.js?v=1.0.47-dev';

const ITEM_MARKET_CACHE_TTL_MS = 5 * 60_000;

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

async function fetchLiveItemMarketByRarity(cleanKey, itemsCfg = {}) {
  const now = Date.now();
  if (
    sessionCache.caseItemMarket &&
    now - (Number(sessionCache.caseItemMarketFetchedAt) || 0) < ITEM_MARKET_CACHE_TTL_MS
  ) {
    return sessionCache.caseItemMarket;
  }
  if (!cleanKey) {
    return { byRarity: {}, isLive: false, sampleCount: 0 };
  }

  const byRarVals = {};
  let cursor = undefined;
  let sampleCount = 0;

  for (let page = 0; page < 3; page++) {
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
      if (money <= 0 || state < 90) continue; // Fresh case-like drops only
      const rar = String(itemsCfg?.[code]?.rarity || '').toLowerCase();
      if (!rar) continue;
      if (!byRarVals[rar]) byRarVals[rar] = [];
      byRarVals[rar].push(money);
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

  const payload = { byRarity, isLive: sampleCount >= 10, sampleCount };
  if (payload.isLive) {
    sessionCache.caseItemMarket = payload;
    sessionCache.caseItemMarketFetchedAt = now;
  }
  return payload;
}

export async function loadCaseMarketOnly(apiKey = '') {
  const clean = (apiKey || '').trim();
  const cfgPromise = sessionCache.gameConfig
    ? Promise.resolve(sessionCache.gameConfig)
    : trpcGet('gameConfig.getGameConfig', undefined, clean)
        .then((cfg) => {
          if (cfg) sessionCache.gameConfig = cfg;
          return cfg;
        })
        .catch(() => null);

  const [gameConfig, pricesRes, ob1, ob2, obScraps] = await Promise.all([
    cfgPromise,
    trpcGet('itemTrading.getPrices', undefined, clean).catch(() => ({})),
    trpcGet('tradingOrder.getTopOrders', { itemCode: 'case1', limit: 10 }, clean).catch(() => null),
    trpcGet('tradingOrder.getTopOrders', { itemCode: 'case2', limit: 10 }, clean).catch(() => null),
    trpcGet('tradingOrder.getTopOrders', { itemCode: 'scraps', limit: 10 }, clean).catch(() => null),
  ]);

  const itemMarket = await fetchLiveItemMarketByRarity(clean, gameConfig?.items || {});

  return {
    officialPrices: pricesRes || {},
    orderbooks: {
      case1: summarizeOrderbook(ob1),
      case2: summarizeOrderbook(ob2),
      scraps: summarizeOrderbook(obScraps),
    },
    itemMarketByRarity: itemMarket.byRarity,
    isLiveItemMarket: itemMarket.isLive,
    itemMarketSampleCount: itemMarket.sampleCount,
    fetchedAt: Date.now(),
  };
}

export async function loadCaseLuckData(
  apiKey = '',
  { playerIdentifier = '', fallbackUserId = '', maxPages = 10, onProgress = null } = {}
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
      openings: [],
      reachedHistoryEnd: true,
      ...market,
    };
  }

  const rawUser = await trpcGet('user.getUserById', { userId }, clean).catch(() => null);
  const normalizedPlayer = rawUser ? normalizePlayer(rawUser) : null;

  const openings = [];
  let cursor = undefined;
  let reachedHistoryEnd = false;

  for (let page = 1; page <= maxPages; page++) {
    if (onProgress) {
      onProgress(`Loading case openings (${openings.length} found, page ${page}/${maxPages})…`);
    }
    const inp = { userId, transactionType: 'openCase', limit: 100 };
    if (cursor) inp.cursor = cursor;
    const res = await trpcGet('transaction.getPaginatedTransactions', inp, clean).catch(() => null);
    const pageItems = Array.isArray(res?.items) ? res.items : [];
    if (pageItems.length === 0) {
      reachedHistoryEnd = true;
      break;
    }
    for (const t of pageItems) {
      const caseCode = String(t?.itemCode || '');
      const dropItem = t?.item || {};
      const dropCode = String(dropItem.code || '');
      const cfg = itemsCfg[dropCode] || {};
      const dropRarity = String(cfg.rarity || 'common').toLowerCase();
      openings.push({
        id: String(t._id || `${caseCode}_${t.createdAt || openings.length}`),
        caseCode,
        dropCode,
        dropRarity,
        dropType: String(cfg.type || 'equipment'),
        skills: dropItem.skills || {},
        createdAtMs: t.createdAt ? Date.parse(t.createdAt) || 0 : 0,
      });
    }
    cursor = res?.nextCursor || undefined;
    if (!cursor) {
      reachedHistoryEnd = true;
      break;
    }
  }

  return {
    user: rawUser
      ? { id: String(rawUser._id || userId), username: String(rawUser.username || 'Player') }
      : { id: userId, username: playerIdentifier || 'Player' },
    normalizedPlayer,
    openings,
    reachedHistoryEnd,
    ...market,
  };
}
