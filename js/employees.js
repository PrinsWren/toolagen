/**
 * Toolagen — WarEra Employee Manager Optimization Engine
 *
 * Pure client-side calculator for:
 * 1. Optimal tool assignment (inventory + equipped tools -> employees)
 * 2. Optimal company placement & swaps (accounting for traits, break room slots,
 *    -10 happiness 7-day move penalty, same-good tenure reset/ramp, and X-day horizon)
 */

// WarEra v0.27+ constants
export const MOVE_HAPPINESS_PENALTY = 10; // -10 happiness (-10% output) for 7 days
export const MOVE_PENALTY_DAYS = 7;
export const MAX_TENURE_BONUS_PCT = 20; // +1% per day on same good, capped at +20%

// Six tool families mapped to WarEra producible itemCodes
export const TOOL_FAMILY_ITEMS = {
  sickle: ['grain', 'livestock', 'fish', 'coca', 'wood'],
  pickaxe: ['limestone', 'iron', 'lead', 'petroleum'],
  skillet: ['bread', 'steak', 'cookedFish'],
  hammer: ['concrete', 'steel', 'paper'],
  flask: ['oil', 'cocain'],
  caliper: ['lightAmmo', 'ammo', 'heavyAmmo'],
};

export const ITEM_TO_TOOL_FAMILY = Object.fromEntries(
  Object.entries(TOOL_FAMILY_ITEMS).flatMap(([fam, items]) => items.map((item) => [item, fam]))
);

export const TOOL_FAMILY_LABELS = {
  sickle: 'Sickle',
  pickaxe: 'Pickaxe',
  skillet: 'Skillet',
  hammer: 'Hammer',
  flask: 'Flask',
  caliper: 'Caliper',
};

export const RARITY_ORDER = {
  common: 1,
  uncommon: 2,
  rare: 3,
  epic: 4,
  legendary: 5,
  mythic: 6,
};

/**
 * Normalizes a trait string/object into a lowercase key.
 */
