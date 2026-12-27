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
  { key: 'common', label: 'Common', typicalPct: 4.5, range: '3–6%' },
  { key: 'uncommon', label: 'Uncommon', typicalPct: 9.5, range: '7–12%' },
  { key: 'rare', label: 'Rare', typicalPct: 16.5, range: '13–20%' },
  { key: 'epic', label: 'Epic', typicalPct: 25.5, range: '21–30%' },
  { key: 'legendary', label: 'Legendary', typicalPct: 38, range: '31–45%' },
  { key: 'mythic', label: 'Mythic', typicalPct: 55.5, range: '46–65%' },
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

// Bitmask trait flags for zero-allocation hot-path placement evaluation
const F1_LOYAL = 1 << 0;
const F1_LONER = 1 << 1;
const F1_SOCIABLE = 1 << 2;
const F1_COMIC = 1 << 3;
const F1_FOREMAN = 1 << 4;
const F1_BULLY = 1 << 5;
const F1_MENTOR = 1 << 6;
const F1_RIVAL = 1 << 7;
const F1_PRIMA_DONNA = 1 << 8;
const F1_ENVIOUS = 1 << 9;
const F1_CRAFTSMAN = 1 << 10;
const F1_LABORER = 1 << 11;
const F1_QUICK_STUDY = 1 << 12;
const F1_STOCKPILER = 1 << 13;
const F1_TALKS_TO_MACHINES = 1 << 14;
const F1_CLAUSTROPHOBE = 1 << 15;
const F1_PATRIOT = 1 << 16;
const F1_HOMESICK = 1 << 17;
const F1_EXPAT = 1 << 18;
const F1_TAX_SHY = 1 << 19;
const F1_STATIST = 1 << 20;
const F1_XENOPHOBE = 1 << 21;
const F1_COSMOPOLITAN = 1 << 22;
const F1_NATIONALIST = 1 << 23;
const F1_GIRL_POWER = 1 << 24;
const F1_BAND_OF_BROTHERS = 1 << 25;
const F1_MAN_HATER = 1 << 26;
const F1_MISOGYNIST = 1 << 27;

const F2_VETERAN = 1 << 0;
const F2_DIAMOND = 1 << 1;
const F2_BURNOUT = 1 << 2;
const F2_HABIT = 1 << 3;
const F2_ANCHOR = 1 << 4;
const F2_HANDY = 1 << 5;
const F2_IMPROVISER = 1 << 6;

function hasDiamondProdTrait(emp) {
  if (!Array.isArray(emp?.traits)) return false;
  for (let i = 0; i < emp.traits.length; i++) {
    const t = emp.traits[i];
    const code = typeof t === 'string' ? t : t?.code;
    if (code === 'diamondInTheRough') {
      const arg = typeof t === 'object' ? t?.arg : null;
      if (!arg || String(arg) === 'production') return true;
    }
  }
  return false;
}

function resolveEmployeeTenureInfo(emp, nowMs = Date.now()) {
  let hasVet = false;
  let hasBurn = false;
  let hasHabit = false;
  const hasDiaProd = hasDiamondProdTrait(emp);
  if (Array.isArray(emp?.traits)) {
    for (let i = 0; i < emp.traits.length; i++) {
      const t = emp.traits[i];
      const code = typeof t === 'string' ? t : t?.code;
      if (code === 'veteran') hasVet = true;
      else if (code === 'burnout') hasBurn = true;
      else if (code === 'creatureOfHabit') hasHabit = true;
    }
  }
  const hasTenureCurve = hasVet || hasDiaProd || hasBurn || hasHabit;

  const veteranWas = Number(emp?.pct?.veteran) || 0;
  const habitWas = Number(emp?.pct?.creatureOfHabit) || 0;
  const diamondProdWas = Number(emp?.flat?.diamondInTheRough) || 0;
  const burnoutWas = Number(emp?.flat?.burnout) || 0;

  let currentTenureDays = 0;
  if (hasTenureCurve) {
    const movedMs = Number(emp?.lastMovedAtMs);
    const createdMs = Number(emp?.createdAtMs);
    const rawTs = Number.isFinite(movedMs) && movedMs > 0
      ? movedMs
      : Number.isFinite(createdMs) && createdMs > 0
        ? createdMs
        : NaN;
    if (Number.isFinite(rawTs)) {
      currentTenureDays = Math.max(0, (nowMs - rawTs) / 86_400_000);
    } else if (habitWas < 0) {
      currentTenureDays = 0;
    } else if (veteranWas > 0) {
      currentTenureDays = 30;
    } else if (diamondProdWas > 0) {
      currentTenureDays = Math.min(4, Math.round(diamondProdWas)) * 10;
    } else if (burnoutWas < 0) {
      currentTenureDays = Math.min(3, Math.round(Math.abs(burnoutWas))) * 20;
    } else {
      currentTenureDays = HABIT_PENALTY_DAYS;
    }

    // Clamp to match observed Day-1 live contributions so staying Day-1 delta === 0
    if (hasVet) {
      if (veteranWas > 0) {
        if (currentTenureDays < 30) currentTenureDays = 30;
      } else if (currentTenureDays >= 30) {
        currentTenureDays = 29.99;
      }
    }
    if (hasHabit) {
      if (habitWas < 0) {
        if (currentTenureDays > HABIT_PENALTY_DAYS - 0.01) currentTenureDays = HABIT_PENALTY_DAYS - 0.01;
      } else if (currentTenureDays < HABIT_PENALTY_DAYS) {
        currentTenureDays = HABIT_PENALTY_DAYS;
      }
    }
    if (hasDiaProd) {
      const tier = clamp(Math.round(diamondProdWas), 0, 4);
      const lo = tier * 10;
      const hi = tier < 4 ? (tier + 1) * 10 - 0.01 : Infinity;
      currentTenureDays = clamp(currentTenureDays, lo, hi);
    }
    if (hasBurn) {
      const tier = clamp(Math.round(Math.abs(burnoutWas)), 0, 3);
      const lo = tier * 20;
      const hi = tier < 3 ? (tier + 1) * 20 - 0.01 : Infinity;
      currentTenureDays = clamp(currentTenureDays, lo, hi);
    }
  }

  return {
    hasVet,
    hasDiaProd,
    hasBurn,
    hasHabit,
    hasTenureCurve,
    veteranWas,
    habitWas,
    diamondProdWas,
    burnoutWas,
    currentTenureDays,
  };
}

function buildEmpFastMeta(emp, homeFx, nowMs = Date.now()) {
  let f1 = 0;
  let f2 = 0;
  let specialistItem = null;
  let oldFriendsId = null;
  let nemesisId = null;
  let sweetheartsId = null;

  if (Array.isArray(emp?.traits)) {
    for (let i = 0; i < emp.traits.length; i++) {
      const t = emp.traits[i];
      const code = typeof t === 'string' ? t : t?.code;
      const arg = typeof t === 'object' ? t?.arg : null;
      switch (code) {
        case 'loyal': f1 |= F1_LOYAL; break;
        case 'loner': f1 |= F1_LONER; break;
        case 'sociable': f1 |= F1_SOCIABLE; break;
        case 'comic': f1 |= F1_COMIC; break;
        case 'foreman': f1 |= F1_FOREMAN; break;
        case 'bully': f1 |= F1_BULLY; break;
        case 'mentor': f1 |= F1_MENTOR; break;
        case 'rival': f1 |= F1_RIVAL; break;
        case 'primaDonna': f1 |= F1_PRIMA_DONNA; break;
        case 'envious': f1 |= F1_ENVIOUS; break;
        case 'craftsman': f1 |= F1_CRAFTSMAN; break;
        case 'laborer': f1 |= F1_LABORER; break;
        case 'quickStudy': f1 |= F1_QUICK_STUDY; break;
        case 'stockpiler': f1 |= F1_STOCKPILER; break;
        case 'talksToMachines': f1 |= F1_TALKS_TO_MACHINES; break;
        case 'claustrophobe': f1 |= F1_CLAUSTROPHOBE; break;
        case 'patriot': f1 |= F1_PATRIOT; break;
        case 'homesick': f1 |= F1_HOMESICK; break;
        case 'expat': f1 |= F1_EXPAT; break;
        case 'taxShy': f1 |= F1_TAX_SHY; break;
        case 'statist': f1 |= F1_STATIST; break;
        case 'xenophobe': f1 |= F1_XENOPHOBE; break;
        case 'cosmopolitan': f1 |= F1_COSMOPOLITAN; break;
        case 'nationalist': f1 |= F1_NATIONALIST; break;
        case 'girlPower': f1 |= F1_GIRL_POWER; break;
        case 'bandOfBrothers': f1 |= F1_BAND_OF_BROTHERS; break;
        case 'manHater': f1 |= F1_MAN_HATER; break;
        case 'misogynist': f1 |= F1_MISOGYNIST; break;
        case 'veteran': f2 |= F2_VETERAN; break;
        case 'diamondInTheRough': break;
        case 'burnout': f2 |= F2_BURNOUT; break;
        case 'creatureOfHabit': f2 |= F2_HABIT; break;
        case 'anchor': f2 |= F2_ANCHOR; break;
        case 'handy': f2 |= F2_HANDY; break;
        case 'improviser': f2 |= F2_IMPROVISER; break;
        case 'specialist': if (arg) specialistItem = String(arg); break;
        case 'oldFriends': if (arg) oldFriendsId = String(arg); break;
        case 'nemesis': if (arg) nemesisId = String(arg); break;
        case 'sweethearts': if (arg) sweetheartsId = String(arg); break;
        default: break;
      }
    }
  }

  const baseModel = (emp.P / PROD_DIVISOR) * (1 + emp.B / 100);
  const scale = emp.ptsH > 0 && baseModel > 0 ? emp.ptsH / baseModel : 1;
  const curToolPct = Number(emp.pct?.tool) || (emp.tool && isWorkingTool(emp.tool) ? emp.tool.bonusPct : 0);
  const curHolds = Boolean(curToolPct > 0 || (emp.tool && isWorkingTool(emp.tool)));
  const isHandy = Boolean(f2 & F2_HANDY);
  const isImproviser = Boolean(f2 & F2_IMPROVISER);
  const curToolTraitContribution = curHolds
    ? curToolPct + (isHandy ? HANDY_BONUS_PCT : 0)
    : isImproviser
      ? IMPROVISER_BARE_PCT
      : 0;
  const ti = resolveEmployeeTenureInfo(emp, nowMs);
  if (ti.hasDiaProd) f2 |= F2_DIAMOND;
  const homeSpecPct = clamp(Number(homeFx?.effects?.Specialization?.pct) || 0, 0, MAX_SPEC_PCT);
  const specSpeed = f1 & F1_QUICK_STUDY ? 2 : 1;
  const hasMoveTenureCurve = ti.hasTenureCurve;
  const hasSocialTrait = Boolean(
    f1 & (
      F1_LONER | F1_SOCIABLE | F1_COMIC | F1_FOREMAN | F1_BULLY | F1_MENTOR |
      F1_RIVAL | F1_PRIMA_DONNA | F1_ENVIOUS | F1_TALKS_TO_MACHINES |
      F1_XENOPHOBE | F1_COSMOPOLITAN | F1_NATIONALIST |
      F1_GIRL_POWER | F1_BAND_OF_BROTHERS | F1_MAN_HATER | F1_MISOGYNIST
    ) || oldFriendsId || nemesisId || sweetheartsId
  );

  return {
    emp,
    f1,
    f2,
    isLoyal: Boolean(f1 & F1_LOYAL),
    isHandy,
    isImproviser,
    specialistItem,
    oldFriendsId,
    nemesisId,
    sweetheartsId,
    scale,
    curToolPct,
    curToolTraitContribution,
    tenureInfo: ti,
    currentTenureDays: ti.currentTenureDays,
    veteranWas: ti.veteranWas,
    habitWas: ti.habitWas,
    diamondProdWas: ti.diamondProdWas,
    burnoutWas: ti.burnoutWas,
    tenureFlatWas: ti.diamondProdWas + ti.burnoutWas,
    homeFlat: homeFx.flat,
    homePct: homeFx.pct,
    homeHappy: homeFx.happy,
    homeSpecPct,
    specSpeed,
    hasTenureCurve: ti.hasTenureCurve,
    hasMoveTenureCurve,
    hasSocialTrait,
    profileKey: [
      f1, f2,
      specialistItem || '', oldFriendsId || '', nemesisId || '', sweetheartsId || '',
      emp.nationality || '', emp.gender || '',
      emp.S || 0, emp.wage || 0, emp.P || 0, emp.B || 0, emp.H || 0,
      emp.companyId || '', curToolPct,
    ].join('|'),
  };
}

/**
 * Zero-allocation exact twin of `evaluatePlacementEffects` returning raw totals
 * (excluding Specialization pct, which is added inline in the day loop).
 */
