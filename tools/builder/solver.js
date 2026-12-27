/**
 * Toolagen — Skill & Build Optimizer Solver Engine
 *
 * Pure, fast (<50ms) discrete optimizers:
 * 1. adviseNextLevelUps()  — Spend Now vs. Save SP (+1..+3 levels lookahead)
 * 2. solveGearOnly()       — Fixed skills, best weapon/ammo/armor/food/pill
 * 3. solveMaxDamage()      — Lagrangian multi-start + 1-opt/2-opt swap polish
 * 4. solveMaxProfit()      — Joint Economy + Energy split + Loot/Gear ROI
 */

import {
  SKILL_DEFS,
  GEAR_CATALOG,
  ARMOR_SLOTS,
  cloneState,
  evaluateBuild,
  getSkillDef,
  isSkillLocked,
  isGearLocked,
  skillUpgradeCost,
} from './engine.js?v=1.0.77-dev';

const fmtK = (v) => (v >= 0 ? '+' : '') + (v / 1000).toFixed(1) + 'K';
const fmtC = (v) => (v >= 0 ? '+' : '') + v.toFixed(1) + 'c';

function meetsConstraints(ev, settings) {
  const minNet = Number(settings?.minNetPerDay) || 0;
  const minDmg = Number(settings?.minDamagePerDay) || 0; // stored in raw damage or K? Convert below:
  const minDmgRaw = minDmg > 0 ? minDmg * 1000 : 0;
  return ev.kpis.netPerDay + 1e-6 >= minNet && ev.kpis.damagePerDay + 1e-6 >= minDmgRaw;
}

/**
 * Evaluates all unlocked armor/weapon/ammo/food/pill combinations while holding skills fixed.
 */
export function solveGearOnly(state, snapshot = null, { goal = 'damage' } = {}) {
  const baseEval = evaluateBuild(state, snapshot);
  const workState = cloneState(state);

  const weaponOpts = isGearLocked(state, 'weapon')
    ? [state.gear.weapon]
    : GEAR_CATALOG.weapon.map((w) => w.id);
  const ammoOpts = isGearLocked(state, 'ammo')
    ? [state.gear.ammo]
    : GEAR_CATALOG.ammo.map((a) => a.id);
  const foodOpts = isGearLocked(state, 'food')
    ? [state.gear.food]
    : GEAR_CATALOG.food.map((f) => f.id);
  const pillOpts = isGearLocked(state, 'pill')
    ? [state.gear.pill]
    : ['off', 'on'];

  // Tier-bundled search for unlocked armor slots keeps runtime instant while checking all rarities
  const tierIndices = [0, 1, 2, 3, 4, 5, 6];
  const anyArmorUnlocked = ARMOR_SLOTS.some((slot) => !isGearLocked(state, slot));
  const armorBundles = anyArmorUnlocked ? tierIndices : [-1];

  let bestFeasible = null;
  let bestFallback = null;

  const isBetterFeasible = (a, b) => {
    if (!b) return true;
    if (goal === 'profit') {
      return a.ev.kpis.netPerDay > b.ev.kpis.netPerDay + 1e-6;
    }
    if (Math.abs(a.ev.kpis.damagePerDay - b.ev.kpis.damagePerDay) > 1) {
      return a.ev.kpis.damagePerDay > b.ev.kpis.damagePerDay;
    }
    return a.ev.kpis.netPerDay > b.ev.kpis.netPerDay;
  };

  for (const wId of weaponOpts) {
    const weapDef = GEAR_CATALOG.weapon.find((w) => w.id === wId);
    const validAmmo = weapDef?.usesAmmo ? ammoOpts : [isGearLocked(state, 'ammo') ? state.gear.ammo : 'none'];
    for (const aId of validAmmo) {
      for (const fId of foodOpts) {
        for (const pId of pillOpts) {
          for (const tIdx of armorBundles) {
            workState.gear.weapon = wId;
            workState.gear.ammo = aId;
            workState.gear.food = fId;
            workState.gear.pill = pId;
            if (tIdx >= 0) {
              for (const slot of ARMOR_SLOTS) {
                if (!isGearLocked(state, slot)) {
                  workState.gear[slot] = GEAR_CATALOG[slot][tIdx].id;
                }
              }
            }
            const ev = evaluateBuild(workState, snapshot);
            const cand = { gear: { ...workState.gear }, ev };
            if (meetsConstraints(ev, state.settings)) {
              if (isBetterFeasible(cand, bestFeasible)) bestFeasible = cand;
            }
            if (!bestFallback || ev.kpis.netPerDay > bestFallback.ev.kpis.netPerDay) {
              bestFallback = cand;
            }
          }
        }
      }
    }
  }

  const chosen = bestFeasible || bestFallback;
  const feasible = Boolean(bestFeasible);
  const proposedState = cloneState(state);
  proposedState.gear = { ...chosen.gear };
  const proposedEval = chosen.ev;

  const changedSlots = Object.keys(proposedState.gear).filter(
    (slot) => proposedState.gear[slot] !== state.gear[slot]
  );

  const minNet = Number(state.settings?.minNetPerDay) || 0;
  return {
    mode: 'gear_only',
    feasible,
    badge: feasible
      ? `GEAR ONLY · ${changedSlots.length ? changedSlots.length + ' SWAPS' : 'OPTIMAL'}`
      : 'GEAR ONLY · FLOOR UNMET',
    title: feasible
      ? (changedSlots.length
          ? `Swap ${changedSlots.map((s) => s[0].toUpperCase() + s.slice(1)).join(', ')} with 0 SP changed`
          : 'Current gear is already optimal for your targets & locks')
      : `No unlocked gear combo hits Net ≥ ${fmtC(minNet)} — showing highest Net loadout`,
    body: feasible
      ? `Skills & mastery held fixed. Damage ${fmtK(proposedEval.kpis.damagePerDay - baseEval.kpis.damagePerDay)}/d · Net ${fmtC(proposedEval.kpis.netPerDay - baseEval.kpis.netPerDay)}/d.`
      : `Try lowering Min Net/day, unlocking armor/weapon slots, or running Max Damage / Max Profit.`,
    proposedState,
    baseEval,
    proposedEval,
    chips: [
      { label: 'WEAPON', value: proposedEval.gearResolved.weapon.label, highlight: proposedState.gear.weapon !== state.gear.weapon },
      { label: 'AMMO / PILL', value: `${proposedEval.gearResolved.weapon.usesAmmo ? proposedEval.gearResolved.ammo.label : 'N/A'} · ${proposedEval.gearResolved.pill.active ? 'Pill ON' : 'Pill OFF'}`, highlight: proposedState.gear.ammo !== state.gear.ammo || proposedState.gear.pill !== state.gear.pill },
      { label: 'SKILLS', value: '0 SP changed', highlight: false },
    ],
  };
}