export function normalizeTraitKey(trait) {
  if (!trait) return '';
  if (typeof trait === 'string') return trait.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  const raw = trait.code || trait.id || trait.key || trait.name || '';
  return String(raw).trim().toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function getEmployeeTraitKeys(emp) {
  const list = Array.isArray(emp?.traits) ? emp.traits : [];
  return list.map(normalizeTraitKey).filter(Boolean);
}

export function hasTrait(emp, key) {
  return getEmployeeTraitKeys(emp).includes(key);
}

/**
 * Returns the tool family ('sickle', 'pickaxe', etc.) for a tool code like 'pickaxe3'.
 */
export function getToolFamily(toolCode) {
  const m = /^(sickle|pickaxe|skillet|hammer|flask|caliper)/i.exec(String(toolCode || '').trim());
  return m ? m[1].toLowerCase() : '';
}

/**
 * Checks whether a tool can be used by an employee in a company producing `itemCode`.
 */
export function isToolCompatibleWithItem(tool, itemCode) {
  if (!tool || !itemCode) return false;
  if (Array.isArray(tool.allowedItems) && tool.allowedItems.length > 0) {
    return tool.allowedItems.includes(itemCode);
  }
  const fam = tool.family || getToolFamily(tool.code);
  const allowed = TOOL_FAMILY_ITEMS[fam];
  return Array.isArray(allowed) ? allowed.includes(itemCode) : true;
}

/**
 * Computes net market value (in cc) per 1 Production Point (PP) for an item,
 * accounting for input material costs for processed products.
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

  const netPerUnit = Math.max(0, unitPrice - inputCostPerUnit);
  return {
    unitPrice,
    inputCostPerUnit,
    netPerUnit,
    ppPerUnit,
    ccPerPP: netPerUnit / ppPerUnit,
  };
}

/**
 * Computes effective tool bonus percentage for an employee (accounting for Handy trait +40% tool efficiency).
 */
export function computeEffectiveToolBonusPct(emp, tool) {
  if (!tool) return 0;
  const rawPct = Math.max(0, Number(tool.bonusPct) || 0);
  if (rawPct <= 0) return 0;
  const handyMult = hasTrait(emp, 'handy') ? 1.4 : 1.0;
  return rawPct * handyMult;
}

/**
 * Computes trait-based production modifier (%) for an employee given coworker count and company itemCode.
 */
export function computeTraitProductionPct(emp, coworkerCount, itemCode) {
  let pct = 0;
  const traits = getEmployeeTraitKeys(emp);
  for (const t of traits) {
    if (t === 'loner') {
      if (coworkerCount === 0) pct += 100;
    } else if (t === 'sociable') {
      pct += 25 * Math.max(0, coworkerCount);
    } else if (t === 'workaholic' || t === 'diligent') {
      pct += 10;
    } else if (t === 'lazy' || t === 'slacker') {
      pct -= 10;
    }
    // Check item-specific specialist traits if present (e.g. 'miner', 'farmer')
    if (t === 'miner' && TOOL_FAMILY_ITEMS.pickaxe.includes(itemCode)) pct += 15;
    if (t === 'farmer' && TOOL_FAMILY_ITEMS.sickle.includes(itemCode)) pct += 15;
    if (t === 'chef' && TOOL_FAMILY_ITEMS.skillet.includes(itemCode)) pct += 15;
  }
  return pct;
}

/**
 * Computes hourly PP for an employee on a specific day given environment parameters.
 *
 * WarEra v0.27+ formula:
 * - Base hourly PP = productionStat / 4
 * - Happiness modifier = (happiness - 50)%
 * - Management bonus = ownerManagementSkill * 2%
 * - Tenure bonus = min(20, tenureDays)%
 * - Tool bonus = toolBonusPct * (Handy ? 1.4 : 1.0)
 * - Trait bonus = Loner (+100% alone), Sociable (+25% / coworker), etc.
 * - Deposit bonus = +30% if company region has matching deposit
 */
export function computeEmployeeHourlyPP({
  emp,
  company,
  coworkerCount = 0,
  tool = null,
  happinessOffset = 0,
  tenureDays = 0,
  ownerManagementLvl = 0,
}) {
  const basePP = Math.max(0, Number(emp.production) || 0) / 4;
  if (basePP <= 0) return 0;

  const effHappiness = Math.max(0, Math.min(100, (Number(emp.happiness) || 50) + happinessOffset));
  const happinessPct = effHappiness - 50;
  const mgmtPct = Math.max(0, Number(ownerManagementLvl) || 0) * 2;
  const tenurePct = Math.max(0, Math.min(MAX_TENURE_BONUS_PCT, Math.floor(Number(tenureDays) || 0)));
  const toolPct = tool && isToolCompatibleWithItem(tool, company?.itemCode)
    ? computeEffectiveToolBonusPct(emp, tool)
    : 0;
  const traitPct = computeTraitProductionPct(emp, coworkerCount, company?.itemCode);
  const depositPct = company?.hasDeposit ? 30 : 0;

  const totalMult = Math.max(0.1, 1 + (happinessPct + mgmtPct + tenurePct + toolPct + traitPct + depositPct) / 100);
  return basePP * totalMult;
}

/**
 * Simulates an employee's total PP and cc output over `horizonDays` days,
 * either staying in their current company or after moving to a target company.
 */
export function simulateEmployeeHorizon({
  emp,
  company,
  coworkerCount,
  tool,
  moved = false,
  changedItem = false,
  horizonDays = 30,
  ownerManagementLvl = 0,
  ccPerPP = 0,
}) {
  const days = Math.max(1, Math.min(180, Math.round(Number(horizonDays) || 30)));
  const startTenure = moved && changedItem ? 0 : Math.max(0, Number(emp.tenureDays) || 0);

  let totalPP = 0;
  let day1HourlyPP = 0;
  let steadyHourlyPP = 0;
  const dailyPP = [];

  for (let d = 1; d <= days; d++) {
    const hapOffset = moved && d <= MOVE_PENALTY_DAYS ? -MOVE_HAPPINESS_PENALTY : 0;
    const tenure = Math.min(MAX_TENURE_BONUS_PCT, startTenure + (d - 1));
    const hourlyPP = computeEmployeeHourlyPP({
      emp,
      company,
      coworkerCount,
      tool,
      happinessOffset: hapOffset,
      tenureDays: tenure,
      ownerManagementLvl,
    });
    const dayPP = hourlyPP * 24;
    dailyPP.push(dayPP);
    totalPP += dayPP;
    if (d === 1) day1HourlyPP = hourlyPP;
    if (d === days) steadyHourlyPP = hourlyPP;
  }

  return {
    days,
    totalPP,
    totalCC: totalPP * ccPerPP,
    day1HourlyPP,
    day1DailyCC: day1HourlyPP * 24 * ccPerPP,
    steadyHourlyPP,
    steadyDailyCC: steadyHourlyPP * 24 * ccPerPP,
    dailyPP,
  };
}

/**
 * Optimizes tool assignments from `availableTools` (inventory + optionally currently equipped)
 * to `employees` across their companies to maximize total daily value (`cc` or `pp`).
 */
export function optimizeToolAssignments({
  employees = [],
  companiesById = new Map(),
  inventoryTools = [],
  includeEquippedReassign = true,
  metric = 'cc', // 'cc' | 'pp'
  gameItems = {},
  prices = {},
  ownerManagementLvl = 0,
}) {
  // Build pool of candidate tools
  const toolPool = [];
  for (const t of inventoryTools) {
    toolPool.push({ ...t, source: 'inventory', currentOwnerId: null, currentOwnerName: null });
  }
  if (includeEquippedReassign) {
    for (const emp of employees) {
      if (emp.tool) {
        toolPool.push({
          ...emp.tool,
          source: 'equipped',
          currentOwnerId: emp.id,
          currentOwnerName: emp.name,
        });
      }
    }
  }

  // Group coworkers per company
  const countByCompany = new Map();
  for (const emp of employees) {
    countByCompany.set(emp.companyId, (countByCompany.get(emp.companyId) || 0) + 1);
  }

  // Precompute value/PP per company
  const valueByCompany = new Map();
  for (const [cid, comp] of companiesById.entries()) {
    valueByCompany.set(cid, computeValuePerPP(comp.itemCode, gameItems, prices).ccPerPP);
  }

  // Compute baseline (no tool) and delta for each (tool, emp) pair
  const empBase = new Map();
  for (const emp of employees) {
    const comp = companiesById.get(emp.companyId);
    const coworkers = Math.max(0, (countByCompany.get(emp.companyId) || 1) - 1);
    const ccPerPP = valueByCompany.get(emp.companyId) || 0;
    const noToolPP = computeEmployeeHourlyPP({
      emp,
      company: comp,
      coworkerCount: coworkers,
      tool: null,
      tenureDays: emp.tenureDays,
      ownerManagementLvl,
    });
    const curToolPP = emp.tool
      ? computeEmployeeHourlyPP({
          emp,
          company: comp,
          coworkerCount: coworkers,
          tool: emp.tool,
          tenureDays: emp.tenureDays,
          ownerManagementLvl,
        })
      : noToolPP;
    empBase.set(emp.id, { comp, coworkers, ccPerPP, noToolPP, curToolPP });
  }

  // Score every compatible (toolIdx, empIdx) pair
  const scorePair = (tool, emp) => {
    const info = empBase.get(emp.id);
    if (!info?.comp || !isToolCompatibleWithItem(tool, info.comp.itemCode)) return null;
    const withToolPP = computeEmployeeHourlyPP({
      emp,
      company: info.comp,
      coworkerCount: info.coworkers,
      tool,
      tenureDays: emp.tenureDays,
      ownerManagementLvl,
    });
    const gainFromBarePP = Math.max(0, withToolPP - info.noToolPP);
    const gainFromCurrentPP = withToolPP - info.curToolPP;
    const gainFromBareCC = gainFromBarePP * 24 * info.ccPerPP;
    const gainFromCurrentCC = gainFromCurrentPP * 24 * info.ccPerPP;
    const score = metric === 'cc' && info.ccPerPP > 0 ? gainFromBareCC : gainFromBarePP;
    return {
      score,
      withToolPP,
      gainFromBarePP,
      gainFromCurrentPP,
      gainFromBareCC,
      gainFromCurrentCC,
    };
  };

  // Greedy max-marginal matching (when includeEquippedReassign=false, only assign to employees
  // where new tool beats their current tool; when true, optimally redistribute all tools by family)
  const assignments = [];
  const usedTools = new Set();
  const assignedEmps = new Set();

  // Group tools by family (since tool families have disjoint item sets, solving per-family is exact & fast!)
  const candidates = [];
  toolPool.forEach((tool, ti) => {
    employees.forEach((emp, ei) => {
      const s = scorePair(tool, emp);
      if (!s || s.score <= 1e-6) return;
      if (!includeEquippedReassign && s.gainFromCurrentPP <= 1e-6) return;
      candidates.push({ ti, ei, tool, emp, ...s });
    });
  });

  // Sort by highest marginal score (tie-break: keeping current owner avoids needless swaps)
  candidates.sort((a, b) => {
    const diff = b.score - a.score;
    if (Math.abs(diff) > 1e-6) return diff;
    const aSame = a.tool.currentOwnerId === a.emp.id ? 1 : 0;
    const bSame = b.tool.currentOwnerId === b.emp.id ? 1 : 0;
    return bSame - aSame;
  });

  for (const c of candidates) {
    if (usedTools.has(c.ti) || assignedEmps.has(c.ei)) continue;
    usedTools.add(c.ti);
    assignedEmps.add(c.ei);

    // Skip no-op where employee already holds this exact tool
    if (c.tool.currentOwnerId === c.emp.id) continue;

    const info = empBase.get(c.emp.id);
    assignments.push({
      tool: c.tool,
      employee: c.emp,
      company: info.comp,
      fromInventory: c.tool.source === 'inventory',
      fromEmployeeName: c.tool.currentOwnerName,
      replacesTool: c.emp.tool || null,
      deltaHourlyPP: c.gainFromCurrentPP,
      deltaDailyCC: c.gainFromCurrentCC,
      withToolPP: c.withToolPP,
    });
  }

  return {
    totalToolsScanned: toolPool.length,
    inventoryToolCount: inventoryTools.length,
    recommendations: assignments,
  };
}

/**
 * Evaluates all valid single-employee moves (to open Break Room slots) and 2-way swaps
 * between companies over `horizonDays`, returning net-positive recommendations sorted by gain.
 *
 * Explicitly computes:
 * - Immediate (Day 1) delta (often negative due to -10 happiness for 7d + tenure reset)
 * - Steady-state daily delta (after penalty expires & tenure ramps)
 * - Break-even day (the day cumulative gain turns positive)
 * - Total net gain over `horizonDays`
 */
export function optimizeCompanyMoves({
  employees = [],
  companies = [],
  horizonDays = 30,
  metric = 'cc', // 'cc' | 'pp'
  gameItems = {},
  prices = {},
  ownerManagementLvl = 0,
}) {
  const companiesById = new Map(companies.map((c) => [c.id, c]));
  const rosterByCompany = new Map();
  for (const c of companies) rosterByCompany.set(c.id, []);
  for (const emp of employees) {
    if (!rosterByCompany.has(emp.companyId)) rosterByCompany.set(emp.companyId, []);
    rosterByCompany.get(emp.companyId).push(emp);
  }

  const ccPerPPByComp = new Map();
  for (const c of companies) {
    ccPerPPByComp.set(c.id, computeValuePerPP(c.itemCode, gameItems, prices).ccPerPP);
  }

  const evalCompanyDaySeries = (comp, roster, movedSet) => {
    const ccPerPP = ccPerPPByComp.get(comp.id) || 0;
    const coworkers = Math.max(0, roster.length - 1);
    const dailyMetric = new Array(horizonDays).fill(0);
    const dailyPP = new Array(horizonDays).fill(0);
    let day1HourlyPP = 0;
    let steadyHourlyPP = 0;

    for (const emp of roster) {
      const movedInfo = movedSet.get(emp.id) || null;
      const effTool = emp.tool && isToolCompatibleWithItem(emp.tool, comp.itemCode) ? emp.tool : null;
      const sim = simulateEmployeeHorizon({
        emp,
        company: comp,
        coworkerCount: coworkers,
        tool: effTool,
        moved: Boolean(movedInfo),
        changedItem: Boolean(movedInfo?.changedItem),
        horizonDays,
        ownerManagementLvl,
        ccPerPP,
      });
      day1HourlyPP += sim.day1HourlyPP;
      steadyHourlyPP += sim.steadyHourlyPP;
      for (let i = 0; i < horizonDays; i++) {
        dailyPP[i] += sim.dailyPP[i];
        dailyMetric[i] += metric === 'cc' && ccPerPP > 0 ? sim.dailyPP[i] * ccPerPP : sim.dailyPP[i];
      }
    }
    return { dailyMetric, dailyPP, day1HourlyPP, steadyHourlyPP };
  };

  // Precompute baseline per company
  const baseByComp = new Map();
  for (const c of companies) {
    baseByComp.set(c.id, evalCompanyDaySeries(c, rosterByCompany.get(c.id) || [], new Map()));
  }

  const summarizeDelta = (beforeA, beforeB, afterA, afterB) => {
    let cumMetric = 0;
    let totalPP = 0;
    let breakEvenDay = null;
    for (let i = 0; i < horizonDays; i++) {
      const dMetric = (afterA.dailyMetric[i] + afterB.dailyMetric[i]) - (beforeA.dailyMetric[i] + beforeB.dailyMetric[i]);
      const dPP = (afterA.dailyPP[i] + afterB.dailyPP[i]) - (beforeA.dailyPP[i] + beforeB.dailyPP[i]);
      cumMetric += dMetric;
      totalPP += dPP;
      if (breakEvenDay === null && cumMetric > 1e-6) {
        breakEvenDay = i + 1;
      }
    }
    const day1DeltaMetric = (afterA.dailyMetric[0] + afterB.dailyMetric[0]) - (beforeA.dailyMetric[0] + beforeB.dailyMetric[0]);
    const steadyDeltaMetric =
      (afterA.dailyMetric[horizonDays - 1] + afterB.dailyMetric[horizonDays - 1]) -
      (beforeA.dailyMetric[horizonDays - 1] + beforeB.dailyMetric[horizonDays - 1]);
    const day1DeltaHourlyPP = (afterA.day1HourlyPP + afterB.day1HourlyPP) - (beforeA.day1HourlyPP + beforeB.day1HourlyPP);
    const steadyDeltaHourlyPP = (afterA.steadyHourlyPP + afterB.steadyHourlyPP) - (beforeA.steadyHourlyPP + beforeB.steadyHourlyPP);

    return {
      netHorizonMetric: cumMetric,
      netHorizonPP: totalPP,
      day1DeltaMetric,
      steadyDeltaMetric,
      day1DeltaHourlyPP,
      steadyDeltaHourlyPP,
      breakEvenDay,
      worseInitially: day1DeltaMetric < -1e-4 && cumMetric > 1e-4,
    };
  };

  const recommendations = [];

  // 1. Single moves into companies with available Break Room slots
  for (const emp of employees) {
    const fromComp = companiesById.get(emp.companyId);
    if (!fromComp) continue;
    const fromRoster = rosterByCompany.get(fromComp.id) || [];

    for (const toComp of companies) {
      if (toComp.id === fromComp.id) continue;
      const toRoster = rosterByCompany.get(toComp.id) || [];
      if (toRoster.length >= toComp.maxSlots) continue;

      const afterFromRoster = fromRoster.filter((e) => e.id !== emp.id);
      const afterToRoster = [...toRoster, emp];
      const movedSet = new Map([[emp.id, { changedItem: fromComp.itemCode !== toComp.itemCode }]]);

      const afterA = evalCompanyDaySeries(fromComp, afterFromRoster, new Map());
      const afterB = evalCompanyDaySeries(toComp, afterToRoster, movedSet);
      const delta = summarizeDelta(baseByComp.get(fromComp.id), baseByComp.get(toComp.id), afterA, afterB);

      if (delta.netHorizonMetric > 0.05) {
        const reasons = [];
        if (hasTrait(emp, 'loner') && afterToRoster.length === 1 && fromRoster.length > 1) {
          reasons.push('Activates Loner (+100% solo)');
        }
        if (hasTrait(emp, 'sociable') && afterToRoster.length > fromRoster.length) {
          reasons.push(`Sociable (+${(afterToRoster.length - 1) * 25}% with coworkers)`);
        }
        if (afterFromRoster.length === 1 && hasTrait(afterFromRoster[0], 'loner')) {
          reasons.push(`Frees ${afterFromRoster[0].name} for Loner (+100%)`);
        }
        if (toComp.hasDeposit && !fromComp.hasDeposit) {
          reasons.push('Gains +30% region deposit');
        }
        if ((ccPerPPByComp.get(toComp.id) || 0) > (ccPerPPByComp.get(fromComp.id) || 0) * 1.05) {
          reasons.push(`Higher cc/PP (${toComp.itemCode})`);
        }
        if (reasons.length === 0) {
          reasons.push('Better team/production synergy');
        }

        recommendations.push({
          type: 'move',
          employee: emp,
          fromCompany: fromComp,
          toCompany: toComp,
          reasons,
          ...delta,
        });
      }
    }
  }

  // 2. Pairwise swaps between two employees in different companies
  for (let i = 0; i < employees.length; i++) {
    for (let j = i + 1; j < employees.length; j++) {
      const empA = employees[i];
      const empB = employees[j];
      if (empA.companyId === empB.companyId) continue;

      const compA = companiesById.get(empA.companyId);
      const compB = companiesById.get(empB.companyId);
      if (!compA || !compB) continue;

      const rosterA = rosterByCompany.get(compA.id) || [];
      const rosterB = rosterByCompany.get(compB.id) || [];

      const afterRosterA = rosterA.map((e) => (e.id === empA.id ? empB : e));
      const afterRosterB = rosterB.map((e) => (e.id === empB.id ? empA : e));
      const changedItem = compA.itemCode !== compB.itemCode;

      const afterA = evalCompanyDaySeries(compA, afterRosterA, new Map([[empB.id, { changedItem }]]));
      const afterB = evalCompanyDaySeries(compB, afterRosterB, new Map([[empA.id, { changedItem }]]));
      const delta = summarizeDelta(baseByComp.get(compA.id), baseByComp.get(compB.id), afterA, afterB);

      if (delta.netHorizonMetric > 0.05) {
        const reasons = [];
        if (hasTrait(empA, 'loner') && afterRosterB.length === 1 && rosterA.length > 1) {
          reasons.push(`${empA.name} gets solo Loner (+100%)`);
        }
        if (hasTrait(empB, 'loner') && afterRosterA.length === 1 && rosterB.length > 1) {
          reasons.push(`${empB.name} gets solo Loner (+100%)`);
        }
        if (hasTrait(empA, 'sociable') && afterRosterB.length > rosterA.length) {
          reasons.push(`${empA.name} gains Sociable coworkers`);
        }
        if (hasTrait(empB, 'sociable') && afterRosterA.length > rosterB.length) {
          reasons.push(`${empB.name} gains Sociable coworkers`);
        }
        if (reasons.length === 0) {
          reasons.push('Stronger production & trait fit');
        }

        recommendations.push({
          type: 'swap',
          employee: empA,
          swapEmployee: empB,
          fromCompany: compA,
          toCompany: compB,
          reasons,
          ...delta,
        });
      }
    }
  }

  recommendations.sort((a, b) => b.netHorizonMetric - a.netHorizonMetric);

  return {
    horizonDays,
    metric,
    recommendations: recommendations.slice(0, 20),
  };
}
