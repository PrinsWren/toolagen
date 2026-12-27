/**
 * Toolagen — Skill & Build Optimizer Solver Engine (v1.0.86-dev)
 *
 * Pure discrete optimizers with strict WarEra legality:
 * - Weapon + Ammo rule: knife => 'none'; firearms => lightAmmo/ammo/heavyAmmo ONLY.
 * - Independent per-slot armor optimization (coordinate ascent across tiers 0..6).
 * - Multi-seed alternating skill + gear search with 1-down→multi-up & 2-down→1-up swaps.
 * - Lagrangian λ geometric sweep + binary-search refinement for Max Damage.
 *
 * Public API:
 * 1. adviseNextLevelUps()  — Spend Now vs. Save SP (+1..+3 levels lookahead)
 * 2. solveGearOnly()       — Fixed skills, best legal weapon/ammo/armor/food/pill
 * 3. solveMaxDamage()      — Multi-seed Lagrangian + binary search + swap polish
 * 4. solveMaxProfit()      — Multi-seed alternating Economy + Energy + Loot/Gear ROI
 * 5. computeParetoStrip()  — Fast 4-point Damage-vs-Net frontier chips
 */

import {
  SKILL_DEFS,
  GEAR_CATALOG,
  ARMOR_SLOTS,
  LEGAL_FIREARM_AMMO,
  cloneState,
  evaluateBuild,
  getSkillDef,
  isSkillLocked,
  isGearLocked,
  normalizeGearAmmo,
  skillUpgradeCost,
} from './engine.js?v=1.0.86-dev';

const fmtK = (v) => (v >= 0 ? '+' : '') + (v / 1000).toFixed(1) + 'K';
const fmtC = (v) => (v >= 0 ? '+' : '') + v.toFixed(1) + 'c';

function meetsConstraints(ev, settings) {
  const minNet = Number(settings?.minNetPerDay) || 0;
  const minDmgRaw = Math.max(0, Number(settings?.minDamagePerDay) || 0) * 1000;
  return ev.kpis.netPerDay + 1e-6 >= minNet && ev.kpis.damagePerDay + 1e-6 >= minDmgRaw;
}

function getLegalWeaponAmmoPairs(state) {
  const weaponLocked = isGearLocked(state, 'weapon');
  const ammoLocked = isGearLocked(state, 'ammo');
  const lockedAmmo = state.gear?.ammo;
  const weaponOpts = weaponLocked
    ? [state.gear.weapon]
    : GEAR_CATALOG.weapon.map((w) => w.id);

  const pairs = [];
  for (const wId of weaponOpts) {
    const weapDef = GEAR_CATALOG.weapon.find((w) => w.id === wId);
    if (!weapDef) continue;
    if (!weapDef.usesAmmo) {
      if (ammoLocked && lockedAmmo && lockedAmmo !== 'none') continue;
      pairs.push([wId, 'none']);
    } else {
      if (ammoLocked) {
        if (!LEGAL_FIREARM_AMMO.includes(lockedAmmo)) {
          if (weaponLocked) pairs.push([wId, 'lightAmmo']);
          continue;
        }
        pairs.push([wId, lockedAmmo]);
      } else {
        for (const aId of LEGAL_FIREARM_AMMO) {
          pairs.push([wId, aId]);
        }
      }
    }
  }

  if (pairs.length === 0) {
    const fallbackGear = normalizeGearAmmo({ ...state.gear });
    pairs.push([fallbackGear.weapon, fallbackGear.ammo]);
  }
  return pairs;
}

function makeGearScorer(state, goal, lambda) {
  if (goal === 'profit') {
    return (ev) => ev.kpis.netPerDay;
  }
  if (lambda !== null && Number.isFinite(lambda)) {
    return (ev) => ev.kpis.damagePerDay + lambda * ev.kpis.netPerDay;
  }
  const minNet = Number(state.settings?.minNetPerDay) || 0;
  const minDmgRaw = Math.max(0, Number(state.settings?.minDamagePerDay) || 0) * 1000;
  return (ev) => {
    const okNet = ev.kpis.netPerDay + 1e-6 >= minNet;
    const okDmg = ev.kpis.damagePerDay + 1e-6 >= minDmgRaw;
    if (okNet && okDmg) return 1e12 + ev.kpis.damagePerDay + ev.kpis.netPerDay * 1e-3;
    return -1e12 + ev.kpis.netPerDay * 1e4 + ev.kpis.damagePerDay * 1e-3;
  };
}

/**
 * Independent per-slot coordinate ascent across armor tiers 0..6.
 */
function optimizeArmorPerSlot(workState, snapshot, scoreFn, unlockedArmorSlots, passes = 2) {
  let curEv = evaluateBuild(workState, snapshot);
  let curScore = scoreFn(curEv);

  for (let pass = 0; pass < passes; pass++) {
    let improved = false;
    for (let sIdx = 0; sIdx < unlockedArmorSlots.length; sIdx++) {
      const slot = unlockedArmorSlots[sIdx];
      const catalog = GEAR_CATALOG[slot];
      const origId = workState.gear[slot];
      let bestId = origId;
      let bestScore = curScore;
      let bestEv = curEv;

      for (let t = 0; t < catalog.length; t++) {
        const candId = catalog[t].id;
        if (candId === origId) continue;
        workState.gear[slot] = candId;
        const ev = evaluateBuild(workState, snapshot);
        const sc = scoreFn(ev);
        if (sc > bestScore + 1e-6) {
          bestScore = sc;
          bestId = candId;
          bestEv = ev;
        }
      }

      workState.gear[slot] = bestId;
      if (bestId !== origId) {
        curScore = bestScore;
        curEv = bestEv;
        improved = true;
      }
    }
    if (!improved) break;
  }

  return curEv;
}

function getArmorStartTier(slot, baseState, goal, lambda) {
  if (isGearLocked(baseState, slot)) return baseState.gear[slot];
  if (goal === 'profit') return slot === 'helmet' ? 'none' : GEAR_CATALOG[slot][3].id;
  if (lambda !== null && lambda >= 6000) return slot === 'helmet' ? 'none' : GEAR_CATALOG[slot][3].id;
  if (lambda !== null && lambda <= 500) return GEAR_CATALOG[slot][5].id;
  return GEAR_CATALOG[slot][4].id;
}

/**
 * Evaluates all legal (weapon, ammo, food, pill) combos and optimizes each
 * unlocked armor slot independently via coordinate ascent.
 */
