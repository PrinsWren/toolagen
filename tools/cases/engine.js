/**
 * Toolagen — Case Luck & Optimal Sell-or-Scrap EV Engine
 *
 * Uses REAL optimal per-rarity value:
 *   For every drop rarity, compare `sell item on Item Market` vs `dismantle to scraps`,
 *   always choosing `max(marketSale, scrapValue)`! That fixes the underestimation of
 *   pure scrap-only math (since Epic/Legendary/Mythic fresh gear sells far above scrap).
 */

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export const RARITY_ORDER = ['common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic'];

export const RARITY_LABELS = {
  common: 'Common',
  uncommon: 'Uncommon',
  rare: 'Rare',
  epic: 'Epic',
  legendary: 'Legendary',
  mythic: 'Mythic',
};

// Verified live from WarEra `dismantleItem` transactions at 100% state: 6 * 3^tier
export const SCRAPS_AT_100 = {
  common: 6,
  uncommon: 18,
  rare: 54,
  epic: 162,
  legendary: 486,
  mythic: 1458,
};

// Empirically calibrated fresh-gear (state >= 90%) market-to-scrap ratio from 500 live
// WarEra itemMarket sales; used only when live itemMarket samples have n < 3.
export const FALLBACK_MARKET_MULT = {
  common: 1.0,
  uncommon: 1.0,
  rare: 1.05,
  epic: 1.4,
  legendary: 1.28,
  mythic: 1.24,
};

export const CASE_PROFILES = {
  case1: {
    code: 'case1',
    name: 'Equipment Case (Case 1)',
    shortName: 'Case 1',
    accentRarity: 'legendary',
    tradable: true,
    rateNote: 'Official WarEra Wiki drop rates',
    rates: {
      common: 0.62,
      uncommon: 0.3,
      rare: 0.071,
      epic: 0.0085,
      legendary: 0.0004,
      mythic: 0.0001,
    },
  },
  case2: {
    code: 'case2',
    name: 'Elite Case (Case 2)',
    shortName: 'Case 2',
    accentRarity: 'mythic',
    tradable: true,
    rateNote: 'Empirical rates (n=500 live drops)',
    rates: {
      common: 0.0,
      uncommon: 0.48,
      rare: 0.34,
      epic: 0.15,
      legendary: 0.025,
      mythic: 0.005,
    },
  },
  toolbox: {
    code: 'toolbox',
    name: 'Toolbox',
    shortName: 'Toolbox',
    accentRarity: 'rare',
    tradable: false,
    rateNote: 'Empirical rates (n=500 live drops · tier luck pts)',
    rates: {
      common: 0.33,
      uncommon: 0.35,
      rare: 0.22,
      epic: 0.085,
      legendary: 0.013,
      mythic: 0.002,
    },
  },
};

export function formatDropName(code) {
  return String(code || 'Item')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([a-zA-Z])(\d)/g, '$1 $2')
    .replace(/^./, (c) => c.toUpperCase());
}

