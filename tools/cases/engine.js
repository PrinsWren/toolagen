/**
 * Toolagen — Case Luck & Case EV Engine
 *
 * Combines live WarEra case/scrap orderbook Expected Value (`Open & Scrap` vs `Sell`)
 * with personal historical case-opening luck scores (exact drop-rate distributions,
 * z-score percentile, and a luck-adjusted verdict next to the general verdict).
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

export const CASE_PROFILES = {
  case1: {
    code: 'case1',
    name: 'Equipment Case (Case 1)',
    shortName: 'Case 1',
    tradable: true,
    rateNote: 'Official WarEra Wiki drop rates',
    rates: {
      common: 0.62,
      uncommon: 0.30,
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
  if (pct >= 85) return { label: 'Blessed', cls: 'is-stable' };
  if (pct >= 65) return { label: 'Lucky', cls: 'is-steady' };
  if (pct >= 35) return { label: 'Average', cls: 'is-neutral' };
  if (pct >= 15) return { label: 'Unlucky', cls: 'is-warn' };
  return { label: 'Cursed', cls: 'is-spike' };
}

/**
 * Computes live Scrap Expected Value and the general verdict for a case type.
 */
export function computeCaseEV(caseCode, { orderbooks = {}, officialPrices = {}, pricingMode = 'instant' } = {}) {
  const profile = CASE_PROFILES[caseCode];
  if (!profile) return null;

  let expectedScrapsPerCase = 0;
  for (const r of RARITY_ORDER) {
    expectedScrapsPerCase += (profile.rates[r] || 0) * (SCRAPS_AT_100[r] || 0);
  }
  let scrapVariance = 0;
  for (const r of RARITY_ORDER) {
    const p = profile.rates[r] || 0;
    const diff = (SCRAPS_AT_100[r] || 0) - expectedScrapsPerCase;
    scrapVariance += p * diff * diff;
  }

  const sellCasePrice = profile.tradable ? pickPrice(caseCode, { orderbooks, officialPrices, pricingMode }) : 0;
  const scrapUnitPrice = pickPrice('scraps', { orderbooks, officialPrices, pricingMode });
  const expectedScrapEV_CC = expectedScrapsPerCase * scrapUnitPrice;
  const evDiffCC = profile.tradable ? expectedScrapEV_CC - sellCasePrice : 0;
  const evDiffPct = profile.tradable && sellCasePrice > 0 ? (evDiffCC / sellCasePrice) * 100 : 0;

  let generalVerdict = 'Open (Untradable)';
  let generalCls = 'is-steady';
  if (profile.tradable) {
    if (sellCasePrice <= 0 || scrapUnitPrice <= 0) {
      generalVerdict = 'No live market price';
      generalCls = 'is-neutral';
    } else if (evDiffPct >= 2) {
      generalVerdict = 'Open & Scrap';
      generalCls = 'is-stable';
    } else if (evDiffPct <= -2) {
      generalVerdict = 'Sell Case';
      generalCls = 'is-spike';
    } else {
      generalVerdict = 'Break-Even';
      generalCls = 'is-warn';
    }
  }

  return {
    caseCode,
    name: profile.name,
    shortName: profile.shortName,
    tradable: profile.tradable,
    rateNote: profile.rateNote,
    expectedScrapsPerCase,
    scrapStdDev: Math.sqrt(scrapVariance),
    scrapVariance,
    sellCasePrice,
    scrapUnitPrice,
    expectedScrapEV_CC,
    evDiffCC,
    evDiffPct,
    generalVerdict,
    generalCls,
  };
}

/**
 * Computes per-case-type & combined luck statistics, plus the luck-adjusted
 * personal verdict right alongside the general EV verdict.
 */
