/**
 * Toolagen — Company Optimizer v2.0 Joint Engine
 *
 * Simultaneously optimizes:
 *  1. Company item spread (what each company produces, accounting for the 5 cc
 *     switch fee, live orderbook prices, price stability / spike risk, region
 *     deposits, Automated Engine passive output, and employee traits).
 *  2. Employee placement (direct moves, 2-way swaps, and 3-way rotations with
 *     direct-to-final decomposition so NO employee is ever moved twice).
 *  3. Universal Hammer assignment (exact Maximum Weight Bipartite Matching via
 *     Kuhn-Munkres / Hungarian algorithm evaluated at each employee's FINAL
 *     company & item).
 */

const PROD_DIVISOR = 4;
const ANCHOR_THRESHOLD = 30;
const MAX_SPEC_PCT = 20;
const HABIT_PENALTY_PCT = 30;
const HABIT_PENALTY_DAYS = 3;
const HANDY_BONUS_PCT = 40;
const IMPROVISER_BARE_PCT = 25;
const MAX_EMP_ROUNDS = 24;
const MAX_OUTER_PASSES = 6;

export const HAMMER_TIERS = [
  { key: 'common', label: 'Common', typicalPct: 5, range: '3–6%' },
  { key: 'uncommon', label: 'Uncommon', typicalPct: 10, range: '7–12%' },
  { key: 'rare', label: 'Rare', typicalPct: 18, range: '13–22%' },
  { key: 'epic', label: 'Epic', typicalPct: 29, range: '23–35%' },
  { key: 'legendary', label: 'Legendary', typicalPct: 43, range: '36–50%' },
  { key: 'mythic', label: 'Mythic', typicalPct: 58, range: '51–65%' },
];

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
};

export const TRAIT_NAMES = {
  handy: 'Handy',
  improviser: 'Improviser',
  nationalist: 'Nationalist',
  xenophobe: 'Xenophobe',
  cosmopolitan: 'Cosmopolitan',
  loner: 'Loner',
  sociable: 'Sociable',
  comic: 'Comic',
  mentor: 'Mentor',
  foreman: 'Foreman',
  rival: 'Rival',
  primaDonna: 'Prima Donna',
  bully: 'Bully',
  envious: 'Envious',
  oldFriends: 'Old Friends',
  nemesis: 'Nemesis',
  sweethearts: 'Sweethearts',
  girlPower: 'Girl Power',
  bandOfBrothers: 'Band of Brothers',
  manHater: 'Misandrist',
  misogynist: 'Misogynist',
  specialist: 'Specialist',
  craftsman: 'Craftsman',
  laborer: 'Laborer',
  quickStudy: 'Quick Study',
  stockpiler: 'Stockpiler',
  talksToMachines: 'Talks to Machines',
  claustrophobe: 'Claustrophobe',
  earlyBloomer: 'Early Bloomer',
  veteran: 'Veteran',
  creatureOfHabit: 'Creature of Habit',
  diamondInTheRough: 'Diamond in the Rough',
  burnout: 'Burnout',
  lateBloomer: 'Late Bloomer',
  wornOut: 'Worn Out',
  patriot: 'Patriot',
  homesick: 'Homesick',
  expat: 'Expat',
  taxShy: 'Tax-shy',
  statist: 'Statist',
  greedy: 'Greedy',
  modest: 'Modest',
  climber: 'Climber',
  loyal: 'Loyal',
  flightRisk: 'Flight Risk',
  anchor: 'Anchor',
  gambler: 'Gambler',
  scavenger: 'Scavenger',
  salvager: 'Salvager',
  luckyCharm: 'Lucky Charm',
  jinx: 'Jinx',
  recruiter: 'Recruiter',
  trainer: 'Trainer',
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function formatItemLabel(code) {
  if (ITEM_LABELS[code]) return ITEM_LABELS[code];
  return String(code || '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/^./, (c) => c.toUpperCase());
}

export function hasTrait(emp, code) {
  return Array.isArray(emp?.traits) && emp.traits.some((t) => (typeof t === 'string' ? t : t?.code) === code);
}

export function getTraitArg(emp, code) {
  if (!Array.isArray(emp?.traits)) return null;
  const hit = emp.traits.find((t) => typeof t === 'object' && t?.code === code);
  return hit ? hit.arg : null;
}

export function formatTraitLabel(t) {
  const code = typeof t === 'string' ? t : t?.code || '';
  const name = TRAIT_NAMES[code] || code;
  if (code === 'specialist' && typeof t === 'object' && t?.arg) {
    return `${name} (${formatItemLabel(t.arg)})`;
  }
  return name;
}

export function isWorkingTool(tool) {
  if (!tool || tool.isBroken) return false;
  return (Number(tool.bonusPct) || 0) > 0;
}

/**
 * Builds live orderbook + stability-adjusted economics for every producible item.
 * Always keeps BOTH `realCcPerPP` (truthful market profit) and `effectiveCcPerPP`
 * (stability-discounted score used during optimization so we don't chase spikes).
 */
export function buildItemEconomics({
  producibleCodes = [],
  gameItems = {},
  officialPrices = {},
  orderbooksByCode = {},
  sharedHistoryByCode = {},
  localHistoryByCode = {},
  pricingMode = 'instant', // 'instant' | 'limit' | 'mid' | 'official'
  stabilityMode = 'balanced', // 'conservative' | 'balanced' | 'aggressive'
}) {
  const snapByCode = {};
  for (const code of producibleCodes) {
    const ob = orderbooksByCode[code] || { buyLevels: [], sellLevels: [] };
    const buyLevels = Array.isArray(ob.buyLevels) ? ob.buyLevels : [];
    const sellLevels = Array.isArray(ob.sellLevels) ? ob.sellLevels : [];
    const bestBid = buyLevels.length > 0 ? buyLevels[0].price : null;
    const bestAsk = sellLevels.length > 0 ? sellLevels[0].price : null;
    const officialAvg = Number(officialPrices[code]) || 0;
    const midPrice =
      bestBid !== null && bestAsk !== null
        ? (bestBid + bestAsk) / 2
        : bestBid !== null
          ? bestBid
          : bestAsk !== null
            ? bestAsk
            : officialAvg;

    const bidAtBestCC = bestBid !== null && buyLevels[0]?.quantity > 0 ? bestBid * buyLevels[0].quantity : 0;
    const askAtBestCC = bestAsk !== null && sellLevels[0]?.quantity > 0 ? bestAsk * sellLevels[0].quantity : 0;
    const bidDepthCC = buyLevels.reduce((s, l) => s + l.price * l.quantity, 0);
    const askDepthCC = sellLevels.reduce((s, l) => s + l.price * l.quantity, 0);
    const bidToAskRatio = askDepthCC > 0 ? bidDepthCC / askDepthCC : bidDepthCC > 0 ? 10 : 1;
    const spreadPct = bestBid !== null && bestAsk !== null && bestAsk > 0 ? ((bestAsk - bestBid) / bestAsk) * 100 : null;
    const midVsAvgPct = officialAvg > 0 && midPrice > 0 ? ((midPrice - officialAvg) / officialAvg) * 100 : 0;

    // Historical range & deviation (if >= 2h of snapshots exist)
    const merged = [
      ...(Array.isArray(sharedHistoryByCode[code]) ? sharedHistoryByCode[code] : []),
      ...(Array.isArray(localHistoryByCode[code]) ? localHistoryByCode[code] : []),
    ]
      .filter((pt) => pt && Number(pt.ts) > 0 && Number(pt.mid ?? pt.avg) > 0)
      .map((pt) => ({ ts: Number(pt.ts), price: Number(pt.mid ?? pt.avg) }))
      .sort((a, b) => a.ts - b.ts);

    let histRangePct = null;
    let vsHistMeanPct = null;
    if (merged.length >= 2 && merged[merged.length - 1].ts - merged[0].ts >= 2 * 3600_000) {
      const vals = merged.map((p) => p.price);
      const minV = Math.min(...vals);
      const maxV = Math.max(...vals);
      const meanV = vals.reduce((a, b) => a + b, 0) / vals.length;
      if (meanV > 0) {
        histRangePct = ((maxV - minV) / meanV) * 100;
        vsHistMeanPct = ((midPrice - meanV) / meanV) * 100;
      }
    }

    const heavySellWall = askAtBestCC >= 5000 && askAtBestCC >= bidAtBestCC * 3;
    const isThin = bestBid === null || bestAsk === null || (spreadPct !== null && spreadPct >= 6) || bidDepthCC < 500;
    const isHistSpike = vsHistMeanPct !== null && vsHistMeanPct >= 3.5;
    const isOrderbookSpike =
      midVsAvgPct >= 2.5 || (midVsAvgPct >= 1.3 && (bidToAskRatio < 1.0 || bidAtBestCC < 600));
    const isSpike = isHistSpike || isOrderbookSpike;
    const isVolatile = histRangePct !== null && histRangePct >= 10;
    const isSellPressure = bidToAskRatio <= 0.68 || heavySellWall || (midVsAvgPct >= 0.7 && bidToAskRatio < 0.85);
    const isDip = (vsHistMeanPct !== null && vsHistMeanPct <= -3.5) || midVsAvgPct <= -1.0;
    const isStrongDemand = bidToAskRatio >= 1.5 && midVsAvgPct < 1.5 && !heavySellWall && !isVolatile;

    let stabilityStatus = 'steady';
    let stabilityLabel = 'Balanced';
    if (isSpike) {
      stabilityStatus = 'spike';
      stabilityLabel = 'Spike Risk';
    } else if (isVolatile || isThin) {
      stabilityStatus = 'volatile';
      stabilityLabel = isVolatile ? 'Volatile' : 'Thin Book';
    } else if (isDip) {
      stabilityStatus = 'dip';
      stabilityLabel = 'Dipping';
    } else if (isSellPressure) {
      stabilityStatus = 'sell_pressure';
      stabilityLabel = heavySellWall ? 'Sell Wall' : 'Sell Pressure';
    } else if (isStrongDemand) {
      stabilityStatus = 'strong';
      stabilityLabel = 'Strong Demand';
    }

    // Stability multiplier for optimization ranking (never alters reported real cc!)
    let stabilityMult = 1.0;
    if (stabilityMode === 'conservative') {
      if (stabilityStatus === 'spike' || stabilityStatus === 'volatile') stabilityMult = 0.86;
      else if (stabilityStatus === 'sell_pressure') stabilityMult = 0.94;
      else if (stabilityStatus === 'strong') stabilityMult = 1.015;
    } else if (stabilityMode === 'balanced') {
      if (stabilityStatus === 'spike' || stabilityStatus === 'volatile') stabilityMult = 0.92;
      else if (stabilityStatus === 'sell_pressure') stabilityMult = 0.97;
      else if (stabilityStatus === 'strong') stabilityMult = 1.005;
    }

    snapByCode[code] = {
      code,
      label: formatItemLabel(code),
      officialAvg,
      bestBid,
      bestAsk,
      midPrice,
      spreadPct,
      midVsAvgPct,
      bidToAskRatio,
      bidAtBestCC,
      bidDepthCC,
      askDepthCC,
      stabilityStatus,
      stabilityLabel,
      stabilityMult,
      avoidSwitchInto: stabilityMode === 'conservative' && (stabilityStatus === 'spike' || stabilityStatus === 'volatile'),
    };
  }

  const pickOutputPrice = (s) => {
    if (!s) return 0;
    if (pricingMode === 'instant') return s.bestBid ?? s.midPrice ?? s.officialAvg ?? 0;
    if (pricingMode === 'limit') return s.bestAsk ?? s.midPrice ?? s.officialAvg ?? 0;
    if (pricingMode === 'mid') return s.midPrice ?? s.officialAvg ?? 0;
    return s.officialAvg ?? 0;
  };
  const pickInputPrice = (s) => {
    if (!s) return 0;
    if (pricingMode === 'instant') return s.bestAsk ?? s.midPrice ?? s.officialAvg ?? 0;
    if (pricingMode === 'limit') return s.bestBid ?? s.midPrice ?? s.officialAvg ?? 0;
    if (pricingMode === 'mid') return s.midPrice ?? s.officialAvg ?? 0;
    return s.officialAvg ?? 0;
  };

  const econByCode = new Map();
  for (const code of producibleCodes) {
    const cfg = gameItems[code];
    const ppPerUnit = Number(cfg?.productionPoints) || 0;
    if (!cfg || ppPerUnit <= 0) continue;

    const snap = snapByCode[code];
    const salePrice = pickOutputPrice(snap);
    let inputCost = 0;
    if (cfg.productionNeeds && typeof cfg.productionNeeds === 'object') {
      for (const [matCode, qty] of Object.entries(cfg.productionNeeds)) {
        const q = Number(qty) || 0;
        if (q <= 0) continue;
        const matSnap = snapByCode[matCode] || { officialAvg: Number(officialPrices[matCode]) || 0 };
        inputCost += q * pickInputPrice(matSnap);
      }
    }

    const netPerUnit = salePrice - inputCost;
    const realCcPerPP = netPerUnit / ppPerUnit;
    // Apply stability multiplier only to positive cc/PP (negative margins stay negative)
    const effectiveCcPerPP = realCcPerPP > 0 ? realCcPerPP * snap.stabilityMult : realCcPerPP;

    econByCode.set(code, {
      ...snap,
      type: cfg.type === 'raw' ? 'raw' : 'product',
      isRaw: cfg.type === 'raw',
      ppPerUnit,
      salePrice,
      inputPrice: pickInputPrice(snap),
      inputCost,
      netPerUnit,
      realCcPerPP,
      effectiveCcPerPP,
    });
  }

  return econByCode;
}

/**
 * Returns a virtual company view configured to produce `itemCode`.
 */
function withCompanyItem(comp, itemCode, gameItems) {
  if (!itemCode || itemCode === comp.itemCode) return comp;
  const itemCfg = gameItems?.[itemCode] || {};
  const isRaw = itemCfg.type === 'raw';
  const baseBonus = Number.isFinite(comp.baseCompanyBonusPct) ? comp.baseCompanyBonusPct : comp.companyBonusPct || 0;
  const depBonus = comp.depositItemCode && comp.depositItemCode === itemCode ? Number(comp.depositBonusPct) || 30 : 0;
  return {
    ...comp,
    itemCode,
    isRaw,
    companyBonusPct: baseBonus + depBonus,
  };
}

export function evaluatePlacementEffects(emp, coworkers, comp, specPctOverride = null) {
  const effects = {};
  const add = (label, flat = 0, pct = 0, happy = 0) => {
    const cur = (effects[label] ||= { flat: 0, pct: 0, happy: 0 });
    cur.flat += flat;
    cur.pct += pct;
    cur.happy += happy;
  };

  let extraEngineHourlyPP = 0;
  const item = comp.itemCode;
  const n = coworkers.length;

  add('Mgmt & country', 0, comp.companyBonusPct || 0, 0);
  const specVal =
    specPctOverride !== null
      ? clamp(specPctOverride, 0, MAX_SPEC_PCT)
      : clamp(Number(emp.specializations?.[item]) || 0, 0, MAX_SPEC_PCT);
  add('Specialization', 0, specVal, 0);
  add('Income tax', 0, 0, -(comp.taxPct || 0));

  if (comp.isFull && !hasTrait(emp, 'stockpiler')) {
    add('Storage full', 0, 0, -10);
  }

  const foreignNats = new Set(
    coworkers.filter((o) => o.nationality && o.nationality !== emp.nationality).map((o) => o.nationality)
  );
  const compatriots = coworkers.filter((o) => o.nationality && o.nationality === emp.nationality).length;

  if (hasTrait(emp, 'xenophobe') && foreignNats.size > 0) add('Xenophobe', -2, 0, -5);
  if (hasTrait(emp, 'cosmopolitan') && foreignNats.size > 0) add('Cosmopolitan', Math.min(2 * foreignNats.size, 4), 0, 0);
  if (hasTrait(emp, 'nationalist') && n > 0 && compatriots >= n / 2) add('Nationalist', 0, 0, 10);
  if (hasTrait(emp, 'loner') && n === 0) add('Loner', 0, 100, 5);
  if (hasTrait(emp, 'sociable')) add('Sociable', 0, Math.min(25 * n, 50), n > 0 ? 0 : -10);
  if (hasTrait(emp, 'comic') && n > 0) add('Comic', -1, 0, 0);
  if (hasTrait(emp, 'bully') && n > 0) add('Bully', 2, 0, 0);
  if (hasTrait(emp, 'mentor') && coworkers.some((o) => o.S < emp.S)) add('Mentor', -1, 0, 0);
  if (hasTrait(emp, 'rival')) add('Rival', coworkers.some((o) => o.S > emp.S) ? 3 : -1, 0, 0);
  if (hasTrait(emp, 'primaDonna')) {
    if (coworkers.every((o) => emp.wage > o.wage)) add('Prima Donna', 0, 20, 0);
    else add('Prima Donna', 0, 0, -10);
  }
  if (hasTrait(emp, 'envious')) {
    const betterPaid = coworkers.filter((o) => o.wage > emp.wage).length;
    if (betterPaid > 0) add('Envious', 0, 0, -Math.min(5 * betterPaid, 10));
  }

  for (const [code, label, bonus] of [
    ['oldFriends', 'Old Friends', 15],
    ['nemesis', 'Nemesis', -15],
    ['sweethearts', 'Sweethearts', 20],
  ]) {
    if (hasTrait(emp, code)) {
      const targetId = getTraitArg(emp, code);
      if (targetId && coworkers.some((o) => o.id === String(targetId))) {
        add(label, 0, bonus, 0);
      }
    }
  }

  for (const [code, label, gender, perPerson] of [
    ['girlPower', 'Girl Power', 'female', 15],
    ['bandOfBrothers', 'Band of Brothers', 'male', 15],
    ['manHater', 'Misandrist', 'male', -15],
    ['misogynist', 'Misogynist', 'female', -15],
  ]) {
    if (hasTrait(emp, code)) {
      const count = coworkers.filter((o) => o.gender === gender).length;
      if (count > 0) add(label, 0, Math.sign(perPerson) * Math.min(Math.abs(perPerson) * count, 30), 0);
    }
  }

  if (hasTrait(emp, 'specialist') && getTraitArg(emp, 'specialist') === item) add('Specialist', 3, 0, 5);
  if (hasTrait(emp, 'craftsman')) add('Craftsman', comp.isRaw ? -1 : 3, 0, 0);
  if (hasTrait(emp, 'laborer')) add('Laborer', comp.isRaw ? 3 : -1, 0, 0);
  if (hasTrait(emp, 'talksToMachines') && n === 0) extraEngineHourlyPP += Number(comp.autoEngineLvl) || 0;
  if (hasTrait(emp, 'claustrophobe') && (comp.storageLvl || 0) <= 2) add('Claustrophobe', 0, -20, 0);
  if (hasTrait(emp, 'patriot') && comp.coreCountryId && comp.coreCountryId === emp.nationality) add('Patriot', 2, 0, 10);
  if (comp.countryId && emp.nationality && comp.countryId !== emp.nationality) {
    if (hasTrait(emp, 'homesick')) add('Homesick', -2, 0, -10);
    if (hasTrait(emp, 'expat')) add('Expat', 2, 0, 0);
  }
  if (hasTrait(emp, 'taxShy') && comp.taxPct > 0) add('Tax-shy', 0, -Math.min(comp.taxPct, 30), 0);
  if (hasTrait(emp, 'statist') && comp.taxPct >= 20) add('Statist', 0, 0, 6);

  for (const o of coworkers) {
    if (hasTrait(o, 'comic')) add('Comic coworker', 0, 0, 10);
    if (hasTrait(o, 'foreman')) add('Foreman coworker', 0, 0, 9);
    if (hasTrait(o, 'bully')) add('Bully coworker', 0, 0, -10);
    if (hasTrait(o, 'mentor') && emp.S < o.S) add('Mentor coworker', 2, 0, 0);
  }

  let flat = 0;
  let pct = 0;
  let happy = 0;
  const isLoyal = hasTrait(emp, 'loyal');
  for (const w of Object.values(effects)) {
    flat += w.flat;
    pct += w.pct;
    happy += isLoyal && w.happy < 0 ? w.happy / 2 : w.happy;
  }

  return { flat, pct, happy, extraEngineHourlyPP, effects };
}

export function computeEmployeePlacementOutput(
  emp,
  coworkers,
  comp,
  homeEffects,
  { dayIndex = 1, toolOverride = undefined, ignoreSpecialization = false } = {}
) {
  const moved = comp.id !== emp.companyId;
  const specSpeed = hasTrait(emp, 'quickStudy') ? 2 : 1;
  const baseSpec = Number(emp.specializations?.[comp.itemCode]) || 0;
  const daySpec = ignoreSpecialization
    ? clamp(Number(homeEffects?.effects?.Specialization?.pct) || 0, 0, MAX_SPEC_PCT)
    : clamp(baseSpec + (dayIndex - 1) * specSpeed, 0, MAX_SPEC_PCT);

  const next = evaluatePlacementEffects(emp, coworkers, comp, daySpec);
  let flatDelta = next.flat - homeEffects.flat;
  let pctDelta = next.pct - homeEffects.pct;

  // Company tenure resets ONLY when transferring to a different company (not when the same company changes items)
  if (moved) {
    const veteranWas = Number(emp.pct?.veteran) || 0;
    const tenureFlatWas = (Number(emp.flat?.diamondInTheRough) || 0) + (Number(emp.flat?.burnout) || 0);
    pctDelta -= veteranWas;
    flatDelta -= tenureFlatWas;

    if (hasTrait(emp, 'veteran') && dayIndex > 30) pctDelta += 20;
    if (hasTrait(emp, 'diamondInTheRough') && dayIndex > 10) flatDelta += Math.min(4, Math.floor((dayIndex - 1) / 10));
    if (hasTrait(emp, 'burnout') && dayIndex > 20) flatDelta -= Math.min(3, Math.floor((dayIndex - 1) / 20));
  }

  if (toolOverride !== undefined) {
    const curToolPct = Number(emp.pct?.tool) || (emp.tool && isWorkingTool(emp.tool) ? emp.tool.bonusPct : 0);
    const curHolds = Boolean(curToolPct > 0 || (emp.tool && isWorkingTool(emp.tool)));
    const curToolTraitContribution = curHolds
      ? curToolPct + (hasTrait(emp, 'handy') ? HANDY_BONUS_PCT : 0)
      : hasTrait(emp, 'improviser')
        ? IMPROVISER_BARE_PCT
        : 0;

    const newHolds = Boolean(toolOverride && isWorkingTool(toolOverride));
    const newToolPct = newHolds ? Number(toolOverride.bonusPct) || 0 : 0;
    const newToolTraitContribution = newHolds
      ? newToolPct + (hasTrait(emp, 'handy') ? HANDY_BONUS_PCT : 0)
      : hasTrait(emp, 'improviser')
        ? IMPROVISER_BARE_PCT
        : 0;

    pctDelta += newToolTraitContribution - curToolTraitContribution;
  }

  const H = clamp(emp.H + next.happy - homeEffects.happy, 0, 100);
  if (hasTrait(emp, 'anchor')) {
    if (H < ANCHOR_THRESHOLD && emp.H >= ANCHOR_THRESHOLD) pctDelta -= 50;
    else if (H >= ANCHOR_THRESHOLD && emp.H < ANCHOR_THRESHOLD) pctDelta += 50;
  }

  const P = Math.max(1, emp.P + flatDelta);
  const B = emp.B + pctDelta + (H - emp.H);

  const baseModel = (emp.P / PROD_DIVISOR) * (1 + emp.B / 100);
  const scale = emp.ptsH > 0 && baseModel > 0 ? emp.ptsH / baseModel : 1;
  let ptsH = Math.max(0, (P / PROD_DIVISOR) * (1 + B / 100) * scale);

  if (moved && dayIndex <= HABIT_PENALTY_DAYS && hasTrait(emp, 'creatureOfHabit')) {
    ptsH *= 1 - HABIT_PENALTY_PCT / 100;
  }

  return {
    ptsH,
    totalHourlyPP: ptsH + next.extraEngineHourlyPP,
    extraEngineHourlyPP: next.extraEngineHourlyPP,
    P,
    B,
    H,
    effects: next.effects,
  };
}

function summarizeEffectDiff(beforeFx, afterFx, emp, moved) {
  const beforeEffects = beforeFx?.effects || beforeFx || {};
  const afterEffects = afterFx?.effects || afterFx || {};
  const reasons = [];
  const allLabels = new Set([...Object.keys(beforeEffects), ...Object.keys(afterEffects)]);
  for (const label of allLabels) {
    const a = beforeEffects[label] || { flat: 0, pct: 0, happy: 0 };
    const b = afterEffects[label] || { flat: 0, pct: 0, happy: 0 };
    const dFlat = b.flat - a.flat;
    const dPct = b.pct - a.pct;
    const dHap = b.happy - a.happy;
    if (Math.abs(dFlat) < 0.01 && Math.abs(dPct) < 0.1 && Math.abs(dHap) < 0.1) continue;
    const parts = [];
    if (dFlat) parts.push(`${dFlat > 0 ? '+' : ''}${dFlat} Prod`);
    if (dPct) parts.push(`${dPct > 0 ? '+' : ''}${Math.round(dPct)}%`);
    if (dHap) parts.push(`${dHap > 0 ? '+' : ''}${Math.round(dHap)} hap`);
    reasons.push(`${label} (${parts.join(', ')})`);
  }
  const dEngine = (Number(afterFx?.extraEngineHourlyPP) || 0) - (Number(beforeFx?.extraEngineHourlyPP) || 0);
  if (Math.abs(dEngine) >= 0.1) {
    reasons.push(`Talks to Machines (${dEngine > 0 ? '+' : ''}${Math.round(dEngine * 10) / 10} PP/hr)`);
  }
  if (moved) {
    const vet = Number(emp.pct?.veteran) || 0;
    const tenFlat = (Number(emp.flat?.diamondInTheRough) || 0) + (Number(emp.flat?.burnout) || 0);
    if (vet || tenFlat) reasons.push('Tenure resets');
    if (hasTrait(emp, 'creatureOfHabit')) reasons.push('Creature of Habit (-30% for 3d)');
  }
  return reasons;
}

/**
 * Exact Maximum Weight Bipartite Matching (Hungarian / Kuhn-Munkres).
 */
function solveMaxWeightAssignment(weights) {
  const rows = weights.length;
  if (rows === 0) return [];
  const cols = weights[0].length;
  if (cols === 0) return new Array(rows).fill(-1);
  const n = Math.max(rows, cols);

  let maxW = 0;
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      if (weights[i][j] > maxW) maxW = weights[i][j];
    }
  }

  const u = new Float64Array(n + 1);
  const v = new Float64Array(n + 1);
  const p = new Int32Array(n + 1);
  const way = new Int32Array(n + 1);

  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Float64Array(n + 1).fill(Infinity);
    const used = new Uint8Array(n + 1);

    do {
      used[j0] = 1;
      const i0 = p[j0];
      let delta = Infinity;
      let j1 = 0;
      for (let j = 1; j <= n; j++) {
        if (used[j]) continue;
        const w = i0 <= rows && j <= cols ? Math.max(0, weights[i0 - 1][j - 1]) : 0;
        const cur = maxW - w - u[i0] - v[j];
        if (cur < minv[j]) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (minv[j] < delta) {
          delta = minv[j];
          j1 = j;
        }
      }
      for (let j = 0; j <= n; j++) {
        if (used[j]) {
          u[p[j]] += delta;
          v[j] -= delta;
        } else {
          minv[j] -= delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);

    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0 !== 0);
  }

  const matchRowToCol = new Array(rows).fill(-1);
  for (let j = 1; j <= cols; j++) {
    const i = p[j];
    if (i >= 1 && i <= rows && weights[i - 1][j - 1] > 1e-5) {
      matchRowToCol[i - 1] = j - 1;
    }
  }
  return matchRowToCol;
}