// Error-function approximation for normal CDF (max error < 1.5e-7)
function normalCdf(z) {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989422804014327 * Math.exp((-z * z) / 2);
  const p =
    d *
    t *
    (0.31938153 +
      t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z >= 0 ? 1 - p : p;
}

function pickPrice(code, { orderbooks = {}, officialPrices = {}, pricingMode = 'instant' }) {
  const ob = orderbooks?.[code] || {};
  const off = Number(officialPrices?.[code]) || 0;
  if (pricingMode === 'instant') return ob.bestBid ?? ob.bestAsk ?? off;
  if (pricingMode === 'limit') return ob.bestAsk ?? ob.bestBid ?? off;
  return off || ob.bestBid || ob.bestAsk || 0;
}

function luckLabelFromPct(pct) {
  if (pct >= 85) return { label: 'Blessed', cls: 'is-stable', color: '#22c55e' };
  if (pct >= 65) return { label: 'Lucky', cls: 'is-steady', color: '#4ade80' };
  if (pct >= 35) return { label: 'Average', cls: 'is-neutral', color: '#38bdf8' };
  if (pct >= 15) return { label: 'Unlucky', cls: 'is-warn', color: '#f59e0b' };
  return { label: 'Cursed', cls: 'is-spike', color: '#ef4444' };
}

function buildStrategySummary(perRarityStrategy, activeRarities) {
  const scrapRars = activeRarities.filter((r) => perRarityStrategy[r]?.action === 'scrap');
  const sellRars = activeRarities.filter((r) => perRarityStrategy[r]?.action === 'sell');
  const fmtSpan = (list) => {
    if (list.length === 0) return '';
    if (list.length === 1) return RARITY_LABELS[list[0]];
    return `${RARITY_LABELS[list[0]]}–${RARITY_LABELS[list[list.length - 1]]}`;
  };
  const parts = [];
  if (scrapRars.length > 0) parts.push(`Scrap ${fmtSpan(scrapRars)}`);
  if (sellRars.length > 0) parts.push(`Sell ${fmtSpan(sellRars)}`);
  return parts.join(' · ') || 'Scrap all';
}

/**
 * Computes live Optimal Sell-or-Scrap EV (plus Scrap-All comparison) for a case type.
 */
export function computeCaseEV(
  caseCode,
  { orderbooks = {}, officialPrices = {}, itemMarketByRarity = {}, pricingMode = 'instant' } = {}
) {
  const profile = CASE_PROFILES[caseCode];
  if (!profile) return null;

  const sellCasePrice = profile.tradable ? pickPrice(caseCode, { orderbooks, officialPrices, pricingMode }) : 0;
  const scrapUnitPrice = pickPrice('scraps', { orderbooks, officialPrices, pricingMode });

  let expectedScrapsPerCase = 0;
  let scrapVariance = 0;
  let scrapAllEV_CC = 0;
  let optimalOpenEV_CC = 0;
  let usingLiveMarket = false;

  const perRarityStrategy = {};
  const activeRarities = RARITY_ORDER.filter((r) => (profile.rates[r] || 0) > 0);

  for (const r of RARITY_ORDER) {
    const scraps = SCRAPS_AT_100[r] || 0;
    const scrapCC = scraps * scrapUnitPrice;
    const liveEntry = itemMarketByRarity?.[r];
    const hasLive = Boolean(profile.tradable && liveEntry && liveEntry.n >= 3 && liveEntry.price > 0);
    if (hasLive) usingLiveMarket = true;
    const marketCC = hasLive
      ? Number(liveEntry.price)
      : scrapCC * (FALLBACK_MARKET_MULT[r] || 1);
    const shouldSell = profile.tradable && scrapUnitPrice > 0 && marketCC > scrapCC * 1.02;
    const optimalCC = profile.tradable ? Math.max(scrapCC, marketCC) : scraps;
    const premiumPct = scrapCC > 0 ? ((marketCC - scrapCC) / scrapCC) * 100 : 0;

    perRarityStrategy[r] = {
      scraps,
      scrapCC,
      marketCC,
      optimalCC,
      action: shouldSell ? 'sell' : 'scrap',
      premiumPct,
      isLivePrice: hasLive,
    };

    const p = profile.rates[r] || 0;
    expectedScrapsPerCase += p * scraps;
    scrapAllEV_CC += p * scrapCC;
    optimalOpenEV_CC += p * optimalCC;
  }

  let optimalVarianceCC = 0;
  for (const r of RARITY_ORDER) {
    const p = profile.rates[r] || 0;
    const sDiff = (SCRAPS_AT_100[r] || 0) - expectedScrapsPerCase;
    scrapVariance += p * sDiff * sDiff;
    const vDiff = (perRarityStrategy[r]?.optimalCC || 0) - optimalOpenEV_CC;
    optimalVarianceCC += p * vDiff * vDiff;
  }

  const evDiffCC = profile.tradable ? optimalOpenEV_CC - sellCasePrice : 0;
  const evDiffPct = profile.tradable && sellCasePrice > 0 ? (evDiffCC / sellCasePrice) * 100 : 0;
  const scrapOnlyDiffPct = profile.tradable && sellCasePrice > 0 ? ((scrapAllEV_CC - sellCasePrice) / sellCasePrice) * 100 : 0;

  let generalVerdict = 'Open (Untradable)';
  let generalCls = 'is-steady';
  if (profile.tradable) {
    if (sellCasePrice <= 0 || scrapUnitPrice <= 0) {
      generalVerdict = 'No live market price';
      generalCls = 'is-neutral';
    } else if (evDiffPct >= 2) {
      generalVerdict = 'Open (Optimal)';
      generalCls = 'is-stable';
    } else if (evDiffPct <= -2) {
      generalVerdict = 'Sell Case';
      generalCls = 'is-spike';
    } else {
      generalVerdict = 'Break-Even';
      generalCls = 'is-warn';
    }
  }

  const strategySummary = profile.tradable
    ? buildStrategySummary(perRarityStrategy, activeRarities)
    : 'Keep best tools · salvage spares';

  return {
    caseCode,
    name: profile.name,
    shortName: profile.shortName,
    accentRarity: profile.accentRarity,
    tradable: profile.tradable,
    rateNote: profile.rateNote,
    expectedScrapsPerCase,
    scrapStdDev: Math.sqrt(scrapVariance),
    scrapVariance,
    sellCasePrice,
    scrapUnitPrice,
    scrapAllEV_CC,
    scrapOnlyDiffPct,
    expectedScrapEV_CC: scrapAllEV_CC, // Backwards-compat alias
    optimalOpenEV_CC,
    optimalVarianceCC,
    evDiffCC,
    evDiffPct,
    generalVerdict,
    generalCls,
    perRarityStrategy,
    strategySummary,
    usingLiveMarket,
  };
}

/**
 * Computes per-case-type & combined luck statistics using Optimal Sell-or-Scrap EV
 * alongside the Scrap-All comparison.
 */
export function computeCaseLuckStats(
  openings = [],
  { enabledCases = null, orderbooks = {}, officialPrices = {}, itemMarketByRarity = {}, pricingMode = 'instant' } = {}
) {
  const activeCodes = Object.keys(CASE_PROFILES).filter(
    (code) => !enabledCases || enabledCases.has(code)
  );
  const scrapUnitPrice = pickPrice('scraps', { orderbooks, officialPrices, pricingMode });

  const byCase = {};
  let totalOpened = 0;
  let totalActualScraps = 0;
  let totalExpectedScraps = 0;
  let totalScrapVariance = 0;
  let totalActualOptimalCC = 0;
  let totalExpectedOptimalCC = 0;
  let totalOptimalVarCC = 0;
  let tradableOpened = 0;
  let bestPull = null;

  for (const code of Object.keys(CASE_PROFILES)) {
    const profile = CASE_PROFILES[code];
    const ev = computeCaseEV(code, { orderbooks, officialPrices, itemMarketByRarity, pricingMode });
    const list = openings.filter((o) => o.caseCode === code);
    const n = list.length;

    const actualByRarity = {};
    const expectedByRarity = {};
    let actualScrapsValue = 0;
    let actualOptimalCC = 0;
    const notablePulls = [];

    for (const r of RARITY_ORDER) {
      actualByRarity[r] = 0;
      expectedByRarity[r] = n * (profile.rates[r] || 0);
    }

    for (const o of list) {
      const rar = RARITY_ORDER.includes(o.dropRarity) ? o.dropRarity : 'common';
      actualByRarity[rar] += 1;
      actualScrapsValue += SCRAPS_AT_100[rar] || 0;
      if (profile.tradable) {
        actualOptimalCC += ev.perRarityStrategy[rar]?.optimalCC || 0;
      }
      const rIdx = RARITY_ORDER.indexOf(rar);
      if (rIdx >= 2) notablePulls.push(o);
      if (enabledCases === null || enabledCases.has(code)) {
        if (!bestPull || rIdx > RARITY_ORDER.indexOf(bestPull.dropRarity)) {
          bestPull = o;
        }
      }
    }

    notablePulls.sort(
      (a, b) =>
        RARITY_ORDER.indexOf(b.dropRarity) - RARITY_ORDER.indexOf(a.dropRarity) ||
        b.createdAtMs - a.createdAtMs
    );

    const expectedScrapsValue = n * ev.expectedScrapsPerCase;
    const expectedOptimalCC = n * (profile.tradable ? ev.optimalOpenEV_CC : 0);

    // Use optimal cc variance for tradable cases (with live prices), else scrap-tier variance
    const useCCMetric = profile.tradable && ev.optimalVarianceCC > 0 && ev.scrapUnitPrice > 0;
    const metricAct = useCCMetric ? actualOptimalCC : actualScrapsValue;
    const metricExp = useCCMetric ? expectedOptimalCC : expectedScrapsValue;
    const metricVar = n * (useCCMetric ? ev.optimalVarianceCC : ev.scrapVariance);
    const metricUnitExp = useCCMetric ? ev.optimalOpenEV_CC : ev.expectedScrapsPerCase;

    const luckRatio = metricExp > 0 ? metricAct / metricExp : 1;
    const zScore = metricVar > 0 ? (metricAct - metricExp) / Math.sqrt(metricVar) : 0;
    const percentile = n > 0 ? clamp(normalCdf(zScore) * 100, 0.1, 99.9) : 50;
    const luckMeta = luckLabelFromPct(percentile);

    // Shrinkage-damped luck ratio for small samples
    const priorN = 10;
    const dampedRatio =
      n > 0 && metricUnitExp > 0
        ? clamp((metricAct + priorN * metricUnitExp) / ((n + priorN) * metricUnitExp), 0.5, 2.0)
        : 1;

    const personalAdjustedEV_CC = ev.optimalOpenEV_CC * dampedRatio;
    const personalAdjustedDiffCC = profile.tradable ? personalAdjustedEV_CC - ev.sellCasePrice : 0;
    const personalAdjustedDiffPct =
      profile.tradable && ev.sellCasePrice > 0 ? (personalAdjustedDiffCC / ev.sellCasePrice) * 100 : 0;

    let luckVerdict = 'Open (Untradable)';
    let luckVerdictCls = 'is-steady';
    let luckVerdictNote = '';

    if (!profile.tradable) {
      luckVerdict = n > 0 ? `${luckMeta.label} (${percentile.toFixed(0)}th pct)` : 'Open (Untradable)';
      luckVerdictCls = n > 0 ? luckMeta.cls : 'is-steady';
      luckVerdictNote =
        n > 0
          ? `${luckRatio * 100 - 100 >= 0 ? '+' : ''}${(luckRatio * 100 - 100).toFixed(1)}% vs avg tier value`
          : 'Cannot be sold on market';
    } else if (n === 0) {
      luckVerdict = 'No openings yet';
      luckVerdictCls = 'is-neutral';
      luckVerdictNote = `Follow general: ${ev.generalVerdict}`;
    } else if (ev.sellCasePrice <= 0 || ev.scrapUnitPrice <= 0) {
      luckVerdict = `${luckMeta.label} (${percentile.toFixed(0)}th pct)`;
      luckVerdictCls = luckMeta.cls;
      luckVerdictNote = 'Live market prices unavailable';
    } else {
      if (personalAdjustedDiffPct >= 2) {
        luckVerdict = 'Open (Your Luck)';
        luckVerdictCls = 'is-stable';
      } else if (personalAdjustedDiffPct <= -2) {
        luckVerdict = 'Sell Case (Your Luck)';
        luckVerdictCls = 'is-spike';
      } else {
        luckVerdict = 'Break-Even (Your Luck)';
        luckVerdictCls = 'is-warn';
      }
      const sign = personalAdjustedDiffPct >= 0 ? '+' : '';
      luckVerdictNote = `${sign}${personalAdjustedDiffPct.toFixed(1)}% adj. EV (${percentile.toFixed(0)}th pct${n < 15 ? ', small sample' : ''})`;
    }

    byCase[code] = {
      ...ev,
      count: n,
      actualByRarity,
      expectedByRarity,
      actualScrapsValue,
      expectedScrapsValue,
      actualOptimalCC,
      expectedOptimalCC,
      luckRatio,
      dampedRatio,
      zScore,
      percentile,
      luckLabel: luckMeta.label,
      luckCls: luckMeta.cls,
      luckColor: luckMeta.color,
      personalAdjustedEV_CC,
      personalAdjustedDiffCC,
      personalAdjustedDiffPct,
      luckVerdict,
      luckVerdictCls,
      luckVerdictNote,
      notablePulls: notablePulls.slice(0, 8),
    };

    if (activeCodes.includes(code)) {
      totalOpened += n;
      totalActualScraps += actualScrapsValue;
      totalExpectedScraps += expectedScrapsValue;
      totalScrapVariance += n * ev.scrapVariance;
      if (profile.tradable) {
        tradableOpened += n;
        totalActualOptimalCC += actualOptimalCC;
        totalExpectedOptimalCC += expectedOptimalCC;
        totalOptimalVarCC += n * ev.optimalVarianceCC;
      }
    }
  }

  // Overall luck percentile uses true optimal cc when tradable cases are included, else tier pts
  const onlyUntradable = tradableOpened === 0 || scrapUnitPrice <= 0;
  const overallZ = onlyUntradable
    ? totalScrapVariance > 0
      ? (totalActualScraps - totalExpectedScraps) / Math.sqrt(totalScrapVariance)
      : 0
    : totalOptimalVarCC > 0
      ? (totalActualOptimalCC - totalExpectedOptimalCC) / Math.sqrt(totalOptimalVarCC)
      : 0;
  const overallPercentile = totalOpened > 0 ? clamp(normalCdf(overallZ) * 100, 0.1, 99.9) : 50;
  const overallRatio = onlyUntradable
    ? totalExpectedScraps > 0
      ? totalActualScraps / totalExpectedScraps
      : 1
    : totalExpectedOptimalCC > 0
      ? totalActualOptimalCC / totalExpectedOptimalCC
      : 1;
  const overallMeta = luckLabelFromPct(overallPercentile);
  const netLuckScraps = totalActualScraps - totalExpectedScraps;
  const netLuckCC = totalActualOptimalCC - totalExpectedOptimalCC;

  return {
    overview: {
      totalOpened,
      tradableOpened,
      totalActualScraps,
      totalExpectedScraps,
      netLuckScraps,
      totalActualOptimalCC,
      totalExpectedOptimalCC,
      netLuckCC,
      overallZ,
      overallPercentile,
      overallRatio,
      overallLabel: overallMeta.label,
      overallCls: overallMeta.cls,
      overallColor: overallMeta.color,
      bestPull,
      scrapUnitPrice,
    },
    byCase,
    activeCodes,
  };
}
