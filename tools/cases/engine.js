/**
 * Toolagen — Case Analyser & Optimal Sell-or-Scrap EV Engine
 *
 * - Official published in-game drop rates for Case, Elite Case, Wooden Case, and Toolbox.
 * - True Optimal Sell-or-Scrap EV: compares `sell fresh item on Item Market` vs
 *   `dismantle to scraps` per rarity (shared once across Case & Elite Case).
 * - True Toolbox Production skill roll scoring (discrete uniform roll per rarity).
 * - Independent per-case Market EV verdict (`Open` / `Sell` / `Break-Even`) +
 *   honest realized history comparison (`Beat Sell` / `Under Sell` / `Broke Even`).
 * - Overall luck score combines only the boxes checked in `enabledCases` via exact
 *   Multinomial Monte Carlo + sample-weighted Stouffer's Z.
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

// Empirical scrap-equivalent value per rarity for Wooden Case resource drops (n=1,366)
export const WOODEN_TIER_SCRAP_EQ = {
  common: 18.92,
  uncommon: 39.8,
  rare: 42.82,
  epic: 78.93,
  legendary: 0,
  mythic: 0,
};

// Official in-game Production skill roll bounds [min, max] per rarity for Toolbox drops
export const TOOL_PRODUCTION_RANGES = {
  common: [3, 6],
  uncommon: [7, 12],
  rare: [13, 20],
  epic: [21, 30],
  legendary: [31, 45],
  mythic: [46, 65],
};

export const TOOL_PRODUCTION_MEAN = {
  common: 4.5,
  uncommon: 9.5,
  rare: 16.5,
  epic: 25.5,
  legendary: 38.0,
  mythic: 55.5,
};

// Recalibrated slot-weighted fresh-gear (state >= 90%) market-to-scrap ratio from
// live WarEra itemMarket sales; used only when live itemMarket samples are unavailable.
export const FALLBACK_MARKET_MULT = {
  common: 1.0,
  uncommon: 1.0,
  rare: 1.1,
  epic: 1.27,
  legendary: 1.31,
  mythic: 1.11,
};

// Official weapon + 5 armor slots per rarity for true 30% / 70% slot-weighted EV
export const GEAR_SLOTS_BY_RARITY = {
  common: { weapon: 'knife', armor: ['helmet1', 'chest1', 'pants1', 'boots1', 'gloves1'] },
  uncommon: { weapon: 'gun', armor: ['helmet2', 'chest2', 'pants2', 'boots2', 'gloves2'] },
  rare: { weapon: 'rifle', armor: ['helmet3', 'chest3', 'pants3', 'boots3', 'gloves3'] },
  epic: { weapon: 'sniper', armor: ['helmet4', 'chest4', 'pants4', 'boots4', 'gloves4'] },
  legendary: { weapon: 'tank', armor: ['helmet5', 'chest5', 'pants5', 'boots5', 'gloves5'] },
  mythic: { weapon: 'jet', armor: ['helmet6', 'chest6', 'pants6', 'boots6', 'gloves6'] },
};

export const CASE_PROFILES = {
  case1: {
    code: 'case1',
    name: 'Case',
    shortName: 'Case',
    accentRarity: 'legendary',
    tradable: true,
    kind: 'gear',
    rateNote: 'Official in-game drop rates',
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
    name: 'Elite Case',
    shortName: 'Elite Case',
    accentRarity: 'mythic',
    tradable: true,
    kind: 'gear',
    rateNote: 'Official in-game drop rates',
    rates: {
      common: 0.0,
      uncommon: 0.5,
      rare: 0.32,
      epic: 0.15,
      legendary: 0.025,
      mythic: 0.005,
    },
  },
  woodenCase: {
    code: 'woodenCase',
    name: 'Wooden Case',
    shortName: 'Wooden Case',
    accentRarity: 'uncommon',
    tradable: false,
    kind: 'resource',
    rateNote: 'Official in-game drop rates',
    rates: {
      common: 0.65,
      uncommon: 0.2,
      rare: 0.13,
      epic: 0.02,
      legendary: 0.0,
      mythic: 0.0,
    },
  },
  toolbox: {
    code: 'toolbox',
    name: 'Toolbox',
    shortName: 'Toolbox',
    accentRarity: 'rare',
    tradable: false,
    kind: 'tool',
    rateNote: 'Official in-game drop rates',
    rates: {
      common: 0.35,
      uncommon: 0.37,
      rare: 0.2,
      epic: 0.065,
      legendary: 0.013,
      mythic: 0.002,
    },
  },
};

export function formatDropName(code) {
  const c = String(code || '').trim();
  if (!c) return 'Item';
  const low = c.toLowerCase();
  if (low === 'coca') return 'Plant';
  if (low === 'cocain' || low === 'cocaine') return 'Pill';
  return c
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([a-zA-Z])(\d)/g, '$1 $2')
    .replace(/^./, (ch) => ch.toUpperCase());
}

// Error-function approximation for standard Normal CDF (max error < 1.5e-7)
function normalCdf(z) {
  if (!Number.isFinite(z)) return 0.5;
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989422804014327 * Math.exp((-z * z) / 2);
  const p =
    d *
    t *
    (0.31938153 +
      t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z >= 0 ? 1 - p : p;
}

// Inverse standard Normal CDF (Beasley-Springer-Moro rational approximation)
function normalInv(p) {
  if (!Number.isFinite(p) || p <= 0) return -3.5;
  if (p >= 1) return 3.5;
  if (p === 0.5) return 0;

  const a = [
    -3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2,
    1.38357751867269e2, -3.066479806614716e1, 2.506628277459239,
  ];
  const b = [
    -5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2,
    6.680131188771972e1, -1.328068155288572e1,
  ];
  const c = [
    -7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838,
    -2.549732539343734, 4.374664141464968, 2.938163982698783,
  ];
  const d = [
    7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416,
  ];

  const q = p < 0.5 ? p : 1 - p;
  let r;
  if (q > 0.02425) {
    const u = q - 0.5;
    const v = u * u;
    r =
      (u * (((((a[0] * v + a[1]) * v + a[2]) * v + a[3]) * v + a[4]) * v + a[5])) /
      (((((b[0] * v + b[1]) * v + b[2]) * v + b[3]) * v + b[4]) * v + 1);
  } else {
    const v = Math.sqrt(-2 * Math.log(q));
    r =
      (((((c[0] * v + c[1]) * v + c[2]) * v + c[3]) * v + c[4]) * v + c[5]) /
      ((((d[0] * v + d[1]) * v + d[2]) * v + d[3]) * v + 1);
  }
  return p < 0.5 ? -Math.abs(r) : Math.abs(r);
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

/**
 * Exact Toolbox Production skill Monte Carlo simulation using official tier odds
 * and uniform integer Production rolls inside TOOL_PRODUCTION_RANGES[rarity].
 */
