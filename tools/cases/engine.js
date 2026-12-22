/**
 * Toolagen — Case Luck & Optimal Sell-or-Scrap EV Engine
 *
 * - True Optimal Sell-or-Scrap EV: compares `sell fresh item on Item Market` vs
 *   `dismantle to scraps` per rarity, always taking `max(market, scrap)`.
 * - Exact Seeded Multinomial Monte Carlo Percentiles (M = 2000 trials):
 *   accurately captures discrete right-skewed tails of rare/epic/legendary/mythic
 *   drops instead of relying on naive symmetric Normal CDF.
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
    rateNote: 'Official drop rates',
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
    rateNote: 'Empirical rates (n=500)',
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
    rateNote: 'Empirical rates (n=500)',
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

// Deterministic fast 32-bit PRNG (Mulberry32)
function mulberry32(seed) {
  let a = seed >>> 0;
  return function rng() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeed(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h || 0x9e3779b9;
}

// Exact Knuth Poisson sampler for small lambda (preserves discrete tail skew)
function samplePoisson(lambda, rng) {
  if (lambda <= 0) return 0;
  const L = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k += 1;
    p *= rng();
  } while (p > L);
  return k - 1;
}

function sampleNormal(rng) {
  const u1 = Math.max(1e-12, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

// Accurate fast Binomial sampler: exact Bernoulli for small n, Poisson for skewed tails,
// Normal approximation only when both np >= 25 and n(1-p) >= 25.
function sampleBinomial(n, p, rng) {
  if (n <= 0 || p <= 0) return 0;
  if (p >= 1) return n;
  if (n <= 60) {
    let k = 0;
    for (let i = 0; i < n; i++) {
      if (rng() < p) k += 1;
    }
    return k;
  }
  const np = n * p;
  const nq = n * (1 - p);
  if (np < 25) return Math.min(n, samplePoisson(np, rng));
  if (nq < 25) return Math.max(0, n - samplePoisson(nq, rng));
  const val = Math.round(np + Math.sqrt(np * (1 - p)) * sampleNormal(rng));
  return Math.max(0, Math.min(n, val));
}

/**
 * Computes exact mid-p percentile of `actualTotal` under a sum of independent
 * multinomial case draws using deterministic Monte Carlo simulation.
 */