/**
 * Optimizes energy split (when energyAuto is enabled) in fast discrete steps.
 */
function optimizeEnergySplit(state, snapshot, goal) {
  if (!state.settings?.energyAuto) return state.settings?.energyWork ?? 70;
  const probe = cloneState(state);
  const baseEv = evaluateBuild(probe, snapshot);
  const cap = baseEv.combatStats.energyWorkCap;
  let bestE = probe.settings.energyWork;
  let bestVal = -Infinity;
  const steps = 14;
  for (let i = 0; i <= steps; i++) {
    const e = Math.round((cap * i) / steps);
    probe.settings.energyWork = e;
    const ev = evaluateBuild(probe, snapshot);
    const val = goal === 'profit'
      ? ev.kpis.netPerDay
      : (meetsConstraints(ev, state.settings) ? ev.kpis.damagePerDay : -1e9 + ev.kpis.netPerDay);
    if (val > bestVal) {
      bestVal = val;
      bestE = e;
    }
  }
  return bestE;
}

/**
 * Constrained skill + gear optimizer using multi-start Lagrangian greedy + 1-opt swap polish.
 */
function runSkillAndGearSearch(state, snapshot, { goal = 'damage' } = {}) {
  const baseEval = evaluateBuild(state, snapshot);
  if (state.locks?.allSkills) {
    return solveGearOnly(state, snapshot, { goal });
  }

  const spBudget = baseEval.sp.budget;
  const lambdas = goal === 'profit'
    ? [1e6]
    : [0, 0.05, 0.25, 0.8, 2.5, 8, 25, 80, 250, 900];

  const minStateBase = cloneState(state);
  for (const def of SKILL_DEFS) {
    if (!isSkillLocked(state, def.id)) {
      minStateBase.skills[def.id] = 0;
    }
  }

  // Respect companiesPolicy === 'cap' upper bound during search
  const maxForSkill = (id) => {
    const def = getSkillDef(id, snapshot);
    if (id === 'companies' && state.settings?.companiesPolicy === 'cap') {
      const targetCompSkill = Math.max(0, Math.round(Number(state.settings.companiesCap) || 7) - def.base);
      return Math.min(def.maxLvl, targetCompSkill);
    }
    return def.maxLvl;
  };

  let bestFeasible = null;
  let bestFallback = null;

  const evalCandidate = (candState) => {
    if (candState.settings.energyAuto) {
      candState.settings.energyWork = optimizeEnergySplit(candState, snapshot, goal);
    }
    return evaluateBuild(candState, snapshot);
  };

  for (const lambda of lambdas) {
    const s = cloneState(minStateBase);
    let ev = evalCandidate(s);

    // Greedy fill up to SP budget
    let guard = 140;
    while (guard-- > 0) {
      const left = spBudget - ev.sp.used;
      if (left <= 0) break;
      let bestPick = null;
      let bestScore = 0;

      for (const def of SKILL_DEFS) {
        if (isSkillLocked(state, def.id)) continue;
        const curLvl = s.skills[def.id];
        if (curLvl >= maxForSkill(def.id)) continue;
        const cost = skillUpgradeCost(curLvl);
        if (cost > left) continue;

        s.skills[def.id] = curLvl + 1;
        const nextEv = evaluateBuild(s, snapshot);
        s.skills[def.id] = curLvl;

        const dDmg = nextEv.kpis.damagePerDay - ev.kpis.damagePerDay;
        const dNet = nextEv.kpis.netPerDay - ev.kpis.netPerDay;
        const score = goal === 'profit'
          ? dNet / cost
          : (dDmg + lambda * dNet) / cost;

        if (score > bestScore) {
          bestScore = score;
          bestPick = def.id;
        }
      }
      if (!bestPick) break;
      s.skills[bestPick] += 1;
      ev = evaluateBuild(s, snapshot);
    }

    // Optimize unlocked gear & consumables for this skill vector
    const gearOpt = solveGearOnly(s, snapshot, { goal });
    s.gear = { ...gearOpt.proposedState.gear };
    if (s.settings.energyAuto) {
      s.settings.energyWork = optimizeEnergySplit(s, snapshot, goal);
    }
    ev = evaluateBuild(s, snapshot);

    // 1-opt swap polish (lower one unlocked skill by 1, raise another within SP budget)
    for (let pass = 0; pass < 3; pass++) {
      let improved = false;
      for (const downDef of SKILL_DEFS) {
        if (isSkillLocked(state, downDef.id) || s.skills[downDef.id] <= 0) continue;
        const origDown = s.skills[downDef.id];
        s.skills[downDef.id] = origDown - 1;
        const freed = origDown;

        for (const upDef of SKILL_DEFS) {
          if (upDef.id === downDef.id || isSkillLocked(state, upDef.id)) continue;
          const origUp = s.skills[upDef.id];
          if (origUp >= maxForSkill(upDef.id)) continue;
          const costUp = skillUpgradeCost(origUp);
          const curLeft = spBudget - (ev.sp.used - freed);
          if (costUp > curLeft) continue;

          s.skills[upDef.id] = origUp + 1;
          const nextEv = evaluateBuild(s, snapshot);
          const curFeas = meetsConstraints(ev, state.settings);
          const nxtFeas = meetsConstraints(nextEv, state.settings);

          let accept = false;
          if (goal === 'profit') {
            accept = nextEv.kpis.netPerDay > ev.kpis.netPerDay + 0.05;
          } else if (nxtFeas && !curFeas) {
            accept = true;
          } else if (nxtFeas && curFeas) {
            accept = nextEv.kpis.damagePerDay > ev.kpis.damagePerDay + 5;
          } else if (!nxtFeas && !curFeas) {
            accept = nextEv.kpis.netPerDay > ev.kpis.netPerDay + 0.5;
          }

          if (accept) {
            ev = nextEv;
            improved = true;
            break;
          }
          s.skills[upDef.id] = origUp;
        }
        if (improved) break;
        s.skills[downDef.id] = origDown;
      }
      if (!improved) break;
    }

    const cand = { state: s, ev };
    if (meetsConstraints(ev, state.settings)) {
      if (
        !bestFeasible ||
        (goal === 'profit'
          ? ev.kpis.netPerDay > bestFeasible.ev.kpis.netPerDay + 0.01
          : ev.kpis.damagePerDay > bestFeasible.ev.kpis.damagePerDay + 1)
      ) {
        bestFeasible = cand;
      }
    }
    if (!bestFallback || ev.kpis.netPerDay > bestFallback.ev.kpis.netPerDay) {
      bestFallback = cand;
    }
  }

  const chosen = bestFeasible || bestFallback;
  const feasible = Boolean(bestFeasible);
  const changedSkills = SKILL_DEFS.filter(
    (d) => chosen.state.skills[d.id] !== state.skills[d.id]
  ).map((d) => `${d.short} ${state.skills[d.id]}→${chosen.state.skills[d.id]}`);
  const changedGear = Object.keys(chosen.state.gear).filter(
    (slot) => chosen.state.gear[slot] !== state.gear[slot]
  ).length;

  const minNet = Number(state.settings?.minNetPerDay) || 0;
  return {
    mode: goal === 'profit' ? 'max_profit' : 'max_dmg',
    feasible,
    badge: goal === 'profit'
      ? 'MAX PROFIT'
      : (feasible ? `MAX DAMAGE · FLOOR ${fmtC(minNet)}` : 'MAX DAMAGE · FLOOR UNMET'),
    title: goal === 'profit'
      ? `Net ${fmtC(chosen.ev.kpis.netPerDay)}/day (${fmtC(chosen.ev.kpis.netPerDay - baseEval.kpis.netPerDay)} vs. current)`
      : feasible
        ? `Damage ${(chosen.ev.kpis.damageK).toFixed(1)}K/day (${fmtK(chosen.ev.kpis.damagePerDay - baseEval.kpis.damagePerDay)} vs. current)`
        : `Floor Net ≥ ${fmtC(minNet)} unreachable with current locks — showing max Net build`,
    body: changedSkills.length || changedGear
      ? `Adjusts ${changedSkills.length} skill(s) and ${changedGear} gear slot(s) while preserving all locks. Cost / 1M: ${Math.round(chosen.ev.kpis.costPer1M)}c.`
      : 'Your current allocation is already at the solver optimum for the active targets & locks.',
    proposedState: chosen.state,
    baseEval,
    proposedEval: chosen.ev,
    chips: [
      { label: 'KEY SKILLS', value: changedSkills.slice(0, 4).join(' · ') || 'No skill changes', highlight: changedSkills.length > 0 },
      { label: 'WEAPON / AMMO', value: `${chosen.ev.gearResolved.weapon.label} · ${chosen.ev.gearResolved.weapon.usesAmmo ? chosen.ev.gearResolved.ammo.label : 'No Ammo'}`, highlight: chosen.state.gear.weapon !== state.gear.weapon },
      { label: 'WORK SPLIT', value: `${Math.round(chosen.state.settings.energyWork)} / ${Math.round(chosen.ev.combatStats.energyWorkCap)} energy`, highlight: chosen.state.settings.energyWork !== state.settings.energyWork },
    ],
  };
}