export function solveGearOnly(state, snapshot = null, { goal = 'damage', lambda = null, fast = false } = {}) {
  const baseEval = evaluateBuild(state, snapshot);
  const workState = cloneState(state);
  workState.gearUseMarketAvg = true;

  const weaponAmmoPairs = getLegalWeaponAmmoPairs(state);
  const foodOpts = isGearLocked(state, 'food')
    ? [state.gear.food]
    : GEAR_CATALOG.food.map((f) => f.id);
  const pillOpts = isGearLocked(state, 'pill')
    ? [state.gear.pill]
    : ['off', 'on'];
  const unlockedArmorSlots = ARMOR_SLOTS.filter((slot) => !isGearLocked(state, slot));
  const scoreFn = makeGearScorer(state, goal, lambda);

  const seedArmor = {};
  for (const slot of unlockedArmorSlots) {
    seedArmor[slot] = getArmorStartTier(slot, state, goal, lambda);
  }
  const passes = fast ? 1 : 2;

  let bestFeasible = null;
  let bestFallback = null;
  let bestLagrange = null;

  for (let i = 0; i < weaponAmmoPairs.length; i++) {
    const [wId, aId] = weaponAmmoPairs[i];
    for (let j = 0; j < foodOpts.length; j++) {
      const fId = foodOpts[j];
      for (let k = 0; k < pillOpts.length; k++) {
        const pId = pillOpts[k];
        workState.gear.weapon = wId;
        workState.gear.ammo = aId;
        workState.gear.food = fId;
        workState.gear.pill = pId;

        for (let sIdx = 0; sIdx < unlockedArmorSlots.length; sIdx++) {
          const slot = unlockedArmorSlots[sIdx];
          workState.gear[slot] = seedArmor[slot];
        }

        const ev = unlockedArmorSlots.length > 0
          ? optimizeArmorPerSlot(workState, snapshot, scoreFn, unlockedArmorSlots, passes)
          : evaluateBuild(workState, snapshot);

        if (lambda !== null && Number.isFinite(lambda)) {
          const sc = scoreFn(ev);
          if (!bestLagrange || sc > bestLagrange.score + 1e-6) {
            bestLagrange = { gear: normalizeGearAmmo({ ...workState.gear }), ev, score: sc };
          }
        }

        if (meetsConstraints(ev, state.settings)) {
          const better =
            !bestFeasible ||
            (goal === 'profit'
              ? ev.kpis.netPerDay > bestFeasible.ev.kpis.netPerDay + 1e-6
              : Math.abs(ev.kpis.damagePerDay - bestFeasible.ev.kpis.damagePerDay) > 1
                ? ev.kpis.damagePerDay > bestFeasible.ev.kpis.damagePerDay
                : ev.kpis.netPerDay > bestFeasible.ev.kpis.netPerDay);
          if (better) bestFeasible = { gear: normalizeGearAmmo({ ...workState.gear }), ev };
        }
        if (!bestFallback || ev.kpis.netPerDay > bestFallback.ev.kpis.netPerDay + 1e-6) {
          bestFallback = { gear: normalizeGearAmmo({ ...workState.gear }), ev };
        }
      }
    }
  }

  // Pairwise 2-slot armor swap polish (escape feasibility cliffs when lambda === null)
  if (lambda === null && !fast && unlockedArmorSlots.length >= 2 && bestFeasible) {
    workState.gear = { ...bestFeasible.gear };
    let curEv = bestFeasible.ev;
    let curScore = scoreFn(curEv);
    for (let a = 0; a < unlockedArmorSlots.length; a++) {
      for (let b = 0; b < unlockedArmorSlots.length; b++) {
        if (a === b) continue;
        const sa = unlockedArmorSlots[a];
        const sb = unlockedArmorSlots[b];
        const catA = GEAR_CATALOG[sa];
        const catB = GEAR_CATALOG[sb];
        const idxA = catA.findIndex((x) => x.id === workState.gear[sa]);
        const idxB = catB.findIndex((x) => x.id === workState.gear[sb]);
        if (idxA < 0 || idxA >= catA.length - 1 || idxB <= 0) continue;
        const origA = workState.gear[sa];
        const origB = workState.gear[sb];
        workState.gear[sa] = catA[idxA + 1].id;
        workState.gear[sb] = catB[idxB - 1].id;
        const ev = evaluateBuild(workState, snapshot);
        const sc = scoreFn(ev);
        if (meetsConstraints(ev, state.settings) && sc > curScore + 1e-6) {
          curScore = sc;
          curEv = ev;
          bestFeasible = { gear: normalizeGearAmmo({ ...workState.gear }), ev };
        } else {
          workState.gear[sa] = origA;
          workState.gear[sb] = origB;
        }
      }
    }
  }

  const chosen = (lambda !== null && Number.isFinite(lambda) && bestLagrange)
    ? bestLagrange
    : (bestFeasible || bestFallback);
  const feasible = meetsConstraints(chosen.ev, state.settings);
  const proposedState = cloneState(state);
  proposedState.gearUseMarketAvg = true;
  proposedState.gear = normalizeGearAmmo({ ...chosen.gear });
  const proposedEval = chosen.ev;

  const changedSlots = Object.keys(proposedState.gear).filter(
    (slot) => proposedState.gear[slot] !== state.gear[slot]
  );

  const minNet = Number(state.settings?.minNetPerDay) || 0;
  return {
    mode: 'gear_only',
    feasible,
    badge: feasible
      ? `GEAR ONLY · ${changedSlots.length ? `${changedSlots.length} SWAPS` : 'OPTIMAL'}`
      : 'GEAR ONLY · FLOOR UNMET',
    title: feasible
      ? (changedSlots.length
          ? `Swap ${changedSlots.map((s) => s[0].toUpperCase() + s.slice(1)).join(', ')} with 0 SP changed`
          : 'Current gear is already optimal for your targets & locks')
      : `No unlocked gear combo hits Net ≥ ${fmtC(minNet)} — showing highest Net loadout`,
    body: feasible
      ? `Skills & mastery held fixed. Damage ${fmtK(proposedEval.kpis.damagePerDay - baseEval.kpis.damagePerDay)}/d · Net ${fmtC(proposedEval.kpis.netPerDay - baseEval.kpis.netPerDay)}/d · Cost/1M ${Math.round(proposedEval.kpis.costPer1M)}c.`
      : 'Lower Min Net/day, unlock gear slots, or run Max Damage / Max Profit.',
    proposedState,
    baseEval,
    proposedEval,
    chips: [
      { label: 'WEAPON', value: proposedEval.gearResolved.weapon.label, highlight: proposedState.gear.weapon !== state.gear.weapon },
      { label: 'AMMO / PILL', value: `${proposedEval.gearResolved.weapon.usesAmmo ? proposedEval.gearResolved.ammo.label : 'No Ammo'} · ${proposedEval.gearResolved.pill.active ? 'Pill ON' : 'Pill OFF'}`, highlight: proposedState.gear.ammo !== state.gear.ammo || proposedState.gear.pill !== state.gear.pill },
      { label: 'SKILLS', value: '0 SP changed', highlight: false },
    ],
  };
}

function optimizeEnergySplit(state, snapshot, goal, lambda = null) {
  if (!state.settings?.energyAuto) return state.settings?.energyWork ?? 70;
  const probe = cloneState(state);
  const cap = evaluateBuild(probe, snapshot).combatStats.energyWorkCap;
  const scoreFn = makeGearScorer(state, goal, lambda);
  let bestE = Math.min(cap, Math.max(0, probe.settings.energyWork ?? 0));
  let bestVal = -Infinity;
  const steps = 10;
  for (let i = 0; i <= steps; i++) {
    const e = Math.round((cap * i) / steps);
    probe.settings.energyWork = e;
    const ev = evaluateBuild(probe, snapshot);
    const val = scoreFn(ev);
    if (val > bestVal) {
      bestVal = val;
      bestE = e;
    }
  }
  return bestE;
}