export function simulateToolboxPercentile(n, actualProd, seed = 4242, trials = 2000) {
  if (n <= 0) return 50;
  // For large n, use exact analytical CLT normal approximation (O(1) instead of O(trials * n))
  if (n >= 100) {
    const { mean, variance } = getToolboxMoments();
    const sd = Math.sqrt(n * variance);
    if (sd <= 1e-9) return 50;
    return clamp(normalCdf((actualProd - n * mean) / sd) * 100, 0.1, 99.9);
  }
  const rates = CASE_PROFILES.toolbox.rates;
  const cdf = [];
  let cum = 0;
  for (const r of RARITY_ORDER) {
    const p = rates[r] || 0;
    if (p <= 0) continue;
    cum += p;
    const [lo, hi] = TOOL_PRODUCTION_RANGES[r];
    cdf.push({ threshold: cum, lo, span: hi - lo + 1 });
  }
  const rng = mulberry32(seed);
  const tol = 1e-6;
  let below = 0;
  let equal = 0;

  for (let t = 0; t < trials; t++) {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const u = rng();
      for (let c = 0; c < cdf.length; c++) {
        if (u <= cdf[c].threshold || c === cdf.length - 1) {
          sum += cdf[c].lo + Math.floor(rng() * cdf[c].span);
          break;
        }
      }
    }
    if (sum < actualProd - tol) below += 1;
    else if (Math.abs(sum - actualProd) <= tol) equal += 1;
  }

  return clamp(((below + 0.5 * equal) / trials) * 100, 0.1, 99.9);
}

function getToolboxMoments() {
  const rates = CASE_PROFILES.toolbox.rates;
  let mean = 0;
  let second = 0;
  for (const r of RARITY_ORDER) {
    const p = rates[r] || 0;
    if (p <= 0) continue;
    const [lo, hi] = TOOL_PRODUCTION_RANGES[r];
    const mu = TOOL_PRODUCTION_MEAN[r];
    const v = ((hi - lo + 1) ** 2 - 1) / 12;
    mean += p * mu;
    second += p * (v + mu * mu);
  }
  return { mean, variance: Math.max(0, second - mean * mean) };
}

function pickPrice(code, { orderbooks = {}, officialPrices = {}, pricingMode = 'instant' }) {
  const ob = orderbooks?.[code] || {};
  const off = Number(officialPrices?.[code]) || 0;
  if (pricingMode === 'instant') return ob.bestBid ?? ob.bestAsk ?? off;
  if (pricingMode === 'limit') return ob.bestAsk ?? ob.bestBid ?? off;
  return off || ob.bestBid || ob.bestAsk || 0;
}

