/**
 * Toolagen — Market View Orderbook & Company Profitability Engine
 *
 * Computes real orderbook prices (best buy/bid, best sell/ask, spread, depth,
 * divergence from WarEra's publicized average), local price-history trends,
 * and true net cc/PP company profitability across 4 pricing modes:
 *   - instant: sell output at Best Bid, buy raw inputs at Best Ask (no wait)
 *   - limit:   sell output at Best Ask, buy raw inputs at Best Bid (patient orders)
 *   - mid:     live orderbook midpoint ((Best Bid + Best Ask) / 2)
 *   - official: WarEra's publicized trailing average (for comparison)
 */

export const ITEM_LABELS = {
  limestone: 'Limestone',
  grain: 'Grain',
  livestock: 'Livestock',
  fish: 'Fish',
  iron: 'Iron',
  coca: 'Coca',
  lead: 'Lead',
  petroleum: 'Petroleum',
  wood: 'Wood',
  concrete: 'Concrete',
  steel: 'Steel',
  bread: 'Bread',
  steak: 'Steak',
  cookedFish: 'Cooked Fish',
  lightAmmo: 'Light Ammo',
  ammo: 'Ammo',
  heavyAmmo: 'Heavy Ammo',
  cocain: 'Cocain',
  oil: 'Oil',
  paper: 'Paper',
  scraps: 'Scraps',
  case1: 'Case 1',
  case2: 'Case 2',
  woodenCase: 'Wooden Case',
};

export const PRICING_MODES = [
  { id: 'instant', label: 'Instant (Bid / Ask)', shortLabel: 'Instant' },
  { id: 'limit', label: 'Limit (Ask / Bid)', shortLabel: 'Limit' },
  { id: 'mid', label: 'Orderbook Mid', shortLabel: 'Mid' },
  { id: 'official', label: 'Official Avg', shortLabel: 'Avg' },
];