function getMaxForSkill(state, snapshot, id) {
  const def = getSkillDef(id, snapshot);
  if (id === 'companies' && state.settings?.companiesPolicy === 'cap') {
    const targetCompSkill = Math.max(0, Math.round(Number(state.settings.companiesCap) || 7) - def.base);
    return Math.min(def.maxLvl, targetCompSkill);
  }
  return def.maxLvl;
}

function applySeedGear(s, seedKind, baseState) {
  const setIfUnlocked = (slot, val) => {
    if (!isGearLocked(baseState, slot)) s.gear[slot] = val;
  };
  if (seedKind === 'damage') {
    setIfUnlocked('weapon', 'sniper');
    setIfUnlocked('ammo', 'lightAmmo');
    setIfUnlocked('food', 'cookedFish');
    setIfUnlocked('pill', 'on');
    for (const slot of ARMOR_SLOTS) {
      setIfUnlocked(slot, GEAR_CATALOG[slot][4].id); // Epic
    }
  } else if (seedKind === 'profit') {
    setIfUnlocked('weapon', 'knife');
    setIfUnlocked('ammo', 'none');
    setIfUnlocked('food', 'cookedFish');
    setIfUnlocked('pill', 'off');
    setIfUnlocked('helmet', 'none');
    for (const slot of ['chest', 'gloves', 'pants', 'boots']) {
      setIfUnlocked(slot, GEAR_CATALOG[slot][3].id); // Rare
    }
  }
  // Respect locked ammo compatibility if weapon is unlocked
  if (isGearLocked(baseState, 'ammo') && !isGearLocked(baseState, 'weapon')) {
    const lockedAmmo = baseState.gear.ammo;
    if (lockedAmmo === 'none') {
      s.gear.weapon = 'knife';
    } else if (LEGAL_FIREARM_AMMO.includes(lockedAmmo) && !GEAR_CATALOG.weapon.find((w) => w.id === s.gear.weapon)?.usesAmmo) {
      s.gear.weapon = seedKind === 'profit' ? 'gun' : 'sniper';
    }
  }
  normalizeGearAmmo(s.gear);
}

function greedyFillSkills(s, snapshot, unlockedDefs, spBudget, scoreFn, baseState) {
  let ev = evaluateBuild(s, snapshot);
  let curScore = scoreFn(ev);
  let guard = 100;
  while (guard-- > 0) {
    const left = spBudget - ev.sp.used;
    if (left <= 0) break;
    let bestId = null;
    let bestRatio = 0;
    let bestEv = null;
    let bestScore = curScore;

    for (let i = 0; i < unlockedDefs.length; i++) {
      const def = unlockedDefs[i];
      const curLvl = s.skills[def.id];
      if (curLvl >= getMaxForSkill(baseState, snapshot, def.id)) continue;
      const cost = skillUpgradeCost(curLvl);
      if (cost > left) continue;

      s.skills[def.id] = curLvl + 1;
      const nextEv = evaluateBuild(s, snapshot);
      const nextScore = scoreFn(nextEv);
      s.skills[def.id] = curLvl;

      const delta = nextScore - curScore;
      const ratio = delta / cost;
      if (delta > 1e-6 && ratio > bestRatio + 1e-9) {
        bestRatio = ratio;
        bestId = def.id;
        bestEv = nextEv;
        bestScore = nextScore;
      }
    }
    if (!bestId) break;
    s.skills[bestId] += 1;
    ev = bestEv;
    curScore = bestScore;
  }
  return ev;
}

/**
 * Polishes skills using:
 * 1) Greedy fill of any unspent SP
 * 2) 1-down → multi-up greedy transfer
 * 3) 2-down → 1-up transfer (breaks local optima like dropping two cheap levels for one expensive one)
 */
function polishSkills(s, snapshot, unlockedDefs, spBudget, scoreFn, baseState, { maxPasses = 6, allowTwoDown = true } = {}) {
  let ev = greedyFillSkills(s, snapshot, unlockedDefs, spBudget, scoreFn, baseState);
  let curScore = scoreFn(ev);
  const maxLvlMap = {};
  for (const d of unlockedDefs) {
    maxLvlMap[d.id] = getMaxForSkill(baseState, snapshot, d.id);
  }

  for (let pass = 0; pass < maxPasses; pass++) {
    let improved = false;

    // 1-down -> multi-up transfer
    for (let i = 0; i < unlockedDefs.length; i++) {
      const downId = unlockedDefs[i].id;
      const origDown = s.skills[downId];
      if (origDown <= 0) continue;

      const savedSkills = { ...s.skills };
      s.skills[downId] = origDown - 1;
      let remSp = spBudget - (ev.sp.used - origDown);
      let trialEv = evaluateBuild(s, snapshot);

      // Fill freed SP greedily into any OTHER skill (or combo of skills)
      let fillGuard = 12;
      let pickedAny = false;
      while (fillGuard-- > 0 && remSp > 0) {
        let bestUpId = null;
        let bestRatio = 0;
        let bestTrialEv = null;
        const baseTrialScore = scoreFn(trialEv);

        for (let j = 0; j < unlockedDefs.length; j++) {
          const upId = unlockedDefs[j].id;
          if (upId === downId) continue;
          const upLvl = s.skills[upId];
          if (upLvl >= maxLvlMap[upId]) continue;
          const upCost = skillUpgradeCost(upLvl);
          if (upCost > remSp) continue;

          s.skills[upId] = upLvl + 1;
          const candEv = evaluateBuild(s, snapshot);
          const candScore = scoreFn(candEv);
          s.skills[upId] = upLvl;

          const delta = candScore - baseTrialScore;
          const ratio = delta / upCost;
          if (delta > 1e-6 && ratio > bestRatio + 1e-9) {
            bestRatio = ratio;
            bestUpId = upId;
            bestTrialEv = candEv;
          }
        }
        if (!bestUpId) break;
        const usedCost = skillUpgradeCost(s.skills[bestUpId]);
        s.skills[bestUpId] += 1;
        remSp -= usedCost;
        trialEv = bestTrialEv;
        pickedAny = true;
      }

      const trialScore = scoreFn(trialEv);
      if (trialScore > curScore + 1e-4) {
        ev = trialEv;
        curScore = trialScore;
        improved = true;
        break;
      }
      s.skills = savedSkills;
    }

    if (improved) continue;

    // 2-down -> 1-up transfer (+ greedy refill of leftover SP)
    if (allowTwoDown && unlockedDefs.length >= 2) {
      outer: for (let i = 0; i < unlockedDefs.length; i++) {
        const d1 = unlockedDefs[i].id;
        const l1 = s.skills[d1];
        if (l1 <= 0) continue;

        for (let j = i; j < unlockedDefs.length; j++) {
          const d2 = unlockedDefs[j].id;
          const l2 = s.skills[d2];
          if (i === j && l1 < 2) continue;
          if (l2 <= 0) continue;

          const savedSkills = { ...s.skills };
          const freed = i === j ? l1 + (l1 - 1) : l1 + l2;
          const remSp = spBudget - (ev.sp.used - freed);

          s.skills[d1] = l1 - 1;
          s.skills[d2] = i === j ? l1 - 2 : l2 - 1;

          let bestUpId = null;
          let bestUpEv = null;
          let bestUpScore = curScore;
          let bestTrialSkills = null;

          for (let k = 0; k < unlockedDefs.length; k++) {
            const upId = unlockedDefs[k].id;
            if (upId === d1 || upId === d2) continue;
            const upLvl = s.skills[upId];
            if (upLvl >= maxLvlMap[upId]) continue;
            const upCost = skillUpgradeCost(upLvl);
            if (upCost > remSp) continue;

            s.skills[upId] = upLvl + 1;
            const leftAfter = remSp - upCost;
            let trialEv;
            if (leftAfter > 0) {
              trialEv = greedyFillSkills(s, snapshot, unlockedDefs, spBudget, scoreFn, baseState);
            } else {
              trialEv = evaluateBuild(s, snapshot);
            }
            const candScore = scoreFn(trialEv);
            const trialSkills = leftAfter > 0 ? { ...s.skills } : null;

            // Restore to post-2-down state before next k
            s.skills = { ...savedSkills };
            s.skills[d1] = l1 - 1;
            s.skills[d2] = i === j ? l1 - 2 : l2 - 1;

            if (candScore > bestUpScore + 1e-4) {
              bestUpScore = candScore;
              bestUpId = upId;
              bestUpEv = trialEv;
              bestTrialSkills = trialSkills;
            }
          }

          if (bestUpId) {
            if (bestTrialSkills) {
              s.skills = bestTrialSkills;
            } else {
              s.skills[bestUpId] += 1;
            }
            ev = bestUpEv;
            curScore = bestUpScore;
            improved = true;
            break outer;
          }

          s.skills = savedSkills;
        }
      }
    }

    if (improved) continue;

    // General k-down -> 1-up "force-up" move: handles 3-down/4-down swaps (e.g. dropping 4 cheap 1-2 SP skills for HP 5->6)
    if (allowTwoDown && unlockedDefs.length >= 2) {
      for (let k = 0; k < unlockedDefs.length; k++) {
        const upId = unlockedDefs[k].id;
        const origUp = s.skills[upId];
        if (origUp >= maxLvlMap[upId]) continue;
        const needCost = skillUpgradeCost(origUp);
        const savedSkills = { ...s.skills };
        s.skills[upId] = origUp + 1;
        let used = ev.sp.used + needCost;
        let trialEv = evaluateBuild(s, snapshot);
        let dropGuard = 10;
        while (used > spBudget && dropGuard-- > 0) {
          let worstId = null;
          let worstLossPerSp = Infinity;
          let worstEv = null;
          const baseSc = scoreFn(trialEv);
          for (let m = 0; m < unlockedDefs.length; m++) {
            const dnId = unlockedDefs[m].id;
            if (dnId === upId) continue;
            const dnLvl = s.skills[dnId];
            if (dnLvl <= 0) continue;
            s.skills[dnId] = dnLvl - 1;
            const cEv = evaluateBuild(s, snapshot);
            const cSc = scoreFn(cEv);
            s.skills[dnId] = dnLvl;
            const lossPerSp = (baseSc - cSc) / dnLvl;
            if (lossPerSp < worstLossPerSp) {
              worstLossPerSp = lossPerSp;
              worstId = dnId;
              worstEv = cEv;
            }
          }
          if (!worstId) break;
          used -= s.skills[worstId];
          s.skills[worstId] -= 1;
          trialEv = worstEv;
        }
        if (used <= spBudget) {
          trialEv = greedyFillSkills(s, snapshot, unlockedDefs, spBudget, scoreFn, baseState);
          const trialScore = scoreFn(trialEv);
          if (trialScore > curScore + 1e-4) {
            ev = trialEv;
            curScore = trialScore;
            improved = true;
            break;
          }
        }
        s.skills = savedSkills;
      }
    }

    if (!improved) break;
  }

  return ev;
}

