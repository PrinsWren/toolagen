/**
 * Toolagen — Case Luck API Loader
 *
 * Fetches live market orderbooks & prices for Case 1, Case 2, and Scraps,
 * plus up to 1,000 of a player's historical `openCase` transactions.
 */
import {
  trpcGet,
  sessionCache,
  normalizePlayer,
  extractUserIdFromInput,
  searchPlayerSuggestions,
} from '../../js/warera-api.js?v=1.0.45-dev';

function summarizeOrderbook(raw) {
  const buyLevels = Array.isArray(raw?.buyOrders) ? raw.buyOrders : [];
  const sellLevels = Array.isArray(raw?.sellOrders) ? raw.sellOrders : [];
  const bestBid = buyLevels.length > 0 ? Math.max(...buyLevels.map((l) => Number(l.price) || 0)) : null;
  const bestAsk = sellLevels.length > 0 ? Math.min(...sellLevels.map((l) => Number(l.price) || 0).filter((p) => p > 0)) : null;
  return {
    bestBid: Number.isFinite(bestBid) && bestBid > 0 ? bestBid : null,
    bestAsk: Number.isFinite(bestAsk) && bestAsk > 0 ? bestAsk : null,
  };
}

export async function loadCaseMarketOnly(apiKey = '') {
  const clean = (apiKey || '').trim();
  const [pricesRes, ob1, ob2, obScraps] = await Promise.all([
    trpcGet('itemTrading.getPrices', undefined, clean).catch(() => ({})),
    trpcGet('tradingOrder.getTopOrders', { itemCode: 'case1', limit: 10 }, clean).catch(() => null),
    trpcGet('tradingOrder.getTopOrders', { itemCode: 'case2', limit: 10 }, clean).catch(() => null),
    trpcGet('tradingOrder.getTopOrders', { itemCode: 'scraps', limit: 10 }, clean).catch(() => null),
  ]);

  return {
    officialPrices: pricesRes || {},
    orderbooks: {
      case1: summarizeOrderbook(ob1),
      case2: summarizeOrderbook(ob2),
      scraps: summarizeOrderbook(obScraps),
    },
    fetchedAt: Date.now(),
  };
}

export async function loadCaseLuckData(
  apiKey = '',
  { playerIdentifier = '', fallbackUserId = '', maxPages = 10, onProgress = null } = {}
) {
  const clean = (apiKey || '').trim();
  if (onProgress) onProgress('Fetching live case & scrap market orderbooks…');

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
