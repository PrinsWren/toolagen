/**
 * Toolagen — Skill & Build Optimizer Solver Engine (v1.0.87-dev)
 *
 * Exact-decomposed global discrete optimizer with strict WarEra legality:
 * - Weapon + Ammo rule: none/knife => 'none'; firearms => lightAmmo/ammo/heavyAmmo ONLY.
 * - Strict SP & Mastery budgets (never returns over-budget builds as feasible).
 * - Full dual constraints: minNetPerDay AND minDamagePerDay.
 * - Exact Economy DP: enumerates all legal (ENG, PROD, COMP, MGMT) combos (<1ms)
 *   sharing computeEcoBreakdown() directly with engine.js (zero drift).
 * - Exact Combat Decomposition: for any objective A*Damage + B*Net (covering both
 *   Max Profit and Max Damage Lagrangians), factors (ATK, CRIT, CDMG), (PREC, LOOT,
 *   gloves), (ARM, DOD, chest, pants, boots), and (HP, HUN, food) with exact
 *   (1 - dodge) wear cancellation and Pareto dominance pruning.
 * - Eco-DP-coupled Guided Simulated Annealing + strict polish closes discrete
 *   duality gaps on hard constraints and optimizes Mastery points (Lv.51+).
 *
 * Public API:
 * 1. adviseNextLevelUps()  — Spend Now vs. Save SP (+1..+3 levels, Lv.50 cap, partial surplus)
 * 2. solveGearOnly()       — Fixed skills, best legal weapon/ammo/armor/food/pill
 * 3. solveMaxDamage()      — Exact Lagrangian DP grid + binary search + Eco-DP Guided SA
 * 4. solveMaxProfit()      — Provably global DP (+ battle-loot branches / minDamage / SA)
 * 5. computeParetoStrip()  — Adaptive monotonic 4-point Damage-vs-Net frontier strip
 */

import {
  SKILL_DEFS,
  GEAR_CATALOG,
  ARMOR_SLOTS,
  LEGAL_FIREARM_AMMO,
  SCRAPS_AT_0,
  cloneState,
  evaluateBuild,
  computeEcoBreakdown,
  getSkillDef,
  masteryBonusFor,
  getGearItem,
  getScrapPrice,
  resolveItemPrice,
  resolveGearStat,
  isSkillLocked,
  isGearLocked,
  normalizeGearAmmo,
  skillUpgradeCost,
} from './engine.js?v=1.0.87-dev';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// Boots first: Dodge reduces non-dodged wear across all 5 armor slots.
const ARMOR_OPT_ORDER = ['boots', 'chest', 'pants', 'gloves', 'helmet'];
const ALL_WEAPON_IDS = ['none', 'knife', 'gun', 'rifle', 'sniper', 'tank', 'jet'];
const ECO_SKILL_IDS = ['energy', 'production', 'companies', 'management'];
const COMBAT_SKILL_IDS = ['attack', 'precision', 'criticalChance', 'criticalDamages', 'armor', 'dodge', 'health', 'lootChance', 'hunger'];
const SP_COST = [0, 1, 3, 6, 10, 15, 21, 28, 36, 45, 55];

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

function getAllowedLevels(state, snapshot, id) {
  const def = getSkillDef(id, snapshot);
  const cur = clamp(Math.round(Number(state.skills?.[id]) || 0), 0, def.maxLvl);
  if (isSkillLocked(state, id)) return [cur];
  const maxLvl = getMaxForSkill(state, snapshot, id);
  const out = [];
  for (let l = 0; l <= maxLvl; l++) out.push(l);
  return out;
}