export function solveMaxDamage(state, snapshot = null) {
  return runSkillAndGearSearch(state, snapshot, { goal: 'damage' });
}

export function solveMaxProfit(state, snapshot = null) {
  return runSkillAndGearSearch(state, snapshot, { goal: 'profit' });
}

/**
 * Finds the best single-step or multi-step skill upgrades within a given extra SP budget.
 */
function findBestUpgradeForBudget(state, snapshot, spAvailable, objective = 'damage') {
  const baseEv = evaluateBuild(state, snapshot);
  const s = cloneState(state);
  let remaining = Math.max(0, Math.floor(spAvailable));
  const picks = [];

  while (remaining > 0) {
    let best = null;
    const curEv = evaluateBuild(s, snapshot);
    for (const def of SKILL_DEFS) {
      if (isSkillLocked(state, def.id)) continue;
      const lvl = s.skills[def.id];
      if (lvl >= getSkillDef(def.id, snapshot).maxLvl) continue;
      const cost = skillUpgradeCost(lvl);
      if (cost > remaining) continue;
      s.skills[def.id] = lvl + 1;
      const nextEv = evaluateBuild(s, snapshot);
      s.skills[def.id] = lvl;

      const dDmg = nextEv.kpis.damagePerDay - curEv.kpis.damagePerDay;
      const dNet = nextEv.kpis.netPerDay - curEv.kpis.netPerDay;
      const gain = objective === 'profit' ? dNet : dDmg;
      const eff = gain / cost;
      if (gain > 0 && (!best || eff > best.eff)) {
        best = { id: def.id, name: def.name, from: lvl, to: lvl + 1, cost, dDmg, dNet, gain, eff };
      }
    }
    if (!best) break;
    s.skills[best.id] = best.to;
    remaining -= best.cost;
    picks.push(best);
  }

  const endEv = evaluateBuild(s, snapshot);
  const spent = spAvailable - remaining;
  const totalGain = objective === 'profit'
    ? endEv.kpis.netPerDay - baseEv.kpis.netPerDay
    : endEv.kpis.damagePerDay - baseEv.kpis.damagePerDay;

  return {
    state: s,
    ev: endEv,
    picks,
    spent,
    remaining,
    totalDmgDelta: endEv.kpis.damagePerDay - baseEv.kpis.damagePerDay,
    totalNetDelta: endEv.kpis.netPerDay - baseEv.kpis.netPerDay,
    gainPerSp: spent > 0 ? totalGain / spent : 0,
  };
}