function findShortestCycle(adj) {
  let bestEdges = null;
  for (const startCid of adj.keys()) {
    const queue = [startCid];
    const parent = new Map();
    let qIdx = 0;

    while (qIdx < queue.length) {
      const cur = queue[qIdx++];
      const edges = adj.get(cur) || [];
      for (const edge of edges) {
        if (edge.toCid === startCid) {
          const cycle = [edge];
          let node = cur;
          while (node !== startCid) {
            const p = parent.get(node);
            cycle.push(p.edge);
            node = p.prevCid;
          }
          cycle.reverse();
          if (!bestEdges || cycle.length < bestEdges.length) {
            bestEdges = cycle;
          }
          qIdx = queue.length;
          break;
        }
        if (!parent.has(edge.toCid) && edge.toCid !== startCid) {
          parent.set(edge.toCid, { prevCid: cur, edge });
          queue.push(edge.toCid);
        }
      }
    }
    if (bestEdges && bestEdges.length <= 3) break;
  }
  return bestEdges;
}

/**
 * Evaluates raw-material self-sufficiency for any portfolio state.
 * Checks every manufactured product's `productionNeeds` against total daily
 * raw output produced across all companies.
 */
export function evaluatePortfolioSelfSufficiency({
  companies = [],
  itemMap = {},
  dailyPPByCompId = new Map(),
  gameItems = {},
  econByCode = new Map(),
  officialPrices = {},
}) {
  const producedUnitsByCode = new Map();
  const producedPPByCode = new Map();

  for (const c of companies) {
    const code = itemMap[c.id] || c.itemCode;
    if (!code) continue;
    const dayPP = Math.max(0, Number(dailyPPByCompId?.get ? dailyPPByCompId.get(c.id) : dailyPPByCompId?.[c.id]) || 0);
    const cfg = gameItems?.[code] || {};
    const econ = econByCode?.get ? econByCode.get(code) : null;
    const ppPerUnit = Number(cfg.productionPoints) || Number(econ?.ppPerUnit) || 1;
    const units = ppPerUnit > 0 ? dayPP / ppPerUnit : 0;
    producedUnitsByCode.set(code, (producedUnitsByCode.get(code) || 0) + units);
    producedPPByCode.set(code, (producedPPByCode.get(code) || 0) + dayPP);
  }

  const getUnitBuyPrice = (matCode) => {
    const econ = econByCode?.get ? econByCode.get(matCode) : null;
    if (econ && Number.isFinite(Number(econ.inputPrice)) && Number(econ.inputPrice) > 0) {
      return Number(econ.inputPrice);
    }
    if (econ && Number.isFinite(Number(econ.bestAsk)) && Number(econ.bestAsk) > 0) {
      return Number(econ.bestAsk);
    }
    if (econ && Number.isFinite(Number(econ.midPrice)) && Number(econ.midPrice) > 0) {
      return Number(econ.midPrice);
    }
    return Number(officialPrices?.[matCode]) || Number(econ?.officialAvg) || 0;
  };

  const producedSummary = [];
  const requiredRawUnitsByCode = new Map();
  const consumersByRawCode = new Map();
  const manufacturedCodes = [];

  for (const [code, unitsPerDay] of producedUnitsByCode.entries()) {
    const dailyPP = producedPPByCode.get(code) || 0;
    const cfg = gameItems?.[code] || {};
    const isRaw = cfg.type === 'raw';
    if (unitsPerDay > 1e-4 || dailyPP > 1e-4) {
      producedSummary.push({
        code,
        label: formatItemLabel(code),
        isRaw,
        unitsPerDay,
        dailyPP,
      });
    }
    const needs = cfg.productionNeeds && typeof cfg.productionNeeds === 'object' ? cfg.productionNeeds : null;
    const needEntries = needs ? Object.entries(needs).filter(([, q]) => (Number(q) || 0) > 0) : [];
    if (unitsPerDay > 1e-4 && needEntries.length > 0) {
      manufacturedCodes.push({ code, unitsPerDay, dailyPP, needEntries });
      for (const [matCode, rawQty] of needEntries) {
        const needed = unitsPerDay * (Number(rawQty) || 0);
        if (needed <= 0) continue;
        requiredRawUnitsByCode.set(matCode, (requiredRawUnitsByCode.get(matCode) || 0) + needed);
        if (!consumersByRawCode.has(matCode)) consumersByRawCode.set(matCode, []);
        consumersByRawCode.get(matCode).push({
          code,
          label: formatItemLabel(code),
          unitsPerDay,
          rawNeededPerDay: needed,
        });
      }
    }
  }

  producedSummary.sort((a, b) => b.dailyPP - a.dailyPP);

  const rawBalance = [];
  const rawBalanceByCode = new Map();
  let totalDeficitPP = 0;
  let totalBuyCostPerDay = 0;
  let totalNeededCost = 0;
  let coveredCost = 0;
  let totalNeededPP = 0;
  let coveredPP = 0;

  for (const [matCode, neededPerDay] of requiredRawUnitsByCode.entries()) {
    const producedPerDay = producedUnitsByCode.get(matCode) || 0;
    const deficitPerDay = Math.max(0, neededPerDay - producedPerDay);
    const surplusPerDay = Math.max(0, producedPerDay - neededPerDay);
    const coveragePct = neededPerDay > 1e-6 ? Math.min(100, (producedPerDay / neededPerDay) * 100) : 100;
    const matCfg = gameItems?.[matCode] || {};
    const matEcon = econByCode?.get ? econByCode.get(matCode) : null;
    const matPpPerUnit = Number(matCfg.productionPoints) || Number(matEcon?.ppPerUnit) || 1;
    const deficitPP = deficitPerDay * matPpPerUnit;
    const unitBuyPrice = getUnitBuyPrice(matCode);
    const buyCostPerDay = deficitPerDay * unitBuyPrice;
    const isCovered = deficitPerDay <= 0.05;

    totalDeficitPP += deficitPP;
    totalBuyCostPerDay += buyCostPerDay;
    totalNeededCost += neededPerDay * unitBuyPrice;
    coveredCost += Math.min(producedPerDay, neededPerDay) * unitBuyPrice;
    totalNeededPP += neededPerDay * matPpPerUnit;
    coveredPP += Math.min(producedPerDay, neededPerDay) * matPpPerUnit;

    const row = {
      matCode,
      label: formatItemLabel(matCode),
      neededPerDay,
      producedPerDay,
      deficitPerDay,
      surplusPerDay,
      coveragePct,
      ppPerUnit: matPpPerUnit,
      deficitPP,
      unitBuyPrice,
      buyCostPerDay,
      isCovered,
      consumers: (consumersByRawCode.get(matCode) || []).sort((a, b) => b.rawNeededPerDay - a.rawNeededPerDay),
    };
    rawBalance.push(row);
    rawBalanceByCode.set(matCode, row);
  }

  rawBalance.sort((a, b) => {
    if (a.isCovered !== b.isCovered) return a.isCovered ? 1 : -1;
    if (!a.isCovered) return b.buyCostPerDay - a.buyCostPerDay;
    return b.neededPerDay - a.neededPerDay;
  });

  const products = manufacturedCodes
    .map((m) => {
      const rawInputs = m.needEntries.map(([matCode]) => {
        const b = rawBalanceByCode.get(matCode);
        return b
          ? {
              matCode: b.matCode,
              label: b.label,
              neededPerDay: b.neededPerDay,
              producedPerDay: b.producedPerDay,
              deficitPerDay: b.deficitPerDay,
              coveragePct: b.coveragePct,
              buyCostPerDay: b.buyCostPerDay,
              isCovered: b.isCovered,
            }
          : null;
      }).filter(Boolean);
      return {
        code: m.code,
        label: formatItemLabel(m.code),
        unitsPerDay: m.unitsPerDay,
        dailyPP: m.dailyPP,
        rawInputs,
        isSelfSufficient: rawInputs.every((r) => r.isCovered),
      };
    })
    .sort((a, b) => b.dailyPP - a.dailyPP);

  const hasManufacturedProducts = products.length > 0;
  const isPureRaw = !hasManufacturedProducts;
  const selfSufficiencyPct = isPureRaw
    ? 100
    : totalNeededCost > 1e-6
      ? Math.min(100, (coveredCost / totalNeededCost) * 100)
      : totalNeededPP > 1e-6
        ? Math.min(100, (coveredPP / totalNeededPP) * 100)
        : 100;
  const isSelfSufficient = rawBalance.every((r) => r.isCovered);

  return {
    isSelfSufficient,
    isPureRaw,
    hasManufacturedProducts,
    selfSufficiencyPct,
    totalDeficitPP,
    totalBuyCostPerDay,
    products,
    rawBalance,
    producedSummary,
  };
}

