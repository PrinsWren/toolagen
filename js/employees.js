/**
 * Toolagen — WarEra Employee Manager Optimization Engine
 *
 * Pure client-side calculator for:
 * 1. Universal tool assignment (inventory + equipped tools -> employees)
 *    ranked best-to-worst, accounting for Handy (+40% with tool) and
 *    Improviser (+25% without tool, loses if equipped with <25% tool).
 * 2. Optimal company placement & swaps (accounting for traits, break room slots,
 *    -10 happiness 7-day move penalty, same-good tenure reset/ramp, and X-day horizon).
 */

export const MOVE_HAPPINESS_PENALTY = 10; // -10 happiness (-10% output) for 7 days
export const MOVE_PENALTY_DAYS = 7;
export const MAX_TENURE_BONUS_PCT = 20; // +1% per day on same good, capped at +20%
export const HANDY_TOOL_BONUS_PCT = 40; // +40% production when equipped with a working tool
export const IMPROVISER_NO_TOOL_BONUS_PCT = 25; // +25% production when without a working tool

export const TOOL_FAMILY_ITEMS = {
  sickle: ['grain', 'livestock', 'fish', 'coca', 'wood'],
  pickaxe: ['limestone', 'iron', 'lead', 'petroleum'],
  skillet: ['bread', 'steak', 'cookedFish'],
  hammer: ['concrete', 'steel', 'paper'],
  flask: ['oil', 'cocain'],
  caliper: ['lightAmmo', 'ammo', 'heavyAmmo'],
};