export function simulateMultinomialPercentile(casesSpec, actualTotal, seed = 1337, trials = 2000) {
  const active = casesSpec.filter((s) => s.n > 0 && s.probs.length > 0);
  if (active.length === 0) return 50;

  const rng = mulberry32(seed);
  const tol = Math.max(1e-9, Math.abs(actualTotal) * 1e-9);
  let below = 0;
  let equal = 0;

  for (let t = 0; t < trials; t++) {
    let simTotal = 0;
    for (let s = 0; s < active.length; s++) {
      const spec = active[s];
      let remN = spec.n;
      let remP = spec.probSum;
      const lastIdx = spec.probs.length - 1;
      for (let j = 0; j < lastIdx; j++) {
        if (remN <= 0) break;
        const pj = spec.probs[j];
        const k = remP > 0 ? sampleBinomial(remN, Math.min(1, pj / remP), rng) : 0;
        simTotal += k * spec.weights[j];
        remN -= k;
        remP -= pj;
      }
      if (remN > 0) simTotal += remN * spec.weights[lastIdx];
    }
    if (simTotal < actualTotal - tol) below += 1;
    else if (Math.abs(simTotal - actualTotal) <= tol) equal += 1;
  }

  return clamp(((below + 0.5 * equal) / trials) * 100, 0.1, 99.9);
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

function normalizeInputToAggregates(input) {
  // Accept pre-aggregated `{ countsByCase, notablePulls }` OR raw `openings[]` array
  if (input && !Array.isArray(input) && input.countsByCase) {
    return {
      countsByCase: input.countsByCase,
      notableByCase: input.notablePulls || {},
    };
  }
  const countsByCase = {};
  const notableByCase = {};
  for (const code of Object.keys(CASE_PROFILES)) {
    countsByCase[code] = { common: 0, uncommon: 0, rare: 0, epic: 0, legendary: 0, mythic: 0 };
    notableByCase[code] = [];
  }
  const list = Array.isArray(input) ? input : [];
  for (const o of list) {
    if (!o || !CASE_PROFILES[o.caseCode]) continue;
    const rar = RARITY_ORDER.includes(o.dropRarity) ? o.dropRarity : 'common';
    countsByCase[o.caseCode][rar] += 1;
    if (RARITY_ORDER.indexOf(rar) >= 2) {
      notableByCase[o.caseCode].push(o);
    }
  }
  for (const code of Object.keys(CASE_PROFILES)) {
    notableByCase[code].sort(
      (a, b) =>
        RARITY_ORDER.indexOf(b.dropRarity) - RARITY_ORDER.indexOf(a.dropRarity) ||
        (Number(b.createdAtMs) || 0) - (Number(a.createdAtMs) || 0)
    );
    notableByCase[code] = notableByCase[code].slice(0, 8);
  }
  return { countsByCase, notableByCase };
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
      generalVerdict = 'No live price';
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
    expectedScrapEV_CC: scrapAllEV_CC,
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

function buildCaseSimSpec(code, n, ev, useCC) {
  const profile = CASE_PROFILES[code];
  const probs = [];
  const weights = [];
  let probSum = 0;
  for (const r of RARITY_ORDER) {
    const p = profile.rates[r] || 0;
    if (p <= 0) continue;
    probs.push(p);
    weights.push(useCC ? ev.perRarityStrategy[r]?.optimalCC || 0 : SCRAPS_AT_100[r] || 0);
    probSum += p;
  }
  return { n, probs, weights, probSum };
}

/**
 * Computes per-case-type & combined luck statistics using Optimal Sell-or-Scrap EV
 * and exact seeded Multinomial Monte Carlo percentiles.
 * Accepts either raw `openings[]` or pre-aggregated `{ countsByCase, notablePulls }`.
 */
export function computeCaseLuckStats(
  input = [],
  {
    enabledCases = null,
    orderbooks = {},
    officialPrices = {},
    itemMarketByRarity = {},
    pricingMode = 'instant',
    mcTrials = 2000,
  } = {}
) {
  const { countsByCase, notableByCase } = normalizeInputToAggregates(input);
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

  const overallTradableSpecs = [];
  const overallScrapSpecs = [];
  const seedParts = [];

  for (const code of Object.keys(CASE_PROFILES)) {
    const profile = CASE_PROFILES[code];
    const ev = computeCaseEV(code, { orderbooks, officialPrices, itemMarketByRarity, pricingMode });
    const rawCounts = countsByCase?.[code] || {};

    const actualByRarity = {};
    const expectedByRarity = {};
    let n = 0;
    let actualScrapsValue = 0;
    let actualOptimalCC = 0;

    for (const r of RARITY_ORDER) {
      const cnt = Math.max(0, Number(rawCounts[r]) || 0);
      actualByRarity[r] = cnt;
      n += cnt;
      actualScrapsValue += cnt * (SCRAPS_AT_100[r] || 0);
      if (profile.tradable) {
        actualOptimalCC += cnt * (ev.perRarityStrategy[r]?.optimalCC || 0);
      }
    }
    for (const r of RARITY_ORDER) {
      expectedByRarity[r] = n * (profile.rates[r] || 0);
    }

    const notablePulls = Array.isArray(notableByCase?.[code]) ? notableByCase[code].slice(0, 8) : [];
    if (activeCodes.includes(code)) {
      for (const p of notablePulls) {
        const rIdx = RARITY_ORDER.indexOf(p.dropRarity);
        if (!bestPull || rIdx > RARITY_ORDER.indexOf(bestPull.dropRarity)) {
          bestPull = p;
        }
      }
      // Fallback bestPull if no notablePulls metadata was passed (pure counts mode)
      if (!bestPull && n > 0) {
        for (let i = RARITY_ORDER.length - 1; i >= 0; i--) {
          const r = RARITY_ORDER[i];
          if (actualByRarity[r] > 0) {
            bestPull = { caseCode: code, dropCode: `${RARITY_LABELS[r]} drop`, dropRarity: r };
            break;
          }
        }
      }
    }

    const expectedScrapsValue = n * ev.expectedScrapsPerCase;
    const expectedOptimalCC = n * (profile.tradable ? ev.optimalOpenEV_CC : 0);

    const useCCMetric = profile.tradable && ev.optimalVarianceCC > 0 && ev.scrapUnitPrice > 0;
    const metricAct = useCCMetric ? actualOptimalCC : actualScrapsValue;
    const metricExp = useCCMetric ? expectedOptimalCC : expectedScrapsValue;
    const metricVar = n * (useCCMetric ? ev.optimalVarianceCC : ev.scrapVariance);
    const metricUnitExp = useCCMetric ? ev.optimalOpenEV_CC : ev.expectedScrapsPerCase;

    const luckRatio = metricExp > 0 ? metricAct / metricExp : 1;
    const zScore = metricVar > 0 ? (metricAct - metricExp) / Math.sqrt(metricVar) : 0;

    const caseSeed = hashSeed(`${code}:${Object.values(actualByRarity).join(',')}`);
    const percentile =
      n > 0
        ? simulateMultinomialPercentile(
            [buildCaseSimSpec(code, n, ev, useCCMetric)],
            metricAct,
            caseSeed,
            mcTrials
          )
        : 50;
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
      luckVerdict = n > 0 ? `${luckMeta.label} (${percentile.toFixed(0)}th)` : 'Open (Untradable)';
      luckVerdictCls = n > 0 ? luckMeta.cls : 'is-steady';
      luckVerdictNote =
        n > 0
          ? `${luckRatio * 100 - 100 >= 0 ? '+' : ''}${(luckRatio * 100 - 100).toFixed(1)}% vs expected`
          : 'Cannot sell on market';
    } else if (n === 0) {
      luckVerdict = 'No openings yet';
      luckVerdictCls = 'is-neutral';
      luckVerdictNote = `Follow general: ${ev.generalVerdict}`;
    } else if (ev.sellCasePrice <= 0 || ev.scrapUnitPrice <= 0) {
      luckVerdict = `${luckMeta.label} (${percentile.toFixed(0)}th)`;
      luckVerdictCls = luckMeta.cls;
      luckVerdictNote = 'Live prices unavailable';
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
      luckVerdictNote = `${sign}${personalAdjustedDiffPct.toFixed(1)}% adj. EV${n < 15 ? ' · small n' : ''}`;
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
      notablePulls,
    };

    if (activeCodes.includes(code)) {
      totalOpened += n;
      totalActualScraps += actualScrapsValue;
      totalExpectedScraps += expectedScrapsValue;
      totalScrapVariance += n * ev.scrapVariance;
      seedParts.push(`${code}:${Object.values(actualByRarity).join(',')}`);
      if (n > 0) overallScrapSpecs.push(buildCaseSimSpec(code, n, ev, false));
      if (profile.tradable) {
        tradableOpened += n;
        totalActualOptimalCC += actualOptimalCC;
        totalExpectedOptimalCC += expectedOptimalCC;
        totalOptimalVarCC += n * ev.optimalVarianceCC;
        if (n > 0) overallTradableSpecs.push(buildCaseSimSpec(code, n, ev, true));
      }
    }
  }

  const onlyUntradable = tradableOpened === 0 || scrapUnitPrice <= 0;
  const overallZ = onlyUntradable
    ? totalScrapVariance > 0
      ? (totalActualScraps - totalExpectedScraps) / Math.sqrt(totalScrapVariance)
      : 0
    : totalOptimalVarCC > 0
      ? (totalActualOptimalCC - totalExpectedOptimalCC) / Math.sqrt(totalOptimalVarCC)
      : 0;
  const overallPercentile =
    totalOpened > 0
      ? simulateMultinomialPercentile(
          onlyUntradable ? overallScrapSpecs : overallTradableSpecs,
          onlyUntradable ? totalActualScraps : totalActualOptimalCC,
          hashSeed(`all:${seedParts.join('|')}`),
          mcTrials
        )
      : 50;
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
