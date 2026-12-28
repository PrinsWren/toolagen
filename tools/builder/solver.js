/**
 * Toolagen — Skill & Build Optimizer Solver Engine (v1.0.87-dev)
 *
 * Pure discrete optimizers with strict WarEra legality:
 * - Weapon + Ammo rule: knife => 'none'; firearms => lightAmmo/ammo/heavyAmmo ONLY.
 * - Strict SP & Mastery budgets (never returns over-budget builds as feasible).
 * - Full dual constraints: minNetPerDay AND minDamagePerDay.
 * - Boots-first independent per-slot armor coordinate ascent + all-pairs 2-slot swaps.
 * - Multi-seed alternating skill + mastery + gear search with 1-down→multi-up,
 *   2-down→multi-up, and general k-down→1-up ("force-up") transfers.
 * - Deterministic Guided Simulated Annealing + strict polish to close duality gaps
 *   and eliminate non-monotonicity across profit/damage floors.
 *
 * Public API:
 * 1. adviseNextLevelUps()  — Spend Now vs. Save SP (+1..+3 levels, Lv.50 cap, partial surplus)
 * 2. solveGearOnly()       — Fixed skills, best legal weapon/ammo/armor/food/pill
 * 3. solveMaxDamage()      — Multi-seed Lagrangian + Guided SA + weapon & armor polish
 * 4. solveMaxProfit()      — Per-food multi-seed + minDamage support + Guided SA
 * 5. computeParetoStrip()  — Adaptive monotonic 4-point Damage-vs-Net frontier strip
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
} from './engine.js?v=1.0.87-dev';

// Boots first: Dodge reduces non-dodged wear across all 5 armor slots.
const ARMOR_OPT_ORDER = ['boots', 'chest', 'pants', 'gloves', 'helmet'];
const ALL_WEAPON_IDS = ['knife', 'gun', 'rifle', 'sniper', 'tank', 'jet'];

const fmtK = (v) => (v >= 0 ? '+' : '') + (v / 1000).toFixed(1) + 'K';
const fmtC = (v) => (v >= 0 ? '+' : '') + v.toFixed(1) + 'c';

function makeRng(seed = 0x51a7f3c9) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function getMinDmgRaw(settings) {
  return Math.max(0, Number(settings?.minDamagePerDay) || 0) * 1000;
}

function meetsConstraints(ev, settings, { checkMinNet = true } = {}) {
  if (ev.sp.left < 0 || ev.sp.masteryLeft < 0) return false;
  const minNet = Number(settings?.minNetPerDay) || 0;
  const minDmgRaw = getMinDmgRaw(settings);
  if (checkMinNet && ev.kpis.netPerDay + 1e-6 < minNet) return false;
  if (ev.kpis.damagePerDay + 1e-6 < minDmgRaw) return false;
  return true;
}

function getMaxForSkill(state, snapshot, id) {
  const def = getSkillDef(id, snapshot);
  if (id === 'companies' && state.settings?.companiesPolicy === 'cap') {
    const rawCap = Number(state.settings.companiesCap);
    const capVal = state.settings.companiesCap !== '' && state.settings.companiesCap != null && Number.isFinite(rawCap)
      ? rawCap
      : 7;
    const targetCompSkill = Math.max(0, Math.round(capVal) - def.base);
    return Math.min(def.maxLvl, targetCompSkill);
  }
  return def.maxLvl;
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
    } else if (ammoLocked) {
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

  if (pairs.length === 0) {
    const fallbackGear = normalizeGearAmmo({ ...state.gear });
    pairs.push([fallbackGear.weapon, fallbackGear.ammo]);
  }
  return pairs;
}

function makeGearScorer(state, goal, lambda) {
  const minNet = Number(state.settings?.minNetPerDay) || 0;
  const minDmgRaw = getMinDmgRaw(state.settings);

  if (goal === 'profit') {
    if (lambda !== null && Number.isFinite(lambda)) {
      return (ev) => {
        const spPen = Math.max(0, -ev.sp.left) * 1e7 + Math.max(0, -ev.sp.masteryLeft) * 1e7;
        return ev.kpis.netPerDay + lambda * ev.kpis.damagePerDay - spPen;
      };
    }
    if (minDmgRaw > 0) {
      return (ev) => {
        const spDef = Math.max(0, -ev.sp.left) + Math.max(0, -ev.sp.masteryLeft);
        if (spDef === 0 && ev.kpis.damagePerDay + 1e-6 >= minDmgRaw) {
          return 1e12 + ev.kpis.netPerDay;
        }
        const dmgDef = Math.max(0, minDmgRaw - ev.kpis.damagePerDay);
        return -1e12 - spDef * 1e7 - dmgDef * 10 + ev.kpis.netPerDay * 1e-2;
      };
    }
    return (ev) => {
      const spDef = Math.max(0, -ev.sp.left) + Math.max(0, -ev.sp.masteryLeft);
      return spDef === 0 ? ev.kpis.netPerDay : -1e12 - spDef * 1e7 + ev.kpis.netPerDay;
    };
  }

  if (lambda !== null && Number.isFinite(lambda)) {
    return (ev) => {
      const spPen = Math.max(0, -ev.sp.left) * 1e9 + Math.max(0, -ev.sp.masteryLeft) * 1e9;
      return ev.kpis.damagePerDay + lambda * ev.kpis.netPerDay - spPen;
    };
  }

  // Strict feasibility scorer with symmetric net & damage deficits
  return (ev) => {
    const spDef = Math.max(0, -ev.sp.left) + Math.max(0, -ev.sp.masteryLeft);
    const netDef = Math.max(0, minNet - ev.kpis.netPerDay);
    const dmgDef = Math.max(0, minDmgRaw - ev.kpis.damagePerDay);
    if (spDef === 0 && netDef <= 1e-6 && dmgDef <= 1e-6) {
      return 1e12 + ev.kpis.damagePerDay + ev.kpis.netPerDay * 1e-3;
    }
    // Scale netDef (~coins) and dmgDef (~damage) symmetrically so Net-feasible + Dmg-infeasible raises damage
    return -1e12 - spDef * 1e9 - netDef * 1e5 - dmgDef * 5 + ev.kpis.damagePerDay * 1e-3 + ev.kpis.netPerDay * 1e-2;
  };
}

function getOrderedUnlockedArmor(state) {
  return ARMOR_OPT_ORDER.filter((slot) => !isGearLocked(state, slot));
}

/**
 * Boots-first independent per-slot coordinate ascent across armor tiers 0..6.
 */