function evaluatePlacementTotalsFast(meta, staff, selfIdx, comp, empMetaById, outTotals) {
  const emp = meta.emp;
  const f1 = meta.f1;
  const isLoyal = meta.isLoyal;
  const item = comp.itemCode;
  const empNat = emp.nationality;
  const empS = emp.S;
  const empWage = emp.wage;
  const n = staff.length - 1;

  let flat = 0;
  let pct = comp.companyBonusPct || 0;
  let happy = 0;
  let extraEngineHourlyPP = 0;

  const addHappy = (h) => {
    happy += isLoyal && h < 0 ? h * 0.5 : h;
  };

  if (comp.taxPct) addHappy(-comp.taxPct);
  if (comp.isFull && !(f1 & F1_STOCKPILER)) addHappy(-10);

  let compatriots = 0;
  let foreignNatCount = 0;
  let hasLowerS = false;
  let hasHigherS = false;
  let allLowerWage = true;
  let betterPaidCount = 0;
  let femaleCount = 0;
  let maleCount = 0;
  let hasOldFriends = false;
  let hasNemesis = false;
  let hasSweethearts = false;

  const ofId = meta.oldFriendsId;
  const nmId = meta.nemesisId;
  const swId = meta.sweetheartsId;
  let firstForeignNat = null;
  let secondForeignNat = null;

  for (let i = 0; i < staff.length; i++) {
    if (i === selfIdx) continue;
    const o = staff[i];
    const om = empMetaById.get(o.id);
    const of1 = om.f1;

    const oNat = o.nationality;
    if (oNat) {
      if (oNat === empNat) {
        compatriots++;
      } else {
        if (foreignNatCount === 0) {
          firstForeignNat = oNat;
          foreignNatCount = 1;
        } else if (foreignNatCount === 1) {
          if (oNat !== firstForeignNat) {
            secondForeignNat = oNat;
            foreignNatCount = 2;
          }
        } else if (oNat !== firstForeignNat && oNat !== secondForeignNat) {
          let seen = false;
          for (let j = 0; j < i; j++) {
            if (j === selfIdx) continue;
            if (staff[j].nationality === oNat) {
              seen = true;
              break;
            }
          }
          if (!seen) foreignNatCount++;
        }
      }
    }

    if (o.S < empS) hasLowerS = true;
    else if (o.S > empS) hasHigherS = true;

    if (o.wage >= empWage) {
      allLowerWage = false;
      if (o.wage > empWage) betterPaidCount++;
    }

    if (o.gender === 'female') femaleCount++;
    else if (o.gender === 'male') maleCount++;

    if (ofId && o.id === ofId) hasOldFriends = true;
    if (nmId && o.id === nmId) hasNemesis = true;
    if (swId && o.id === swId) hasSweethearts = true;

    if (of1 & F1_COMIC) addHappy(10);
    if (of1 & F1_FOREMAN) addHappy(9);
    if (of1 & F1_BULLY) addHappy(-10);
    if ((of1 & F1_MENTOR) && empS < o.S) flat += 2;
  }

  if ((f1 & F1_XENOPHOBE) && foreignNatCount > 0) { flat -= 2; addHappy(-5); }
  if ((f1 & F1_COSMOPOLITAN) && foreignNatCount > 0) flat += Math.min(2 * foreignNatCount, 4);
  if ((f1 & F1_NATIONALIST) && n > 0 && compatriots >= n / 2) addHappy(10);
  if ((f1 & F1_LONER) && n === 0) { pct += 100; addHappy(5); }
  if (f1 & F1_SOCIABLE) {
    pct += Math.min(25 * n, 50);
    if (n === 0) addHappy(-10);
  }
  if ((f1 & F1_COMIC) && n > 0) flat -= 1;
  if ((f1 & F1_BULLY) && n > 0) flat += 2;
  if ((f1 & F1_MENTOR) && hasLowerS) flat -= 1;
  if (f1 & F1_RIVAL) flat += hasHigherS ? 3 : -1;
  if (f1 & F1_PRIMA_DONNA) {
    if (allLowerWage) pct += 20;
    else addHappy(-10);
  }
  if ((f1 & F1_ENVIOUS) && betterPaidCount > 0) addHappy(-Math.min(5 * betterPaidCount, 10));

  if (hasOldFriends) pct += 15;
  if (hasNemesis) pct -= 15;
  if (hasSweethearts) pct += 20;

  if ((f1 & F1_GIRL_POWER) && femaleCount > 0) pct += Math.min(15 * femaleCount, 30);
  if ((f1 & F1_BAND_OF_BROTHERS) && maleCount > 0) pct += Math.min(15 * maleCount, 30);
  if ((f1 & F1_MAN_HATER) && maleCount > 0) pct -= Math.min(15 * maleCount, 30);
  if ((f1 & F1_MISOGYNIST) && femaleCount > 0) pct -= Math.min(15 * femaleCount, 30);

  if (meta.specialistItem === item) { flat += 3; addHappy(5); }
  if (f1 & F1_CRAFTSMAN) flat += comp.isRaw ? -1 : 3;
  if (f1 & F1_LABORER) flat += comp.isRaw ? 3 : -1;
  if ((f1 & F1_TALKS_TO_MACHINES) && n === 0) extraEngineHourlyPP = Number(comp.autoEngineLvl) || 0;
  if ((f1 & F1_CLAUSTROPHOBE) && (comp.storageLvl || 0) <= 2) pct -= 20;
  if ((f1 & F1_PATRIOT) && comp.coreCountryId && comp.coreCountryId === empNat) { flat += 2; addHappy(10); }
  if (comp.countryId && empNat && comp.countryId !== empNat) {
    if (f1 & F1_HOMESICK) { flat -= 2; addHappy(-10); }
    if (f1 & F1_EXPAT) flat += 2;
  }
  if ((f1 & F1_TAX_SHY) && comp.taxPct > 0) pct -= Math.min(comp.taxPct, 30);
  if ((f1 & F1_STATIST) && comp.taxPct >= 20) addHappy(6);

  outTotals.flat = flat;
  outTotals.pct = pct;
  outTotals.happy = happy;
  outTotals.extraEngineHourlyPP = extraEngineHourlyPP;
}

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
      const sortedVals = merged.map((p) => p.price).sort((a, b) => a - b);
      const midIdx = Math.floor(sortedVals.length / 2);
      const minV = sortedVals[0];
      const maxV = sortedVals[sortedVals.length - 1];
      const medianV =
        sortedVals.length % 2 === 1
          ? sortedVals[midIdx]
          : (sortedVals[midIdx - 1] + sortedVals[midIdx]) / 2;
      if (medianV > 0) {
        histRangePct = ((maxV - minV) / medianV) * 100;
        vsHistMeanPct = ((midPrice - medianV) / medianV) * 100;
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
  { dayIndex = 1, toolOverride = undefined, ignoreSpecialization = false, nowMs = Date.now(), tenureInfo = null } = {}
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

  // Symmetric tenure curves: staying advances from `currentTenureDays`, moving resets to day 0
  const ti = tenureInfo || resolveEmployeeTenureInfo(emp, nowMs);
  if (ti.hasTenureCurve) {
    const tenureDay = moved ? dayIndex - 1 : ti.currentTenureDays + (dayIndex - 1);
    if (ti.hasVet) pctDelta += (tenureDay >= 30 ? 20 : 0) - ti.veteranWas;
    if (ti.hasHabit) pctDelta += (tenureDay < HABIT_PENALTY_DAYS ? -HABIT_PENALTY_PCT : 0) - ti.habitWas;
    if (ti.hasDiaProd) flatDelta += Math.min(4, Math.floor(tenureDay / 10)) - ti.diamondProdWas;
    if (ti.hasBurn) flatDelta += -Math.min(3, Math.floor(tenureDay / 20)) - ti.burnoutWas;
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
  const ptsH = Math.max(0, (P / PROD_DIVISOR) * (1 + B / 100) * scale);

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
  ownerSkills = null,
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

  // Self-Work recommendation: prioritize covering deficit raw-material companies first,
  // then show the highest-profit company for any remaining (or all) daily energy.
  const prodTotal = Math.max(1, Number(ownerSkills?.prodTotal) || 30);
  const prodLevel = Number(ownerSkills?.prodLevel) || 0;
  const dailyEnergyRegen = Math.max(10, (Number(ownerSkills?.energyHourlyRegen) || 10) * 24);
  const maxDailyWorks = Math.floor(dailyEnergyRegen / 10);

  const selfWorkOptions = companies.map((c) => {
    const bonusPct = Number.isFinite(Number(c.selfWorkBonusPct)) ? Number(c.selfWorkBonusPct) : (Number(c.companyBonusPct) || 0);
    const ppPerWork = prodTotal * (1 + bonusPct / 100);
    const econ = econByCode.get(c.itemCode);
    const ccPerPP = econ ? econ.realCcPerPP : 0;
    const ccPerWork = ppPerWork * ccPerPP;
    const ppPerUnit = Number(gameItems?.[c.itemCode]?.productionPoints) || econ?.ppPerUnit || 1;
    const unitsPerWork = ppPerUnit > 0 ? ppPerWork / ppPerUnit : 0;
    return {
      company: c,
      itemCode: c.itemCode,
      itemLabel: formatItemLabel(c.itemCode),
      bonusPct,
      ppPerWork,
      unitsPerWork,
      ccPerWork,
      dailyProfitCC: ccPerWork * maxDailyWorks,
      isFull: Boolean(c.isFull),
    };
  });

  const rankedSelfWork = [...selfWorkOptions].sort((a, b) => {
    if (a.isFull !== b.isFull) return a.isFull ? 1 : -1;
    const profitDiff = b.ccPerWork - a.ccPerWork;
    if (Math.abs(profitDiff) > 1e-6) return profitDiff;
    return b.bonusPct - a.bonusPct;
  });

  const bestProfit = rankedSelfWork[0] || null;
  const secondBestProfit = bestProfit
    ? rankedSelfWork.find((x) => x.company.id !== bestProfit.company.id) || null
    : null;

  const deficitPriorities = [];
  if (!selfSufficiency.isSelfSufficient) {
    for (const r of selfSufficiency.rawBalance) {
      if (r.isCovered) continue;
      const matching = selfWorkOptions
        .filter((o) => o.itemCode === r.matCode)
        .sort((a, b) => {
          if (Math.abs(b.bonusPct - a.bonusPct) > 1e-6) return b.bonusPct - a.bonusPct;
          if (a.isFull !== b.isFull) return a.isFull ? 1 : -1;
          return b.ccPerWork - a.ccPerWork;
        });
      const cand = matching[0] || null;
      if (cand) {
        const worksNeeded = Math.max(1, Math.ceil(r.deficitPP / Math.max(1, cand.ppPerWork)));
        deficitPriorities.push({
          hasCompany: true,
          matCode: r.matCode,
          matLabel: r.label,
          deficitPerDay: r.deficitPerDay,
          buyCostPerDay: r.buyCostPerDay,
          company: cand.company,
          bonusPct: cand.bonusPct,
          ppPerWork: cand.ppPerWork,
          ccPerWork: cand.ccPerWork,
          worksNeeded,
          energyNeeded: worksNeeded * 10,
        });
      } else {
        deficitPriorities.push({
          hasCompany: false,
          matCode: r.matCode,
          matLabel: r.label,
          deficitPerDay: r.deficitPerDay,
          buyCostPerDay: r.buyCostPerDay,
          company: null,
          worksNeeded: 0,
          energyNeeded: 0,
        });
      }
    }
  }

  const totalDeficitWorks = deficitPriorities.reduce((sum, p) => sum + (p.hasCompany ? p.worksNeeded : 0), 0);
  const totalDeficitEnergy = totalDeficitWorks * 10;
  const remainingWorks = Math.max(0, maxDailyWorks - totalDeficitWorks);
  const remainingEnergy = remainingWorks * 10;

  return {
    currentDailyCC,
    currentDailyPP,
    companyCount: companies.length,
    employeeCount: validEmps.length,
    pricingMode,
    selfSufficiency,
    selfWork: {
      prodLevel,
      prodTotal,
      dailyEnergyRegen,
      maxDailyWorks,
      bestProfit,
      secondBestProfit,
      deficitPriorities,
      hasActionableDeficit: deficitPriorities.some((p) => p.hasCompany),
      totalDeficitWorks,
      totalDeficitEnergy,
      remainingWorks,
      remainingEnergy,
    },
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
/**
 * Internal generator runner powering both synchronous `optimizeFullPortfolio()`
 * and non-blocking `optimizeFullPortfolioAsync()`.
 */
function* optimizeFullPortfolioRunner({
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

  // Baseline home placement effects (anchored to actual initial companies) + precomputed bitmask metadata
  const evalNowMs = Date.now();
  const homeEffectsById = new Map();
  const empMetaById = new Map();
  for (const e of validEmps) {
    const comp = compById.get(e.companyId);
    const others = membersOf(e.companyId, initialAssign).filter((o) => o.id !== e.id);
    const homeFx = evaluatePlacementEffects(e, others, comp);
    homeEffectsById.set(e.id, homeFx);
    empMetaById.set(e.id, buildEmpFastMeta(e, homeFx, evalNowMs));
  }

  // Memoized virtual company views per (companyId, itemCode)
  const virtualCompCache = new Map();
  const getVirtualComp = (cid, itemCode) => {
    const baseComp = compById.get(cid);
    const code = itemCode || baseComp.itemCode;
    if (code === baseComp.itemCode) return baseComp;
    const key = `${cid}\0${code}`;
    let vc = virtualCompCache.get(key);
    if (!vc) {
      vc = withCompanyItem(baseComp, code, gameItems);
      virtualCompCache.set(key, vc);
    }
    return vc;
  };

  // Scratch struct reused across zero-allocation hot-loop calls
  const scratchTotals = { flat: 0, pct: 0, happy: 0, extraEngineHourlyPP: 0 };

  // Precomputed item raw-need lookup for O(1) self-sufficiency updates
  const itemMetaByCode = new Map();
  for (const code of Object.keys(gameItems || {})) {
    const cfg = gameItems[code] || {};
    const ppPerUnit = Number(cfg.productionPoints) || 1;
    const needs = cfg.productionNeeds && typeof cfg.productionNeeds === 'object'
      ? Object.entries(cfg.productionNeeds).filter(([, q]) => (Number(q) || 0) > 0)
      : [];
    itemMetaByCode.set(code, {
      ppPerUnit,
      invPPPerUnit: ppPerUnit > 0 ? 1 / ppPerUnit : 0,
      needEntries: needs.map(([mat, q]) => [mat, Number(q) || 0]),
    });
  }

  // Ultra-fast zero-allocation company summary: hoists trait evaluation OUTSIDE the day loop!
  const evaluateCompanySummaryFast = (cid, itemCode, staff, toolMap) => {
    const baseComp = compById.get(cid);
    const code = itemCode || baseComp.itemCode;
    const comp = getVirtualComp(cid, code);
    const realCcPerPP = getRealCcPerPP(code);
    const effCcPerPP = getEffCcPerPP(code);
    const passiveEngineDayPP = (Number(comp.autoEngineLvl) || 0) * 24;

    let day1PP = passiveEngineDayPP;
    let steadyPP = passiveEngineDayPP;
    let horizonPP = passiveEngineDayPP * days;

    for (let sIdx = 0; sIdx < staff.length; sIdx++) {
      const emp = staff[sIdx];
      const meta = empMetaById.get(emp.id);
      evaluatePlacementTotalsFast(meta, staff, sIdx, comp, empMetaById, scratchTotals);

      const moved = cid !== emp.companyId;
      let baseFlatDelta = scratchTotals.flat - meta.homeFlat;
      let basePctDelta = scratchTotals.pct - meta.homePct;

      const t0 = moved ? 0 : meta.currentTenureDays;
      if (meta.hasTenureCurve) {
        baseFlatDelta -= meta.diamondProdWas + meta.burnoutWas;
        basePctDelta -= meta.veteranWas + meta.habitWas;
      }

      if (toolMap) {
        const recTool = toolMap[emp.id] || null;
        const newHolds = Boolean(recTool && isWorkingTool(recTool));
        const newToolContrib = newHolds
          ? (Number(recTool.bonusPct) || 0) + (meta.isHandy ? HANDY_BONUS_PCT : 0)
          : meta.isImproviser
            ? IMPROVISER_BARE_PCT
            : 0;
        basePctDelta += newToolContrib - meta.curToolTraitContribution;
      }

      const H = clamp(emp.H + scratchTotals.happy - meta.homeHappy, 0, 100);
      if (meta.f2 & F2_ANCHOR) {
        if (H < ANCHOR_THRESHOLD && emp.H >= ANCHOR_THRESHOLD) basePctDelta -= 50;
        else if (H >= ANCHOR_THRESHOLD && emp.H < ANCHOR_THRESHOLD) basePctDelta += 50;
      }
      basePctDelta += H - emp.H;

      const baseSpec = Number(emp.specializations?.[code]) || 0;
      const specSpeed = meta.specSpeed;
      let empMaxDay = 1;
      if (!ignoreSpecialization && baseSpec < MAX_SPEC_PCT) {
        const rampEnd = 1 + Math.ceil((MAX_SPEC_PCT - baseSpec) / specSpeed);
        if (rampEnd > empMaxDay) empMaxDay = rampEnd;
      }
      if (meta.hasTenureCurve) {
        if ((meta.f2 & F2_HABIT) && t0 < HABIT_PENALTY_DAYS) {
          const end = 1 + Math.ceil(HABIT_PENALTY_DAYS - t0);
          if (end > empMaxDay) empMaxDay = end;
        }
        if ((meta.f2 & F2_VETERAN) && t0 < 30) {
          const end = 1 + Math.ceil(30 - t0);
          if (end > empMaxDay) empMaxDay = end;
        }
        if ((meta.f2 & F2_DIAMOND) && t0 < 40) {
          const end = 1 + Math.ceil(40 - t0);
          if (end > empMaxDay) empMaxDay = end;
        }
        if ((meta.f2 & F2_BURNOUT) && t0 < 60) {
          const end = 1 + Math.ceil(60 - t0);
          if (end > empMaxDay) empMaxDay = end;
        }
      }
      if (empMaxDay > days) empMaxDay = days;

      const extraPP = scratchTotals.extraEngineHourlyPP;
      const scale = meta.scale;
      const empP = emp.P;
      const empB = emp.B;
      const hasTenure = meta.hasTenureCurve;
      const hasHabit = Boolean(meta.f2 & F2_HABIT);
      const hasVet = Boolean(meta.f2 & F2_VETERAN);
      const hasDia = Boolean(meta.f2 & F2_DIAMOND);
      const hasBurn = Boolean(meta.f2 & F2_BURNOUT);

      let empDay1PP = 0;
      let empSteadyPP = 0;
      let empHorizonPP = 0;

      for (let d = 1; d <= empMaxDay; d++) {
        const daySpec = ignoreSpecialization
          ? meta.homeSpecPct
          : clamp(baseSpec + (d - 1) * specSpeed, 0, MAX_SPEC_PCT);
        let fd = baseFlatDelta;
        let pd = basePctDelta + daySpec;
        if (hasTenure) {
          const td = t0 + (d - 1);
          if (hasVet && td >= 30) pd += 20;
          if (hasHabit && td < HABIT_PENALTY_DAYS) pd -= HABIT_PENALTY_PCT;
          if (hasDia && td >= 10) fd += Math.min(4, Math.floor(td / 10));
          if (hasBurn && td >= 20) fd -= Math.min(3, Math.floor(td / 20));
        }

        const P = empP + fd;
        const B = empB + pd;
        let ptsH = ((P > 1 ? P : 1) / PROD_DIVISOR) * (1 + B / 100) * scale;
        if (ptsH < 0) ptsH = 0;
        const dayEmpPP = (ptsH + extraPP) * 24;
        if (d === 1) empDay1PP = dayEmpPP;
        empSteadyPP = dayEmpPP;
        empHorizonPP += dayEmpPP;
      }

      if (empMaxDay < days) {
        empHorizonPP += (days - empMaxDay) * empSteadyPP;
      }

      day1PP += empDay1PP;
      steadyPP += empSteadyPP;
      horizonPP += empHorizonPP;
    }

    return {
      cid,
      itemCode: code,
      companyBonusPct: comp.companyBonusPct || 0,
      day1PP,
      steadyPP,
      horizonPP,
      day1RealCC: day1PP * realCcPerPP,
      steadyRealCC: steadyPP * realCcPerPP,
      steadyEffCC: steadyPP * effCcPerPP,
      horizonRealCC: horizonPP * realCcPerPP,
      horizonEffCC: horizonPP * effCcPerPP,
    };
  };

  // Helper: compute employee baseline (flat/pct/H/scale/habitMult) once for O(1) hammer scoring
  const computeEmpToolEvalBase = (emp, staff, selfIdx, comp, dayIndex) => {
    const meta = empMetaById.get(emp.id);
    evaluatePlacementTotalsFast(meta, staff, selfIdx, comp, empMetaById, scratchTotals);
    const moved = comp.id !== emp.companyId;
    let fd = scratchTotals.flat - meta.homeFlat;
    let pdNoTool = scratchTotals.pct - meta.homePct;
    if (meta.hasTenureCurve) {
      const t0 = moved ? 0 : meta.currentTenureDays;
      const td = t0 + (dayIndex - 1);
      fd -= meta.diamondProdWas + meta.burnoutWas;
      pdNoTool -= meta.veteranWas + meta.habitWas;
      if ((meta.f2 & F2_VETERAN) && td >= 30) pdNoTool += 20;
      if ((meta.f2 & F2_HABIT) && td < HABIT_PENALTY_DAYS) pdNoTool -= HABIT_PENALTY_PCT;
      if ((meta.f2 & F2_DIAMOND) && td >= 10) fd += Math.min(4, Math.floor(td / 10));
      if ((meta.f2 & F2_BURNOUT) && td >= 20) fd -= Math.min(3, Math.floor(td / 20));
    }
    const daySpec = ignoreSpecialization
      ? meta.homeSpecPct
      : clamp((Number(emp.specializations?.[comp.itemCode]) || 0) + (dayIndex - 1) * meta.specSpeed, 0, MAX_SPEC_PCT);
    pdNoTool += daySpec;

    const H = clamp(emp.H + scratchTotals.happy - meta.homeHappy, 0, 100);
    if (meta.f2 & F2_ANCHOR) {
      if (H < ANCHOR_THRESHOLD && emp.H >= ANCHOR_THRESHOLD) pdNoTool -= 50;
      else if (H >= ANCHOR_THRESHOLD && emp.H < ANCHOR_THRESHOLD) pdNoTool += 50;
    }
    pdNoTool += H - emp.H;
    // Strip current tool contribution so any candidate tool adds cleanly in O(1)
    pdNoTool -= meta.curToolTraitContribution;

    const P = emp.P + fd;
    const pFactor = ((P > 1 ? P : 1) / PROD_DIVISOR) * meta.scale;
    const bBase = emp.B + pdNoTool;
    const evalPtsH = (tool) => {
      const holds = Boolean(tool && isWorkingTool(tool));
      const contrib = holds
        ? (Number(tool.bonusPct) || 0) + (meta.isHandy ? HANDY_BONUS_PCT : 0)
        : meta.isImproviser
          ? IMPROVISER_BARE_PCT
          : 0;
      const v = pFactor * (1 + (bBase + contrib) / 100);
      return v > 0 ? v : 0;
    };
    return { evalPtsH, extraPP: scratchTotals.extraEngineHourlyPP };
  };

  // Evaluates a single company's daily series [0..days-1] (used ONLY for final report & breakEvenDay!)
  const evaluateCompanySeries = (cid, itemMap, empMap, toolMap) => {
    const baseComp = compById.get(cid);
    const itemCode = itemMap[cid] || baseComp.itemCode;
    const comp = getVirtualComp(cid, itemCode);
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

    let steadyDay = 1;
    for (const e of staff) {
      const meta = empMetaById.get(e.id);
      const moved = comp.id !== e.companyId;
      if (!ignoreSpecialization) {
        const baseSpec = Number(e.specializations?.[itemCode]) || 0;
        if (baseSpec < MAX_SPEC_PCT) {
          const rampEnd = 1 + Math.ceil((MAX_SPEC_PCT - baseSpec) / meta.specSpeed);
          if (rampEnd > steadyDay) steadyDay = rampEnd;
        }
      }
      if (meta.hasTenureCurve) {
        const t0 = moved ? 0 : meta.currentTenureDays;
        if ((meta.f2 & F2_HABIT) && t0 < HABIT_PENALTY_DAYS) {
          const end = 1 + Math.ceil(HABIT_PENALTY_DAYS - t0);
          if (end > steadyDay) steadyDay = end;
        }
        if ((meta.f2 & F2_VETERAN) && t0 < 30) {
          const end = 1 + Math.ceil(30 - t0);
          if (end > steadyDay) steadyDay = end;
        }
        if ((meta.f2 & F2_DIAMOND) && t0 < 40) {
          const end = 1 + Math.ceil(40 - t0);
          if (end > steadyDay) steadyDay = end;
        }
        if ((meta.f2 & F2_BURNOUT) && t0 < 60) {
          const end = 1 + Math.ceil(60 - t0);
          if (end > steadyDay) steadyDay = end;
        }
      }
    }
    const maxEvalDay = Math.min(days, steadyDay);

    for (let d = 1; d <= maxEvalDay; d++) {
      let dayPP = passiveEngineDayPP;
      for (const e of staff) {
        const others = staff.filter((o) => o.id !== e.id);
        const toolOverride = toolMap ? toolMap[e.id] || null : undefined;
        const meta = empMetaById.get(e.id);
        const out = computeEmployeePlacementOutput(e, others, comp, homeEffectsById.get(e.id), {
          dayIndex: d,
          toolOverride,
          ignoreSpecialization,
          nowMs: evalNowMs,
          tenureInfo: meta.tenureInfo,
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
  // Uses O(1) precomputed employee baselines so evaluating every tool is 3 float ops!
  const toolEvalDay = Math.min(days, 10);
  const solveToolsForState = (itemMap, empMap, staffMapOverride = null) => {
    const assigned = {};
    const poolToAssign = includeEquippedReassign
      ? [...allTools]
      : allTools.filter((t) => t.source === 'inventory');

    // Precompute staff arrays & O(1) tool evaluators once per employee
    const staffByCidLocal = staffMapOverride || (() => {
      const m = new Map(companies.map((c) => [c.id, []]));
      for (const e of validEmps) m.get(empMap[e.id]).push(e);
      return m;
    })();
    const evalBaseByEmpId = new Map();
    for (const c of companies) {
      const staff = staffByCidLocal.get(c.id) || [];
      const vc = getVirtualComp(c.id, itemMap[c.id]);
      for (let i = 0; i < staff.length; i++) {
        evalBaseByEmpId.set(staff[i].id, computeEmpToolEvalBase(staff[i], staff, i, vc, toolEvalDay));
      }
    }

    if (!includeEquippedReassign) {
      for (const emp of validEmps) {
        if (emp.tool && isWorkingTool(emp.tool)) {
          const ev = evalBaseByEmpId.get(emp.id);
          if (ev.evalPtsH(emp.tool) >= ev.evalPtsH(null) - 1e-5) {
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
      const shortGoalItems = new Set();
      if (goalTargets.length > 0) {
        const barePPByItem = new Map();
        for (const c of companies) {
          const ic = itemMap[c.id];
          const vc = getVirtualComp(c.id, ic);
          const staff = staffByCidLocal.get(c.id) || [];
          let dayPP = (Number(vc.autoEngineLvl) || 0) * 24;
          for (let i = 0; i < staff.length; i++) {
            const e = staff[i];
            const kept = !includeEquippedReassign ? assigned[e.id] || null : null;
            const ev = evalBaseByEmpId.get(e.id);
            dayPP += (ev.evalPtsH(kept) + ev.extraPP) * 24;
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
        const realCcPerPP = getRealCcPerPP(itemCode);
        const isShortGoal = shortGoalItems.has(itemCode);
        if (realCcPerPP <= 0 && !isShortGoal) return poolToAssign.map(() => 0);
        const unitWeight = Math.max(0, realCcPerPP) + (isShortGoal ? 50 : 0);
        const keptExisting = !includeEquippedReassign ? assigned[emp.id] || null : null;
        const ev = evalBaseByEmpId.get(emp.id);
        const refOut = ev.evalPtsH(keptExisting);
        const curToolPct = emp.tool && isWorkingTool(emp.tool) ? Number(emp.tool.bonusPct) || 0 : -1;

        return poolToAssign.map((tool) => {
          if (keptExisting && (Number(keptExisting.bonusPct) || 0) >= (Number(tool.bonusPct) || 0)) return 0;
          const deltaPP = ev.evalPtsH(tool) - refOut;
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

    // Self-Sufficiency hammer polish (O(1) per swap using precomputed item PP totals)
    if (goalTargets.length > 0 && validEmps.length > 0 && poolToAssign.length > 0) {
      const ownerProdTot = Math.max(1, Number(ownerSkills?.prodTotal) || 30);
      const maxCompB = companies.reduce((m, c) => Math.max(m, Number(c.baseCompanyBonusPct) || 0), 0);
      const ppByItem = new Map();
      const bonusByItem = new Map();
      for (const c of companies) {
        const ic = itemMap[c.id];
        const vc = getVirtualComp(c.id, ic);
        const staff = staffByCidLocal.get(c.id) || [];
        let dayPP = (Number(vc.autoEngineLvl) || 0) * 24;
        for (let i = 0; i < staff.length; i++) {
          const e = staff[i];
          const ev = evalBaseByEmpId.get(e.id);
          dayPP += (ev.evalPtsH(assigned[e.id] || null) + ev.extraPP) * 24;
        }
        ppByItem.set(ic, (ppByItem.get(ic) || 0) + dayPP);
        bonusByItem.set(ic, Math.max(bonusByItem.get(ic) || 0, vc.companyBonusPct || 0));
      }
      const calcGoalPenFromMap = () => {
        let sw = 0; let unmet = 0; let def = 0;
        for (const g of goalTargets) {
          const d = g.requiredDailyPP - (ppByItem.get(g.itemCode) || 0);
          if (d > 0.05) {
            unmet++;
            def += d;
            const ppPerWork = ownerProdTot * (1 + (bonusByItem.get(g.itemCode) ?? maxCompB) / 100);
            sw += Math.ceil(d / Math.max(1, ppPerWork));
          }
        }
        return sw * 1e6 + unmet * 1e4 + def * 10;
      };
      let curPen = calcGoalPenFromMap();
      if (curPen > 0) {
        const canReassignEmp = (e) => includeEquippedReassign || !(e.tool && isWorkingTool(e.tool));
        for (let pass = 0; pass < 12 && curPen > 0; pass++) {
          let bestSwap = null;
          let bestPen = curPen - 0.5;
          for (let i = 0; i < validEmps.length; i++) {
            const eA = validEmps[i];
            if (!canReassignEmp(eA)) continue;
            const icA = itemMap[empMap[eA.id]];
            const evA = evalBaseByEmpId.get(eA.id);
            const tA = assigned[eA.id] || null;
            const curPPA = evA.evalPtsH(tA) * 24;
            for (let j = i + 1; j < validEmps.length; j++) {
              const eB = validEmps[j];
              if (!canReassignEmp(eB)) continue;
              const icB = itemMap[empMap[eB.id]];
              if (icA === icB) continue;
              const tB = assigned[eB.id] || null;
              if ((tA?.id || null) === (tB?.id || null)) continue;
              const evB = evalBaseByEmpId.get(eB.id);
              const curPPB = evB.evalPtsH(tB) * 24;
              const dA = evA.evalPtsH(tB) * 24 - curPPA;
              const dB = evB.evalPtsH(tA) * 24 - curPPB;
              ppByItem.set(icA, (ppByItem.get(icA) || 0) + dA);
              ppByItem.set(icB, (ppByItem.get(icB) || 0) + dB);
              const pen = calcGoalPenFromMap();
              ppByItem.set(icA, (ppByItem.get(icA) || 0) - dA);
              ppByItem.set(icB, (ppByItem.get(icB) || 0) - dB);
              if (pen < bestPen) {
                bestPen = pen;
                bestSwap = { eA, eB, icA, icB, dA, dB, tA, tB };
              }
            }
          }
          if (!bestSwap) break;
          assigned[bestSwap.eA.id] = bestSwap.tB;
          assigned[bestSwap.eB.id] = bestSwap.tA;
          ppByItem.set(bestSwap.icA, (ppByItem.get(bestSwap.icA) || 0) + bestSwap.dA);
          ppByItem.set(bestSwap.icB, (ppByItem.get(bestSwap.icB) || 0) + bestSwap.dB);
          curPen = bestPen;
        }
      }
    }

    // Full-mode Self-Sufficiency hammer polish (O(1) per swap using cached unit balances)
    if (enforceFullSelfSufficiency && validEmps.length > 0 && poolToAssign.length > 0) {
      const prodU = new Map();
      const needU = new Map();
      const applyItemPPDelta = (ic, dPP) => {
        const im = itemMetaByCode.get(ic);
        const du = dPP * (im ? im.invPPPerUnit : 1);
        prodU.set(ic, (prodU.get(ic) || 0) + du);
        if (im && im.needEntries.length > 0) {
          for (let k = 0; k < im.needEntries.length; k++) {
            const [mat, q] = im.needEntries[k];
            needU.set(mat, (needU.get(mat) || 0) + du * q);
          }
        }
      };
      for (const c of companies) {
        const ic = itemMap[c.id];
        const vc = getVirtualComp(c.id, ic);
        const staff = staffByCidLocal.get(c.id) || [];
        let dayPP = (Number(vc.autoEngineLvl) || 0) * 24;
        for (let i = 0; i < staff.length; i++) {
          const e = staff[i];
          const ev = evalBaseByEmpId.get(e.id);
          dayPP += (ev.evalPtsH(assigned[e.id] || null) + ev.extraPP) * 24;
        }
        applyItemPPDelta(ic, dayPP);
      }
      const calcRawPenFromMaps = () => {
        let unmetRaw = 0; let deficitPP = 0;
        for (const [mat, need] of needU.entries()) {
          const def = need - (prodU.get(mat) || 0);
          if (def > 0.05) {
            unmetRaw++;
            deficitPP += def * (itemMetaByCode.get(mat)?.ppPerUnit || 1);
          }
        }
        return unmetRaw * 1e5 + deficitPP * 100;
      };
      let curRawPen = calcRawPenFromMaps();
      if (curRawPen > 0) {
        const canReassignEmp = (e) => includeEquippedReassign || !(e.tool && isWorkingTool(e.tool));
        for (let pass = 0; pass < 12 && curRawPen > 0; pass++) {
          let bestSwap = null;
          let bestPen = curRawPen - 0.5;
          for (let i = 0; i < validEmps.length; i++) {
            const eA = validEmps[i];
            if (!canReassignEmp(eA)) continue;
            const icA = itemMap[empMap[eA.id]];
            const evA = evalBaseByEmpId.get(eA.id);
            const tA = assigned[eA.id] || null;
            const curPPA = evA.evalPtsH(tA) * 24;
            for (let j = i + 1; j < validEmps.length; j++) {
              const eB = validEmps[j];
              if (!canReassignEmp(eB)) continue;
              const icB = itemMap[empMap[eB.id]];
              if (icA === icB) continue;
              const tB = assigned[eB.id] || null;
              if ((tA?.id || null) === (tB?.id || null)) continue;
              const evB = evalBaseByEmpId.get(eB.id);
              const curPPB = evB.evalPtsH(tB) * 24;
              const dA = evA.evalPtsH(tB) * 24 - curPPA;
              const dB = evB.evalPtsH(tA) * 24 - curPPB;
              applyItemPPDelta(icA, dA);
              applyItemPPDelta(icB, dB);
              const pen = calcRawPenFromMaps();
              applyItemPPDelta(icA, -dA);
              applyItemPPDelta(icB, -dB);
              if (pen < bestPen) {
                bestPen = pen;
                bestSwap = { eA, eB, icA, icB, dA, dB, tA, tB };
              }
            }
          }
          if (!bestSwap) break;
          assigned[bestSwap.eA.id] = bestSwap.tB;
          assigned[bestSwap.eB.id] = bestSwap.tA;
          applyItemPPDelta(bestSwap.icA, bestSwap.dA);
          applyItemPPDelta(bestSwap.icB, bestSwap.dB);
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

  // Helper: fast raw-deficit stats reusing cached per-company summaries (`summaryCache`)
  const computeRawDeficitFromSummaries = (summaryMap) => {
    const prodU = new Map();
    const needU = new Map();
    for (const s of summaryMap.values()) {
      const im = itemMetaByCode.get(s.itemCode);
      const units = s.steadyPP * (im ? im.invPPPerUnit : 1);
      prodU.set(s.itemCode, (prodU.get(s.itemCode) || 0) + units);
      if (units > 1e-4 && im && im.needEntries.length > 0) {
        for (let k = 0; k < im.needEntries.length; k++) {
          const [mat, q] = im.needEntries[k];
          needU.set(mat, (needU.get(mat) || 0) + units * q);
        }
      }
    }
    let unmetRawCount = 0;
    let totalDeficitPP = 0;
    let worstMat = null;
    let worstDeficitPP = 0;
    for (const [mat, need] of needU.entries()) {
      const def = need - (prodU.get(mat) || 0);
      if (def > 0.05) {
        unmetRawCount++;
        const matPpU = itemMetaByCode.get(mat)?.ppPerUnit || 1;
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

  // Helper: swap as many unlocked employees as fit between two companies while keeping locked staff in place
  const buildUnlockedStaffSwap = (cA, staffA, cB, staffB) => {
    const lockedA = [];
    const unlockedA = [];
    for (let i = 0; i < staffA.length; i++) {
      if (isEmpLocked(staffA[i])) lockedA.push(staffA[i]);
      else unlockedA.push(staffA[i]);
    }
    const lockedB = [];
    const unlockedB = [];
    for (let i = 0; i < staffB.length; i++) {
      if (isEmpLocked(staffB[i])) lockedB.push(staffB[i]);
      else unlockedB.push(staffB[i]);
    }
    if (unlockedA.length === 0 && unlockedB.length === 0) return null;

    const prio = (e) => (empMetaById.get(e.id)?.specialistItem ? 100 : 0) + (e.P || 0);
    unlockedA.sort((a, b) => prio(b) - prio(a));
    unlockedB.sort((a, b) => prio(b) - prio(a));

    const maxMoveB = Math.max(0, cA.maxSlots - lockedA.length);
    const maxMoveA = Math.max(0, cB.maxSlots - lockedB.length);
    const swapCount = Math.min(unlockedA.length, unlockedB.length, maxMoveA, maxMoveB);
    const moveAtoB = unlockedA.slice(0, swapCount);
    const moveBtoA = unlockedB.slice(0, swapCount);
    const stayA = unlockedA.slice(swapCount);
    const stayB = unlockedB.slice(swapCount);

    // Also shift extra unlocked employees into any leftover open slots
    const extraAtoB = Math.min(stayA.length, Math.max(0, maxMoveA - swapCount));
    if (extraAtoB > 0) {
      moveAtoB.push(...stayA.splice(0, extraAtoB));
    }
    const extraBtoA = Math.min(stayB.length, Math.max(0, maxMoveB - swapCount));
    if (extraBtoA > 0) {
      moveBtoA.push(...stayB.splice(0, extraBtoA));
    }

    if (moveAtoB.length === 0 && moveBtoA.length === 0) return null;
    const nextA = [...lockedA, ...stayA, ...moveBtoA];
    const nextB = [...lockedB, ...stayB, ...moveAtoB];
    if (nextA.length > cA.maxSlots || nextB.length > cB.maxSlots) return null;
    return { nextA, nextB };
  };

  // Helper: run full alternating optimization + role-swap + pruning from a given starting (startItems, startEmp)
  // Yields progress strings so `optimizeFullPortfolioAsync` stays responsive in the browser!
  function* runOptimizationFromSeedGen(startItems, startEmp, seedLabel = 'Seed') {
    const curItems = { ...startItems };
    const curEmp = { ...startEmp };
    const staffByCid = new Map(companies.map((c) => [c.id, []]));
    for (let i = 0; i < validEmps.length; i++) {
      const e = validEmps[i];
      staffByCid.get(curEmp[e.id]).push(e);
    }

    let curTools = effectiveOptimizeTools ? solveToolsForState(curItems, curEmp, staffByCid) : { ...initialTools };
    const summaryCache = new Map();
    const rebuildAllSummaries = () => {
      summaryCache.clear();
      for (let i = 0; i < companies.length; i++) {
        const cid = companies[i].id;
        summaryCache.set(cid, evaluateCompanySummaryFast(cid, curItems[cid], staffByCid.get(cid), curTools));
      }
    };

    // O(1) incremental raw-deficit & goal-penalty trackers backed by `summaryCache`
    const prodU = new Map();
    const needU = new Map();
    const ppByItem = new Map();
    const bonusByItem = new Map();
    const applySummaryRaw = (s, sign) => {
      const im = itemMetaByCode.get(s.itemCode);
      const du = sign * s.steadyPP * (im ? im.invPPPerUnit : 1);
      prodU.set(s.itemCode, (prodU.get(s.itemCode) || 0) + du);
      if (im && im.needEntries.length > 0 && Math.abs(du) > 1e-9) {
        for (let k = 0; k < im.needEntries.length; k++) {
          const [mat, q] = im.needEntries[k];
          needU.set(mat, (needU.get(mat) || 0) + du * q);
        }
      }
    };
    const rebuildTrackers = () => {
      if (enforceFullSelfSufficiency) {
        prodU.clear();
        needU.clear();
        for (const s of summaryCache.values()) applySummaryRaw(s, 1);
      }
      if (goalTargets.length > 0) {
        ppByItem.clear();
        bonusByItem.clear();
        for (const s of summaryCache.values()) {
          ppByItem.set(s.itemCode, (ppByItem.get(s.itemCode) || 0) + s.steadyPP);
          const curB = bonusByItem.get(s.itemCode);
          if (curB === undefined || s.companyBonusPct > curB) bonusByItem.set(s.itemCode, s.companyBonusPct);
        }
      }
    };
    const readRawPenalty = () => {
      let unmet = 0; let defPP = 0;
      for (const [mat, need] of needU.entries()) {
        const def = need - (prodU.get(mat) || 0);
        if (def > 0.05) {
          unmet++;
          defPP += def * (itemMetaByCode.get(mat)?.ppPerUnit || 1);
        }
      }
      return unmet * 1e5 + defPP * 100;
    };
    const readGoalPenalty = () => {
      let sw = 0; let unmet = 0; let def = 0;
      for (let i = 0; i < goalTargets.length; i++) {
        const g = goalTargets[i];
        const d = g.requiredDailyPP - (ppByItem.get(g.itemCode) || 0);
        if (d > 0.05) {
          unmet++;
          def += d;
          const ppPerWork = ssOwnerProdTotal * (1 + (bonusByItem.get(g.itemCode) ?? ssMaxCompanyBonus) / 100);
          sw += Math.ceil(d / Math.max(1, ppPerWork));
        }
      }
      return sw * 1e6 + unmet * 1e4 + def * 10;
    };

    // Fast delta evaluator over 1-3 touched companies reusing exact summaries for penalties!
    const evalDelta2 = (c1, s1After, c2, s2After, feeDelta = 0) => {
      const b1 = summaryCache.get(c1);
      const b2 = summaryCache.get(c2);
      const dReal = (s1After.horizonRealCC - b1.horizonRealCC) + (s2After.horizonRealCC - b2.horizonRealCC) - feeDelta;
      const dEff = (s1After.horizonEffCC - b1.horizonEffCC) + (s2After.horizonEffCC - b2.horizonEffCC) - feeDelta;
      const dSteady = (s1After.steadyRealCC - b1.steadyRealCC) + (s2After.steadyRealCC - b2.steadyRealCC);
      let rawPen = 0;
      let goalPen = 0;
      if (enforceFullSelfSufficiency) {
        applySummaryRaw(b1, -1); applySummaryRaw(b2, -1);
        applySummaryRaw(s1After, 1); applySummaryRaw(s2After, 1);
        rawPen = readRawPenalty();
        applySummaryRaw(s1After, -1); applySummaryRaw(s2After, -1);
        applySummaryRaw(b1, 1); applySummaryRaw(b2, 1);
      }
      if (goalTargets.length > 0) {
        ppByItem.set(b1.itemCode, (ppByItem.get(b1.itemCode) || 0) - b1.steadyPP);
        ppByItem.set(b2.itemCode, (ppByItem.get(b2.itemCode) || 0) - b2.steadyPP);
        ppByItem.set(s1After.itemCode, (ppByItem.get(s1After.itemCode) || 0) + s1After.steadyPP);
        ppByItem.set(s2After.itemCode, (ppByItem.get(s2After.itemCode) || 0) + s2After.steadyPP);
        goalPen = readGoalPenalty();
        ppByItem.set(s1After.itemCode, (ppByItem.get(s1After.itemCode) || 0) - s1After.steadyPP);
        ppByItem.set(s2After.itemCode, (ppByItem.get(s2After.itemCode) || 0) - s2After.steadyPP);
        ppByItem.set(b1.itemCode, (ppByItem.get(b1.itemCode) || 0) + b1.steadyPP);
        ppByItem.set(b2.itemCode, (ppByItem.get(b2.itemCode) || 0) + b2.steadyPP);
      }
      return { netHorizonRealCC: dReal, netHorizonEffCC: dEff, steadyDeltaRealCC: dSteady, rawPen, goalPen };
    };
    const evalDelta3 = (c1, s1After, c2, s2After, c3, s3After) => {
      const b1 = summaryCache.get(c1);
      const b2 = summaryCache.get(c2);
      const b3 = summaryCache.get(c3);
      const dReal = (s1After.horizonRealCC - b1.horizonRealCC) + (s2After.horizonRealCC - b2.horizonRealCC) + (s3After.horizonRealCC - b3.horizonRealCC);
      const dEff = (s1After.horizonEffCC - b1.horizonEffCC) + (s2After.horizonEffCC - b2.horizonEffCC) + (s3After.horizonEffCC - b3.horizonEffCC);
      const dSteady = (s1After.steadyRealCC - b1.steadyRealCC) + (s2After.steadyRealCC - b2.steadyRealCC) + (s3After.steadyRealCC - b3.steadyRealCC);
      let rawPen = 0;
      let goalPen = 0;
      if (enforceFullSelfSufficiency) {
        applySummaryRaw(b1, -1); applySummaryRaw(b2, -1); applySummaryRaw(b3, -1);
        applySummaryRaw(s1After, 1); applySummaryRaw(s2After, 1); applySummaryRaw(s3After, 1);
        rawPen = readRawPenalty();
        applySummaryRaw(s1After, -1); applySummaryRaw(s2After, -1); applySummaryRaw(s3After, -1);
        applySummaryRaw(b1, 1); applySummaryRaw(b2, 1); applySummaryRaw(b3, 1);
      }
      if (goalTargets.length > 0) {
        ppByItem.set(b1.itemCode, (ppByItem.get(b1.itemCode) || 0) - b1.steadyPP);
        ppByItem.set(b2.itemCode, (ppByItem.get(b2.itemCode) || 0) - b2.steadyPP);
        ppByItem.set(b3.itemCode, (ppByItem.get(b3.itemCode) || 0) - b3.steadyPP);
        ppByItem.set(s1After.itemCode, (ppByItem.get(s1After.itemCode) || 0) + s1After.steadyPP);
        ppByItem.set(s2After.itemCode, (ppByItem.get(s2After.itemCode) || 0) + s2After.steadyPP);
        ppByItem.set(s3After.itemCode, (ppByItem.get(s3After.itemCode) || 0) + s3After.steadyPP);
        goalPen = readGoalPenalty();
        ppByItem.set(s1After.itemCode, (ppByItem.get(s1After.itemCode) || 0) - s1After.steadyPP);
        ppByItem.set(s2After.itemCode, (ppByItem.get(s2After.itemCode) || 0) - s2After.steadyPP);
        ppByItem.set(s3After.itemCode, (ppByItem.get(s3After.itemCode) || 0) - s3After.steadyPP);
        ppByItem.set(b1.itemCode, (ppByItem.get(b1.itemCode) || 0) + b1.steadyPP);
        ppByItem.set(b2.itemCode, (ppByItem.get(b2.itemCode) || 0) + b2.steadyPP);
        ppByItem.set(b3.itemCode, (ppByItem.get(b3.itemCode) || 0) + b3.steadyPP);
      }
      return { netHorizonRealCC: dReal, netHorizonEffCC: dEff, steadyDeltaRealCC: dSteady, rawPen, goalPen };
    };
    const commitCompanySummary = (cid, newSummary) => {
      const oldS = summaryCache.get(cid);
      if (enforceFullSelfSufficiency && oldS) {
        applySummaryRaw(oldS, -1);
        applySummaryRaw(newSummary, 1);
      }
      if (goalTargets.length > 0 && oldS) {
        ppByItem.set(oldS.itemCode, (ppByItem.get(oldS.itemCode) || 0) - oldS.steadyPP);
        ppByItem.set(newSummary.itemCode, (ppByItem.get(newSummary.itemCode) || 0) + newSummary.steadyPP);
      }
      summaryCache.set(cid, newSummary);
    };

    const removeEmpFromArr = (arr, emp) => {
      const idx = arr.indexOf(emp);
      if (idx >= 0) arr.splice(idx, 1);
      return idx;
    };

    let itemsChangedPrevPass = true;

    for (let outer = 0; outer < MAX_OUTER_PASSES; outer++) {
      yield `${seedLabel} · Pass ${outer + 1}/${MAX_OUTER_PASSES}…`;
      let changedThisPass = false;
      let itemsChangedThisPass = false;

      // Step A: Re-optimize hammers for current (curItems, curEmp)
      if (effectiveOptimizeTools) {
        const nextTools = solveToolsForState(curItems, curEmp, staffByCid);
        for (let i = 0; i < validEmps.length; i++) {
          const eid = validEmps[i].id;
          if ((nextTools[eid]?.id || null) !== (curTools[eid]?.id || null)) {
            changedThisPass = true;
            break;
          }
        }
        curTools = nextTools;
      }

      rebuildAllSummaries();
      rebuildTrackers();

      // Step B: Optimize employee placements FIRST (zero-allocation in-place 1-moves + 2-swaps + 3-rotations)
      if (effectiveOptimizeMoves && unlockedEmps.length > 0) {
        const empRoundLimit = goalTargets.length > 0 ? 36 : MAX_EMP_ROUNDS;
        for (let round = 0; round < empRoundLimit; round++) {
          const curGoalPen = goalTargets.length > 0 ? readGoalPenalty() : 0;
          const curRawPen = enforceFullSelfSufficiency ? readRawPenalty() : 0;

          let bestCandidate = null;
          const considerStats = (stats, moveDesc) => {
            let tier = 0; // 0 = profit-only, 1 = improves penalty
            let penDrop = 0;
            if (goalTargets.length > 0) {
              const gDrop = curGoalPen - stats.goalPen;
              if (gDrop < -0.5) return;
              if (gDrop > 0.5) {
                tier = 1;
                penDrop += gDrop;
              }
            }
            if (enforceFullSelfSufficiency) {
              const rDrop = curRawPen - stats.rawPen;
              if (rDrop < -0.5) return;
              if (rDrop > 0.5) {
                tier = 1;
                penDrop += rDrop;
              }
            }
            if (tier === 1) {
              const score = penDrop * 100 + stats.netHorizonEffCC;
              if (!bestCandidate || bestCandidate.tier < 1 || score > bestCandidate.score) {
                bestCandidate = { moveDesc, tier: 1, score };
              }
              return;
            }
            if (
              stats.netHorizonEffCC > 0.05 &&
              stats.netHorizonRealCC > 0.05 &&
              stats.steadyDeltaRealCC > 0 &&
              (!bestCandidate || (bestCandidate.tier === 0 && stats.netHorizonEffCC > bestCandidate.score))
            ) {
              bestCandidate = { moveDesc, tier: 0, score: stats.netHorizonEffCC };
            }
          };

          // 1-way moves & 2-way swaps with in-place mutation + instant restore
          for (let ei = 0; ei < unlockedEmps.length; ei++) {
            const emp = unlockedEmps[ei];
            const fromCid = curEmp[emp.id];
            const fromStaff = staffByCid.get(fromCid);
            const fromIdx = fromStaff.indexOf(emp);
            const fromItem = curItems[fromCid];

            for (let ci = 0; ci < companies.length; ci++) {
              const comp = companies[ci];
              const toCid = comp.id;
              if (toCid === fromCid) continue;
              const toStaff = staffByCid.get(toCid);
              const toItem = curItems[toCid];

              if (toStaff.length < comp.maxSlots) {
                // Direct move: remove emp from fromStaff, push to toStaff
                fromStaff.splice(fromIdx, 1);
                toStaff.push(emp);
                const sFrom = evaluateCompanySummaryFast(fromCid, fromItem, fromStaff, curTools);
                const sTo = evaluateCompanySummaryFast(toCid, toItem, toStaff, curTools);
                considerStats(evalDelta2(fromCid, sFrom, toCid, sTo, 0), { kind: 'move', emp, fromCid, toCid });
                toStaff.pop();
                fromStaff.splice(fromIdx, 0, emp);
              }

              for (let oi = 0; oi < toStaff.length; oi++) {
                const other = toStaff[oi];
                if (other.id <= emp.id || isEmpLocked(other)) continue;
                // Direct 2-way swap in place
                fromStaff[fromIdx] = other;
                toStaff[oi] = emp;
                const sFrom = evaluateCompanySummaryFast(fromCid, fromItem, fromStaff, curTools);
                const sTo = evaluateCompanySummaryFast(toCid, toItem, toStaff, curTools);
                considerStats(evalDelta2(fromCid, sFrom, toCid, sTo, 0), { kind: 'swap', emp, other, fromCid, toCid });
                fromStaff[fromIdx] = emp;
                toStaff[oi] = other;
              }
            }
          }

          // 3-way rotations only after 1-moves & 2-swaps converge, skipped on later passes if items didn't change
          if (!bestCandidate && unlockedEmps.length >= 3 && (outer === 0 || itemsChangedPrevPass || round > 0)) {
            // Deduplicate identical-profile unlocked employees within the same company
            const seenProf = new Set();
            let rotCandidates = [];
            for (let i = 0; i < unlockedEmps.length; i++) {
              const e = unlockedEmps[i];
              const m = empMetaById.get(e.id);
              const cid = curEmp[e.id];
              const key = `${cid}\0${m.profileKey}\0${e.specializations?.[curItems[cid]] || 0}`;
              if (seenProf.has(key)) continue;
              seenProf.add(key);
              rotCandidates.push(e);
            }
            // Cap to top 26 distinct candidates by Prod + trait leverage so huge rosters stay ultra-snappy
            if (rotCandidates.length > 26) {
              rotCandidates.sort((a, b) => {
                const ma = empMetaById.get(a.id);
                const mb = empMetaById.get(b.id);
                const sa = (a.P || 0) + (ma.specialistItem ? 12 : 0) + (ma.hasSocialTrait ? 8 : 0);
                const sb = (b.P || 0) + (mb.specialistItem ? 12 : 0) + (mb.hasSocialTrait ? 8 : 0);
                return sb - sa;
              });
              rotCandidates = rotCandidates.slice(0, 26);
            }

            let checkedTriples = 0;
            for (let i = 0; i < rotCandidates.length; i++) {
              const e1 = rotCandidates[i];
              const c1 = curEmp[e1.id];
              const st1 = staffByCid.get(c1);
              const idx1 = st1.indexOf(e1);
              const it1 = curItems[c1];
              for (let j = i + 1; j < rotCandidates.length; j++) {
                const e2 = rotCandidates[j];
                const c2 = curEmp[e2.id];
                if (c2 === c1) continue;
                const st2 = staffByCid.get(c2);
                const idx2 = st2.indexOf(e2);
                const it2 = curItems[c2];
                for (let k = j + 1; k < rotCandidates.length; k++) {
                  const e3 = rotCandidates[k];
                  const c3 = curEmp[e3.id];
                  if (c3 === c1 || c3 === c2) continue;
                  const st3 = staffByCid.get(c3);
                  const idx3 = st3.indexOf(e3);
                  const it3 = curItems[c3];

                  // Cycle A: e1->c2, e2->c3, e3->c1
                  st1[idx1] = e3; st2[idx2] = e1; st3[idx3] = e2;
                  let s1 = evaluateCompanySummaryFast(c1, it1, st1, curTools);
                  let s2 = evaluateCompanySummaryFast(c2, it2, st2, curTools);
                  let s3 = evaluateCompanySummaryFast(c3, it3, st3, curTools);
                  considerStats(evalDelta3(c1, s1, c2, s2, c3, s3), { kind: 'rot', e1, c1, e2, c2, e3, c3, dir: 0 });

                  // Cycle B: e1->c3, e3->c2, e2->c1
                  st1[idx1] = e2; st2[idx2] = e3; st3[idx3] = e1;
                  s1 = evaluateCompanySummaryFast(c1, it1, st1, curTools);
                  s2 = evaluateCompanySummaryFast(c2, it2, st2, curTools);
                  s3 = evaluateCompanySummaryFast(c3, it3, st3, curTools);
                  considerStats(evalDelta3(c1, s1, c2, s2, c3, s3), { kind: 'rot', e1, c1, e2, c2, e3, c3, dir: 1 });

                  // Restore
                  st1[idx1] = e1; st2[idx2] = e2; st3[idx3] = e3;

                  if ((++checkedTriples & 255) === 0) {
                    yield `${seedLabel} · Pass ${outer + 1}/${MAX_OUTER_PASSES} (checking rotations)…`;
                  }
                }
              }
            }
          }

          if (!bestCandidate) break;
          const md = bestCandidate.moveDesc;
          if (md.kind === 'move') {
            removeEmpFromArr(staffByCid.get(md.fromCid), md.emp);
            staffByCid.get(md.toCid).push(md.emp);
            curEmp[md.emp.id] = md.toCid;
            commitCompanySummary(md.fromCid, evaluateCompanySummaryFast(md.fromCid, curItems[md.fromCid], staffByCid.get(md.fromCid), curTools));
            commitCompanySummary(md.toCid, evaluateCompanySummaryFast(md.toCid, curItems[md.toCid], staffByCid.get(md.toCid), curTools));
          } else if (md.kind === 'swap') {
            const stF = staffByCid.get(md.fromCid);
            const stT = staffByCid.get(md.toCid);
            stF[stF.indexOf(md.emp)] = md.other;
            stT[stT.indexOf(md.other)] = md.emp;
            curEmp[md.emp.id] = md.toCid;
            curEmp[md.other.id] = md.fromCid;
            commitCompanySummary(md.fromCid, evaluateCompanySummaryFast(md.fromCid, curItems[md.fromCid], stF, curTools));
            commitCompanySummary(md.toCid, evaluateCompanySummaryFast(md.toCid, curItems[md.toCid], stT, curTools));
          } else {
            const st1 = staffByCid.get(md.c1);
            const st2 = staffByCid.get(md.c2);
            const st3 = staffByCid.get(md.c3);
            const i1 = st1.indexOf(md.e1);
            const i2 = st2.indexOf(md.e2);
            const i3 = st3.indexOf(md.e3);
            if (md.dir === 0) {
              st1[i1] = md.e3; st2[i2] = md.e1; st3[i3] = md.e2;
              curEmp[md.e1.id] = md.c2; curEmp[md.e2.id] = md.c3; curEmp[md.e3.id] = md.c1;
            } else {
              st1[i1] = md.e2; st2[i2] = md.e3; st3[i3] = md.e1;
              curEmp[md.e1.id] = md.c3; curEmp[md.e3.id] = md.c2; curEmp[md.e2.id] = md.c1;
            }
            commitCompanySummary(md.c1, evaluateCompanySummaryFast(md.c1, curItems[md.c1], st1, curTools));
            commitCompanySummary(md.c2, evaluateCompanySummaryFast(md.c2, curItems[md.c2], st2, curTools));
            commitCompanySummary(md.c3, evaluateCompanySummaryFast(md.c3, curItems[md.c3], st3, curTools));
          }
          changedThisPass = true;
        }
      }

      // Step B2 (Self-Sufficiency): Swap items (both with and without staff) between any two
      // user-unlocked companies using cached summaries!
      if (goalTargets.length > 0 && effectiveAllowItemChanges) {
        const isUserLockedComp = (cid) => Boolean(lockedCompanyIds && lockedCompanyIds.has(cid));
        let swappedGoal = true;
        for (let gPass = 0; gPass < 10 && swappedGoal; gPass++) {
          swappedGoal = false;
          const baseGoalPen = readGoalPenalty();
          if (baseGoalPen <= 0) break;
          let bestSwap = null;
          let bestPen = baseGoalPen - 0.5;
          for (let i = 0; i < companies.length; i++) {
            const cA = companies[i];
            if (isUserLockedComp(cA.id)) continue;
            const stA = staffByCid.get(cA.id);
            for (let j = i + 1; j < companies.length; j++) {
              const cB = companies[j];
              if (isUserLockedComp(cB.id)) continue;
              if (curItems[cA.id] === curItems[cB.id]) continue;
              const stB = staffByCid.get(cB.id);

              // Option 1: Swap items only (keep staff in place)
              const sA1 = evaluateCompanySummaryFast(cA.id, curItems[cB.id], stA, curTools);
              const sB1 = evaluateCompanySummaryFast(cB.id, curItems[cA.id], stB, curTools);
              const d1 = evalDelta2(cA.id, sA1, cB.id, sB1, 0);
              if (d1.goalPen < bestPen) {
                bestPen = d1.goalPen;
                bestSwap = { cA, cB, withStaff: false, sA: sA1, sB: sB1 };
              }

              // Option 2: Swap items AND staff together
              if (
                effectiveOptimizeMoves &&
                stA.length <= cB.maxSlots &&
                stB.length <= cA.maxSlots &&
                !stA.some(isEmpLocked) &&
                !stB.some(isEmpLocked)
              ) {
                const sA2 = evaluateCompanySummaryFast(cA.id, curItems[cB.id], stB, curTools);
                const sB2 = evaluateCompanySummaryFast(cB.id, curItems[cA.id], stA, curTools);
                const d2 = evalDelta2(cA.id, sA2, cB.id, sB2, 0);
                if (d2.goalPen < bestPen) {
                  bestPen = d2.goalPen;
                  bestSwap = { cA, cB, withStaff: true, sA: sA2, sB: sB2 };
                }
              }
            }
          }
          if (bestSwap) {
            const { cA, cB, withStaff, sA, sB } = bestSwap;
            const tmpIt = curItems[cA.id];
            curItems[cA.id] = curItems[cB.id];
            curItems[cB.id] = tmpIt;
            if (withStaff) {
              const oldA = staffByCid.get(cA.id);
              const oldB = staffByCid.get(cB.id);
              for (const e of oldA) curEmp[e.id] = cB.id;
              for (const e of oldB) curEmp[e.id] = cA.id;
              staffByCid.set(cA.id, oldB);
              staffByCid.set(cB.id, oldA);
            }
            commitCompanySummary(cA.id, sA);
            commitCompanySummary(cB.id, sB);
            swappedGoal = true;
            changedThisPass = true;
            itemsChangedThisPass = true;
          }
        }
      }

      // Step C: Optimize each unlocked company's produced item (O(1) cached delta + penalty check!)
      if (effectiveAllowItemChanges && candidateItemCodes.length > 0) {
        for (let ci = 0; ci < companies.length; ci++) {
          const comp = companies[ci];
          if (isCompLocked(comp.id)) continue;
          const currentItem = curItems[comp.id];
          const initItem = initialItems[comp.id];
          const staff = staffByCid.get(comp.id);
          const baseSum = summaryCache.get(comp.id);
          const baseRawPen = enforceFullSelfSufficiency ? readRawPenalty() : 0;

          let bestItem = currentItem;
          let bestSum = baseSum;
          let bestPenDrop = 0;
          let bestEffGain = 0;

          for (let ii = 0; ii < candidateItemCodes.length; ii++) {
            const candItem = candidateItemCodes[ii];
            if (candItem === currentItem) continue;
            const econ = econByCode.get(candItem);
            if (!econ) continue;
            if (candItem !== initItem && econ.avoidSwitchInto) continue;

            const candSum = evaluateCompanySummaryFast(comp.id, candItem, staff, curTools);
            const wasSwitched = currentItem !== initItem ? 1 : 0;
            const nowSwitched = candItem !== initItem ? 1 : 0;
            const feeDelta = (nowSwitched - wasSwitched) * switchCost;
            const netEff = candSum.horizonEffCC - baseSum.horizonEffCC - feeDelta;
            const netReal = candSum.horizonRealCC - baseSum.horizonRealCC - feeDelta;
            const steadyReal = candSum.steadyRealCC - baseSum.steadyRealCC;

            if (enforceFullSelfSufficiency) {
              applySummaryRaw(baseSum, -1);
              applySummaryRaw(candSum, 1);
              const nextRawPen = readRawPenalty();
              applySummaryRaw(candSum, -1);
              applySummaryRaw(baseSum, 1);
              const penDrop = baseRawPen - nextRawPen;
              if (penDrop < -0.5) continue;
              if (penDrop > 0.5) {
                if (penDrop > bestPenDrop + 0.5 || (Math.abs(penDrop - bestPenDrop) <= 0.5 && netEff > bestEffGain)) {
                  bestPenDrop = penDrop;
                  bestEffGain = netEff;
                  bestItem = candItem;
                  bestSum = candSum;
                }
                continue;
              }
              if (bestPenDrop > 0.5) continue;
            }

            const minGain = candItem === initItem ? 0.05 : 0.25;
            if (netEff > Math.max(minGain, bestEffGain) && netReal > 0.05 && steadyReal > 0) {
              bestEffGain = netEff;
              bestItem = candItem;
              bestSum = candSum;
            }
          }

          if (bestItem !== currentItem) {
            curItems[comp.id] = bestItem;
            commitCompanySummary(comp.id, bestSum);
            changedThisPass = true;
            itemsChangedThisPass = true;
          }
        }

        // Step C2 (Full Optimizer self-sufficiency): Paired Raw + Manufactured 2-company switch (fully cached!)
        if (enforceFullSelfSufficiency && companies.length >= 2) {
          const topPairProducts = Array.from(econByCode.values())
            .filter((e) => !e.isRaw && !e.avoidSwitchInto && e.realCcPerPP > 0 && getSingleRawNeed(e.code))
            .sort((a, b) => b.effectiveCcPerPP - a.effectiveCcPerPP)
            .slice(0, 4);

          if (topPairProducts.length > 0) {
            const baseRawPen = readRawPenalty();
            let bestPair = null;

            for (let i = 0; i < companies.length; i++) {
              const cA = companies[i];
              if (isCompLocked(cA.id)) continue;
              const stA = staffByCid.get(cA.id);
              const initA = initialItems[cA.id];
              const curA = curItems[cA.id];
              for (let j = i + 1; j < companies.length; j++) {
                const cB = companies[j];
                if (isCompLocked(cB.id)) continue;
                const stB = staffByCid.get(cB.id);
                const initB = initialItems[cB.id];
                const curB = curItems[cB.id];

                for (let p = 0; p < topPairProducts.length; p++) {
                  const prodEcon = topPairProducts[p];
                  const need = getSingleRawNeed(prodEcon.code);
                  if (!need || !econByCode.has(need.matCode)) continue;
                  const rawCode = need.matCode;
                  const prodCode = prodEcon.code;
                  const rawEcon = econByCode.get(rawCode);
                  if (rawEcon && rawEcon.realCcPerPP < -1e6) continue;

                  for (let dir = 0; dir < 2; dir++) {
                    const aItem = dir === 0 ? rawCode : prodCode;
                    const bItem = dir === 0 ? prodCode : rawCode;
                    if (curA === aItem && curB === bItem) continue;
                    if (aItem !== initA && econByCode.get(aItem)?.avoidSwitchInto) continue;
                    if (bItem !== initB && econByCode.get(bItem)?.avoidSwitchInto) continue;

                    const feeDelta =
                      ((aItem !== initA ? 1 : 0) - (curA !== initA ? 1 : 0) +
                       (bItem !== initB ? 1 : 0) - (curB !== initB ? 1 : 0)) * switchCost;
                    const sA = evaluateCompanySummaryFast(cA.id, aItem, stA, curTools);
                    const sB = evaluateCompanySummaryFast(cB.id, bItem, stB, curTools);
                    const d = evalDelta2(cA.id, sA, cB.id, sB, feeDelta);
                    if (d.rawPen > baseRawPen + 0.5) continue;
                    if (
                      d.netHorizonEffCC > 0.25 &&
                      d.netHorizonRealCC > 0.25 &&
                      d.steadyDeltaRealCC > 0 &&
                      (!bestPair || d.netHorizonEffCC > bestPair.effCC)
                    ) {
                      bestPair = { effCC: d.netHorizonEffCC, cAId: cA.id, cBId: cB.id, aItem, bItem, sA, sB };
                    }
                  }
                }
              }
            }

            if (bestPair) {
              curItems[bestPair.cAId] = bestPair.aItem;
              curItems[bestPair.cBId] = bestPair.bItem;
              commitCompanySummary(bestPair.cAId, bestPair.sA);
              commitCompanySummary(bestPair.cBId, bestPair.sB);
              changedThisPass = true;
              itemsChangedThisPass = true;
            }
          }
        }

        // Step C3: General 2-company item-swap polish (no initialItems filter!)
        // Catches profitable swaps between companies with different AE / deposits / locked staff
        // (e.g. moving a tight raw/product pair onto the best matching AE level) directly on Run 1!
        if (companies.length >= 2) {
          const isUserLockedComp = (cid) => Boolean(lockedCompanyIds && lockedCompanyIds.has(cid));
          let didPairSwap = true;
          for (let sPass = 0; sPass < 4 && didPairSwap; sPass++) {
            didPairSwap = false;
            const curRawPen = enforceFullSelfSufficiency ? readRawPenalty() : 0;
            const curGoalPen = goalTargets.length > 0 ? readGoalPenalty() : 0;
            let bestSwap = null;

            for (let i = 0; i < companies.length; i++) {
              const cA = companies[i];
              if (isUserLockedComp(cA.id)) continue;
              const staffA = staffByCid.get(cA.id);
              const initA = initialItems[cA.id];
              const itemA = curItems[cA.id];
              for (let j = i + 1; j < companies.length; j++) {
                const cB = companies[j];
                if (isUserLockedComp(cB.id)) continue;
                const itemB = curItems[cB.id];
                if (itemA === itemB) continue;
                if (itemB !== initA && econByCode.get(itemB)?.avoidSwitchInto) continue;
                const initB = initialItems[cB.id];
                if (itemA !== initB && econByCode.get(itemA)?.avoidSwitchInto) continue;

                const staffB = staffByCid.get(cB.id);
                const feeDelta =
                  ((itemB !== initA ? 1 : 0) - (itemA !== initA ? 1 : 0) +
                   (itemA !== initB ? 1 : 0) - (itemB !== initB ? 1 : 0)) * switchCost;

                // Option 1: Items-only swap
                const sA1 = evaluateCompanySummaryFast(cA.id, itemB, staffA, curTools);
                const sB1 = evaluateCompanySummaryFast(cB.id, itemA, staffB, curTools);
                const d1 = evalDelta2(cA.id, sA1, cB.id, sB1, feeDelta);
                if (
                  (!enforceFullSelfSufficiency || d1.rawPen <= curRawPen + 0.5) &&
                  (goalTargets.length === 0 || d1.goalPen <= curGoalPen + 0.5)
                ) {
                  const savesFee = feeDelta < 0 && d1.netHorizonRealCC >= -0.05;
                  const addsProfit = d1.netHorizonEffCC > 0.25 && d1.netHorizonRealCC > 0.25 && d1.steadyDeltaRealCC > 0;
                  if (savesFee || addsProfit) {
                    const score = (savesFee ? 1e3 : 0) + d1.netHorizonEffCC;
                    if (!bestSwap || score > bestSwap.score) {
                      bestSwap = { score, cA, cB, withStaff: false, sA: sA1, sB: sB1 };
                    }
                  }
                }

                // Option 2: Items + unlocked staff swap (keeps contract-locked staff in place!)
                if (effectiveOptimizeMoves) {
                  const unlockedSwap = buildUnlockedStaffSwap(cA, staffA, cB, staffB);
                  if (unlockedSwap) {
                    const sA2 = evaluateCompanySummaryFast(cA.id, itemB, unlockedSwap.nextA, curTools);
                    const sB2 = evaluateCompanySummaryFast(cB.id, itemA, unlockedSwap.nextB, curTools);
                    const d2 = evalDelta2(cA.id, sA2, cB.id, sB2, feeDelta);
                    if (
                      (!enforceFullSelfSufficiency || d2.rawPen <= curRawPen + 0.5) &&
                      (goalTargets.length === 0 || d2.goalPen <= curGoalPen + 0.5)
                    ) {
                      const savesFee = feeDelta < 0 && d2.netHorizonRealCC >= -0.05;
                      const addsProfit = d2.netHorizonEffCC > 0.25 && d2.netHorizonRealCC > 0.25 && d2.steadyDeltaRealCC > 0;
                      if (savesFee || addsProfit) {
                        const score = (savesFee ? 1e3 : 0) + d2.netHorizonEffCC;
                        if (!bestSwap || score > bestSwap.score) {
                          bestSwap = { score, cA, cB, withStaff: true, nextA: unlockedSwap.nextA, nextB: unlockedSwap.nextB, sA: sA2, sB: sB2 };
                        }
                      }
                    }
                  }
                }
              }
            }

            if (bestSwap) {
              const { cA, cB, withStaff, nextA, nextB, sA, sB } = bestSwap;
              const tmp = curItems[cA.id];
              curItems[cA.id] = curItems[cB.id];
              curItems[cB.id] = tmp;
              if (withStaff) {
                for (const e of nextA) curEmp[e.id] = cA.id;
                for (const e of nextB) curEmp[e.id] = cB.id;
                staffByCid.set(cA.id, nextA);
                staffByCid.set(cB.id, nextB);
              }
              commitCompanySummary(cA.id, sA);
              commitCompanySummary(cB.id, sB);
              didPairSwap = true;
              changedThisPass = true;
              itemsChangedThisPass = true;
            }
          }
        }

        // Step D1: Escape coupled Specialist + Company Item trap (zero-alloc + cached raw penalty!)
        if (effectiveOptimizeMoves) {
          for (let si = 0; si < unlockedEmps.length; si++) {
            const specEmp = unlockedEmps[si];
            const specItem = empMetaById.get(specEmp.id).specialistItem;
            if (!specItem || !econByCode.has(specItem)) continue;
            const specEcon = econByCode.get(specItem);
            if (!specEcon || specEcon.realCcPerPP <= 0) continue;
            const fromCid = curEmp[specEmp.id];
            if (curItems[fromCid] === specItem) continue;
            const fromStaff = staffByCid.get(fromCid);
            const fromIdx = fromStaff.indexOf(specEmp);
            const fromItem = curItems[fromCid];
            const d1RawPen = enforceFullSelfSufficiency ? readRawPenalty() : 0;

            let bestCoupled = null;
            for (let ci = 0; ci < companies.length; ci++) {
              const compTo = companies[ci];
              const toCid = compTo.id;
              if (isCompLocked(toCid) || toCid === fromCid) continue;
              if (specItem !== initialItems[toCid] && specEcon.avoidSwitchInto) continue;
              const toStaff = staffByCid.get(toCid);
              const feeDelta = ((specItem !== initialItems[toCid] ? 1 : 0) - (curItems[toCid] !== initialItems[toCid] ? 1 : 0)) * switchCost;

              if (toStaff.length < compTo.maxSlots) {
                fromStaff.splice(fromIdx, 1);
                toStaff.push(specEmp);
                const sFrom = evaluateCompanySummaryFast(fromCid, fromItem, fromStaff, curTools);
                const sTo = evaluateCompanySummaryFast(toCid, specItem, toStaff, curTools);
                const d = evalDelta2(fromCid, sFrom, toCid, sTo, feeDelta);
                toStaff.pop();
                fromStaff.splice(fromIdx, 0, specEmp);
                if (
                  (!enforceFullSelfSufficiency || d.rawPen <= d1RawPen + 0.5) &&
                  d.netHorizonEffCC > 0.25 &&
                  d.netHorizonRealCC > 0.25 &&
                  d.steadyDeltaRealCC > 0 &&
                  (!bestCoupled || d.netHorizonEffCC > bestCoupled.effCC)
                ) {
                  bestCoupled = { effCC: d.netHorizonEffCC, kind: 'move', toCid, specItem };
                }
              }

              for (let oi = 0; oi < toStaff.length; oi++) {
                const other = toStaff[oi];
                if (isEmpLocked(other)) continue;
                fromStaff[fromIdx] = other;
                toStaff[oi] = specEmp;
                const sFrom = evaluateCompanySummaryFast(fromCid, fromItem, fromStaff, curTools);
                const sTo = evaluateCompanySummaryFast(toCid, specItem, toStaff, curTools);
                const d = evalDelta2(fromCid, sFrom, toCid, sTo, feeDelta);
                fromStaff[fromIdx] = specEmp;
                toStaff[oi] = other;
                if (
                  (!enforceFullSelfSufficiency || d.rawPen <= d1RawPen + 0.5) &&
                  d.netHorizonEffCC > 0.25 &&
                  d.netHorizonRealCC > 0.25 &&
                  d.steadyDeltaRealCC > 0 &&
                  (!bestCoupled || d.netHorizonEffCC > bestCoupled.effCC)
                ) {
                  bestCoupled = { effCC: d.netHorizonEffCC, kind: 'swap', toCid, other, specItem };
                }
              }
            }

            if (bestCoupled) {
              const toStaff = staffByCid.get(bestCoupled.toCid);
              if (bestCoupled.kind === 'move') {
                removeEmpFromArr(fromStaff, specEmp);
                toStaff.push(specEmp);
                curEmp[specEmp.id] = bestCoupled.toCid;
              } else {
                const oi = toStaff.indexOf(bestCoupled.other);
                fromStaff[fromStaff.indexOf(specEmp)] = bestCoupled.other;
                toStaff[oi] = specEmp;
                curEmp[specEmp.id] = bestCoupled.toCid;
                curEmp[bestCoupled.other.id] = fromCid;
              }
              curItems[bestCoupled.toCid] = bestCoupled.specItem;
              commitCompanySummary(fromCid, evaluateCompanySummaryFast(fromCid, curItems[fromCid], fromStaff, curTools));
              commitCompanySummary(bestCoupled.toCid, evaluateCompanySummaryFast(bestCoupled.toCid, curItems[bestCoupled.toCid], toStaff, curTools));
              changedThisPass = true;
              itemsChangedThisPass = true;
            }
          }
        }

        // Step D2: Escape empty/underutilized company traps (cached summaries + cached raw penalty!)
        if (effectiveOptimizeMoves) {
          const topStableItems = Array.from(econByCode.values())
            .filter((e) => !e.avoidSwitchInto && e.realCcPerPP > 0)
            .sort((a, b) => b.effectiveCcPerPP - a.effectiveCcPerPP)
            .slice(0, 3)
            .map((e) => e.code);

          for (let ti = 0; ti < companies.length; ti++) {
            const compTo = companies[ti];
            if (isCompLocked(compTo.id)) continue;
            const toStaff = staffByCid.get(compTo.id);
            const freeSlots = compTo.maxSlots - toStaff.length;
            if (freeSlots <= 0) continue;

            const d2RawPen = enforceFullSelfSufficiency ? readRawPenalty() : 0;
            let bestJoint = null;

            for (let fi = 0; fi < companies.length; fi++) {
              const compFrom = companies[fi];
              if (compFrom.id === compTo.id) continue;
              const fromStaff = staffByCid.get(compFrom.id);
              const movable = fromStaff.filter((e) => !isEmpLocked(e));
              if (movable.length === 0) continue;

              const itemSet = new Set([curItems[compFrom.id], ...topStableItems]);
              for (const e of movable) {
                const specArg = empMetaById.get(e.id).specialistItem;
                if (specArg && econByCode.has(specArg)) itemSet.add(specArg);
              }

              const subsets = [movable.slice(0, freeSlots)];
              if (movable.length > 1) {
                for (const e of movable) subsets.push([e]);
              }

              const fromItem = curItems[compFrom.id];
              const toInit = initialItems[compTo.id];
              const toCur = curItems[compTo.id];

              for (const targetItem of itemSet) {
                if (targetItem === toCur) continue;
                const econ = econByCode.get(targetItem);
                if (!econ || (targetItem !== toInit && econ.avoidSwitchInto)) continue;
                const feeDelta = ((targetItem !== toInit ? 1 : 0) - (toCur !== toInit ? 1 : 0)) * switchCost;

                for (const subset of subsets) {
                  const subSet = new Set(subset);
                  const nextFromStaff = fromStaff.filter((e) => !subSet.has(e));
                  const nextToStaff = toStaff.concat(subset);
                  const sFrom = evaluateCompanySummaryFast(compFrom.id, fromItem, nextFromStaff, curTools);
                  const sTo = evaluateCompanySummaryFast(compTo.id, targetItem, nextToStaff, curTools);
                  const d = evalDelta2(compFrom.id, sFrom, compTo.id, sTo, feeDelta);
                  if (
                    (!enforceFullSelfSufficiency || d.rawPen <= d2RawPen + 0.5) &&
                    d.netHorizonEffCC > 0.25 &&
                    d.netHorizonRealCC > 0.25 &&
                    d.steadyDeltaRealCC > 0 &&
                    (!bestJoint || d.netHorizonEffCC > bestJoint.effCC)
                  ) {
                    bestJoint = { effCC: d.netHorizonEffCC, compFromId: compFrom.id, compToId: compTo.id, targetItem, subset, nextFromStaff, nextToStaff, sFrom, sTo };
                  }
                }
              }
            }

            if (bestJoint) {
              curItems[bestJoint.compToId] = bestJoint.targetItem;
              for (const e of bestJoint.subset) curEmp[e.id] = bestJoint.compToId;
              staffByCid.set(bestJoint.compFromId, bestJoint.nextFromStaff);
              staffByCid.set(bestJoint.compToId, bestJoint.nextToStaff);
              commitCompanySummary(bestJoint.compFromId, bestJoint.sFrom);
              commitCompanySummary(bestJoint.compToId, bestJoint.sTo);
              changedThisPass = true;
              itemsChangedThisPass = true;
            }
          }
        }
      }

      itemsChangedPrevPass = itemsChangedThisPass;
      if (!changedThisPass) break;
    }

    // Role-swap pass: eliminate redundant 2-company item swaps (both items-only and items+staff).
    // Strictly requires `feeDelta < 0` and uses a bounded loop so ping-pong swapping is impossible!
    if (effectiveAllowItemChanges) {
      const isUserLockedComp = (cid) => Boolean(lockedCompanyIds && lockedCompanyIds.has(cid));
      let swapped = true;
      for (let rPass = 0; rPass < companies.length && swapped; rPass++) {
        swapped = false;
        let curRawPen = enforceFullSelfSufficiency ? readRawPenalty() : 0;
        let curGoalPen = goalTargets.length > 0 ? readGoalPenalty() : 0;
        for (let i = 0; i < companies.length; i++) {
          const cA = companies[i];
          if (isUserLockedComp(cA.id)) continue;
          for (let j = i + 1; j < companies.length; j++) {
            const cB = companies[j];
            if (isUserLockedComp(cB.id)) continue;
            if (curItems[cA.id] === curItems[cB.id]) continue;
            if (curItems[cA.id] !== initialItems[cB.id] && curItems[cB.id] !== initialItems[cA.id]) continue;

            const feeDelta =
              ((curItems[cB.id] !== initialItems[cA.id] ? 1 : 0) - (curItems[cA.id] !== initialItems[cA.id] ? 1 : 0) +
               (curItems[cA.id] !== initialItems[cB.id] ? 1 : 0) - (curItems[cB.id] !== initialItems[cB.id] ? 1 : 0)) * switchCost;
            if (feeDelta >= 0) continue;

            const staffA = staffByCid.get(cA.id);
            const staffB = staffByCid.get(cB.id);

            let bestOpt = null;
            // Option 1: Items-only swap (works even with locked employees or mismatched maxSlots)
            const sA1 = evaluateCompanySummaryFast(cA.id, curItems[cB.id], staffA, curTools);
            const sB1 = evaluateCompanySummaryFast(cB.id, curItems[cA.id], staffB, curTools);
            const d1 = evalDelta2(cA.id, sA1, cB.id, sB1, feeDelta);
            if (
              (!enforceFullSelfSufficiency || d1.rawPen <= curRawPen + 0.5) &&
              (goalTargets.length === 0 || d1.goalPen <= curGoalPen + 0.5) &&
              d1.netHorizonRealCC >= -0.05
            ) {
              bestOpt = { withStaff: false, sA: sA1, sB: sB1, d: d1 };
            }

            // Option 2: Items + unlocked staff swap (keeps contract-locked staff in place!)
            if (effectiveOptimizeMoves) {
              const unlockedSwap = buildUnlockedStaffSwap(cA, staffA, cB, staffB);
              if (unlockedSwap) {
                const sA2 = evaluateCompanySummaryFast(cA.id, curItems[cB.id], unlockedSwap.nextA, curTools);
                const sB2 = evaluateCompanySummaryFast(cB.id, curItems[cA.id], unlockedSwap.nextB, curTools);
                const d2 = evalDelta2(cA.id, sA2, cB.id, sB2, feeDelta);
                if (
                  (!enforceFullSelfSufficiency || d2.rawPen <= curRawPen + 0.5) &&
                  (goalTargets.length === 0 || d2.goalPen <= curGoalPen + 0.5) &&
                  d2.netHorizonRealCC >= -0.05 &&
                  (!bestOpt || d2.netHorizonRealCC > bestOpt.d.netHorizonRealCC)
                ) {
                  bestOpt = { withStaff: true, nextA: unlockedSwap.nextA, nextB: unlockedSwap.nextB, sA: sA2, sB: sB2, d: d2 };
                }
              }
            }

            if (bestOpt) {
              const tmp = curItems[cA.id];
              curItems[cA.id] = curItems[cB.id];
              curItems[cB.id] = tmp;
              if (bestOpt.withStaff) {
                for (const e of bestOpt.nextA) curEmp[e.id] = cA.id;
                for (const e of bestOpt.nextB) curEmp[e.id] = cB.id;
                staffByCid.set(cA.id, bestOpt.nextA);
                staffByCid.set(cB.id, bestOpt.nextB);
              }
              commitCompanySummary(cA.id, bestOpt.sA);
              commitCompanySummary(cB.id, bestOpt.sB);
              if (enforceFullSelfSufficiency) curRawPen = readRawPenalty();
              if (goalTargets.length > 0) curGoalPen = readGoalPenalty();
              swapped = true;
            }
          }
        }
      }
    }

    // Final hammer matching + cached dead-weight pruning
    curTools = effectiveOptimizeTools ? solveToolsForState(curItems, curEmp, staffByCid) : { ...initialTools };
    rebuildAllSummaries();
    rebuildTrackers();

    if (effectiveAllowItemChanges) {
      for (const comp of companies) {
        if (isCompLocked(comp.id)) continue;
        if (curItems[comp.id] === initialItems[comp.id]) continue;
        const baseSum = summaryCache.get(comp.id);
        const revSum = evaluateCompanySummaryFast(comp.id, initialItems[comp.id], staffByCid.get(comp.id), curTools);
        if (enforceFullSelfSufficiency) {
          const beforePen = readRawPenalty();
          applySummaryRaw(baseSum, -1); applySummaryRaw(revSum, 1);
          const afterPen = readRawPenalty();
          applySummaryRaw(revSum, -1); applySummaryRaw(baseSum, 1);
          if (afterPen > beforePen + 0.5) continue;
        }
        const netReal = baseSum.horizonRealCC - revSum.horizonRealCC - switchCost;
        const steadyReal = baseSum.steadyRealCC - revSum.steadyRealCC;
        if (netReal <= 0.25 || steadyReal <= 0) {
          curItems[comp.id] = initialItems[comp.id];
          commitCompanySummary(comp.id, revSum);
        }
      }
    }

    let pruned = effectiveOptimizeMoves;
    for (let pPass = 0; pPass <= unlockedEmps.length && pruned; pPass++) {
      pruned = false;
      for (const emp of unlockedEmps) {
        const targetCid = curEmp[emp.id];
        const homeCid = initialAssign[emp.id];
        if (targetCid === homeCid) continue;
        const homeStaff = staffByCid.get(homeCid);
        if (homeStaff.length >= compById.get(homeCid).maxSlots) continue;
        const targetStaff = staffByCid.get(targetCid);
        const tIdx = targetStaff.indexOf(emp);
        targetStaff.splice(tIdx, 1);
        homeStaff.push(emp);
        const sT = evaluateCompanySummaryFast(targetCid, curItems[targetCid], targetStaff, curTools);
        const sH = evaluateCompanySummaryFast(homeCid, curItems[homeCid], homeStaff, curTools);
        const d = evalDelta2(targetCid, sT, homeCid, sH, 0);
        const blockGoal = goalTargets.length > 0 && d.goalPen > readGoalPenalty() + 0.5;
        const blockRaw = enforceFullSelfSufficiency && d.rawPen > readRawPenalty() + 0.5;
        if (!blockGoal && !blockRaw && d.netHorizonRealCC >= -0.05) {
          curEmp[emp.id] = homeCid;
          commitCompanySummary(targetCid, sT);
          commitCompanySummary(homeCid, sH);
          pruned = true;
        } else {
          homeStaff.pop();
          targetStaff.splice(tIdx, 0, emp);
        }
      }
    }

    // Bounded 2-swap employee pruning (eliminates zero-value swaps on full companies)
    if (effectiveOptimizeMoves && unlockedEmps.length >= 2) {
      let swapPruned = true;
      for (let sPass = 0; sPass < unlockedEmps.length && swapPruned; sPass++) {
        swapPruned = false;
        const baseGoal = goalTargets.length > 0 ? readGoalPenalty() : 0;
        const baseRaw = enforceFullSelfSufficiency ? readRawPenalty() : 0;
        for (let i = 0; i < unlockedEmps.length && !swapPruned; i++) {
          const eA = unlockedEmps[i];
          const cidA = curEmp[eA.id];
          const homeA = initialAssign[eA.id];
          if (cidA === homeA) continue;
          const stA = staffByCid.get(cidA);
          const idxA = stA.indexOf(eA);
          for (let j = i + 1; j < unlockedEmps.length && !swapPruned; j++) {
            const eB = unlockedEmps[j];
            const cidB = curEmp[eB.id];
            const homeB = initialAssign[eB.id];
            if (cidB === homeB || cidB === cidA) continue;
            if (cidA !== homeB && cidB !== homeA) continue;
            const stB = staffByCid.get(cidB);
            const idxB = stB.indexOf(eB);
            stA[idxA] = eB;
            stB[idxB] = eA;
            const sA = evaluateCompanySummaryFast(cidA, curItems[cidA], stA, curTools);
            const sB = evaluateCompanySummaryFast(cidB, curItems[cidB], stB, curTools);
            const d = evalDelta2(cidA, sA, cidB, sB, 0);
            const blockGoal = goalTargets.length > 0 && d.goalPen > baseGoal + 0.5;
            const blockRaw = enforceFullSelfSufficiency && d.rawPen > baseRaw + 0.5;
            if (!blockGoal && !blockRaw && d.netHorizonRealCC >= -0.05 && d.netHorizonEffCC >= -0.05) {
              curEmp[eA.id] = cidB;
              curEmp[eB.id] = cidA;
              commitCompanySummary(cidA, sA);
              commitCompanySummary(cidB, sB);
              swapPruned = true;
            } else {
              stA[idxA] = eA;
              stB[idxB] = eB;
            }
          }
        }
      }

      // Bounded full-cycle employee pruning (reverts zero-value k-way displacement cycles)
      const blockedCycleEmpIds = new Set();
      for (let cPass = 0; cPass < unlockedEmps.length; cPass++) {
        const adj = new Map();
        for (let i = 0; i < unlockedEmps.length; i++) {
          const e = unlockedEmps[i];
          if (blockedCycleEmpIds.has(e.id)) continue;
          const fromCid = curEmp[e.id];
          const toCid = initialAssign[e.id];
          if (fromCid === toCid) continue;
          if (!adj.has(fromCid)) adj.set(fromCid, []);
          adj.get(fromCid).push({ emp: e, fromCid, toCid });
        }
        const cycle = findShortestCycle(adj);
        if (!cycle || cycle.length < 2) break;

        const baseGoal = goalTargets.length > 0 ? readGoalPenalty() : 0;
        const baseRaw = enforceFullSelfSufficiency ? readRawPenalty() : 0;
        const touchedCids = Array.from(new Set(cycle.map((ed) => ed.fromCid)));
        const savedStaff = new Map();
        for (const cid of touchedCids) savedStaff.set(cid, staffByCid.get(cid).slice());

        for (const ed of cycle) {
          removeEmpFromArr(staffByCid.get(ed.fromCid), ed.emp);
          staffByCid.get(ed.toCid).push(ed.emp);
        }

        const oldSums = new Map();
        const newSums = new Map();
        let dReal = 0;
        let dEff = 0;
        for (const cid of touchedCids) {
          const oldS = summaryCache.get(cid);
          const newS = evaluateCompanySummaryFast(cid, curItems[cid], staffByCid.get(cid), curTools);
          oldSums.set(cid, oldS);
          newSums.set(cid, newS);
          dReal += newS.horizonRealCC - oldS.horizonRealCC;
          dEff += newS.horizonEffCC - oldS.horizonEffCC;
        }
        let nextRaw = 0;
        let nextGoal = 0;
        if (enforceFullSelfSufficiency) {
          for (const cid of touchedCids) {
            applySummaryRaw(oldSums.get(cid), -1);
            applySummaryRaw(newSums.get(cid), 1);
          }
          nextRaw = readRawPenalty();
          for (const cid of touchedCids) {
            applySummaryRaw(newSums.get(cid), -1);
            applySummaryRaw(oldSums.get(cid), 1);
          }
        }
        if (goalTargets.length > 0) {
          for (const cid of touchedCids) {
            const os = oldSums.get(cid);
            const ns = newSums.get(cid);
            ppByItem.set(os.itemCode, (ppByItem.get(os.itemCode) || 0) - os.steadyPP);
            ppByItem.set(ns.itemCode, (ppByItem.get(ns.itemCode) || 0) + ns.steadyPP);
          }
          nextGoal = readGoalPenalty();
          for (const cid of touchedCids) {
            const os = oldSums.get(cid);
            const ns = newSums.get(cid);
            ppByItem.set(ns.itemCode, (ppByItem.get(ns.itemCode) || 0) - ns.steadyPP);
            ppByItem.set(os.itemCode, (ppByItem.get(os.itemCode) || 0) + os.steadyPP);
          }
        }

        const blockGoal = goalTargets.length > 0 && nextGoal > baseGoal + 0.5;
        const blockRaw = enforceFullSelfSufficiency && nextRaw > baseRaw + 0.5;
        if (!blockGoal && !blockRaw && dReal >= -0.05 && dEff >= -0.05) {
          for (const ed of cycle) curEmp[ed.emp.id] = ed.toCid;
          for (const cid of touchedCids) commitCompanySummary(cid, newSums.get(cid));
        } else {
          for (const cid of touchedCids) staffByCid.set(cid, savedStaff.get(cid));
          for (const ed of cycle) blockedCycleEmpIds.add(ed.emp.id);
        }
      }
    }

    curTools = effectiveOptimizeTools ? solveToolsForState(curItems, curEmp, staffByCid) : { ...initialTools };
    const totalStats = evaluateStateDelta(
      initialItems,
      initialAssign,
      initialTools,
      curItems,
      curEmp,
      curTools,
      companies.map((c) => c.id)
    );
    const finalSummaries = new Map();
    for (const c of companies) {
      finalSummaries.set(c.id, evaluateCompanySummaryFast(c.id, curItems[c.id], staffByCid.get(c.id), curTools));
    }
    const rawDeficit = enforceFullSelfSufficiency ? computeRawDeficitFromSummaries(finalSummaries) : { penalty: 0, worstMat: null };
    return { curItems, curEmp, curTools, totalStats, rawDeficit };
  }

  const isBetterSolution = (cand, best) => {
    if (enforceFullSelfSufficiency) {
      const candPen = cand.rawDeficit.penalty;
      const bestPen = best.rawDeficit.penalty;
      if (candPen < bestPen - 0.5) return true;
      if (candPen > bestPen + 0.5) return false;
      return cand.totalStats.netHorizonEffCC > best.totalStats.netHorizonEffCC + 0.05;
    }
    return (
      cand.totalStats.netHorizonEffCC > best.totalStats.netHorizonEffCC + 0.05 &&
      cand.totalStats.netHorizonRealCC > best.totalStats.netHorizonRealCC + 0.05
    );
  };

  // Deduplicate identical seed item maps so we never optimize the same start state twice!
  const seenSeedKeys = new Set();
  const makeSeedKey = (itemsMap) => companies.map((c) => itemsMap[c.id]).join('|');

  // Seed 1: Start from actual current company items (or goal-assigned items in Self-Sufficiency mode)
  seenSeedKeys.add(makeSeedKey(goalSeedItems));
  let bestSolution = yield* runOptimizationFromSeedGen(goalSeedItems, initialAssign, 'Analyzing current portfolio');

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
      const unlockedComps = companies
        .filter((c) => !isCompLocked(c.id))
        .sort((a, b) => {
          const sa = (initialItems[a.id] === bestProdEcon.code ? 10 : 0) - (initialItems[a.id] === bestRawEcon.code ? 10 : 0);
          const sb = (initialItems[b.id] === bestProdEcon.code ? 10 : 0) - (initialItems[b.id] === bestRawEcon.code ? 10 : 0);
          return sb - sa;
        });
      const prodCompanyQuota = Math.min(
        unlockedComps.length,
        Math.max(1, Math.round(craftCount / Math.max(1, unlockedComps[0]?.maxSlots || 3)))
      );
      const seedItems = { ...goalSeedItems };
      unlockedComps.forEach((c, idx) => {
        seedItems[c.id] = idx < prodCompanyQuota ? bestProdEcon.code : bestRawEcon.code;
      });
      const sk = makeSeedKey(seedItems);
      if (!seenSeedKeys.has(sk)) {
        seenSeedKeys.add(sk);
        const altSolution = yield* runOptimizationFromSeedGen(seedItems, initialAssign, 'Testing raw/product mix');
        if (isBetterSolution(altSolution, bestSolution)) {
          bestSolution = altSolution;
        }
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
      const sk = makeSeedKey(pureRawSeed);
      if (!seenSeedKeys.has(sk)) {
        seenSeedKeys.add(sk);
        const pureRawSol = yield* runOptimizationFromSeedGen(pureRawSeed, initialAssign, 'Testing pure-raw build');
        if (isBetterSolution(pureRawSol, bestSolution)) {
          bestSolution = pureRawSol;
        }
      }
    }

    if (unlockedComps.length >= 2) {
      const topSingleProds = Array.from(econByCode.values())
        .filter((e) => !e.isRaw && !e.avoidSwitchInto && e.realCcPerPP > 0 && getSingleRawNeed(e.code))
        .sort((a, b) => b.effectiveCcPerPP - a.effectiveCcPerPP)
        .slice(0, 2);

      for (let pi = 0; pi < topSingleProds.length; pi++) {
        const prodEcon = topSingleProds[pi];
        const need = getSingleRawNeed(prodEcon.code);
        const rawCode = need.matCode;
        const rawPP = Number(gameItems?.[rawCode]?.productionPoints) || 1;
        const prodPP = Number(gameItems?.[prodEcon.code]?.productionPoints) || 1;
        const rawShare = (need.qty * rawPP) / Math.max(1e-6, prodPP + need.qty * rawPP);
        const rawCount = Math.max(1, Math.min(unlockedComps.length - 1, Math.ceil(unlockedComps.length * rawShare)));

        const ranked = [...unlockedComps].sort((a, b) => {
          const scoreA =
            (a.depositItemCode === rawCode ? 100 : 0) +
            (initialItems[a.id] === rawCode ? 25 : 0) -
            (initialItems[a.id] === prodEcon.code ? 25 : 0) +
            (Number(a.autoEngineLvl) || 0) * 5;
          const scoreB =
            (b.depositItemCode === rawCode ? 100 : 0) +
            (initialItems[b.id] === rawCode ? 25 : 0) -
            (initialItems[b.id] === prodEcon.code ? 25 : 0) +
            (Number(b.autoEngineLvl) || 0) * 5;
          return scoreB - scoreA;
        });
        const balSeed = { ...initialItems };
        ranked.forEach((c, idx) => {
          balSeed[c.id] = idx < rawCount ? rawCode : prodEcon.code;
        });
        const sk = makeSeedKey(balSeed);
        if (!seenSeedKeys.has(sk)) {
          seenSeedKeys.add(sk);
          const balSol = yield* runOptimizationFromSeedGen(balSeed, initialAssign, `Testing self-sufficient ${formatItemLabel(prodEcon.code)} chain`);
          if (isBetterSolution(balSol, bestSolution)) {
            bestSolution = balSol;
          }
        }
      }
    }
  }

  // Post-Seed Safety Net for Full Optimizer `requireSelfSufficient`
  if (enforceFullSelfSufficiency && effectiveAllowItemChanges) {
    const bestRawCode =
      Array.from(econByCode.values())
        .filter((e) => e.isRaw)
        .sort((a, b) => b.realCcPerPP - a.realCcPerPP)[0]?.code || null;

    for (let step = 0; step < companies.length; step++) {
      const curStats = bestSolution.rawDeficit;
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
          const trialSummaries = new Map();
          for (const c of companies) {
            trialSummaries.set(c.id, evaluateCompanySummaryFast(c.id, trialItems[c.id], membersOf(c.id, bestSolution.curEmp), trialTools));
          }
          const nextRawDef = computeRawDeficitFromSummaries(trialSummaries);
          if (nextRawDef.penalty >= curStats.penalty - 0.5) continue;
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
            nextRawDef.penalty < bestFix.rawDeficit.penalty - 0.5 ||
            (Math.abs(nextRawDef.penalty - bestFix.rawDeficit.penalty) <= 0.5 && totalStats.steadyDeltaRealCC > bestFix.totalStats.steadyDeltaRealCC)
          ) {
            bestFix = {
              rawDeficit: nextRawDef,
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
        rawDeficit: bestFix.rawDeficit,
      };
    }
  }

  // Post-Pass Self-Sufficiency Rescue
  if (runMode === 'self_sufficiency' && goalTargets.length > 0) {
    for (let rescueStep = 0; rescueStep < companies.length; rescueStep++) {
      const curDeficit = computeGoalDeficitPP(
        bestSolution.curItems,
        bestSolution.curEmp,
        bestSolution.curTools
      );
      if (curDeficit <= 0.05) break;

      const ppByItemMap = new Map();
      for (const c of companies) {
        const s = evaluateCompanySummaryFast(c.id, bestSolution.curItems[c.id], membersOf(c.id, bestSolution.curEmp), bestSolution.curTools);
        ppByItemMap.set(s.itemCode, (ppByItemMap.get(s.itemCode) || 0) + s.steadyPP);
      }
      let worstGoal = null;
      let worstDef = 0;
      for (const g of goalTargets) {
        const def = g.requiredDailyPP - (ppByItemMap.get(g.itemCode) || 0);
        if (def > worstDef + 0.05) {
          worstDef = def;
          worstGoal = g;
        }
      }
      if (!worstGoal) break;

      const freeComps = companies.filter(
        (c) => !isCompLocked(c.id) && bestSolution.curItems[c.id] !== worstGoal.itemCode
      );
      if (freeComps.length === 0) break;

      freeComps.sort((a, b) => {
        const scoreFree = (c) => {
          const aePP = (Number(c.autoEngineLvl) || 0) * 24;
          const staffPP = evaluateCompanySummaryFast(c.id, bestSolution.curItems[c.id], membersOf(c.id, bestSolution.curEmp), bestSolution.curTools).steadyPP;
          const depBonus = c.depositItemCode === worstGoal.itemCode ? 60 : 0;
          const sameInit = initialItems[c.id] === worstGoal.itemCode ? 40 : 0;
          return aePP * 2 + staffPP + depBonus + sameInit + (Number(c.maxSlots) || 0) * 5;
        };
        return scoreFree(b) - scoreFree(a);
      });

      const recruited = freeComps[0];
      const nextSeedItems = { ...bestSolution.curItems, [recruited.id]: worstGoal.itemCode };
      effectiveLockedCompIds.add(recruited.id);
      const rescued = yield* runOptimizationFromSeedGen(nextSeedItems, bestSolution.curEmp, `Covering ${worstGoal.label} goal`);
      const nextDeficit = computeGoalDeficitPP(rescued.curItems, rescued.curEmp, rescued.curTools);
      if (nextDeficit < curDeficit - 0.05) {
        bestSolution = rescued;
      } else {
        effectiveLockedCompIds.delete(recruited.id);
        break;
      }
    }
  }

  // Final pass: eliminate redundant 2-company production swaps (Comp A: X->Y <-> Comp B: Y->X)
  // and guarantee we never return a negative-net reshuffle when current setup is already optimal.
  const allCompIdsList = companies.map((c) => c.id);
  const evalSolutionCandidate = (candItems, candEmp, candTools) => {
    const totalStats = evaluateStateDelta(
      initialItems,
      initialAssign,
      initialTools,
      candItems,
      candEmp,
      candTools,
      allCompIdsList
    );
    const summaries = new Map();
    for (let i = 0; i < companies.length; i++) {
      const c = companies[i];
      summaries.set(c.id, evaluateCompanySummaryFast(c.id, candItems[c.id], membersOf(c.id, candEmp), candTools));
    }
    const rawDeficit = enforceFullSelfSufficiency
      ? computeRawDeficitFromSummaries(summaries)
      : { penalty: 0, worstMat: null };
    const goalPenalty = goalTargets.length > 0
      ? computeSelfSufficiencyPenalty(candItems, candEmp, candTools).penalty
      : 0;
    return { curItems: candItems, curEmp: candEmp, curTools: candTools, totalStats, rawDeficit, goalPenalty };
  };

  // Fast employee-only polish for fixed company items (1-moves & 2-swaps, zero allocations)
  const polishEmployeesForFixedItems = (fixedItems, startEmp) => {
    const empMap = { ...startEmp };
    const stMap = new Map(companies.map((c) => [c.id, []]));
    for (let i = 0; i < validEmps.length; i++) stMap.get(empMap[validEmps[i].id]).push(validEmps[i]);
    const tMap = effectiveOptimizeTools ? solveToolsForState(fixedItems, empMap, stMap) : { ...initialTools };
    const sumMap = new Map();
    for (let i = 0; i < companies.length; i++) {
      const cid = companies[i].id;
      sumMap.set(cid, evaluateCompanySummaryFast(cid, fixedItems[cid], stMap.get(cid), tMap));
    }

    const getRawPenLocal = () => (enforceFullSelfSufficiency ? computeRawDeficitFromSummaries(sumMap).penalty : 0);
    const localPpByItem = new Map();
    const localBonusByItem = new Map();
    if (goalTargets.length > 0) {
      for (const s of sumMap.values()) {
        localPpByItem.set(s.itemCode, (localPpByItem.get(s.itemCode) || 0) + s.steadyPP);
        const curB = localBonusByItem.get(s.itemCode);
        if (curB === undefined || s.companyBonusPct > curB) localBonusByItem.set(s.itemCode, s.companyBonusPct);
      }
    }
    const getGoalPenLocal = () => {
      if (goalTargets.length === 0) return 0;
      let sw = 0; let unmet = 0; let def = 0;
      for (let i = 0; i < goalTargets.length; i++) {
        const g = goalTargets[i];
        const d = g.requiredDailyPP - (localPpByItem.get(g.itemCode) || 0);
        if (d > 0.05) {
          unmet++;
          def += d;
          const ppPerWork = ssOwnerProdTotal * (1 + (localBonusByItem.get(g.itemCode) ?? ssMaxCompanyBonus) / 100);
          sw += Math.ceil(d / Math.max(1, ppPerWork));
        }
      }
      return sw * 1e6 + unmet * 1e4 + def * 10;
    };
    const swapLocalSum = (cid, oldS, newS) => {
      sumMap.set(cid, newS);
      if (goalTargets.length > 0) {
        localPpByItem.set(oldS.itemCode, (localPpByItem.get(oldS.itemCode) || 0) - oldS.steadyPP);
        localPpByItem.set(newS.itemCode, (localPpByItem.get(newS.itemCode) || 0) + newS.steadyPP);
      }
    };

    for (let r = 0; r < 14; r++) {
      const baseRaw = getRawPenLocal();
      const baseGoal = getGoalPenLocal();
      let bestMove = null;
      let bestScore = 0;
      for (let ei = 0; ei < unlockedEmps.length; ei++) {
        const emp = unlockedEmps[ei];
        const fromCid = empMap[emp.id];
        const stF = stMap.get(fromCid);
        const fIdx = stF.indexOf(emp);
        const bF = sumMap.get(fromCid);
        for (let ci = 0; ci < companies.length; ci++) {
          const comp = companies[ci];
          const toCid = comp.id;
          if (toCid === fromCid) continue;
          const stT = stMap.get(toCid);
          const bT = sumMap.get(toCid);

          if (stT.length < comp.maxSlots) {
            stF.splice(fIdx, 1); stT.push(emp);
            const sF = evaluateCompanySummaryFast(fromCid, fixedItems[fromCid], stF, tMap);
            const sT = evaluateCompanySummaryFast(toCid, fixedItems[toCid], stT, tMap);
            swapLocalSum(fromCid, bF, sF); swapLocalSum(toCid, bT, sT);
            const dEff = (sF.horizonEffCC - bF.horizonEffCC) + (sT.horizonEffCC - bT.horizonEffCC);
            const rawDrop = baseRaw - getRawPenLocal();
            const goalDrop = baseGoal - getGoalPenLocal();
            swapLocalSum(fromCid, sF, bF); swapLocalSum(toCid, sT, bT);
            stT.pop(); stF.splice(fIdx, 0, emp);
            if (rawDrop >= -0.5 && goalDrop >= -0.5) {
              const sc = Math.max(0, rawDrop) * 100 + Math.max(0, goalDrop) * 100 + dEff;
              if ((rawDrop > 0.5 || goalDrop > 0.5 || dEff > 0.05) && sc > bestScore) {
                bestScore = sc;
                bestMove = { kind: 'move', emp, fromCid, toCid, sF, sT };
              }
            }
          }

          for (let oi = 0; oi < stT.length; oi++) {
            const other = stT[oi];
            if (other.id <= emp.id || isEmpLocked(other)) continue;
            stF[fIdx] = other; stT[oi] = emp;
            const sF = evaluateCompanySummaryFast(fromCid, fixedItems[fromCid], stF, tMap);
            const sT = evaluateCompanySummaryFast(toCid, fixedItems[toCid], stT, tMap);
            swapLocalSum(fromCid, bF, sF); swapLocalSum(toCid, bT, sT);
            const dEff = (sF.horizonEffCC - bF.horizonEffCC) + (sT.horizonEffCC - bT.horizonEffCC);
            const rawDrop = baseRaw - getRawPenLocal();
            const goalDrop = baseGoal - getGoalPenLocal();
            swapLocalSum(fromCid, sF, bF); swapLocalSum(toCid, sT, bT);
            stF[fIdx] = emp; stT[oi] = other;
            if (rawDrop >= -0.5 && goalDrop >= -0.5) {
              const sc = Math.max(0, rawDrop) * 100 + Math.max(0, goalDrop) * 100 + dEff;
              if ((rawDrop > 0.5 || goalDrop > 0.5 || dEff > 0.05) && sc > bestScore) {
                bestScore = sc;
                bestMove = { kind: 'swap', emp, other, fromCid, toCid, sF, sT };
              }
            }
          }
        }
      }
      if (!bestMove) break;
      const stF = stMap.get(bestMove.fromCid);
      const stT = stMap.get(bestMove.toCid);
      if (bestMove.kind === 'move') {
        stF.splice(stF.indexOf(bestMove.emp), 1);
        stT.push(bestMove.emp);
        empMap[bestMove.emp.id] = bestMove.toCid;
      } else {
        const oi = stT.indexOf(bestMove.other);
        stF[stF.indexOf(bestMove.emp)] = bestMove.other;
        stT[oi] = bestMove.emp;
        empMap[bestMove.emp.id] = bestMove.toCid;
        empMap[bestMove.other.id] = bestMove.fromCid;
      }
      swapLocalSum(bestMove.fromCid, sumMap.get(bestMove.fromCid), bestMove.sF);
      swapLocalSum(bestMove.toCid, sumMap.get(bestMove.toCid), bestMove.sT);
    }

    const finalTools = effectiveOptimizeTools ? solveToolsForState(fixedItems, empMap, stMap) : tMap;
    return { empMap, toolsMap: finalTools };
  };

  if (effectiveAllowItemChanges) {
    const isUserLockedComp = (cid) => Boolean(lockedCompanyIds && lockedCompanyIds.has(cid));
    bestSolution = evalSolutionCandidate(bestSolution.curItems, bestSolution.curEmp, bestSolution.curTools);

    for (let pass = 0; pass < companies.length; pass++) {
      let improved = false;
      const curRawPen = bestSolution.rawDeficit.penalty;
      const curGoalPen = bestSolution.goalPenalty;

      for (let i = 0; i < companies.length && !improved; i++) {
        const cA = companies[i];
        if (isUserLockedComp(cA.id)) continue;
        if (bestSolution.curItems[cA.id] === initialItems[cA.id]) continue;

        for (let j = i + 1; j < companies.length && !improved; j++) {
          const cB = companies[j];
          if (isUserLockedComp(cB.id)) continue;
          if (bestSolution.curItems[cB.id] === initialItems[cB.id]) continue;
          const itemA = bestSolution.curItems[cA.id];
          const itemB = bestSolution.curItems[cB.id];
          if (itemA === itemB) continue;
          const isReciprocal = itemA === initialItems[cB.id] && itemB === initialItems[cA.id];
          const isPartial = itemA === initialItems[cB.id] || itemB === initialItems[cA.id];
          if (!isPartial) continue;

          const unswappedItems = { ...bestSolution.curItems, [cA.id]: itemB, [cB.id]: itemA };
          const candidates = [];

          // 1. Items-only unswap
          const t1 = effectiveOptimizeTools ? solveToolsForState(unswappedItems, bestSolution.curEmp) : bestSolution.curTools;
          candidates.push(evalSolutionCandidate(unswappedItems, bestSolution.curEmp, t1));

          // 2. Items + unlocked staff swap between cA and cB (keeps locked staff in place!)
          const staffA = membersOf(cA.id, bestSolution.curEmp);
          const staffB = membersOf(cB.id, bestSolution.curEmp);
          if (effectiveOptimizeMoves) {
            const unlockedSwap = buildUnlockedStaffSwap(cA, staffA, cB, staffB);
            if (unlockedSwap) {
              const empSwap = { ...bestSolution.curEmp };
              for (const e of unlockedSwap.nextA) empSwap[e.id] = cA.id;
              for (const e of unlockedSwap.nextB) empSwap[e.id] = cB.id;
              const t2 = effectiveOptimizeTools ? solveToolsForState(unswappedItems, empSwap) : bestSolution.curTools;
              candidates.push(evalSolutionCandidate(unswappedItems, empSwap, t2));
              if (unlockedEmps.length > 0) {
                const polSwap = polishEmployeesForFixedItems(unswappedItems, empSwap);
                candidates.push(evalSolutionCandidate(unswappedItems, polSwap.empMap, polSwap.toolsMap));
              }
            }
          }

          // 3. Items + quick employee re-optimization around any locked staff / raw margins
          if (effectiveOptimizeMoves && unlockedEmps.length > 0) {
            const pol = polishEmployeesForFixedItems(unswappedItems, bestSolution.curEmp);
            candidates.push(evalSolutionCandidate(unswappedItems, pol.empMap, pol.toolsMap));
            if (isReciprocal) {
              const polInit = polishEmployeesForFixedItems(unswappedItems, initialAssign);
              candidates.push(evalSolutionCandidate(unswappedItems, polInit.empMap, polInit.toolsMap));
            }
          }

          let bestCand = null;
          for (const cand of candidates) {
            if (enforceFullSelfSufficiency && cand.rawDeficit.penalty > curRawPen + 0.5) continue;
            if (goalTargets.length > 0 && cand.goalPenalty > curGoalPen + 0.5) continue;
            if (!bestCand || cand.totalStats.netHorizonRealCC > bestCand.totalStats.netHorizonRealCC) {
              bestCand = cand;
            }
          }

          const tol = isReciprocal ? 1.0 : 0.05;
          if (bestCand && bestCand.totalStats.netHorizonRealCC >= bestSolution.totalStats.netHorizonRealCC - tol) {
            bestSolution = bestCand;
            improved = true;
          }
        }
      }

      if (!improved) break;
    }

    // No-op baseline safety check: if doing NOTHING is equally feasible and >= net gain, stay put!
    const noopCand = evalSolutionCandidate(initialItems, initialAssign, initialTools);
    const noopRawOk = !enforceFullSelfSufficiency || noopCand.rawDeficit.penalty <= bestSolution.rawDeficit.penalty + 0.5;
    const noopGoalOk = goalTargets.length === 0 || noopCand.goalPenalty <= bestSolution.goalPenalty + 0.5;
    if (noopRawOk && noopGoalOk && bestSolution.totalStats.netHorizonRealCC <= 0.05) {
      bestSolution = noopCand;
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
    let remainingEnergyBudget = dailyEnergyRegen;

    const goalRows = goalTargets.map((g) => {
      let achievedDailyPP = 0;
      const producingCompanies = [];
      let bestBonusForItem = -Infinity;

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
      if (!Number.isFinite(bestBonusForItem)) bestBonusForItem = maxCompanyBonus;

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
        if (producingCompanies.length > 0 && energyPerDay <= remainingEnergyBudget) {
          status = 'self_work';
          remainingEnergyBudget -= energyPerDay;
        } else {
          status = 'shortfall';
        }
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

/**
 * Synchronous entry point (100% backward compatible).
 */
export function optimizeFullPortfolio(opts) {
  const gen = optimizeFullPortfolioRunner(opts);
  while (true) {
    const step = gen.next();
    if (step.done) return step.value;
  }
}

/**
 * Non-blocking browser entry point: time-slices the optimizer across macrotasks
 * (~14 ms per frame) so the UI never freezes, reporting live status via `onProgress`.
 */
export async function optimizeFullPortfolioAsync(opts, { onProgress = null, budgetMs = 14 } = {}) {
  const gen = optimizeFullPortfolioRunner(opts);
  const now = typeof performance !== 'undefined' && performance.now ? () => performance.now() : () => Date.now();
  let sliceStart = now();
  let lastProgressMsg = '';

  while (true) {
    const step = gen.next();
    if (step.done) return step.value;
    if (typeof step.value === 'string' && step.value !== lastProgressMsg) {
      lastProgressMsg = step.value;
      if (typeof onProgress === 'function') onProgress(step.value);
    }
    if (now() - sliceStart >= budgetMs) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      sliceStart = now();
    }
  }
}