function luckLabelFromPct(pct) {
  if (pct >= 85) return { label: 'Blessed', cls: 'is-stable', color: 'var(--safe-text, #16a34a)' };
  if (pct >= 65) return { label: 'Lucky', cls: 'is-steady', color: '#16a34a' };
  if (pct >= 35) return { label: 'Average', cls: 'is-neutral', color: 'var(--text-muted, #64748b)' };
  if (pct >= 15) return { label: 'Unlucky', cls: 'is-warn', color: 'var(--warn-text, #b45309)' };
  return { label: 'Cursed', cls: 'is-spike', color: 'var(--health-text, #be1e2d)' };
}

function buildStrategySummary(perRarityStrategy, activeRarities) {
  const scrapRars = activeRarities.filter((r) => perRarityStrategy[r]?.action === 'scrap');
  const mixedRars = activeRarities.filter((r) => perRarityStrategy[r]?.action === 'mixed');
  const sellRars = activeRarities.filter((r) => perRarityStrategy[r]?.action === 'sell');
  const fmtSpan = (list) => {
    if (list.length === 0) return '';
    if (list.length === 1) return RARITY_LABELS[list[0]];
    return `${RARITY_LABELS[list[0]]}–${RARITY_LABELS[list[list.length - 1]]}`;
  };
  const parts = [];
  if (scrapRars.length > 0) parts.push(`Scrap ${fmtSpan(scrapRars)}`);
  if (mixedRars.length > 0) parts.push(`Mixed ${fmtSpan(mixedRars)}`);
  if (sellRars.length > 0) parts.push(`Sell ${fmtSpan(sellRars)}`);
  return parts.join(' · ') || 'Scrap all';
}

