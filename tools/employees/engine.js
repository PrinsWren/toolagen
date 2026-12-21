/**
 * Toolagen — WarEra v0.28+ Employee Manager & Tool Optimizer Engine
 *
 * Implements WarEra's exact placement & trait rules anchored directly to each
 * employee's in-game `estimate.production` (`ptsH`), `breakdown.production`,
 * `productionBonus`, `happinessBreakdown`, and `specializations`:
 *   hourlyPP = (Production / 4) * (1 + bonusPct / 100)
 *
 * Covers:
 * 1. Universal Hammer assignment (equipped + unequipped inventory hammers)
 *    ranked Best -> Worst, including Handy (+40% with tool) and Improviser
 *    (+25% without tool — loses output with <25% tools).
 * 2. Multi-step company move & swap optimizer across an X-day horizon,
 *    modeling specialization ramp (+1%/day, x2 with Quick Study, up to +20%),
 *    Creature of Habit (-30% for 3 days), Veteran (+20% after 30d),
 *    Talks to Machines (2x Automated Engine solo), and all coworker traits.
 */

const PROD_DIVISOR = 4;
const NEUTRAL_HAPPINESS = 50;
const ANCHOR_THRESHOLD = 30;
const MAX_SPEC_PCT = 20;
const HABIT_PENALTY_PCT = 30;
const HABIT_PENALTY_DAYS = 3;
const HANDY_BONUS_PCT = 40;
const IMPROVISER_BARE_PCT = 25;
const MAX_OPTIMIZER_STEPS = 30;

export const HAMMER_TIERS = [
  { key: 'common', label: 'Common', typicalPct: 5, range: '3–6%' },
  { key: 'uncommon', label: 'Uncommon', typicalPct: 10, range: '7–12%' },
  { key: 'rare', label: 'Rare', typicalPct: 18, range: '13–22%' },
  { key: 'epic', label: 'Epic', typicalPct: 29, range: '23–35%' },
  { key: 'legendary', label: 'Legendary', typicalPct: 43, range: '36–50%' },
  { key: 'mythic', label: 'Mythic', typicalPct: 58, range: '51–65%' },
];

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