export function formatItemLabel(code) {
  if (ITEM_LABELS[code]) return ITEM_LABELS[code];
  return String(code || '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([a-zA-Z])(\d)/g, '$1 $2')
    .replace(/^./, (c) => c.toUpperCase());
}

/**
 * Computes company profitability metrics for an item under a specific pricing mode.
 */
export function computeItemProfitability(itemCode, gameItems, marketSnapByCode, mode = 'instant', taxPct = 0) {
  const cfg = gameItems?.[itemCode];
  const rawPP = Number(cfg?.productionPoints);
  if (!cfg || (cfg.type !== 'raw' && cfg.type !== 'product') || !Number.isFinite(rawPP) || rawPP <= 0) {
    return null;
  }

  const ppPerUnit = rawPP;
  const snap = marketSnapByCode[itemCode] || {};

  const pickOutputPrice = (s) => {
    if (mode === 'instant') return s.bestBid ?? s.midPrice ?? s.officialAvg ?? 0;
    if (mode === 'limit') return s.bestAsk ?? s.midPrice ?? s.officialAvg ?? 0;
    if (mode === 'mid') return s.midPrice ?? s.officialAvg ?? 0;
    return s.officialAvg ?? 0;
  };

  const pickInputPrice = (s) => {
    if (mode === 'instant') return s.bestAsk ?? s.midPrice ?? s.officialAvg ?? 0;
    if (mode === 'limit') return s.bestBid ?? s.midPrice ?? s.officialAvg ?? 0;
    if (mode === 'mid') return s.midPrice ?? s.officialAvg ?? 0;
    return s.officialAvg ?? 0;
  };

  const grossUnitPrice = pickOutputPrice(snap);
  const taxMult = Math.max(0, 1 - (Number(taxPct) || 0) / 100);
  const afterTaxSale = grossUnitPrice * taxMult;

  let inputCostPerUnit = 0;
  const inputsBreakdown = [];
  const needs = cfg.productionNeeds;
  if (needs && typeof needs === 'object') {
    for (const [matCode, rawQty] of Object.entries(needs)) {
      const qty = Number(rawQty) || 0;
      if (qty <= 0) continue;
      const matSnap = marketSnapByCode[matCode] || {};
      const matUnitPrice = pickInputPrice(matSnap);
      const cost = qty * matUnitPrice;
      inputCostPerUnit += cost;
      inputsBreakdown.push({
        itemCode: matCode,
        label: formatItemLabel(matCode),
        quantity: qty,
        unitPrice: matUnitPrice,
        totalCost: cost,
      });
    }
  }

  const netPerUnit = afterTaxSale - inputCostPerUnit;
  const netCcPerPP = netPerUnit / ppPerUnit;

  return {
    mode,
    ppPerUnit,
    grossUnitPrice,
    afterTaxSale,
    inputCostPerUnit,
    inputsBreakdown,
    netPerUnit,
    netCcPerPP,
  };
}

function formatSpanLabel(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const mins = Math.round(ms / 60_000);
  if (mins < 60) return `${Math.max(1, mins)}m`;
  const hrs = Math.round(mins / 60);
  if (hrs < 48) return `${hrs}h`;
  return `${Math.round(hrs / 24)}d`;
}

/**
 * Evaluates whether an item's live price is stable enough to switch a company to,
 * or if it's spiking / thin / likely to drop back down.
 *
 * Uses structural market signals available immediately on load:
 *  - Live Mid / Bid / Ask deviation vs WarEra's longer-term official average
 *  - Bid-Ask spread %
 *  - Top-of-book & total bid-wall liquidity in cc + bid cliff %
 *  - Multi-hour (>= 6h) local snapshot volatility when available (ignores short noise)
 */
export function evaluatePriceStability(snap, trendPoints = []) {
  const midVsAvg = Number.isFinite(snap.midVsAvgPct) ? snap.midVsAvgPct : 0;
  const bidVsAvg = Number.isFinite(snap.bidVsAvgPct) ? snap.bidVsAvgPct : midVsAvg;
  const askVsAvg = Number.isFinite(snap.askVsAvgPct) ? snap.askVsAvgPct : midVsAvg;
  const spreadPct = Number.isFinite(snap.spreadPct) ? snap.spreadPct : null;

  const buyLevels = Array.isArray(snap.buyLevels) ? snap.buyLevels : [];
  const sellLevels = Array.isArray(snap.sellLevels) ? snap.sellLevels : [];

  const bidAtBestCC =
    snap.bestBid !== null && snap.bidAtBestQty > 0 ? snap.bestBid * snap.bidAtBestQty : 0;
  const bidDepthCC = buyLevels.reduce((s, l) => s + l.price * l.quantity, 0);
  const askDepthCC = sellLevels.reduce((s, l) => s + l.price * l.quantity, 0);

  // Bid cliff: how far the price drops from Best Bid to the deepest visible bid level
  const lowestVisibleBid = buyLevels.length > 0 ? buyLevels[buyLevels.length - 1].price : null;
  const bidCliffPct =
    snap.bestBid > 0 && lowestVisibleBid !== null
      ? ((snap.bestBid - lowestVisibleBid) / snap.bestBid) * 100
      : null;

  // Only consider local history volatility if snapshots span at least 6 hours (ignore 5-30m noise)
  let longTermRangePct = null;
  let longTermSpanMs = 0;
  if (Array.isArray(trendPoints) && trendPoints.length >= 3) {
    const spanMs = trendPoints[trendPoints.length - 1].ts - trendPoints[0].ts;
    if (spanMs >= 6 * 3600_000) {
      longTermSpanMs = spanMs;
      const vals = trendPoints.map((p) => p.price);
      const minV = Math.min(...vals);
      const maxV = Math.max(...vals);
      const meanV = vals.reduce((a, b) => a + b, 0) / vals.length;
      if (meanV > 0) {
        longTermRangePct = ((maxV - minV) / meanV) * 100;
      }
    }
  }

  // Compute stability score (0..100, higher = safer/more stable to switch a company to)
  let score = 100;
  score -= Math.min(45, Math.abs(midVsAvg) * 3.2);
  if (midVsAvg > 3) {
    // Extra penalty for upward spikes (likely to revert downward after you switch)
    score -= Math.min(20, (midVsAvg - 3) * 2.0);
  }
  if (spreadPct !== null) {
    score -= Math.min(28, Math.max(0, spreadPct - 1.5) * 2.4);
  } else {
    score -= 25;
  }
  if (bidAtBestCC < 100) score -= 12;
  else if (bidAtBestCC < 500) score -= 5;
  if (bidDepthCC < 250) score -= 15;
  if (bidCliffPct !== null && bidCliffPct > 3) {
    score -= Math.min(15, (bidCliffPct - 3) * 1.5);
  }
  if (longTermRangePct !== null && longTermRangePct > 6) {
    score -= Math.min(15, (longTermRangePct - 6) * 1.0);
  }
  score = Math.max(0, Math.min(100, Math.round(score)));

  // Classify actionable verdict
  const isThinBook =
    (spreadPct !== null && spreadPct >= 10) ||
    bidDepthCC < 150 ||
    snap.bestBid === null ||
    snap.bestAsk === null;

  const isSpike =
    midVsAvg >= 7 ||
    bidVsAvg >= 7 ||
    askVsAvg >= 12 ||
    (midVsAvg >= 4 && (bidAtBestCC < 150 || (bidCliffPct !== null && bidCliffPct >= 5)));

  const isDip = midVsAvg <= -5 || bidVsAvg <= -6;

  let status = 'stable'; // 'stable' | 'steady' | 'rising' | 'spike' | 'volatile' | 'dip'
  let label = 'Stable';
  let subLabel = 'Safe to switch';
  let advice =
    'Live orderbook closely tracks WarEra’s baseline with tight spread and solid buy-wall support — safe to switch a company to.';

  if (isSpike) {
    status = 'spike';
    label = 'Spike Risk';
    subLabel =
      midVsAvg >= 4
        ? `+${midVsAvg.toFixed(1)}% vs avg · May drop`
        : 'Thin bids · May drop';
    advice = `Price is trading noticeably above WarEra’s baseline (${midVsAvg >= 0 ? '+' : ''}${midVsAvg.toFixed(1)}% mid vs avg${bidAtBestCC < 250 ? ' with a thin top buy wall' : ''}). High chance of dropping back down — wait before switching a company to this.`;
  } else if (isThinBook || (longTermRangePct !== null && longTermRangePct >= 15)) {
    status = 'volatile';
    label = 'Thin / Volatile';
    subLabel =
      spreadPct !== null && spreadPct >= 10
        ? `${spreadPct.toFixed(1)}% spread · Thin`
        : 'Shallow buy wall';
    advice = `Orderbook is thin or has a wide spread (${spreadPct !== null ? `${spreadPct.toFixed(1)}%` : 'one-sided'}). A few trades can swing the price sharply — risky to rely on for company output.`;
  } else if (isDip) {
    status = 'dip';
    label = 'Dipping';
    subLabel = `${midVsAvg.toFixed(1)}% vs avg`;
    advice = `Trading ${Math.abs(midVsAvg).toFixed(1)}% below WarEra’s baseline. Weak for selling output right now, though cheap if you need to buy this as an input.`;
  } else if (midVsAvg >= 3) {
    status = 'rising';
    label = 'Elevated';
    subLabel = `+${midVsAvg.toFixed(1)}% vs avg · Watch`;
    advice = `Trading +${midVsAvg.toFixed(1)}% above baseline with decent liquidity. Watch whether buy orders hold before committing a company long-term.`;
  } else if (score >= 78 && (spreadPct === null || spreadPct <= 4)) {
    status = 'stable';
    label = 'Stable';
    subLabel = `${bidDepthCC >= 2000 ? 'Deep · ' : ''}Safe to switch`;
    advice =
      'Live orderbook closely tracks WarEra’s baseline with a tight spread and healthy buy-wall depth — reliable choice to switch a company to.';
  } else {
    status = 'steady';
    label = 'Steady';
    subLabel = `${spreadPct !== null ? `${spreadPct.toFixed(1)}% spread` : 'Moderate'}`;
    advice =
      'Reasonably close to WarEra’s baseline with moderate spread and liquidity — generally fine to switch a company to.';
  }

  return {
    status,
    label,
    subLabel,
    advice,
    score,
    bidAtBestCC,
    bidDepthCC,
    askDepthCC,
    bidCliffPct,
    longTermRangePct,
    longTermSpanLabel: longTermSpanMs > 0 ? formatSpanLabel(longTermSpanMs) : '',
  };
}

/**
 * Builds complete normalized Market View rows for all items, including live orderbook
 * stats, official-average divergence, local history trend, and profitability in all 4 modes.
 */
export function buildMarketRows({
  itemCodes = [],
  officialPrices = {},
  orderbooksByCode = {},
  gameItems = {},
  historyByCode = {},
  pricingMode = 'instant',
  taxPct = 0,
}) {
  // Pass 1: Build raw orderbook snapshot per itemCode
  const marketSnapByCode = {};
  for (const code of itemCodes) {
    const ob = orderbooksByCode[code] || { buyLevels: [], sellLevels: [] };
    const buyLevels = Array.isArray(ob.buyLevels) ? ob.buyLevels : [];
    const sellLevels = Array.isArray(ob.sellLevels) ? ob.sellLevels : [];

    const bestBid = buyLevels.length > 0 ? buyLevels[0].price : null;
    const bestAsk = sellLevels.length > 0 ? sellLevels[0].price : null;
    const bidAtBestQty = buyLevels.length > 0 ? buyLevels[0].quantity : 0;
    const askAtBestQty = sellLevels.length > 0 ? sellLevels[0].quantity : 0;
    const bidDepthQty = buyLevels.reduce((s, l) => s + l.quantity, 0);
    const askDepthQty = sellLevels.reduce((s, l) => s + l.quantity, 0);

    const officialAvg = Number(officialPrices[code]) || 0;
    const midPrice =
      bestBid !== null && bestAsk !== null
        ? (bestBid + bestAsk) / 2
        : bestBid !== null
          ? bestBid
          : bestAsk !== null
            ? bestAsk
            : officialAvg;

    const spreadAbs = bestBid !== null && bestAsk !== null ? bestAsk - bestBid : null;
    const spreadPct =
      bestBid !== null && bestAsk !== null && bestAsk > 0 ? ((bestAsk - bestBid) / bestAsk) * 100 : null;

    const midVsAvgPct = officialAvg > 0 && midPrice > 0 ? ((midPrice - officialAvg) / officialAvg) * 100 : null;
    const bidVsAvgPct = officialAvg > 0 && bestBid !== null ? ((bestBid - officialAvg) / officialAvg) * 100 : null;
    const askVsAvgPct = officialAvg > 0 && bestAsk !== null ? ((bestAsk - officialAvg) / officialAvg) * 100 : null;

    marketSnapByCode[code] = {
      code,
      officialAvg,
      bestBid,
      bestAsk,
      midPrice,
      bidAtBestQty,
      askAtBestQty,
      bidDepthQty,
      askDepthQty,
      spreadAbs,
      spreadPct,
      midVsAvgPct,
      bidVsAvgPct,
      askVsAvgPct,
      buyLevels,
      sellLevels,
    };
  }

  // Pass 2: Compute profitability across all 4 modes & trend series
  const rows = itemCodes.map((code) => {
    const snap = marketSnapByCode[code];
    const cfg = gameItems?.[code] || {};
    const hasProdPoints = Number.isFinite(Number(cfg.productionPoints)) && Number(cfg.productionPoints) > 0;
    const type =
      hasProdPoints && cfg.type === 'raw'
        ? 'raw'
        : hasProdPoints && cfg.type === 'product'
          ? 'product'
          : 'other';
    const isProducible = type === 'raw' || type === 'product';

    const profitByMode = isProducible
      ? {
          instant: computeItemProfitability(code, gameItems, marketSnapByCode, 'instant', taxPct),
          limit: computeItemProfitability(code, gameItems, marketSnapByCode, 'limit', taxPct),
          mid: computeItemProfitability(code, gameItems, marketSnapByCode, 'mid', taxPct),
          official: computeItemProfitability(code, gameItems, marketSnapByCode, 'official', taxPct),
        }
      : null;

    const activeProfit = profitByMode ? profitByMode[pricingMode] || profitByMode.instant : null;
    const officialProfit = profitByMode ? profitByMode.official : null;

    const rawHist = Array.isArray(historyByCode[code]) ? historyByCode[code] : [];
    const trendPoints = rawHist
      .filter((pt) => pt && Number.isFinite(pt.mid) && pt.mid > 0)
      .map((pt) => ({ ts: pt.ts, price: pt.mid }));

    let trendPct = null;
    let trendSpanLabel = '';
    let trendSource = 'vs_avg';
    if (trendPoints.length >= 2) {
      const first = trendPoints[0];
      const last = trendPoints[trendPoints.length - 1];
      if (first.price > 0) {
        trendPct = ((last.price - first.price) / first.price) * 100;
        trendSpanLabel = formatSpanLabel(last.ts - first.ts);
        trendSource = 'history';
      }
    }

    const stability = evaluatePriceStability(snap, trendPoints);

    const recipeSummary =
      isProducible && activeProfit
        ? type === 'raw'
          ? `${activeProfit.ppPerUnit} PP · Raw`
          : `${activeProfit.ppPerUnit} PP · ${activeProfit.inputsBreakdown.map((i) => `${i.quantity}× ${i.label}`).join(' + ')}`
        : 'Market item';

    return {
      ...snap,
      label: formatItemLabel(code),
      type,
      isProducible,
      recipeSummary,
      profitByMode,
      activeProfit,
      officialProfit,
      netCcPerPP: activeProfit ? activeProfit.netCcPerPP : null,
      officialCcPerPP: officialProfit ? officialProfit.netCcPerPP : null,
      ppPerUnit: activeProfit ? activeProfit.ppPerUnit : null,
      trendPoints,
      trendPct,
      trendSpanLabel,
      trendSource,
      stability,
    };
  });

  // Compute summary KPIs
  const rawRows = rows.filter((r) => r.type === 'raw' && Number.isFinite(r.netCcPerPP));
  const prodRows = rows.filter((r) => r.type === 'product' && Number.isFinite(r.netCcPerPP));
  rawRows.sort((a, b) => b.netCcPerPP - a.netCcPerPP);
  prodRows.sort((a, b) => b.netCcPerPP - a.netCcPerPP);

  const bestRaw = rawRows[0] || null;
  const bestRawCcPerPP = bestRaw ? bestRaw.netCcPerPP : 0;

  // Pass 3: Compute Make vs Buy analysis for manufactured products
  for (const r of rows) {
    if (r.type !== 'product' || !r.activeProfit || r.activeProfit.inputsBreakdown.length === 0) {
      r.makeVsBuy = null;
      continue;
    }
    const ap = r.activeProfit;
    let inputRawPP = 0;
    for (const inp of ap.inputsBreakdown) {
      const matPP = Number(gameItems?.[inp.itemCode]?.productionPoints) || 1;
      inputRawPP += inp.quantity * matPP;
    }

    const inputBuyCost = ap.inputCostPerUnit;
    const inputBuyCostPerRawPP = inputRawPP > 0 ? inputBuyCost / inputRawPP : 0;
    const selfSupplyTotalPP = ap.ppPerUnit + inputRawPP;
    const selfSupplyCcPerPP = selfSupplyTotalPP > 0 ? ap.afterTaxSale / selfSupplyTotalPP : 0;
    const buyInputCcPerPP = ap.netCcPerPP;

    // 1. Factory input sourcing: Produce raw input yourself vs Buy raw input on market
    const inputBenchmarkPP = Math.max(bestRawCcPerPP, buyInputCcPerPP);
    const inputVerdict = inputBuyCostPerRawPP > inputBenchmarkPP + 1e-6 ? 'produce_input' : 'buy_input';

    // 2. End-use finished good: Craft yourself (buy raw + craft) vs Buy finished on market
    const buyFinishedPrice =
      pricingMode === 'official'
        ? r.officialAvg
        : pricingMode === 'limit'
          ? r.bestBid ?? r.midPrice ?? r.officialAvg
          : pricingMode === 'mid'
            ? r.midPrice ?? r.officialAvg
            : r.bestAsk ?? r.midPrice ?? r.officialAvg;
    const craftSavingsPerUnit = buyFinishedPrice - inputBuyCost;
    const craftSavingsPerPP = ap.ppPerUnit > 0 ? craftSavingsPerUnit / ap.ppPerUnit : 0;
    const finishedVerdict = craftSavingsPerPP > bestRawCcPerPP + 1e-6 ? 'craft' : 'buy_finished';

    r.makeVsBuy = {
      inputLabels: ap.inputsBreakdown.map((i) => i.label).join(' + '),
      inputBuyCost,
      inputRawPP,
      inputBuyCostPerRawPP,
      bestRawLabel: bestRaw ? bestRaw.label : 'best raw',
      bestRawCcPerPP,
      selfSupplyTotalPP,
      selfSupplyCcPerPP,
      buyInputCcPerPP,
      inputVerdict,
      buyFinishedPrice,
      craftSavingsPerUnit,
      craftSavingsPerPP,
      finishedVerdict,
    };
  }

  const divergentRows = rows
    .filter((r) => Number.isFinite(r.midVsAvgPct))
    .sort((a, b) => Math.abs(b.midVsAvgPct) - Math.abs(a.midVsAvgPct));

  return {
    rows,
    bestRaw,
    bestProduct: prodRows[0] || null,
    biggestDivergence: divergentRows[0] || null,
  };
}