function optimizeArmorPerSlot(workState, snapshot, scoreFn, unlockedArmorSlots, passes = 4) {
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

/**
 * All-pairs 2-slot armor swap polish (upgrades slot a to any higher tier & downgrades slot b to any lower tier).
 */
function polishArmorPairs(workState, snapshot, scoreFn, unlockedArmorSlots, checkConstraints, settings, checkMinNet, maxPasses = 2) {
  let curEv = evaluateBuild(workState, snapshot);
  let curScore = scoreFn(curEv);
  for (let pass = 0; pass < maxPasses; pass++) {
    let improved = false;
    for (let a = 0; a < unlockedArmorSlots.length; a++) {
      for (let b = 0; b < unlockedArmorSlots.length; b++) {
        if (a === b) continue;
        const sa = unlockedArmorSlots[a];
        const sb = unlockedArmorSlots[b];
        const catA = GEAR_CATALOG[sa];
        const catB = GEAR_CATALOG[sb];
        const origA = workState.gear[sa];
        const origB = workState.gear[sb];
        const idxA = catA.findIndex((x) => x.id === origA);
        const idxB = catB.findIndex((x) => x.id === origB);
        if (idxA < 0 || idxA >= catA.length - 1 || idxB <= 0) continue;

        let bestPair = null;
        for (let ta = idxA + 1; ta < catA.length; ta++) {
          workState.gear[sa] = catA[ta].id;
          for (let tb = idxB - 1; tb >= 0; tb--) {
            workState.gear[sb] = catB[tb].id;
            const ev = evaluateBuild(workState, snapshot);
            if (checkConstraints && !meetsConstraints(ev, settings, { checkMinNet })) continue;
            const sc = scoreFn(ev);
            if (sc > curScore + 1e-6) {
              curScore = sc;
              curEv = ev;
              bestPair = [catA[ta].id, catB[tb].id];
            }
          }
        }
        if (bestPair) {
          workState.gear[sa] = bestPair[0];
          workState.gear[sb] = bestPair[1];
          improved = true;
        } else {
          workState.gear[sa] = origA;
          workState.gear[sb] = origB;
        }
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

function formatUnmetFloorText(settings, checkMinNet) {
  const minNet = Number(settings?.minNetPerDay) || 0;
  const minDmgK = Math.max(0, Number(settings?.minDamagePerDay) || 0);
  const parts = [];
  if (checkMinNet) parts.push(`Net ≥ ${fmtC(minNet)}`);
  if (minDmgK > 0) parts.push(`Damage ≥ ${Math.round(minDmgK)}K/d`);
  return parts.join(' & ') || 'Constraints';
}

/**
 * Evaluates all legal (weapon, ammo, food, pill) combos and optimizes each
 * unlocked armor slot independently (boots-first) + all-pairs 2-slot swaps.
 */
export function solveGearOnly(state, snapshot = null, { goal = 'damage', lambda = null, fast = false, checkMinNetOverride = null } = {}) {
  const baseEval = evaluateBuild(state, snapshot);
  const workState = cloneState(state);
  workState.gearUseMarketAvg = true;

  const checkMinNet = checkMinNetOverride !== null ? Boolean(checkMinNetOverride) : (goal !== 'profit');
  const weaponAmmoPairs = getLegalWeaponAmmoPairs(state);
  const foodOpts = isGearLocked(state, 'food')
    ? [state.gear.food]
    : GEAR_CATALOG.food.map((f) => f.id);
  const pillOpts = isGearLocked(state, 'pill')
    ? [state.gear.pill]
    : ['off', 'on'];
  const unlockedArmorSlots = getOrderedUnlockedArmor(state);
  const scoreFn = makeGearScorer(state, goal, lambda);

  const seedArmor = {};
  for (const slot of unlockedArmorSlots) {
    seedArmor[slot] = getArmorStartTier(slot, state, goal, lambda);
  }
  const passes = fast ? 2 : 4;

  let bestFeasible = null;
  let bestFallback = null;
  let bestLagrange = null;
  const topCandidates = [];

  const trackTop = (entry) => {
    topCandidates.push(entry);
    if (topCandidates.length > 12) {
      topCandidates.sort((x, y) => y.score - x.score);
      topCandidates.length = 6;
    }
  };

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
        const sc = scoreFn(ev);

        if (lambda !== null && Number.isFinite(lambda)) {
          if (!bestLagrange || sc > bestLagrange.score + 1e-6) {
            bestLagrange = { gear: normalizeGearAmmo({ ...workState.gear }), ev, score: sc };
          }
        }

        const isFeas = meetsConstraints(ev, state.settings, { checkMinNet });
        if (isFeas) {
          const better =
            !bestFeasible ||
            (goal === 'profit'
              ? ev.kpis.netPerDay > bestFeasible.ev.kpis.netPerDay + 1e-6
              : Math.abs(ev.kpis.damagePerDay - bestFeasible.ev.kpis.damagePerDay) > 1
                ? ev.kpis.damagePerDay > bestFeasible.ev.kpis.damagePerDay
                : ev.kpis.netPerDay > bestFeasible.ev.kpis.netPerDay);
          if (better) bestFeasible = { gear: normalizeGearAmmo({ ...workState.gear }), ev, score: sc };
        }
        if (!fast && lambda === null) {
          trackTop({ gear: normalizeGearAmmo({ ...workState.gear }), ev, score: sc });
        }
        if (!bestFallback || sc > bestFallback.score + 1e-6) {
          bestFallback = { gear: normalizeGearAmmo({ ...workState.gear }), ev, score: sc };
        }
      }
    }
  }

  // Run full all-pairs 2-slot armor swap polish across top 6 distinct weapon/ammo/food/pill candidates
  if (lambda === null && !fast && unlockedArmorSlots.length >= 2) {
    topCandidates.sort((x, y) => y.score - x.score);
    const pool = topCandidates.slice(0, 6);
    if (bestFeasible && !pool.some((c) => c.gear.weapon === bestFeasible.gear.weapon && c.gear.ammo === bestFeasible.gear.ammo && c.gear.food === bestFeasible.gear.food && c.gear.pill === bestFeasible.gear.pill)) {
      pool.unshift(bestFeasible);
    }
    for (let i = 0; i < pool.length; i++) {
      workState.gear = { ...pool[i].gear };
      const ev = polishArmorPairs(workState, snapshot, scoreFn, unlockedArmorSlots, false, state.settings, checkMinNet, 2);
      const isFeas = meetsConstraints(ev, state.settings, { checkMinNet });
      if (isFeas) {
        const better =
          !bestFeasible ||
          (goal === 'profit'
            ? ev.kpis.netPerDay > bestFeasible.ev.kpis.netPerDay + 1e-6
            : Math.abs(ev.kpis.damagePerDay - bestFeasible.ev.kpis.damagePerDay) > 1
              ? ev.kpis.damagePerDay > bestFeasible.ev.kpis.damagePerDay
              : ev.kpis.netPerDay > bestFeasible.ev.kpis.netPerDay);
        if (better) bestFeasible = { gear: normalizeGearAmmo({ ...workState.gear }), ev, score: scoreFn(ev) };
      }
    }
  }

  const chosen = (lambda !== null && Number.isFinite(lambda) && bestLagrange)
    ? bestLagrange
    : (bestFeasible || bestFallback);
  const feasible = meetsConstraints(chosen.ev, state.settings, { checkMinNet });
  const proposedState = cloneState(state);
  proposedState.gear = normalizeGearAmmo({ ...chosen.gear });

  const changedSlots = Object.keys(proposedState.gear).filter(
    (slot) => proposedState.gear[slot] !== state.gear[slot]
  );

  // If 0 swaps and current build is already feasible, preserve caller's roll mode & baseEval (zero fake delta!)
  const keepCurrentAsIs = changedSlots.length === 0 && meetsConstraints(baseEval, state.settings, { checkMinNet });
  if (keepCurrentAsIs) {
    proposedState.gearUseMarketAvg = Boolean(state.gearUseMarketAvg);
  } else {
    proposedState.gearUseMarketAvg = true;
  }
  const proposedEval = keepCurrentAsIs ? baseEval : chosen.ev;

  const floorText = formatUnmetFloorText(state.settings, checkMinNet);
  return {
    mode: 'gear_only',
    feasible: keepCurrentAsIs ? true : feasible,
    badge: (keepCurrentAsIs || feasible)
      ? `GEAR ONLY · ${changedSlots.length ? `${changedSlots.length} SWAPS` : 'OPTIMAL'}`
      : 'GEAR ONLY · FLOOR UNMET',
    title: (keepCurrentAsIs || feasible)
      ? (changedSlots.length
          ? `Swap ${changedSlots.map((s) => s[0].toUpperCase() + s.slice(1)).join(', ')} with 0 SP changed`
          : 'Current gear is already optimal for your targets & locks')
      : `No unlocked gear combo hits ${floorText} — showing closest loadout`,
    body: (keepCurrentAsIs || feasible)
      ? `Skills & mastery held fixed. Damage ${fmtK(proposedEval.kpis.damagePerDay - baseEval.kpis.damagePerDay)}/d · Net ${fmtC(proposedEval.kpis.netPerDay - baseEval.kpis.netPerDay)}/d · Cost/1M ${Math.round(proposedEval.kpis.costPer1M)}c.`
      : 'Lower Min Net/day or Min Damage/day, unlock gear slots, or run Max Damage / Max Profit.',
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

/**
 * Repairs any over-budget SP (e.g., player lowered level below current spent SP)
 * by greedily dropping unlocked skills with the lowest score loss per freed SP.
 */
function repairSkillBudget(s, snapshot, unlockedDefs, spBudget, scoreFn) {
  let ev = evaluateBuild(s, snapshot);
  let guard = 120;
  while (ev.sp.used > spBudget && guard-- > 0) {
    const curScore = scoreFn(ev);
    let dropId = null;
    let bestLossPerSp = Infinity;
    let bestEv = null;
    for (let i = 0; i < unlockedDefs.length; i++) {
      const id = unlockedDefs[i].id;
      const lvl = s.skills[id];
      if (lvl <= 0) continue;
      s.skills[id] = lvl - 1;
      const candEv = evaluateBuild(s, snapshot);
      const candScore = scoreFn(candEv);
      s.skills[id] = lvl;
      const lossPerSp = (curScore - candScore) / lvl;
      if (lossPerSp < bestLossPerSp) {
        bestLossPerSp = lossPerSp;
        dropId = id;
        bestEv = candEv;
      }
    }
    if (!dropId) break;
    s.skills[dropId] -= 1;
    ev = bestEv;
  }
  return ev;
}

/**
 * Optimizes unlocked Mastery points (Lv.51+) when masteryBudget > 0.
 */
function optimizeMastery(s, snapshot, unlockedDefs, masteryBudget, scoreFn) {
  if (masteryBudget <= 0 || !unlockedDefs.length) return evaluateBuild(s, snapshot);
  let ev = evaluateBuild(s, snapshot);
  let curScore = scoreFn(ev);

  // Trim over-budget unlocked mastery first
  let guard = 60;
  while (ev.sp.masteryUsed > masteryBudget && guard-- > 0) {
    let dropId = null;
    let minLoss = Infinity;
    let dropEv = null;
    for (let i = 0; i < unlockedDefs.length; i++) {
      const id = unlockedDefs[i].id;
      if ((s.mastery[id] || 0) <= 0) continue;
      s.mastery[id] -= 1;
      const cEv = evaluateBuild(s, snapshot);
      const loss = curScore - scoreFn(cEv);
      s.mastery[id] += 1;
      if (loss < minLoss) {
        minLoss = loss;
        dropId = id;
        dropEv = cEv;
      }
    }
    if (!dropId) break;
    s.mastery[dropId] -= 1;
    ev = dropEv;
    curScore = scoreFn(ev);
  }

  // Greedy fill available mastery points
  guard = 60;
  while (ev.sp.masteryUsed < masteryBudget && guard-- > 0) {
    let bestId = null;
    let bestScore = curScore;
    let bestEv = null;
    for (let i = 0; i < unlockedDefs.length; i++) {
      const id = unlockedDefs[i].id;
      const m = s.mastery[id] || 0;
      if (m >= 10) continue;
      s.mastery[id] = m + 1;
      const cEv = evaluateBuild(s, snapshot);
      const sc = scoreFn(cEv);
      s.mastery[id] = m;
      if (sc > bestScore + 1e-6) {
        bestScore = sc;
        bestId = id;
        bestEv = cEv;
      }
    }
    if (!bestId) break;
    s.mastery[bestId] = (s.mastery[bestId] || 0) + 1;
    ev = bestEv;
    curScore = bestScore;
  }

  // 1-down -> 1-up mastery swap polish
  for (let pass = 0; pass < 3; pass++) {
    let improved = false;
    for (let i = 0; i < unlockedDefs.length; i++) {
      const dnId = unlockedDefs[i].id;
      if ((s.mastery[dnId] || 0) <= 0) continue;
      s.mastery[dnId] -= 1;
      let bestUp = null;
      let bestSc = curScore;
      let bestEv = null;
      for (let j = 0; j < unlockedDefs.length; j++) {
        const upId = unlockedDefs[j].id;
        if (upId === dnId || (s.mastery[upId] || 0) >= 10) continue;
        s.mastery[upId] = (s.mastery[upId] || 0) + 1;
        const cEv = evaluateBuild(s, snapshot);
        const sc = scoreFn(cEv);
        s.mastery[upId] -= 1;
        if (sc > bestSc + 1e-4) {
          bestSc = sc;
          bestUp = upId;
          bestEv = cEv;
        }
      }
      if (bestUp) {
        s.mastery[bestUp] = (s.mastery[bestUp] || 0) + 1;
        ev = bestEv;
        curScore = bestSc;
        improved = true;
        break;
      }
      s.mastery[dnId] += 1;
    }
    if (!improved) break;
  }

  return ev;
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
 * Polishes skills with SP repair, greedy fill, 1-down→multi-up, 2-down→multi-up,
 * and general k-down→1-up ("force-up") transfers.
 */
function polishSkills(s, snapshot, unlockedDefs, spBudget, scoreFn, baseState, { maxPasses = 6, allowTwoDown = true } = {}) {
  let ev = repairSkillBudget(s, snapshot, unlockedDefs, spBudget, scoreFn);
  ev = greedyFillSkills(s, snapshot, unlockedDefs, spBudget, scoreFn, baseState);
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

      let fillGuard = 12;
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
          if (remSp <= 0) continue;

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
            const trialEv = leftAfter > 0
              ? greedyFillSkills(s, snapshot, unlockedDefs, spBudget, scoreFn, baseState)
              : evaluateBuild(s, snapshot);
            const candScore = scoreFn(trialEv);
            const trialSkills = leftAfter > 0 ? { ...s.skills } : null;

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
            if (bestTrialSkills) s.skills = bestTrialSkills;
            else s.skills[bestUpId] += 1;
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

    // General k-down -> 1-up ("force-up") transfer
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

function spUsedForSkills(skills) {
  let sum = 0;
  for (let i = 0; i < SKILL_DEFS.length; i++) {
    const l = Math.max(0, Math.round(Number(skills[SKILL_DEFS[i].id]) || 0));
    sum += (l * (l + 1)) / 2;
  }
  return sum;
}

function masteryUsedFor(mastery) {
  let sum = 0;
  for (let i = 0; i < SKILL_DEFS.length; i++) {
    sum += Math.max(0, Math.round(Number(mastery[SKILL_DEFS[i].id]) || 0));
  }
  return sum;
}

/**
 * Deterministic Guided Simulated Annealing + coupled skill/gear moves.
 * Closes Lagrangian duality gaps, handles dual (minNet + minDamage) constraints,
 * and optimizes Mastery points jointly with skills & gear.
 */
function refineWithGuidedSA(seedStates, baseState, snapshot, {
  goal,
  iters = 4500,
  unlockedDefs,
  unlockedArmorSlots,
  spBudget,
  masteryBudget,
  seed = 0x51a7f3c9,
}) {
  if (!seedStates.length) return null;
  const rng = makeRng(seed);
  const checkMinNet = goal !== 'profit';
  const minNet = Number(baseState.settings?.minNetPerDay) || 0;
  const minDmgRaw = getMinDmgRaw(baseState.settings);
  const unlockedGearSlots = ['weapon', 'ammo', 'helmet', 'chest', 'gloves', 'pants', 'boots', 'food', 'pill'].filter(
    (sl) => !isGearLocked(baseState, sl)
  );
  const maxLvlMap = {};
  for (const d of unlockedDefs) maxLvlMap[d.id] = getMaxForSkill(baseState, snapshot, d.id);
  const ammoLocked = isGearLocked(baseState, 'ammo');
  const lockedAmmoVal = baseState.gear?.ammo;
  const weaponLocked = isGearLocked(baseState, 'weapon');

      const saScore = (ev, pen) => {
    const spDef = Math.max(0, -ev.sp.left) + Math.max(0, -ev.sp.masteryLeft);
    const dmgDef = Math.max(0, minDmgRaw - ev.kpis.damagePerDay);
    if (goal === 'profit') {
      return ev.kpis.netPerDay - dmgDef * pen * 0.012 - spDef * 1e6;
    }
    const netDef = Math.max(0, minNet - ev.kpis.netPerDay);
    return ev.kpis.damagePerDay - netDef * pen * 5000 - dmgDef * pen * 2 - spDef * 1e8;
  };

  let bestFeas = null;
  const recordFeas = (st, ev) => {
    if (!meetsConstraints(ev, baseState.settings, { checkMinNet })) return;
    if (
      !bestFeas ||
      (goal === 'profit'
        ? ev.kpis.netPerDay > bestFeas.ev.kpis.netPerDay + 1e-4
        : ev.kpis.damagePerDay > bestFeas.ev.kpis.damagePerDay + 1)
    ) {
      bestFeas = { state: cloneState(st), ev };
    }
  };

  const perStart = Math.max(200, Math.floor(iters / seedStates.length));
  const mutateGear = (nxt) => {
    if (!unlockedGearSlots.length) return false;
    const slot = unlockedGearSlots[Math.floor(rng() * unlockedGearSlots.length)];
    if (slot === 'ammo') {
      const w = GEAR_CATALOG.weapon.find((x) => x.id === nxt.gear.weapon);
      nxt.gear.ammo = w?.usesAmmo ? LEGAL_FIREARM_AMMO[Math.floor(rng() * LEGAL_FIREARM_AMMO.length)] : 'none';
    } else if (slot === 'weapon') {
      const legalW = weaponLocked ? [nxt.gear.weapon] : ALL_WEAPON_IDS.filter((wId) => {
        const w = GEAR_CATALOG.weapon.find((x) => x.id === wId);
        if (!ammoLocked) return true;
        return w?.usesAmmo ? LEGAL_FIREARM_AMMO.includes(lockedAmmoVal) : lockedAmmoVal === 'none';
      });
      if (!legalW.length) return false;
      nxt.gear.weapon = legalW[Math.floor(rng() * legalW.length)];
    } else {
      const opts = GEAR_CATALOG[slot];
      nxt.gear[slot] = opts[Math.floor(rng() * opts.length)].id;
    }
    normalizeGearAmmo(nxt.gear);
    if (ammoLocked && nxt.gear.ammo !== lockedAmmoVal) return false;
    return true;
  };

  const mutateSkills = (nxt) => {
    if (!unlockedDefs.length) return;
    const moves = 1 + Math.floor(rng() * 3);
    for (let m = 0; m < moves; m++) {
      const d = unlockedDefs[Math.floor(rng() * unlockedDefs.length)];
      const lv = nxt.skills[d.id] || 0;
      if (rng() < 0.52 && lv < maxLvlMap[d.id]) nxt.skills[d.id] = lv + 1;
      else if (lv > 0) nxt.skills[d.id] = lv - 1;
    }
    let used = spUsedForSkills(nxt.skills);
    let guard = 24;
    while (used > spBudget && guard-- > 0) {
      const nz = unlockedDefs.filter((d) => nxt.skills[d.id] > 0);
      if (!nz.length) break;
      const d = nz[Math.floor(rng() * nz.length)];
      used -= nxt.skills[d.id];
      nxt.skills[d.id] -= 1;
    }
    guard = 8;
    while (guard-- > 0) {
      const rem = spBudget - used;
      const cands = unlockedDefs.filter((d) => nxt.skills[d.id] < maxLvlMap[d.id] && nxt.skills[d.id] + 1 <= rem);
      if (!cands.length) break;
      const d = cands[Math.floor(rng() * cands.length)];
      nxt.skills[d.id] += 1;
      used += nxt.skills[d.id];
    }
    if (masteryBudget > 0 && rng() < 0.35) {
      const d1 = unlockedDefs[Math.floor(rng() * unlockedDefs.length)];
      const d2 = unlockedDefs[Math.floor(rng() * unlockedDefs.length)];
      if (d1.id !== d2.id && (nxt.mastery[d1.id] || 0) > 0 && (nxt.mastery[d2.id] || 0) < 10) {
        nxt.mastery[d1.id] -= 1;
        nxt.mastery[d2.id] = (nxt.mastery[d2.id] || 0) + 1;
      } else if (masteryUsedFor(nxt.mastery) < masteryBudget && (nxt.mastery[d1.id] || 0) < 10) {
        nxt.mastery[d1.id] = (nxt.mastery[d1.id] || 0) + 1;
      }
    }
  };

  for (let si = 0; si < seedStates.length; si++) {
    let cur = cloneState(seedStates[si]);
    cur.gearUseMarketAvg = true;
    if (spUsedForSkills(cur.skills) > spBudget) {
      repairSkillBudget(cur, snapshot, unlockedDefs, spBudget, makeGearScorer(baseState, goal, null));
    }
    if (masteryUsedFor(cur.mastery) > masteryBudget) {
      optimizeMastery(cur, snapshot, unlockedDefs, masteryBudget, makeGearScorer(baseState, goal, null));
    }
    let curEv = evaluateBuild(cur, snapshot);
    recordFeas(cur, curEv);

    const startTemp = goal === 'profit'
      ? 35
      : Math.max(200_000, curEv.kpis.damagePerDay * 0.16);

    for (let it = 0; it < perStart; it++) {
      const frac = it / perStart;
      const temp = startTemp * Math.pow(0.002, frac);
      const pen = 0.2 + 8 * frac;
      const nxt = cloneState(cur);
      const r = rng();

      if (r < 0.58) {
        mutateSkills(nxt);
      } else if (r < 0.88) {
        if (!mutateGear(nxt)) continue;
      } else {
        // Coupled skill + gear move (e.g., drop ARM skill while upgrading Chest armor)
        mutateSkills(nxt);
        if (!mutateGear(nxt)) continue;
      }

      if (spUsedForSkills(nxt.skills) > spBudget) continue;
      if (masteryUsedFor(nxt.mastery) > masteryBudget) continue;
      const nxtEv = evaluateBuild(nxt, snapshot);
      recordFeas(nxt, nxtEv);

      const dScore = saScore(nxtEv, pen) - saScore(curEv, pen);
      if (dScore >= 0 || rng() < Math.exp(dScore / Math.max(1e-6, temp))) {
        cur = nxt;
        curEv = nxtEv;
      }
    }
  }

  // Deterministic strict polish on the winning SA feasible state
  if (bestFeas) {
    const ps = cloneState(bestFeas.state);
    const strictScore = makeGearScorer(baseState, goal, null);
    polishSkills(ps, snapshot, unlockedDefs, spBudget, strictScore, baseState, {
      maxPasses: 5,
      allowTwoDown: true,
    });
    if (unlockedArmorSlots.length > 0) {
      optimizeArmorPerSlot(ps, snapshot, strictScore, unlockedArmorSlots, 4);
      if (unlockedArmorSlots.length >= 2) {
        polishArmorPairs(ps, snapshot, strictScore, unlockedArmorSlots, true, baseState.settings, checkMinNet, 2);
      }
    }
    if (masteryBudget > 0) {
      optimizeMastery(ps, snapshot, unlockedDefs, masteryBudget, strictScore);
    }
    normalizeGearAmmo(ps.gear);
    const pEv = evaluateBuild(ps, snapshot);
    recordFeas(ps, pEv);
  }

  return bestFeas;
}

function runAlternatingSeed(baseState, snapshot, unlockedDefs, spBudget, masteryBudget, seedKind, { goal, lambda, rounds, fast }) {
  const s = cloneState(baseState);
  s.gearUseMarketAvg = true;
  const scoreFn = makeGearScorer(baseState, goal, lambda);
  const checkMinNet = goal !== 'profit';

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

  for (const def of unlockedDefs) {
    const cap = getMaxForSkill(baseState, snapshot, def.id);
    if (s.skills[def.id] > cap) s.skills[def.id] = cap;
  }

  repairSkillBudget(s, snapshot, unlockedDefs, spBudget, scoreFn);
  if (masteryBudget > 0) {
    optimizeMastery(s, snapshot, unlockedDefs, masteryBudget, scoreFn);
  }

  let ev = evaluateBuild(s, snapshot);
  for (let r = 0; r < rounds; r++) {
    ev = polishSkills(s, snapshot, unlockedDefs, spBudget, scoreFn, baseState, {
      maxPasses: fast ? 2 : 5,
      allowTwoDown: !fast && r === rounds - 1,
    });
    const gearOpt = solveGearOnly(s, snapshot, { goal, lambda, fast: true, checkMinNetOverride: checkMinNet });
    s.gear = normalizeGearAmmo({ ...gearOpt.proposedState.gear });
    if (masteryBudget > 0) {
      optimizeMastery(s, snapshot, unlockedDefs, masteryBudget, scoreFn);
    }
    ev = evaluateBuild(s, snapshot);
  }
  if (!fast) {
    ev = polishSkills(s, snapshot, unlockedDefs, spBudget, scoreFn, baseState, {
      maxPasses: 3,
      allowTwoDown: false,
    });
  }

  if (s.settings.energyWork > ev.combatStats.energyWorkCap) {
    s.settings.energyWork = Math.round(ev.combatStats.energyWorkCap);
    ev = evaluateBuild(s, snapshot);
  }

  return { state: s, ev };
}

function buildAllSkillsResult(state, snapshot, goal, includeFrontier) {
  const checkMinNet = goal !== 'profit';
  const gRes = solveGearOnly(state, snapshot, { goal, checkMinNetOverride: checkMinNet });
  const baseEval = gRes.baseEval;
  const chosenEval = gRes.proposedEval;
  const floorText = formatUnmetFloorText(state.settings, checkMinNet);
  const frontier = includeFrontier ? computeParetoStrip(state, snapshot, {
    mainEntry: {
      goal,
      floor: Number(state.settings?.minNetPerDay) || 0,
      ev: chosenEval,
      feasible: gRes.feasible,
    },
  }) : [];

  return {
    ...gRes,
    mode: goal === 'profit' ? 'max_profit' : 'max_dmg',
    badge: goal === 'profit'
      ? (gRes.feasible ? 'MAX PROFIT · SKILLS LOCKED' : 'MAX PROFIT · DMG FLOOR UNMET')
      : (gRes.feasible ? `MAX DAMAGE · SKILLS LOCKED` : `MAX DAMAGE · FLOOR UNMET`),
    title: gRes.feasible
      ? (goal === 'profit'
          ? `Net ${fmtC(chosenEval.kpis.netPerDay)}/day (${fmtC(chosenEval.kpis.netPerDay - baseEval.kpis.netPerDay)} vs. current)`
          : `Damage ${chosenEval.kpis.damageK.toFixed(1)}K/day (${fmtK(chosenEval.kpis.damagePerDay - baseEval.kpis.damagePerDay)} vs. current)`)
      : `${floorText} unreachable with locked skills — showing closest loadout`,
    frontier,
  };
}

function runSkillAndGearSearch(state, snapshot, { goal = 'damage', includeFrontier = true, fast = false } = {}) {
  const baseEval = evaluateBuild(state, snapshot);
  if (state.locks?.allSkills) {
    return buildAllSkillsResult(state, snapshot, goal, includeFrontier);
  }

  const origState = state;
  const searchState = cloneState(state);
  searchState.gearUseMarketAvg = true;
  state = searchState;

  const checkMinNet = goal !== 'profit';
  const minDmgRaw = getMinDmgRaw(state.settings);
  const spBudget = baseEval.sp.budget;
  const masteryBudget = baseEval.sp.masteryBudget;
  const unlockedDefs = SKILL_DEFS.filter((d) => !isSkillLocked(state, d.id));
  const unlockedArmorSlots = getOrderedUnlockedArmor(state);

  let bestFeasible = null;
  let bestFallback = null;
  const candidates = [];

  const consider = (cand, lambda = null) => {
    const ev = cand.ev;
    candidates.push({ ev, lambda });
    if (meetsConstraints(ev, state.settings, { checkMinNet })) {
      if (
        !bestFeasible ||
        (goal === 'profit'
          ? ev.kpis.netPerDay > bestFeasible.ev.kpis.netPerDay + 0.01
          : ev.kpis.damagePerDay > bestFeasible.ev.kpis.damagePerDay + 1)
      ) {
        bestFeasible = cand;
      }
    }
    const fbScore = makeGearScorer(state, goal, null);
    if (!bestFallback || fbScore(ev) > fbScore(bestFallback.ev) + 1e-4) {
      bestFallback = cand;
    }
  };

  let lamLow = null;
  let lamHigh = null;

  if (goal === 'profit') {
    const foodOpts = isGearLocked(state, 'food')
      ? [state.gear.food]
      : GEAR_CATALOG.food.map((f) => f.id);
    const seeds = fast ? ['profit'] : ['profit', 'current'];
    const rounds = fast ? 1 : 2;
    const origFoodLock = Boolean(state.locks?.gear?.food);
    const saSeeds = [];

    for (const fId of foodOpts) {
      const fState = cloneState(state);
      fState.gear.food = fId;
      fState.locks.gear.food = true;
      for (const seedKind of seeds) {
        const cand = runAlternatingSeed(fState, snapshot, unlockedDefs, spBudget, masteryBudget, seedKind, {
          goal: 'profit',
          lambda: null,
          rounds,
          fast,
        });
        if (!fast) {
          const ps = cloneState(cand.state);
          const profScore = makeGearScorer(fState, 'profit', null);
          polishSkills(ps, snapshot, unlockedDefs, spBudget, profScore, fState, {
            maxPasses: 5,
            allowTwoDown: true,
          });
          if (unlockedArmorSlots.length > 0) {
            optimizeArmorPerSlot(ps, snapshot, profScore, unlockedArmorSlots, 4);
          }
          polishSkills(ps, snapshot, unlockedDefs, spBudget, profScore, fState, {
            maxPasses: 3,
            allowTwoDown: true,
          });
          if (masteryBudget > 0) {
            optimizeMastery(ps, snapshot, unlockedDefs, masteryBudget, profScore);
          }
          ps.locks.gear.food = origFoodLock;
          normalizeGearAmmo(ps.gear);
          const pCand = { state: ps, ev: evaluateBuild(ps, snapshot) };
          consider(pCand);
          if (saSeeds.length < 3) saSeeds.push(ps);
        } else {
          cand.state.locks.gear.food = origFoodLock;
          consider(cand);
        }
      }
    }

    // Run a quick Guided SA polish on Max Profit too so global optimum (e.g. 820.8c) is never missed
    if (!fast && minDmgRaw === 0) {
      if (bestFeasible) saSeeds.unshift(bestFeasible.state);
      const saWin = refineWithGuidedSA(saSeeds.slice(0, 3), state, snapshot, {
        goal: 'profit',
        iters: 2400,
        unlockedDefs,
        unlockedArmorSlots,
        spBudget,
        masteryBudget,
      });
      if (saWin) consider(saWin);
    }

    // If minDamagePerDay > 0, run a damage-weight sweep + Guided SA to find high-profit feasible builds
    if (!fast && minDmgRaw > 0) {
      const dmgWeights = [2e-4, 8e-4, 3e-3, 1e-2];
      const dmgSaSeeds = [];
      for (const dw of dmgWeights) {
        const cand = runAlternatingSeed(state, snapshot, unlockedDefs, spBudget, masteryBudget, 'damage', {
          goal: 'profit',
          lambda: dw,
          rounds: 2,
          fast: true,
        });
        consider(cand);
        dmgSaSeeds.push(cand.state);
      }
      if (bestFeasible) dmgSaSeeds.unshift(bestFeasible.state);
      const saWin = refineWithGuidedSA(dmgSaSeeds.slice(0, 4), state, snapshot, {
        goal: 'profit',
        iters: 3600,
        unlockedDefs,
        unlockedArmorSlots,
        spBudget,
        masteryBudget,
      });
      if (saWin) consider(saWin);
    }
  } else {
    // Reduce redundant λ-grid passes since Guided SA explores the full joint space
    const lambdaGrid = fast
      ? [0, 300, 1200, 3000, 8000, 25000]
      : [0, 250, 900, 2200, 6000, 18000];
    const seeds = fast ? ['damage'] : ['current', 'damage'];
    const rounds = 1;

    for (let li = 0; li < lambdaGrid.length; li++) {
      const lambda = lambdaGrid[li];
      const gridSeeds = (!fast && li % 2 === 1) ? [lambda >= 6000 ? 'profit' : 'damage'] : seeds;
      let gridBest = null;
      for (const seedKind of gridSeeds) {
        const cand = runAlternatingSeed(state, snapshot, unlockedDefs, spBudget, masteryBudget, seedKind, {
          goal: 'damage',
          lambda,
          rounds,
          fast: fast || li % 2 === 1,
        });
        consider(cand, lambda);
        const sc = cand.ev.kpis.damagePerDay + lambda * cand.ev.kpis.netPerDay;
        if (!gridBest || sc > gridBest.score) {
          gridBest = { cand, score: sc };
        }
      }
      if (gridBest) {
        if (meetsConstraints(gridBest.cand.ev, state.settings, { checkMinNet: true })) {
          if (lamHigh === null || lambda < lamHigh) lamHigh = lambda;
        } else if (lamLow === null || lambda > lamLow) {
          lamLow = lambda;
        }
      }
    }

    // Binary-search refinement on λ when floor is bracketed
    if (lamLow !== null && lamHigh !== null && lamHigh > lamLow) {
      let lo = Math.max(1, lamLow);
      let hi = lamHigh;
      const bsSteps = fast ? 2 : 4;
      for (let step = 0; step < bsSteps; step++) {
        const mid = Math.sqrt(lo * hi);
        const cand = runAlternatingSeed(state, snapshot, unlockedDefs, spBudget, masteryBudget, 'damage', {
          goal: 'damage',
          lambda: mid,
          rounds: fast ? 1 : 2,
          fast,
        });
        consider(cand, mid);
        if (meetsConstraints(cand.ev, state.settings, { checkMinNet: true })) hi = mid;
        else lo = mid;
      }
    }

    // Always include a pure-profit seed so high minNetPerDay floors never falsely report FLOOR UNMET
    if (!fast) {
      const profCand = runAlternatingSeed(state, snapshot, unlockedDefs, spBudget, masteryBudget, 'profit', {
        goal: 'profit',
        lambda: null,
        rounds: 2,
        fast: true,
      });
      consider(profCand, null);
    }

    // Weapon-by-weapon polish across all legal weapon tiers (includes knife/gun for high profit floors)
    const ammoLocked = isGearLocked(state, 'ammo');
    const ammoLockedNone = ammoLocked && state.gear?.ammo === 'none';
    if (!fast && !isGearLocked(state, 'weapon') && !ammoLockedNone) {
      const strictScore = makeGearScorer(state, 'damage', null);
      const baseSeed = bestFeasible ? bestFeasible.state : bestFallback?.state;
      const freshLambda = lamHigh !== null ? lamHigh : 1800;
      const freshScore = makeGearScorer(state, 'damage', freshLambda);
      const minNetVal = Number(state.settings?.minNetPerDay) || 0;
      const baseTiers = minNetVal >= 350 ? ALL_WEAPON_IDS : ['rifle', 'sniper', 'tank', 'jet'];
      const weaponTiers = ammoLocked ? baseTiers.filter((w) => w !== 'knife') : baseTiers;

      for (const wId of weaponTiers) {
        if (baseSeed) {
          const s = cloneState(baseSeed);
          s.gear.weapon = wId;
          normalizeGearAmmo(s.gear);
          s.locks.gear.weapon = true;
          const gOpt = solveGearOnly(s, snapshot, { goal: 'damage', lambda: null, fast: true });
          s.gear = normalizeGearAmmo({ ...gOpt.proposedState.gear });
          polishSkills(s, snapshot, unlockedDefs, spBudget, strictScore, state, { maxPasses: 3, allowTwoDown: false });
          if (unlockedArmorSlots.length > 0) optimizeArmorPerSlot(s, snapshot, strictScore, unlockedArmorSlots, 3);
          s.locks.gear.weapon = Boolean(origState.locks?.gear?.weapon);
          normalizeGearAmmo(s.gear);
          consider({ state: s, ev: evaluateBuild(s, snapshot) }, null);
        }
        const sf = cloneState(state);
        for (const def of unlockedDefs) sf.skills[def.id] = 0;
        if (!isGearLocked(state, 'pill')) sf.gear.pill = wId === 'knife' && minNetVal >= 600 ? 'off' : 'on';
        if (!isGearLocked(state, 'ammo')) sf.gear.ammo = wId === 'knife' ? 'none' : 'lightAmmo';
        for (const slot of ARMOR_SLOTS) {
          if (!isGearLocked(state, slot)) sf.gear[slot] = GEAR_CATALOG[slot][wId === 'knife' ? 3 : 4].id;
        }
        sf.gear.weapon = wId;
        normalizeGearAmmo(sf.gear);
        sf.locks.gear.weapon = true;
        polishSkills(sf, snapshot, unlockedDefs, spBudget, freshScore, state, { maxPasses: 3, allowTwoDown: false });
        const fgOpt = solveGearOnly(sf, snapshot, { goal: 'damage', lambda: null, fast: true });
        sf.gear = normalizeGearAmmo({ ...fgOpt.proposedState.gear });
        polishSkills(sf, snapshot, unlockedDefs, spBudget, strictScore, state, { maxPasses: 3, allowTwoDown: false });
        if (unlockedArmorSlots.length > 0) optimizeArmorPerSlot(sf, snapshot, strictScore, unlockedArmorSlots, 3);
        sf.locks.gear.weapon = Boolean(origState.locks?.gear?.weapon);
        normalizeGearAmmo(sf.gear);
        consider({ state: sf, ev: evaluateBuild(sf, snapshot) }, null);
      }
    }

    // Deterministic Guided SA refiner (closes remaining duality gaps & fixes non-monotonicity)
    if (!fast) {
      const saSeeds = [];
      if (bestFeasible) saSeeds.push(bestFeasible.state);
      if (bestFallback && (!bestFeasible || bestFallback.state.gear.weapon !== bestFeasible.state.gear.weapon)) {
        saSeeds.push(bestFallback.state);
      }
      const freshDam = cloneState(state);
      for (const def of unlockedDefs) freshDam.skills[def.id] = 0;
      applySeedGear(freshDam, 'damage', state);
      saSeeds.push(freshDam);

      const saWin = refineWithGuidedSA(saSeeds.slice(0, 3), state, snapshot, {
        goal: 'damage',
        iters: 7500,
        unlockedDefs,
        unlockedArmorSlots,
        spBudget,
        masteryBudget,
      });
      if (saWin) consider(saWin, null);
    }

    // Final strict polish on winner
    if (bestFeasible && !fast) {
      const s = cloneState(bestFeasible.state);
      const strictScore = makeGearScorer(state, 'damage', null);
      polishSkills(s, snapshot, unlockedDefs, spBudget, strictScore, state, {
        maxPasses: 6,
        allowTwoDown: true,
      });
      if (unlockedArmorSlots.length > 0) {
        optimizeArmorPerSlot(s, snapshot, strictScore, unlockedArmorSlots, 4);
        if (unlockedArmorSlots.length >= 2) {
          polishArmorPairs(s, snapshot, strictScore, unlockedArmorSlots, true, state.settings, true, 2);
        }
      }
      if (masteryBudget > 0) {
        optimizeMastery(s, snapshot, unlockedDefs, masteryBudget, strictScore);
      }
      normalizeGearAmmo(s.gear);
      consider({ state: s, ev: evaluateBuild(s, snapshot) }, null);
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
        floor: Number(origState.settings?.minNetPerDay) || 0,
        ev: chosen.ev,
        feasible,
      }
    : null;

  const floorText = formatUnmetFloorText(origState.settings, checkMinNet);
  return {
    mode: goal === 'profit' ? 'max_profit' : 'max_dmg',
    feasible,
    badge: goal === 'profit'
      ? (feasible ? 'MAX PROFIT' : 'MAX PROFIT · DMG FLOOR UNMET')
      : (feasible ? `MAX DAMAGE · FLOOR ${fmtC(Number(origState.settings?.minNetPerDay) || 0)}` : 'MAX DAMAGE · FLOOR UNMET'),
    title: goal === 'profit'
      ? (feasible
          ? `Net ${fmtC(chosen.ev.kpis.netPerDay)}/day (${fmtC(chosen.ev.kpis.netPerDay - baseEval.kpis.netPerDay)} vs. current)`
          : `${floorText} unreachable — showing highest Net (${fmtC(chosen.ev.kpis.netPerDay)}/d)`)
      : feasible
        ? `Damage ${chosen.ev.kpis.damageK.toFixed(1)}K/day (${fmtK(chosen.ev.kpis.damagePerDay - baseEval.kpis.damagePerDay)} vs. current)`
        : `${floorText} unreachable with current locks — showing closest build`,
    body: changedSkills.length || changedGear
      ? `Adjusts ${changedSkills.length} skill(s) and ${changedGear} gear slot(s) while preserving all locks. Cost / 1M: ${Math.round(chosen.ev.kpis.costPer1M)}c.`
      : 'Your current allocation is already at the solver optimum for the active targets & locks.',
    proposedState: chosen.state,
    baseEval,
    proposedEval: chosen.ev,
    frontier: includeFrontier ? computeParetoStrip(searchState, snapshot, { mainEntry: mainFrontierEntry, candidates }) : [],
    chips: [
      { label: 'KEY SKILLS', value: changedSkills.slice(0, 4).join(' · ') || 'No skill changes', highlight: changedSkills.length > 0 },
      { label: 'WEAPON / AMMO', value: `${chosen.ev.gearResolved.weapon.label} · ${chosen.ev.gearResolved.weapon.usesAmmo ? chosen.ev.gearResolved.ammo.label : 'No Ammo'}`, highlight: chosen.state.gear.weapon !== origState.gear.weapon || chosen.state.gear.ammo !== origState.gear.ammo },
      { label: 'WORK SPLIT', value: `${Math.round(chosen.ev.combatStats.energyWork)} / ${Math.round(chosen.ev.combatStats.energyWorkCap)} energy`, highlight: Math.round(chosen.ev.combatStats.energyWork) !== Math.round(origState.settings.energyWork) },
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
 * Adaptive monotonic 4-point trade-off strip across profit floors.
 */
export function computeParetoStrip(state, snapshot = null, opts = {}) {
  const { mainEntry = null, candidates = [] } = opts && typeof opts === 'object' ? opts : {};
  const searchBase = cloneState(state);
  searchBase.gearUseMarketAvg = true;

  const baseEval = evaluateBuild(searchBase, snapshot);
  const spBudget = baseEval.sp.budget;
  const masteryBudget = baseEval.sp.masteryBudget;
  const minDmgRaw = getMinDmgRaw(searchBase.settings);
  const unlockedDefs = SKILL_DEFS.filter((d) => !isSkillLocked(searchBase, d.id));
  const unlockedArmorSlots = getOrderedUnlockedArmor(searchBase);

  // Adaptive damage floor chips so the user's active floor always appears in the strip
  const userFloor = mainEntry?.goal === 'damage' ? mainEntry.floor : null;
  let dmgFloors = [
    { label: 'All-Out', floor: -100, goal: 'damage' },
    { label: 'Break-Even', floor: 0, goal: 'damage' },
    { label: 'Safe +100c', floor: 100, goal: 'damage' },
  ];
  if (userFloor !== null && !dmgFloors.some((f) => Math.abs(f.floor - userFloor) < 1e-6)) {
    const lbl = userFloor < 0 ? `All-Out (${Math.round(userFloor)}c)` : `Target +${Math.round(userFloor)}c`;
    if (userFloor < -100) dmgFloors[0] = { label: lbl, floor: userFloor, goal: 'damage' };
    else if (userFloor > 100) dmgFloors[2] = { label: lbl, floor: userFloor, goal: 'damage' };
    else dmgFloors[1] = { label: lbl, floor: userFloor, goal: 'damage' };
  }

  // If allSkills are locked, evaluate exact gear-only frontier directly
  if (searchBase.locks?.allSkills) {
    const out = dmgFloors.map((f) => {
      const p = cloneState(searchBase);
      p.settings.minNetPerDay = f.floor;
      const g = solveGearOnly(p, snapshot, { goal: 'damage', fast: false });
      return {
        label: f.label,
        floor: f.floor,
        goal: f.goal,
        damageK: g.proposedEval.kpis.damageK,
        netPerDay: g.proposedEval.kpis.netPerDay,
        costPer1M: g.proposedEval.kpis.costPer1M,
        feasible: g.feasible,
      };
    });
    const gp = solveGearOnly(cloneState(searchBase), snapshot, { goal: 'profit', fast: false });
    out.push({
      label: 'Max Profit',
      floor: -1000,
      goal: 'profit',
      damageK: gp.proposedEval.kpis.damageK,
      netPerDay: gp.proposedEval.kpis.netPerDay,
      costPer1M: gp.proposedEval.kpis.costPer1M,
      feasible: gp.feasible,
    });
    return out;
  }

  const pool = candidates.map((c) => ({ ev: c.ev, lambda: Number.isFinite(c.lambda) ? c.lambda : null }));
  if (mainEntry?.ev) pool.push({ ev: mainEntry.ev, lambda: null });

  // Max Profit entry first
  let maxProfitEntry;
  if (mainEntry?.goal === 'profit') {
    maxProfitEntry = { ev: mainEntry.ev, feasible: mainEntry.feasible };
  } else {
    const probe = cloneState(searchBase);
    probe.settings.minNetPerDay = -1000;
    const pRes = runSkillAndGearSearch(probe, snapshot, { goal: 'profit', includeFrontier: false, fast: true });
    pool.push({ ev: pRes.proposedEval, lambda: null });
    let bestProfEv = null;
    for (let i = 0; i < pool.length; i++) {
      const ev = pool[i].ev;
      if (ev.sp.left >= 0 && ev.sp.masteryLeft >= 0 && ev.kpis.damagePerDay + 1e-6 >= minDmgRaw) {
        if (!bestProfEv || ev.kpis.netPerDay > bestProfEv.kpis.netPerDay + 0.01) bestProfEv = ev;
      }
    }
    const chosenProfEv = bestProfEv || pRes.proposedEval;
    maxProfitEntry = {
      ev: chosenProfEv,
      feasible: Boolean(bestProfEv),
    };
  }

  const hasLambdaPool = pool.some((c) => c.lambda !== null);
  if (!hasLambdaPool) {
    const fastGrid = [0, 250, 900, 2200, 6000, 18000];
    for (let i = 0; i < fastGrid.length; i++) {
      const lam = fastGrid[i];
      const cand = runAlternatingSeed(searchBase, snapshot, unlockedDefs, spBudget, masteryBudget, 'damage', {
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
      const spOk = ev.sp.left >= 0 && ev.sp.masteryLeft >= 0;
      const dmgOk = ev.kpis.damagePerDay + 1e-6 >= minDmgRaw;
      const netOk = ev.kpis.netPerDay + 1e-6 >= floor;
      if (spOk && dmgOk && netOk) {
        if (
          !bestFeas ||
          ev.kpis.damagePerDay > bestFeas.kpis.damagePerDay + 1 ||
          (Math.abs(ev.kpis.damagePerDay - bestFeas.kpis.damagePerDay) <= 1 && ev.kpis.netPerDay > bestFeas.kpis.netPerDay)
        ) {
          bestFeas = ev;
        }
      }
      const fallSpOk = bestFall ? (bestFall.sp.left >= 0 && bestFall.sp.masteryLeft >= 0) : false;
      if (!bestFall || (spOk && !fallSpOk) || (spOk === fallSpOk && ev.kpis.netPerDay > bestFall.kpis.netPerDay + 0.01)) {
        bestFall = ev;
      }
    }
    return { ev: bestFeas || bestFall, feasible: Boolean(bestFeas) };
  };

  // Tighten every non-main damage floor with quick Guided SA if gap > 35c or unrefined
  for (let i = 0; i < dmgFloors.length; i++) {
    const f = dmgFloors[i];
    const isMain = mainEntry?.goal === 'damage' && Math.abs(mainEntry.floor - f.floor) < 1e-6;
    if (isMain) continue;
    const cur = pickBestForFloor(f.floor);
    if (!cur.feasible || cur.ev.kpis.netPerDay - f.floor > 60 || !hasLambdaPool) {
      const probeSt = cloneState(searchBase);
      probeSt.settings.minNetPerDay = f.floor;
      const seeds = [];
      const damSeed = cloneState(probeSt);
      for (const def of unlockedDefs) damSeed.skills[def.id] = 0;
      applySeedGear(damSeed, 'damage', probeSt);
      seeds.push(damSeed);
      const saWin = refineWithGuidedSA(seeds, probeSt, snapshot, {
        goal: 'damage',
        iters: 800,
        unlockedDefs,
        unlockedArmorSlots,
        spBudget,
        masteryBudget,
        seed: 0x51a7f3c9 + i * 97,
      });
      if (saWin) pool.push({ ev: saWin.ev, lambda: null });
    }
  }

  const out = dmgFloors.map((f) => {
    const best = pickBestForFloor(f.floor);
    const isMain = mainEntry?.goal === 'damage' && Math.abs(mainEntry.floor - f.floor) < 1e-6;
    const useMain = isMain && (
      (mainEntry.feasible && !best.feasible) ||
      (mainEntry.feasible === best.feasible && mainEntry.ev.kpis.damagePerDay >= best.ev.kpis.damagePerDay - 1)
    );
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
 * with Lv.50 SP cap, over-budget debt guard, deduplicated milestones, and partial surplus spend.
 */
export function adviseNextLevelUps(state, snapshot = null, { horizonLevels = 3, objective = 'damage' } = {}) {
  const baseEval = evaluateBuild(state, snapshot);

  // Over-budget SP or Mastery guard (e.g. player lowered level below spent points)
  if (baseEval.sp.left < 0 || baseEval.sp.masteryLeft < 0) {
    const overSp = baseEval.sp.left < 0;
    return {
      mode: 'next',
      objective,
      feasible: false,
      verdict: 'SAVE_SP',
      waitLevels: 0,
      recommendedSkill: null,
      recommendedToLevel: 0,
      badge: overSp
        ? `OVER SP BUDGET (${baseEval.sp.left} SP)`
        : `OVER MASTERY BUDGET (${baseEval.sp.masteryLeft})`,
      title: overSp
        ? `Currently ${Math.abs(baseEval.sp.left)} SP over the Lv.${state.level} budget (${baseEval.sp.used}/${baseEval.sp.budget})`
        : `Currently ${Math.abs(baseEval.sp.masteryLeft)} Mastery point(s) over budget (${baseEval.sp.masteryUsed}/${baseEval.sp.masteryBudget})`,
      body: 'Raise Player Level, lower locked skill/mastery levels, or run Max Damage / Max Profit to trim down to a legal budget.',
      proposedState: cloneState(state),
      baseEval,
      proposedEval: baseEval,
      milestones: [],
      skillHeatmap: {},
      chips: [],
    };
  }

  const spNow = baseEval.sp.left;
  const spPerLevel = state.level < 50 ? 4 : 0;
  const maxFutureSpGain = Math.max(0, Math.min(50, state.level + horizonLevels) - state.level) * 4;
  const minNet = Number(state.settings?.minNetPerDay) || 0;
  const minDmgRaw = getMinDmgRaw(state.settings);

  const rawDeltas = [];
  let hasUnlockedNonMax = false;
  for (const def of SKILL_DEFS) {
    const lvl = state.skills[def.id] || 0;
    const maxLvl = getMaxForSkill(state, snapshot, def.id);
    if (lvl >= maxLvl || isSkillLocked(state, def.id)) {
      rawDeltas.push({ id: def.id, cost: 0, gain: 0, eff: 0, dDmg: 0, dNet: 0, nextNet: baseEval.kpis.netPerDay, locked: isSkillLocked(state, def.id) });
      continue;
    }
    hasUnlockedNonMax = true;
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
    // Deduplicate redundant post-Lv.50 chips when budget stops increasing
    if (w > 0 && budget === milestones[milestones.length - 1].budget) break;
    const plan = w === 0 ? immediatePlan : findBestUpgradeForBudget(state, snapshot, budget, objective);
    milestones.push({ waitLevels: w, level: levelAtW, budget, plan });
  }

  const bestSingleFuture = rawDeltas
    .filter((x) => !x.locked && x.cost > spNow && x.cost <= spNow + maxFutureSpGain && x.gain > 0)
    .sort((a, b) => b.eff - a.eff)[0] || null;

  const bestNow = rawDeltas
    .filter((x) => !x.locked && x.cost <= spNow && x.gain > 0)
    .sort((a, b) => b.eff - a.eff)[0] || null;

  const waitLevelsNeeded = bestSingleFuture && spPerLevel > 0
    ? Math.ceil((bestSingleFuture.cost - spNow) / spPerLevel)
    : 0;

  // Compute safe surplus spend that will NOT delay bestSingleFuture by even 1 level
  const surplusSp = bestSingleFuture
    ? Math.max(0, spNow + waitLevelsNeeded * spPerLevel - bestSingleFuture.cost)
    : spNow;
  const delaysFuture = Boolean(
    bestSingleFuture && (!bestNow || spNow - immediatePlan.spent + waitLevelsNeeded * spPerLevel < bestSingleFuture.cost)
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

  const makeChips = (highlightWait) =>
    milestones.slice(0, 4).map((m) => {
      const deltaText = objective === 'profit' ? fmtC(m.plan.totalNetDelta) : fmtK(m.plan.totalDmgDelta);
      return {
        label: m.waitLevels === 0 ? `NOW (Lv.${m.level} · ${m.budget} SP)` : `LV.${m.level} (+${m.waitLevels} · ${m.budget} SP)`,
        value: m.plan.picks.length ? `${summarizePicks(m.plan.picks)} (${deltaText})` : 'Save SP',
        highlight: m.waitLevels === highlightWait,
      };
    });

  if (shouldSave) {
    // Check if there is non-delaying surplus SP the player can safely spend right now
    const surplusPlan = surplusSp > 0 ? findBestUpgradeForBudget(state, snapshot, surplusSp, objective) : null;
    const surplusNote = surplusPlan && surplusPlan.picks.length > 0
      ? ` You can safely spend ${surplusPlan.spent} surplus SP now on ${summarizePicks(surplusPlan.picks)} without delaying it.`
      : '';
    const netWarn = objective === 'damage' && bestSingleFuture.nextNet < minNet
      ? ` Note: projected Net ${fmtC(bestSingleFuture.nextNet)}/d falls below your ${fmtC(minNet)}/d floor.`
      : '';
    return {
      mode: 'next',
      objective,
      feasible: (objective === 'profit' || bestSingleFuture.nextNet + 1e-6 >= minNet),
      verdict: 'SAVE_SP',
      waitLevels: waitLevelsNeeded,
      recommendedSkill: bestSingleFuture.id,
      recommendedToLevel: bestSingleFuture.to,
      badge: `HOLD ${spNow - (surplusPlan?.spent || 0)} SP · WAIT ${waitLevelsNeeded} LVL`,
      title: `Save for Lv.${Math.min(50, state.level + waitLevelsNeeded)} ${bestSingleFuture.name} ${bestSingleFuture.from}→${bestSingleFuture.to}`,
      body: (bestNow
        ? `Spending now on ${bestNow.name} ${bestNow.from}→${bestNow.to} yields ${fmtGain(bestNow)}/d (${fmtEff(bestNow.eff)}). Waiting ${waitLevelsNeeded} level(s) for ${bestSingleFuture.name} yields ${fmtGain(bestSingleFuture)}/d (${fmtEff(bestSingleFuture.eff)} — ${(bestSingleFuture.eff / bestNow.eff).toFixed(2)}× better per SP).`
        : `You currently have ${spNow} unspent SP. Holding until Lv.${Math.min(50, state.level + waitLevelsNeeded)} unlocks ${bestSingleFuture.name} ${bestSingleFuture.from}→${bestSingleFuture.to} (${fmtGain(bestSingleFuture)}/d).`) + surplusNote + netWarn,
      proposedState: cloneState(state),
      baseEval,
      proposedEval: baseEval,
      milestones,
      skillHeatmap,
      chips: makeChips(waitLevelsNeeded),
    };
  }

  if (bestNow) {
    const prop = cloneState(immediatePlan.state);
    const propEval = immediatePlan.ev;
    const summary = summarizePicks(immediatePlan.picks);
    const netWarn = objective === 'damage' && propEval.kpis.netPerDay < minNet
      ? ` Note: projected Net ${fmtC(propEval.kpis.netPerDay)}/d falls below your ${fmtC(minNet)}/d floor.`
      : '';
    const dmgWarn = propEval.kpis.damagePerDay + 1e-6 < minDmgRaw
      ? ` Note: Damage ${propEval.kpis.damageK.toFixed(0)}K/d is below your ${Math.round(minDmgRaw / 1000)}K/d target.`
      : '';
    return {
      mode: 'next',
      objective,
      feasible: (objective === 'profit' || propEval.kpis.netPerDay + 1e-6 >= minNet) && propEval.kpis.damagePerDay + 1e-6 >= minDmgRaw,
      verdict: 'SPEND_NOW',
      waitLevels: 0,
      recommendedSkill: bestNow.id,
      recommendedToLevel: bestNow.to,
      badge: `SPEND NOW · ${immediatePlan.spent} SP`,
      title: `Spend ${immediatePlan.spent} SP now on ${summary}`,
      body: `No upcoming breakpoint in the next ${horizonLevels} levels beats the Δ/SP of upgrading ${bestNow.name} today (${fmtEff(bestNow.eff)}).${netWarn}${dmgWarn}`,
      proposedState: prop,
      baseEval,
      proposedEval: propEval,
      milestones,
      skillHeatmap,
      chips: makeChips(0),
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
      body: 'WarEra caps skill points at Lv.50 (200 SP). Use Max Damage / Max Profit to re-spec existing SP and Mastery points.',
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
    badge: hasUnlockedNonMax ? 'NO IMPROVING UPGRADE' : 'MAXED OR LOCKED',
    title: hasUnlockedNonMax
      ? `No unlocked skill improves ${objective === 'profit' ? 'Net/day' : 'Damage/day'} right now`
      : 'No unlocked skill upgrades available right now',
    body: hasUnlockedNonMax
      ? `Switch objective to ${objective === 'profit' ? 'Dmg' : 'Profit'}, unlock more skills, or run Max Damage / Max Profit.`
      : 'All skills are either locked or at maximum level for your current settings.',
    proposedState: cloneState(state),
    baseEval,
    proposedEval: baseEval,
    milestones,
    skillHeatmap,
    chips: [],
  };
}
