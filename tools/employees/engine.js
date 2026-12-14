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
  for (const w of Object.values(effects)) {
    flat += w.flat;
    pct += w.pct;
    happy += w.happy;
  }
  if (hasTrait(emp, 'loyal') && happy < 0) {
    happy /= 2;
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
  if (hasTrait(emp, 'anchor') && H < ANCHOR_THRESHOLD && emp.H >= ANCHOR_THRESHOLD) {
    pctDelta -= 50;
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

function summarizeEffectDiff(beforeEffects, afterEffects, emp, moved) {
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
 * Optimizes multi-step company moves & swaps across `horizonDays`, tracking Day 1 delta,
 * exact break-even day, and total cumulative gain over `horizonDays`.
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
  const isLocked = (e) =>
    Boolean(respectContractLocks && (e.isContractLocked || (lockedEmployeeIds && lockedEmployeeIds.has(e.id))));
  const lockedCount = validEmps.filter(isLocked).length;

  const ccPerPPByComp = new Map();
  for (const c of companies) {
    ccPerPPByComp.set(c.id, computeValuePerPP(c.itemCode, gameItems, prices).ccPerPP);
  }
  const useCurrency = metric === 'cc' && Object.keys(prices || {}).length > 0;

  // Baseline home placement effects for each employee at their actual current company
  const assign = Object.fromEntries(validEmps.map((e) => [e.id, e.companyId]));
  const membersOf = (cid, map) => validEmps.filter((e) => map[e.id] === cid);

  const homeEffectsById = new Map();
  for (const e of validEmps) {
    const comp = compById.get(e.companyId);
    const others = membersOf(e.companyId, assign).filter((o) => o.id !== e.id);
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

  const steps = [];

  // Iterative hill-climbing: each step picks the best single move (to a free slot) or 2-way swap
  for (let round = 0; round < MAX_OPTIMIZER_STEPS; round++) {
    const seriesCache = new Map();
    const getSeries = (cid) => {
      if (!seriesCache.has(cid)) seriesCache.set(cid, evaluateCompanySeries(cid, assign));
      return seriesCache.get(cid);
    };

    let bestStep = null;

    const tryCandidate = (nextAssign, touchedCids, moveList) => {
      let cumMetric = 0;
      let cumPP = 0;
      let breakEvenDay = null;
      let day1DeltaMetric = 0;
      let steadyDeltaMetric = 0;

      const beforeSeries = touchedCids.map((cid) => getSeries(cid));
      const afterSeries = touchedCids.map((cid) => evaluateCompanySeries(cid, nextAssign));

      for (let i = 0; i < days; i++) {
        let dMetric = 0;
        let dPP = 0;
        for (let k = 0; k < touchedCids.length; k++) {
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

      if (cumMetric > 0.05 && steadyDeltaMetric > 0.005 && (!bestStep || cumMetric > bestStep.netHorizonMetric)) {
        bestStep = {
          nextAssign,
          touchedCids,
          moveList,
          netHorizonMetric: cumMetric,
          netHorizonPP: cumPP,
          day1DeltaMetric,
          steadyDeltaMetric,
          breakEvenDay,
          worseInitially: day1DeltaMetric < -1e-4,
        };
      }
    };

    for (const emp of validEmps) {
      if (isLocked(emp)) continue; // Long-term contract: cannot be moved or swapped
      const fromCid = assign[emp.id];
      for (const comp of companies) {
        if (comp.id === fromCid) continue;
        const destStaff = membersOf(comp.id, assign);

        // Single move into an open Break Room slot
        if (destStaff.length < comp.maxSlots) {
          tryCandidate(
            { ...assign, [emp.id]: comp.id },
            [fromCid, comp.id],
            [{ emp, fromComp: compById.get(fromCid), toComp: comp }]
          );
        }

        // Pairwise swap with each unlocked employee in `comp`
        for (const other of destStaff) {
          if (other.id <= emp.id || isLocked(other)) continue;
          tryCandidate(
            { ...assign, [emp.id]: comp.id, [other.id]: fromCid },
            [fromCid, comp.id],
            [
              { emp, fromComp: compById.get(fromCid), toComp: comp },
              { emp: other, fromComp: comp, toComp: compById.get(fromCid) },
            ]
          );
        }
      }
    }

    if (!bestStep) break;

    // Build human-readable reasons for this step
    const reasons = [];
    for (const m of bestStep.moveList) {
      const beforeOthers = membersOf(m.fromComp.id, assign).filter((o) => o.id !== m.emp.id);
      const afterOthers = membersOf(m.toComp.id, bestStep.nextAssign).filter((o) => o.id !== m.emp.id);
      const bef = evaluatePlacementEffects(m.emp, beforeOthers, m.fromComp);
      const aft = evaluatePlacementEffects(m.emp, afterOthers, m.toComp);
      const diffs = summarizeEffectDiff(bef.effects, aft.effects, m.emp, m.toComp.id !== m.emp.companyId);
      if (diffs.length > 0) {
        reasons.push(`${m.emp.name.split(' ')[0]}: ${diffs.slice(0, 3).join(', ')}`);
      }
    }
    // Also check if leaving freed a Loner coworker!
    for (const cid of bestStep.touchedCids) {
      const stayers = membersOf(cid, bestStep.nextAssign).filter((e) => assign[e.id] === cid);
      if (stayers.length === 1 && hasTrait(stayers[0], 'loner') && membersOf(cid, assign).length > 1) {
        reasons.push(`${stayers[0].name.split(' ')[0]} gets solo Loner (+100%)`);
      }
    }
    if (reasons.length === 0) {
      reasons.push('Higher value good / better team synergy');
    }

    steps.push({
      stepNumber: steps.length + 1,
      type: bestStep.moveList.length > 1 ? 'swap' : 'move',
      employee: bestStep.moveList[0].emp,
      swapEmployee: bestStep.moveList[1]?.emp || null,
      fromCompany: bestStep.moveList[0].fromComp,
      toCompany: bestStep.moveList[0].toComp,
      reasons,
      netHorizonMetric: bestStep.netHorizonMetric,
      netHorizonPP: bestStep.netHorizonPP,
      day1DeltaMetric: bestStep.day1DeltaMetric,
      steadyDeltaMetric: bestStep.steadyDeltaMetric,
      breakEvenDay: bestStep.breakEvenDay,
      worseInitially: bestStep.worseInitially,
    });

    Object.assign(assign, bestStep.nextAssign);
  }

  return {
    horizonDays: days,
    metric,
    lockedCount,
    finalAssignment: assign,
    homeEffectsById,
    recommendations: steps,
  };
}

/**
 * Optimizes universal Hammer assignments across all employees (using BOTH equipped hammers
 * from `employee.getMyEmployees` AND unequipped inventory hammers set by the player),
 * and produces a complete Best -> Worst priority list of every employee.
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

  // Assign available hammers from strongest to weakest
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

  for (const tool of poolToAssign) {
    let bestPick = null;
    for (const p of empProfiles) {
      const existing = assignedByEmpId.get(p.emp.id);
      if (includeEquippedReassign && existing) continue;
      if (!includeEquippedReassign && existing && (Number(existing.bonusPct) || 0) >= (Number(tool.bonusPct) || 0)) {
        continue;
      }

      const withOut = computeEmployeePlacementOutput(p.emp, p.others, p.comp, p.homeFx, { dayIndex: 1, toolOverride: tool });
      const refHourlyPP = existing
        ? computeEmployeePlacementOutput(p.emp, p.others, p.comp, p.homeFx, { dayIndex: 1, toolOverride: existing }).ptsH
        : p.bareHourlyPP;

      const deltaPP = withOut.ptsH - refHourlyPP;
      if (deltaPP <= 1e-5) continue; // Never assign a tool that hurts (e.g. Improviser with <=25% hammer)

      const deltaMetric = useCurrency ? deltaPP * 24 * p.ccPerPP : deltaPP;
      const keepTieBreak = tool.currentOwnerId === p.emp.id ? 1e-4 : 0;
      if (!bestPick || deltaMetric + keepTieBreak > bestPick.score) {
        bestPick = { p, score: deltaMetric + keepTieBreak };
      }
    }

    if (bestPick) {
      assignedByEmpId.set(bestPick.p.emp.id, tool);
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

      return {
        employee: p.emp,
        company: p.comp,
        isHandy: p.isHandy,
        isImproviser: p.isImproviser,
        currentTool: p.emp.tool || null,
        recommendedTool: recTool,
        action,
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