/**
 * Fast (<1ms) baseline evaluation for the always-visible top portfolio overview
 * before running the full optimizer. Matches Day-1 baseline of `optimizeFullPortfolio`.
 */
export function evaluateCurrentPortfolioSnapshot({
  employees = [],
  companies = [],
  gameItems = {},
  producibleCodes = [],
  officialPrices = {},
  orderbooksByCode = {},
  sharedHistoryByCode = {},
  localHistoryByCode = {},
  pricingMode = 'instant',
  stabilityMode = 'balanced',
}) {
  const compById = new Map(companies.map((c) => [c.id, c]));
  const validEmps = employees.filter((e) => compById.has(e.companyId));
  const initialAssign = Object.fromEntries(validEmps.map((e) => [e.id, e.companyId]));
  const initialItems = Object.fromEntries(companies.map((c) => [c.id, c.itemCode]));

  const econByCode = buildItemEconomics({
    producibleCodes:
      producibleCodes.length > 0
        ? producibleCodes
        : Object.keys(officialPrices).filter((c) => Number(gameItems?.[c]?.productionPoints) > 0),
    gameItems,
    officialPrices,
    orderbooksByCode,
    sharedHistoryByCode,
    localHistoryByCode,
    pricingMode,
    stabilityMode,
  });

  const membersOf = (cid) => validEmps.filter((e) => initialAssign[e.id] === cid);
  const homeEffectsById = new Map();
  for (const e of validEmps) {
    const comp = compById.get(e.companyId);
    const others = membersOf(e.companyId).filter((o) => o.id !== e.id);
    homeEffectsById.set(e.id, evaluatePlacementEffects(e, others, comp));
  }

  const dailyPPByCompId = new Map();
  let currentDailyCC = 0;
  let currentDailyPP = 0;

  for (const comp of companies) {
    const staff = membersOf(comp.id);
    let dayPP = (Number(comp.autoEngineLvl) || 0) * 24;
    for (const e of staff) {
      const others = staff.filter((o) => o.id !== e.id);
      const toolOverride =
        e.tool && isWorkingTool(e.tool)
          ? { ...e.tool, source: 'equipped', currentOwnerId: e.id, currentOwnerName: e.name }
          : null;
      const out = computeEmployeePlacementOutput(e, others, comp, homeEffectsById.get(e.id), {
        dayIndex: 1,
        toolOverride,
        ignoreSpecialization: false,
      });
      dayPP += out.totalHourlyPP * 24;
    }
    dailyPPByCompId.set(comp.id, dayPP);
    currentDailyPP += dayPP;
    const econ = econByCode.get(comp.itemCode);
    currentDailyCC += dayPP * (econ ? econ.realCcPerPP : 0);
  }

  const selfSufficiency = evaluatePortfolioSelfSufficiency({
    companies,
    itemMap: initialItems,
    dailyPPByCompId,
    gameItems,
    econByCode,
    officialPrices,
  });

  return {
    currentDailyCC,
    currentDailyPP,
    companyCount: companies.length,
    employeeCount: validEmps.length,
    pricingMode,
    selfSufficiency,
    econByCode,
  };
}

/**
 * Jointly optimizes:
 *  - Company item assignments (`companyItemMap`)
 *  - Employee company placements (`empAssignMap`)
 *  - Universal Hammer assignments (`toolAssignMap`)
 * over `horizonDays`, deducting real `changeItemCost` (5 cc per switched company)
 * and factoring in live orderbook prices + price stability.
 */