function getLegalGearIds(state, slot) {
  if (isGearLocked(state, slot)) return [state.gear[slot]];
  return GEAR_CATALOG[slot].map((it) => it.id);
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

function spCostOf(lvl) {
  const n = Math.max(0, Math.min(10, Math.round(Number(lvl) || 0)));
  return SP_COST[n];
}

function spUsedForSkills(skills) {
  let sum = 0;
  for (let i = 0; i < SKILL_DEFS.length; i++) {
    sum += spCostOf(skills[SKILL_DEFS[i].id]);
  }
  return sum;
}

function spUsedForCombat(skills) {
  let sum = 0;
  for (let i = 0; i < COMBAT_SKILL_IDS.length; i++) {
    sum += spCostOf(skills[COMBAT_SKILL_IDS[i]]);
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

  return (ev) => {
    const spDef = Math.max(0, -ev.sp.left) + Math.max(0, -ev.sp.masteryLeft);
    const netDef = Math.max(0, minNet - ev.kpis.netPerDay);
    const dmgDef = Math.max(0, minDmgRaw - ev.kpis.damagePerDay);
    if (spDef === 0 && netDef <= 1e-6 && dmgDef <= 1e-6) {
      return 1e12 + ev.kpis.damagePerDay + ev.kpis.netPerDay * 1e-3;
    }
    return -1e12 - spDef * 1e9 - netDef * 1e5 - dmgDef * 5 + ev.kpis.damagePerDay * 1e-3 + ev.kpis.netPerDay * 1e-2;
  };
}

function getOrderedUnlockedArmor(state) {
  return ARMOR_OPT_ORDER.filter((slot) => !isGearLocked(state, slot));
}

// =====================================================================
// EXACT ECONOMY DP (100% parity with engine.js computeEcoBreakdown)
// =====================================================================

function buildExactEcoTable(state, snapshot, spBudget) {
  const s = state.settings || {};
  const offsets = s.strategicBonus !== false ? (snapshot?.liveSkillOffsets || {}) : {};
  const rawHrs = Number(s.activeHours);
  const activeHours = clamp(s.activeHours !== '' && s.activeHours != null && Number.isFinite(rawHrs) ? rawHrs : 24, 8, 24);
  const mastery = state.mastery || {};

  const engLvls = getAllowedLevels(state, snapshot, 'energy');
  const prodLvls = getAllowedLevels(state, snapshot, 'production');
  const compLvls = getAllowedLevels(state, snapshot, 'companies');
  const mgmtLvls = getAllowedLevels(state, snapshot, 'management');

  const maxEcoSp = Math.max(0, spBudget);
  const bySp = new Array(maxEcoSp + 1).fill(null);

  // Cache companies income by (companiesLvl, mgmtLvl) to avoid redundant company sorts
  const compProbeSkills = { energy: engLvls[0], production: prodLvls[0], companies: 0, management: 0 };
  const selfProbeCache = new Map();
  const compCache = new Map();

  // Compute baseline energy/prod income once per (eng, prod) using zeroed company/mgmt? Wait:
  // autoEnergyReserve depends on companiesCount! So cache selfWork per (eng, prod, compLvl)
  const getCompIncome = (cLvl, mLvl) => {
    const key = (cLvl << 5) | mLvl;
    let val = compCache.get(key);
    if (val === undefined) {
      compProbeSkills.companies = cLvl;
      compProbeSkills.management = mLvl;
      const eco = computeEcoBreakdown({ skills: compProbeSkills, mastery, settings: s, snapshot, offsets, activeHours });
      val = eco.companiesIncome + eco.missionsIncome + eco.leaguesIncome;
      compCache.set(key, val);
    }
    return val;
  };

  const getSelfWork = (eLvl, pLvl, cLvl) => {
    const key = (eLvl << 10) | (pLvl << 5) | cLvl;
    let val = selfProbeCache.get(key);
    if (val === undefined) {
      const eco = computeEcoBreakdown({
        skills: { energy: eLvl, production: pLvl, companies: cLvl, management: mgmtLvls[0] },
        mastery,
        settings: s,
        snapshot,
        offsets,
        activeHours,
      });
      val = eco.selfWorkIncome;
      selfProbeCache.set(key, val);
    }
    return val;
  };

  for (let ei = 0; ei < engLvls.length; ei++) {
    const eLvl = engLvls[ei];
    const spE = spCostOf(eLvl);
    if (spE > maxEcoSp) continue;
    for (let pi = 0; pi < prodLvls.length; pi++) {
      const pLvl = prodLvls[pi];
      const spEP = spE + spCostOf(pLvl);
      if (spEP > maxEcoSp) continue;
      for (let ci = 0; ci < compLvls.length; ci++) {
        const cLvl = compLvls[ci];
        const spEPC = spEP + spCostOf(cLvl);
        if (spEPC > maxEcoSp) continue;
        const selfWork = getSelfWork(eLvl, pLvl, cLvl);
        for (let mi = 0; mi < mgmtLvls.length; mi++) {
          const mLvl = mgmtLvls[mi];
          const sp = spEPC + spCostOf(mLvl);
          if (sp > maxEcoSp) continue;
          const inc = selfWork + getCompIncome(cLvl, mLvl);
          const cur = bySp[sp];
          if (!cur || inc > cur.income + 1e-9) {
            bySp[sp] = {
              income: inc,
              energy: eLvl,
              production: pLvl,
              companies: cLvl,
              management: mLvl,
              spUsed: sp,
            };
          }
        }
      }
    }
  }

  // Prefix max: bySp[s] = best eco build using <= s SP
  for (let sp = 1; sp <= maxEcoSp; sp++) {
    const prev = bySp[sp - 1];
    const cur = bySp[sp];
    if (prev && (!cur || prev.income > cur.income + 1e-9)) {
      bySp[sp] = prev;
    }
  }

  const allEcoLocked = ECO_SKILL_IDS.every((id) => isSkillLocked(state, id));
  return {
    bySp,
    maxEcoSp,
    allEcoLocked,
    bestForSp(maxSp) {
      const idx = Math.floor(maxSp);
      if (idx < 0) return null;
      return bySp[Math.min(idx, maxEcoSp)];
    },
  };
}

function applyExactEco(s, ecoTable, spBudget) {
  if (!ecoTable || ecoTable.allEcoLocked) return false;
  const rem = spBudget - spUsedForCombat(s.skills);
  const best = ecoTable.bestForSp(rem);
  if (!best) return false;
  s.skills.energy = best.energy;
  s.skills.production = best.production;
  s.skills.companies = best.companies;
  s.skills.management = best.management;
  return true;
}

// =====================================================================
// EXACT COMBAT DECOMPOSITION CONTEXT & LAGRANGIAN DP
// =====================================================================

function buildCombatSearchContext(state, snapshot, spBudget) {
  const s = state.settings || {};
  const offsets = s.strategicBonus !== false ? (snapshot?.liveSkillOffsets || {}) : {};
  const mastery = state.mastery || {};
  const statBaseOf = (id) => {
    const def = getSkillDef(id, snapshot);
    const off = Number.isFinite(Number(offsets[id])) ? Number(offsets[id]) : 0;
    const ms = clamp(Math.round(Number(mastery[id]) || 0), 0, 10);
    return { base: def.base + masteryBonusFor(def, ms) + off, perLvl: def.perLvl };
  };

  const statBases = {};
  for (const id of COMBAT_SKILL_IDS) statBases[id] = statBaseOf(id);

  const allowed = {};
  for (const id of COMBAT_SKILL_IDS) allowed[id] = getAllowedLevels(state, snapshot, id);

  const useAvgFor = (slot) => Boolean(state.gearUseMarketAvg) && !isGearLocked(state, slot);
  const scrapPrice = getScrapPrice(snapshot);
  const includeScrap = s.includeScrap !== false;
  const includeCases = s.includeCases !== false;

  const case1ScrapFloor = 14.6712 * scrapPrice;
  const liveCase1 = Number(snapshot?.prices?.case1);
  const liveCase2 = Number(snapshot?.prices?.case2);
  const rawCase1 = Number.isFinite(liveCase1) && liveCase1 > 0
    ? liveCase1
    : (Number(snapshot?.caseEv) > 0 ? Number(snapshot.caseEv) : 3.8);
  const caseEv = Math.max(rawCase1, case1ScrapFloor);
  const eliteCaseEv = Number.isFinite(liveCase2) && liveCase2 > 0
    ? liveCase2
    : (Number(snapshot?.eliteCaseEv) > 0 ? Number(snapshot.eliteCaseEv) : 35.0);
  const blendedCaseEv = includeCases ? (caseEv + eliteCaseEv * 0.01) : 0;

  const rawHrs = Number(s.activeHours);
  const activeHours = clamp(s.activeHours !== '' && s.activeHours != null && Number.isFinite(rawHrs) ? rawHrs : 24, 8, 24);
  const rawTicks = activeHours / 10;
  const muHelpHp = clamp(Number(s.muHelpHp) || 0, 0, 40);

  const milRankBonusPct = Math.max(0, Number(s.militaryRankBonusPct) || 0);
  const battleBonusPct = Number(s.battleBonusPct) || 0;
  const extraBonusPct = s.tournamentBonus ? 12 : 0;
  const bonusMult = (1 + milRankBonusPct / 100) * Math.max(0.1, 1 + (battleBonusPct + extraBonusPct) / 100);
  const bountyPer1M = Math.max(0, Number(s.bountyPer1M) || 0);

  const gearNetWear = (slot, id) => {
    const item = getGearItem(slot, id);
    if (!item || item.id === 'none') return 0;
    const price = resolveItemPrice(slot, item, snapshot);
    const refund = includeScrap ? (SCRAPS_AT_0[item.rarity] || 2) * scrapPrice : 0;
    return (price - refund) / 100;
  };

  const gearStat = (slot, id) => {
    const item = getGearItem(slot, id);
    return resolveGearStat(slot, item, snapshot, { useMarketAvg: useAvgFor(slot) });
  };

  const chestIds = getLegalGearIds(state, 'chest');
  const pantsIds = getLegalGearIds(state, 'pants');
  const glovesIds = getLegalGearIds(state, 'gloves');
  const bootsIds = getLegalGearIds(state, 'boots');
  const helmetIds = getLegalGearIds(state, 'helmet');
  const foodIds = getLegalGearIds(state, 'food');
  const pillIds = getLegalGearIds(state, 'pill');
  const weaponAmmoPairs = getLegalWeaponAmmoPairs(state);

  // 1. Armor (chest + pants + armor skill) -> Pareto-pruned per (armLvl, armEff)
  const armMap = new Map();
  for (let ai = 0; ai < allowed.armor.length; ai++) {
    const aLvl = allowed.armor[ai];
    const spA = spCostOf(aLvl);
    if (spA > spBudget) continue;
    const aSkill = statBases.armor.base + aLvl * statBases.armor.perLvl;
    for (let ci = 0; ci < chestIds.length; ci++) {
      const cId = chestIds[ci];
      const cVal = gearStat('chest', cId).value;
      const cNw = gearNetWear('chest', cId);
      for (let pi = 0; pi < pantsIds.length; pi++) {
        const pId = pantsIds[pi];
        const pVal = gearStat('pants', pId).value;
        const pNw = gearNetWear('pants', pId);
        const raw = Math.max(0, aSkill + cVal + pVal);
        const eff = Math.round(Math.min(90, (100 * raw) / (raw + 40)));
        const nw = cNw + pNw;
        const key = (aLvl << 8) | eff;
        const prev = armMap.get(key);
        if (!prev || nw < prev.nw - 1e-12) {
          armMap.set(key, { sp: spA, aLvl, eff, hpCost: Math.max(1, 10 * (1 - eff / 100)), nw, cId, pId });
        }
      }
    }
  }
  const armOpts = [];
  for (const aLvl of allowed.armor) {
    const group = [];
    for (const v of armMap.values()) if (v.aLvl === aLvl) group.push(v);
    group.sort((x, y) => y.eff - x.eff || x.nw - y.nw);
    let minNw = Infinity;
    for (let i = 0; i < group.length; i++) {
      if (group[i].nw < minNw - 1e-12) {
        minNw = group[i].nw;
        armOpts.push(group[i]);
      }
    }
  }

  // 2. Dodge (boots + dodge skill) -> Pareto-pruned per (dodLvl, dodEff)
  const dodMap = new Map();
  for (let di = 0; di < allowed.dodge.length; di++) {
    const dLvl = allowed.dodge[di];
    const spD = spCostOf(dLvl);
    if (spD > spBudget) continue;
    const dSkill = statBases.dodge.base + dLvl * statBases.dodge.perLvl;
    for (let bi = 0; bi < bootsIds.length; bi++) {
      const bId = bootsIds[bi];
      const bVal = gearStat('boots', bId).value;
      const bNw = gearNetWear('boots', bId);
      const raw = Math.max(0, dSkill + bVal);
      const eff = Math.round(Math.min(90, (100 * raw) / (raw + 40)));
      const key = (dLvl << 8) | eff;
      const prev = dodMap.get(key);
      if (!prev || bNw < prev.nw - 1e-12) {
        dodMap.set(key, { sp: spD, dLvl, eff, nw: bNw, bId });
      }
    }
  }
  const dodOpts = [];
  for (const dLvl of allowed.dodge) {
    const group = [];
    for (const v of dodMap.values()) if (v.dLvl === dLvl) group.push(v);
    group.sort((x, y) => y.eff - x.eff || x.nw - y.nw);
    let minNw = Infinity;
    for (let i = 0; i < group.length; i++) {
      if (group[i].nw < minNw - 1e-12) {
        minNw = group[i].nw;
        dodOpts.push(group[i]);
      }
    }
  }

  // 3. Combined (arm, dod) grouped by (sp_da, hpCost), Pareto-pruned on (invHpPerHit, -wearPerHp)
  const daBuckets = new Map();
  const maxDaSp = Math.min(110, spBudget);
  let daBestInvBySp = new Array(maxDaSp + 1).fill(null);

  for (let i = 0; i < armOpts.length; i++) {
    const a = armOpts[i];
    for (let j = 0; j < dodOpts.length; j++) {
      const d = dodOpts[j];
      const sp = a.sp + d.sp;
      if (sp > maxDaSp) continue;
      const hpPerHit = Math.max(0.1, a.hpCost * (1 - d.eff / 100));
      const invHph = 1 / hpPerHit;
      const wph = (a.nw + d.nw) / a.hpCost;
      const hcKey = Math.round(a.hpCost * 100);
      const bKey = (sp << 12) | hcKey;
      let list = daBuckets.get(bKey);
      if (!list) {
        list = [];
        daBuckets.set(bKey, list);
      }
      list.push({ sp, aLvl: a.aLvl, dLvl: d.dLvl, hpCost: a.hpCost, invHph, wph, cId: a.cId, pId: a.pId, bId: d.bId });
      if (!daBestInvBySp[sp] || invHph > daBestInvBySp[sp].invHph + 1e-12) {
        daBestInvBySp[sp] = { sp, aLvl: a.aLvl, dLvl: d.dLvl, hpCost: a.hpCost, invHph, wph, cId: a.cId, pId: a.pId, bId: d.bId };
      }
    }
  }

  // Prefix-max for pure-damage (wear = 0)
  for (let sp = 1; sp <= maxDaSp; sp++) {
    if (daBestInvBySp[sp - 1] && (!daBestInvBySp[sp] || daBestInvBySp[sp - 1].invHph > daBestInvBySp[sp].invHph + 1e-12)) {
      daBestInvBySp[sp] = daBestInvBySp[sp - 1];
    }
  }

  const daByHc = new Map();
  for (const [bKey, list] of daBuckets.entries()) {
    list.sort((x, y) => y.invHph - x.invHph || x.wph - y.wph);
    const hcKey = bKey & 0xfff;
    let hcList = daByHc.get(hcKey);
    if (!hcList) {
      hcList = [];
      daByHc.set(hcKey, hcList);
    }
    let minW = Infinity;
    for (let i = 0; i < list.length; i++) {
      if (list[i].wph < minW - 1e-12) {
        minW = list[i].wph;
        hcList.push(list[i]);
      }
    }
  }

  // Cross-SP dominance prune inside each hpCost bucket: drop b if exists a with a.sp<=b.sp, a.invHph>=b.invHph, a.wph<=b.wph
  const daPerHc = [];
  for (const hcList of daByHc.values()) {
    hcList.sort((x, y) => x.sp - y.sp || y.invHph - x.invHph || x.wph - y.wph);
    const kept = [];
    for (let i = 0; i < hcList.length; i++) {
      const cand = hcList[i];
      let dom = false;
      for (let j = 0; j < kept.length; j++) {
        const k = kept[j];
        if (k.sp <= cand.sp && k.invHph >= cand.invHph - 1e-12 && k.wph <= cand.wph + 1e-12) {
          dom = true;
          break;
        }
      }
      if (!dom) {
        kept.push(cand);
        daPerHc.push(cand);
      }
    }
  }

  // Exact 4D cross-(hpCost, sp) dominance prune:
  // a dominates b for ALL plHv >= 0 and ALL glNw >= 0 iff:
  // a.sp <= b.sp, a.hpCost >= b.hpCost, a.invHph >= b.invHph, a.wph <= b.wph
  daPerHc.sort((x, y) => x.sp - y.sp || y.hpCost - x.hpCost || y.invHph - x.invHph || x.wph - y.wph);
  const daFlat = [];
  for (let i = 0; i < daPerHc.length; i++) {
    const cand = daPerHc[i];
    let dom = false;
    for (let j = 0; j < daFlat.length; j++) {
      const k = daFlat[j];
      if (k.sp > cand.sp) break;
      if (k.hpCost >= cand.hpCost - 1e-9 && k.invHph >= cand.invHph - 1e-12 && k.wph <= cand.wph + 1e-12) {
        dom = true;
        break;
      }
    }
    if (!dom) daFlat.push(cand);
  }

  // Exact convex-hull upper envelope helper cached by armorSlotNw ONLY (independent of netWeight > 0!):
  // Each da j defines line L_j(x) = da.invHph * x - (da.wph + armorSlotNw / da.hpCost), where x = hv / netWeight.
  // Any da not on the upper envelope of lines at sp' <= sp_da can NEVER be optimal for ANY hv!
  const daEnvCache = new Map();
  const getDaEnv = (armorSlotNw) => {
    const key = armorSlotNw.toFixed(5);
    let env = daEnvCache.get(key);
    if (env) return env;

    const n = daFlat.length;
    const effLines = new Array(n);
    for (let i = 0; i < n; i++) {
      const d = daFlat[i];
      effLines[i] = { d, sp: d.sp, m: d.invHph, c: -(d.wph + armorSlotNw / d.hpCost) };
    }
    // Sort by slope asc, then intercept desc (standard upper-envelope monotone chain)
    effLines.sort((a, b) => a.m - b.m || b.c - a.c || a.sp - b.sp);

    // Build exact per-sp upper envelope ONLY at distinct sp values (usually ~15-35 values)
    // Actually simpler & exact: keep line L only if it is strictly NOT dominated on upper envelope
    // over hv in [-1e2, +1e9] by earlier-or-equal SP lines!
    const kept = [];
    const seenSps = new Set();
    for (let i = 0; i < n; i++) seenSps.add(effLines[i].sp);
    const spList = Array.from(seenSps).sort((a, b) => a - b);
    const inEnv = new Set();

    // Incremental check per sp level (upper envelope of <= sp lines)
    for (let si = 0; si < spList.length; si++) {
      const spLim = spList[si];
      const hull = []; // lines in increasing slope m, intersections x increasing
      const xs = [];
      for (let i = 0; i < n; i++) {
        const ln = effLines[i];
        if (ln.sp > spLim) continue;
        if (hull.length > 0 && Math.abs(hull[hull.length - 1].m - ln.m) < 1e-12) {
          if (ln.c <= hull[hull.length - 1].c + 1e-12) continue;
          hull.pop();
          if (xs.length > 0) xs.pop();
        }
        while (hull.length >= 2) {
          const prev = hull[hull.length - 1];
          const xNew = (prev.c - ln.c) / (ln.m - prev.m);
          if (xNew <= xs[xs.length - 1] + 1e-12) {
            hull.pop();
            xs.pop();
          } else {
            break;
          }
        }
        if (hull.length > 0) {
          const prev = hull[hull.length - 1];
          xs.push((prev.c - ln.c) / (ln.m - prev.m));
        }
        hull.push(ln);
      }
      for (let hi = 0; hi < hull.length; hi++) {
        // Only tag lines that actually belong to this spLim (avoid re-adding older lines at larger sp)
        if (hull[hi].sp === spLim) inEnv.add(hull[hi]);
      }
    }

    env = [];
    for (const ln of inEnv) env.push(ln.d);
    env.sort((a, b) => a.sp - b.sp || b.invHph - a.invHph);
    daEnvCache.set(key, env);
    return env;
  };

  // 4. Precision + Gloves options
  const precOpts = [];
  const glWearList = [];
  const glWearIdx = new Map();
  for (let pi = 0; pi < allowed.precision.length; pi++) {
    const pLvl = allowed.precision[pi];
    const spP = spCostOf(pLvl);
    if (spP > spBudget) continue;
    const pSkill = statBases.precision.base + pLvl * statBases.precision.perLvl;
    for (let gi = 0; gi < glovesIds.length; gi++) {
      const gId = glovesIds[gi];
      const gVal = gearStat('gloves', gId).value;
      const nw = gearNetWear('gloves', gId);
      const nwKey = nw.toFixed(6);
      let wIdx = glWearIdx.get(nwKey);
      if (wIdx === undefined) {
        wIdx = glWearList.length;
        glWearIdx.set(nwKey, wIdx);
        glWearList.push(nw);
      }
      const precRaw = pSkill + gVal;
      const p = clamp(precRaw, 0, 100) / 100;
      const overflowAtk = Math.max(0, precRaw - 100) * 4;
      precOpts.push({ sp: spP, pLvl, precRaw, p, overflowAtk, nw, wIdx, gId });
    }
  }

  // 5. Loot options
  const lootOpts = allowed.lootChance.map((lLvl) => ({
    sp: spCostOf(lLvl),
    lLvl,
    pct: Math.max(0, statBases.lootChance.base + lLvl * statBases.lootChance.perLvl) / 100,
  })).filter((x) => x.sp <= spBudget);

  // 6. HP + Hunger + Food Pareto tables per pillId
  const maxHhSp = Math.min(110, spBudget);
  const hhByPill = {};
  for (let k = 0; k < pillIds.length; k++) {
    const pillId = pillIds[k];
    const pill = getGearItem('pill', pillId);
    const effTicks = pill.active ? Math.min(rawTicks, 1.8) : rawTicks;
    const buckets = new Array(maxHhSp + 1);
    for (let i = 0; i <= maxHhSp; i++) buckets[i] = [];
    for (let hi = 0; hi < allowed.health.length; hi++) {
      const hLvl = allowed.health[hi];
      const spH = spCostOf(hLvl);
      if (spH > maxHhSp) continue;
      const hpMax = Math.max(10, statBases.health.base + hLvl * statBases.health.perLvl);
      for (let hui = 0; hui < allowed.hunger.length; hui++) {
        const huLvl = allowed.hunger[hui];
        const spHH = spH + spCostOf(huLvl);
        if (spHH > maxHhSp) continue;
        const hungerCap = Math.max(1, statBases.hunger.base + huLvl * statBases.hunger.perLvl);
        const foodUnits = Math.floor(hungerCap * effTicks + 1e-9);
        const dailyNatural = hpMax * effTicks;
        for (let fi = 0; fi < foodIds.length; fi++) {
          const fId = foodIds[fi];
          const food = getGearItem('food', fId);
          const fPrice = resolveItemPrice('food', food, snapshot);
          const dailyHp = dailyNatural + foodUnits * (hpMax * (food.healPct / 100)) + muHelpHp;
          const foodCost = foodUnits * fPrice;
          buckets[spHH].push({ sp: spHH, dailyHp, foodCost, hLvl, huLvl, fId });
        }
      }
    }
    const flat = [];
    for (let sp = 0; sp <= maxHhSp; sp++) {
      const pts = buckets[sp];
      if (!pts.length) continue;
      pts.sort((x, y) => y.dailyHp - x.dailyHp || x.foodCost - y.foodCost);
      let minFc = Infinity;
      for (let i = 0; i < pts.length; i++) {
        if (pts[i].foodCost < minFc - 1e-12) {
          minFc = pts[i].foodCost;
          flat.push(pts[i]);
        }
      }
    }
    hhByPill[pillId] = flat;
  }

  // 7. Cached exact (attack, crit, cdmg) DPH DP tables (keyed independent of maxSp -> 11x faster!)
  const minDmgSp = spCostOf(allowed.attack[0]) + spCostOf(allowed.criticalChance[0]) + spCostOf(allowed.criticalDamages[0]);
  const fullDphCap = Math.max(minDmgSp, Math.min(165, spBudget));
  const dphCache = new Map();
  const getDphTable = (wId, hId, precRaw) => {
    const key = `${wId}|${hId}|${precRaw.toFixed(2)}`;
    let cached = dphCache.get(key);
    if (cached) return cached;

    const cap = fullDphCap;
    const wStat = gearStat('weapon', wId);
    const hStat = gearStat('helmet', hId);
    const wAtk = wStat.value || 0;
    const wCrit = wStat.critChance || 0;
    const hCdmg = hStat.value || 0;
    const p = clamp(precRaw, 0, 100) / 100;
    const ovAtk = Math.max(0, precRaw - 100) * 4;
    const missTerm = (1 - p) * 0.5;

    const cdCap = Math.min(110, cap);
    const bestCd = new Float64Array(cdCap + 1).fill(-1);
    const bestCdCrit = new Int8Array(cdCap + 1);
    const bestCdCdmg = new Int8Array(cdCap + 1);
    for (let ci = 0; ci < allowed.criticalChance.length; ci++) {
      const cLvl = allowed.criticalChance[ci];
      const spC = spCostOf(cLvl);
      if (spC > cdCap) continue;
      const cRaw = statBases.criticalChance.base + cLvl * statBases.criticalChance.perLvl + wCrit;
      const c = clamp(cRaw, 0, 100) / 100;
      const ovCdmg = Math.max(0, cRaw - 100) * 4;
      for (let di = 0; di < allowed.criticalDamages.length; di++) {
        const dLvl = allowed.criticalDamages[di];
        const sCD = spC + spCostOf(dLvl);
        if (sCD > cdCap) continue;
        const d = Math.max(0, statBases.criticalDamages.base + dLvl * statBases.criticalDamages.perLvl + hCdmg + ovCdmg) / 100;
        const val = missTerm + p * (1 + c * d);
        if (val > bestCd[sCD]) {
          bestCd[sCD] = val;
          bestCdCrit[sCD] = cLvl;
          bestCdCdmg[sCD] = dLvl;
        }
      }
    }
    for (let sCD = 1; sCD <= cdCap; sCD++) {
      if (bestCd[sCD - 1] > bestCd[sCD]) {
        bestCd[sCD] = bestCd[sCD - 1];
        bestCdCrit[sCD] = bestCdCrit[sCD - 1];
        bestCdCdmg[sCD] = bestCdCdmg[sCD - 1];
      }
    }

    const bestDph = new Float64Array(cap + 1).fill(-1);
    const argAtk = new Int8Array(cap + 1);
    const argCrit = new Int8Array(cap + 1);
    const argCdmg = new Int8Array(cap + 1);
    for (let ai = 0; ai < allowed.attack.length; ai++) {
      const aLvl = allowed.attack[ai];
      const spA = spCostOf(aLvl);
      if (spA > cap) continue;
      const aVal = statBases.attack.base + aLvl * statBases.attack.perLvl + wAtk + ovAtk;
      const lim = Math.min(cdCap, cap - spA);
      for (let sCD = 0; sCD <= lim; sCD++) {
        const cdMult = bestCd[sCD];
        if (cdMult < 0) continue;
        const v = aVal * cdMult;
        const idx = spA + sCD;
        if (v > bestDph[idx]) {
          bestDph[idx] = v;
          argAtk[idx] = aLvl;
          argCrit[idx] = bestCdCrit[sCD];
          argCdmg[idx] = bestCdCdmg[sCD];
        }
      }
    }
    // Keep strictly improving Pareto breakpoints only (typed parallel arrays for zero GC)
    const tmpSp = [];
    const tmpDph = [];
    const tmpAtk = [];
    const tmpCrit = [];
    const tmpCdmg = [];
    let bestSoFar = -1;
    for (let idx = 0; idx <= cap; idx++) {
      if (bestDph[idx] > bestSoFar + 1e-9) {
        bestSoFar = bestDph[idx];
        tmpSp.push(idx);
        tmpDph.push(bestSoFar);
        tmpAtk.push(argAtk[idx]);
        tmpCrit.push(argCrit[idx]);
        tmpCdmg.push(argCdmg[idx]);
      }
    }
    cached = {
      len: tmpSp.length,
      sp: Int16Array.from(tmpSp),
      dph: Float64Array.from(tmpDph),
      atk: Int8Array.from(tmpAtk),
      crit: Int8Array.from(tmpCrit),
      cdmg: Int8Array.from(tmpCdmg),
    };
    dphCache.set(key, cached);
    return cached;
  };

  // Precompute legal (weapon, ammo, helmet, pill) metadata
  const gearMeta = {};
  const waInfo = weaponAmmoPairs.map(([wId, aId]) => {
    const weap = getGearItem('weapon', wId);
    const ammo = getGearItem('ammo', weap.usesAmmo ? aId : 'none');
    const weapNw = gearNetWear('weapon', wId);
    const ammoCost = weap.usesAmmo ? resolveItemPrice('ammo', ammo, snapshot) : 0;
    const ammoMult = 1 + (weap.usesAmmo ? ammo.bonusPct : 0) / 100;
    return { wId, aId: ammo.id, weapNw, ammoCost, weapAmmoNet: weapNw + ammoCost, ammoMult };
  });
  const helmetInfo = helmetIds.map((hId) => ({
    hId,
    nw: gearNetWear('helmet', hId),
    cdmg: gearStat('helmet', hId).value || 0,
  }));
  const pillInfo = pillIds.map((pId) => {
    const p = getGearItem('pill', pId);
    return {
      pId,
      active: p.active,
      pillMult: p.active ? 1.60 : 1.0,
      pillCost: p.active ? resolveItemPrice('pill', p, snapshot) : 0,
    };
  });

  // Pure-profit minimum-cost choices (for dmgWeight=0 && linearDmgRev=0 fast path)
  let cheapestWa = waInfo[0];
  for (let i = 1; i < waInfo.length; i++) {
    if (waInfo[i].weapAmmoNet < cheapestWa.weapAmmoNet) cheapestWa = waInfo[i];
  }
  let cheapestHelmet = helmetInfo[0];
  for (let i = 1; i < helmetInfo.length; i++) {
    if (helmetInfo[i].nw < cheapestHelmet.nw) cheapestHelmet = helmetInfo[i];
  }

  gearMeta.waInfo = waInfo;
  gearMeta.helmetInfo = helmetInfo;
  gearMeta.pillInfo = pillInfo;
  gearMeta.cheapestWa = cheapestWa;
  gearMeta.cheapestHelmet = cheapestHelmet;

  return {
    baseState: state,
    snapshot,
    spBudget,
    allowed,
    statBases,
    blendedCaseEv,
    bonusMult,
    bountyPer1M,
    daFlat,
    getDaEnv,
    daBestInvBySp,
    precOpts,
    glWearList,
    lootOpts,
    hhByPill,
    getDphTable,
    gearMeta,
    minDmgSp,
    minAtkLvl: allowed.attack[0],
    minCritLvl: allowed.criticalChance[0],
    minCdmgLvl: allowed.criticalDamages[0],
    linearLootDefault: s.autoLootEv !== false
      ? (Number(snapshot?.battleLootPer1M) > 0 ? Number(snapshot.battleLootPer1M) : (Number(snapshot?.autoLootPer1M) > 0 ? Number(snapshot.autoLootPer1M) : 110))
      : Math.max(0, Number(s.customLootPer1M) || 0),
    hasDailyLootBase: false,
    dailyLootBase: 0,
  };
}

/**
 * Exact unified Lagrangian DP solver:
 * Maximizes (dmgWeight * Damage + netWeight * Net) globally over all 13 skills
 * and all 9 gear slots (respecting every skill & gear lock).
 */
function solveExactLagrangian(ctx, ecoTable, dmgWeight, netWeight, {
  linearLootOverride = null,
  fast = false,
  topHelmetsOnly = false,
  weaponFilter = null,
} = {}) {
  const spBudget = ctx.spBudget;
  const linearLoot = linearLootOverride !== null ? linearLootOverride : ctx.linearLootDefault;
  const linearDmgRev = (ctx.bountyPer1M + linearLoot) / 1_000_000;
  const cDmg = dmgWeight + netWeight * linearDmgRev;
  const pureDamageMode = netWeight === 0 && dmgWeight > 0;
  const pureNoDmgMode = cDmg === 0;

  let bestScore = -Infinity;
  let bestCfg = null;

  // Helper: evaluate (pldFlat x da x hh x eco) for one (wa, helm, pill)
  const evalCombo = (wa, helm, pill, mult, weapAmmoNet, helmNw, pldBuckets) => {
    // 1. Prune each pldBuckets[sp] to Pareto frontier of (hitVal, -glNw),
    //    AND cross-SP dominance prune (pl1.sp<=pl2.sp && pl1.hv>=pl2.hv && pl1.glNw<=pl2.glNw)!
    const rawPld = [];
    if (pureDamageMode) {
      for (let sp = 0; sp <= spBudget; sp++) {
        const list = pldBuckets[sp];
        if (!list || !list.length) continue;
        let top = list[0];
        for (let i = 1; i < list.length; i++) if (list[i].hv > top.hv) top = list[i];
        rawPld.push(top);
      }
    } else {
      for (let sp = 0; sp <= spBudget; sp++) {
        const list = pldBuckets[sp];
        if (!list || !list.length) continue;
        list.sort((x, y) => y.hv - x.hv || x.glNw - y.glNw);
        let minGl = Infinity;
        for (let i = 0; i < list.length; i++) {
          if (list[i].glNw < minGl - 1e-12) {
            minGl = list[i].glNw;
            rawPld.push(list[i]);
          }
        }
      }
    }
    if (!rawPld.length) return;

    // Cross-SP exact dominance prune on rawPld (collapses ~1,200 down to ~20-60!)
    const pldFlat = [];
    if (pureDamageMode) {
      let bestHv = -Infinity;
      for (let i = 0; i < rawPld.length; i++) {
        if (rawPld[i].hv > bestHv + 1e-12) {
          bestHv = rawPld[i].hv;
          pldFlat.push(rawPld[i]);
        }
      }
    } else {
      for (let i = 0; i < rawPld.length; i++) {
        const cand = rawPld[i];
        let dom = false;
        for (let j = 0; j < pldFlat.length; j++) {
          const k = pldFlat[j];
          if (k.hv >= cand.hv - 1e-12 && k.glNw <= cand.glNw + 1e-12) {
            dom = true;
            break;
          }
        }
        if (!dom) pldFlat.push(cand);
      }
    }

    // 2. Combine with exact convex-hull da envelope -> bestVph[s1] (prefix-max!)
    const bestVph = new Float64Array(spBudget + 1).fill(-1e30);
    const bestVphCfg = new Array(spBudget + 1).fill(null);

    if (pureDamageMode) {
      const daInv = ctx.daBestInvBySp;
      const maxDa = daInv.length - 1;
      for (let i = 0; i < pldFlat.length; i++) {
        const pl = pldFlat[i];
        const maxS = Math.min(maxDa, spBudget - pl.sp);
        for (let sDa = 0; sDa <= maxS; sDa++) {
          const da = daInv[sDa];
          if (!da) continue;
          const vph = pl.hv * da.invHph;
          const s1 = pl.sp + sDa;
          if (vph > bestVph[s1]) {
            bestVph[s1] = vph;
            bestVphCfg[s1] = { pl, da };
          }
        }
      }
    } else {
      // Group pldFlat by exact glNw so each distinct armorSlotNw computes its exact upper envelope once!
      const byGlNw = new Map();
      for (let i = 0; i < pldFlat.length; i++) {
        const pl = pldFlat[i];
        const key = pl.glNw.toFixed(6);
        let grp = byGlNw.get(key);
        if (!grp) {
          grp = { glNw: pl.glNw, list: [] };
          byGlNw.set(key, grp);
        }
        grp.list.push(pl);
      }
      const nwIsZero = netWeight === 0;
      for (const grp of byGlNw.values()) {
        const daEnv = nwIsZero ? ctx.daBestInvBySp.filter(Boolean) : ctx.getDaEnv(grp.glNw);
        const daLen = daEnv.length;
        const plList = grp.list;
        const plGlNw = grp.glNw;
        for (let i = 0; i < plList.length; i++) {
          const pl = plList[i];
          const plSp = pl.sp;
          const plHv = pl.hv;
          const maxDaSp = spBudget - plSp;
          for (let j = 0; j < daLen; j++) {
            const da = daEnv[j];
            if (da.sp > maxDaSp) break;
            const vph = plHv * da.invHph - (nwIsZero ? 0 : netWeight * (da.wph + plGlNw / da.hpCost));
            const s1 = plSp + da.sp;
            if (vph > bestVph[s1]) {
              bestVph[s1] = vph;
              bestVphCfg[s1] = { pl, da };
            }
          }
        }
      }
    }

    // Prefix max on bestVph[s1]
    for (let s1 = 1; s1 <= spBudget; s1++) {
      if (bestVph[s1 - 1] > bestVph[s1]) {
        bestVph[s1] = bestVph[s1 - 1];
        bestVphCfg[s1] = bestVphCfg[s1 - 1];
      }
    }

    // 3. Combine bestVph[s1] + hhByPill[pill.pId] + ecoTable.bySp[spBudget - s1 - s2]
    const hhFlat = ctx.hhByPill[pill.pId];
    const pillPenalty = netWeight * pill.pillCost;
    const ecoArr = ecoTable.bySp;
    const maxEco = ecoTable.maxEcoSp;

    for (let j = 0; j < hhFlat.length; j++) {
      const hh = hhFlat[j];
      const remAfterHh = spBudget - hh.sp;
      if (remAfterHh < 0) continue;
      const fcPen = netWeight * hh.foodCost;
      const dhp = hh.dailyHp;
      for (let s1 = 0; s1 <= remAfterHh; s1++) {
        const vph = bestVph[s1];
        if (vph <= -1e29) continue;
        const ecoRem = remAfterHh - s1;
        const eco = ecoArr[ecoRem < maxEco ? ecoRem : maxEco];
        if (!eco) continue;
        const sc = netWeight * eco.income - pillPenalty - fcPen + dhp * vph;
        if (sc > bestScore) {
          bestScore = sc;
          bestCfg = {
            wa,
            helm,
            pill,
            pl: bestVphCfg[s1].pl,
            da: bestVphCfg[s1].da,
            hh,
            eco,
          };
        }
      }
    }
  };

  if (pureNoDmgMode) {
    // Fast provably global path for pure Case + Eco Max Profit (zero dmg weight & zero linear dmg rev)
    // Weapon/ammo wear applies per hit; helmet wear applies per non-dodged hit (grouped with glNw).
    const wa = ctx.gearMeta.cheapestWa;
    const helm = ctx.gearMeta.cheapestHelmet;
    const waFixedNw = wa.weapAmmoNet;
    const helmNw = helm.nw;
    for (let pi = 0; pi < ctx.gearMeta.pillInfo.length; pi++) {
      const pill = ctx.gearMeta.pillInfo[pi];
      const pldBuckets = new Array(spBudget + 1);
      for (let i = 0; i < ctx.precOpts.length; i++) {
        const pr = ctx.precOpts[i];
        for (let j = 0; j < ctx.lootOpts.length; j++) {
          const lt = ctx.lootOpts[j];
          const sp = pr.sp + lt.sp + ctx.minDmgSp;
          if (sp > spBudget) continue;
          const hv = netWeight * (pr.p * lt.pct * ctx.blendedCaseEv - waFixedNw);
          let b = pldBuckets[sp];
          if (!b) {
            b = [];
            pldBuckets[sp] = b;
          }
          b.push({
            sp,
            hv,
            glNw: pr.nw + helmNw,
            pLvl: pr.pLvl,
            lLvl: lt.lLvl,
            gId: pr.gId,
            atk: ctx.minAtkLvl,
            crit: ctx.minCritLvl,
            cdmg: ctx.minCdmgLvl,
          });
        }
      }
      evalCombo(wa, helm, pill, 1, wa.weapAmmoNet, helm.nw, pldBuckets);
    }
  } else {
    // General exact Lagrangian path across legal (weapon, ammo, helmet, pill)
    const allHelmets = ctx.gearMeta.helmetInfo;
    const isMidCombLam = (fast || topHelmetsOnly) && dmgWeight > 0 && netWeight >= 1000 && netWeight <= 15000;
    const SCREEN_HELM_IDS = isMidCombLam
      ? new Set(['helmet3', 'helmet4', 'helmet5'])
      : new Set(['none', 'helmet3', 'helmet4', 'helmet5', 'helmet6']);
    const screenFiltered = allHelmets.filter((h) => SCREEN_HELM_IDS.has(h.hId));
    const screenHelmets = screenFiltered.length > 0 ? screenFiltered : allHelmets;
    const useTwoStageHelmets = !fast && !topHelmetsOnly && screenHelmets.length < allHelmets.length;
    const activeHelmets = (fast || topHelmetsOnly || useTwoStageHelmets) ? screenHelmets : allHelmets;

    const pillActiveOnly = ctx.gearMeta.pillInfo.find((p) => p.active);
    const pillList = (pureDamageMode || (fast && dmgWeight > 0 && netWeight > 0 && netWeight < 15000)) && pillActiveOnly
      ? [pillActiveOnly]
      : ctx.gearMeta.pillInfo;
    const activeLootOpts = pureDamageMode ? ctx.lootOpts.slice(0, 1) : ctx.lootOpts;

    // Pre-allocate zero-GC scratch buffers across ALL (wa, helm, pill) combos!
    const numGl = ctx.glWearList.length;
    const S = spBudget + 1;
    const hvBuf = new Float64Array(numGl * S);
    const pLvlBuf = new Int8Array(numGl * S);
    const lLvlBuf = new Int8Array(numGl * S);
    const gIdxBuf = new Int16Array(numGl * S);
    const atkBuf = new Int8Array(numGl * S);
    const critBuf = new Int8Array(numGl * S);
    const cdmgBuf = new Int8Array(numGl * S);
    const bestVph = new Float64Array(S);
    const bestVphPlIdx = new Int32Array(S);
    const bestVphDaRef = new Array(S);
    const plSpArr = new Int16Array(numGl * S);
    const plHvArr = new Float64Array(numGl * S);
    const plGlIdxArr = new Int16Array(numGl * S);
    const plRawIdxArr = new Int32Array(numGl * S);
    const maxHvAtOrBelowSp = new Float64Array(S);
    const nwIsZero = netWeight === 0;
    const nwCase = netWeight * ctx.blendedCaseEv;
    const maxPrecSp = spBudget - activeLootOpts[0].sp;
    const daInvFiltered = nwIsZero ? ctx.daBestInvBySp.filter(Boolean) : null;
    const hhByPill = ctx.hhByPill;
    const ecoArr = ecoTable.bySp;
    const maxEco = ecoTable.maxEcoSp;
    const glWearList = ctx.glWearList;

    // Precompute per-glove index order sorted by ascending glNw (for instant Pareto pruning!)
    const glOrder = Array.from({ length: numGl }, (_, i) => i).sort((a, b) => glWearList[a] - glWearList[b]);

    const evalOneCombo = (wa, helm, pill) => {
      const waFixedNw = wa.weapAmmoNet;
      const helmNw = helm.nw;
      const daEnvByGl = nwIsZero ? null : glOrder.map((gi) => ctx.getDaEnv(glWearList[gi] + helmNw));
      const mult = wa.ammoMult * pill.pillMult * ctx.bonusMult;
      const cDmgMult = cDmg * mult;
      const netWaFixed = netWeight * waFixedNw;

      hvBuf.fill(-1e30);
      for (let i = 0; i < ctx.precOpts.length; i++) {
        const pr = ctx.precOpts[i];
        if (pr.sp > maxPrecSp) continue;
        const dphT = ctx.getDphTable(wa.wId, helm.hId, pr.precRaw);
        const pLootBase = pr.p * nwCase;
        const prSp = pr.sp;
        const baseOff = pr.wIdx * S;
        const dLen = dphT.len;
        const dSp = dphT.sp;
        const dVal = dphT.dph;
        const dAtk = dphT.atk;
        const dCrit = dphT.crit;
        const dCdmg = dphT.cdmg;
        for (let li = 0; li < activeLootOpts.length; li++) {
          const lt = activeLootOpts[li];
          const baseSp = prSp + lt.sp;
          if (baseSp > spBudget) continue;
          const lootRev = pureDamageMode ? 0 : (pLootBase * lt.pct - netWaFixed);
          const remSp = spBudget - baseSp;
          for (let di = 0; di < dLen; di++) {
            const dsp = dSp[di];
            if (dsp > remSp) break;
            const sp = baseSp + dsp;
            const cell = baseOff + sp;
            const hv = cDmgMult * dVal[di] + lootRev;
            if (hv > hvBuf[cell]) {
              hvBuf[cell] = hv;
              pLvlBuf[cell] = pr.pLvl;
              lLvlBuf[cell] = lt.lLvl;
              gIdxBuf[cell] = i;
              atkBuf[cell] = dAtk[di];
              critBuf[cell] = dCrit[di];
              cdmgBuf[cell] = dCdmg[di];
            }
          }
        }
      }

      // Cross-SP + cross-glove exact Pareto prune into flat typed arrays!
      let plCount = 0;
      maxHvAtOrBelowSp.fill(-1e30);
      for (let oi = 0; oi < glOrder.length; oi++) {
        const gi = glOrder[oi];
        const baseOff = gi * S;
        let bestHere = -1e30;
        for (let sp = 0; sp <= spBudget; sp++) {
          const v = hvBuf[baseOff + sp];
          if (v > bestHere) bestHere = v;
          if (bestHere > maxHvAtOrBelowSp[sp] + 1e-12) {
            maxHvAtOrBelowSp[sp] = bestHere;
            if (v > -1e29 && v >= bestHere - 1e-12) {
              plSpArr[plCount] = sp;
              plHvArr[plCount] = v;
              plGlIdxArr[plCount] = oi;
              plRawIdxArr[plCount] = baseOff + sp;
              plCount++;
            }
          }
        }
      }
      if (plCount === 0) return -Infinity;

      // Combine with exact convex-hull da envelope -> bestVph[s1]
      bestVph.fill(-1e30);
      bestVphPlIdx.fill(-1);

      if (pureDamageMode) {
        const daInv = ctx.daBestInvBySp;
        const maxDa = daInv.length - 1;
        for (let p = 0; p < plCount; p++) {
          const pSp = plSpArr[p];
          const pHv = plHvArr[p];
          const maxS = Math.min(maxDa, spBudget - pSp);
          for (let sDa = 0; sDa <= maxS; sDa++) {
            const da = daInv[sDa];
            if (!da) continue;
            const vph = pHv * da.invHph;
            const s1 = pSp + sDa;
            if (vph > bestVph[s1]) {
              bestVph[s1] = vph;
              bestVphPlIdx[s1] = plRawIdxArr[p];
              bestVphDaRef[s1] = da;
            }
          }
        }
      } else {
        for (let p = 0; p < plCount; p++) {
          const pSp = plSpArr[p];
          const pHv = plHvArr[p];
          const oi = plGlIdxArr[p];
          const gi = glOrder[oi];
          const armorSlotNw = glWearList[gi] + helmNw;
          const daEnv = nwIsZero ? daInvFiltered : daEnvByGl[oi];
          const daLen = daEnv.length;
          const maxDaSp = spBudget - pSp;
          for (let j = 0; j < daLen; j++) {
            const da = daEnv[j];
            if (da.sp > maxDaSp) break;
            const vph = pHv * da.invHph - (nwIsZero ? 0 : netWeight * (da.wph + armorSlotNw / da.hpCost));
            const s1 = pSp + da.sp;
            if (vph > bestVph[s1]) {
              bestVph[s1] = vph;
              bestVphPlIdx[s1] = plRawIdxArr[p];
              bestVphDaRef[s1] = da;
            }
          }
        }
      }

      for (let s1 = 1; s1 <= spBudget; s1++) {
        if (bestVph[s1 - 1] > bestVph[s1]) {
          bestVph[s1] = bestVph[s1 - 1];
          bestVphPlIdx[s1] = bestVphPlIdx[s1 - 1];
          bestVphDaRef[s1] = bestVphDaRef[s1 - 1];
        }
      }

      const hhFlat = hhByPill[pill.pId];
      const pillPenalty = netWeight * pill.pillCost;
      let comboBest = -Infinity;
      for (let j = 0; j < hhFlat.length; j++) {
        const hh = hhFlat[j];
        const remAfterHh = spBudget - hh.sp;
        if (remAfterHh < 0) continue;
        const fcPen = netWeight * hh.foodCost;
        const dhp = hh.dailyHp;
        for (let s1 = 0; s1 <= remAfterHh; s1++) {
          const vph = bestVph[s1];
          if (vph <= -1e29) continue;
          const ecoRem = remAfterHh - s1;
          const eco = ecoArr[ecoRem < maxEco ? ecoRem : maxEco];
          if (!eco) continue;
          const sc = netWeight * eco.income - pillPenalty - fcPen + dhp * vph;
          if (sc > comboBest) comboBest = sc;
          if (sc > bestScore) {
            bestScore = sc;
            const cell = bestVphPlIdx[s1];
            const prObj = ctx.precOpts[gIdxBuf[cell]];
            bestCfg = {
              wa,
              helm,
              pill,
              pl: {
                pLvl: pLvlBuf[cell],
                lLvl: lLvlBuf[cell],
                gId: prObj.gId,
                atk: atkBuf[cell],
                crit: critBuf[cell],
                cdmg: cdmgBuf[cell],
              },
              da: bestVphDaRef[s1],
              hh,
              eco,
            };
          }
        }
      }
      return comboBest;
    };

    // Stage 1: Screen all legal (wa, pill) pairs across screenHelmets
    let waList = weaponFilter
      ? ctx.gearMeta.waInfo.filter((x) => x.wId === weaponFilter)
      : ctx.gearMeta.waInfo;
    if (fast && !weaponFilter && dmgWeight > 0 && netWeight >= 1500 && netWeight <= 15000) {
      const heavyWa = waList.filter((x) => x.wId !== 'none' && x.wId !== 'knife' && x.wId !== 'gun');
      if (heavyWa.length > 0) waList = heavyWa;
    }
    if (!waList.length) return null;
    const wpScores = [];
    for (let wi = 0; wi < waList.length; wi++) {
      const wa = waList[wi];
      for (let pi = 0; pi < pillList.length; pi++) {
        const pill = pillList[pi];
        let wpBest = -Infinity;
        for (let hi = 0; hi < activeHelmets.length; hi++) {
          const sc = evalOneCombo(wa, activeHelmets[hi], pill);
          if (sc > wpBest) wpBest = sc;
        }
        if (useTwoStageHelmets) wpScores.push({ wa, pill, score: wpBest });
      }
    }

    // Stage 2: Evaluate ALL remaining legal helmets on the top 3 (wa, pill) pairs
    if (useTwoStageHelmets && wpScores.length > 0) {
      wpScores.sort((a, b) => b.score - a.score);
      const screenedIds = new Set(activeHelmets.map((h) => h.hId));
      const remHelmets = allHelmets.filter((h) => !screenedIds.has(h.hId));
      const topN = Math.min(3, wpScores.length);
      for (let t = 0; t < topN; t++) {
        const { wa, pill } = wpScores[t];
        for (let hi = 0; hi < remHelmets.length; hi++) {
          evalOneCombo(wa, remHelmets[hi], pill);
        }
      }
    }
  }

  if (!bestCfg) return null;

  // Materialize concrete state and run authoritative evaluateBuild()
  const out = cloneState(ctx.baseState);
  out.gearUseMarketAvg = true;
  out.skills.attack = bestCfg.pl.atk;
  out.skills.precision = bestCfg.pl.pLvl;
  out.skills.criticalChance = bestCfg.pl.crit;
  out.skills.criticalDamages = bestCfg.pl.cdmg;
  out.skills.armor = bestCfg.da.aLvl;
  out.skills.dodge = bestCfg.da.dLvl;
  out.skills.health = bestCfg.hh.hLvl;
  out.skills.lootChance = bestCfg.pl.lLvl;
  out.skills.hunger = bestCfg.hh.huLvl;
  out.skills.energy = bestCfg.eco.energy;
  out.skills.production = bestCfg.eco.production;
  out.skills.companies = bestCfg.eco.companies;
  out.skills.management = bestCfg.eco.management;

  out.gear.weapon = bestCfg.wa.wId;
  out.gear.ammo = bestCfg.wa.aId;
  out.gear.helmet = bestCfg.helm.hId;
  out.gear.chest = bestCfg.da.cId;
  out.gear.gloves = bestCfg.pl.gId;
  out.gear.pants = bestCfg.da.pId;
  out.gear.boots = bestCfg.da.bId;
  out.gear.food = bestCfg.hh.fId;
  out.gear.pill = bestCfg.pill.pId;
  normalizeGearAmmo(out.gear);

  const ev = evaluateBuild(out, ctx.snapshot);
  return { state: out, ev, dpScore: bestScore };
}

/**
 * Deterministic exact hard-constraint skill solver for a fixed gear set.
 * Closes discrete Lagrangian duality gaps (where the optimal feasible build lies
 * strictly below the linear convex hull) in ~5-15ms with exact branch-and-bound.
 */
function solveExactSkillsForGearSet(ctx, ecoTable, gearSpec, minNetTarget, minDmgRaw = 0, bestDmgFloor = 0) {
  const { wId, aId, hId, cId, gId, pId, bId, pillId } = gearSpec;
  const wa = ctx.gearMeta.waInfo.find((x) => x.wId === wId && x.aId === aId)
    || ctx.gearMeta.waInfo.find((x) => x.wId === wId);
  const helm = ctx.gearMeta.helmetInfo.find((x) => x.hId === hId);
  const pill = ctx.gearMeta.pillInfo.find((x) => x.pId === pillId);
  const hhFlat = ctx.hhByPill[pillId];
  if (!wa || !helm || !pill || !hhFlat || !hhFlat.length) return null;

  const s = ctx.baseState.settings || {};
  const snapshot = ctx.snapshot;
  const spBudget = ctx.spBudget;
  const scrapPrice = getScrapPrice(snapshot);
  const includeScrap = s.includeScrap !== false;
  const useAvgFor = (slot) => Boolean(ctx.baseState.gearUseMarketAvg) && !isGearLocked(ctx.baseState, slot);
  const gStat = (slot, id) => resolveGearStat(slot, getGearItem(slot, id), snapshot, { useMarketAvg: useAvgFor(slot) });
  const gNw = (slot, id) => {
    const it = getGearItem(slot, id);
    if (!it || it.id === 'none') return 0;
    const price = resolveItemPrice(slot, it, snapshot);
    const refund = includeScrap ? (SCRAPS_AT_0[it.rarity] || 2) * scrapPrice : 0;
    return (price - refund) / 100;
  };

  const cVal = gStat('chest', cId).value || 0;
  const pVal = gStat('pants', pId).value || 0;
  const bVal = gStat('boots', bId).value || 0;
  const armorWearPerNd = helm.nw + gNw('chest', cId) + gNw('gloves', gId) + gNw('pants', pId) + gNw('boots', bId);
  const weapAmmoNet = wa.weapAmmoNet;
  const mult = wa.ammoMult * pill.pillMult * ctx.bonusMult;
  const linearLootPerDmg = (ctx.linearLootDefault + ctx.bountyPer1M) / 1_000_000;
  const minDmgSp = ctx.minDmgSp;

  // Step A: exact (armor, dodge, hp, hunger, food) Pareto list per sp_dh
  const armByLvl = [];
  for (let i = 0; i < ctx.allowed.armor.length; i++) {
    const aLvl = ctx.allowed.armor[i];
    const spA = spCostOf(aLvl);
    if (spA > spBudget - minDmgSp) continue;
    const raw = Math.max(0, ctx.statBases.armor.base + aLvl * ctx.statBases.armor.perLvl + cVal + pVal);
    const eff = Math.round(Math.min(90, (100 * raw) / (raw + 40)));
    armByLvl.push({ aLvl, spA, hpCost: Math.max(1, 10 * (1 - eff / 100)) });
  }
  const dodByLvl = [];
  for (let i = 0; i < ctx.allowed.dodge.length; i++) {
    const dLvl = ctx.allowed.dodge[i];
    const spD = spCostOf(dLvl);
    if (spD > spBudget - minDmgSp) continue;
    const raw = Math.max(0, ctx.statBases.dodge.base + dLvl * ctx.statBases.dodge.perLvl + bVal);
    const eff = Math.round(Math.min(90, (100 * raw) / (raw + 40)));
    dodByLvl.push({ dLvl, spD, keep: 1 - eff / 100 });
  }
  const maxDhSp = spBudget - minDmgSp;
  const dhBuckets = new Array(maxDhSp + 1);
  for (let ai = 0; ai < armByLvl.length; ai++) {
    const a = armByLvl[ai];
    for (let di = 0; di < dodByLvl.length; di++) {
      const d = dodByLvl[di];
      const spAD = a.spA + d.spD;
      if (spAD > maxDhSp) continue;
      const hpPerHit = Math.max(0.1, a.hpCost * d.keep);
      const invHph = 1 / hpPerHit;
      const invHc = 1 / a.hpCost;
      for (let hi = 0; hi < hhFlat.length; hi++) {
        const hh = hhFlat[hi];
        const sp = spAD + hh.sp;
        if (sp > maxDhSp) break;
        const hits = hh.dailyHp * invHph;
        const nd = hh.dailyHp * invHc;
        const baseCost = hh.foodCost + pill.pillCost + nd * armorWearPerNd + hits * weapAmmoNet;
        let b = dhBuckets[sp];
        if (!b) { b = []; dhBuckets[sp] = b; }
        b.push({ sp, hits, baseCost, aLvl: a.aLvl, dLvl: d.dLvl, hLvl: hh.hLvl, huLvl: hh.huLvl, fId: hh.fId });
      }
    }
  }
  const dhList = [];
  for (let sp = 0; sp <= maxDhSp; sp++) {
    const b = dhBuckets[sp];
    if (!b || !b.length) continue;
    b.sort((x, y) => y.hits - x.hits || x.baseCost - y.baseCost);
    let minCost = Infinity;
    for (let i = 0; i < b.length; i++) {
      if (b[i].baseCost < minCost - 1e-12) {
        minCost = b[i].baseCost;
        dhList.push(b[i]);
      }
    }
  }
  if (!dhList.length) return null;

  // Step B: exact (loot, eco) Pareto list per sp_le
  const ecoPts = [];
  const ecoLim = Math.min(spBudget, 45);
  let prevInc = -Infinity;
  for (let sp = 0; sp <= ecoLim; sp++) {
    const e = ecoTable.bySp[sp];
    if (e && (sp === 0 || e.income > prevInc + 1e-9)) {
      prevInc = e.income;
      ecoPts.push({ sp, income: e.income, ref: e });
    }
  }
  const leBuckets = new Array(maxDhSp + 1);
  for (let li = 0; li < ctx.lootOpts.length; li++) {
    const lt = ctx.lootOpts[li];
    for (let ei = 0; ei < ecoPts.length; ei++) {
      const e = ecoPts[ei];
      const sp = lt.sp + e.sp;
      if (sp > maxDhSp) continue;
      let b = leBuckets[sp];
      if (!b) { b = []; leBuckets[sp] = b; }
      b.push({ sp, lootPct: lt.pct, lLvl: lt.lLvl, ecoInc: e.income, eco: e.ref });
    }
  }
  const leList = [];
  for (let sp = 0; sp <= maxDhSp; sp++) {
    const b = leBuckets[sp];
    if (!b || !b.length) continue;
    b.sort((x, y) => y.ecoInc - x.ecoInc || y.lootPct - x.lootPct);
    let maxLoot = -1;
    for (let i = 0; i < b.length; i++) {
      if (b[i].lootPct > maxLoot + 1e-12) {
        maxLoot = b[i].lootPct;
        leList.push(b[i]);
      }
    }
  }
  if (!leList.length) return null;

  // Step C: exact O(1) lookup with branch-and-bound pruning
  const precList = ctx.precOpts.filter((pr) => pr.gId === gId && pr.sp <= maxDhSp);
  if (!precList.length) return null;

  let bestDmg = Math.max(0, Number(bestDmgFloor) || 0);
  if (bestDmg === 0 && minDmgRaw <= 0) bestDmg = -1;
  let bestTuple = null;
  const dphBySp = new Float64Array(spBudget + 1);
  const idxBySp = new Int16Array(spBudget + 1);

  for (let pi = 0; pi < precList.length; pi++) {
    const pr = precList[pi];
    const dphT = ctx.getDphTable(wId, hId, pr.precRaw);
    if (!dphT || !dphT.len) continue;
    dphBySp.fill(-1);
    idxBySp.fill(-1);
    let curV = -1;
    let curI = -1;
    let ptr = 0;
    const dLen = dphT.len;
    for (let sp = 0; sp <= spBudget; sp++) {
      while (ptr < dLen && dphT.sp[ptr] <= sp) {
        curV = dphT.dph[ptr];
        curI = ptr;
        ptr++;
      }
      dphBySp[sp] = curV;
      idxBySp[sp] = curI;
    }
    const prMaxAvg = dphBySp[spBudget] * mult;
    if (prMaxAvg <= 0) continue;
    const pCaseFactor = pr.p * ctx.blendedCaseEv;
    const prSp = pr.sp;

    for (let di = 0; di < dhList.length; di++) {
      const dh = dhList[di];
      if (dh.hits * prMaxAvg <= bestDmg + 1) continue;
      const rem0 = spBudget - dh.sp - prSp;
      if (rem0 < minDmgSp) continue;
      const topAvg = dphBySp[rem0] * mult;
      if (topAvg <= 0 || dh.hits * topAvg <= bestDmg + 1) continue;
      const hitCaseBase = dh.hits * pCaseFactor;
      const dhCost = dh.baseCost;

      for (let li = 0; li < leList.length; li++) {
        const le = leList[li];
        const remAcd = rem0 - le.sp;
        if (remAcd < minDmgSp) continue;
        const avgDmg = dphBySp[remAcd] * mult;
        if (avgDmg <= 0) continue;
        const dmg = dh.hits * avgDmg;
        if (dmg <= bestDmg + 1 || dmg + 1e-6 < minDmgRaw) continue;
        const net = le.ecoInc + hitCaseBase * le.lootPct + dmg * linearLootPerDmg - dhCost;
        if (net + 1e-6 >= minNetTarget) {
          bestDmg = dmg;
          const dIdx = idxBySp[remAcd];
          bestTuple = {
            pr,
            dh,
            le,
            atk: dphT.atk[dIdx],
            crit: dphT.crit[dIdx],
            cdmg: dphT.cdmg[dIdx],
          };
        }
      }
    }
  }

  if (!bestTuple) return null;
  const out = cloneState(ctx.baseState);
  out.gearUseMarketAvg = true;
  out.skills.attack = bestTuple.atk;
  out.skills.precision = bestTuple.pr.pLvl;
  out.skills.criticalChance = bestTuple.crit;
  out.skills.criticalDamages = bestTuple.cdmg;
  out.skills.armor = bestTuple.dh.aLvl;
  out.skills.dodge = bestTuple.dh.dLvl;
  out.skills.health = bestTuple.dh.hLvl;
  out.skills.lootChance = bestTuple.le.lLvl;
  out.skills.hunger = bestTuple.dh.huLvl;
  out.skills.energy = bestTuple.le.eco.energy;
  out.skills.production = bestTuple.le.eco.production;
  out.skills.companies = bestTuple.le.eco.companies;
  out.skills.management = bestTuple.le.eco.management;

  out.gear.weapon = wId;
  out.gear.ammo = wa.aId;
  out.gear.helmet = hId;
  out.gear.chest = cId;
  out.gear.gloves = gId;
  out.gear.pants = pId;
  out.gear.boots = bId;
  out.gear.food = bestTuple.dh.fId;
  out.gear.pill = pillId;
  normalizeGearAmmo(out.gear);

  const ev = evaluateBuild(out, snapshot);
  return { state: out, ev };
}

// =====================================================================
// ARMOR & SKILL LOCAL POLISH (for Gear Only, Mastery > 0 & Hard Floors)
// =====================================================================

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
      setIfUnlocked(slot, GEAR_CATALOG[slot][4].id);
    }
  } else if (seedKind === 'profit') {
    setIfUnlocked('weapon', 'none');
    setIfUnlocked('ammo', 'none');
    setIfUnlocked('food', 'steak');
    setIfUnlocked('pill', 'off');
    setIfUnlocked('helmet', 'none');
    for (const slot of ['chest', 'gloves', 'pants', 'boots']) {
      setIfUnlocked(slot, GEAR_CATALOG[slot][3].id);
    }
  }
  if (isGearLocked(baseState, 'ammo') && !isGearLocked(baseState, 'weapon')) {
    const lockedAmmo = baseState.gear.ammo;
    if (lockedAmmo === 'none') {
      s.gear.weapon = 'none';
    } else if (LEGAL_FIREARM_AMMO.includes(lockedAmmo) && !GEAR_CATALOG.weapon.find((w) => w.id === s.gear.weapon)?.usesAmmo) {
      s.gear.weapon = seedKind === 'profit' ? 'gun' : 'sniper';
    }
  }
  normalizeGearAmmo(s.gear);
}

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