export function computeCaseLuckStats(
  openings = [],
  { enabledCases = null, orderbooks = {}, officialPrices = {}, pricingMode = 'instant' } = {}
) {
  const activeCodes = Object.keys(CASE_PROFILES).filter(
    (code) => !enabledCases || enabledCases.has(code)
  );
  const scrapUnitPrice = pickPrice('scraps', { orderbooks, officialPrices, pricingMode });

  const byCase = {};
  let totalOpened = 0;
  let totalActualScraps = 0;
  let totalExpectedScraps = 0;
  let totalVariance = 0;
  let tradableActualScraps = 0;
  let tradableExpectedScraps = 0;
  let bestPull = null;

  for (const code of Object.keys(CASE_PROFILES)) {
    const profile = CASE_PROFILES[code];
    const ev = computeCaseEV(code, { orderbooks, officialPrices, pricingMode });
    const list = openings.filter((o) => o.caseCode === code);
    const n = list.length;

    const actualByRarity = {};
    const expectedByRarity = {};
    let actualValue = 0;
    const notablePulls = [];

    for (const r of RARITY_ORDER) {
      actualByRarity[r] = 0;
      expectedByRarity[r] = n * (profile.rates[r] || 0);
    }

    for (const o of list) {
      const rar = RARITY_ORDER.includes(o.dropRarity) ? o.dropRarity : 'common';
      actualByRarity[rar] += 1;
      actualValue += SCRAPS_AT_100[rar] || 0;
      const rIdx = RARITY_ORDER.indexOf(rar);
      if (rIdx >= 2) notablePulls.push(o);
      if (
        enabledCases === null || enabledCases.has(code)
      ) {
        if (
          !bestPull ||
          rIdx > RARITY_ORDER.indexOf(bestPull.dropRarity)
        ) {
          bestPull = o;
        }
      }
    }

    notablePulls.sort(
      (a, b) =>
        RARITY_ORDER.indexOf(b.dropRarity) - RARITY_ORDER.indexOf(a.dropRarity) ||
        b.createdAtMs - a.createdAtMs
    );

    const expectedValue = n * ev.expectedScrapsPerCase;
    const caseVar = n * ev.scrapVariance;
    const luckRatio = expectedValue > 0 ? actualValue / expectedValue : 1;
    const zScore = caseVar > 0 ? (actualValue - expectedValue) / Math.sqrt(caseVar) : 0;
    const percentile = n > 0 ? clamp(normalCdf(zScore) * 100, 0.1, 99.9) : 50;
    const luckMeta = luckLabelFromPct(percentile);

    // Shrinkage-damped luck ratio for small sample sizes so 1 lucky drop doesn't overreact
    const priorN = 10;
    const dampedRatio =
      n > 0 && ev.expectedScrapsPerCase > 0
        ? clamp(
            (actualValue + priorN * ev.expectedScrapsPerCase) /
              ((n + priorN) * ev.expectedScrapsPerCase),
            0.5,
            2.0
          )
        : 1;

    const personalAdjustedEV_CC = ev.expectedScrapEV_CC * dampedRatio;
    const personalAdjustedDiffCC = profile.tradable ? personalAdjustedEV_CC - ev.sellCasePrice : 0;
    const personalAdjustedDiffPct =
      profile.tradable && ev.sellCasePrice > 0 ? (personalAdjustedDiffCC / ev.sellCasePrice) * 100 : 0;

    let luckVerdict = 'Open (Untradable)';
    let luckVerdictCls = 'is-steady';
    let luckVerdictNote = '';

    if (!profile.tradable) {
      luckVerdict = n > 0 ? `${luckMeta.label} (${percentile.toFixed(0)}th pct)` : 'Open (Untradable)';
      luckVerdictCls = n > 0 ? luckMeta.cls : 'is-steady';
      luckVerdictNote = n > 0 ? `${(luckRatio * 100 - 100 >= 0 ? '+' : '')}${(luckRatio * 100 - 100).toFixed(1)}% vs avg tier value` : 'Cannot be sold on market';
    } else if (n === 0) {
      luckVerdict = 'No openings yet';
      luckVerdictCls = 'is-neutral';
      luckVerdictNote = `Follow general verdict: ${ev.generalVerdict}`;
    } else if (ev.sellCasePrice <= 0 || ev.scrapUnitPrice <= 0) {
      luckVerdict = `${luckMeta.label} (${percentile.toFixed(0)}th pct)`;
      luckVerdictCls = luckMeta.cls;
      luckVerdictNote = 'Live market prices unavailable';
    } else {
      if (personalAdjustedDiffPct >= 2) {
        luckVerdict = 'Open & Scrap (Your Luck)';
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
      actualScrapsValue: actualValue,
      expectedScrapsValue: expectedValue,
      luckRatio,
      dampedRatio,
      zScore,
      percentile,
      luckLabel: luckMeta.label,
      luckCls: luckMeta.cls,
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
      totalActualScraps += actualValue;
      totalExpectedScraps += expectedValue;
      totalVariance += caseVar;
      if (profile.tradable) {
        tradableActualScraps += actualValue;
        tradableExpectedScraps += expectedValue;
      }
    }
  }

  const overallZ = totalVariance > 0 ? (totalActualScraps - totalExpectedScraps) / Math.sqrt(totalVariance) : 0;
  const overallPercentile = totalOpened > 0 ? clamp(normalCdf(overallZ) * 100, 0.1, 99.9) : 50;
  const overallRatio = totalExpectedScraps > 0 ? totalActualScraps / totalExpectedScraps : 1;
  const overallMeta = luckLabelFromPct(overallPercentile);
  const netLuckScraps = totalActualScraps - totalExpectedScraps;
  const netLuckCC = (tradableActualScraps - tradableExpectedScraps) * scrapUnitPrice;

  return {
    overview: {
      totalOpened,
      totalActualScraps,
      totalExpectedScraps,
      netLuckScraps,
      netLuckCC,
      overallZ,
      overallPercentile,
      overallRatio,
      overallLabel: overallMeta.label,
      overallCls: overallMeta.cls,
      bestPull,
      scrapUnitPrice,
    },
    byCase,
    activeCodes,
  };
}