function runAlternatingSeed(baseState, snapshot, unlockedDefs, spBudget, seedKind, { goal, lambda, rounds, fast }) {
  const s = cloneState(baseState);
  const scoreFn = makeGearScorer(baseState, goal, lambda);

  if (seedKind === 'empty') {
    for (const def of unlockedDefs) s.skills[def.id] = 0;
  } else if (seedKind === 'damage') {
    for (const def of unlockedDefs) s.skills[def.id] = 0;
    applySeedGear(s, 'damage', baseState);
  } else if (seedKind === 'profit') {
    for (const def of unlockedDefs) s.skills[def.id] = 0;
    applySeedGear(s, 'profit', baseState);
  } else {
    normalizeGearAmmo(s.gear);
  }

  // Clamp skills to policy caps (e.g., companiesCap)
  for (const def of unlockedDefs) {
    const cap = getMaxForSkill(baseState, snapshot, def.id);
    if (s.skills[def.id] > cap) s.skills[def.id] = cap;
  }

  let ev = evaluateBuild(s, snapshot);
  for (let r = 0; r < rounds; r++) {
    ev = polishSkills(s, snapshot, unlockedDefs, spBudget, scoreFn, baseState, {
      maxPasses: fast ? 2 : 5,
      allowTwoDown: !fast && r === rounds - 1,
    });
    const gearOpt = solveGearOnly(s, snapshot, { goal, lambda, fast: true });
    s.gear = normalizeGearAmmo({ ...gearOpt.proposedState.gear });
    ev = evaluateBuild(s, snapshot);
  }
  // Closing skill polish so skills match the final round's gear (especially for Max Profit)
  if (!fast) {
    ev = polishSkills(s, snapshot, unlockedDefs, spBudget, scoreFn, baseState, {
      maxPasses: 3,
      allowTwoDown: false,
    });
  }

  // Make sure energyWork never exceeds cap
  if (s.settings.energyWork > ev.combatStats.energyWorkCap) {
    s.settings.energyWork = Math.round(ev.combatStats.energyWorkCap);
    ev = evaluateBuild(s, snapshot);
  }

  return { state: s, ev };
}