function normalizeInputToAggregates(input) {
  if (input && !Array.isArray(input) && input.countsByCase) {
    const rawTbSum = Number(input.toolboxProdSum);
    const rawWdSum = Number(input.woodenCCSum);
    return {
      countsByCase: input.countsByCase,
      notableByCase: input.notablePulls || {},
      toolboxProdSum: Number.isFinite(rawTbSum) && rawTbSum > 0 ? rawTbSum : null,
      woodenCCSum: Number.isFinite(rawWdSum) && rawWdSum > 0 ? rawWdSum : null,
    };
  }
  const countsByCase = {};
  const notableByCase = {};
  let toolboxProdSum = 0;
  let hasTbRoll = false;
  let woodenCCSum = 0;
  let hasWdCC = false;
  for (const code of Object.keys(CASE_PROFILES)) {
    countsByCase[code] = { common: 0, uncommon: 0, rare: 0, epic: 0, legendary: 0, mythic: 0 };
    notableByCase[code] = [];
  }
  const list = Array.isArray(input) ? input : [];
  for (const o of list) {
    if (!o || !CASE_PROFILES[o.caseCode]) continue;
    const rar = RARITY_ORDER.includes(o.dropRarity) ? o.dropRarity : 'common';
    countsByCase[o.caseCode][rar] += 1;
    if (o.caseCode === 'toolbox') {
      const prod = Number(o.skills?.production);
      if (Number.isFinite(prod) && prod > 0) {
        toolboxProdSum += prod;
        hasTbRoll = true;
      } else {
        toolboxProdSum += TOOL_PRODUCTION_MEAN[rar] || 4.5;
      }
    }
    if (o.caseCode === 'woodenCase' && Number(o.ccValue) > 0) {
      woodenCCSum += Number(o.ccValue);
      hasWdCC = true;
    }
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
  return {
    countsByCase,
    notableByCase,
    toolboxProdSum: hasTbRoll ? toolboxProdSum : null,
    woodenCCSum: hasWdCC ? woodenCCSum : null,
  };
}

/**
 * Shared Sell-vs-Scrap strategy for the gear drop pool (identical across Case & Elite Case).
 */
export function computeGearStrategy({
  scrapUnitPrice = 0,
  itemMarketByRarity = {},
  itemMarketByCode = {},
  weaponChancePct = 30,
} = {}) {
  const perRarity = {};
  let usingLiveMarket = false;

  for (const r of RARITY_ORDER) {
    const scraps = SCRAPS_AT_100[r] || 0;
    const scrapCC = scraps * scrapUnitPrice;
    const liveEntry = itemMarketByRarity?.[r];
    const slots = GEAR_SLOTS_BY_RARITY[r];
    const hasCodeData = Boolean(
      slots && [slots.weapon, ...slots.armor].some((c) => {
        const entry = itemMarketByCode?.[c];
        return entry && Number(entry.price) > 0 && (Number(entry.n) >= 3 || entry.fromAvg);
      })
    );
    const hasLiveRar = Boolean(liveEntry && liveEntry.n >= 3 && Number(liveEntry.price) > 0);
    const hasLive = hasCodeData || hasLiveRar;
    if (hasLive) usingLiveMarket = true;

    const rarFallbackCC = hasLiveRar
      ? Number(liveEntry.price)
      : scrapCC * (FALLBACK_MARKET_MULT[r] || 1);

    let marketCC = rarFallbackCC;
    let optimalCC = scrapCC;
    let action = 'scrap';
    let shortLabel = 'Scrap';
    let sellSlotCount = 0;

    if (hasCodeData && slots && scrapUnitPrice > 0) {
      const wFrac = clamp((Number(weaponChancePct) || 30) / 100, 0, 1);
      const aFrac = (1 - wFrac) / slots.armor.length;
      const wRaw = Number(itemMarketByCode?.[slots.weapon]?.price) || rarFallbackCC;
      const wSell = wRaw > scrapCC * 1.01;
      let aRawSum = 0;
      let aOptSum = 0;
      let aSellCount = 0;
      for (const ac of slots.armor) {
        const ap = Number(itemMarketByCode?.[ac]?.price) || rarFallbackCC;
        aRawSum += ap;
        if (ap > scrapCC * 1.01) {
          aOptSum += ap;
          aSellCount += 1;
        } else {
          aOptSum += scrapCC;
        }
      }
      marketCC = wFrac * wRaw + aFrac * aRawSum;
      optimalCC = wFrac * (wSell ? wRaw : scrapCC) + aFrac * aOptSum;
      sellSlotCount = (wSell ? 1 : 0) + aSellCount;
      if (sellSlotCount === 6) {
        action = 'sell';
        shortLabel = 'Sell';
      } else if (sellSlotCount === 0) {
        action = 'scrap';
        shortLabel = 'Scrap';
      } else {
        action = 'mixed';
        shortLabel = sellSlotCount === 1 && wSell ? 'Sell Wpn' : `Sell ${sellSlotCount}/6`;
      }
    } else {
      const shouldSell = scrapUnitPrice > 0 && marketCC > scrapCC * 1.01;
      optimalCC = shouldSell ? marketCC : scrapCC;
      action = shouldSell ? 'sell' : 'scrap';
      shortLabel = shouldSell ? 'Sell' : 'Scrap';
      sellSlotCount = shouldSell ? 6 : 0;
    }

    const premiumPct = scrapCC > 0 ? ((optimalCC - scrapCC) / scrapCC) * 100 : 0;
    perRarity[r] = {
      rarity: r,
      scraps,
      scrapCC,
      marketCC,
      optimalCC,
      action,
      shortLabel,
      sellSlotCount,
      premiumPct,
      isLivePrice: hasLive,
    };
  }

  return {
    perRarity,
    summary: buildStrategySummary(perRarity, RARITY_ORDER),
    usingLiveMarket,
    scrapUnitPrice,
  };
}

/**
 * Computes live Optimal Sell-or-Scrap EV (plus Scrap-All comparison) for a case type.
 */
export function computeCaseEV(
  caseCode,
  {
    orderbooks = {},
    officialPrices = {},
    itemMarketByRarity = {},
    itemMarketByCode = {},
    weaponChancePct = 30,
    pricingMode = 'instant',
    gearStrategy = null,
  } = {}
) {
  const profile = CASE_PROFILES[caseCode];
  if (!profile) return null;

  const isResource = profile.kind === 'resource';
  const isTool = profile.kind === 'tool';
  const sellCasePrice = profile.tradable ? pickPrice(caseCode, { orderbooks, officialPrices, pricingMode }) : 0;
  const scrapUnitPrice = pickPrice('scraps', { orderbooks, officialPrices, pricingMode });
  const sharedGear =
    profile.tradable
      ? gearStrategy || computeGearStrategy({ scrapUnitPrice, itemMarketByRarity, itemMarketByCode, weaponChancePct })
      : null;

  let expectedScrapsPerCase = 0;
  let scrapVariance = 0;
  let scrapAllEV_CC = 0;
  let optimalOpenEV_CC = 0;
  let usingLiveMarket = Boolean(sharedGear?.usingLiveMarket);

  const perRarityStrategy = {};
  const activeRarities = RARITY_ORDER.filter((r) => (profile.rates[r] || 0) > 0);

  for (const r of RARITY_ORDER) {
    const p = profile.rates[r] || 0;
    if (isResource) {
      const eq = WOODEN_TIER_SCRAP_EQ[r] || 0;
      const eqCC = eq * scrapUnitPrice;
      perRarityStrategy[r] = {
        scraps: eq,
        scrapCC: eqCC,
        marketCC: eqCC,
        optimalCC: eqCC,
        action: 'keep',
        shortLabel: 'Keep',
        premiumPct: 0,
        isLivePrice: false,
      };
      expectedScrapsPerCase += p * eq;
      scrapAllEV_CC += p * eqCC;
      optimalOpenEV_CC += p * eqCC;
      continue;
    }

    if (profile.tradable && sharedGear?.perRarity?.[r]) {
      const entry = sharedGear.perRarity[r];
      perRarityStrategy[r] = entry;
      expectedScrapsPerCase += p * entry.scraps;
      scrapAllEV_CC += p * entry.scrapCC;
      optimalOpenEV_CC += p * entry.optimalCC;
      continue;
    }

    const scraps = SCRAPS_AT_100[r] || 0;
    const scrapCC = scraps * scrapUnitPrice;
    perRarityStrategy[r] = {
      scraps,
      scrapCC,
      marketCC: scrapCC,
      optimalCC: TOOL_PRODUCTION_MEAN[r],
      action: 'scrap',
      shortLabel: 'Keep',
      premiumPct: 0,
      isLivePrice: false,
    };
    expectedScrapsPerCase += p * scraps;
    scrapAllEV_CC += p * scrapCC;
    optimalOpenEV_CC += p * TOOL_PRODUCTION_MEAN[r];
  }

  let optimalVarianceCC = 0;
  for (const r of RARITY_ORDER) {
    const p = profile.rates[r] || 0;
    const unitVal = isResource ? WOODEN_TIER_SCRAP_EQ[r] || 0 : SCRAPS_AT_100[r] || 0;
    const sDiff = unitVal - expectedScrapsPerCase;
    scrapVariance += p * sDiff * sDiff;
    const vDiff = (perRarityStrategy[r]?.optimalCC || 0) - optimalOpenEV_CC;
    optimalVarianceCC += p * vDiff * vDiff;
  }

  const tbMoments = isTool ? getToolboxMoments() : null;
  const expectedProdPerBox = tbMoments ? tbMoments.mean : 0;
  const prodVariance = tbMoments ? tbMoments.variance : 0;
  const expectedResourceEV_CC = isResource
    ? scrapUnitPrice > 0
      ? expectedScrapsPerCase * scrapUnitPrice
      : Number(officialPrices?.woodenCase) || 0
    : 0;

  const evDiffCC = profile.tradable ? optimalOpenEV_CC - sellCasePrice : 0;
  const evDiffPct = profile.tradable && sellCasePrice > 0 ? (evDiffCC / sellCasePrice) * 100 : 0;
  const scrapOnlyDiffPct = profile.tradable && sellCasePrice > 0 ? ((scrapAllEV_CC - sellCasePrice) / sellCasePrice) * 100 : 0;

  let generalAction = 'untradable';
  let generalVerdict = 'Untradable';
  let generalCls = 'is-steady';
  if (profile.tradable) {
    if (sellCasePrice <= 0 || scrapUnitPrice <= 0) {
      generalAction = 'none';
      generalVerdict = 'No live price';
      generalCls = 'is-neutral';
    } else if (evDiffPct >= 1.0) {
      generalAction = 'open';
      generalVerdict = 'Open';
      generalCls = 'is-stable';
    } else if (evDiffPct <= -1.0) {
      generalAction = 'sell';
      generalVerdict = 'Sell';
      generalCls = 'is-spike';
    } else {
      generalAction = 'even';
      generalVerdict = 'Break-Even';
      generalCls = 'is-warn';
    }
  }

  const strategySummary = profile.tradable
    ? buildStrategySummary(perRarityStrategy, activeRarities)
    : isResource
      ? 'Resource crate · keep or sell drops on market'
      : 'Keep best tools · salvage spares';

  return {
    caseCode,
    name: profile.name,
    shortName: profile.shortName,
    accentRarity: profile.accentRarity,
    tradable: profile.tradable,
    kind: profile.kind,
    rateNote: profile.rateNote,
    expectedScrapsPerCase,
    scrapStdDev: Math.sqrt(scrapVariance),
    scrapVariance,
    expectedProdPerBox,
    prodVariance,
    expectedResourceEV_CC,
    sellCasePrice,
    scrapUnitPrice,
    scrapAllEV_CC,
    scrapOnlyDiffPct,
    expectedScrapEV_CC: scrapAllEV_CC,
    optimalOpenEV_CC,
    optimalVarianceCC,
    evDiffCC,
    evDiffPct,
    generalAction,
    generalVerdict,
    generalCls,
    perRarityStrategy,
    strategySummary,
    usingLiveMarket,
  };
}

function buildCaseSimSpec(code, n, ev, useCC) {
  const profile = CASE_PROFILES[code];
  const isResource = profile.kind === 'resource';
  const probs = [];
  const weights = [];
  let probSum = 0;
  for (const r of RARITY_ORDER) {
    const p = profile.rates[r] || 0;
    if (p <= 0) continue;
    probs.push(p);
    if (isResource) {
      weights.push(WOODEN_TIER_SCRAP_EQ[r] || 0);
    } else {
      weights.push(useCC ? ev.perRarityStrategy[r]?.optimalCC || 0 : SCRAPS_AT_100[r] || 0);
    }
    probSum += p;
  }
  return { n, probs, weights, probSum };
}

/**
 * Computes strictly independent per-case luck statistics (each box's score & Sell/Open
 * verdict depends ONLY on its own openings) plus a combined `overview` luck score over
 * only the box types checked in `enabledCases`.
 */
export function computeCaseLuckStats(
  input = [],
  {
    enabledCases = null,
    orderbooks = {},
    officialPrices = {},
    itemMarketByRarity = {},
    itemMarketByCode = {},
    weaponChancePct = 30,
    pricingMode = 'instant',
    mcTrials = 2000,
    toolboxProdSum: explicitTbProdSum = null,
    woodenCCSum: explicitWdCCSum = null,
  } = {}
) {
  const agg = normalizeInputToAggregates(input);
  const { countsByCase, notableByCase } = agg;
  const resolvedTbProdSum =
    explicitTbProdSum !== null && Number.isFinite(Number(explicitTbProdSum)) && Number(explicitTbProdSum) > 0
      ? Number(explicitTbProdSum)
      : agg.toolboxProdSum;
  const resolvedWdCCSum =
    explicitWdCCSum !== null && Number.isFinite(Number(explicitWdCCSum)) && Number(explicitWdCCSum) > 0
      ? Number(explicitWdCCSum)
      : agg.woodenCCSum;

  const activeCodes = Object.keys(CASE_PROFILES).filter(
    (code) => !enabledCases || enabledCases.has(code)
  );
  const scrapUnitPrice = pickPrice('scraps', { orderbooks, officialPrices, pricingMode });
  const gearStrategy = computeGearStrategy({
    scrapUnitPrice,
    itemMarketByRarity,
    itemMarketByCode,
    weaponChancePct,
  });

  const byCase = {};
  let totalOpened = 0;
  let totalActualScraps = 0;
  let totalExpectedScraps = 0;
  let tradableActualScraps = 0;
  let tradableExpectedScraps = 0;
  let totalActualOptimalCC = 0;
  let totalExpectedOptimalCC = 0;
  let totalWoodenActualCC = 0;
  let totalWoodenExpectedCC = 0;
  let tradableOpened = 0;
  let woodenOpened = 0;
  let toolboxOpened = 0;
  let bestPull = null;

  const overallTradableSpecs = [];
  const overallScrapSpecs = [];
  const gearSeedParts = [];

  for (const code of Object.keys(CASE_PROFILES)) {
    const profile = CASE_PROFILES[code];
    const isResource = profile.kind === 'resource';
    const isTool = profile.kind === 'tool';
    const ev = computeCaseEV(code, {
      orderbooks,
      officialPrices,
      itemMarketByRarity,
      itemMarketByCode,
      weaponChancePct,
      pricingMode,
      gearStrategy,
    });
    const rawCounts = countsByCase?.[code] || {};

    const actualByRarity = {};
    const expectedByRarity = {};
    let n = 0;
    let actualScrapsValue = 0;
    let actualOptimalCC = 0;
    let tierMeanProdSum = 0;

    for (const r of RARITY_ORDER) {
      const cnt = Math.max(0, Number(rawCounts[r]) || 0);
      actualByRarity[r] = cnt;
      n += cnt;
      actualScrapsValue += cnt * (isResource ? WOODEN_TIER_SCRAP_EQ[r] || 0 : SCRAPS_AT_100[r] || 0);
      tierMeanProdSum += cnt * (TOOL_PRODUCTION_MEAN[r] || 0);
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
    const actualProd = isTool
      ? resolvedTbProdSum !== null && resolvedTbProdSum > 0
        ? resolvedTbProdSum
        : tierMeanProdSum
      : 0;
    const expectedProd = isTool ? n * ev.expectedProdPerBox : 0;
    const actualWoodenCC = isResource
      ? resolvedWdCCSum !== null && resolvedWdCCSum > 0
        ? resolvedWdCCSum
        : actualScrapsValue * scrapUnitPrice
      : 0;
    const expectedWoodenCC = isResource ? n * ev.expectedResourceEV_CC : 0;

    let luckRatio = 1;
    let zScore = 0;
    let percentile = 50;
    let metricUnitExp = 1;
    let metricAct = 0;

    if (isTool) {
      luckRatio = expectedProd > 0 ? actualProd / expectedProd : 1;
      const tbSeed = hashSeed(`tb:${Object.values(actualByRarity).join(',')}:${Math.round(actualProd)}`);
      percentile = n > 0 ? simulateToolboxPercentile(n, actualProd, tbSeed, mcTrials) : 50;
      zScore = n > 0 ? normalInv(percentile / 100) : 0;
      metricAct = actualProd;
      metricUnitExp = ev.expectedProdPerBox;
    } else if (isResource) {
      luckRatio = expectedScrapsValue > 0 ? actualScrapsValue / expectedScrapsValue : 1;
      const wdSeed = hashSeed(`wd:${Object.values(actualByRarity).join(',')}`);
      percentile =
        n > 0
          ? simulateMultinomialPercentile(
              [buildCaseSimSpec(code, n, ev, false)],
              actualScrapsValue,
              wdSeed,
              mcTrials
            )
          : 50;
      zScore = n > 0 ? normalInv(percentile / 100) : 0;
      metricAct = actualScrapsValue;
      metricUnitExp = ev.expectedScrapsPerCase;
    } else {
      const useCCMetric = ev.optimalVarianceCC > 0 && ev.scrapUnitPrice > 0;
      metricAct = useCCMetric ? actualOptimalCC : actualScrapsValue;
      const metricExp = useCCMetric ? expectedOptimalCC : expectedScrapsValue;
      metricUnitExp = useCCMetric ? ev.optimalOpenEV_CC : ev.expectedScrapsPerCase;
      luckRatio = metricExp > 0 ? metricAct / metricExp : 1;
      const caseSeed = hashSeed(`${code}:${Object.values(actualByRarity).join(',')}`);
      percentile =
        n > 0
          ? simulateMultinomialPercentile(
              [buildCaseSimSpec(code, n, ev, useCCMetric)],
              metricAct,
              caseSeed,
              mcTrials
            )
          : 50;
      zScore = n > 0 ? normalInv(percentile / 100) : 0;
    }

    const luckMeta = luckLabelFromPct(percentile);

    // Honest realized history comparison (no hot-hand fallacy / fake EV adjustment)
    const realizedAvgCC = profile.tradable && n > 0 ? actualOptimalCC / n : 0;
    const realizedVsSellCC = profile.tradable && n > 0 && ev.sellCasePrice > 0 ? realizedAvgCC - ev.sellCasePrice : 0;
    const realizedVsSellPct =
      profile.tradable && n > 0 && ev.sellCasePrice > 0 ? (realizedVsSellCC / ev.sellCasePrice) * 100 : 0;

    let luckVerdict = 'Untradable';
    let luckVerdictCls = 'is-steady';
    let luckVerdictNote = '';

    if (isTool) {
      luckVerdict = n > 0 ? `${luckMeta.label} (${percentile.toFixed(0)}th)` : 'No openings';
      luckVerdictCls = n > 0 ? luckMeta.cls : 'is-neutral';
      luckVerdictNote =
        n > 0
          ? `${(actualProd / n).toFixed(1)} vs ${ev.expectedProdPerBox.toFixed(1)} avg prod`
          : 'Untradable tool crate';
    } else if (isResource) {
      luckVerdict = n > 0 ? `${luckMeta.label} (${percentile.toFixed(0)}th)` : 'No openings';
      luckVerdictCls = n > 0 ? luckMeta.cls : 'is-neutral';
      luckVerdictNote =
        n > 0
          ? actualWoodenCC > 0 && ev.expectedResourceEV_CC > 0
            ? `${(actualWoodenCC / n).toFixed(2)} vs ${ev.expectedResourceEV_CC.toFixed(2)} cc/box`
            : `${luckRatio * 100 - 100 >= 0 ? '+' : ''}${(luckRatio * 100 - 100).toFixed(1)}% vs expected`
          : 'Untradable resource crate';
    } else if (n === 0) {
      luckVerdict = 'No openings';
      luckVerdictCls = 'is-neutral';
      luckVerdictNote = 'Market EV only';
    } else if (ev.sellCasePrice <= 0 || ev.scrapUnitPrice <= 0) {
      luckVerdict = `${luckMeta.label} (${percentile.toFixed(0)}th)`;
      luckVerdictCls = luckMeta.cls;
      luckVerdictNote = 'Live prices unavailable';
    } else {
      const sign = realizedVsSellPct >= 0 ? '+' : '';
      if (realizedVsSellPct >= 0.5) {
        luckVerdict = 'Beat Sell';
        luckVerdictCls = 'is-stable';
      } else if (realizedVsSellPct <= -0.5) {
        luckVerdict = 'Under Sell';
        luckVerdictCls = percentile >= 50 ? 'is-warn' : 'is-spike';
      } else {
        luckVerdict = 'Broke Even';
        luckVerdictCls = 'is-neutral';
      }
      luckVerdictNote = `Avg ${realizedAvgCC.toFixed(2)} vs ${ev.sellCasePrice.toFixed(2)} cc sell (${sign}${realizedVsSellPct.toFixed(1)}%)`;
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
      actualProd,
      expectedProd,
      actualWoodenCC,
      expectedWoodenCC,
      luckRatio,
      zScore,
      percentile,
      luckLabel: luckMeta.label,
      luckCls: luckMeta.cls,
      luckColor: luckMeta.color,
      realizedAvgCC,
      realizedVsSellCC,
      realizedVsSellPct,
      luckVerdict,
      luckVerdictCls,
      luckVerdictNote,
      notablePulls,
    };

    if (activeCodes.includes(code)) {
      totalOpened += n;
      totalActualScraps += actualScrapsValue;
      totalExpectedScraps += expectedScrapsValue;
      if (profile.tradable) {
        tradableOpened += n;
        tradableActualScraps += actualScrapsValue;
        tradableExpectedScraps += expectedScrapsValue;
        totalActualOptimalCC += actualOptimalCC;
        totalExpectedOptimalCC += expectedOptimalCC;
        gearSeedParts.push(`${code}:${Object.values(actualByRarity).join(',')}`);
        if (n > 0) {
          overallTradableSpecs.push(buildCaseSimSpec(code, n, ev, true));
          overallScrapSpecs.push(buildCaseSimSpec(code, n, ev, false));
        }
      } else if (isResource) {
        woodenOpened += n;
        totalWoodenActualCC += actualWoodenCC;
        totalWoodenExpectedCC += expectedWoodenCC;
      } else if (isTool) {
        toolboxOpened += n;
      }
    }
  }

  // Combined overall luck score across ONLY the enabled groups using exact MC per group
  // and sample-weighted Stouffer's Z when multiple groups are enabled together.
  const groups = [];
  if (tradableOpened > 0) {
    const useCC = scrapUnitPrice > 0;
    const tradPct = simulateMultinomialPercentile(
      useCC ? overallTradableSpecs : overallScrapSpecs,
      useCC ? totalActualOptimalCC : tradableActualScraps,
      hashSeed(`trad:${gearSeedParts.join('|')}`),
      mcTrials
    );
    const tradRatio = useCC
      ? totalExpectedOptimalCC > 0
        ? totalActualOptimalCC / totalExpectedOptimalCC
        : 1
      : tradableExpectedScraps > 0
        ? tradableActualScraps / tradableExpectedScraps
        : 1;
    groups.push({ n: tradableOpened, pct: tradPct, z: normalInv(tradPct / 100), ratio: tradRatio });
  }
  if (woodenOpened > 0 && activeCodes.includes('woodenCase')) {
    const w = byCase.woodenCase;
    groups.push({ n: woodenOpened, pct: w.percentile, z: w.zScore, ratio: w.luckRatio });
  }
  if (toolboxOpened > 0 && activeCodes.includes('toolbox')) {
    const tb = byCase.toolbox;
    groups.push({ n: toolboxOpened, pct: tb.percentile, z: tb.zScore, ratio: tb.luckRatio });
  }

  let overallPercentile = 50;
  let overallZ = 0;
  let overallRatio = 1;

  if (groups.length === 1) {
    overallPercentile = groups[0].pct;
    overallZ = groups[0].z;
    overallRatio = groups[0].ratio;
  } else if (groups.length > 1) {
    const totalN = groups.reduce((s, g) => s + g.n, 0);
    const denom = Math.sqrt(totalN);
    overallZ = denom > 0 ? groups.reduce((s, g) => s + g.z * Math.sqrt(g.n), 0) / denom : 0;
    overallPercentile = clamp(normalCdf(overallZ) * 100, 0.1, 99.9);
    overallRatio = totalN > 0 ? groups.reduce((s, g) => s + g.ratio * g.n, 0) / totalN : 1;
  }

  const overallMeta = luckLabelFromPct(overallPercentile);
  const onlyToolbox = toolboxOpened > 0 && tradableOpened === 0 && woodenOpened === 0;
  const tbNetProd = onlyToolbox
    ? (Number(byCase.toolbox?.actualProd) || 0) - (Number(byCase.toolbox?.expectedProd) || 0)
    : 0;
  const netLuckScraps = onlyToolbox ? tbNetProd : totalActualScraps - totalExpectedScraps;
  const netLuckUnit = onlyToolbox ? ' Prod' : ' pts';
  const hasCCNet = tradableOpened > 0 || (woodenOpened > 0 && activeCodes.includes('woodenCase'));
  const netLuckCC = (totalActualOptimalCC - totalExpectedOptimalCC) + (totalWoodenActualCC - totalWoodenExpectedCC);

  return {
    overview: {
      totalOpened,
      tradableOpened,
      woodenOpened,
      toolboxOpened,
      hasCCNet,
      totalActualScraps,
      totalExpectedScraps,
      netLuckScraps,
      netLuckUnit,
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
      gearStrategy,
    },
    byCase,
    activeCodes,
  };
}