const EMP_ITEM_LABELS = {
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

export function formatItemLabel(code) {
  if (!code || code === '—') return '—';
  if (EMP_ITEM_LABELS[code]) return EMP_ITEM_LABELS[code];
  return String(code)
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
  return TRAIT_NAMES[code] || code;
}

export function isWorkingTool(tool) {
  if (!tool || tool.isBroken) return false;
  return (Number(tool.bonusPct) || 0) > 0;
}

/**
 * Computes net market value (cc) per 1 Production Point (PP) for an item.
 */
export function computeValuePerPP(itemCode, gameItems = {}, prices = {}) {
  const itemCfg = gameItems?.[itemCode];
  const unitPrice = Number(prices?.[itemCode]) || 0;
  const ppPerUnit = Math.max(0.0001, Number(itemCfg?.productionPoints) || 1);

  let inputCostPerUnit = 0;
  const needs = itemCfg?.productionNeeds;
  if (needs && typeof needs === 'object') {
    for (const [matCode, qty] of Object.entries(needs)) {
      inputCostPerUnit += (Number(qty) || 0) * (Number(prices?.[matCode]) || 0);
    }
  }

  const netPerUnit = unitPrice - inputCostPerUnit;
  return {
    unitPrice,
    inputCostPerUnit,
    netPerUnit,
    ppPerUnit,
    ccPerPP: Math.max(0, netPerUnit / ppPerUnit),
  };
}

/**
 * Evaluates all placement-dependent flat Production, % bonus, happiness, and engine effects
 * for employee `emp` working alongside `coworkers` in `comp` on a specific specialization value.
 */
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
  const specVal = specPctOverride !== null
    ? clamp(specPctOverride, 0, MAX_SPEC_PCT)
    : clamp(Number(emp.specializations?.[item]) || 0, 0, MAX_SPEC_PCT);
  add('Specialization', 0, specVal, 0);
  add('Income tax', 0, 0, -(comp.taxPct || 0));

  if (comp.isFull && !hasTrait(emp, 'stockpiler')) {
    add('Storage full', 0, 0, -10);
  }

  const foreignNats = new Set(coworkers.filter((o) => o.nationality && o.nationality !== emp.nationality).map((o) => o.nationality));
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

  // Coworker aura effects on `emp`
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

/**
 * Computes an employee's hourly PP in `comp` alongside `coworkers` on Day `dayIndex` (1-based),
 * anchored to their in-game `ptsH` at their current home placement so current output matches the game 1:1.
 */
export function computeEmployeePlacementOutput(emp, coworkers, comp, homeEffects, { dayIndex = 1, toolOverride = undefined } = {}) {
  const moved = comp.id !== emp.companyId;
  const specSpeed = hasTrait(emp, 'quickStudy') ? 2 : 1;
  const baseSpec = Number(emp.specializations?.[comp.itemCode]) || 0;
  const daySpec = clamp(baseSpec + (dayIndex - 1) * specSpeed, 0, MAX_SPEC_PCT);

  const next = evaluatePlacementEffects(emp, coworkers, comp, daySpec);
  let flatDelta = next.flat - homeEffects.flat;
  let pctDelta = next.pct - homeEffects.pct;

  if (moved) {
    // Transferring resets company tenure traits (Veteran, Diamond in the Rough, Burnout)
    const veteranWas = Number(emp.pct?.veteran) || 0;
    const tenureFlatWas = (Number(emp.flat?.diamondInTheRough) || 0) + (Number(emp.flat?.burnout) || 0);
    pctDelta -= veteranWas;
    flatDelta -= tenureFlatWas;

    // Veteran re-activates after 30 days at the new company; Diamond ramps +1 per 10d; Burnout -1 per 20d
    if (hasTrait(emp, 'veteran') && dayIndex > 30) pctDelta += 20;
    if (hasTrait(emp, 'diamondInTheRough') && dayIndex > 10) flatDelta += Math.min(4, Math.floor((dayIndex - 1) / 10));
    if (hasTrait(emp, 'burnout') && dayIndex > 20) flatDelta -= Math.min(3, Math.floor((dayIndex - 1) / 20));
  }

  // Tool override delta (when evaluating assigning/removing/replacing a hammer)
  if (toolOverride !== undefined) {
    const curToolPct = Number(emp.pct?.tool) || (emp.tool && isWorkingTool(emp.tool) ? emp.tool.bonusPct : 0);
    const curHolds = Boolean(curToolPct > 0 || (emp.tool && isWorkingTool(emp.tool)));
    const curToolTraitContribution = curHolds
      ? curToolPct + (hasTrait(emp, 'handy') ? HANDY_BONUS_PCT : 0)
      : (hasTrait(emp, 'improviser') ? IMPROVISER_BARE_PCT : 0);

    const newHolds = Boolean(toolOverride && isWorkingTool(toolOverride));
    const newToolPct = newHolds ? Number(toolOverride.bonusPct) || 0 : 0;
    const newToolTraitContribution = newHolds
      ? newToolPct + (hasTrait(emp, 'handy') ? HANDY_BONUS_PCT : 0)
      : (hasTrait(emp, 'improviser') ? IMPROVISER_BARE_PCT : 0);

    pctDelta += newToolTraitContribution - curToolTraitContribution;
  }

  const H = clamp(emp.H + next.happy - homeEffects.happy, 0, 100);
  if (hasTrait(emp, 'anchor')) {
    if (H < ANCHOR_THRESHOLD && emp.H >= ANCHOR_THRESHOLD) {
      pctDelta -= 50;
    } else if (H >= ANCHOR_THRESHOLD && emp.H < ANCHOR_THRESHOLD) {
      pctDelta += 50;
    }
  }

  const P = Math.max(1, emp.P + flatDelta);
  const B = emp.B + pctDelta + (H - emp.H);

  // Anchor scale factor to the game's own `estimate.production` (`ptsH`)
  const baseModel = (emp.P / PROD_DIVISOR) * (1 + emp.B / 100);
  const scale = emp.ptsH > 0 && baseModel > 0 ? emp.ptsH / baseModel : 1;
  let ptsH = Math.max(0, (P / PROD_DIVISOR) * (1 + B / 100) * scale);

  // Creature of Habit: -30% output during the first 3 days after a transfer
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
 * Computes current hourly PP for display in the Companies & Roster section.
 */
export function computeCurrentRosterHourlyPP(emp) {
  if (emp.ptsH > 0) return emp.ptsH;
  return Math.max(0, (emp.P / PROD_DIVISOR) * (1 + emp.B / 100));
}

/**
 * Finds a shortest directed simple cycle in `adj` (Map<cid, Array<{ toCid, emp }>>).
 * Returns an array of `{ emp, fromCid, toCid }` edges forming the cycle, or null.
 */
function findShortestCycle(adj) {
  let bestEdges = null;
  for (const startCid of adj.keys()) {
    const queue = [startCid];
    const parent = new Map(); // cid -> { prevCid, edge }
    let qIdx = 0;

    while (qIdx < queue.length) {
      const cur = queue[qIdx++];
      const edges = adj.get(cur) || [];
      for (const edge of edges) {
        if (edge.toCid === startCid) {
          // Reconstruct cycle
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
          qIdx = queue.length; // Found shortest cycle from startCid
          break;
        }
        if (!parent.has(edge.toCid) && edge.toCid !== startCid) {
          parent.set(edge.toCid, { prevCid: cur, edge });
          queue.push(edge.toCid);
        }
      }
    }
    if (bestEdges && bestEdges.length <= 3) break; // Can't beat length 3 (2-cycles already handled)
  }
  return bestEdges;
}

/**
 * Optimizes company placements across `horizonDays` and decomposes the net change
 * (`initialAssign -> finalAssign`) into minimal, non-overlapping actions (direct moves,
 * 2-way swaps, and k-way rotations when all companies in a cycle are full) so every
 * moved employee appears at most ONCE and goes directly to their single final destination.
 */
export function optimizeCompanyMoves({
  employees = [],
  companies = [],
  horizonDays = 30,
  metric = 'cc', // 'cc' | 'pp'
  gameItems = {},
  prices = {},
  lockedEmployeeIds = new Set(),
  respectContractLocks = true,
}) {
  const days = clamp(Math.round(Number(horizonDays) || 30), 1, 180);
  const compById = new Map(companies.map((c) => [c.id, c]));
  const validEmps = employees.filter((e) => compById.has(e.companyId));
  const empById = new Map(validEmps.map((e) => [e.id, e]));
  const isLocked = (e) =>
    Boolean(respectContractLocks && (e.isContractLocked || (lockedEmployeeIds && lockedEmployeeIds.has(e.id))));
  const lockedCount = validEmps.filter(isLocked).length;

  const ccPerPPByComp = new Map();
  for (const c of companies) {
    ccPerPPByComp.set(c.id, computeValuePerPP(c.itemCode, gameItems, prices).ccPerPP);
  }
  const useCurrency = metric === 'cc' && Object.keys(prices || {}).length > 0;

  // Baseline home placement effects for each employee at their actual current company
  const initialAssign = Object.fromEntries(validEmps.map((e) => [e.id, e.companyId]));
  const assign = { ...initialAssign };
  const membersOf = (cid, map) => validEmps.filter((e) => map[e.id] === cid);

  const homeEffectsById = new Map();
  for (const e of validEmps) {
    const comp = compById.get(e.companyId);
    const others = membersOf(e.companyId, initialAssign).filter((o) => o.id !== e.id);
    homeEffectsById.set(e.id, evaluatePlacementEffects(e, others, comp));
  }

  // Evaluates a company's daily series [day 0 .. days-1] under assignment `map`
  const evaluateCompanySeries = (cid, map) => {
    const comp = compById.get(cid);
    const staff = membersOf(cid, map);
    const ccPerPP = ccPerPPByComp.get(cid) || 0;
    const dailyMetric = new Array(days).fill(0);
    const dailyPP = new Array(days).fill(0);

    for (let d = 1; d <= days; d++) {
      let dayPP = 0;
      for (const e of staff) {
        const others = staff.filter((o) => o.id !== e.id);
        const out = computeEmployeePlacementOutput(e, others, comp, homeEffectsById.get(e.id), { dayIndex: d });
        dayPP += out.totalHourlyPP * 24;
      }
      dailyPP[d - 1] = dayPP;
      dailyMetric[d - 1] = useCurrency ? dayPP * ccPerPP : dayPP;
    }
    return { dailyMetric, dailyPP };
  };

  // Evaluates transition metrics between `beforeMap` and `afterMap` on `touchedCids`
  const evaluateTransition = (beforeMap, afterMap, touchedCids, beforeCache = null) => {
    const uniqueCids = Array.from(new Set(touchedCids));
    const beforeSeries = uniqueCids.map((cid) =>
      beforeCache && beforeCache.has(cid) ? beforeCache.get(cid) : evaluateCompanySeries(cid, beforeMap)
    );
    const afterSeries = uniqueCids.map((cid) => evaluateCompanySeries(cid, afterMap));

    let cumMetric = 0;
    let cumPP = 0;
    let breakEvenDay = null;
    let day1DeltaMetric = 0;
    let steadyDeltaMetric = 0;

    for (let i = 0; i < days; i++) {
      let dMetric = 0;
      let dPP = 0;
      for (let k = 0; k < uniqueCids.length; k++) {
        dMetric += afterSeries[k].dailyMetric[i] - beforeSeries[k].dailyMetric[i];
        dPP += afterSeries[k].dailyPP[i] - beforeSeries[k].dailyPP[i];
      }
      cumMetric += dMetric;
      cumPP += dPP;
      if (i === 0) day1DeltaMetric = dMetric;
      if (i === days - 1) steadyDeltaMetric = dMetric;
      if (breakEvenDay === null && cumMetric > 1e-5) {
        breakEvenDay = i + 1;
      }
    }

    return {
      netHorizonMetric: cumMetric,
      netHorizonPP: cumPP,
      day1DeltaMetric,
      steadyDeltaMetric,
      breakEvenDay,
      worseInitially: day1DeltaMetric < -1e-4,
    };
  };

  // Phase 1: Optimize to the best final assignment (moves + 2-way swaps + 3-way rotations)
  const unlockedEmps = validEmps.filter((e) => !isLocked(e));

  for (let round = 0; round < MAX_OPTIMIZER_STEPS; round++) {
    const seriesCache = new Map();
    for (const c of companies) {
      seriesCache.set(c.id, evaluateCompanySeries(c.id, assign));
    }

    let bestCandidate = null;
    const consider = (nextAssign, touchedCids) => {
      const stats = evaluateTransition(assign, nextAssign, touchedCids, seriesCache);
      if (
        stats.netHorizonMetric > 0.05 &&
        stats.steadyDeltaMetric > 0 &&
        (!bestCandidate || stats.netHorizonMetric > bestCandidate.netHorizonMetric)
      ) {
        bestCandidate = { nextAssign, netHorizonMetric: stats.netHorizonMetric };
      }
    };

    for (const emp of unlockedEmps) {
      const fromCid = assign[emp.id];
      for (const comp of companies) {
        if (comp.id === fromCid) continue;
        const destStaff = membersOf(comp.id, assign);

        // Single move into an open Break Room slot
        if (destStaff.length < comp.maxSlots) {
          consider({ ...assign, [emp.id]: comp.id }, [fromCid, comp.id]);
        }

        // Pairwise 2-way swap with each unlocked employee in `comp`
        for (const other of destStaff) {
          if (other.id <= emp.id || isLocked(other)) continue;
          consider({ ...assign, [emp.id]: comp.id, [other.id]: fromCid }, [fromCid, comp.id]);
        }
      }
    }

    // If single moves and 2-way swaps hit a local optimum, search 3-way rotations across full companies
    if (!bestCandidate && unlockedEmps.length >= 3 && unlockedEmps.length <= 45) {
      for (let i = 0; i < unlockedEmps.length; i++) {
        const e1 = unlockedEmps[i];
        const c1 = assign[e1.id];
        for (let j = i + 1; j < unlockedEmps.length; j++) {
          const e2 = unlockedEmps[j];
          const c2 = assign[e2.id];
          if (c2 === c1) continue;
          for (let k = j + 1; k < unlockedEmps.length; k++) {
            const e3 = unlockedEmps[k];
            const c3 = assign[e3.id];
            if (c3 === c1 || c3 === c2) continue;
            // Direction 1: e1: c1->c2, e2: c2->c3, e3: c3->c1
            consider({ ...assign, [e1.id]: c2, [e2.id]: c3, [e3.id]: c1 }, [c1, c2, c3]);
            // Direction 2: e1: c1->c3, e3: c3->c2, e2: c2->c1
            consider({ ...assign, [e1.id]: c3, [e3.id]: c2, [e2.id]: c1 }, [c1, c2, c3]);
          }
        }
      }
    }

    if (!bestCandidate) break;
    Object.assign(assign, bestCandidate.nextAssign);
  }

  // Dead-weight pruning: revert any single moved employee whose move adds ~0 or negative value
  let pruned = true;
  while (pruned) {
    pruned = false;
    for (const emp of unlockedEmps) {
      const targetCid = assign[emp.id];
      const homeCid = initialAssign[emp.id];
      if (targetCid === homeCid) continue;
      if (membersOf(homeCid, assign).length >= compById.get(homeCid).maxSlots) continue;
      const reverted = { ...assign, [emp.id]: homeCid };
      const stats = evaluateTransition(assign, reverted, [targetCid, homeCid]);
      if (stats.netHorizonMetric >= -0.05) {
        Object.assign(assign, reverted);
        pruned = true;
      }
    }
  }

  // Check total portfolio gain from initialAssign -> final assign
  const allTouchedCids = new Set();
  for (const emp of validEmps) {
    if (assign[emp.id] !== initialAssign[emp.id]) {
      allTouchedCids.add(initialAssign[emp.id]);
      allTouchedCids.add(assign[emp.id]);
    }
  }

  if (allTouchedCids.size === 0) {
    return {
      horizonDays: days,
      metric,
      lockedCount,
      totalNetHorizonMetric: 0,
      totalNetHorizonPP: 0,
      finalAssignment: assign,
      homeEffectsById,
      recommendations: [],
    };
  }

  const totalStats = evaluateTransition(initialAssign, assign, Array.from(allTouchedCids));
  if (totalStats.netHorizonMetric <= 0.05) {
    return {
      horizonDays: days,
      metric,
      lockedCount,
      totalNetHorizonMetric: 0,
      totalNetHorizonPP: 0,
      finalAssignment: initialAssign,
      homeEffectsById,
      recommendations: [],
    };
  }

  // Helper: build human-readable reasons for an atomic step (moved employees + affected stayers)
  const buildStepReasons = (beforeMap, afterMap, moveList, touchedCids) => {
    const reasons = [];
    const movedIds = new Set(moveList.map((m) => m.emp.id));

    for (const m of moveList) {
      const beforeOthers = membersOf(m.fromComp.id, beforeMap).filter((o) => o.id !== m.emp.id);
      const afterOthers = membersOf(m.toComp.id, afterMap).filter((o) => o.id !== m.emp.id);
      const bef = evaluatePlacementEffects(m.emp, beforeOthers, m.fromComp);
      const aft = evaluatePlacementEffects(m.emp, afterOthers, m.toComp);
      const diffs = summarizeEffectDiff(bef, aft, m.emp, m.toComp.id !== m.emp.companyId);
      if (diffs.length > 0) {
        reasons.push(`${m.emp.name.split(' ')[0]}: ${diffs.slice(0, 3).join(', ')}`);
      }
    }

    // Check coworker/solo effects on stayers in all touched companies
    for (const cid of new Set(touchedCids)) {
      const comp = compById.get(cid);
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

    if (reasons.length === 0) {
      reasons.push('Higher value good / better team synergy');
    }
    return reasons;
  };

  // Phase 2: Decompose initialAssign -> assign into minimal non-overlapping actions
  // Guarantees every moved employee appears AT MOST ONCE, directly from current -> final company.
  const curAssign = { ...initialAssign };
  const pending = new Set(validEmps.filter((e) => assign[e.id] !== curAssign[e.id]).map((e) => e.id));
  const steps = [];

  while (pending.size > 0) {
    let chosenAction = null;

    // Priority 1: Direct move into a currently open slot
    for (const empId of pending) {
      const fromCid = curAssign[empId];
      const toCid = assign[empId];
      const toComp = compById.get(toCid);
      if (membersOf(toCid, curAssign).length >= toComp.maxSlots) continue;

      const nextMap = { ...curAssign, [empId]: toCid };
      const touched = [fromCid, toCid];
      const stats = evaluateTransition(curAssign, nextMap, touched);
      if (!chosenAction || stats.netHorizonMetric > chosenAction.stats.netHorizonMetric) {
        const emp = empById.get(empId);
        chosenAction = {
          type: 'move',
          nextMap,
          touched,
          stats,
          moveList: [{ emp, fromComp: compById.get(fromCid), toComp }],
        };
      }
    }

    // Priority 2: Direct 2-way swap (when no pending employee has an open destination slot)
    if (!chosenAction) {
      const pendingArr = Array.from(pending);
      for (let i = 0; i < pendingArr.length; i++) {
        const idA = pendingArr[i];
        const fromA = curAssign[idA];
        const toA = assign[idA];
        for (let j = i + 1; j < pendingArr.length; j++) {
          const idB = pendingArr[j];
          if (curAssign[idB] === toA && assign[idB] === fromA) {
            const nextMap = { ...curAssign, [idA]: toA, [idB]: fromA };
            const touched = [fromA, toA];
            const stats = evaluateTransition(curAssign, nextMap, touched);
            if (!chosenAction || stats.netHorizonMetric > chosenAction.stats.netHorizonMetric) {
              chosenAction = {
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

    // Priority 3: Shortest k-way rotation (k >= 3) across full companies
    if (!chosenAction) {
      const adj = new Map();
      for (const empId of pending) {
        const fromCid = curAssign[empId];
        const toCid = assign[empId];
        if (!adj.has(fromCid)) adj.set(fromCid, []);
        adj.get(fromCid).push({ emp: empById.get(empId), fromCid, toCid });
      }
      const cycle = findShortestCycle(adj);
      if (!cycle || cycle.length === 0) break; // Safety guard (should never happen)

      const nextMap = { ...curAssign };
      const touched = [];
      const moveList = [];
      for (const edge of cycle) {
        nextMap[edge.emp.id] = edge.toCid;
        touched.push(edge.fromCid, edge.toCid);
        moveList.push({
          emp: edge.emp,
          fromComp: compById.get(edge.fromCid),
          toComp: compById.get(edge.toCid),
        });
      }
      const stats = evaluateTransition(curAssign, nextMap, touched);
      chosenAction = {
        type: moveList.length === 2 ? 'swap' : 'rotation',
        nextMap,
        touched,
        stats,
        moveList,
      };
    }

    const reasons = buildStepReasons(curAssign, chosenAction.nextMap, chosenAction.moveList, chosenAction.touched);
    steps.push({
      stepNumber: steps.length + 1,
      type: chosenAction.type,
      employee: chosenAction.moveList[0].emp,
      swapEmployee: chosenAction.type === 'swap' ? chosenAction.moveList[1]?.emp || null : null,
      fromCompany: chosenAction.moveList[0].fromComp,
      toCompany: chosenAction.moveList[0].toComp,
      moves: chosenAction.moveList.map((m) => ({
        employee: m.emp,
        fromCompany: m.fromComp,
        toCompany: m.toComp,
      })),
      reasons,
      netHorizonMetric: chosenAction.stats.netHorizonMetric,
      netHorizonPP: chosenAction.stats.netHorizonPP,
      day1DeltaMetric: chosenAction.stats.day1DeltaMetric,
      steadyDeltaMetric: chosenAction.stats.steadyDeltaMetric,
      breakEvenDay: chosenAction.stats.breakEvenDay,
      worseInitially: chosenAction.stats.worseInitially,
    });

    for (const m of chosenAction.moveList) {
      pending.delete(m.emp.id);
    }
    Object.assign(curAssign, chosenAction.nextMap);
  }

  return {
    horizonDays: days,
    metric,
    lockedCount,
    totalNetHorizonMetric: totalStats.netHorizonMetric,
    totalNetHorizonPP: totalStats.netHorizonPP,
    finalAssignment: assign,
    homeEffectsById,
    recommendations: steps,
  };
}

/**
 * Exact Maximum Weight Bipartite Matching (Hungarian / Kuhn-Munkres algorithm).
 * Given `weights[row][col]`, returns `matchRowToCol[row]` (col index or -1 if unmatched).
 * Only retains edges with strictly positive weight (> 1e-5).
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

/**
 * Optimizes universal Hammer assignments across all employees (using BOTH equipped hammers
 * from `employee.getMyEmployees` AND unequipped inventory hammers set by the player) via
 * exact Maximum Weight Bipartite Matching, properly handling Handy (+40% with any hammer)
 * and Improviser (+25% bare) without greedy inversions.
 */
export function optimizeToolAssignments({
  employees = [],
  companiesById = new Map(),
  inventoryTools = [],
  includeEquippedReassign = true,
  placementAssignment = null,
  metric = 'cc', // 'cc' | 'pp'
  gameItems = {},
  prices = {},
}) {
  const validEmps = employees.filter((e) => companiesById.has(e.companyId));
  const assignMap = placementAssignment || Object.fromEntries(validEmps.map((e) => [e.id, e.companyId]));
  const membersOf = (cid, map) => validEmps.filter((e) => map[e.id] === cid);

  // Baseline home effects (at current actual company)
  const curAssign = Object.fromEntries(validEmps.map((e) => [e.id, e.companyId]));
  const homeEffectsById = new Map();
  for (const e of validEmps) {
    const comp = companiesById.get(e.companyId);
    const others = membersOf(e.companyId, curAssign).filter((o) => o.id !== e.id);
    homeEffectsById.set(e.id, evaluatePlacementEffects(e, others, comp));
  }

  const valueByComp = new Map();
  for (const [cid, comp] of companiesById.entries()) {
    valueByComp.set(cid, computeValuePerPP(comp.itemCode, gameItems, prices).ccPerPP);
  }
  const useCurrency = metric === 'cc' && Object.keys(prices || {}).length > 0;

  // Pool all working hammers (unequipped inventory + equipped on employees)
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
  const refBestTool = allTools[0] || { id: 'ref20', rarity: 'rare', family: 'hammer', bonusPct: 20 };

  // Precompute bare (no tool), current, and reference best-tool output for every employee
  const empProfiles = validEmps.map((emp) => {
    const targetCid = assignMap[emp.id] || emp.companyId;
    const comp = companiesById.get(targetCid);
    const others = membersOf(targetCid, assignMap).filter((o) => o.id !== emp.id);
    const homeFx = homeEffectsById.get(emp.id);
    const ccPerPP = valueByComp.get(targetCid) || 0;

    const bareOut = computeEmployeePlacementOutput(emp, others, comp, homeFx, { dayIndex: 1, toolOverride: null });
    const curOut = computeEmployeePlacementOutput(emp, others, comp, homeFx, { dayIndex: 1, toolOverride: emp.tool || null });
    const bestOut = computeEmployeePlacementOutput(emp, others, comp, homeFx, { dayIndex: 1, toolOverride: refBestTool });

    const isHandy = hasTrait(emp, 'handy');
    const isImproviser = hasTrait(emp, 'improviser');
    const gainWithBestPP = bestOut.ptsH - bareOut.ptsH;
    const gainWithBestCC = gainWithBestPP * 24 * ccPerPP;
    const bestToolScore = useCurrency ? gainWithBestCC : gainWithBestPP;
    const currentToolHurts = Boolean(emp.tool && isWorkingTool(emp.tool) && curOut.ptsH < bareOut.ptsH - 1e-5);

    return {
      emp,
      comp,
      others,
      homeFx,
      ccPerPP,
      bareHourlyPP: bareOut.ptsH,
      currentHourlyPP: curOut.ptsH,
      gainWithBestPP,
      gainWithBestCC,
      bestToolScore,
      isHandy,
      isImproviser,
      currentToolHurts,
    };
  });

  // Assign available hammers globally using exact Maximum Weight Bipartite Matching
  const assignedByEmpId = new Map();
  const poolToAssign = includeEquippedReassign
    ? [...allTools]
    : allTools.filter((t) => t.source === 'inventory');

  if (!includeEquippedReassign) {
    for (const p of empProfiles) {
      if (p.emp.tool && isWorkingTool(p.emp.tool) && !p.currentToolHurts) {
        assignedByEmpId.set(p.emp.id, {
          ...p.emp.tool,
          source: 'equipped',
          currentOwnerId: p.emp.id,
          currentOwnerName: p.emp.name,
        });
      }
    }
  }

  if (empProfiles.length > 0 && poolToAssign.length > 0) {
    const weights = empProfiles.map((p) => {
      const keptExisting = !includeEquippedReassign ? assignedByEmpId.get(p.emp.id) || null : null;
      const refHourlyPP = keptExisting ? p.currentHourlyPP : p.bareHourlyPP;
      const curToolPct = p.emp.tool && isWorkingTool(p.emp.tool) ? Number(p.emp.tool.bonusPct) || 0 : -1;

      return poolToAssign.map((tool) => {
        if (keptExisting && (Number(keptExisting.bonusPct) || 0) >= (Number(tool.bonusPct) || 0)) {
          return 0;
        }
        const withOut = computeEmployeePlacementOutput(p.emp, p.others, p.comp, p.homeFx, {
          dayIndex: 1,
          toolOverride: tool,
        });
        const deltaPP = withOut.ptsH - refHourlyPP;
        if (deltaPP <= 1e-5) return 0; // Never assign a tool that hurts (e.g. Improviser with <=25% hammer)

        const deltaMetric = useCurrency ? deltaPP * 24 * p.ccPerPP : deltaPP;
        // Tiny tie-breakers so identical-% hammers stay with their current owners
        const keepOwnTie = tool.currentOwnerId === p.emp.id ? 1e-4 : 0;
        const samePctTie =
          curToolPct > 0 && Math.abs((Number(tool.bonusPct) || 0) - curToolPct) < 0.05 ? 5e-5 : 0;
        return deltaMetric + keepOwnTie + samePctTie;
      });
    });

    const match = solveMaxWeightAssignment(weights);
    for (let i = 0; i < empProfiles.length; i++) {
      const col = match[i];
      if (col >= 0) {
        assignedByEmpId.set(empProfiles[i].emp.id, poolToAssign[col]);
      }
    }
  }

  // Normalize equal-% assignments: never suggest swapping a +X% hammer for another +X% hammer
  // (e.g. only differing by durability). If an employee already holds a hammer with the exact
  // same bonusPct they were assigned, let them keep their own hammer and route the other one
  // to whoever received theirs.
  for (const p of empProfiles) {
    if (!p.emp.tool || !isWorkingTool(p.emp.tool)) continue;
    const recTool = assignedByEmpId.get(p.emp.id);
    if (!recTool || recTool.currentOwnerId === p.emp.id) continue;
    const curPct = Number(p.emp.tool.bonusPct) || 0;
    const recPct = Number(recTool.bonusPct) || 0;
    if (Math.abs(recPct - curPct) < 0.05) {
      const ownPoolTool = allTools.find((t) => t.currentOwnerId === p.emp.id);
      if (ownPoolTool) {
        for (const [otherEmpId, otherTool] of assignedByEmpId.entries()) {
          if (otherEmpId !== p.emp.id && otherTool === ownPoolTool) {
            assignedByEmpId.set(otherEmpId, recTool);
            break;
          }
        }
        assignedByEmpId.set(p.emp.id, ownPoolTool);
      }
    }
  }

  // Track where each equipped hammer is being moved so 'unequip' rows can name the exact recipient
  const movedToByOriginalOwnerId = new Map();
  const profileByEmpId = new Map(empProfiles.map((p) => [p.emp.id, p]));
  for (const [recipientEmpId, tool] of assignedByEmpId.entries()) {
    if (tool && tool.source === 'equipped' && tool.currentOwnerId && tool.currentOwnerId !== recipientEmpId) {
      const recipientProfile = profileByEmpId.get(recipientEmpId);
      if (recipientProfile) {
        movedToByOriginalOwnerId.set(tool.currentOwnerId, {
          employeeName: recipientProfile.emp.name,
          companyName: recipientProfile.comp?.name || '',
        });
      }
    }
  }

  const rankedEmployees = empProfiles
    .map((p) => {
      const recTool = assignedByEmpId.get(p.emp.id) || null;
      const recOut = computeEmployeePlacementOutput(p.emp, p.others, p.comp, p.homeFx, { dayIndex: 1, toolOverride: recTool });
      const deltaFromCurrentPP = recOut.ptsH - p.currentHourlyPP;
      const deltaFromCurrentCC = deltaFromCurrentPP * 24 * p.ccPerPP;
      const deltaFromBarePP = recOut.ptsH - p.bareHourlyPP;
      const deltaFromBareCC = deltaFromBarePP * 24 * p.ccPerPP;

      let action = 'none';
      const hasCurTool = Boolean(p.emp.tool && isWorkingTool(p.emp.tool));
      const sameBonusPct =
        hasCurTool &&
        recTool &&
        Math.abs((Number(recTool.bonusPct) || 0) - (Number(p.emp.tool.bonusPct) || 0)) < 0.05;
      if (!recTool && hasCurTool) {
        action = p.currentToolHurts ? 'unequip_loss' : 'unequip';
      } else if (recTool && (recTool.currentOwnerId === p.emp.id || sameBonusPct)) {
        action = 'keep';
      } else if (recTool && recTool.source === 'inventory') {
        action = 'equip_inventory';
      } else if (recTool && recTool.source === 'equipped') {
        action = 'move_from_employee';
      }

      const movedTo = action === 'unequip' ? movedToByOriginalOwnerId.get(p.emp.id) || null : null;

      return {
        employee: p.emp,
        company: p.comp,
        isHandy: p.isHandy,
        isImproviser: p.isImproviser,
        currentTool: p.emp.tool || null,
        recommendedTool: recTool,
        action,
        movedToEmployeeName: movedTo?.employeeName || null,
        movedToCompanyName: movedTo?.companyName || null,
        currentToolHurts: p.currentToolHurts,
        bareHourlyPP: p.bareHourlyPP,
        currentHourlyPP: p.currentHourlyPP,
        recommendedHourlyPP: recOut.ptsH,
        deltaFromCurrentPP,
        deltaFromCurrentCC,
        deltaFromBarePP,
        deltaFromBareCC,
        bestToolScore: p.bestToolScore,
        gainWithBestPP: p.gainWithBestPP,
        gainWithBestCC: p.gainWithBestCC,
        refBestToolPct: refBestTool.bonusPct,
      };
    })
    .sort((a, b) => b.bestToolScore - a.bestToolScore);

  const changes = rankedEmployees.filter(
    (r) => r.action === 'equip_inventory' || r.action === 'move_from_employee' || r.action === 'unequip_loss' || r.action === 'unequip'
  );

  return {
    totalToolsScanned: allTools.length,
    inventoryToolCount: allTools.filter((t) => t.source === 'inventory').length,
    equippedToolCount: allTools.filter((t) => t.source === 'equipped').length,
    changesCount: changes.length,
    rankedEmployees,
    recommendations: changes,
  };
}