function runSkillAndGearSearch(state, snapshot, { goal = 'damage', includeFrontier = true, fast = false } = {}) {
  const baseEval = evaluateBuild(state, snapshot);
  if (state.locks?.allSkills) {
    return solveGearOnly(state, snapshot, { goal });
  }

  // Evaluate unlocked replacement slots using fair market-average rolls (locked slots preserve rolled stats)
  const searchState = cloneState(state);
  searchState.gearUseMarketAvg = true;
  const origState = state;
  state = searchState;

  const spBudget = baseEval.sp.budget;
  const unlockedDefs = SKILL_DEFS.filter((d) => !isSkillLocked(state, d.id));
  const unlockedArmorSlots = ARMOR_SLOTS.filter((slot) => !isGearLocked(state, slot));

  let bestFeasible = null;
  let bestFallback = null;
  const candidates = [];

  const consider = (cand, lambda = null) => {
    const ev = cand.ev;
    candidates.push({ ev, lambda });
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
    if (!bestFallback || ev.kpis.netPerDay > bestFallback.ev.kpis.netPerDay + 0.01) {
      bestFallback = cand;
    }
  };

  if (goal === 'profit') {
    const foodOpts = isGearLocked(state, 'food')
      ? [state.gear.food]
      : GEAR_CATALOG.food.map((f) => f.id);
    const seeds = fast ? ['profit'] : ['profit', 'current'];
    const rounds = fast ? 1 : 2;
    const origFoodLock = Boolean(state.locks?.gear?.food);
    for (const fId of foodOpts) {
      const fState = cloneState(state);
      fState.gear.food = fId;
      fState.locks.gear.food = true;
      for (const seedKind of seeds) {
        const cand = runAlternatingSeed(fState, snapshot, unlockedDefs, spBudget, seedKind, {
          goal: 'profit',
          lambda: null,
          rounds,
          fast,
        });
        if (!fast) {
          const ps = cloneState(cand.state);
          const profScore = makeGearScorer(fState, 'profit', null);
          polishSkills(ps, snapshot, unlockedDefs, spBudget, profScore, fState, {
            maxPasses: 6,
            allowTwoDown: true,
          });
          if (unlockedArmorSlots.length > 0) {
            optimizeArmorPerSlot(ps, snapshot, profScore, unlockedArmorSlots, 2);
          }
          polishSkills(ps, snapshot, unlockedDefs, spBudget, profScore, fState, {
            maxPasses: 4,
            allowTwoDown: true,
          });
          ps.locks.gear.food = origFoodLock;
          normalizeGearAmmo(ps.gear);
          consider({ state: ps, ev: evaluateBuild(ps, snapshot) });
        } else {
          cand.state.locks.gear.food = origFoodLock;
          consider(cand);
        }
      }
    }
  } else {
    // Fast geometric λ grid covering dmg/coin trade-off from all-out to conservative profit
    const lambdaGrid = fast
      ? [0, 300, 1200, 3000, 8000, 25000]
      : [0, 50, 250, 800, 2200, 6000, 18000, 60000];
    const seeds = fast ? ['damage'] : ['current', 'damage', 'profit'];
    const rounds = fast ? 1 : 2;

    let lamLow = null; // infeasible (highest λ that failed net floor)
    let lamHigh = null; // feasible (lowest λ that met net floor)

    for (let li = 0; li < lambdaGrid.length; li++) {
      const lambda = lambdaGrid[li];
      const gridSeeds = (!fast && li % 2 === 1) ? [lambda >= 6000 ? 'profit' : 'damage'] : seeds;
      let gridBest = null;
      for (const seedKind of gridSeeds) {
        const cand = runAlternatingSeed(state, snapshot, unlockedDefs, spBudget, seedKind, {
          goal: 'damage',
          lambda,
          rounds,
          fast: fast || li % 2 === 1,
        });
        consider(cand, lambda);
        if (!gridBest || cand.ev.kpis.damagePerDay + lambda * cand.ev.kpis.netPerDay > gridBest.score) {
          gridBest = { cand, score: cand.ev.kpis.damagePerDay + lambda * cand.ev.kpis.netPerDay };
        }
      }
      if (gridBest) {
        if (meetsConstraints(gridBest.cand.ev, state.settings)) {
          if (lamHigh === null || lambda < lamHigh) lamHigh = lambda;
        } else {
          if (lamLow === null || lambda > lamLow) lamLow = lambda;
        }
      }
    }

    // Binary-search refinement on λ when floor is bracketed (fast: 3 steps, full: 4 steps)
    if (lamLow !== null && lamHigh !== null && lamHigh > lamLow) {
      let lo = Math.max(1, lamLow);
      let hi = lamHigh;
      const bsSteps = fast ? 3 : 4;
      for (let step = 0; step < bsSteps; step++) {
        const mid = Math.sqrt(lo * hi); // geometric midpoint
        const cand = runAlternatingSeed(state, snapshot, unlockedDefs, spBudget, 'damage', {
          goal: 'damage',
          lambda: mid,
          rounds: fast ? 1 : 2,
          fast,
        });
        consider(cand, mid);
        if (meetsConstraints(cand.ev, state.settings)) {
          hi = mid;
        } else {
          lo = mid;
        }
      }
    }

    // Always include a pure-profit seed so high minNetPerDay floors never falsely report FLOOR UNMET
    if (!fast) {
      const profCand = runAlternatingSeed(state, snapshot, unlockedDefs, spBudget, 'profit', {
        goal: 'profit',
        lambda: null,
        rounds: 2,
        fast: true,
      });
      consider(profCand, null);
    }

    // Feasibility-constrained weapon-by-weapon polish to eliminate Lagrangian duality gap
    const ammoLockedNone = isGearLocked(state, 'ammo') && state.gear?.ammo === 'none';
    if (!fast && !isGearLocked(state, 'weapon') && !ammoLockedNone) {
      const strictScore = makeGearScorer(state, 'damage', null);
      const baseSeed = bestFeasible ? bestFeasible.state : bestFallback?.state;
      const freshLambda = lamHigh || 1800;
      const freshScore = makeGearScorer(state, 'damage', freshLambda);
      for (const wId of ['rifle', 'sniper', 'tank', 'jet']) {
        // 1) Polish from best current seed with this weapon locked
        if (baseSeed) {
          const s = cloneState(baseSeed);
          s.gear.weapon = wId;
          normalizeGearAmmo(s.gear);
          s.locks.gear.weapon = true;
          const gOpt = solveGearOnly(s, snapshot, { goal: 'damage', lambda: null, fast: true });
          s.gear = normalizeGearAmmo({ ...gOpt.proposedState.gear });
          polishSkills(s, snapshot, unlockedDefs, spBudget, strictScore, state, {
            maxPasses: 3,
            allowTwoDown: false,
          });
          if (unlockedArmorSlots.length > 0) {
            optimizeArmorPerSlot(s, snapshot, strictScore, unlockedArmorSlots, 2);
          }
          s.locks.gear.weapon = Boolean(state.locks?.gear?.weapon);
          normalizeGearAmmo(s.gear);
          consider({ state: s, ev: evaluateBuild(s, snapshot) }, null);
        }
        // 2) Fresh-skill basin escape (lets Tank/Sniper drop eco skills like COMP/ENG/PROD)
        const sf = cloneState(state);
        for (const def of unlockedDefs) sf.skills[def.id] = 0;
        if (!isGearLocked(state, 'pill')) sf.gear.pill = 'on';
        if (!isGearLocked(state, 'ammo')) sf.gear.ammo = 'lightAmmo';
        for (const slot of ARMOR_SLOTS) {
          if (!isGearLocked(state, slot)) sf.gear[slot] = GEAR_CATALOG[slot][4].id; // Epic
        }
        sf.gear.weapon = wId;
        normalizeGearAmmo(sf.gear);
        sf.locks.gear.weapon = true;
        polishSkills(sf, snapshot, unlockedDefs, spBudget, freshScore, state, {
          maxPasses: 3,
          allowTwoDown: false,
        });
        const fgOpt = solveGearOnly(sf, snapshot, { goal: 'damage', lambda: null, fast: true });
        sf.gear = normalizeGearAmmo({ ...fgOpt.proposedState.gear });
        polishSkills(sf, snapshot, unlockedDefs, spBudget, strictScore, state, {
          maxPasses: 3,
          allowTwoDown: false,
        });
        if (unlockedArmorSlots.length > 0) {
          optimizeArmorPerSlot(sf, snapshot, strictScore, unlockedArmorSlots, 2);
        }
        sf.locks.gear.weapon = Boolean(state.locks?.gear?.weapon);
        normalizeGearAmmo(sf.gear);
        consider({ state: sf, ev: evaluateBuild(sf, snapshot) }, null);
      }
    }

    // Final feasibility-constrained polish (1-down→multi-up + 2-down→multi-up + per-slot armor)
    if (bestFeasible && !fast) {
      const s = cloneState(bestFeasible.state);
      const strictScore = makeGearScorer(state, 'damage', null);
      polishSkills(s, snapshot, unlockedDefs, spBudget, strictScore, state, {
        maxPasses: 6,
        allowTwoDown: true,
      });
      if (unlockedArmorSlots.length > 0) {
        optimizeArmorPerSlot(s, snapshot, strictScore, unlockedArmorSlots, 2);
      }
      normalizeGearAmmo(s.gear);
      const ev = evaluateBuild(s, snapshot);
      consider({ state: s, ev });
    }
  }

  const chosen = bestFeasible || bestFallback;
  chosen.state.gearUseMarketAvg = true;
  normalizeGearAmmo(chosen.state.gear);
  chosen.state.settings.energyWork = Math.round(chosen.ev.combatStats.energyWork);
  const feasible = Boolean(bestFeasible);
  const changedSkills = SKILL_DEFS.filter(
    (d) => chosen.state.skills[d.id] !== origState.skills[d.id]
  ).map((d) => `${d.short} ${origState.skills[d.id]}→${chosen.state.skills[d.id]}`);
  const changedGear = Object.keys(chosen.state.gear).filter(
    (slot) => chosen.state.gear[slot] !== origState.gear[slot]
  ).length;

  const mainFrontierEntry = includeFrontier
    ? {
        goal,
        floor: Number(state.settings?.minNetPerDay) || 0,
        ev: chosen.ev,
        feasible,
      }
    : null;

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
        ? `Damage ${chosen.ev.kpis.damageK.toFixed(1)}K/day (${fmtK(chosen.ev.kpis.damagePerDay - baseEval.kpis.damagePerDay)} vs. current)`
        : `Floor Net ≥ ${fmtC(minNet)} unreachable with current locks — showing max Net build`,
    body: changedSkills.length || changedGear
      ? `Adjusts ${changedSkills.length} skill(s) and ${changedGear} gear slot(s) while preserving all locks. Cost / 1M: ${Math.round(chosen.ev.kpis.costPer1M)}c.`
      : 'Your current allocation is already at the solver optimum for the active targets & locks.',
    proposedState: chosen.state,
    baseEval,
    proposedEval: chosen.ev,
    frontier: includeFrontier ? computeParetoStrip(state, snapshot, { mainEntry: mainFrontierEntry, candidates }) : [],
    chips: [
      { label: 'KEY SKILLS', value: changedSkills.slice(0, 4).join(' · ') || 'No skill changes', highlight: changedSkills.length > 0 },
      { label: 'WEAPON / AMMO', value: `${chosen.ev.gearResolved.weapon.label} · ${chosen.ev.gearResolved.weapon.usesAmmo ? chosen.ev.gearResolved.ammo.label : 'No Ammo'}`, highlight: chosen.state.gear.weapon !== state.gear.weapon || chosen.state.gear.ammo !== state.gear.ammo },
      { label: 'WORK SPLIT', value: `${Math.round(chosen.ev.combatStats.energyWork)} / ${Math.round(chosen.ev.combatStats.energyWorkCap)} energy`, highlight: Math.round(chosen.ev.combatStats.energyWork) !== Math.round(state.settings.energyWork) },
    ],
  };
}