export const TOOL_FAMILY_LABELS = {
  tool: 'Tool',
  universal: 'Tool',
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

export function getToolFamily(toolCode) {
  const m = /^(sickle|pickaxe|skillet|hammer|flask|caliper|tool|universal)/i.exec(String(toolCode || '').trim());
  return m ? m[1].toLowerCase() : 'tool';
}

export function isWorkingTool(tool) {
  if (!tool) return false;
  if (tool.isBroken) return false;
  if (tool.durability !== null && tool.durability !== undefined && Number(tool.durability) <= 0) {
    return false;
  }
  return (Number(tool.bonusPct) || 0) > 0;
}

/**
 * WarEra unified tools into a single universal tool usable in any company.
 * Only restrict if the API explicitly supplies a non-empty `allowedItems` array.
 */
export function isToolCompatibleWithItem(tool, itemCode) {
  if (!isWorkingTool(tool)) return false;
  if (Array.isArray(tool.allowedItems) && tool.allowedItems.length > 0 && itemCode) {
    return tool.allowedItems.includes(itemCode);
  }
  return true;
}

/**
 * Computes net market value (in cc) per 1 Production Point (PP) for an item.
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
 * Computes net production % contribution from tool + tool-related traits (Handy & Improviser).
 * - Working tool: +tool.bonusPct (+40% extra if Handy; Improviser loses its +25% bare bonus)
 * - No working tool: +25% if Improviser, 0% otherwise
 */
export function computeToolAndTraitBonusPct(emp, tool, itemCode) {
  const working = Boolean(tool && isToolCompatibleWithItem(tool, itemCode));
  if (working) {
    const toolPct = Math.max(0, Number(tool.bonusPct) || 0);
    const handyBonus = hasTrait(emp, 'handy') ? HANDY_TOOL_BONUS_PCT : 0;
    return toolPct + handyBonus;
  }
  return hasTrait(emp, 'improviser') ? IMPROVISER_NO_TOOL_BONUS_PCT : 0;
}

/**
 * Computes non-tool trait production modifiers (%) for an employee.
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
    if (t === 'miner' && TOOL_FAMILY_ITEMS.pickaxe.includes(itemCode)) pct += 15;
    if (t === 'farmer' && TOOL_FAMILY_ITEMS.sickle.includes(itemCode)) pct += 15;
    if (t === 'chef' && TOOL_FAMILY_ITEMS.skillet.includes(itemCode)) pct += 15;
  }
  return pct;
}

/**
 * Computes hourly PP for an employee on a specific day given environment parameters.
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
  const toolAndTraitPct = computeToolAndTraitBonusPct(emp, tool, company?.itemCode);
  const traitPct = computeTraitProductionPct(emp, coworkerCount, company?.itemCode);
  const depositPct = company?.hasDeposit ? 30 : 0;

  const totalMult = Math.max(0.1, 1 + (happinessPct + mgmtPct + tenurePct + toolAndTraitPct + traitPct + depositPct) / 100);
  return basePP * totalMult;
}

/**
 * Simulates an employee's total PP and cc output over `horizonDays` days.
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
 * Optimizes universal tool assignments from ALL available tools (inventory + equipped)
 * and produces a full ranked list (Best -> Worst employee to give a tool) along with
 * exact recommendations (including unequipping tools from Improvisers who lose value).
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
  // Build pool of all working tools
  const allTools = [];
  for (const t of inventoryTools) {
    if (isWorkingTool(t)) {
      allTools.push({ ...t, source: 'inventory', currentOwnerId: null, currentOwnerName: null });
    }
  }
  for (const emp of employees) {
    if (emp.tool && isWorkingTool(emp.tool)) {
      allTools.push({
        ...emp.tool,
        source: 'equipped',
        currentOwnerId: emp.id,
        currentOwnerName: emp.name,
      });
    }
  }

  // Sort tools from strongest to weakest
  allTools.sort((a, b) => (Number(b.bonusPct) || 0) - (Number(a.bonusPct) || 0));
  const bestTool = allTools[0] || { bonusPct: 20, family: 'tool', rarity: 'rare' };

  const countByCompany = new Map();
  for (const emp of employees) {
    countByCompany.set(emp.companyId, (countByCompany.get(emp.companyId) || 0) + 1);
  }

  const valueByCompany = new Map();
  for (const [cid, comp] of companiesById.entries()) {
    valueByCompany.set(cid, computeValuePerPP(comp.itemCode, gameItems, prices).ccPerPP);
  }

  // Precompute bare (no tool), current, and "with best tool" metrics for every employee
  const empStats = employees.map((emp) => {
    const comp = companiesById.get(emp.companyId) || null;
    const coworkers = Math.max(0, (countByCompany.get(emp.companyId) || 1) - 1);
    const ccPerPP = comp ? valueByCompany.get(comp.id) || 0 : 0;
    const bareHourlyPP = computeEmployeeHourlyPP({
      emp,
      company: comp,
      coworkerCount: coworkers,
      tool: null,
      tenureDays: emp.tenureDays,
      ownerManagementLvl,
    });
    const currentHourlyPP = computeEmployeeHourlyPP({
      emp,
      company: comp,
      coworkerCount: coworkers,
      tool: emp.tool,
      tenureDays: emp.tenureDays,
      ownerManagementLvl,
    });
    const bestToolHourlyPP = computeEmployeeHourlyPP({
      emp,
      company: comp,
      coworkerCount: coworkers,
      tool: bestTool,
      tenureDays: emp.tenureDays,
      ownerManagementLvl,
    });

    const isHandy = hasTrait(emp, 'handy');
    const isImproviser = hasTrait(emp, 'improviser');
    const basePP = Math.max(0, Number(emp.production) || 0) / 4;
    const valuePerPct = metric === 'cc' && ccPerPP > 0 ? (basePP * 24 * ccPerPP) / 100 : basePP / 100;

    // Score for "who benefits most from having the best tool"
    const gainWithBestPP = bestToolHourlyPP - bareHourlyPP;
    const gainWithBestCC = gainWithBestPP * 24 * ccPerPP;
    const bestToolScore = metric === 'cc' && ccPerPP > 0 ? gainWithBestCC : gainWithBestPP;

    // Flag if currently equipped tool is actively hurting this employee (e.g. Improviser with <25% tool)
    const currentToolHurts = Boolean(emp.tool && isWorkingTool(emp.tool) && currentHourlyPP < bareHourlyPP - 1e-6);

    return {
      emp,
      comp,
      coworkers,
      ccPerPP,
      bareHourlyPP,
      currentHourlyPP,
      gainWithBestPP,
      gainWithBestCC,
      bestToolScore,
      valuePerPct,
      isHandy,
      isImproviser,
      currentToolHurts,
    };
  });

  // Assign available tools optimally:
  // If includeEquippedReassign is true, redistribute ALL tools (inventory + equipped) from best to worst.
  // If false, keep current equipped tools locked (unless they hurt an Improviser!) and only assign inventory tools.
  const assignedToolByEmpId = new Map();
  const poolToAssign = includeEquippedReassign
    ? [...allTools]
    : allTools.filter((t) => t.source === 'inventory');

  if (!includeEquippedReassign) {
    for (const s of empStats) {
      if (s.emp.tool && isWorkingTool(s.emp.tool) && !s.currentToolHurts) {
        assignedToolByEmpId.set(s.emp.id, {
          ...s.emp.tool,
          source: 'equipped',
          currentOwnerId: s.emp.id,
          currentOwnerName: s.emp.name,
        });
      }
    }
  }

  // Exact greedy assignment from strongest tool to weakest tool:
  // Because tool bonus is additive on basePP, for each tool pick the unassigned employee
  // with the maximum positive net gain (accounting for Handy +40% and Improviser -25%).
  const usedToolIds = new Set();
  for (const tool of poolToAssign) {
    let bestPick = null;
    for (const s of empStats) {
      if (!s.comp) continue;
      if (!isToolCompatibleWithItem(tool, s.comp.itemCode)) continue;

      const existingAssigned = assignedToolByEmpId.get(s.emp.id);
      if (includeEquippedReassign && existingAssigned) continue;

      const withToolPP = computeEmployeeHourlyPP({
        emp: s.emp,
        company: s.comp,
        coworkerCount: s.coworkers,
        tool,
        tenureDays: s.emp.tenureDays,
        ownerManagementLvl,
      });

      const refPP = existingAssigned
        ? computeEmployeeHourlyPP({
            emp: s.emp,
            company: s.comp,
            coworkerCount: s.coworkers,
            tool: existingAssigned,
            tenureDays: s.emp.tenureDays,
            ownerManagementLvl,
          })
        : s.bareHourlyPP;

      const deltaPP = withToolPP - refPP;
      if (deltaPP <= 1e-6) continue; // Never assign a tool that hurts or gives 0 gain (e.g. Improviser with <25% tool)

      const deltaMetric = metric === 'cc' && s.ccPerPP > 0 ? deltaPP * 24 * s.ccPerPP : deltaPP;
      const keepBonus = tool.currentOwnerId === s.emp.id ? 1e-5 : 0; // Tie-break: avoid unnecessary swap
      if (!bestPick || deltaMetric + keepBonus > bestPick.score) {
        bestPick = { s, deltaPP, score: deltaMetric + keepBonus };
      }
    }

    if (bestPick) {
      usedToolIds.add(tool.id);
      assignedToolByEmpId.set(bestPick.s.emp.id, tool);
    }
  }

  // Build full ranked list (Best -> Worst employee to receive a tool)
  const rankedEmployees = empStats
    .map((s) => {
      const recTool = assignedToolByEmpId.get(s.emp.id) || null;
      const recHourlyPP = computeEmployeeHourlyPP({
        emp: s.emp,
        company: s.comp,
        coworkerCount: s.coworkers,
        tool: recTool,
        tenureDays: s.emp.tenureDays,
        ownerManagementLvl,
      });
      const deltaFromCurrentPP = recHourlyPP - s.currentHourlyPP;
      const deltaFromCurrentCC = deltaFromCurrentPP * 24 * s.ccPerPP;
      const deltaFromBarePP = recHourlyPP - s.bareHourlyPP;
      const deltaFromBareCC = deltaFromBarePP * 24 * s.ccPerPP;

      let action = 'none';
      if (!recTool && s.emp.tool && isWorkingTool(s.emp.tool)) {
        action = s.currentToolHurts ? 'unequip_loss' : 'unequip';
      } else if (recTool && recTool.currentOwnerId === s.emp.id) {
        action = 'keep';
      } else if (recTool && recTool.source === 'inventory') {
        action = 'equip_inventory';
      } else if (recTool && recTool.source === 'equipped') {
        action = 'move_from_employee';
      }

      let traitNote = '';
      if (s.isHandy) traitNote = 'Needs tool (Handy +40%)';
      else if (s.isImproviser) traitNote = 'Improviser (+25% bare — loses with <25% tool)';

      return {
        employee: s.emp,
        company: s.comp,
        isHandy: s.isHandy,
        isImproviser: s.isImproviser,
        traitNote,
        currentTool: s.emp.tool || null,
        recommendedTool: recTool,
        action,
        currentToolHurts: s.currentToolHurts,
        bareHourlyPP: s.bareHourlyPP,
        currentHourlyPP: s.currentHourlyPP,
        recommendedHourlyPP: recHourlyPP,
        deltaFromCurrentPP,
        deltaFromCurrentCC,
        deltaFromBarePP,
        deltaFromBareCC,
        bestToolScore: s.bestToolScore,
        gainWithBestPP: s.gainWithBestPP,
        gainWithBestCC: s.gainWithBestCC,
      };
    })
    .sort((a, b) => {
      // Rank best -> worst employee to give a tool:
      // 1. Assigned tool benefit (or potential gain with best tool) descending
      // 2. Improvisers who lose with a tool sink to the bottom
      return b.bestToolScore - a.bestToolScore;
    });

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

/**
 * Evaluates all valid single-employee moves (to open Break Room slots) and 2-way swaps
 * between companies over `horizonDays`, returning net-positive recommendations sorted by gain.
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