/**
 * Next Level-Up Advisor: explicitly answers whether to SPEND NOW or SAVE SP
 * by looking ahead 1..3 levels (+4 SP/level up to Lv.50).
 */
export function adviseNextLevelUps(state, snapshot = null, { horizonLevels = 3, objective = 'damage' } = {}) {
  const baseEval = evaluateBuild(state, snapshot);
  const spNow = Math.max(0, baseEval.sp.left);
  const spPerLevel = state.level < 50 ? 4 : 0;

  // Per-skill marginal Δ/SP heatmap
  const rawDeltas = [];
  for (const def of SKILL_DEFS) {
    const lvl = state.skills[def.id] || 0;
    const maxLvl = getSkillDef(def.id, snapshot).maxLvl;
    if (lvl >= maxLvl || isSkillLocked(state, def.id)) {
      rawDeltas.push({ id: def.id, cost: 0, gain: 0, eff: 0, dDmg: 0, dNet: 0, locked: isSkillLocked(state, def.id) });
      continue;
    }
    const cost = skillUpgradeCost(lvl);
    const probe = cloneState(state);
    probe.skills[def.id] = lvl + 1;
    const nextEv = evaluateBuild(probe, snapshot);
    const dDmg = nextEv.kpis.damagePerDay - baseEval.kpis.damagePerDay;
    const dNet = nextEv.kpis.netPerDay - baseEval.kpis.netPerDay;
    const gain = objective === 'profit' ? dNet : dDmg;
    rawDeltas.push({ id: def.id, name: def.name, from: lvl, to: lvl + 1, cost, dDmg, dNet, gain, eff: gain / cost, locked: false });
  }

  const maxEff = Math.max(1e-6, ...rawDeltas.map((x) => Math.max(0, x.eff)));
  const skillHeatmap = {};
  for (const item of rawDeltas) {
    skillHeatmap[item.id] = {
      ...item,
      heat: item.eff > 0 ? Math.round((item.eff / maxEff) * 100) : 0,
      label: item.eff > 0
        ? (objective === 'profit' ? `${fmtC(item.eff)}/SP` : `${(item.eff / 1000).toFixed(2)}K/SP`)
        : '—',
    };
  }

  const immediatePlan = findBestUpgradeForBudget(state, snapshot, spNow, objective);

  // Check if holding SP unlocks a single higher-efficiency breakpoint in +1..+horizonLevels
  const milestones = [];
  for (let w = 0; w <= horizonLevels; w++) {
    const budget = spNow + w * spPerLevel;
    const plan = w === 0 ? immediatePlan : findBestUpgradeForBudget(state, snapshot, budget, objective);
    milestones.push({
      waitLevels: w,
      level: state.level + w,
      budget,
      plan,
    });
  }

  const bestSingleFuture = rawDeltas
    .filter((x) => !x.locked && x.cost > spNow && x.gain > 0)
    .sort((a, b) => b.eff - a.eff)[0] || null;

  const bestNow = rawDeltas
    .filter((x) => !x.locked && x.cost <= spNow && x.gain > 0)
    .sort((a, b) => b.eff - a.eff)[0] || null;

  const waitLevelsNeeded = bestSingleFuture && spPerLevel > 0
    ? Math.ceil((bestSingleFuture.cost - spNow) / spPerLevel)
    : 0;

  const shouldSave = Boolean(
    bestSingleFuture &&
    waitLevelsNeeded > 0 &&
    waitLevelsNeeded <= horizonLevels &&
    (!bestNow || bestSingleFuture.eff > bestNow.eff * 1.12)
  );

  if (shouldSave) {
    const prop = cloneState(state);
    prop.level = state.level + waitLevelsNeeded;
    prop.skills[bestSingleFuture.id] = bestSingleFuture.to;
    const propEval = evaluateBuild(prop, snapshot);
    return {
      mode: 'next',
      feasible: true,
      verdict: 'SAVE_SP',
      waitLevels: waitLevelsNeeded,
      recommendedSkill: bestSingleFuture.id,
      recommendedToLevel: bestSingleFuture.to,
      badge: `HOLD ${spNow} SP · WAIT ${waitLevelsNeeded} LVL`,
      title: `Save ${spNow} SP for Lv.${state.level + waitLevelsNeeded} ${bestSingleFuture.name} ${bestSingleFuture.from}→${bestSingleFuture.to}`,
      body: bestNow
        ? `Spending now on ${bestNow.name} ${bestNow.from}→${bestNow.to} yields ${fmtK(bestNow.dDmg)}/d (${(bestNow.eff / 1000).toFixed(2)}K/SP). Waiting ${waitLevelsNeeded} level(s) for ${bestSingleFuture.name} yields ${fmtK(bestSingleFuture.dDmg)}/d (${(bestSingleFuture.eff / 1000).toFixed(2)}K/SP — ${(bestSingleFuture.eff / bestNow.eff).toFixed(2)}× better per SP).`
        : `You currently have ${spNow} unspent SP. Holding until Lv.${state.level + waitLevelsNeeded} unlocks ${bestSingleFuture.name} ${bestSingleFuture.from}→${bestSingleFuture.to} (${fmtK(bestSingleFuture.dDmg)}/d).`,
      proposedState: prop,
      baseEval,
      proposedEval: propEval,
      milestones,
      skillHeatmap,
      chips: milestones.slice(0, 3).map((m) => {
        const head = m.plan.picks[0];
        return {
          label: m.waitLevels === 0 ? `NOW (Lv.${m.level} · ${m.budget} SP)` : `LV.${m.level} (+${m.waitLevels} · ${m.budget} SP)`,
          value: head ? `${head.name} ${head.from}→${head.to} (${fmtK(m.plan.totalDmgDelta)})` : 'Save SP',
          highlight: m.waitLevels === waitLevelsNeeded,
        };
      }),
    };
  }

  if (bestNow) {
    const prop = cloneState(immediatePlan.state);
    const propEval = immediatePlan.ev;
    const summary = immediatePlan.picks.map((p) => `${p.name} ${p.from}→${p.to}`).join(' + ');
    return {
      mode: 'next',
      feasible: true,
      verdict: 'SPEND_NOW',
      waitLevels: 0,
      recommendedSkill: bestNow.id,
      recommendedToLevel: bestNow.to,
      badge: `SPEND NOW · ${immediatePlan.spent} SP`,
      title: `Spend ${immediatePlan.spent} SP now on ${summary}`,
      body: `No upcoming breakpoint in the next ${horizonLevels} levels beats the Δ/SP of upgrading ${bestNow.name} today (${(bestNow.eff / 1000).toFixed(2)}K dmg/SP).`,
      proposedState: prop,
      baseEval,
      proposedEval: propEval,
      milestones,
      skillHeatmap,
      chips: milestones.slice(0, 3).map((m) => {
        const head = m.plan.picks[0];
        return {
          label: m.waitLevels === 0 ? `NOW (Lv.${m.level} · ${m.budget} SP)` : `LV.${m.level} (+${m.waitLevels} · ${m.budget} SP)`,
          value: head ? `${head.name} ${head.from}→${head.to} (${fmtK(m.plan.totalDmgDelta)})` : 'Hold SP',
          highlight: m.waitLevels === 0,
        };
      }),
    };
  }

  return {
    mode: 'next',
    feasible: true,
    verdict: 'SAVE_SP',
    waitLevels: 1,
    recommendedSkill: null,
    recommendedToLevel: 0,
    badge: 'MAXED OR LOCKED',
    title: 'No unlocked skill upgrades available right now',
    body: 'All skills are either locked or at maximum level for your current settings.',
    proposedState: cloneState(state),
    baseEval,
    proposedEval: baseEval,
    milestones,
    skillHeatmap,
    chips: [],
  };
}
