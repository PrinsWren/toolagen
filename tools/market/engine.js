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

function fmtCompactCC(v) {
  if (!Number.isFinite(v) || v <= 0) return '0';
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (v >= 10_000) return `${Math.round(v / 1_000)}k`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(1)}k`;
  return String(Math.round(v));
}

/**
 * Evaluates whether an item's live price is supported by real buy demand or is
 * spiking / capped by sell walls and likely to drop — calibrated to WarEra's actual
 * live orderbook spreads (0.1–2%), avg divergence (-2% to +2%+), and buy/sell depth.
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
  const askAtBestCC =
    snap.bestAsk !== null && snap.askAtBestQty > 0 ? snap.bestAsk * snap.askAtBestQty : 0;
  const bidDepthCC = buyLevels.reduce((s, l) => s + l.price * l.quantity, 0);
  const askDepthCC = sellLevels.reduce((s, l) => s + l.price * l.quantity, 0);
  const bidToAskRatio =
    askDepthCC > 0 ? bidDepthCC / askDepthCC : bidDepthCC > 0 ? 10 : 1;

  // Bid cliff: how far the price drops from Best Bid to the deepest visible bid level
  const lowestVisibleBid = buyLevels.length > 0 ? buyLevels[buyLevels.length - 1].price : null;
  const bidCliffPct =
    snap.bestBid > 0 && lowestVisibleBid !== null
      ? ((snap.bestBid - lowestVisibleBid) / snap.bestBid) * 100
      : null;

  // Only consider local history volatility if snapshots span at least 6 hours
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

  // Calibrated score (0..100): higher = stronger buy support & safer to switch a company to
  let score = 68;

  // 1. Orderbook buy/sell depth balance (strongest live signal in WarEra)
  if (bidToAskRatio >= 3.0) score += 24;
  else if (bidToAskRatio >= 2.0) score += 18;
  else if (bidToAskRatio >= 1.5) score += 12;
  else if (bidToAskRatio >= 1.1) score += 5;
  else if (bidToAskRatio <= 0.4) score -= 28;
  else if (bidToAskRatio <= 0.65) score -= 18;
  else if (bidToAskRatio <= 0.85) score -= 8;

  // 2. Price deviation vs WarEra trailing avg (upward spikes are risky to switch into)
  if (midVsAvg >= 2.5) score -= 28;
  else if (midVsAvg >= 1.5) score -= 20;
  else if (midVsAvg >= 0.8) score -= 10;
  else if (midVsAvg <= -1.2) score -= 6;

  // 3. Top-of-book buy wall vs sell wall (detects thin top bids & heavy sell walls)
  const heavySellWall = askAtBestCC >= 5000 && askAtBestCC >= bidAtBestCC * 3;
  if (heavySellWall) score -= 14;
  if (bidAtBestCC >= 10_000) score += 8;
  else if (bidAtBestCC >= 2_000) score += 4;
  else if (bidAtBestCC < 100) score -= 14;
  else if (bidAtBestCC < 500) score -= 7;

  // 4. Spread & thin-book penalty
  if (spreadPct === null) score -= 25;
  else if (spreadPct >= 5) score -= 20;
  else if (spreadPct >= 2.5) score -= 10;
  else if (spreadPct <= 0.6) score += 4;

  if (bidDepthCC < 1000) score -= 12;
  if (bidCliffPct !== null && bidCliffPct > 2.5) {
    score -= Math.min(12, (bidCliffPct - 2.5) * 2.5);
  }
  if (longTermRangePct !== null && longTermRangePct > 5) {
    score -= Math.min(15, (longTermRangePct - 5) * 1.5);
  }

  score = Math.max(0, Math.min(100, Math.round(score)));

  // Classify into clear, non-redundant live market states
  const isThinBook =
    snap.bestBid === null ||
    snap.bestAsk === null ||
    (spreadPct !== null && spreadPct >= 6) ||
    bidDepthCC < 500;

  const isSpike =
    midVsAvg >= 2.5 ||
    (midVsAvg >= 1.3 && (bidToAskRatio < 1.0 || bidAtBestCC < 600)) ||
    (askVsAvg >= 2.5 && bidToAskRatio < 0.8);

  const isSellPressure =
    bidToAskRatio <= 0.68 ||
    heavySellWall ||
    (midVsAvg >= 0.7 && bidToAskRatio < 0.85);

  const isDip = midVsAvg <= -1.0 || bidVsAvg <= -1.5;
  const isStrongDemand = bidToAskRatio >= 1.5 && midVsAvg < 1.5 && !heavySellWall;

  let status = 'steady'; // 'stable' | 'steady' | 'spike' | 'volatile' | 'dip'
  let label = 'Balanced';
  let subLabel = '';
  let advice = '';

  const ratioStr =
    bidToAskRatio >= 1
      ? `Buy ${bidToAskRatio.toFixed(1)}×`
      : `Sell ${(1 / Math.max(0.01, bidToAskRatio)).toFixed(1)}×`;

  if (isSpike) {
    status = 'spike';
    label = 'Spike Risk';
    subLabel = `+${midVsAvg.toFixed(1)}% · ${ratioStr}`;
    advice = `Trading +${midVsAvg.toFixed(1)}% above WarEra’s average with ${bidToAskRatio < 1 ? `heavier sell volume (${ratioStr})` : 'thin top buy support'} (${fmtCompactCC(bidAtBestCC)} cc at best bid). Likely to pull back — wait before switching a company to this.`;
  } else if (isThinBook) {
    status = 'volatile';
    label = 'Thin Book';
    subLabel = `${spreadPct !== null ? `${spreadPct.toFixed(1)}% spread` : 'One-sided'} · ${fmtCompactCC(bidDepthCC)} cc`;
    advice = `Shallow orderbook (${fmtCompactCC(bidDepthCC)} cc visible bids). A few trades can move the price sharply — risky for steady company output.`;
  } else if (isDip) {
    status = 'dip';
    label = 'Dipping';
    subLabel = `${midVsAvg.toFixed(1)}% · ${ratioStr}`;
    advice = `Trading ${Math.abs(midVsAvg).toFixed(1)}% below WarEra’s average (${ratioStr} orderbook depth). Weaker to sell right now, though cheaper if you need to buy this as an input.`;
  } else if (isSellPressure) {
    status = 'volatile';
    label = heavySellWall ? 'Sell Wall' : 'Sell Pressure';
    subLabel = heavySellWall
      ? `${fmtCompactCC(askAtBestCC)} cc ask · ${ratioStr}`
      : `${ratioStr} · ${fmtCompactCC(bidAtBestCC)} cc bid`;
    advice = heavySellWall
      ? `Large ${fmtCompactCC(askAtBestCC)} cc sell wall sitting at the best ask vs only ${fmtCompactCC(bidAtBestCC)} cc at best bid (${ratioStr} total depth). Upside is capped and price may drift down.`
      : `Sellers outweigh buyers (${ratioStr}: ${fmtCompactCC(askDepthCC)} cc asks vs ${fmtCompactCC(bidDepthCC)} cc bids). Price is under downward pressure.`;
  } else if (isStrongDemand) {
    status = 'stable';
    label = 'Strong Demand';
    subLabel = `${ratioStr} · ${fmtCompactCC(bidAtBestCC)} cc bid`;
    advice = `Buyers strongly outweigh sellers (${ratioStr}: ${fmtCompactCC(bidDepthCC)} cc bids vs ${fmtCompactCC(askDepthCC)} cc asks) near WarEra’s baseline (${midVsAvg >= 0 ? '+' : ''}${midVsAvg.toFixed(1)}%). Well-supported price to switch a company to.`;
  } else {
    status = 'steady';
    label = 'Balanced';
    subLabel = `${ratioStr} · ${fmtCompactCC(bidAtBestCC)} cc bid`;
    advice = `Balanced two-sided orderbook (${ratioStr}) closely aligned with WarEra’s baseline (${midVsAvg >= 0 ? '+' : ''}${midVsAvg.toFixed(1)}%) and ${spreadPct !== null ? `${spreadPct.toFixed(1)}%` : '—'} spread.`;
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