export function solveMaxDamage(state, snapshot = null) {
  return runSkillAndGearSearch(state, snapshot, { goal: 'damage', includeFrontier: true });
}

export function solveMaxProfit(state, snapshot = null) {
  return runSkillAndGearSearch(state, snapshot, { goal: 'profit', includeFrontier: true });
}

/**
 * Compact 4-point trade-off strip across profit floors for 1-click frontier browsing.
 * Reuses the solver's evaluated candidate pool so All-Out >= Break-Even >= Safe +100c >= Max Profit
 * is mathematically guaranteed in damage with minimal extra compute.
 */
export function computeParetoStrip(state, snapshot = null, opts = {}) {
  const { mainEntry = null, candidates = [] } = opts && typeof opts === 'object' ? opts : {};
  const pool = candidates.map((c) => ({ ev: c.ev, lambda: Number.isFinite(c.lambda) ? c.lambda : null }));
  if (mainEntry?.ev) {
    pool.push({ ev: mainEntry.ev, lambda: null });
  }

  const spBudget = evaluateBuild(state, snapshot).sp.budget;
  const unlockedDefs = SKILL_DEFS.filter((d) => !isSkillLocked(state, d.id));

  // Ensure we have Max Profit first so every damage floor can include it if feasible
  let maxProfitEntry;
  if (mainEntry?.goal === 'profit') {
    maxProfitEntry = {
      ev: mainEntry.ev,
      feasible: mainEntry.feasible,
    };
  } else {
    const probe = cloneState(state);
    probe.settings.minNetPerDay = -1000;
    const pRes = runSkillAndGearSearch(probe, snapshot, { goal: 'profit', includeFrontier: false, fast: true });
    pool.push({ ev: pRes.proposedEval, lambda: null });
    let bestProfEv = pRes.proposedEval;
    for (let i = 0; i < pool.length; i++) {
      if (pool[i].ev.kpis.netPerDay > bestProfEv.kpis.netPerDay + 0.01) {
        bestProfEv = pool[i].ev;
      }
    }
    maxProfitEntry = { ev: bestProfEv, feasible: true };
  }

  // If called from Max Profit (or standalone) without a damage λ sweep, run ONE fast sweep
  const hasLambdaPool = pool.some((c) => c.lambda !== null);
  if (!hasLambdaPool && !state.locks?.allSkills) {
    const fastGrid = [0, 300, 1200, 3000, 8000, 25000];
    for (let i = 0; i < fastGrid.length; i++) {
      const lam = fastGrid[i];
      const cand = runAlternatingSeed(state, snapshot, unlockedDefs, spBudget, 'damage', {
        goal: 'damage',
        lambda: lam,
        rounds: 1,
        fast: true,
      });
      pool.push({ ev: cand.ev, lambda: lam });
    }
  }

  const pickBestForFloor = (floor) => {
    let bestFeas = null;
    let bestFall = null;
    for (let i = 0; i < pool.length; i++) {
      const ev = pool[i].ev;
      if (ev.kpis.netPerDay + 1e-6 >= floor) {
        if (
          !bestFeas ||
          (ev.kpis.damagePerDay > bestFeas.kpis.damagePerDay + 1) ||
          (Math.abs(ev.kpis.damagePerDay - bestFeas.kpis.damagePerDay) <= 1 && ev.kpis.netPerDay > bestFeas.kpis.netPerDay)
        ) {
          bestFeas = ev;
        }
      }
      if (!bestFall || ev.kpis.netPerDay > bestFall.kpis.netPerDay + 0.01) {
        bestFall = ev;
      }
    }
    return { ev: bestFeas || bestFall, feasible: Boolean(bestFeas) };
  };

  const tightenFloor = (floor) => {
    if (state.locks?.allSkills) return;
    let lamLo = null;
    let lamHi = null;
    for (let i = 0; i < pool.length; i++) {
      const c = pool[i];
      if (c.lambda === null) continue;
      if (c.ev.kpis.netPerDay + 1e-6 >= floor) {
        if (lamHi === null || c.lambda < lamHi) lamHi = c.lambda;
      } else {
        if (lamLo === null || c.lambda > lamLo) lamLo = c.lambda;
      }
    }
    if (lamLo !== null && lamHi !== null && lamHi > lamLo) {
      let lo = Math.max(1, lamLo);
      let hi = lamHi;
      for (let step = 0; step < 3; step++) {
        const mid = Math.sqrt(lo * hi);
        const cand = runAlternatingSeed(state, snapshot, unlockedDefs, spBudget, 'damage', {
          goal: 'damage',
          lambda: mid,
          rounds: 1,
          fast: true,
        });
        pool.push({ ev: cand.ev, lambda: mid });
        if (cand.ev.kpis.netPerDay + 1e-6 >= floor) hi = mid;
        else lo = mid;
      }
    }
  };

  const damageFloors = [
    { label: 'All-Out', floor: -100, goal: 'damage' },
    { label: 'Break-Even', floor: 0, goal: 'damage' },
    { label: 'Safe +100c', floor: 100, goal: 'damage' },
  ];

  // Tighten any non-main floor that has a gap > 35c above its target floor (prevents All-Out stalling at Break-Even)
  for (let i = 0; i < damageFloors.length; i++) {
    const f = damageFloors[i];
    const isMain = mainEntry?.goal === 'damage' && Math.abs(mainEntry.floor - f.floor) < 1e-6;
    if (isMain) continue;
    const cur = pickBestForFloor(f.floor);
    if (!cur.feasible || cur.ev.kpis.netPerDay - f.floor > 35) {
      tightenFloor(f.floor);
    }
  }

  // If All-Out (-100c) is still tied with Break-Even (0c), run a quick weapon probe with strict -100c floor
  const allOutNow = pickBestForFloor(-100);
  const breakEvenNow = pickBestForFloor(0);
  if (!state.locks?.allSkills && !isGearLocked(state, 'weapon') && !(isGearLocked(state, 'ammo') && state.gear?.ammo === 'none') && allOutNow.ev.kpis.damagePerDay <= breakEvenNow.ev.kpis.damagePerDay + 1000) {
    const probeSt = cloneState(state);
    probeSt.gearUseMarketAvg = true;
    probeSt.settings.minNetPerDay = -100;
    const strictAO = makeGearScorer(probeSt, 'damage', null);
    for (const wId of ['sniper', 'tank']) {
      const s = cloneState(probeSt);
      s.gear.weapon = wId;
      normalizeGearAmmo(s.gear);
      s.locks.gear.weapon = true;
      for (const def of unlockedDefs) s.skills[def.id] = 0;
      if (!isGearLocked(state, 'pill')) s.gear.pill = 'on';
      if (!isGearLocked(state, 'ammo')) s.gear.ammo = 'lightAmmo';
      for (const slot of ARMOR_SLOTS) {
        if (!isGearLocked(state, slot)) s.gear[slot] = GEAR_CATALOG[slot][4].id;
      }
      polishSkills(s, snapshot, unlockedDefs, spBudget, makeGearScorer(probeSt, 'damage', 900), probeSt, { maxPasses: 2, allowTwoDown: false });
      const gOpt = solveGearOnly(s, snapshot, { goal: 'damage', lambda: null, fast: true });
      s.gear = normalizeGearAmmo({ ...gOpt.proposedState.gear });
      polishSkills(s, snapshot, unlockedDefs, spBudget, strictAO, probeSt, { maxPasses: 3, allowTwoDown: false });
      s.locks.gear.weapon = Boolean(state.locks?.gear?.weapon);
      pool.push({ ev: evaluateBuild(s, snapshot), lambda: null });
    }
  }

  // Final monotonic pick pass (higher floor subsets lower floors, guaranteeing All-Out >= Break-Even >= Safe +100c >= Max Profit)
  const out = damageFloors.map((f) => {
    const best = pickBestForFloor(f.floor);
    const isMain = mainEntry?.goal === 'damage' && Math.abs(mainEntry.floor - f.floor) < 1e-6;
    const useMain = isMain && mainEntry.ev.kpis.damagePerDay >= best.ev.kpis.damagePerDay - 1;
    const chosenEv = useMain ? mainEntry.ev : best.ev;
    const feasible = useMain ? mainEntry.feasible : best.feasible;
    return {
      label: f.label,
      floor: f.floor,
      goal: f.goal,
      damageK: chosenEv.kpis.damageK,
      netPerDay: chosenEv.kpis.netPerDay,
      costPer1M: chosenEv.kpis.costPer1M,
      feasible,
    };
  });

  out.push({
    label: 'Max Profit',
    floor: -1000,
    goal: 'profit',
    damageK: maxProfitEntry.ev.kpis.damageK,
    netPerDay: maxProfitEntry.ev.kpis.netPerDay,
    costPer1M: maxProfitEntry.ev.kpis.costPer1M,
    feasible: maxProfitEntry.feasible,
  });

  return out;
}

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
      if (lvl >= getMaxForSkill(state, snapshot, def.id)) continue;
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
  const maxFutureSpGain = Math.max(0, Math.min(50, state.level + horizonLevels) - state.level) * 4;
  const minNet = Number(state.settings?.minNetPerDay) || 0;

  const rawDeltas = [];
  for (const def of SKILL_DEFS) {
    const lvl = state.skills[def.id] || 0;
    const maxLvl = getMaxForSkill(state, snapshot, def.id);
    if (lvl >= maxLvl || isSkillLocked(state, def.id)) {
      rawDeltas.push({ id: def.id, cost: 0, gain: 0, eff: 0, dDmg: 0, dNet: 0, nextNet: baseEval.kpis.netPerDay, locked: isSkillLocked(state, def.id) });
      continue;
    }
    const cost = skillUpgradeCost(lvl);
    const probe = cloneState(state);
    probe.skills[def.id] = lvl + 1;
    const nextEv = evaluateBuild(probe, snapshot);
    const dDmg = nextEv.kpis.damagePerDay - baseEval.kpis.damagePerDay;
    const dNet = nextEv.kpis.netPerDay - baseEval.kpis.netPerDay;
    const gain = objective === 'profit' ? dNet : dDmg;
    rawDeltas.push({ id: def.id, name: def.name, from: lvl, to: lvl + 1, cost, dDmg, dNet, gain, eff: gain / cost, nextNet: nextEv.kpis.netPerDay, locked: false });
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
  const milestones = [];
  for (let w = 0; w <= horizonLevels; w++) {
    const levelAtW = state.level + w;
    const spGainAtW = Math.max(0, Math.min(50, levelAtW) - state.level) * 4;
    const budget = spNow + spGainAtW;
    const plan = w === 0 ? immediatePlan : findBestUpgradeForBudget(state, snapshot, budget, objective);
    milestones.push({ waitLevels: w, level: levelAtW, budget, plan });
  }

  // Filter to skills actually reachable within the SP cap & horizon BEFORE sorting
  const bestSingleFuture = rawDeltas
    .filter((x) => !x.locked && x.cost > spNow && x.cost <= spNow + maxFutureSpGain && x.gain > 0)
    .sort((a, b) => b.eff - a.eff)[0] || null;

  const bestNow = rawDeltas
    .filter((x) => !x.locked && x.cost <= spNow && x.gain > 0)
    .sort((a, b) => b.eff - a.eff)[0] || null;

  const waitLevelsNeeded = bestSingleFuture && spPerLevel > 0
    ? Math.ceil((bestSingleFuture.cost - spNow) / spPerLevel)
    : 0;

  // Suppress dominated SAVE_SP: if spending immediatePlan today does NOT delay bestSingleFuture by even 1 level, spend now!
  const delaysFuture = Boolean(
    !bestNow || (spNow - immediatePlan.spent + waitLevelsNeeded * spPerLevel < bestSingleFuture?.cost)
  );

  const shouldSave = Boolean(
    bestSingleFuture &&
    waitLevelsNeeded > 0 &&
    waitLevelsNeeded <= horizonLevels &&
    delaysFuture &&
    (!bestNow || bestSingleFuture.eff > bestNow.eff * 1.12)
  );

  const fmtGain = (item) => (objective === 'profit' ? fmtC(item.dNet) : fmtK(item.dDmg));
  const fmtEff = (eff) => (objective === 'profit' ? `${fmtC(eff)}/SP` : `${(eff / 1000).toFixed(2)}K/SP`);
  const summarizePicks = (picks) => {
    if (!picks || picks.length === 0) return 'Save SP';
    const byId = new Map();
    for (const pk of picks) {
      const def = getSkillDef(pk.id, snapshot);
      const short = def?.short || pk.name;
      if (!byId.has(pk.id)) byId.set(pk.id, { short, from: pk.from, to: pk.to });
      else byId.get(pk.id).to = pk.to;
    }
    return Array.from(byId.values()).map((x) => `${x.short} ${x.from}→${x.to}`).join(' · ');
  };

  if (shouldSave) {
    const prop = cloneState(state);
    const netWarn = objective === 'damage' && bestSingleFuture.nextNet < minNet
      ? ` Note: projected Net ${fmtC(bestSingleFuture.nextNet)}/d falls below your ${fmtC(minNet)}/d floor.`
      : '';
    return {
      mode: 'next',
      objective,
      feasible: bestSingleFuture.nextNet + 1e-6 >= minNet || objective === 'profit',
      verdict: 'SAVE_SP',
      waitLevels: waitLevelsNeeded,
      recommendedSkill: bestSingleFuture.id,
      recommendedToLevel: bestSingleFuture.to,
      badge: `HOLD ${spNow} SP · WAIT ${waitLevelsNeeded} LVL`,
      title: `Save ${spNow} SP for Lv.${Math.min(50, state.level + waitLevelsNeeded)} ${bestSingleFuture.name} ${bestSingleFuture.from}→${bestSingleFuture.to}`,
      body: (bestNow
        ? `Spending now on ${bestNow.name} ${bestNow.from}→${bestNow.to} yields ${fmtGain(bestNow)}/d (${fmtEff(bestNow.eff)}). Waiting ${waitLevelsNeeded} level(s) for ${bestSingleFuture.name} yields ${fmtGain(bestSingleFuture)}/d (${fmtEff(bestSingleFuture.eff)} — ${(bestSingleFuture.eff / bestNow.eff).toFixed(2)}× better per SP).`
        : `You currently have ${spNow} unspent SP. Holding until Lv.${Math.min(50, state.level + waitLevelsNeeded)} unlocks ${bestSingleFuture.name} ${bestSingleFuture.from}→${bestSingleFuture.to} (${fmtGain(bestSingleFuture)}/d).`) + netWarn,
      proposedState: prop,
      baseEval,
      proposedEval: baseEval,
      milestones,
      skillHeatmap,
      chips: milestones.slice(0, 3).map((m) => {
        const deltaText = objective === 'profit' ? fmtC(m.plan.totalNetDelta) : fmtK(m.plan.totalDmgDelta);
        return {
          label: m.waitLevels === 0 ? `NOW (Lv.${m.level} · ${m.budget} SP)` : `LV.${m.level} (+${m.waitLevels} · ${m.budget} SP)`,
          value: m.plan.picks.length ? `${summarizePicks(m.plan.picks)} (${deltaText})` : 'Save SP',
          highlight: m.waitLevels === waitLevelsNeeded,
        };
      }),
    };
  }

  if (bestNow) {
    const prop = cloneState(immediatePlan.state);
    const propEval = immediatePlan.ev;
    const summary = summarizePicks(immediatePlan.picks);
    const netWarn = objective === 'damage' && propEval.kpis.netPerDay < minNet
      ? ` Note: projected Net ${fmtC(propEval.kpis.netPerDay)}/d falls below your ${fmtC(minNet)}/d floor.`
      : '';
    return {
      mode: 'next',
      objective,
      feasible: propEval.kpis.netPerDay + 1e-6 >= minNet || objective === 'profit',
      verdict: 'SPEND_NOW',
      waitLevels: 0,
      recommendedSkill: bestNow.id,
      recommendedToLevel: bestNow.to,
      badge: `SPEND NOW · ${immediatePlan.spent} SP`,
      title: `Spend ${immediatePlan.spent} SP now on ${summary}`,
      body: `No upcoming breakpoint in the next ${horizonLevels} levels beats the Δ/SP of upgrading ${bestNow.name} today (${fmtEff(bestNow.eff)}).${netWarn}`,
      proposedState: prop,
      baseEval,
      proposedEval: propEval,
      milestones,
      skillHeatmap,
      chips: milestones.slice(0, 3).map((m) => {
        const deltaText = objective === 'profit' ? fmtC(m.plan.totalNetDelta) : fmtK(m.plan.totalDmgDelta);
        return {
          label: m.waitLevels === 0 ? `NOW (Lv.${m.level} · ${m.budget} SP)` : `LV.${m.level} (+${m.waitLevels} · ${m.budget} SP)`,
          value: m.plan.picks.length ? `${summarizePicks(m.plan.picks)} (${deltaText})` : 'Hold SP',
          highlight: m.waitLevels === 0,
        };
      }),
    };
  }

  if (state.level >= 50) {
    return {
      mode: 'next',
      objective,
      feasible: true,
      verdict: 'SAVE_SP',
      waitLevels: 0,
      recommendedSkill: null,
      recommendedToLevel: 0,
      badge: baseEval.sp.masteryLeft > 0 ? `LV.50+ · ${baseEval.sp.masteryLeft} MASTERY LEFT` : 'LV.50+ SP CAP',
      title: baseEval.sp.masteryLeft > 0
        ? `Lv.${state.level} SP cap reached — allocate ${baseEval.sp.masteryLeft} Mastery point(s)`
        : spNow > 0
          ? `Lv.${state.level} SP cap reached (${spNow} SP left — insufficient for any unlocked upgrade)`
          : `Lv.${state.level} SP cap reached (no unspent SP)`,
      body: 'WarEra caps skill points at Lv.50 (200 SP). Use Max Damage / Max Profit to re-spec existing SP or click ◆ Mastery buttons on skills to invest Mastery points.',
      proposedState: cloneState(state),
      baseEval,
      proposedEval: baseEval,
      milestones,
      skillHeatmap,
      chips: [],
    };
  }

  return {
    mode: 'next',
    objective,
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
