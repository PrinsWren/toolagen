/**
 * Toolagen — Market View API Loader
 *
 * Fetches live WarEra publicized averages (`itemTrading.getPrices`), game item
 * recipes (`gameConfig.getGameConfig`), and live orderbooks (`tradingOrder.getTopOrders`)
 * for every tradeable item — all via read-only public GET endpoints.
 * Optionally loads executed trade history (`transaction.getPaginatedTransactions`)
 * when a Private API key is configured.
 */

import { trpcGet, trpcBatchGet, fetchGameConfig } from '../../js/warera-api.js?v=1.0.87-dev';

const SHARED_HISTORY_URL =
  'https://raw.githubusercontent.com/PrinsWren/toolagen/market-data/market-history.json';

/**
 * Fetches the shared 14-day market price history collected on the `market-data` branch.
 * Gracefully returns an empty map if offline or unavailable.
 */
export async function fetchSharedMarketHistory() {
  try {
    const bucket = Math.floor(Date.now() / 300_000); // 5-min cache bust
    const res = await fetch(`${SHARED_HISTORY_URL}?t=${bucket}`, {
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
    });
    if (!res.ok) return { items: {}, updatedAt: 0 };
    const json = await res.json();
    return {
      items: json && typeof json.items === 'object' ? json.items : {},
      updatedAt: Number(json?.updatedAt) || 0,
    };
  } catch (_) {
    return { items: {}, updatedAt: 0 };
  }
}

/**
 * Aggregates raw order rows at identical price levels into clean depth levels.
 */
function aggregateOrderLevels(rawOrders, side) {
  if (!Array.isArray(rawOrders) || rawOrders.length === 0) return [];
  const byPrice = new Map();
  for (const o of rawOrders) {
    const price = Number(o?.price);
    const qty = Number(o?.quantity);
    if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(qty) || qty <= 0) continue;
    const key = price.toFixed(6);
    const cur = byPrice.get(key) || { price, quantity: 0, orderCount: 0, latestAtMs: 0 };
    cur.quantity += qty;
    cur.orderCount += 1;
    const ts = o?.offerAt ? Date.parse(o.offerAt) : 0;
    if (Number.isFinite(ts) && ts > cur.latestAtMs) cur.latestAtMs = ts;
    byPrice.set(key, cur);
  }
  const levels = Array.from(byPrice.values());
  levels.sort((a, b) => (side === 'buy' ? b.price - a.price : a.price - b.price));
  return levels;
}

/**
 * Loads official averages, game item recipes, and live buy/sell orderbooks
 * for all tradeable items in polite batches of 6.
 */
export async function loadMarketData(apiKey = '', { orderLimit = 12, onProgress = null } = {}) {
  const clean = (apiKey || '').trim();
  const [gameConfig, pricesRes] = await Promise.all([
    fetchGameConfig(clean).catch(() => null),
    trpcGet('itemTrading.getPrices', {}, clean),
  ]);

  const gameItems = gameConfig?.items || {};
  const officialPrices = pricesRes && typeof pricesRes === 'object' ? pricesRes : {};
  const itemCodes = Object.keys(officialPrices).sort();

  const orderbooksByCode = {};
  const batchSize = 10;
  let completed = 0;

  for (let i = 0; i < itemCodes.length; i += batchSize) {
    const batch = itemCodes.slice(i, i + batchSize);
    const batchRes = await trpcBatchGet(
      batch.map((itemCode) => ({
        procedure: 'tradingOrder.getTopOrders',
        input: { itemCode, limit: orderLimit },
      })),
      clean
    ).catch(() => []);

    for (let k = 0; k < batch.length; k++) {
      const itemCode = batch[k];
      const raw = batchRes[k] || null;
      const buyLevels = aggregateOrderLevels(raw?.buyOrders, 'buy');
      const sellLevels = aggregateOrderLevels(raw?.sellOrders, 'sell');
      orderbooksByCode[itemCode] = {
        itemCode,
        ok: Boolean(raw),
        buyLevels,
        sellLevels,
        rawBuyCount: Array.isArray(raw?.buyOrders) ? raw.buyOrders.length : 0,
        rawSellCount: Array.isArray(raw?.sellOrders) ? raw.sellOrders.length : 0,
      };
      completed += 1;
    }
    if (typeof onProgress === 'function') {
      onProgress(completed, itemCodes.length);
    }
  }

  return {
    itemCodes,
    gameItems,
    officialPrices,
    orderbooksByCode,
    fetchedAt: Date.now(),
  };
}