function optimizeMastery(s, snapshot, unlockedDefs, masteryBudget, scoreFn) {
  if (masteryBudget <= 0 || !unlockedDefs.length) return evaluateBuild(s, snapshot);
  let ev = evaluateBuild(s, snapshot);
  let curScore = scoreFn(ev);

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

  // Greedy fill available mastery points (includes +2 steps for 0.5/mast skills like hunger/companies)
  guard = 60;
  while (ev.sp.masteryUsed < masteryBudget && guard-- > 0) {
    const rem = masteryBudget - ev.sp.masteryUsed;
    let bestId = null;
    let bestStep = 1;
    let bestGainPerPt = 0;
    let bestScore = curScore;
    let bestEv = null;
    for (let i = 0; i < unlockedDefs.length; i++) {
      const def = unlockedDefs[i];
      const id = def.id;
      const m = s.mastery[id] || 0;
      const stepAfter = m >= 1 ? (def.perMast2 ?? def.perMast * 0.5) : def.perMast;
      const maxStep = stepAfter < 1 && rem >= 2 && m <= 8 ? 2 : 1;
      for (let step = 1; step <= maxStep; step++) {
        if (m + step > 10 || step > rem) continue;
        s.mastery[id] = m + step;
        const cEv = evaluateBuild(s, snapshot);
        const sc = scoreFn(cEv);
        s.mastery[id] = m;
        const gainPerPt = (sc - curScore) / step;
        if (sc > curScore + 1e-6 && gainPerPt > bestGainPerPt + 1e-9) {
          bestGainPerPt = gainPerPt;
          bestScore = sc;
          bestId = id;
          bestStep = step;
          bestEv = cEv;
        }
      }
    }
    if (!bestId) break;
    s.mastery[bestId] = (s.mastery[bestId] || 0) + bestStep;
    ev = bestEv;
    curScore = bestScore;
  }

  for (let pass = 0; pass < 3; pass++) {
    let improved = false;
    // 1-down -> 1-up swap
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
    if (improved) continue;

    // 2-down -> 2-up swap for fractional-step skills (M2+ step < 1)
    const halfDefs = unlockedDefs.filter((d) => (d.perMast2 ?? d.perMast * 0.5) < 1);
    if (halfDefs.length > 0) {
      outer2: for (let i = 0; i < unlockedDefs.length; i++) {
        const dnId = unlockedDefs[i].id;
        if ((s.mastery[dnId] || 0) < 2) continue;
        s.mastery[dnId] -= 2;
        for (let j = 0; j < halfDefs.length; j++) {
          const upId = halfDefs[j].id;
          if (upId === dnId || (s.mastery[upId] || 0) > 8) continue;
          s.mastery[upId] = (s.mastery[upId] || 0) + 2;
          const cEv = evaluateBuild(s, snapshot);
          const sc = scoreFn(cEv);
          if (sc > curScore + 1e-4) {
            ev = cEv;
            curScore = sc;
            improved = true;
            break outer2;
          }
          s.mastery[upId] -= 2;
        }
        s.mastery[dnId] += 2;
      }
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

    if (!improved) break;
  }

  return ev;
}

/**
 * Eco-DP-coupled Guided Simulated Annealing:
 * Mutates combat skills + gear + mastery, and automatically applies the
 * provably optimal Economy skills from ecoTable on every step (when eco is
 * not fully locked and mastery is untouched by eco).
 */
function refineWithGuidedSA(seedStates, baseState, snapshot, {
  goal,
  iters = 4000,
  unlockedDefs,
  unlockedArmorSlots,
  spBudget,
  masteryBudget,
  ecoTable = null,
  seed = 0x51a7f3c9,
}) {
  if (!seedStates.length) return null;
  const rng = makeRng(seed);
  const checkMinNet = goal !== 'profit';
  const minNet = Number(baseState.settings?.minNetPerDay) || 0;
  const minDmgRaw = getMinDmgRaw(baseState.settings);
  const useEcoCoupling = Boolean(ecoTable && !ecoTable.allEcoLocked && masteryBudget === 0);
  const mutableDefs = useEcoCoupling
    ? unlockedDefs.filter((d) => d.group === 'fight')
    : unlockedDefs;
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
      return ev.kpis.netPerDay - dmgDef * pen * 0.015 - spDef * 1e6;
    }
    const netDef = Math.max(0, minNet - ev.kpis.netPerDay);
    return ev.kpis.damagePerDay - netDef * pen * 6000 - dmgDef * pen * 2 - spDef * 1e8;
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
    if (mutableDefs.length > 0) {
      const moves = 1 + Math.floor(rng() * 3);
      for (let m = 0; m < moves; m++) {
        const d = mutableDefs[Math.floor(rng() * mutableDefs.length)];
        const lv = nxt.skills[d.id] || 0;
        if (rng() < 0.52 && lv < maxLvlMap[d.id]) nxt.skills[d.id] = lv + 1;
        else if (lv > 0) nxt.skills[d.id] = lv - 1;
      }
      if (useEcoCoupling) {
        let cUsed = spUsedForCombat(nxt.skills);
        let guard = 24;
        while (cUsed > spBudget && guard-- > 0) {
          const nz = mutableDefs.filter((d) => nxt.skills[d.id] > 0);
          if (!nz.length) break;
          const d = nz[Math.floor(rng() * nz.length)];
          cUsed -= nxt.skills[d.id];
          nxt.skills[d.id] -= 1;
        }
        if (!applyExactEco(nxt, ecoTable, spBudget)) {
          // If eco table cannot fit (e.g. locked eco), trim combat further
          while (spUsedForSkills(nxt.skills) > spBudget && guard-- > -20) {
            const nz = mutableDefs.filter((d) => nxt.skills[d.id] > 0);
            if (!nz.length) break;
            const d = nz[Math.floor(rng() * nz.length)];
            nxt.skills[d.id] -= 1;
          }
        }
      } else {
        let used = spUsedForSkills(nxt.skills);
        let guard = 24;
        while (used > spBudget && guard-- > 0) {
          const nz = mutableDefs.filter((d) => nxt.skills[d.id] > 0);
          if (!nz.length) break;
          const d = nz[Math.floor(rng() * nz.length)];
          used -= nxt.skills[d.id];
          nxt.skills[d.id] -= 1;
        }
        guard = 8;
        while (guard-- > 0) {
          const rem = spBudget - used;
          const cands = mutableDefs.filter((d) => nxt.skills[d.id] < maxLvlMap[d.id] && nxt.skills[d.id] + 1 <= rem);
          if (!cands.length) break;
          const d = cands[Math.floor(rng() * cands.length)];
          nxt.skills[d.id] += 1;
          used += nxt.skills[d.id];
        }
      }
    }
    if (masteryBudget > 0 && unlockedDefs.length > 0 && rng() < 0.4) {
      const d1 = unlockedDefs[Math.floor(rng() * unlockedDefs.length)];
      const d2 = unlockedDefs[Math.floor(rng() * unlockedDefs.length)];
      if (rng() < 0.3 && d1.id !== d2.id && (nxt.mastery[d1.id] || 0) >= 2 && (nxt.mastery[d2.id] || 0) <= 8) {
        nxt.mastery[d1.id] -= 2;
        nxt.mastery[d2.id] = (nxt.mastery[d2.id] || 0) + 2;
      } else if (d1.id !== d2.id && (nxt.mastery[d1.id] || 0) > 0 && (nxt.mastery[d2.id] || 0) < 10) {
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

      if (r < 0.50) {
        mutateSkills(nxt);
      } else if (r < 0.72) {
        if (!mutateGear(nxt)) continue;
      } else {
        // Higher coupled skill+gear rate closes non-convex boundary kinks (e.g. boots4->boots5 + skill shift)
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
      : (gRes.feasible ? 'MAX DAMAGE · SKILLS LOCKED' : 'MAX DAMAGE · FLOOR UNMET'),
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

  // Build Exact Economy DP & Combat Decomposition Context once
  const ecoTable = buildExactEcoTable(state, snapshot, spBudget);
  const ctx = buildCombatSearchContext(state, snapshot, spBudget);

  let bestFeasible = null;
  let bestFallback = null;
  const candidates = [];

  const fbScore = makeGearScorer(state, goal, null);
  const consider = (cand, lambda = null) => {
    if (!cand || !cand.ev) return;
    const ev = cand.ev;
    candidates.push({ state: cand.state, ev, lambda });
    if (meetsConstraints(ev, state.settings, { checkMinNet })) {
      if (
        !bestFeasible ||
        (goal === 'profit'
          ? ev.kpis.netPerDay > bestFeasible.ev.kpis.netPerDay + 0.01
          : ev.kpis.damagePerDay > bestFeasible.ev.kpis.damagePerDay + 1 ||
            (Math.abs(ev.kpis.damagePerDay - bestFeasible.ev.kpis.damagePerDay) <= 1 && ev.kpis.netPerDay > bestFeasible.ev.kpis.netPerDay + 0.01))
      ) {
        bestFeasible = cand;
      }
    }
    if (!bestFallback || fbScore(ev) > fbScore(bestFallback.ev) + 1e-4) {
      bestFallback = cand;
    }
  };

  if (goal === 'profit') {
    // 1. Exact global DP for pure profit (linearLoot = default or 0 if daily-history base)
    const exactBase = solveExactLagrangian(ctx, ecoTable, 0, 1, {
      linearLootOverride: ctx.hasDailyLootBase ? 0 : null,
      fast: false,
    });
    consider(exactBase, null);

    // 2. If player has a daily battle-loot history baseline, also solve the high-damage >=100c/1M branch!
    if (ctx.hasDailyLootBase) {
      const exactLinear100 = solveExactLagrangian(ctx, ecoTable, 0, 1, {
        linearLootOverride: 100,
        fast: true,
        topHelmetsOnly: true,
      });
      consider(exactLinear100, null);
    }

    // 3. If minDamagePerDay > 0, sweep damage weights + binary search via Exact Lagrangian DP
    if (minDmgRaw > 0) {
      const dWeights = fast ? [1e-4, 5e-4, 2e-3, 1e-2] : [5e-5, 2e-4, 6e-4, 2e-3, 6e-3, 2e-2];
      let wLo = null;
      let wHi = null;
      const saSeeds = [];
      if (exactBase) saSeeds.push(exactBase.state);
      for (let i = 0; i < dWeights.length; i++) {
        const dw = dWeights[i];
        const cand = solveExactLagrangian(ctx, ecoTable, dw, 1, {
          fast: true,
          topHelmetsOnly: true,
        });
        consider(cand, dw);
        if (cand && cand.ev.kpis.damagePerDay + 1e-6 >= minDmgRaw) {
          if (wHi === null || dw < wHi) wHi = dw;
          if (saSeeds.length < 4) saSeeds.push(cand.state);
        } else if (cand && (wLo === null || dw > wLo)) {
          wLo = dw;
        }
      }
      if (!fast && wLo !== null && wHi !== null && wHi > wLo) {
        let lo = Math.max(1e-6, wLo);
        let hi = wHi;
        for (let step = 0; step < 3; step++) {
          const mid = Math.sqrt(lo * hi);
          const cand = solveExactLagrangian(ctx, ecoTable, mid, 1, { fast: false });
          consider(cand, mid);
          if (cand && cand.ev.kpis.damagePerDay + 1e-6 >= minDmgRaw) hi = mid;
          else lo = mid;
        }
      }
      if (!fast) {
        if (bestFeasible) saSeeds.unshift(bestFeasible.state);
        const saWin = refineWithGuidedSA(saSeeds.slice(0, 4), state, snapshot, {
          goal: 'profit',
          iters: 2800,
          unlockedDefs,
          unlockedArmorSlots,
          spBudget,
          masteryBudget,
          ecoTable,
        });
        if (saWin) consider(saWin, null);
      }
    }

    // 4. Joint Mastery ↔ Exact-DP alternation (Lv.51+) on exact DP winner
    if (masteryBudget > 0 && !fast) {
      const mSeeds = [];
      if (bestFeasible) mSeeds.push(bestFeasible.state);
      if (bestFallback && bestFallback !== bestFeasible) mSeeds.push(bestFallback.state);
      for (const seedSt of mSeeds) {
        const ms = cloneState(seedSt);
        optimizeMastery(ms, snapshot, unlockedDefs, masteryBudget, fbScore);
        consider({ state: ms, ev: evaluateBuild(ms, snapshot) }, null);
        // Round 2: re-solve Exact DP around the newly optimized mastery!
        const mEco = buildExactEcoTable(ms, snapshot, spBudget);
        const mCtx = buildCombatSearchContext(ms, snapshot, spBudget);
        const r2 = solveExactLagrangian(mCtx, mEco, 0, 1, {
          linearLootOverride: mCtx.hasDailyLootBase ? 0 : null,
          fast: true,
          topHelmetsOnly: true,
        });
        if (r2) {
          optimizeMastery(r2.state, snapshot, unlockedDefs, masteryBudget, fbScore);
          consider({ state: r2.state, ev: evaluateBuild(r2.state, snapshot) }, null);
        }
      }
      if (bestFeasible && !mSeeds.includes(bestFeasible.state)) mSeeds.unshift(bestFeasible.state);
      const saWin = refineWithGuidedSA(mSeeds.slice(0, 3), state, snapshot, {
        goal: 'profit',
        iters: 5400,
        unlockedDefs,
        unlockedArmorSlots,
        spBudget,
        masteryBudget,
        ecoTable: null,
      });
      if (saWin) consider(saWin, null);
    }

    // 5. Quick final strict polish when non-linear or constrained
    if (!fast && bestFeasible && (minDmgRaw > 0 || masteryBudget > 0 || ctx.hasDailyLootBase)) {
      const ps = cloneState(bestFeasible.state);
      polishSkills(ps, snapshot, unlockedDefs, spBudget, fbScore, state, { maxPasses: 4, allowTwoDown: true });
      if (unlockedArmorSlots.length > 0) optimizeArmorPerSlot(ps, snapshot, fbScore, unlockedArmorSlots, 3);
      if (masteryBudget > 0) optimizeMastery(ps, snapshot, unlockedDefs, masteryBudget, fbScore);
      normalizeGearAmmo(ps.gear);
      consider({ state: ps, ev: evaluateBuild(ps, snapshot) }, null);
    }
  } else {
    // Goal: MAX DAMAGE subject to minNetPerDay (and minDamagePerDay)
    let lamLow = null;
    let lamHigh = null;

    // 1. Always seed exact Max Profit (λ = ∞) so high floors never falsely report FLOOR UNMET
    const profCand = solveExactLagrangian(ctx, ecoTable, 0, 1, {
      linearLootOverride: ctx.hasDailyLootBase ? 0 : null,
      fast: false,
    });
    consider(profCand, null);
    if (ctx.hasDailyLootBase) {
      consider(solveExactLagrangian(ctx, ecoTable, 0, 1, { linearLootOverride: 100, fast: true }), null);
    }

    const minNetTarget = Number(state.settings?.minNetPerDay) || 0;
    const refineCuttingPlane = (candLo, candHi, opts = {}) => {
      const { maxSteps = 6, weaponFilter = null, fastMode = true, onCand = null } = opts;
      let lo = candLo;
      let hi = candHi;
      for (let step = 0; step < maxSteps && lo && hi; step++) {
        const dNet = hi.ev.kpis.netPerDay - lo.ev.kpis.netPerDay;
        const dDmg = lo.ev.kpis.damagePerDay - hi.ev.kpis.damagePerDay;
        if (dNet <= 1e-6 || dDmg <= 1) break;
        const lamSec = dDmg / dNet;
        if (!Number.isFinite(lamSec) || lamSec <= 0) break;
        const cand = solveExactLagrangian(ctx, ecoTable, 1, lamSec, {
          fast: fastMode,
          topHelmetsOnly: fastMode,
          weaponFilter,
        });
        if (!cand) break;
        consider(cand, lamSec);
        if (onCand) onCand(cand);
        const chordVal = lo.ev.kpis.damagePerDay + lamSec * lo.ev.kpis.netPerDay;
        const candVal = cand.ev.kpis.damagePerDay + lamSec * cand.ev.kpis.netPerDay;
        if (candVal <= chordVal + 1.0) break;
        if (cand.ev.kpis.netPerDay + 1e-6 >= minNetTarget) hi = cand;
        else lo = cand;
      }
      return { lo, hi };
    };

    const pickBracket = (arr) => {
      let lo = null;
      let hi = null;
      for (let i = 0; i < arr.length; i++) {
        const c = arr[i];
        if (!c || !c.ev) continue;
        if (c.ev.kpis.netPerDay + 1e-6 >= minNetTarget) {
          if (!hi || c.ev.kpis.netPerDay < hi.ev.kpis.netPerDay) hi = c;
        } else {
          if (!lo || c.ev.kpis.netPerDay > lo.ev.kpis.netPerDay) lo = c;
        }
      }
      return { lo, hi };
    };

    // 2. Exact Lagrangian DP coarse grid sweep across λ
    const lambdaGrid = fast
      ? [0, 800, 3500, 18000]
      : [0, 600, 2200, 6500, 22000];
    const gridHits = profCand ? [profCand] : [];
    for (let li = 0; li < lambdaGrid.length; li++) {
      const lam = lambdaGrid[li];
      const cand = solveExactLagrangian(ctx, ecoTable, 1, lam, {
        fast: true,
        topHelmetsOnly: lam > 0,
      });
      if (!cand) continue;
      consider(cand, lam);
      gridHits.push(cand);
      if (meetsConstraints(cand.ev, state.settings, { checkMinNet: true })) {
        if (lamHigh === null || lam < lamHigh) lamHigh = lam;
      } else if (lamLow === null || lam > lamLow) {
        lamLow = lam;
      }
    }

    // 3. Global exact Kelley Cutting-Plane (secant) bracket refinement
    const gBrk = pickBracket(gridHits);
    const gRef = refineCuttingPlane(gBrk.lo, gBrk.hi, {
      maxSteps: fast ? 2 : 5,
      fastMode: true,
      onCand: (c) => gridHits.push(c),
    });

    // 4. Full-helmet polish at the exact winning cutting-plane λ (all 7 helmets)
    let centerLam = lamHigh || 3000;
    if (!fast && gRef.lo && gRef.hi) {
      const dNet = gRef.hi.ev.kpis.netPerDay - gRef.lo.ev.kpis.netPerDay;
      const dDmg = gRef.lo.ev.kpis.damagePerDay - gRef.hi.ev.kpis.damagePerDay;
      const winLam = (dNet > 1e-6 && dDmg > 1) ? (dDmg / dNet) : lamHigh;
      if (winLam !== null && Number.isFinite(winLam) && winLam > 0) {
        centerLam = winLam;
        const exactHi = solveExactLagrangian(ctx, ecoTable, 1, winLam, { fast: false, topHelmetsOnly: false });
        consider(exactHi, winLam);
        if (exactHi) gridHits.push(exactHi);
        if (lamHigh === null || winLam < lamHigh) lamHigh = winLam;
      }
    } else if (!fast && lamHigh !== null) {
      centerLam = lamHigh;
      const exactHi = solveExactLagrangian(ctx, ecoTable, 1, lamHigh, { fast: false, topHelmetsOnly: false });
      consider(exactHi, lamHigh);
      if (exactHi) gridHits.push(exactHi);
    }

    // 4b. Per-weapon exact cutting-plane seeds (prevents jet/tank from shadowing sniper/rifle!)
    const weaponBestSeed = new Map();
    const recordWeaponSeed = (cand) => {
      if (!cand || !cand.state || !cand.ev) return;
      const wId = cand.state.gear.weapon;
      const cur = weaponBestSeed.get(wId);
      const isF = cand.ev.kpis.netPerDay + 1e-6 >= minNetTarget;
      if (!cur) {
        weaponBestSeed.set(wId, { feas: isF ? cand : null, below: isF ? null : cand });
        return;
      }
      if (isF) {
        if (!cur.feas || cand.ev.kpis.damagePerDay > cur.feas.ev.kpis.damagePerDay) cur.feas = cand;
      } else {
        if (!cur.below || cand.ev.kpis.netPerDay > cur.below.ev.kpis.netPerDay) cur.below = cand;
      }
    };
    for (let i = 0; i < gridHits.length; i++) recordWeaponSeed(gridHits[i]);

    if (!fast && !isGearLocked(state, 'weapon')) {
      const legalWeaponsPresent = new Set(ctx.gearMeta.waInfo.map((x) => x.wId));
      const baseWeaponList = minNetTarget >= 400
        ? ['knife', 'gun', 'rifle', 'sniper', 'tank']
        : ['rifle', 'sniper', 'tank'];
      const probeWeapons = baseWeaponList.filter((w) => legalWeaponsPresent.has(w));
      const rawSeeds = [centerLam * 0.72, centerLam, centerLam * 1.38]
        .map((x) => Math.round(clamp(x, 200, 40000)));
      const wGrid = Array.from(new Set(rawSeeds));
      for (let wi = 0; wi < probeWeapons.length; wi++) {
        const wId = probeWeapons[wi];
        for (let li = 0; li < wGrid.length; li++) {
          const lam = wGrid[li];
          const cand = solveExactLagrangian(ctx, ecoTable, 1, lam, {
            fast: true,
            topHelmetsOnly: true,
            weaponFilter: wId,
          });
          if (!cand) continue;
          consider(cand, lam);
          recordWeaponSeed(cand);
        }
        let wb = weaponBestSeed.get(wId);
        if (!wb?.below) {
          const cLo = solveExactLagrangian(ctx, ecoTable, 1, 250, { fast: true, topHelmetsOnly: true, weaponFilter: wId });
          if (cLo) { consider(cLo, 250); recordWeaponSeed(cLo); }
        }
        wb = weaponBestSeed.get(wId);
        if (!wb?.feas) {
          const cHi = solveExactLagrangian(ctx, ecoTable, 1, 25000, { fast: true, topHelmetsOnly: true, weaponFilter: wId });
          if (cHi) { consider(cHi, 25000); recordWeaponSeed(cHi); }
        }
        wb = weaponBestSeed.get(wId);
        if (wb?.below && wb?.feas) {
          refineCuttingPlane(wb.below, wb.feas, {
            maxSteps: 4,
            weaponFilter: wId,
            fastMode: true,
            onCand: recordWeaponSeed,
          });
        }
      }
    }

    // 4c. Exact deterministic duality-gap closer over candidate gear sets (closes non-convex hull gaps!)
    if (!fast) {
      const gapWeapons = isGearLocked(state, 'weapon')
        ? [state.gear.weapon]
        : Array.from(new Set(['rifle', 'sniper', ...(bestFeasible ? [bestFeasible.state.gear.weapon] : [])]));
      const legalWSet = new Set(ctx.gearMeta.waInfo.map((x) => x.wId));
      const legalSlotIds = {
        helmet: getLegalGearIds(state, 'helmet'),
        chest: getLegalGearIds(state, 'chest'),
        gloves: getLegalGearIds(state, 'gloves'),
        pants: getLegalGearIds(state, 'pants'),
        boots: getLegalGearIds(state, 'boots'),
      };
      const slotLocked = {
        helmet: isGearLocked(state, 'helmet'),
        chest: isGearLocked(state, 'chest'),
        gloves: isGearLocked(state, 'gloves'),
        pants: isGearLocked(state, 'pants'),
        boots: isGearLocked(state, 'boots'),
      };
      const armorNeighborSlots = ['chest', 'gloves', 'pants', 'boots', 'helmet'];

      for (let wi = 0; wi < gapWeapons.length; wi++) {
        const wId = gapWeapons[wi];
        if (!legalWSet.has(wId)) continue;
        const wb = weaponBestSeed.get(wId);
        const seeds = [];
        if (wb?.feas) seeds.push(wb.feas.state);
        if (wb?.below) seeds.push(wb.below.state);
        if (!seeds.length && bestFeasible) seeds.push(bestFeasible.state);
        if (!seeds.length) continue;

        const seenGs = new Set();
        const gsList = [];
        const addGs = (gs) => {
          const k = `${gs.wId}|${gs.aId}|${gs.hId}|${gs.cId}|${gs.gId}|${gs.pId}|${gs.bId}|${gs.pillId}`;
          if (seenGs.has(k) || gsList.length >= 36) return;
          seenGs.add(k);
          gsList.push(gs);
        };
        const toGs = (st) => ({
          wId,
          aId: wId === st.gear.weapon ? st.gear.ammo : (getGearItem('weapon', wId).usesAmmo ? 'lightAmmo' : 'none'),
          hId: st.gear.helmet,
          cId: st.gear.chest,
          gId: st.gear.gloves,
          pId: st.gear.pants,
          bId: st.gear.boots,
          pillId: st.gear.pill,
        });

        for (let si = 0; si < seeds.length; si++) addGs(toGs(seeds[si]));

        // Cross-combine (chest, gloves, pants, boots) from { feas, below }
        if (wb?.feas && wb?.below) {
          const gA = toGs(wb.feas.state);
          const gB = toGs(wb.below.state);
          const cSet = [gA.cId, gB.cId];
          const gSet = [gA.gId, gB.gId];
          const pSet = [gA.pId, gB.pId];
          const bSet = [gA.bId, gB.bId];
          for (const cId of cSet) {
            for (const gId of gSet) {
              for (const pId of pSet) {
                for (const bId of bSet) {
                  addGs({ ...gA, cId, gId, pId, bId });
                }
              }
            }
          }
        }

        // 1-slot ±1 rarity neighbors on unlocked slots around each seed
        for (let si = 0; si < seeds.length; si++) {
          const base = toGs(seeds[si]);
          const fieldOf = { helmet: 'hId', chest: 'cId', gloves: 'gId', pants: 'pId', boots: 'bId' };
          for (const slot of armorNeighborSlots) {
            if (slotLocked[slot]) continue;
            const ids = legalSlotIds[slot];
            const fk = fieldOf[slot];
            const idx = ids.indexOf(base[fk]);
            if (idx < 0) continue;
            if (idx > 0) addGs({ ...base, [fk]: ids[idx - 1] });
            if (idx < ids.length - 1) addGs({ ...base, [fk]: ids[idx + 1] });
          }
        }

        for (let gi = 0; gi < gsList.length; gi++) {
          const floorDmg = bestFeasible ? bestFeasible.ev.kpis.damagePerDay : 0;
          const exactCand = solveExactSkillsForGearSet(ctx, ecoTable, gsList[gi], minNetTarget, minDmgRaw, floorDmg);
          if (exactCand) consider(exactCand, null);
        }
      }
    }

    // 5. Fast Eco-DP-coupled Guided SA polish on winning weapon only
    if (!fast) {
      const origWeapLock = Boolean(state.locks?.gear?.weapon);
      const winWeapId = isGearLocked(state, 'weapon')
        ? state.gear.weapon
        : (bestFeasible ? bestFeasible.state.gear.weapon : (bestFallback ? bestFallback.state.gear.weapon : 'rifle'));
      const legalSet = new Set(ctx.gearMeta.waInfo.map((x) => x.wId));
      if (legalSet.has(winWeapId)) {
        const wb = weaponBestSeed.get(winWeapId);
        const wSeeds = [];
        if (bestFeasible && bestFeasible.state.gear.weapon === winWeapId) wSeeds.push(bestFeasible.state);
        if (wb?.feas) wSeeds.push(wb.feas.state);
        if (wb?.below && wSeeds.length < 2) wSeeds.push(wb.below.state);
        if (!wSeeds.length) {
          const fallbackSeed = cloneState(bestFeasible ? bestFeasible.state : state);
          fallbackSeed.gear.weapon = winWeapId;
          normalizeGearAmmo(fallbackSeed.gear);
          wSeeds.push(fallbackSeed);
        }
        const pinState = cloneState(state);
        pinState.locks.gear.weapon = true;
        const pinnedSeeds = wSeeds.slice(0, 2).map((st) => {
          const c = cloneState(st);
          c.gear.weapon = winWeapId;
          normalizeGearAmmo(c.gear);
          c.locks.gear.weapon = true;
          return c;
        });
        const wWin = refineWithGuidedSA(pinnedSeeds, pinState, snapshot, {
          goal: 'damage',
          iters: masteryBudget > 0 ? 1800 : 1200,
          unlockedDefs,
          unlockedArmorSlots,
          spBudget,
          masteryBudget,
          ecoTable,
          seed: 0x51a7f3c9,
        });
        if (wWin) {
          wWin.state.locks.gear.weapon = origWeapLock;
          consider(wWin, null);
        }
      }

      // 5b. Skip Round 2 Mastery DP & SA when optimizeMastery leaves mastery unchanged!
      if (masteryBudget > 0 && bestFeasible) {
        const mSt = cloneState(bestFeasible.state);
        const beforeMast = JSON.stringify(mSt.mastery);
        optimizeMastery(mSt, snapshot, unlockedDefs, masteryBudget, fbScore);
        const mastChanged = JSON.stringify(mSt.mastery) !== beforeMast;
        consider({ state: mSt, ev: evaluateBuild(mSt, snapshot) }, null);
        if (mastChanged) {
          const mEco = buildExactEcoTable(mSt, snapshot, spBudget);
          const mCtx = buildCombatSearchContext(mSt, snapshot, spBudget);
          const winW = !isGearLocked(state, 'weapon') ? bestFeasible.state.gear.weapon : state.gear.weapon;
          const mSeeds = [];
          for (const lam of [1000, 8000]) {
            const c = solveExactLagrangian(mCtx, mEco, 1, lam, { fast: true, topHelmetsOnly: true, weaponFilter: winW });
            if (c) {
              optimizeMastery(c.state, snapshot, unlockedDefs, masteryBudget, fbScore);
              const evC = evaluateBuild(c.state, snapshot);
              consider({ state: c.state, ev: evC }, lam);
              mSeeds.push({ state: c.state, ev: evC });
            }
          }
          const mBrk = pickBracket(mSeeds);
          let loM = mBrk.lo;
          let hiM = mBrk.hi;
          for (let step = 0; step < 3 && loM && hiM; step++) {
            const dNet = hiM.ev.kpis.netPerDay - loM.ev.kpis.netPerDay;
            const dDmg = loM.ev.kpis.damagePerDay - hiM.ev.kpis.damagePerDay;
            if (dNet <= 1e-6 || dDmg <= 1) break;
            const lamSec = dDmg / dNet;
            const c = solveExactLagrangian(mCtx, mEco, 1, lamSec, { fast: true, topHelmetsOnly: true, weaponFilter: winW });
            if (!c) break;
            optimizeMastery(c.state, snapshot, unlockedDefs, masteryBudget, fbScore);
            const evC = evaluateBuild(c.state, snapshot);
            consider({ state: c.state, ev: evC }, lamSec);
            if (evC.kpis.damagePerDay + lamSec * evC.kpis.netPerDay <= loM.ev.kpis.damagePerDay + lamSec * loM.ev.kpis.netPerDay + 1.0) break;
            if (evC.kpis.netPerDay + 1e-6 >= minNetTarget) hiM = { state: c.state, ev: evC };
            else loM = { state: c.state, ev: evC };
          }
          const mPin = cloneState(state);
          mPin.locks.gear.weapon = true;
          const msSeed = cloneState(bestFeasible.state);
          msSeed.locks.gear.weapon = true;
          const mWin = refineWithGuidedSA([msSeed], mPin, snapshot, {
            goal: 'damage',
            iters: 2400,
            unlockedDefs,
            unlockedArmorSlots,
            spBudget,
            masteryBudget,
            ecoTable: null,
            seed: 0x7f4a7c15,
          });
          if (mWin) {
            mWin.state.locks.gear.weapon = origWeapLock;
            consider(mWin, null);
          }
        }
      }
    }

    // 6. Final strict polish on winning feasible build
    if (bestFeasible && !fast) {
      const s = cloneState(bestFeasible.state);
      polishSkills(s, snapshot, unlockedDefs, spBudget, fbScore, state, {
        maxPasses: 5,
        allowTwoDown: true,
      });
      if (unlockedArmorSlots.length > 0) {
        optimizeArmorPerSlot(s, snapshot, fbScore, unlockedArmorSlots, 4);
        if (unlockedArmorSlots.length >= 2) {
          polishArmorPairs(s, snapshot, fbScore, unlockedArmorSlots, true, state.settings, true, 2);
        }
      }
      if (masteryBudget > 0) {
        optimizeMastery(s, snapshot, unlockedDefs, masteryBudget, fbScore);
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
    frontier: includeFrontier ? computeParetoStrip(searchState, snapshot, { mainEntry: mainFrontierEntry, candidates, ecoTable, ctx }) : [],
    chips: [
      { label: 'KEY SKILLS', value: changedSkills.slice(0, 4).join(' · ') || 'No skill changes', highlight: changedSkills.length > 0 },
      { label: 'WEAPON / AMMO', value: `${chosen.ev.gearResolved.weapon.label} · ${chosen.ev.gearResolved.weapon.usesAmmo ? chosen.ev.gearResolved.ammo.label : 'No Ammo'}`, highlight: chosen.state.gear.weapon !== origState.gear.weapon || chosen.state.gear.ammo !== origState.gear.ammo },
      { label: 'WORK SPLIT', value: `${Math.round(chosen.ev.combatStats.energyWork)} / ${Math.round(chosen.ev.combatStats.energyWorkCap)} energy`, highlight: Math.round(chosen.ev.combatStats.energyWork) !== Math.round(origState.settings.energyWork) },
    ],
  };
}

export function solveMaxDamage(state, snapshot = null, { includeFrontier = true } = {}) {
  return runSkillAndGearSearch(state, snapshot, { goal: 'damage', includeFrontier });
}

export function solveMaxProfit(state, snapshot = null, { includeFrontier = true } = {}) {
  return runSkillAndGearSearch(state, snapshot, { goal: 'profit', includeFrontier });
}

export function computeParetoStrip(state, snapshot = null, opts = {}) {
  const { mainEntry = null, candidates = [], ecoTable: sharedEco = null, ctx: sharedCtx = null } = opts && typeof opts === 'object' ? opts : {};
  const searchBase = cloneState(state);
  searchBase.gearUseMarketAvg = true;

  const baseEval = evaluateBuild(searchBase, snapshot);
  const spBudget = baseEval.sp.budget;
  const masteryBudget = baseEval.sp.masteryBudget;
  const minDmgRaw = getMinDmgRaw(searchBase.settings);
  const unlockedDefs = SKILL_DEFS.filter((d) => !isSkillLocked(searchBase, d.id));
  const unlockedArmorSlots = getOrderedUnlockedArmor(searchBase);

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

  const ecoTable = sharedEco || buildExactEcoTable(searchBase, snapshot, spBudget);
  const ctx = sharedCtx || buildCombatSearchContext(searchBase, snapshot, spBudget);

  const pool = candidates.map((c) => ({ state: c.state || null, ev: c.ev, lambda: Number.isFinite(c.lambda) ? c.lambda : null }));
  if (mainEntry?.ev) pool.push({ state: mainEntry.state || null, ev: mainEntry.ev, lambda: null });

  const hasLambdaPool = pool.some((c) => c.lambda !== null);
  if (!hasLambdaPool) {
    const fastGrid = [0, 800, 3000, 12000];
    for (let i = 0; i < fastGrid.length; i++) {
      const lam = fastGrid[i];
      const cand = solveExactLagrangian(ctx, ecoTable, 1, lam, { fast: true, topHelmetsOnly: true });
      if (cand) pool.push({ state: cand.state, ev: cand.ev, lambda: lam });
    }
    if (!isGearLocked(searchBase, 'weapon') && new Set(ctx.gearMeta.waInfo.map((x) => x.wId)).has('rifle')) {
      const rc = solveExactLagrangian(ctx, ecoTable, 1, 2500, { fast: true, topHelmetsOnly: true, weaponFilter: 'rifle' });
      if (rc) pool.push({ state: rc.state, ev: rc.ev, lambda: 2500 });
    }
  }

  let maxProfitEntry;
  if (mainEntry?.goal === 'profit') {
    maxProfitEntry = { ev: mainEntry.ev, feasible: mainEntry.feasible };
  } else {
    const pCand = solveExactLagrangian(ctx, ecoTable, 0, 1, {
      linearLootOverride: ctx.hasDailyLootBase ? 0 : null,
      fast: false,
    });
    if (pCand) pool.push({ ev: pCand.ev, lambda: null });
    let bestProfEv = null;
    for (let i = 0; i < pool.length; i++) {
      const ev = pool[i].ev;
      if (ev.sp.left >= 0 && ev.sp.masteryLeft >= 0 && ev.kpis.damagePerDay + 1e-6 >= minDmgRaw) {
        if (!bestProfEv || ev.kpis.netPerDay > bestProfEv.kpis.netPerDay + 0.01) bestProfEv = ev;
      }
    }
    const chosenProfEv = bestProfEv || (pCand ? pCand.ev : baseEval);
    maxProfitEntry = {
      ev: chosenProfEv,
      feasible: Boolean(bestProfEv),
    };
  }

  const pickBestForFloor = (floor) => {
    let bestFeas = null;
    let bestFeasState = null;
    let bestFall = null;
    let bestFallState = null;
    for (let i = 0; i < pool.length; i++) {
      const ev = pool[i].ev;
      const stRef = pool[i].state || null;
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
          bestFeasState = stRef;
        }
      }
      const fallSpOk = bestFall ? (bestFall.sp.left >= 0 && bestFall.sp.masteryLeft >= 0) : false;
      if (!bestFall || (spOk && !fallSpOk) || (spOk === fallSpOk && ev.kpis.netPerDay > bestFall.kpis.netPerDay + 0.01)) {
        bestFall = ev;
        bestFallState = stRef;
      }
    }
    return { ev: bestFeas || bestFall, state: bestFeas ? bestFeasState : bestFallState, feasible: Boolean(bestFeas) };
  };

  for (let i = 0; i < dmgFloors.length; i++) {
    const f = dmgFloors[i];
    const isMain = mainEntry?.goal === 'damage' && Math.abs(mainEntry.floor - f.floor) < 1e-6;
    if (isMain) continue;
    const cur = pickBestForFloor(f.floor);
    if (!cur.feasible || cur.ev.kpis.netPerDay - f.floor > 15) {
      // Binary-search bracket midpoint from lambda pool when gap is large
      const lamEntries = pool.filter((c) => c.lambda !== null).sort((a, b) => a.lambda - b.lambda);
      let loLam = null;
      let hiLam = null;
      for (let li = 0; li < lamEntries.length; li++) {
        if (lamEntries[li].ev.kpis.netPerDay + 1e-6 >= f.floor) {
          hiLam = lamEntries[li].lambda;
          break;
        }
        loLam = lamEntries[li].lambda;
      }
      if (loLam !== null && hiLam !== null && hiLam > loLam) {
        const midLam = Math.sqrt(Math.max(1, loLam) * hiLam);
        const midCand = solveExactLagrangian(ctx, ecoTable, 1, midLam, { fast: true, topHelmetsOnly: true });
        if (midCand) pool.push({ state: midCand.state, ev: midCand.ev, lambda: midLam });
      }
      const afterMid = pickBestForFloor(f.floor);
      const probeSt = cloneState(searchBase);
      probeSt.settings.minNetPerDay = f.floor;
      const seeds = [];
      if (afterMid.state) seeds.push(afterMid.state);
      const seedSt = cloneState(probeSt);
      for (const def of unlockedDefs) seedSt.skills[def.id] = 0;
      applySeedGear(seedSt, 'damage', probeSt);
      applyExactEco(seedSt, ecoTable, spBudget);
      seeds.push(seedSt);
      const saWin = refineWithGuidedSA(seeds.slice(0, 2), probeSt, snapshot, {
        goal: 'damage',
        iters: 900,
        unlockedDefs,
        unlockedArmorSlots,
        spBudget,
        masteryBudget,
        ecoTable,
        seed: 0x51a7f3c9 + i * 97,
      });
      if (saWin) pool.push({ state: saWin.state, ev: saWin.ev, lambda: null });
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

function normalizeNextObjective(objective = 'war') {
  if (objective === 'profit' || objective === 'eco') return 'eco';
  if (objective === 'sust' || objective === 'sustained') return 'sust';
  return 'war';
}

function pickBestCandidate(candidates, mode, curNet) {
  if (!candidates.length) return null;
  if (mode === 'eco') {
    const pos = candidates.filter((c) => c.dNet > 1e-6);
    if (!pos.length) return null;
    pos.sort((a, b) => (b.dNet / b.cost) - (a.dNet / a.cost));
    return { ...pos[0], gain: pos[0].dNet, eff: pos[0].dNet / pos[0].cost };
  }
  if (mode === 'sust') {
    if (curNet >= -1e-6) {
      const sustDmg = candidates.filter((c) => c.nextNet >= -1e-6 && c.dDmg > 1e-6);
      if (sustDmg.length) {
        sustDmg.sort((a, b) => (b.dDmg / b.cost) - (a.dDmg / a.cost));
        return { ...sustDmg[0], gain: sustDmg[0].dDmg, eff: sustDmg[0].dDmg / sustDmg[0].cost };
      }
      const ecoFallback = candidates.filter((c) => c.dNet > 1e-6);
      if (ecoFallback.length) {
        ecoFallback.sort((a, b) => (b.dNet / b.cost) - (a.dNet / a.cost));
        return { ...ecoFallback[0], gain: ecoFallback[0].dNet, eff: ecoFallback[0].dNet / ecoFallback[0].cost };
      }
      return null;
    }
    const recover = candidates.filter((c) => c.dNet > 1e-6);
    if (recover.length) {
      recover.sort((a, b) => {
        const sa = (a.dNet * 10000 + Math.max(0, a.dDmg)) / a.cost;
        const sb = (b.dNet * 10000 + Math.max(0, b.dDmg)) / b.cost;
        return sb - sa;
      });
      const top = recover[0];
      const score = top.dNet * 10000 + Math.max(0, top.dDmg);
      return { ...top, gain: score, eff: score / top.cost };
    }
    const dmgFallback = candidates.filter((c) => c.dDmg > 1e-6);
    if (dmgFallback.length) {
      dmgFallback.sort((a, b) => (b.dDmg / b.cost) - (a.dDmg / a.cost));
      return { ...dmgFallback[0], gain: dmgFallback[0].dDmg, eff: dmgFallback[0].dDmg / dmgFallback[0].cost };
    }
    return null;
  }
  const pos = candidates.filter((c) => c.dDmg > 1e-6);
  if (!pos.length) return null;
  pos.sort((a, b) => (b.dDmg / b.cost) - (a.dDmg / a.cost));
  return { ...pos[0], gain: pos[0].dDmg, eff: pos[0].dDmg / pos[0].cost };
}

function scoreStepDelta(curEv, nextEv, mode) {
  const dDmg = nextEv.kpis.damagePerDay - curEv.kpis.damagePerDay;
  const dNet = nextEv.kpis.netPerDay - curEv.kpis.netPerDay;
  if (mode === 'eco') return dNet > 1e-6 ? dNet : 0;
  if (mode === 'sust') {
    if (curEv.kpis.netPerDay >= -1e-6) {
      if (nextEv.kpis.netPerDay >= -1e-6 && dDmg > 1e-6) return dDmg;
      return dNet > 1e-6 ? dNet * 0.01 : 0;
    }
    return dNet > 1e-6 ? dNet * 10000 + Math.max(0, dDmg) : 0;
  }
  return dDmg > 1e-6 ? dDmg : 0;
}

function findBestUpgradeForBudget(state, snapshot, spAvailable, objective = 'war') {
  const mode = normalizeNextObjective(objective);
  const baseEv = evaluateBuild(state, snapshot);
  const s = cloneState(state);
  let remaining = Math.max(0, Math.floor(spAvailable));
  const picks = [];

  while (remaining > 0) {
    const curEv = evaluateBuild(s, snapshot);
    const cands = [];
    for (const def of SKILL_DEFS) {
      if (isSkillLocked(state, def.id)) continue;
      const lvl = s.skills[def.id] || 0;
      if (lvl >= getMaxForSkill(state, snapshot, def.id)) continue;
      const cost = skillUpgradeCost(lvl);
      if (cost > remaining) continue;
      s.skills[def.id] = lvl + 1;
      const nextEv = evaluateBuild(s, snapshot);
      s.skills[def.id] = lvl;

      cands.push({
        kind: 'skill',
        id: def.id,
        name: def.name,
        short: def.short || def.name,
        from: lvl,
        to: lvl + 1,
        cost,
        dDmg: nextEv.kpis.damagePerDay - curEv.kpis.damagePerDay,
        dNet: nextEv.kpis.netPerDay - curEv.kpis.netPerDay,
        nextNet: nextEv.kpis.netPerDay,
      });
    }
    const best = pickBestCandidate(cands, mode, curEv.kpis.netPerDay);
    if (!best) break;
    s.skills[best.id] = best.to;
    remaining -= best.cost;
    picks.push(best);
  }

  const endEv = evaluateBuild(s, snapshot);
  const spent = Math.max(0, Math.floor(spAvailable)) - remaining;
  const totalGain = mode === 'eco'
    ? endEv.kpis.netPerDay - baseEv.kpis.netPerDay
    : mode === 'sust'
      ? scoreStepDelta(baseEv, endEv, 'sust')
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

function findBestMasteryPick(state, snapshot, mode = 'war') {
  const curEv = evaluateBuild(state, snapshot);
  const cands = [];
  for (const def of SKILL_DEFS) {
    if (isSkillLocked(state, def.id)) continue;
    const mLvl = state.mastery[def.id] || 0;
    if (mLvl >= 10) continue;
    const probe = cloneState(state);
    probe.mastery[def.id] = mLvl + 1;
    const nextEv = evaluateBuild(probe, snapshot);
    cands.push({
      kind: 'mastery',
      id: def.id,
      name: def.name,
      short: def.short || def.name,
      from: mLvl,
      to: mLvl + 1,
      cost: 1,
      dDmg: nextEv.kpis.damagePerDay - curEv.kpis.damagePerDay,
      dNet: nextEv.kpis.netPerDay - curEv.kpis.netPerDay,
      nextNet: nextEv.kpis.netPerDay,
    });
  }
  return pickBestCandidate(cands, mode, curEv.kpis.netPerDay);
}

export function adviseNextLevelUps(state, snapshot = null, { horizonLevels = 3, objective = 'war' } = {}) {
  const mode = normalizeNextObjective(objective);
  const clampedHorizon = Math.max(1, Math.min(10, Math.round(Number(horizonLevels) || 3)));
  const baseEval = evaluateBuild(state, snapshot);
  const overBudget = baseEval.sp.left < 0 || baseEval.sp.masteryLeft < 0;

  // Always compute per-skill ROI heatmap for the chosen mode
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
    const gain = scoreStepDelta(baseEval, nextEv, mode);
    rawDeltas.push({
      id: def.id,
      name: def.name,
      short: def.short || def.name,
      from: lvl,
      to: lvl + 1,
      cost,
      dDmg,
      dNet,
      gain,
      eff: cost > 0 ? gain / cost : 0,
      nextNet: nextEv.kpis.netPerDay,
      locked: false,
    });
  }

  const maxEff = Math.max(1e-6, ...rawDeltas.map((x) => Math.max(0, x.eff)));
  const skillHeatmap = {};
  for (const item of rawDeltas) {
    skillHeatmap[item.id] = {
      ...item,
      heat: item.eff > 0 ? Math.round((item.eff / maxEff) * 100) : 0,
      label: item.eff > 0
        ? (mode === 'eco'
            ? `${fmtC(item.eff)}/SP`
            : mode === 'sust' && item.dDmg <= 1e-6
              ? `${fmtC(item.dNet / item.cost)}/SP`
              : `${(item.dDmg / item.cost / 1000).toFixed(2)}K/SP`)
        : '—',
    };
  }

  if (overBudget) {
    const overSp = baseEval.sp.left < 0;
    return {
      mode: 'next',
      objective: mode,
      horizonLevels: clampedHorizon,
      overBudget: true,
      feasible: false,
      verdict: 'OVER_BUDGET',
      badge: overSp ? `OVER SP (${baseEval.sp.left})` : `OVER MASTERY (${baseEval.sp.masteryLeft})`,
      title: overSp
        ? `Over SP budget by ${Math.abs(baseEval.sp.left)} SP (${baseEval.sp.used}/${baseEval.sp.budget})`
        : `Over Mastery budget by ${Math.abs(baseEval.sp.masteryLeft)} (${baseEval.sp.masteryUsed}/${baseEval.sp.masteryBudget})`,
      body: 'Raise Player Level, lower locked skills/mastery, or run a preset to return to a legal budget.',
      baseEval,
      finalEval: baseEval,
      proposedEval: baseEval,
      proposedState: cloneState(state),
      pathSteps: [],
      recommendedSkill: null,
      recommendedToLevel: 0,
      skillHeatmap,
    };
  }

  // Sequential level-by-level path planner (supports SP up to Lv.50 AND Mastery at Lv.50+)
  const sim = cloneState(state);
  let spBank = Math.max(0, Math.floor(baseEval.sp.left));
  let mastBank = Math.max(0, Math.floor(baseEval.sp.masteryLeft));
  let prevStepEv = baseEval;
  const pathSteps = [];
  let firstPick = null;
  let step0StateAfter = null;

  const startK = (spBank > 0 || mastBank > 0) ? 0 : 1;
  for (let k = startK; k <= clampedHorizon; k++) {
    const lvl = state.level + k;
    sim.level = lvl;
    const spGained = k === 0 ? 0 : (lvl <= 50 ? 4 : 0);
    const mastGained = k === 0 ? 0 : (lvl > 50 ? 1 : 0);
    spBank += spGained;
    mastBank += mastGained;

    const picks = [];
    let holdTarget = null;

    if (spBank > 0) {
      const immediatePlan = findBestUpgradeForBudget(sim, snapshot, spBank, mode);
      let shouldHold = false;
      if (k < clampedHorizon && lvl < 50) {
        const lookaheadCap = spBank + 4 * Math.min(2, clampedHorizon - k);
        const curEvForHold = evaluateBuild(sim, snapshot);
        const futureCands = [];
        for (const def of SKILL_DEFS) {
          if (isSkillLocked(sim, def.id)) continue;
          const curLvl = sim.skills[def.id] || 0;
          if (curLvl >= getMaxForSkill(sim, snapshot, def.id)) continue;
          const cost = skillUpgradeCost(curLvl);
          if (cost <= spBank || cost > lookaheadCap) continue;
          sim.skills[def.id] = curLvl + 1;
          const nextEv = evaluateBuild(sim, snapshot);
          sim.skills[def.id] = curLvl;
          const dDmg = nextEv.kpis.damagePerDay - curEvForHold.kpis.damagePerDay;
          const dNet = nextEv.kpis.netPerDay - curEvForHold.kpis.netPerDay;
          futureCands.push({
            id: def.id,
            name: def.name,
            short: def.short || def.name,
            from: curLvl,
            to: curLvl + 1,
            cost,
            dDmg,
            dNet,
            nextNet: nextEv.kpis.netPerDay,
          });
        }
        const bestFuture = pickBestCandidate(futureCands, mode, curEvForHold.kpis.netPerDay);
        const curBestEff = immediatePlan.picks.length ? immediatePlan.gainPerSp : 0;
        if (bestFuture && (immediatePlan.picks.length === 0 || bestFuture.eff > curBestEff * 1.05)) {
          shouldHold = true;
          holdTarget = {
            id: bestFuture.id,
            name: bestFuture.name,
            short: bestFuture.short,
            from: bestFuture.from,
            to: bestFuture.to,
            cost: bestFuture.cost,
          };
        }
      }

      if (!shouldHold && immediatePlan.picks.length > 0) {
        for (const pk of immediatePlan.picks) {
          sim.skills[pk.id] = pk.to;
          picks.push(pk);
        }
        spBank = immediatePlan.remaining;
      }
    }

    while (mastBank > 0) {
      const mPick = findBestMasteryPick(sim, snapshot, mode);
      if (!mPick) break;
      sim.mastery[mPick.id] = mPick.to;
      mastBank -= 1;
      picks.push(mPick);
    }

    const stepEv = evaluateBuild(sim, snapshot);
    const dDmg = stepEv.kpis.damagePerDay - prevStepEv.kpis.damagePerDay;
    const dNet = stepEv.kpis.netPerDay - prevStepEv.kpis.netPerDay;
    const action = picks.length > 0 ? 'UPGRADE' : (holdTarget ? 'HOLD' : 'NONE');
    const stateAfter = cloneState(sim);

    if (k === 0 && action === 'UPGRADE') step0StateAfter = cloneState(sim);
    if (!firstPick && picks.length > 0) firstPick = picks[0];

    pathSteps.push({
      k,
      label: k === 0 ? 'Now' : `Lv.${lvl}`,
      level: lvl,
      spGained,
      mastGained,
      spLeftAfter: spBank,
      mastLeftAfter: mastBank,
      action,
      picks,
      holdTarget,
      dmgPerDay: stepEv.kpis.damagePerDay,
      netPerDay: stepEv.kpis.netPerDay,
      dDmg,
      dNet,
      stateAfter,
    });
    prevStepEv = stepEv;
  }

  const finalEval = prevStepEv;
  const proposedState = step0StateAfter || cloneState(state);

  return {
    mode: 'next',
    objective: mode,
    horizonLevels: clampedHorizon,
    overBudget: false,
    feasible: true,
    verdict: firstPick ? 'SPEND_NOW' : 'SAVE_SP',
    baseEval,
    finalEval,
    proposedEval: step0StateAfter ? evaluateBuild(step0StateAfter, snapshot) : baseEval,
    proposedState,
    pathSteps,
    recommendedSkill: firstPick?.id || null,
    recommendedToLevel: firstPick?.to || 0,
    skillHeatmap,
  };
}