export function optimizeFullPortfolio({
  employees = [],
  companies = [],
  gameItems = {},
  producibleCodes = [],
  officialPrices = {},
  orderbooksByCode = {},
  sharedHistoryByCode = {},
  localHistoryByCode = {},
  inventoryTools = [],
  horizonDays = 30,
  pricingMode = 'instant',
  stabilityMode = 'balanced',
  runMode = 'full', // 'full' | 'self_sufficiency' | 'employees_only' | 'hammers_only' | 'resources_only'
  optMetric = 'cc', // 'cc' (profit cc/day) | 'pp' (raw PP/h, for employees_only / hammers_only)
  allowItemChanges = true,
  ignoreSpecialization = false,
  includeEquippedReassign = true,
  respectContractLocks = true,
  lockedEmployeeIds = new Set(),
  lockedCompanyIds = new Set(),
  selfSufficiencyGoals = [], // [{ itemCode, qtyPerDay }]
  selfSupplyRawInputs = true,
  requireSelfSufficient = false, // Full Optimizer: enforce zero raw input deficits
  ownerSkills = null,
  changeItemCost = 5,
}) {
  const days = clamp(Math.round(Number(horizonDays) || 30), 1, 180);
  const switchCost = Math.max(0, Number(changeItemCost) || 0);
  const compById = new Map(companies.map((c) => [c.id, c]));
  const validEmps = employees.filter((e) => compById.has(e.companyId));
  const empById = new Map(validEmps.map((e) => [e.id, e]));

  // Derive active optimization flags from `runMode`
  const effectiveAllowItemChanges =
    runMode === 'employees_only' || runMode === 'hammers_only'
      ? false
      : runMode === 'resources_only' || runMode === 'self_sufficiency'
        ? true
        : Boolean(allowItemChanges);
  const effectiveOptimizeMoves = runMode !== 'hammers_only' && runMode !== 'resources_only';
  const effectiveOptimizeTools = runMode !== 'employees_only' && runMode !== 'resources_only';
  const enforceFullSelfSufficiency = runMode === 'full' && Boolean(requireSelfSufficient);

  const isEmpLocked = (e) =>
    Boolean(respectContractLocks && (e.isContractLocked || (lockedEmployeeIds && lockedEmployeeIds.has(e.id))));
  const effectiveLockedCompIds = new Set(lockedCompanyIds ? Array.from(lockedCompanyIds) : []);
  const isCompLocked = (cid) => effectiveLockedCompIds.has(cid);

  const econByCode = buildItemEconomics({
    producibleCodes:
      producibleCodes.length > 0
        ? producibleCodes
        : Object.keys(officialPrices).filter((c) => Number(gameItems?.[c]?.productionPoints) > 0),
    gameItems,
    officialPrices,
    orderbooksByCode,
    sharedHistoryByCode,
    localHistoryByCode,
    pricingMode,
    stabilityMode,
  });

  const candidateItemCodes = Array.from(econByCode.keys());
  const useRawPPMetric = optMetric === 'pp' && (runMode === 'employees_only' || runMode === 'hammers_only');
  const getRealCcPerPP = (itemCode) => {
    if (useRawPPMetric) return 1;
    const e = econByCode.get(itemCode);
    return e ? e.realCcPerPP : 0;
  };
  const getEffCcPerPP = (itemCode) => {
    if (useRawPPMetric) return 1;
    const e = econByCode.get(itemCode);
    return e ? e.effectiveCcPerPP : 0;
  };

  // Initial state
  const initialItems = Object.fromEntries(companies.map((c) => [c.id, c.itemCode]));
  const initialAssign = Object.fromEntries(validEmps.map((e) => [e.id, e.companyId]));
  const initialTools = Object.fromEntries(
    validEmps.map((e) => [
      e.id,
      e.tool && isWorkingTool(e.tool)
        ? { ...e.tool, source: 'equipped', currentOwnerId: e.id, currentOwnerName: e.name }
        : null,
    ])
  );

  // Pool all working hammers
  const allTools = [];
  for (const t of inventoryTools) {
    if (isWorkingTool(t)) {
      allTools.push({ ...t, source: 'inventory', currentOwnerId: null, currentOwnerName: null });
    }
  }
  for (const emp of validEmps) {
    if (emp.tool && isWorkingTool(emp.tool)) {
      allTools.push({
        ...emp.tool,
        source: 'equipped',
        currentOwnerId: emp.id,
        currentOwnerName: emp.name,
      });
    }
  }
  allTools.sort((a, b) => (Number(b.bonusPct) || 0) - (Number(a.bonusPct) || 0));

  const membersOf = (cid, map) => validEmps.filter((e) => map[e.id] === cid);

  // Baseline home placement effects (anchored to actual initial companies)
  const homeEffectsById = new Map();
  for (const e of validEmps) {
    const comp = compById.get(e.companyId);
    const others = membersOf(e.companyId, initialAssign).filter((o) => o.id !== e.id);
    homeEffectsById.set(e.id, evaluatePlacementEffects(e, others, comp));
  }

  // Evaluates a single company's daily series [0..days-1] (real cc, effective cc, PP).
  // Fast path: once all staff reach steady state (max spec & past 3d habit / tenure milestones),
  // reuse the steady day value instead of recomputing identical days 21..90!
  const evaluateCompanySeries = (cid, itemMap, empMap, toolMap) => {
    const baseComp = compById.get(cid);
    const itemCode = itemMap[cid] || baseComp.itemCode;
    const comp = withCompanyItem(baseComp, itemCode, gameItems);
    const staff = membersOf(cid, empMap);
    const realCcPerPP = getRealCcPerPP(itemCode);
    const effCcPerPP = getEffCcPerPP(itemCode);
    const passiveEngineDayPP = (Number(comp.autoEngineLvl) || 0) * 24;

    const dailyRealCC = new Array(days);
    const dailyEffCC = new Array(days);
    const dailyPP = new Array(days);

    if (staff.length === 0) {
      dailyPP.fill(passiveEngineDayPP);
      dailyRealCC.fill(passiveEngineDayPP * realCcPerPP);
      dailyEffCC.fill(passiveEngineDayPP * effCcPerPP);
      return { dailyRealCC, dailyEffCC, dailyPP };
    }

    // Determine earliest day after which every employee in `staff` is completely constant
    let steadyDay = 1;
    for (const e of staff) {
      const moved = comp.id !== e.companyId;
      if (!ignoreSpecialization) {
        const baseSpec = Number(e.specializations?.[itemCode]) || 0;
        if (baseSpec < MAX_SPEC_PCT) {
          const speed = hasTrait(e, 'quickStudy') ? 2 : 1;
          const rampEnd = 1 + Math.ceil((MAX_SPEC_PCT - baseSpec) / speed);
          if (rampEnd > steadyDay) steadyDay = rampEnd;
        }
      }
      if (moved) {
        if (hasTrait(e, 'creatureOfHabit') && HABIT_PENALTY_DAYS + 1 > steadyDay) steadyDay = HABIT_PENALTY_DAYS + 1;
        if (hasTrait(e, 'veteran') && 31 > steadyDay) steadyDay = 31;
        if (hasTrait(e, 'diamondInTheRough') && 41 > steadyDay) steadyDay = 41;
        if (hasTrait(e, 'burnout') && 61 > steadyDay) steadyDay = 61;
      }
    }
    const maxEvalDay = Math.min(days, steadyDay);

    for (let d = 1; d <= maxEvalDay; d++) {
      let dayPP = passiveEngineDayPP;
      for (const e of staff) {
        const others = staff.filter((o) => o.id !== e.id);
        const toolOverride = toolMap ? toolMap[e.id] || null : undefined;
        const out = computeEmployeePlacementOutput(e, others, comp, homeEffectsById.get(e.id), {
          dayIndex: d,
          toolOverride,
          ignoreSpecialization,
        });
        dayPP += out.totalHourlyPP * 24;
      }
      dailyPP[d - 1] = dayPP;
      dailyRealCC[d - 1] = dayPP * realCcPerPP;
      dailyEffCC[d - 1] = dayPP * effCcPerPP;
    }

    if (maxEvalDay < days) {
      const sPP = dailyPP[maxEvalDay - 1];
      const sReal = dailyRealCC[maxEvalDay - 1];
      const sEff = dailyEffCC[maxEvalDay - 1];
      for (let i = maxEvalDay; i < days; i++) {
        dailyPP[i] = sPP;
        dailyRealCC[i] = sReal;
        dailyEffCC[i] = sEff;
      }
    }

    return { dailyRealCC, dailyEffCC, dailyPP };
  };

  // Self-Sufficiency targets (populated below when runMode === 'self_sufficiency')
  const goalTargets = [];

  // Optimal Hungarian hammer matching for a given (itemMap, empMap)
  // Moving hammers is FREE and instant, so hammers always maximize REAL cc/day!
  const toolEvalDay = Math.min(days, 10);
  const solveToolsForState = (itemMap, empMap) => {
    const assigned = {};
    const poolToAssign = includeEquippedReassign
      ? [...allTools]
      : allTools.filter((t) => t.source === 'inventory');

    if (!includeEquippedReassign) {
      for (const emp of validEmps) {
        const cid = empMap[emp.id];
        const comp = withCompanyItem(compById.get(cid), itemMap[cid], gameItems);
        const others = membersOf(cid, empMap).filter((o) => o.id !== emp.id);
        const homeFx = homeEffectsById.get(emp.id);
        if (emp.tool && isWorkingTool(emp.tool)) {
          const bare = computeEmployeePlacementOutput(emp, others, comp, homeFx, { dayIndex: toolEvalDay, toolOverride: null, ignoreSpecialization }).ptsH;
          const cur = computeEmployeePlacementOutput(emp, others, comp, homeFx, { dayIndex: toolEvalDay, toolOverride: emp.tool, ignoreSpecialization }).ptsH;
          if (cur >= bare - 1e-5) {
            assigned[emp.id] = {
              ...emp.tool,
              source: 'equipped',
              currentOwnerId: emp.id,
              currentOwnerName: emp.name,
            };
          }
        }
      }
    }

    if (validEmps.length > 0 && poolToAssign.length > 0) {
      // In Self-Sufficiency mode, detect which goal items are still short bare-handed so hammers close gaps first!
      const shortGoalItems = new Set();
      if (goalTargets.length > 0) {
        const barePPByItem = new Map();
        for (const c of companies) {
          const ic = itemMap[c.id];
          const vc = withCompanyItem(c, ic, gameItems);
          const staff = membersOf(c.id, empMap);
          let dayPP = (Number(vc.autoEngineLvl) || 0) * 24;
          for (const e of staff) {
            const others = staff.filter((o) => o.id !== e.id);
            const hFx = homeEffectsById.get(e.id);
            const kept = !includeEquippedReassign ? assigned[e.id] || null : null;
            dayPP +=
              computeEmployeePlacementOutput(e, others, vc, hFx, {
                dayIndex: toolEvalDay,
                toolOverride: kept,
                ignoreSpecialization,
              }).ptsH * 24;
          }
          barePPByItem.set(ic, (barePPByItem.get(ic) || 0) + dayPP);
        }
        for (const g of goalTargets) {
          if ((barePPByItem.get(g.itemCode) || 0) < g.requiredDailyPP - 0.05) {
            shortGoalItems.add(g.itemCode);
          }
        }
      }

      const weights = validEmps.map((emp) => {
        const cid = empMap[emp.id];
        const itemCode = itemMap[cid];
        const comp = withCompanyItem(compById.get(cid), itemCode, gameItems);
        const others = membersOf(cid, empMap).filter((o) => o.id !== emp.id);
        const homeFx = homeEffectsById.get(emp.id);
        const realCcPerPP = getRealCcPerPP(itemCode);
        const isShortGoal = shortGoalItems.has(itemCode);
        if (realCcPerPP <= 0 && !isShortGoal) return poolToAssign.map(() => 0); // Never assign hammers to a money-losing non-goal item!
        const unitWeight = Math.max(0, realCcPerPP) + (isShortGoal ? 50 : 0);
        const keptExisting = !includeEquippedReassign ? assigned[emp.id] || null : null;
        const refOut = computeEmployeePlacementOutput(emp, others, comp, homeFx, {
          dayIndex: toolEvalDay,
          toolOverride: keptExisting,
          ignoreSpecialization,
        }).ptsH;
        const curToolPct = emp.tool && isWorkingTool(emp.tool) ? Number(emp.tool.bonusPct) || 0 : -1;

        return poolToAssign.map((tool) => {
          if (keptExisting && (Number(keptExisting.bonusPct) || 0) >= (Number(tool.bonusPct) || 0)) return 0;
          const withOut = computeEmployeePlacementOutput(emp, others, comp, homeFx, {
            dayIndex: toolEvalDay,
            toolOverride: tool,
            ignoreSpecialization,
          }).ptsH;
          const deltaPP = withOut - refOut;
          if (deltaPP <= 1e-5) return 0;
          const deltaVal = deltaPP * 24 * unitWeight;
          const keepOwnTie = tool.currentOwnerId === emp.id ? 1e-4 : 0;
          const samePctTie = curToolPct > 0 && Math.abs((Number(tool.bonusPct) || 0) - curToolPct) < 0.05 ? 5e-5 : 0;
          return deltaVal + keepOwnTie + samePctTie;
        });
      });

      const match = solveMaxWeightAssignment(weights);
      for (let i = 0; i < validEmps.length; i++) {
        if (match[i] >= 0) {
          assigned[validEmps[i].id] = poolToAssign[match[i]];
        }
      }
    }

    // Self-Sufficiency hammer polish: greedily reassign/swap hammers whenever doing so
    // eliminates Self-Work actions, closes an unmet goal, or cuts remaining goal PP deficit!
    if (goalTargets.length > 0 && validEmps.length > 0 && poolToAssign.length > 0) {
      const ownerProdTot = Math.max(1, Number(ownerSkills?.prodTotal) || 30);
      const maxCompB = companies.reduce((m, c) => Math.max(m, Number(c.baseCompanyBonusPct) || 0), 0);
      const evalHammerPenalty = (tMap) => {
        const ppByItem = new Map();
        const bonusByItem = new Map();
        for (const c of companies) {
          const ic = itemMap[c.id];
          const vc = withCompanyItem(c, ic, gameItems);
          const staff = membersOf(c.id, empMap);
          let dayPP = (Number(vc.autoEngineLvl) || 0) * 24;
          for (const e of staff) {
            const others = staff.filter((o) => o.id !== e.id);
            dayPP +=
              computeEmployeePlacementOutput(e, others, vc, homeEffectsById.get(e.id), {
                dayIndex: toolEvalDay,
                toolOverride: tMap[e.id] || null,
                ignoreSpecialization,
              }).ptsH * 24;
          }
          ppByItem.set(ic, (ppByItem.get(ic) || 0) + dayPP);
          bonusByItem.set(ic, Math.max(bonusByItem.get(ic) || 0, vc.companyBonusPct || 0));
        }
        let sw = 0;
        let unmet = 0;
        let def = 0;
        for (const g of goalTargets) {
          const d = Math.max(0, g.requiredDailyPP - (ppByItem.get(g.itemCode) || 0));
          if (d > 0.05) {
            unmet++;
            def += d;
            const ppPerWork = ownerProdTot * (1 + (bonusByItem.get(g.itemCode) ?? maxCompB) / 100);
            sw += Math.ceil(d / Math.max(1, ppPerWork));
          }
        }
        return sw * 1e6 + unmet * 1e4 + def * 10;
      };

      let curPen = evalHammerPenalty(assigned);
      if (curPen > 0) {
        const canReassignEmp = (e) => includeEquippedReassign || !(e.tool && isWorkingTool(e.tool));
        for (let pass = 0; pass < 12 && curPen > 0; pass++) {
          let bestMove = null;
          let bestPen = curPen - 0.5;
          // Try swapping hammers between any two movable employees
          for (let i = 0; i < validEmps.length; i++) {
            const eA = validEmps[i];
            if (!canReassignEmp(eA)) continue;
            for (let j = i + 1; j < validEmps.length; j++) {
              const eB = validEmps[j];
              if (!canReassignEmp(eB)) continue;
              const tA = assigned[eA.id] || null;
              const tB = assigned[eB.id] || null;
              if ((tA?.id || null) === (tB?.id || null)) continue;
              if (itemMap[empMap[eA.id]] === itemMap[empMap[eB.id]]) continue;
              const trial = { ...assigned, [eA.id]: tB, [eB.id]: tA };
              const pen = evalHammerPenalty(trial);
              if (pen < bestPen) {
                bestPen = pen;
                bestMove = trial;
              }
            }
          }
          if (!bestMove) break;
          Object.assign(assigned, bestMove);
          curPen = bestPen;
        }
      }
    }

    // Full-mode Self-Sufficiency hammer polish: swap hammers to cut raw input deficits when enforced
    if (enforceFullSelfSufficiency && validEmps.length > 0 && poolToAssign.length > 0) {
      const evalRawHammerPenalty = (tMap) => {
        const producedUnits = new Map();
        const neededUnits = new Map();
        for (const c of companies) {
          const ic = itemMap[c.id];
          const vc = withCompanyItem(c, ic, gameItems);
          const staff = membersOf(c.id, empMap);
          let dayPP = (Number(vc.autoEngineLvl) || 0) * 24;
          for (const e of staff) {
            const others = staff.filter((o) => o.id !== e.id);
            dayPP +=
              computeEmployeePlacementOutput(e, others, vc, homeEffectsById.get(e.id), {
                dayIndex: toolEvalDay,
                toolOverride: tMap[e.id] || null,
                ignoreSpecialization,
              }).totalHourlyPP * 24;
          }
          const cfg = gameItems?.[ic] || {};
          const ppU = Number(cfg.productionPoints) || 1;
          const units = ppU > 0 ? dayPP / ppU : 0;
          producedUnits.set(ic, (producedUnits.get(ic) || 0) + units);
          if (cfg.productionNeeds && typeof cfg.productionNeeds === 'object') {
            for (const [mat, q] of Object.entries(cfg.productionNeeds)) {
              const need = units * (Number(q) || 0);
              if (need > 0) neededUnits.set(mat, (neededUnits.get(mat) || 0) + need);
            }
          }
        }
        let unmetRaw = 0;
        let deficitPP = 0;
        for (const [mat, need] of neededUnits.entries()) {
          const def = need - (producedUnits.get(mat) || 0);
          if (def > 0.05) {
            unmetRaw++;
            deficitPP += def * (Number(gameItems?.[mat]?.productionPoints) || 1);
          }
        }
        return unmetRaw * 1e5 + deficitPP * 100;
      };

      let curRawPen = evalRawHammerPenalty(assigned);
      if (curRawPen > 0) {
        const canReassignEmp = (e) => includeEquippedReassign || !(e.tool && isWorkingTool(e.tool));
        for (let pass = 0; pass < 12 && curRawPen > 0; pass++) {
          let bestMove = null;
          let bestPen = curRawPen - 0.5;
          for (let i = 0; i < validEmps.length; i++) {
            const eA = validEmps[i];
            if (!canReassignEmp(eA)) continue;
            for (let j = i + 1; j < validEmps.length; j++) {
              const eB = validEmps[j];
              if (!canReassignEmp(eB)) continue;
              const tA = assigned[eA.id] || null;
              const tB = assigned[eB.id] || null;
              if ((tA?.id || null) === (tB?.id || null)) continue;
              if (itemMap[empMap[eA.id]] === itemMap[empMap[eB.id]]) continue;
              const trial = { ...assigned, [eA.id]: tB, [eB.id]: tA };
              const pen = evalRawHammerPenalty(trial);
              if (pen < bestPen) {
                bestPen = pen;
                bestMove = trial;
              }
            }
          }
          if (!bestMove) break;
          Object.assign(assigned, bestMove);
          curRawPen = bestPen;
        }
      }
    }

    // Equal-% normalization so nobody swaps a +X% hammer for another +X% hammer
    for (const emp of validEmps) {
      if (!emp.tool || !isWorkingTool(emp.tool)) continue;
      const recTool = assigned[emp.id];
      if (!recTool || recTool.currentOwnerId === emp.id) continue;
      if (Math.abs((Number(recTool.bonusPct) || 0) - (Number(emp.tool.bonusPct) || 0)) < 0.05) {
        const ownPool = allTools.find((t) => t.currentOwnerId === emp.id);
        if (ownPool) {
          for (const otherId of Object.keys(assigned)) {
            if (otherId !== emp.id && assigned[otherId] === ownPool) {
              assigned[otherId] = recTool;
              break;
            }
          }
          assigned[emp.id] = ownPool;
        }
      }
    }

    const result = {};
    for (const emp of validEmps) {
      result[emp.id] = assigned[emp.id] || null;
    }
    return result;
  };

  // Helper: evaluate transition between two states on `touchedCids`, subtracting net switch fee delta
  const evaluateStateDelta = (beforeItems, beforeEmp, beforeTools, afterItems, afterEmp, afterTools, touchedCids, beforeCache = null) => {
    const uniqueCids = Array.from(new Set(touchedCids));
    const beforeSeries = uniqueCids.map((cid) =>
      beforeCache && beforeCache.has(cid) ? beforeCache.get(cid) : evaluateCompanySeries(cid, beforeItems, beforeEmp, beforeTools)
    );
    const afterSeries = uniqueCids.map((cid) => evaluateCompanySeries(cid, afterItems, afterEmp, afterTools));

    let feeDelta = 0;
    for (const cid of uniqueCids) {
      const wasSwitched = beforeItems[cid] !== initialItems[cid] ? 1 : 0;
      const nowSwitched = afterItems[cid] !== initialItems[cid] ? 1 : 0;
      feeDelta += (nowSwitched - wasSwitched) * switchCost;
    }

    let cumReal = -feeDelta;
    let cumEff = -feeDelta;
    let cumPP = 0;
    let day1Real = -feeDelta;
    let steadyReal = 0;
    let steadyEff = 0;
    let breakEvenDay = null;

    for (let i = 0; i < days; i++) {
      let dReal = 0;
      let dEff = 0;
      let dPP = 0;
      for (let k = 0; k < uniqueCids.length; k++) {
        dReal += afterSeries[k].dailyRealCC[i] - beforeSeries[k].dailyRealCC[i];
        dEff += afterSeries[k].dailyEffCC[i] - beforeSeries[k].dailyEffCC[i];
        dPP += afterSeries[k].dailyPP[i] - beforeSeries[k].dailyPP[i];
      }
      cumReal += dReal;
      cumEff += dEff;
      cumPP += dPP;
      if (i === 0) day1Real = dReal - feeDelta;
      if (i === days - 1) {
        steadyReal = dReal;
        steadyEff = dEff;
      }
      if (breakEvenDay === null && cumReal > 1e-5) {
        breakEvenDay = i + 1;
      }
    }

    return {
      feeDelta,
      netHorizonRealCC: cumReal,
      netHorizonEffCC: cumEff,
      netHorizonPP: cumPP,
      day1DeltaRealCC: day1Real,
      steadyDeltaRealCC: steadyReal,
      steadyDeltaEffCC: steadyEff,
      breakEvenDay,
      worseInitially: day1Real < -1e-4,
    };
  };

  const unlockedEmps = effectiveOptimizeMoves ? validEmps.filter((e) => !isEmpLocked(e)) : [];

  // === SELF-SUFFICIENCY PRE-ALLOCATION (when runMode === 'self_sufficiency') ===
  const goalSeedItems = { ...initialItems };
  const goalAssignedCompIdsByItem = new Map();

  if (runMode === 'self_sufficiency' && Array.isArray(selfSufficiencyGoals) && selfSufficiencyGoals.length > 0) {
    const qtyByCode = new Map();
    const explicitSet = new Set();
    for (const g of selfSufficiencyGoals) {
      const code = String(g?.itemCode || '').trim();
      const qty = Number(g?.qtyPerDay) || 0;
      if (!code || qty <= 0 || !gameItems?.[code] || !(Number(gameItems[code].productionPoints) > 0)) continue;
      explicitSet.add(code);
      qtyByCode.set(code, (qtyByCode.get(code) || 0) + qty);
      if (selfSupplyRawInputs && gameItems[code].productionNeeds && typeof gameItems[code].productionNeeds === 'object') {
        for (const [matCode, matQty] of Object.entries(gameItems[code].productionNeeds)) {
          const need = qty * (Number(matQty) || 0);
          if (need > 0 && gameItems[matCode] && Number(gameItems[matCode].productionPoints) > 0) {
            qtyByCode.set(matCode, (qtyByCode.get(matCode) || 0) + need);
          }
        }
      }
    }

    for (const [itemCode, targetQty] of qtyByCode.entries()) {
      const ppPerUnit = Number(gameItems[itemCode].productionPoints) || 1;
      goalTargets.push({
        itemCode,
        label: formatItemLabel(itemCode),
        targetQty,
        ppPerUnit,
        requiredDailyPP: targetQty * ppPerUnit,
        isAutoRawInput: !explicitSet.has(itemCode),
      });
    }
    // Sort explicit goals first (largest PP first), then auto raw inputs (largest PP first)
    goalTargets.sort((a, b) => {
      if (a.isAutoRawInput !== b.isAutoRawInput) return a.isAutoRawInput ? 1 : -1;
      return b.requiredDailyPP - a.requiredDailyPP;
    });

    const estCompMaxPP = new Map();
    const avgEmpDailyPP =
      validEmps.length > 0
        ? validEmps.reduce((sum, e) => sum + ((e.P || 0) / PROD_DIVISOR) * 24, 0) / validEmps.length
        : 0;
    const shareableEmpsPerGoal = validEmps.length / Math.max(1, goalTargets.length);
    for (const c of companies) {
      const s = evaluateCompanySeries(c.id, initialItems, initialAssign, initialTools);
      const curPP = s.dailyPP[days - 1] || (Number(c.autoEngineLvl) || 0) * 24;
      const mult = 1 + (Number(c.baseCompanyBonusPct) || 0) / 100;
      const realisticSlots = Math.min(
        Number(c.maxSlots) || 1,
        Math.max(membersOf(c.id, initialAssign).length, shareableEmpsPerGoal)
      );
      const estSlotPP = (Number(c.autoEngineLvl) || 0) * 24 + realisticSlots * avgEmpDailyPP * mult;
      estCompMaxPP.set(c.id, Math.max(curPP, estSlotPP));
    }

    const usedCompIds = new Set();
    const coveredByGoal = new Map();

    const pickBestCompanyForGoal = (goal, remainingPP) => {
      const candidates = companies.filter((c) => !usedCompIds.has(c.id) && !isCompLocked(c.id));
      if (candidates.length === 0) return null;
      const isRawGoal = gameItems[goal.itemCode]?.type === 'raw';
      candidates.sort((a, b) => {
        const scoreComp = (c) => {
          let sc = 0;
          if (initialItems[c.id] === goal.itemCode) sc += 50;
          if (c.depositItemCode === goal.itemCode) sc += 40;
          const staff = membersOf(c.id, initialAssign);
          for (const e of staff) {
            if (hasTrait(e, 'specialist') && getTraitArg(e, 'specialist') === goal.itemCode) sc += 30;
            if (hasTrait(e, 'craftsman') && !isRawGoal) sc += 10;
            if (hasTrait(e, 'laborer') && isRawGoal) sc += 10;
          }
          const cap = estCompMaxPP.get(c.id) || 1;
          const aePP = (Number(c.autoEngineLvl) || 0) * 24;
          if (cap >= remainingPP) {
            sc += 20 - Math.min(18, ((cap - remainingPP) / Math.max(20, remainingPP)) * 10);
          } else {
            // Goal needs maximum power: strongly prefer higher AE & capacity
            sc += (cap / Math.max(1, remainingPP)) * 15 + aePP * 0.08;
          }
          return sc;
        };
        return scoreComp(b) - scoreComp(a);
      });
      return candidates[0];
    };

    // Pass 1: Seed locked matches + guarantee at least 1 company per goal before any goal takes a 2nd company
    for (const goal of goalTargets) {
      let coveredPP = 0;
      const assignedList = [];

      for (const c of companies) {
        if (isCompLocked(c.id) && initialItems[c.id] === goal.itemCode && !usedCompIds.has(c.id)) {
          usedCompIds.add(c.id);
          assignedList.push(c.id);
          coveredPP += estCompMaxPP.get(c.id) || 0;
        }
      }

      if (assignedList.length === 0) {
        const pick = pickBestCompanyForGoal(goal, goal.requiredDailyPP);
        if (pick) {
          usedCompIds.add(pick.id);
          assignedList.push(pick.id);
          goalSeedItems[pick.id] = goal.itemCode;
          effectiveLockedCompIds.add(pick.id);
          coveredPP += estCompMaxPP.get(pick.id) || 0;
        }
      }

      goalAssignedCompIdsByItem.set(goal.itemCode, assignedList);
      coveredByGoal.set(goal.itemCode, coveredPP);
    }

    // Pass 2: If any goal still exceeds its assigned company's full-slot capacity, allocate extra companies
    for (const goal of goalTargets) {
      const assignedList = goalAssignedCompIdsByItem.get(goal.itemCode) || [];
      let coveredPP = coveredByGoal.get(goal.itemCode) || 0;
      while (coveredPP < goal.requiredDailyPP - 1e-4) {
        const pick = pickBestCompanyForGoal(goal, goal.requiredDailyPP - coveredPP);
        if (!pick) break;
        usedCompIds.add(pick.id);
        assignedList.push(pick.id);
        goalSeedItems[pick.id] = goal.itemCode;
        effectiveLockedCompIds.add(pick.id);
        coveredPP += estCompMaxPP.get(pick.id) || 0;
      }
      goalAssignedCompIdsByItem.set(goal.itemCode, assignedList);
      coveredByGoal.set(goal.itemCode, coveredPP);
    }
  }

  // Helper: lexicographic Self-Sufficiency penalty (minimizes Self-Work actions first,
  // then number of unmet goals, then total PP deficit; 0 when all goals are met by companies!)
  const ssOwnerProdTotal = Math.max(1, Number(ownerSkills?.prodTotal) || 30);
  const ssMaxCompanyBonus = companies.reduce((m, c) => Math.max(m, Number(c.baseCompanyBonusPct) || 0), 0);

  const computeSelfSufficiencyPenalty = (itemsMap, empMap, toolsMap, baseCache = null, touchedSet = null) => {
    if (goalTargets.length === 0) return { penalty: 0, totalSelfWork: 0, unmetGoals: 0, deficitPP: 0 };
    const ppByItem = new Map();
    const bonusByItem = new Map();
    for (const c of companies) {
      const code = itemsMap[c.id];
      const s =
        baseCache && (!touchedSet || !touchedSet.has(c.id)) && baseCache.has(c.id)
          ? baseCache.get(c.id)
          : evaluateCompanySeries(c.id, itemsMap, empMap, toolsMap);
      ppByItem.set(code, (ppByItem.get(code) || 0) + (s.dailyPP[days - 1] || 0));
      const vc = withCompanyItem(c, code, gameItems);
      bonusByItem.set(code, Math.max(bonusByItem.get(code) || 0, vc.companyBonusPct || 0));
    }
    let totalSelfWork = 0;
    let unmetGoals = 0;
    let deficitPP = 0;
    for (const g of goalTargets) {
      const got = ppByItem.get(g.itemCode) || 0;
      const d = Math.max(0, g.requiredDailyPP - got);
      if (d > 0.05) {
        unmetGoals++;
        deficitPP += d;
        const ppPerWork = ssOwnerProdTotal * (1 + (bonusByItem.get(g.itemCode) ?? ssMaxCompanyBonus) / 100);
        totalSelfWork += Math.ceil(d / Math.max(1, ppPerWork));
      }
    }
    return {
      penalty: totalSelfWork * 1e6 + unmetGoals * 1e4 + deficitPP * 10,
      totalSelfWork,
      unmetGoals,
      deficitPP,
    };
  };

  const computeGoalDeficitPP = (itemsMap, empMap, toolsMap, baseCache = null, touchedSet = null) =>
    computeSelfSufficiencyPenalty(itemsMap, empMap, toolsMap, baseCache, touchedSet).deficitPP;

  // Helper: raw-input deficit penalty for Full Optimizer `requireSelfSufficient` mode.
  // Evaluates steady-state daily output across all companies and penalizes any manufactured
  // product whose required raw inputs are not 100% covered internally.
  const computeRawDeficitStats = (itemsMap, empMap, toolsMap, baseCache = null, touchedSet = null) => {
    const producedUnits = new Map();
    const neededUnits = new Map();
    for (const c of companies) {
      const code = itemsMap[c.id];
      const s =
        baseCache && (!touchedSet || !touchedSet.has(c.id)) && baseCache.has(c.id)
          ? baseCache.get(c.id)
          : evaluateCompanySeries(c.id, itemsMap, empMap, toolsMap);
      const dayPP = Math.max(0, s.dailyPP[days - 1] || 0);
      const cfg = gameItems?.[code] || {};
      const ppU = Number(cfg.productionPoints) || 1;
      const units = ppU > 0 ? dayPP / ppU : 0;
      producedUnits.set(code, (producedUnits.get(code) || 0) + units);
      if (units > 1e-4 && cfg.productionNeeds && typeof cfg.productionNeeds === 'object') {
        for (const [mat, q] of Object.entries(cfg.productionNeeds)) {
          const need = units * (Number(q) || 0);
          if (need > 0) neededUnits.set(mat, (neededUnits.get(mat) || 0) + need);
        }
      }
    }
    let unmetRawCount = 0;
    let totalDeficitPP = 0;
    let worstMat = null;
    let worstDeficitPP = 0;
    for (const [mat, need] of neededUnits.entries()) {
      const def = need - (producedUnits.get(mat) || 0);
      if (def > 0.05) {
        unmetRawCount++;
        const matPpU = Number(gameItems?.[mat]?.productionPoints) || 1;
        const defPP = def * matPpU;
        totalDeficitPP += defPP;
        if (defPP > worstDeficitPP) {
          worstDeficitPP = defPP;
          worstMat = mat;
        }
      }
    }
    return {
      penalty: unmetRawCount * 1e5 + totalDeficitPP * 100,
      unmetRawCount,
      totalDeficitPP,
      worstMat,
    };
  };

  // Returns single raw input descriptor `{ matCode, qty }` if item has exactly 1 raw need
  const getSingleRawNeed = (code) => {
    const needs = gameItems?.[code]?.productionNeeds;
    if (!needs || typeof needs !== 'object') return null;
    const entries = Object.entries(needs).filter(([, q]) => (Number(q) || 0) > 0);
    if (entries.length !== 1) return null;
    const [matCode, qty] = entries[0];
    if (!gameItems?.[matCode] || gameItems[matCode].type !== 'raw') return null;
    return { matCode, qty: Number(qty) || 1 };
  };

  // Helper: run full alternating optimization + role-swap + pruning from a given starting (startItems, startEmp)
  const runOptimizationFromSeed = (startItems, startEmp) => {
    const curItems = { ...startItems };
    const curEmp = { ...startEmp };
    let curTools = effectiveOptimizeTools ? solveToolsForState(curItems, curEmp) : { ...initialTools };

    for (let outer = 0; outer < MAX_OUTER_PASSES; outer++) {
      let changedThisPass = false;

      // Step A: Re-optimize hammers for current (curItems, curEmp)
      if (effectiveOptimizeTools) {
        const nextTools = solveToolsForState(curItems, curEmp);
        for (const e of validEmps) {
          if ((nextTools[e.id]?.id || null) !== (curTools[e.id]?.id || null)) {
            changedThisPass = true;
            break;
          }
        }
        curTools = nextTools;
      }

      // Step B: Optimize employee placements FIRST (FREE moves + 2-way swaps + 3-way rotations)
      if (effectiveOptimizeMoves && unlockedEmps.length > 0) {
        const empRoundLimit = goalTargets.length > 0 ? 36 : MAX_EMP_ROUNDS;
        for (let round = 0; round < empRoundLimit; round++) {
        const seriesCache = new Map();
        for (const c of companies) {
          seriesCache.set(c.id, evaluateCompanySeries(c.id, curItems, curEmp, curTools));
        }
        const curSS = goalTargets.length > 0 ? computeSelfSufficiencyPenalty(curItems, curEmp, curTools, seriesCache) : null;
        const curRawSS = enforceFullSelfSufficiency ? computeRawDeficitStats(curItems, curEmp, curTools, seriesCache) : null;

        let bestCandidate = null;
        const consider = (nextEmp, touchedCids) => {
          const stats = evaluateStateDelta(curItems, curEmp, curTools, curItems, nextEmp, curTools, touchedCids, seriesCache);
          if (curSS) {
            const nextSS = computeSelfSufficiencyPenalty(curItems, nextEmp, curTools, seriesCache, new Set(touchedCids));
            const penDrop = curSS.penalty - nextSS.penalty;
            if (penDrop < -0.5) return; // Never worsen Self-Work actions, unmet goals, or PP deficit!
            if (penDrop > 0.5) {
              const score = penDrop * 100 + stats.netHorizonEffCC;
              if (!bestCandidate || score > bestCandidate.score) {
                bestCandidate = { nextEmp, score, netHorizonEffCC: stats.netHorizonEffCC };
              }
              return;
            }
          }
          if (curRawSS) {
            const nextRawSS = computeRawDeficitStats(curItems, nextEmp, curTools, seriesCache, new Set(touchedCids));
            const penDrop = curRawSS.penalty - nextRawSS.penalty;
            if (penDrop < -0.5) return; // Never worsen raw-input deficits when self-sufficiency is enforced!
            if (penDrop > 0.5) {
              const score = penDrop * 100 + stats.netHorizonEffCC;
              if (!bestCandidate || score > bestCandidate.score) {
                bestCandidate = { nextEmp, score, netHorizonEffCC: stats.netHorizonEffCC };
              }
              return;
            }
          }
          if (
            stats.netHorizonEffCC > 0.05 &&
            stats.netHorizonRealCC > 0.05 &&
            stats.steadyDeltaRealCC > 0 &&
            (!bestCandidate || stats.netHorizonEffCC > bestCandidate.score)
          ) {
            bestCandidate = { nextEmp, score: stats.netHorizonEffCC, netHorizonEffCC: stats.netHorizonEffCC };
          }
        };

        for (const emp of unlockedEmps) {
          const fromCid = curEmp[emp.id];
          for (const comp of companies) {
            if (comp.id === fromCid) continue;
            const destStaff = membersOf(comp.id, curEmp);
            if (destStaff.length < comp.maxSlots) {
              consider({ ...curEmp, [emp.id]: comp.id }, [fromCid, comp.id]);
            }
            for (const other of destStaff) {
              if (other.id <= emp.id || isEmpLocked(other)) continue;
              consider({ ...curEmp, [emp.id]: comp.id, [other.id]: fromCid }, [fromCid, comp.id]);
            }
          }
        }

        if (!bestCandidate && unlockedEmps.length >= 3 && unlockedEmps.length <= 45) {
          for (let i = 0; i < unlockedEmps.length; i++) {
            const e1 = unlockedEmps[i];
            const c1 = curEmp[e1.id];
            for (let j = i + 1; j < unlockedEmps.length; j++) {
              const e2 = unlockedEmps[j];
              const c2 = curEmp[e2.id];
              if (c2 === c1) continue;
              for (let k = j + 1; k < unlockedEmps.length; k++) {
                const e3 = unlockedEmps[k];
                const c3 = curEmp[e3.id];
                if (c3 === c1 || c3 === c2) continue;
                consider({ ...curEmp, [e1.id]: c2, [e2.id]: c3, [e3.id]: c1 }, [c1, c2, c3]);
                consider({ ...curEmp, [e1.id]: c3, [e3.id]: c2, [e2.id]: c1 }, [c1, c2, c3]);
              }
            }
          }
        }

          if (!bestCandidate) break;
          Object.assign(curEmp, bestCandidate.nextEmp);
          changedThisPass = true;
        }
      }

      // Step B2 (Self-Sufficiency): Swap items (both with and without staff) between any two
      // user-unlocked companies so high-AE / high-bonus / matching-deposit companies always serve the tightest goals!
      if (goalTargets.length > 0 && effectiveAllowItemChanges) {
        const isUserLockedComp = (cid) => Boolean(lockedCompanyIds && lockedCompanyIds.has(cid));
        let swappedGoal = true;
        for (let gPass = 0; gPass < 10 && swappedGoal; gPass++) {
          swappedGoal = false;
          const baseSS = computeSelfSufficiencyPenalty(curItems, curEmp, curTools);
          if (baseSS.penalty <= 0) break;
          let bestSwap = null;
          let bestPen = baseSS.penalty - 0.5;
          for (let i = 0; i < companies.length; i++) {
            const cA = companies[i];
            if (isUserLockedComp(cA.id)) continue;
            for (let j = i + 1; j < companies.length; j++) {
              const cB = companies[j];
              if (isUserLockedComp(cB.id)) continue;
              if (curItems[cA.id] === curItems[cB.id]) continue;

              // Option 1: Swap items only (keep staff in place)
              const trialItems = { ...curItems, [cA.id]: curItems[cB.id], [cB.id]: curItems[cA.id] };
              const nextSS1 = computeSelfSufficiencyPenalty(trialItems, curEmp, curTools);
              if (nextSS1.penalty < bestPen) {
                bestPen = nextSS1.penalty;
                bestSwap = { items: trialItems, emp: null };
              }

              // Option 2: Swap items AND staff together (moves stronger team onto higher-AE / higher-bonus company!)
              if (effectiveOptimizeMoves) {
                const staffA = membersOf(cA.id, curEmp);
                const staffB = membersOf(cB.id, curEmp);
                if (
                  staffA.length <= cB.maxSlots &&
                  staffB.length <= cA.maxSlots &&
                  !staffA.some(isEmpLocked) &&
                  !staffB.some(isEmpLocked)
                ) {
                  const trialEmp = { ...curEmp };
                  for (const e of staffA) trialEmp[e.id] = cB.id;
                  for (const e of staffB) trialEmp[e.id] = cA.id;
                  const nextSS2 = computeSelfSufficiencyPenalty(trialItems, trialEmp, curTools);
                  if (nextSS2.penalty < bestPen) {
                    bestPen = nextSS2.penalty;
                    bestSwap = { items: trialItems, emp: trialEmp };
                  }
                }
              }
            }
          }
          if (bestSwap) {
            Object.assign(curItems, bestSwap.items);
            if (bestSwap.emp) Object.assign(curEmp, bestSwap.emp);
            swappedGoal = true;
            changedThisPass = true;
          }
        }
      }

      // Step C: Optimize each unlocked company's produced item (accounting for 5 cc switch fee + stability)
      if (effectiveAllowItemChanges && candidateItemCodes.length > 0) {
        for (const comp of companies) {
          if (isCompLocked(comp.id)) continue;
          const currentItem = curItems[comp.id];
          const baseSeries = evaluateCompanySeries(comp.id, curItems, curEmp, curTools);
          const cache = new Map([[comp.id, baseSeries]]);
          const baseRawCache = enforceFullSelfSufficiency
            ? new Map(companies.map((c) => [c.id, c.id === comp.id ? baseSeries : evaluateCompanySeries(c.id, curItems, curEmp, curTools)]))
            : null;
          const baseRawPen = enforceFullSelfSufficiency
            ? computeRawDeficitStats(curItems, curEmp, curTools, baseRawCache).penalty
            : 0;
          const touchedOne = enforceFullSelfSufficiency ? new Set([comp.id]) : null;

          let bestItem = currentItem;
          let bestPenDrop = 0;
          let bestEffGain = 0;

          for (const candItem of candidateItemCodes) {
            if (candItem === currentItem) continue;
            const econ = econByCode.get(candItem);
            if (!econ) continue;
            if (candItem !== initialItems[comp.id] && econ.avoidSwitchInto) continue;

            const trialItems = { ...curItems, [comp.id]: candItem };
            const stats = evaluateStateDelta(curItems, curEmp, curTools, trialItems, curEmp, curTools, [comp.id], cache);

            if (enforceFullSelfSufficiency) {
              const nextRawPen = computeRawDeficitStats(trialItems, curEmp, curTools, baseRawCache, touchedOne).penalty;
              const penDrop = baseRawPen - nextRawPen;
              if (penDrop < -0.5) continue;
              if (penDrop > 0.5) {
                if (penDrop > bestPenDrop + 0.5 || (Math.abs(penDrop - bestPenDrop) <= 0.5 && stats.netHorizonEffCC > bestEffGain)) {
                  bestPenDrop = penDrop;
                  bestEffGain = stats.netHorizonEffCC;
                  bestItem = candItem;
                }
                continue;
              }
              if (bestPenDrop > 0.5) continue; // Keep prioritizing deficit reduction over pure profit
            }

            const minGain = candItem === initialItems[comp.id] ? 0.05 : 0.25;
            if (
              stats.netHorizonEffCC > Math.max(minGain, bestEffGain) &&
              stats.netHorizonRealCC > 0.05 &&
              stats.steadyDeltaRealCC > 0
            ) {
              bestEffGain = stats.netHorizonEffCC;
              bestItem = candItem;
            }
          }

          if (bestItem !== currentItem) {
            curItems[comp.id] = bestItem;
            changedThisPass = true;
          }
        }

        // Step C2 (Full Optimizer self-sufficiency): Paired Raw + Manufactured 2-company switch.
        // Prevents getting trapped in a pure-raw local optimum when switching one company to Raw
        // and another to its Manufactured Product together is self-sufficient AND more profitable!
        if (enforceFullSelfSufficiency && companies.length >= 2) {
          const topPairProducts = Array.from(econByCode.values())
            .filter((e) => !e.isRaw && !e.avoidSwitchInto && e.realCcPerPP > 0 && getSingleRawNeed(e.code))
            .sort((a, b) => b.effectiveCcPerPP - a.effectiveCcPerPP)
            .slice(0, 4);

          if (topPairProducts.length > 0) {
            const pairCache = new Map(companies.map((c) => [c.id, evaluateCompanySeries(c.id, curItems, curEmp, curTools)]));
            const baseRawPen = computeRawDeficitStats(curItems, curEmp, curTools, pairCache).penalty;
            let bestPair = null;

            for (let i = 0; i < companies.length; i++) {
              const cA = companies[i];
              if (isCompLocked(cA.id)) continue;
              for (let j = i + 1; j < companies.length; j++) {
                const cB = companies[j];
                if (isCompLocked(cB.id)) continue;
                const touched = [cA.id, cB.id];
                const touchedSet = new Set(touched);

                for (const prodEcon of topPairProducts) {
                  const need = getSingleRawNeed(prodEcon.code);
                  if (!need || !econByCode.has(need.matCode)) continue;
                  const rawCode = need.matCode;
                  const prodCode = prodEcon.code;
                  const rawEcon = econByCode.get(rawCode);
                  const configs = [
                    { aItem: rawCode, bItem: prodCode },
                    { aItem: prodCode, bItem: rawCode },
                  ];
                  for (const cfg of configs) {
                    if (curItems[cA.id] === cfg.aItem && curItems[cB.id] === cfg.bItem) continue;
                    if (cfg.aItem !== initialItems[cA.id] && econByCode.get(cfg.aItem)?.avoidSwitchInto) continue;
                    if (cfg.bItem !== initialItems[cB.id] && econByCode.get(cfg.bItem)?.avoidSwitchInto) continue;
                    if (rawEcon && rawEcon.realCcPerPP < -1e6) continue;

                    const trialItems = { ...curItems, [cA.id]: cfg.aItem, [cB.id]: cfg.bItem };
                    const nextPen = computeRawDeficitStats(trialItems, curEmp, curTools, pairCache, touchedSet).penalty;
                    if (nextPen > baseRawPen + 0.5) continue;

                    const stats = evaluateStateDelta(curItems, curEmp, curTools, trialItems, curEmp, curTools, touched, pairCache);
                    if (
                      stats.netHorizonEffCC > 0.25 &&
                      stats.netHorizonRealCC > 0.25 &&
                      stats.steadyDeltaRealCC > 0 &&
                      (!bestPair || stats.netHorizonEffCC > bestPair.effCC)
                    ) {
                      bestPair = { effCC: stats.netHorizonEffCC, trialItems };
                    }
                  }
                }
              }
            }

            if (bestPair) {
              Object.assign(curItems, bestPair.trialItems);
              changedThisPass = true;
            }
          }
        }

        // Step D1: Escape coupled Specialist + Company Item trap across full or partial companies:
        // If a Specialist(X) is NOT working on X, test swapping them into any unlocked company
        // AND switching that company to X simultaneously (only accepts if net profit strictly increases!).
        if (effectiveOptimizeMoves) for (const specEmp of unlockedEmps) {
          const specItem = getTraitArg(specEmp, 'specialist');
          if (!specItem || !econByCode.has(specItem)) continue;
          const specEcon = econByCode.get(specItem);
          if (!specEcon || specEcon.realCcPerPP <= 0) continue;
          const fromCid = curEmp[specEmp.id];
          if (curItems[fromCid] === specItem) continue;

          let bestCoupled = null;
          for (const compTo of companies) {
            if (isCompLocked(compTo.id) || compTo.id === fromCid) continue;
            if (specItem !== initialItems[compTo.id] && specEcon.avoidSwitchInto) continue;

            const destStaff = membersOf(compTo.id, curEmp);
            const trialItems = { ...curItems, [compTo.id]: specItem };

            // Try moving into free slot OR swapping with any unlocked employee in compTo
            const empCandidates = [];
            if (destStaff.length < compTo.maxSlots) {
              empCandidates.push({ ...curEmp, [specEmp.id]: compTo.id });
            }
            for (const other of destStaff) {
              if (isEmpLocked(other)) continue;
              empCandidates.push({ ...curEmp, [specEmp.id]: compTo.id, [other.id]: fromCid });
            }

            const d1RawPen = enforceFullSelfSufficiency
              ? computeRawDeficitStats(curItems, curEmp, curTools).penalty
              : 0;
            for (const trialEmp of empCandidates) {
              if (enforceFullSelfSufficiency) {
                const nextPen = computeRawDeficitStats(trialItems, trialEmp, curTools).penalty;
                if (nextPen > d1RawPen + 0.5) continue;
              }
              const stats = evaluateStateDelta(
                curItems,
                curEmp,
                curTools,
                trialItems,
                trialEmp,
                curTools,
                [fromCid, compTo.id]
              );
              if (
                stats.netHorizonEffCC > 0.25 &&
                stats.netHorizonRealCC > 0.25 &&
                stats.steadyDeltaRealCC > 0 &&
                (!bestCoupled || stats.netHorizonEffCC > bestCoupled.effCC)
              ) {
                bestCoupled = { effCC: stats.netHorizonEffCC, trialItems, trialEmp };
              }
            }
          }

          if (bestCoupled) {
            Object.assign(curItems, bestCoupled.trialItems);
            Object.assign(curEmp, bestCoupled.trialEmp);
            changedThisPass = true;
          }
        }

        // Step D2: Escape empty/underutilized company traps:
        const topStableItems = effectiveOptimizeMoves
          ? Array.from(econByCode.values())
              .filter((e) => !e.avoidSwitchInto && e.realCcPerPP > 0)
              .sort((a, b) => b.effectiveCcPerPP - a.effectiveCcPerPP)
              .slice(0, 3)
              .map((e) => e.code)
          : [];

        if (effectiveOptimizeMoves) for (const compTo of companies) {
          if (isCompLocked(compTo.id)) continue;
          const toStaff = membersOf(compTo.id, curEmp);
          const freeSlots = compTo.maxSlots - toStaff.length;
          if (freeSlots <= 0) continue;

          let bestJoint = null;

          for (const compFrom of companies) {
            if (compFrom.id === compTo.id) continue;
            const movable = membersOf(compFrom.id, curEmp).filter((e) => !isEmpLocked(e));
            if (movable.length === 0) continue;

            const itemSet = new Set([curItems[compFrom.id], ...topStableItems]);
            for (const e of movable) {
              const specArg = getTraitArg(e, 'specialist');
              if (specArg && econByCode.has(specArg)) itemSet.add(specArg);
            }

            const subsets = [movable.slice(0, freeSlots)];
            if (movable.length > 1) {
              for (const e of movable) subsets.push([e]);
            }

            for (const targetItem of itemSet) {
              if (targetItem === curItems[compTo.id]) continue;
              const econ = econByCode.get(targetItem);
              if (!econ || (targetItem !== initialItems[compTo.id] && econ.avoidSwitchInto)) continue;

              const d2RawPen = enforceFullSelfSufficiency
                ? computeRawDeficitStats(curItems, curEmp, curTools).penalty
                : 0;
              for (const subset of subsets) {
                const trialItems = { ...curItems, [compTo.id]: targetItem };
                const trialEmp = { ...curEmp };
                for (const e of subset) trialEmp[e.id] = compTo.id;

                if (enforceFullSelfSufficiency) {
                  const nextPen = computeRawDeficitStats(trialItems, trialEmp, curTools).penalty;
                  if (nextPen > d2RawPen + 0.5) continue;
                }

                const stats = evaluateStateDelta(
                  curItems,
                  curEmp,
                  curTools,
                  trialItems,
                  trialEmp,
                  curTools,
                  [compFrom.id, compTo.id]
                );
                if (
                  stats.netHorizonEffCC > 0.25 &&
                  stats.netHorizonRealCC > 0.25 &&
                  stats.steadyDeltaRealCC > 0 &&
                  (!bestJoint || stats.netHorizonEffCC > bestJoint.effCC)
                ) {
                  bestJoint = {
                    effCC: stats.netHorizonEffCC,
                    compToId: compTo.id,
                    targetItem,
                    trialEmp,
                  };
                }
              }
            }
          }

          if (bestJoint) {
            curItems[bestJoint.compToId] = bestJoint.targetItem;
            Object.assign(curEmp, bestJoint.trialEmp);
            changedThisPass = true;
          }
        }
      }

      if (!changedThisPass) break;
    }

    // Role-swap pass: if two unlocked companies ended up swapped relative to their original items,
    // swapping their final items & staff saves 5-10 cc in switch fees and avoids unnecessary moves!
    if (effectiveAllowItemChanges && effectiveOptimizeMoves) {
      let swapped = true;
      while (swapped) {
        swapped = false;
        for (let i = 0; i < companies.length; i++) {
          const cA = companies[i];
          if (isCompLocked(cA.id)) continue;
          for (let j = i + 1; j < companies.length; j++) {
            const cB = companies[j];
            if (isCompLocked(cB.id)) continue;
            if (curItems[cA.id] === curItems[cB.id]) continue;
            if (curItems[cA.id] !== initialItems[cB.id] && curItems[cB.id] !== initialItems[cA.id]) continue;

            const staffA = membersOf(cA.id, curEmp);
            const staffB = membersOf(cB.id, curEmp);
            if (staffA.length > cB.maxSlots || staffB.length > cA.maxSlots) continue;
            if (staffA.some(isEmpLocked) || staffB.some(isEmpLocked)) continue;

            const trialItems = { ...curItems, [cA.id]: curItems[cB.id], [cB.id]: curItems[cA.id] };
            const trialEmp = { ...curEmp };
            for (const e of staffA) trialEmp[e.id] = cB.id;
            for (const e of staffB) trialEmp[e.id] = cA.id;

            const stats = evaluateStateDelta(
              curItems,
              curEmp,
              curTools,
              trialItems,
              trialEmp,
              curTools,
              [cA.id, cB.id]
            );
            if (stats.netHorizonRealCC > 0.05) {
              Object.assign(curItems, trialItems);
              Object.assign(curEmp, trialEmp);
              swapped = true;
            }
          }
        }
      }
    }

    // Final hammer matching + dead-weight pruning
    curTools = effectiveOptimizeTools ? solveToolsForState(curItems, curEmp) : { ...initialTools };

    if (effectiveAllowItemChanges) {
      for (const comp of companies) {
        if (isCompLocked(comp.id)) continue;
        if (curItems[comp.id] === initialItems[comp.id]) continue;
        const reverted = { ...curItems, [comp.id]: initialItems[comp.id] };
        if (enforceFullSelfSufficiency) {
          const beforePen = computeRawDeficitStats(curItems, curEmp, curTools).penalty;
          const afterPen = computeRawDeficitStats(reverted, curEmp, curTools).penalty;
          if (afterPen > beforePen + 0.5) continue;
        }
        const stats = evaluateStateDelta(reverted, curEmp, curTools, curItems, curEmp, curTools, [comp.id]);
        if (stats.netHorizonRealCC <= 0.25 || stats.steadyDeltaRealCC <= 0) {
          curItems[comp.id] = initialItems[comp.id];
        }
      }
    }

    let pruned = effectiveOptimizeMoves;
    while (pruned) {
      pruned = false;
      for (const emp of unlockedEmps) {
        const targetCid = curEmp[emp.id];
        const homeCid = initialAssign[emp.id];
        if (targetCid === homeCid) continue;
        if (membersOf(homeCid, curEmp).length >= compById.get(homeCid).maxSlots) continue;
        const reverted = { ...curEmp, [emp.id]: homeCid };
        if (goalTargets.length > 0) {
          const beforePen = computeSelfSufficiencyPenalty(curItems, curEmp, curTools).penalty;
          const afterPen = computeSelfSufficiencyPenalty(curItems, reverted, curTools).penalty;
          if (afterPen > beforePen + 0.5) continue;
        }
        if (enforceFullSelfSufficiency) {
          const beforePen = computeRawDeficitStats(curItems, curEmp, curTools).penalty;
          const afterPen = computeRawDeficitStats(curItems, reverted, curTools).penalty;
          if (afterPen > beforePen + 0.5) continue;
        }
        const stats = evaluateStateDelta(curItems, curEmp, curTools, curItems, reverted, curTools, [targetCid, homeCid]);
        if (stats.netHorizonRealCC >= -0.05) {
          Object.assign(curEmp, reverted);
          pruned = true;
        }
      }
    }

    curTools = effectiveOptimizeTools ? solveToolsForState(curItems, curEmp) : { ...initialTools };
    const totalStats = evaluateStateDelta(
      initialItems,
      initialAssign,
      initialTools,
      curItems,
      curEmp,
      curTools,
      companies.map((c) => c.id)
    );
    return { curItems, curEmp, curTools, totalStats };
  };

  const isBetterSolution = (cand, best) => {
    if (enforceFullSelfSufficiency) {
      const candPen = computeRawDeficitStats(cand.curItems, cand.curEmp, cand.curTools).penalty;
      const bestPen = computeRawDeficitStats(best.curItems, best.curEmp, best.curTools).penalty;
      if (candPen < bestPen - 0.5) return true;
      if (candPen > bestPen + 0.5) return false;
      return cand.totalStats.netHorizonEffCC > best.totalStats.netHorizonEffCC + 0.05;
    }
    return (
      cand.totalStats.netHorizonEffCC > best.totalStats.netHorizonEffCC + 0.05 &&
      cand.totalStats.netHorizonRealCC > best.totalStats.netHorizonRealCC + 0.05
    );
  };

  // Seed 1: Start from actual current company items (or goal-assigned items in Self-Sufficiency mode)
  let bestSolution = runOptimizationFromSeed(goalSeedItems, initialAssign);

  // Seed 2 (when item switching & employee moves are both enabled): Pre-seed unlocked companies
  // to top Raw/Product mix matching Craftsman/Laborer balance so coupled optima are never missed!
  if (effectiveAllowItemChanges && effectiveOptimizeMoves && companies.length >= 2 && candidateItemCodes.length >= 2) {
    const bestRawEcon = Array.from(econByCode.values())
      .filter((e) => e.isRaw && !e.avoidSwitchInto && e.realCcPerPP > 0)
      .sort((a, b) => b.effectiveCcPerPP - a.effectiveCcPerPP)[0];
    const bestProdEcon = Array.from(econByCode.values())
      .filter((e) => !e.isRaw && !e.avoidSwitchInto && e.realCcPerPP > 0)
      .sort((a, b) => b.effectiveCcPerPP - a.effectiveCcPerPP)[0];

    if (bestRawEcon && bestProdEcon) {
      const craftCount = validEmps.filter((e) => hasTrait(e, 'craftsman')).length;
      const unlockedComps = companies.filter((c) => !isCompLocked(c.id));
      const prodCompanyQuota = Math.min(
        unlockedComps.length,
        Math.max(1, Math.round(craftCount / Math.max(1, unlockedComps[0]?.maxSlots || 3)))
      );
      const seedItems = { ...goalSeedItems };
      unlockedComps.forEach((c, idx) => {
        seedItems[c.id] = idx < prodCompanyQuota ? bestProdEcon.code : bestRawEcon.code;
      });
      const altSolution = runOptimizationFromSeed(seedItems, initialAssign);
      if (isBetterSolution(altSolution, bestSolution)) {
        bestSolution = altSolution;
      }
    }
  }

  // Extra seeds for Full Optimizer `requireSelfSufficient`: Pure-Raw & exact-ratio Raw+Product pairs
  if (enforceFullSelfSufficiency && effectiveAllowItemChanges) {
    const unlockedComps = companies.filter((c) => !isCompLocked(c.id));
    const sortedRaws = Array.from(econByCode.values())
      .filter((e) => e.isRaw && !e.avoidSwitchInto)
      .sort((a, b) => b.effectiveCcPerPP - a.effectiveCcPerPP);
    const bestGlobalRaw = sortedRaws[0];

    if (unlockedComps.length > 0 && bestGlobalRaw) {
      // Seed Pure-Raw: every unlocked company produces its best raw item (favoring deposit match)
      const pureRawSeed = { ...initialItems };
      for (const c of unlockedComps) {
        let bestCode = bestGlobalRaw.code;
        let bestScore = bestGlobalRaw.effectiveCcPerPP * (1 + (Number(c.baseCompanyBonusPct) || 0) / 100);
        if (c.depositItemCode && econByCode.get(c.depositItemCode)?.isRaw && !econByCode.get(c.depositItemCode)?.avoidSwitchInto) {
          const depEcon = econByCode.get(c.depositItemCode);
          const depScore = depEcon.effectiveCcPerPP * (1 + ((Number(c.baseCompanyBonusPct) || 0) + (Number(c.depositBonusPct) || 30)) / 100);
          if (depScore > bestScore) bestCode = depEcon.code;
        }
        pureRawSeed[c.id] = bestCode;
      }
      const pureRawSol = runOptimizationFromSeed(pureRawSeed, initialAssign);
      if (isBetterSolution(pureRawSol, bestSolution)) {
        bestSolution = pureRawSol;
      }
    }

    if (unlockedComps.length >= 2) {
      // Seed Balanced Raw+Product for top 2 single-raw manufactured products
      const topSingleProds = Array.from(econByCode.values())
        .filter((e) => !e.isRaw && !e.avoidSwitchInto && e.realCcPerPP > 0 && getSingleRawNeed(e.code))
        .sort((a, b) => b.effectiveCcPerPP - a.effectiveCcPerPP)
        .slice(0, 2);

      for (const prodEcon of topSingleProds) {
        const need = getSingleRawNeed(prodEcon.code);
        const rawCode = need.matCode;
        const rawPP = Number(gameItems?.[rawCode]?.productionPoints) || 1;
        const prodPP = Number(gameItems?.[prodEcon.code]?.productionPoints) || 1;
        const rawShare = (need.qty * rawPP) / Math.max(1e-6, prodPP + need.qty * rawPP);
        const rawCount = Math.max(1, Math.min(unlockedComps.length - 1, Math.ceil(unlockedComps.length * rawShare)));

        const ranked = [...unlockedComps].sort((a, b) => {
          const scoreA = (a.depositItemCode === rawCode ? 100 : 0) + (Number(a.autoEngineLvl) || 0) * 5;
          const scoreB = (b.depositItemCode === rawCode ? 100 : 0) + (Number(b.autoEngineLvl) || 0) * 5;
          return scoreB - scoreA;
        });
        const balSeed = { ...initialItems };
        ranked.forEach((c, idx) => {
          balSeed[c.id] = idx < rawCount ? rawCode : prodEcon.code;
        });
        const balSol = runOptimizationFromSeed(balSeed, initialAssign);
        if (isBetterSolution(balSol, bestSolution)) {
          bestSolution = balSol;
        }
      }
    }
  }

  // Post-Seed Safety Net for Full Optimizer `requireSelfSufficient`:
  // If any raw deficit still remains (e.g. from locked companies or mismatched capacities),
  // iteratively convert unlocked companies to cover the deficit or stop making deficit products.
  if (enforceFullSelfSufficiency && effectiveAllowItemChanges) {
    const bestRawCode =
      Array.from(econByCode.values())
        .filter((e) => e.isRaw)
        .sort((a, b) => b.realCcPerPP - a.realCcPerPP)[0]?.code || null;

    for (let step = 0; step < companies.length; step++) {
      const curStats = computeRawDeficitStats(bestSolution.curItems, bestSolution.curEmp, bestSolution.curTools);
      if (curStats.penalty <= 0.5 || !curStats.worstMat) break;

      const worstMat = curStats.worstMat;
      let bestFix = null;

      for (const comp of companies) {
        if (isCompLocked(comp.id)) continue;
        const curCode = bestSolution.curItems[comp.id];
        const candCodes = new Set();
        if (curCode !== worstMat && econByCode.has(worstMat)) candCodes.add(worstMat);
        const curNeeds = gameItems?.[curCode]?.productionNeeds;
        if (curNeeds && Number(curNeeds[worstMat]) > 0 && bestRawCode && curCode !== bestRawCode) {
          candCodes.add(bestRawCode);
        }

        for (const nextCode of candCodes) {
          const trialItems = { ...bestSolution.curItems, [comp.id]: nextCode };
          const trialTools = effectiveOptimizeTools ? solveToolsForState(trialItems, bestSolution.curEmp) : bestSolution.curTools;
          const nextPen = computeRawDeficitStats(trialItems, bestSolution.curEmp, trialTools).penalty;
          if (nextPen >= curStats.penalty - 0.5) continue;
          const totalStats = evaluateStateDelta(
            initialItems,
            initialAssign,
            initialTools,
            trialItems,
            bestSolution.curEmp,
            trialTools,
            companies.map((c) => c.id)
          );
          if (
            !bestFix ||
            nextPen < bestFix.penalty - 0.5 ||
            (Math.abs(nextPen - bestFix.penalty) <= 0.5 && totalStats.steadyDeltaRealCC > bestFix.totalStats.steadyDeltaRealCC)
          ) {
            bestFix = {
              penalty: nextPen,
              curItems: trialItems,
              curEmp: bestSolution.curEmp,
              curTools: trialTools,
              totalStats,
            };
          }
        }
      }

      if (!bestFix) break;
      bestSolution = {
        curItems: bestFix.curItems,
        curEmp: bestFix.curEmp,
        curTools: bestFix.curTools,
        totalStats: bestFix.totalStats,
      };
    }
  }

  // Post-Pass Self-Sufficiency Rescue: exhaust ALL remaining unlocked companies (AE + employees + hammers)
  // to cover any remaining goal shortfall BEFORE ever falling back to Self-Work!
  if (runMode === 'self_sufficiency' && goalTargets.length > 0) {
    for (let rescueStep = 0; rescueStep < companies.length; rescueStep++) {
      const curDeficit = computeGoalDeficitPP(
        bestSolution.curItems,
        bestSolution.curEmp,
        bestSolution.curTools
      );
      if (curDeficit <= 0.05) break;

      // Find the goal with the largest remaining PP deficit
      const ppByItem = new Map();
      for (const c of companies) {
        const s = evaluateCompanySeries(c.id, bestSolution.curItems, bestSolution.curEmp, bestSolution.curTools);
        const ic = bestSolution.curItems[c.id];
        ppByItem.set(ic, (ppByItem.get(ic) || 0) + (s.dailyPP[days - 1] || 0));
      }
      let worstGoal = null;
      let worstDef = 0;
      for (const g of goalTargets) {
        const def = g.requiredDailyPP - (ppByItem.get(g.itemCode) || 0);
        if (def > worstDef + 0.05) {
          worstDef = def;
          worstGoal = g;
        }
      }
      if (!worstGoal) break;

      // Recruit the best remaining unlocked company (preferring high AE, deposit match, and staff capacity)
      const freeComps = companies.filter(
        (c) => !isCompLocked(c.id) && bestSolution.curItems[c.id] !== worstGoal.itemCode
      );
      if (freeComps.length === 0) break;

      freeComps.sort((a, b) => {
        const scoreFree = (c) => {
          const aePP = (Number(c.autoEngineLvl) || 0) * 24;
          const staffPP =
            evaluateCompanySeries(
              c.id,
              bestSolution.curItems,
              bestSolution.curEmp,
              bestSolution.curTools
            ).dailyPP[days - 1] || 0;
          const depBonus = c.depositItemCode === worstGoal.itemCode ? 60 : 0;
          const sameInit = initialItems[c.id] === worstGoal.itemCode ? 40 : 0;
          return aePP * 2 + staffPP + depBonus + sameInit + (Number(c.maxSlots) || 0) * 5;
        };
        return scoreFree(b) - scoreFree(a);
      });

      const recruited = freeComps[0];
      const nextSeedItems = { ...bestSolution.curItems, [recruited.id]: worstGoal.itemCode };
      effectiveLockedCompIds.add(recruited.id);
      const rescued = runOptimizationFromSeed(nextSeedItems, bestSolution.curEmp);
      const nextDeficit = computeGoalDeficitPP(rescued.curItems, rescued.curEmp, rescued.curTools);
      if (nextDeficit < curDeficit - 0.05) {
        bestSolution = rescued;
      } else {
        effectiveLockedCompIds.delete(recruited.id);
        break;
      }
    }
  }

  const { curItems, curEmp } = bestSolution;
  let curTools = bestSolution.curTools;

  // === BUILD OUTPUTS & DECOMPOSED EXECUTION PLAN ===
  const allCids = companies.map((c) => c.id);
  const baselineByComp = new Map();
  const finalByComp = new Map();
  let currentDailyCC = 0;
  let optimizedSteadyDailyCC = 0;
  let totalSwitchFeeCC = 0;

  for (const cid of allCids) {
    const b = evaluateCompanySeries(cid, initialItems, initialAssign, initialTools);
    const f = evaluateCompanySeries(cid, curItems, curEmp, curTools);
    baselineByComp.set(cid, b);
    finalByComp.set(cid, f);
    currentDailyCC += b.dailyRealCC[0] || 0;
    optimizedSteadyDailyCC += f.dailyRealCC[days - 1] || 0;
    if (curItems[cid] !== initialItems[cid]) totalSwitchFeeCC += switchCost;
  }

  const portfolioStats = evaluateStateDelta(
    initialItems,
    initialAssign,
    initialTools,
    curItems,
    curEmp,
    curTools,
    allCids,
    baselineByComp
  );

  // 1. Company Item Change Recommendations (evaluated cleanly with final staff & hammers)
  const itemChanges = [];
  for (const comp of companies) {
    const oldItem = initialItems[comp.id];
    const newItem = curItems[comp.id];
    if (oldItem === newItem) continue;

    const beforeItems = { ...curItems, [comp.id]: oldItem };
    const stats = evaluateStateDelta(beforeItems, curEmp, curTools, curItems, curEmp, curTools, [comp.id]);
    const oldEcon = econByCode.get(oldItem);
    const newEcon = econByCode.get(newItem);

    const reasons = [];
    if (oldEcon && newEcon) {
      reasons.push(
        `${formatItemLabel(newItem)} ${newEcon.realCcPerPP.toFixed(4)} vs ${formatItemLabel(oldItem)} ${oldEcon.realCcPerPP.toFixed(4)} cc/PP`
      );
    }
    const finalStaff = membersOf(comp.id, curEmp);
    for (const e of finalStaff) {
      if (hasTrait(e, 'specialist') && getTraitArg(e, 'specialist') === newItem) {
        reasons.push(`${e.name.split(' ')[0]} is ${formatItemLabel(newItem)} Specialist (+3 Prod, +5 hap)`);
      } else if (hasTrait(e, 'craftsman') && oldEcon?.isRaw && !newEcon?.isRaw) {
        reasons.push(`${e.name.split(' ')[0]} Craftsman (+4 Prod swing)`);
      } else if (hasTrait(e, 'laborer') && !oldEcon?.isRaw && newEcon?.isRaw) {
        reasons.push(`${e.name.split(' ')[0]} Laborer (+4 Prod swing)`);
      }
    }
    if (comp.depositItemCode && comp.depositItemCode === newItem) {
      reasons.push(`Region deposit (+${comp.depositBonusPct || 30}%)`);
    }

    itemChanges.push({
      company: comp,
      fromItem: oldItem,
      toItem: newItem,
      fromLabel: formatItemLabel(oldItem),
      toLabel: formatItemLabel(newItem),
      toStabilityLabel: newEcon?.stabilityLabel || 'Balanced',
      toStabilityStatus: newEcon?.stabilityStatus || 'steady',
      switchCostCC: switchCost,
      day1DeltaCC: stats.day1DeltaRealCC,
      steadyDeltaCC: stats.steadyDeltaRealCC,
      netHorizonCC: stats.netHorizonRealCC,
      breakEvenDay: stats.breakEvenDay,
      worseInitially: stats.worseInitially,
      reasons,
    });
  }
  itemChanges.sort((a, b) => b.netHorizonCC - a.netHorizonCC);

  // 2. Decompose Employee Moves (initialAssign -> curEmp) directly with ZERO duplicate employees
  const stepAssign = { ...initialAssign };
  const pending = new Set(validEmps.filter((e) => curEmp[e.id] !== stepAssign[e.id]).map((e) => e.id));
  const moveSteps = [];

  const buildMoveReasons = (beforeMap, afterMap, moveList, touchedCids) => {
    const reasons = [];
    const movedIds = new Set(moveList.map((m) => m.emp.id));
    for (const m of moveList) {
      const fromC = withCompanyItem(m.fromComp, curItems[m.fromComp.id], gameItems);
      const toC = withCompanyItem(m.toComp, curItems[m.toComp.id], gameItems);
      const beforeOthers = membersOf(m.fromComp.id, beforeMap).filter((o) => o.id !== m.emp.id);
      const afterOthers = membersOf(m.toComp.id, afterMap).filter((o) => o.id !== m.emp.id);
      const specOverride = ignoreSpecialization ? MAX_SPEC_PCT : null;
      const bef = evaluatePlacementEffects(m.emp, beforeOthers, fromC, specOverride);
      const aft = evaluatePlacementEffects(m.emp, afterOthers, toC, specOverride);
      const diffs = summarizeEffectDiff(bef, aft, m.emp, m.toComp.id !== m.emp.companyId);
      if (diffs.length > 0) {
        reasons.push(`${m.emp.name.split(' ')[0]}: ${diffs.slice(0, 3).join(', ')}`);
      }
    }
    for (const cid of new Set(touchedCids)) {
      const comp = withCompanyItem(compById.get(cid), curItems[cid], gameItems);
      const stayers = membersOf(cid, afterMap).filter((e) => !movedIds.has(e.id) && beforeMap[e.id] === cid);
      for (const stayer of stayers) {
        const beforeOthers = membersOf(cid, beforeMap).filter((o) => o.id !== stayer.id);
        const afterOthers = membersOf(cid, afterMap).filter((o) => o.id !== stayer.id);
        const bef = evaluatePlacementEffects(stayer, beforeOthers, comp);
        const aft = evaluatePlacementEffects(stayer, afterOthers, comp);
        const diffs = summarizeEffectDiff(bef, aft, stayer, false);
        if (diffs.length > 0) {
          reasons.push(`${stayer.name.split(' ')[0]} (stayer): ${diffs.slice(0, 2).join(', ')}`);
        }
      }
    }
    if (reasons.length === 0) reasons.push('Higher value good / better team synergy');
    return reasons;
  };

  while (pending.size > 0) {
    let chosen = null;

    // Priority 1: Direct move into open slot
    for (const empId of pending) {
      const fromCid = stepAssign[empId];
      const toCid = curEmp[empId];
      const toComp = compById.get(toCid);
      if (membersOf(toCid, stepAssign).length >= toComp.maxSlots) continue;
      const nextMap = { ...stepAssign, [empId]: toCid };
      const touched = [fromCid, toCid];
      const stats = evaluateStateDelta(curItems, stepAssign, curTools, curItems, nextMap, curTools, touched);
      if (!chosen || stats.netHorizonRealCC > chosen.stats.netHorizonRealCC) {
        chosen = {
          type: 'move',
          nextMap,
          touched,
          stats,
          moveList: [{ emp: empById.get(empId), fromComp: compById.get(fromCid), toComp }],
        };
      }
    }

    // Priority 2: Direct 2-way swap
    if (!chosen) {
      const arr = Array.from(pending);
      for (let i = 0; i < arr.length; i++) {
        const idA = arr[i];
        const fromA = stepAssign[idA];
        const toA = curEmp[idA];
        for (let j = i + 1; j < arr.length; j++) {
          const idB = arr[j];
          if (stepAssign[idB] === toA && curEmp[idB] === fromA) {
            const nextMap = { ...stepAssign, [idA]: toA, [idB]: fromA };
            const touched = [fromA, toA];
            const stats = evaluateStateDelta(curItems, stepAssign, curTools, curItems, nextMap, curTools, touched);
            if (!chosen || stats.netHorizonRealCC > chosen.stats.netHorizonRealCC) {
              chosen = {
                type: 'swap',
                nextMap,
                touched,
                stats,
                moveList: [
                  { emp: empById.get(idA), fromComp: compById.get(fromA), toComp: compById.get(toA) },
                  { emp: empById.get(idB), fromComp: compById.get(toA), toComp: compById.get(fromA) },
                ],
              };
            }
          }
        }
      }
    }

    // Priority 3: Shortest k-way rotation (k >= 3)
    if (!chosen) {
      const adj = new Map();
      for (const empId of pending) {
        const fromCid = stepAssign[empId];
        const toCid = curEmp[empId];
        if (!adj.has(fromCid)) adj.set(fromCid, []);
        adj.get(fromCid).push({ emp: empById.get(empId), fromCid, toCid });
      }
      const cycle = findShortestCycle(adj);
      if (!cycle || cycle.length === 0) break;
      const nextMap = { ...stepAssign };
      const touched = [];
      const moveList = [];
      for (const edge of cycle) {
        nextMap[edge.emp.id] = edge.toCid;
        touched.push(edge.fromCid, edge.toCid);
        moveList.push({ emp: edge.emp, fromComp: compById.get(edge.fromCid), toComp: compById.get(edge.toCid) });
      }
      const stats = evaluateStateDelta(curItems, stepAssign, curTools, curItems, nextMap, curTools, touched);
      chosen = { type: moveList.length === 2 ? 'swap' : 'rotation', nextMap, touched, stats, moveList };
    }

    let executionPlan = null;
    if (chosen.type === 'rotation' && chosen.moveList.length >= 3) {
      const orderedMoves = chosen.moveList;
      const hubComp = orderedMoves[0].fromComp;
      const cycleCompIds = new Set(orderedMoves.map((m) => m.fromComp.id));
      const executionSwaps = [];

      for (let i = 0; i < orderedMoves.length - 1; i++) {
        const leftMove = orderedMoves[i];
        const rightMove = orderedMoves[i + 1];
        const isFinal = i === orderedMoves.length - 2;
        executionSwaps.push({
          subIndex: i + 1,
          hubCompany: hubComp,
          leftEmployee: leftMove.emp,
          leftRelocated: i > 0,
          rightEmployee: rightMove.emp,
          rightCompany: rightMove.fromComp,
          rightItemLabel: formatItemLabel(curItems[rightMove.fromComp.id]),
          leftFinalCompany: leftMove.toComp,
          leftFinalItemLabel: formatItemLabel(curItems[leftMove.toComp.id]),
          rightLandsFinal: isFinal,
          rightFinalCompany: isFinal ? hubComp : null,
          rightFinalItemLabel: isFinal ? formatItemLabel(curItems[hubComp.id]) : null,
          nextWaitingEmployee: isFinal ? null : rightMove.emp,
        });
      }

      // Optional open-slot alternative (direct moves, no swaps) if any company outside the cycle has free space
      let parkComp = null;
      let maxFreeSlots = 0;
      for (const c of companies) {
        if (cycleCompIds.has(c.id)) continue;
        const free = (Number(c.maxSlots) || 0) - membersOf(c.id, stepAssign).length;
        if (free > maxFreeSlots) {
          maxFreeSlots = free;
          parkComp = c;
        }
      }

      let openSlotPlan = null;
      if (parkComp) {
        const openSlotSteps = [
          {
            action: 'park',
            employee: orderedMoves[0].emp,
            fromCompany: orderedMoves[0].fromComp,
            toCompany: parkComp,
            toItemLabel: formatItemLabel(curItems[parkComp.id]),
            note: `Temp open slot — frees ${orderedMoves[0].fromComp.name}`,
          },
        ];
        for (let j = orderedMoves.length - 1; j >= 1; j--) {
          openSlotSteps.push({
            action: 'place',
            employee: orderedMoves[j].emp,
            fromCompany: orderedMoves[j].fromComp,
            toCompany: orderedMoves[j].toComp,
            toItemLabel: formatItemLabel(curItems[orderedMoves[j].toComp.id]),
            note: 'Into freed slot',
          });
        }
        openSlotSteps.push({
          action: 'place',
          employee: orderedMoves[0].emp,
          fromCompany: parkComp,
          toCompany: orderedMoves[0].toComp,
          toItemLabel: formatItemLabel(curItems[orderedMoves[0].toComp.id]),
          note: 'Complete rotation',
        });
        openSlotPlan = { parkCompany: parkComp, steps: openSlotSteps };
      }

      executionPlan = {
        hubCompany: hubComp,
        swapCount: executionSwaps.length,
        swaps: executionSwaps,
        openSlotPlan,
      };
    }

    moveSteps.push({
      stepNumber: moveSteps.length + 1,
      type: chosen.type,
      employee: chosen.moveList[0].emp,
      swapEmployee: chosen.type === 'swap' ? chosen.moveList[1]?.emp || null : null,
      fromCompany: chosen.moveList[0].fromComp,
      toCompany: chosen.moveList[0].toComp,
      moves: chosen.moveList.map((m) => ({
        employee: m.emp,
        fromCompany: m.fromComp,
        toCompany: m.toComp,
        toItemLabel: formatItemLabel(curItems[m.toComp.id]),
      })),
      executionPlan,
      reasons: buildMoveReasons(stepAssign, chosen.nextMap, chosen.moveList, chosen.touched),
      netHorizonCC: chosen.stats.netHorizonRealCC,
      day1DeltaCC: chosen.stats.day1DeltaRealCC,
      steadyDeltaCC: chosen.stats.steadyDeltaRealCC,
      breakEvenDay: chosen.stats.breakEvenDay,
      worseInitially: chosen.stats.worseInitially,
    });

    for (const m of chosen.moveList) pending.delete(m.emp.id);
    Object.assign(stepAssign, chosen.nextMap);
  }

  // 3. Hammer Assignment Changes (evaluated at FINAL optimized companies & items)
  const movedToByOriginalOwnerId = new Map();
  for (const emp of validEmps) {
    const recTool = curTools[emp.id];
    if (recTool && recTool.source === 'equipped' && recTool.currentOwnerId && recTool.currentOwnerId !== emp.id) {
      movedToByOriginalOwnerId.set(recTool.currentOwnerId, {
        employeeName: emp.name,
        companyName: compById.get(curEmp[emp.id])?.name || '',
      });
    }
  }

  const toolRows = validEmps.map((emp) => {
    const finalCid = curEmp[emp.id];
    const finalItem = curItems[finalCid];
    const finalComp = withCompanyItem(compById.get(finalCid), finalItem, gameItems);
    const others = membersOf(finalCid, curEmp).filter((o) => o.id !== emp.id);
    const homeFx = homeEffectsById.get(emp.id);
    const realCcPerPP = getRealCcPerPP(finalItem);

    const bareOut = computeEmployeePlacementOutput(emp, others, finalComp, homeFx, { dayIndex: toolEvalDay, toolOverride: null, ignoreSpecialization }).ptsH;
    const curOut = computeEmployeePlacementOutput(emp, others, finalComp, homeFx, {
      dayIndex: toolEvalDay,
      toolOverride: emp.tool || null,
      ignoreSpecialization,
    }).ptsH;
    const recTool = curTools[emp.id] || null;
    const recOut = computeEmployeePlacementOutput(emp, others, finalComp, homeFx, {
      dayIndex: toolEvalDay,
      toolOverride: recTool,
      ignoreSpecialization,
    }).ptsH;

    const hasCur = Boolean(emp.tool && isWorkingTool(emp.tool));
    const currentToolHurts = hasCur && curOut < bareOut - 1e-5;
    const samePct =
      hasCur && recTool && Math.abs((Number(recTool.bonusPct) || 0) - (Number(emp.tool.bonusPct) || 0)) < 0.05;

    let action = 'none';
    if (!recTool && hasCur) {
      action = currentToolHurts ? 'unequip_loss' : 'unequip';
    } else if (recTool && (recTool.currentOwnerId === emp.id || samePct)) {
      action = 'keep';
    } else if (recTool && recTool.source === 'inventory') {
      action = 'equip_inventory';
    } else if (recTool && recTool.source === 'equipped') {
      action = 'move_from_employee';
    }

    const deltaPP = recOut - curOut;
    const deltaCC = deltaPP * 24 * realCcPerPP;
    const movedTo = action === 'unequip' ? movedToByOriginalOwnerId.get(emp.id) || null : null;

    return {
      employee: emp,
      finalCompany: finalComp,
      finalItemLabel: formatItemLabel(finalItem),
      currentTool: emp.tool || null,
      recommendedTool: recTool,
      action,
      movedToEmployeeName: movedTo?.employeeName || null,
      movedToCompanyName: movedTo?.companyName || null,
      isHandy: hasTrait(emp, 'handy'),
      isImproviser: hasTrait(emp, 'improviser'),
      deltaFromCurrentPP: deltaPP,
      deltaFromCurrentCC: deltaCC,
    };
  });

  const toolChanges = toolRows
    .filter((r) => r.action !== 'none' && r.action !== 'keep')
    .sort((a, b) => b.deltaFromCurrentCC - a.deltaFromCurrentCC);

  // 4. Final Blueprint per company
  const blueprint = companies.map((comp) => {
    const oldItem = initialItems[comp.id];
    const newItem = curItems[comp.id];
    const newEcon = econByCode.get(newItem);
    const bSeries = baselineByComp.get(comp.id);
    const fSeries = finalByComp.get(comp.id);
    const staff = membersOf(comp.id, curEmp).map((e) => ({
      employee: e,
      movedFromCompany: e.companyId !== comp.id ? compById.get(e.companyId) : null,
      assignedTool: curTools[e.id] || null,
      isApiLocked: Boolean(e.isContractLocked),
      isManualLocked: Boolean(lockedEmployeeIds && lockedEmployeeIds.has(e.id)),
    }));
    return {
      company: comp,
      fromItem: oldItem,
      toItem: newItem,
      itemChanged: oldItem !== newItem,
      fromItemLabel: formatItemLabel(oldItem),
      toItemLabel: formatItemLabel(newItem),
      toCcPerPP: newEcon?.realCcPerPP ?? 0,
      toStabilityLabel: newEcon?.stabilityLabel || 'Balanced',
      toStabilityStatus: newEcon?.stabilityStatus || 'steady',
      isItemLocked: isCompLocked(comp.id),
      beforeDailyCC: bSeries?.dailyRealCC[0] || 0,
      afterSteadyDailyCC: fSeries?.dailyRealCC[days - 1] || 0,
      staff,
    };
  });

  // 5. Self-Sufficiency Fulfillment & Self-Work Fallback Report
  let selfSufficiencyReport = null;
  if (runMode === 'self_sufficiency' && goalTargets.length > 0) {
    const prodTotal = Math.max(1, Number(ownerSkills?.prodTotal) || 30);
    const prodLevel = Number(ownerSkills?.prodLevel) || 0;
    const dailyEnergyRegen = Math.max(10, (Number(ownerSkills?.energyHourlyRegen) || 10) * 24);
    const maxCompanyBonus = companies.reduce((m, c) => Math.max(m, Number(c.baseCompanyBonusPct) || 0), 0);

    let totalSelfWorkActions = 0;
    let totalSelfWorkEnergy = 0;

    const goalRows = goalTargets.map((g) => {
      let achievedDailyPP = 0;
      const producingCompanies = [];
      let bestBonusForItem = maxCompanyBonus;

      for (const c of companies) {
        if (curItems[c.id] === g.itemCode) {
          const fSeries = finalByComp.get(c.id);
          const pp = fSeries?.dailyPP[days - 1] || 0;
          achievedDailyPP += pp;
          producingCompanies.push(c.name);
          const vc = withCompanyItem(c, g.itemCode, gameItems);
          if ((vc.companyBonusPct || 0) > bestBonusForItem) {
            bestBonusForItem = vc.companyBonusPct || 0;
          }
        }
      }

      const achievedQty = achievedDailyPP / g.ppPerUnit;
      const shortfallQty = Math.max(0, g.targetQty - achievedQty);
      const shortfallPP = shortfallQty * g.ppPerUnit;
      const ppPerWork = prodTotal * (1 + bestBonusForItem / 100);
      const workActionsPerDay = shortfallPP > 0.01 ? Math.ceil(shortfallPP / Math.max(1, ppPerWork)) : 0;
      const energyPerDay = workActionsPerDay * 10;
      totalSelfWorkActions += workActionsPerDay;
      totalSelfWorkEnergy += energyPerDay;

      const econ = econByCode.get(g.itemCode);
      const buyUnitPrice = econ ? econ.bestAsk ?? econ.midPrice ?? econ.officialAvg ?? 0 : 0;
      const marketBuyShortfallCC = shortfallQty * buyUnitPrice;

      let status = 'met';
      if (shortfallQty > 0.01) {
        status = producingCompanies.length > 0 && energyPerDay <= dailyEnergyRegen ? 'self_work' : 'shortfall';
      }

      return {
        ...g,
        achievedDailyPP,
        achievedQty,
        shortfallQty,
        shortfallPP,
        producingCompanies,
        ppPerWork,
        workActionsPerDay,
        energyPerDay,
        marketBuyShortfallCC,
        status,
      };
    });

    const totalRequiredPP = goalRows.reduce((s, r) => s + r.requiredDailyPP, 0);
    const totalAchievedPP = goalRows.reduce((s, r) => s + r.achievedDailyPP, 0);
    const trappedSurplusPP = goalRows.reduce((s, r) => s + Math.max(0, r.achievedDailyPP - r.requiredDailyPP), 0);

    selfSufficiencyReport = {
      goals: goalRows,
      allMetByCompanies: goalRows.every((r) => r.status === 'met'),
      feasibleWithSelfWork:
        totalSelfWorkEnergy <= dailyEnergyRegen &&
        goalRows.every((r) => r.producingCompanies.length > 0 || r.status === 'met'),
      totalSelfWorkActions,
      totalSelfWorkEnergy,
      dailyEnergyRegen,
      ownerProdLevel: prodLevel,
      ownerProdTotal: prodTotal,
      totalRequiredPP,
      totalAchievedPP,
      trappedSurplusPP,
      selfSupplyRawInputs: Boolean(selfSupplyRawInputs),
    };
  }

  const currentDailyPPByComp = new Map();
  const optimizedDailyPPByComp = new Map();
  for (const cid of allCids) {
    currentDailyPPByComp.set(cid, baselineByComp.get(cid)?.dailyPP[0] || 0);
    optimizedDailyPPByComp.set(cid, finalByComp.get(cid)?.dailyPP[days - 1] || 0);
  }
  const currentSelfSufficiency = evaluatePortfolioSelfSufficiency({
    companies,
    itemMap: initialItems,
    dailyPPByCompId: currentDailyPPByComp,
    gameItems,
    econByCode,
    officialPrices,
  });
  const optimizedSelfSufficiency = evaluatePortfolioSelfSufficiency({
    companies,
    itemMap: curItems,
    dailyPPByCompId: optimizedDailyPPByComp,
    gameItems,
    econByCode,
    officialPrices,
  });

  return {
    runMode,
    requireSelfSufficient: enforceFullSelfSufficiency,
    horizonDays: days,
    pricingMode,
    stabilityMode,
    switchCostCC: totalSwitchFeeCC,
    currentDailyCC,
    optimizedSteadyDailyCC,
    steadyDailyGainCC: optimizedSteadyDailyCC - currentDailyCC,
    totalNetHorizonCC: portfolioStats.netHorizonRealCC,
    portfolioBreakEvenDay: portfolioStats.breakEvenDay,
    lockedEmpCount: validEmps.filter(isEmpLocked).length,
    lockedCompCount: companies.filter((c) => Boolean(lockedCompanyIds && lockedCompanyIds.has(c.id))).length,
    totalToolsScanned: allTools.length,
    finalItems: curItems,
    finalAssignment: curEmp,
    finalTools: curTools,
    itemChanges,
    moveSteps,
    toolChanges,
    toolRows,
    blueprint,
    selfSufficiencyReport,
    currentSelfSufficiency,
    optimizedSelfSufficiency,
    econByCode,
    optMetric: useRawPPMetric ? 'pp' : 'cc',
  };
}