/**
 * Fetches recent executed market trades for a single item (requires Private API key).
 */
export async function fetchItemRecentTrades(itemCode, apiKey = '', limit = 30) {
  const clean = (apiKey || '').trim();
  if (!clean) {
    const err = new Error('Private API key required to load executed trade history.');
    err.code = 'AUTH_ERROR';
    throw err;
  }
  const raw = await trpcGet(
    'transaction.getPaginatedTransactions',
    { itemCode, transactionType: 'trading', limit },
    clean
  );
  const list = Array.isArray(raw?.items)
    ? raw.items
    : Array.isArray(raw?.transactions)
      ? raw.transactions
      : Array.isArray(raw)
        ? raw
        : [];

  const trades = [];
  for (const tx of list) {
    const qty = Number(tx?.quantity ?? tx?.amount ?? tx?.itemQuantity ?? 0);
    const totalMoney = Number(tx?.money ?? tx?.totalPrice ?? tx?.value ?? 0);
    let unitPrice = Number(tx?.price ?? tx?.unitPrice ?? 0);
    if ((!Number.isFinite(unitPrice) || unitPrice <= 0) && qty > 0 && totalMoney > 0) {
      unitPrice = totalMoney / qty;
    }
    const ts = Date.parse(tx?.createdAt || tx?.timestamp || tx?.date || '') || 0;
    if (Number.isFinite(unitPrice) && unitPrice > 0) {
      trades.push({
        id: String(tx?._id || tx?.id || `${ts}_${unitPrice}`),
        price: unitPrice,
        quantity: Number.isFinite(qty) && qty > 0 ? qty : 1,
        timestampMs: ts,
      });
    }
  }

  // Sort oldest -> newest for trend sparkline
  trades.sort((a, b) => a.timestampMs - b.timestampMs);
  return trades;
}

/**
 * Fetches recent executed trades across multiple items in polite batches of 5
 * (requires Private API key).
 */
export async function loadAllItemsTradeHistory(
  itemCodes = [],
  apiKey = '',
  { limit = 50, onProgress = null } = {}
) {
  const clean = (apiKey || '').trim();
  if (!clean) {
    const err = new Error('Add your Private API key in the top-right API menu to scan executed trade history.');
    err.code = 'AUTH_ERROR';
    throw err;
  }

  const tradesByCode = {};
  const batchSize = 5;
  let done = 0;

  for (let i = 0; i < itemCodes.length; i += batchSize) {
    const batch = itemCodes.slice(i, i + batchSize);
    const results = await Promise.all(
      batch.map(async (code) => {
        try {
          const trades = await fetchItemRecentTrades(code, clean, limit);
          return { code, trades, error: null };
        } catch (err) {
          if (err?.code === 'AUTH_ERROR') return { code, trades: null, error: err.message, authError: true };
          return { code, trades: null, error: err?.message || 'Failed', authError: false };
        }
      })
    );
    let sawAuthError = false;
    for (const r of results) {
      tradesByCode[r.code] = { loading: false, error: r.error, trades: r.trades };
      done += 1;
      if (r.authError) sawAuthError = true;
    }
    if (typeof onProgress === 'function') {
      onProgress(done, itemCodes.length);
    }
    if (sawAuthError) break;
  }

  return tradesByCode;
}
