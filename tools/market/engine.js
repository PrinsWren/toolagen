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
  coca: 'Plant',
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
  cocain: 'Pill',
  oil: 'Oil',
  paper: 'Paper',
  scraps: 'Scraps',
  case1: 'Case',
  case2: 'Elite Case',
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

function fmtCompactCC(v) {
  if (!Number.isFinite(v) || v <= 0) return '0';
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (v >= 10_000) return `${Math.round(v / 1_000)}k`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(1)}k`;
  return String(Math.round(v));
}

/**
 * Merges shared 14-day history snapshots, local snapshots, and executed trade history
 * into a unified historical price summary (`min`, `max`, `mean`, `rangePct`,
 * `vsHistMeanPct`, `percentileInRange`, `points`).
 */
function buildPriceHistoryStats(liveMid, sharedSeries = [], localSeries = [], executedTrades = null) {
  // Prefer executed trades if they have >= 5 points and span longer than snapshots,
  // otherwise merge shared 14d snapshots + local snapshots (deduped within 15 min)
  const snapPoints = [];
  for (const pt of [...(Array.isArray(sharedSeries) ? sharedSeries : []), ...(Array.isArray(localSeries) ? localSeries : [])]) {
    const ts = Number(pt?.ts) || 0;
    const price = Number(pt?.mid ?? pt?.avg ?? pt?.price) || 0;
    if (ts > 0 && price > 0) {
      snapPoints.push({ ts, price });
    }
  }
  snapPoints.sort((a, b) => a.ts - b.ts);
  const mergedSnaps = [];
  for (const pt of snapPoints) {
    const prev = mergedSnaps[mergedSnaps.length - 1];
    if (!prev || pt.ts - prev.ts >= 15 * 60_000) {
      mergedSnaps.push(pt);
    } else {
      mergedSnaps[mergedSnaps.length - 1] = pt;
    }
  }

  const tradePoints = Array.isArray(executedTrades)
    ? executedTrades
        .filter((t) => t && Number.isFinite(t.price) && t.price > 0)
        .map((t) => ({ ts: Number(t.timestampMs) || 0, price: Number(t.price) }))
        .sort((a, b) => a.ts - b.ts)
    : [];

  const snapSpanMs =
    mergedSnaps.length >= 2 ? mergedSnaps[mergedSnaps.length - 1].ts - mergedSnaps[0].ts : 0;
  const tradeSpanMs =
    tradePoints.length >= 2 ? tradePoints[tradePoints.length - 1].ts - tradePoints[0].ts : 0;

  let points = mergedSnaps;
  let source = 'snapshots';
  let spanMs = snapSpanMs;
  if (tradePoints.length >= 4 && (snapSpanMs < 6 * 3600_000 || tradeSpanMs >= snapSpanMs)) {
    points = tradePoints;
    source = 'trades';
    spanMs = tradeSpanMs;
  }

  // Only treat snapshots as meaningful price history if they span >= 2 hours (or >= 4 executed trades)
  const hasMeaningfulHistory =
    (source === 'trades' && points.length >= 4) ||
    (source === 'snapshots' && points.length >= 2 && spanMs >= 2 * 3600_000);

  if (!hasMeaningfulHistory) {
    return {
      hasHistory: false,
      source,
      pointCount: points.length,
      points,
      spanMs,
      spanLabel: spanMs > 0 ? formatSpanLabel(spanMs) : '',
      minPrice: null,
      maxPrice: null,
      meanPrice: null,
      rangePct: null,
      vsHistMeanPct: null,
      percentileInRange: null,
    };
  }

  const vals = points.map((p) => p.price);
  const sortedVals = [...vals].sort((a, b) => a - b);
  const midIdx = Math.floor(sortedVals.length / 2);
  const medianPrice =
    sortedVals.length % 2 === 1
      ? sortedVals[midIdx]
      : (sortedVals[midIdx - 1] + sortedVals[midIdx]) / 2;
  const minPrice = sortedVals[0];
  const maxPrice = sortedVals[sortedVals.length - 1];
  const meanPrice = medianPrice > 0 ? medianPrice : vals.reduce((a, b) => a + b, 0) / vals.length;
  const rangePct = meanPrice > 0 ? ((maxPrice - minPrice) / meanPrice) * 100 : 0;
  const vsHistMeanPct = meanPrice > 0 && liveMid > 0 ? ((liveMid - meanPrice) / meanPrice) * 100 : 0;
  const percentileInRange =
    maxPrice > minPrice ? Math.max(0, Math.min(1, (liveMid - minPrice) / (maxPrice - minPrice))) : 0.5;

  const spanLabel =
    spanMs >= 3600_000
      ? formatSpanLabel(spanMs)
      : source === 'trades'
        ? `${points.length} trades`
        : formatSpanLabel(spanMs);

  return {
    hasHistory: true,
    source,
    pointCount: points.length,
    points,
    spanMs,
    spanLabel,
    minPrice,
    maxPrice,
    meanPrice,
    rangePct,
    vsHistMeanPct,
    percentileInRange,
  };
}

/**
 * Evaluates whether an item's live price is supported by BOTH its price history
 * (not spiking above historical mean / not wildly volatile) AND real buy-side
 * orderbook depth.
 */
export function evaluatePriceStability(snap, historyStats = null) {
  const midVsAvg = Number.isFinite(snap.midVsAvgPct) ? snap.midVsAvgPct : 0;
  const bidVsAvg = Number.isFinite(snap.bidVsAvgPct) ? snap.bidVsAvgPct : midVsAvg;
  const askVsAvg = Number.isFinite(snap.askVsAvgPct) ? snap.askVsAvgPct : midVsAvg;
  const spreadPct = Number.isFinite(snap.spreadPct) ? snap.spreadPct : null;

  const buyLevels = Array.isArray(snap.buyLevels) ? snap.buyLevels : [];
  const sellLevels = Array.isArray(snap.sellLevels) ? snap.sellLevels : [];

  const bidAtBestCC =
    snap.bestBid !== null && snap.bidAtBestQty > 0 ? snap.bestBid * snap.bidAtBestQty : 0;
  const askAtBestCC =
    snap.bestAsk !== null && snap.askAtBestQty > 0 ? snap.bestAsk * snap.askAtBestQty : 0;
  const bidDepthCC = buyLevels.reduce((s, l) => s + l.price * l.quantity, 0);
  const askDepthCC = sellLevels.reduce((s, l) => s + l.price * l.quantity, 0);
  const bidToAskRatio =
    askDepthCC > 0 ? bidDepthCC / askDepthCC : bidDepthCC > 0 ? 10 : 0;

  const lowestVisibleBid = buyLevels.length > 0 ? buyLevels[buyLevels.length - 1].price : null;
  const bidCliffPct =
    snap.bestBid > 0 && lowestVisibleBid !== null
      ? ((snap.bestBid - lowestVisibleBid) / snap.bestBid) * 100
      : null;

  const hasHist = Boolean(historyStats && historyStats.hasHistory);
  const histRangePct = hasHist ? historyStats.rangePct : null;
  const vsHistMeanPct = hasHist ? historyStats.vsHistMeanPct : null;
  const histPctile = hasHist ? historyStats.percentileInRange : null;
  const histSpan = hasHist ? historyStats.spanLabel : '';

  // Calibrated score (0..100): combines price history stability + orderbook support
  let score = 68;

  // 1. Orderbook buy/sell depth balance
  if (bidToAskRatio >= 3.0) score += 22;
  else if (bidToAskRatio >= 2.0) score += 16;
  else if (bidToAskRatio >= 1.5) score += 10;
  else if (bidToAskRatio >= 1.1) score += 4;
  else if (bidToAskRatio <= 0.4) score -= 24;
  else if (bidToAskRatio <= 0.65) score -= 16;
  else if (bidToAskRatio <= 0.85) score -= 7;

  // 2. Price history volatility & spike-vs-history (when history is available)
  if (hasHist) {
    if (histRangePct >= 15) score -= 26;
    else if (histRangePct >= 8) score -= 16;
    else if (histRangePct >= 4) score -= 8;
    else if (histRangePct <= 2.5) score += 8;

    if (vsHistMeanPct >= 5) score -= 24;
    else if (vsHistMeanPct >= 2.5) score -= 14;
    else if (vsHistMeanPct <= -3) score -= 6;
  }

  // 3. Deviation vs WarEra trailing avg
  if (midVsAvg >= 2.5) score -= 24;
  else if (midVsAvg >= 1.5) score -= 18;
  else if (midVsAvg >= 0.8) score -= 9;
  else if (midVsAvg <= -1.2) score -= 5;

  // 4. Top-of-book buy wall vs sell wall
  const heavySellWall = askAtBestCC >= 5000 && askAtBestCC >= bidAtBestCC * 3;
  if (heavySellWall) score -= 13;
  if (bidAtBestCC >= 10_000) score += 6;
  else if (bidAtBestCC >= 2_000) score += 3;
  else if (bidAtBestCC < 100) score -= 12;
  else if (bidAtBestCC < 500) score -= 6;

  // 5. Spread & thin-book penalty
  if (spreadPct === null) score -= 25;
  else if (spreadPct >= 5) score -= 20;
  else if (spreadPct >= 2.5) score -= 10;
  else if (spreadPct <= 0.6) score += 4;

  if (bidDepthCC < 1000) score -= 12;
  if (bidCliffPct !== null && bidCliffPct > 2.5) {
    score -= Math.min(12, (bidCliffPct - 2.5) * 2.5);
  }

  score = Math.max(0, Math.min(100, Math.round(score)));

  // Classify into clear actionable states
  const isThinBook =
    snap.bestBid === null ||
    snap.bestAsk === null ||
    (spreadPct !== null && spreadPct >= 6) ||
    bidDepthCC < 500;

  const isHistSpike =
    hasHist &&
    (vsHistMeanPct >= 3.5 || (vsHistMeanPct >= 2.0 && histPctile >= 0.85 && histRangePct >= 3.5));

  const isHistVolatile = hasHist && histRangePct >= 10;

  const isHistDip =
    hasHist &&
    (vsHistMeanPct <= -3.5 || (vsHistMeanPct <= -2.0 && histPctile <= 0.15 && histRangePct >= 3.5));

  const isOrderbookSpike =
    midVsAvg >= 2.5 ||
    (midVsAvg >= 1.3 && (bidToAskRatio < 1.0 || bidAtBestCC < 600)) ||
    (askVsAvg >= 2.5 && bidToAskRatio < 0.8);

  const isSellPressure =
    bidToAskRatio <= 0.68 ||
    heavySellWall ||
    (midVsAvg >= 0.7 && bidToAskRatio < 0.85);

  const isDip = isHistDip || midVsAvg <= -1.0 || bidVsAvg <= -1.5;
  const isStrongDemand = bidToAskRatio >= 1.5 && midVsAvg < 1.5 && !heavySellWall && !isHistVolatile;

  let status = 'steady'; // 'stable' | 'steady' | 'spike' | 'volatile' | 'dip'
  let label = 'Balanced';
  let subLabel = '';
  let advice = '';

  const ratioStr =
    bidToAskRatio >= 1
      ? `Buy ${bidToAskRatio.toFixed(1)}×`
      : `Sell ${(1 / Math.max(0.01, bidToAskRatio)).toFixed(1)}×`;

  const histSuffix = hasHist ? ` · ${histRangePct.toFixed(1)}% ${histSpan} range` : '';

  if (isThinBook) {
    status = 'volatile';
    label = 'Thin Book';
    subLabel = `${spreadPct !== null ? `${spreadPct.toFixed(1)}% spread` : 'One-sided'} · ${fmtCompactCC(bidDepthCC)} cc`;
    advice = `Shallow orderbook (${fmtCompactCC(bidDepthCC)} cc visible bids). A few trades can move the price sharply — risky for steady company output.`;
  } else if (isHistSpike || isOrderbookSpike) {
    status = 'spike';
    label = 'Spike Risk';
    subLabel = isHistSpike
      ? `+${vsHistMeanPct.toFixed(1)}% vs ${histSpan} avg`
      : `+${midVsAvg.toFixed(1)}% · ${ratioStr}`;
    advice = isHistSpike
      ? `Currently trading +${vsHistMeanPct.toFixed(1)}% above its ${histSpan} historical average (near the top of its ${histRangePct.toFixed(1)}% range, ${ratioStr}). High risk of dropping back down — avoid switching a company to this.`
      : `Trading +${midVsAvg.toFixed(1)}% above WarEra’s average with ${bidToAskRatio < 1 ? `heavier sell volume (${ratioStr})` : 'thin top buy support'} (${fmtCompactCC(bidAtBestCC)} cc at best bid). Likely to pull back — wait before switching a company to this.`;
  } else if (isHistVolatile) {
    status = 'volatile';
    label = 'Volatile';
    subLabel = `${histRangePct.toFixed(1)}% ${histSpan} swing`;
    advice = `Price has swung ${histRangePct.toFixed(1)}% over the last ${histSpan} (${ratioStr} current book). Unpredictable for long-term company specialization.`;
  } else if (isDip) {
    status = 'dip';
    label = 'Dipping';
    subLabel = isHistDip
      ? `${vsHistMeanPct.toFixed(1)}% vs ${histSpan} avg`
      : `${midVsAvg.toFixed(1)}% · ${ratioStr}`;
    advice = isHistDip
      ? `Trading ${Math.abs(vsHistMeanPct).toFixed(1)}% below its ${histSpan} historical average (${ratioStr} book). Weaker to sell right now, though cheap if buying as an input.`
      : `Trading ${Math.abs(midVsAvg).toFixed(1)}% below WarEra’s average (${ratioStr} orderbook depth). Weaker to sell right now, though cheaper if you need to buy this as an input.`;
  } else if (isSellPressure) {
    status = 'volatile';
    label = heavySellWall ? 'Sell Wall' : 'Sell Pressure';
    subLabel = heavySellWall
      ? `${fmtCompactCC(askAtBestCC)} cc ask · ${ratioStr}`
      : `${ratioStr} · ${fmtCompactCC(bidAtBestCC)} cc bid`;
    advice = heavySellWall
      ? `Large ${fmtCompactCC(askAtBestCC)} cc sell wall sitting at the best ask vs only ${fmtCompactCC(bidAtBestCC)} cc at best bid (${ratioStr} total depth${histSuffix}). Upside is capped and price may drift down.`
      : `Sellers outweigh buyers (${ratioStr}: ${fmtCompactCC(askDepthCC)} cc asks vs ${fmtCompactCC(bidDepthCC)} cc bids${histSuffix}). Price is under downward pressure.`;
  } else if (isStrongDemand) {
    status = 'stable';
    label = 'Strong Demand';
    subLabel = hasHist
      ? `${ratioStr} · ${histRangePct.toFixed(1)}% ${histSpan} rng`
      : `${ratioStr} · ${fmtCompactCC(bidAtBestCC)} cc bid`;
    advice = `Buyers strongly outweigh sellers (${ratioStr}: ${fmtCompactCC(bidDepthCC)} cc bids vs ${fmtCompactCC(askDepthCC)} cc asks)${hasHist ? ` with a tight ${histRangePct.toFixed(1)}% range over ${histSpan}` : ` near WarEra’s baseline (${midVsAvg >= 0 ? '+' : ''}${midVsAvg.toFixed(1)}%)`}. Well-supported price to switch a company to.`;
  } else {
    status = 'steady';
    label = 'Balanced';
    subLabel = hasHist
      ? `${ratioStr} · ${histRangePct.toFixed(1)}% ${histSpan} rng`
      : `${ratioStr} · ${fmtCompactCC(bidAtBestCC)} cc bid`;
    advice = `Balanced two-sided orderbook (${ratioStr})${hasHist ? ` with ${histRangePct.toFixed(1)}% historical range over ${histSpan}` : ` closely aligned with WarEra’s baseline (${midVsAvg >= 0 ? '+' : ''}${midVsAvg.toFixed(1)}%)`}.`;
  }

  return {
    status,
    label,
    subLabel,
    advice,
    score,
    bidAtBestCC,
    askAtBestCC,
    bidDepthCC,
    askDepthCC,
    bidToAskRatio,
    bidCliffPct,
    hasHistory: hasHist,
    historySource: historyStats?.source || 'snapshots',
    historyPointCount: historyStats?.pointCount || 0,
    historyPoints: historyStats?.points || [],
    historyMin: historyStats?.minPrice ?? null,
    historyMax: historyStats?.maxPrice ?? null,
    historyMean: historyStats?.meanPrice ?? null,
    longTermRangePct: histRangePct,
    vsHistMeanPct,
    longTermSpanLabel: histSpan,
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
  sharedHistoryByCode = {},
  tradesByCode = {},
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

    const historyStats = buildPriceHistoryStats(
      snap.midPrice,
      sharedHistoryByCode[code],
      historyByCode[code],
      tradesByCode[code]?.trades || null
    );
    const stability = evaluatePriceStability(snap, historyStats);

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
  const rowsByCode = new Map(rows.map((row) => [row.code, row]));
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
    // Never recommend self-supplying if crafting is unprofitable or selling raw directly beats it.
    const rawDirectSellCcPerPP =
      ap.inputsBreakdown.length === 1
        ? (rowsByCode.get(ap.inputsBreakdown[0].itemCode)?.netCcPerPP ?? bestRawCcPerPP)
        : bestRawCcPerPP;
    const inputVerdict =
      selfSupplyCcPerPP > buyInputCcPerPP + 1e-6 && selfSupplyCcPerPP >= rawDirectSellCcPerPP - 1e-6
        ? 'produce_input'
        : 'buy_input';
    const bestRawBeatsInput =
      bestRaw &&
      !ap.inputsBreakdown.some((i) => i.itemCode === bestRaw.code) &&
      bestRawCcPerPP > inputBuyCostPerRawPP + 1e-6;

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
    const bestAltCcPerPP = Math.max(bestRawCcPerPP, Number(prodRows[0]?.netCcPerPP) || 0);
    const finishedVerdict = craftSavingsPerPP > bestAltCcPerPP + 1e-6 ? 'craft' : 'buy_finished';

    r.makeVsBuy = {
      inputLabels: ap.inputsBreakdown.map((i) => i.label).join(' + '),
      inputBuyCost,
      inputRawPP,
      inputBuyCostPerRawPP,
      bestRawLabel: bestRaw ? bestRaw.label : 'best raw',
      bestRawCcPerPP,
      bestRawBeatsInput,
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
