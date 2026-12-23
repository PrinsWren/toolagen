/**
 * WarEra Edging Calculator — Pure Calculation Engine
 *
 * Calculates exact target Health and Food (Hunger) levels so a player does not
 * waste hourly regeneration while inactive until a chosen return hour/clock time.
 */

export const HOUR_MS = 3_600_000;
export const MIN_ATTACK_HP = 10; // WarEra rule: cannot attack if Health < 10

/**
 * Counts discrete hourly regeneration ticks between `nowMs` (exclusive)
 * and `targetMs` (inclusive), anchored to server `nextRegenAtMs` (or top of next hour).
 */
export function countRegenTicks(nowMs, targetMs, nextRegenAtMs = null) {
  if (!Number.isFinite(nowMs) || !Number.isFinite(targetMs) || targetMs <= nowMs) {
    const fallbackFirst = computeNextTick(nowMs, nextRegenAtMs);
    return { ticks: 0, tickTimes: [], nextTickMs: fallbackFirst };
  }

  const firstTick = computeNextTick(nowMs, nextRegenAtMs);
  if (firstTick > targetMs) {
    return { ticks: 0, tickTimes: [], nextTickMs: firstTick };
  }

  const ticks = Math.floor((targetMs - firstTick) / HOUR_MS) + 1;
  const tickTimes = [];
  const cap = Math.min(ticks, 48);
  for (let i = 0; i < cap; i++) {
    tickTimes.push(firstTick + i * HOUR_MS);
  }

  return { ticks, tickTimes, nextTickMs: firstTick };
}

/**
 * Computes the timestamp of the next hourly tick strictly after `nowMs`.
 */
export function computeNextTick(nowMs, nextRegenAtMs = null) {
  if (!Number.isFinite(nextRegenAtMs)) {
    return Math.floor(nowMs / HOUR_MS) * HOUR_MS + HOUR_MS;
  }
  let t = nextRegenAtMs;
  while (t <= nowMs) t += HOUR_MS;
  while (t - HOUR_MS > nowMs) t -= HOUR_MS;
  return t;
}

/**
 * Resolves a clock time (hours 0-23, minutes 0-59) relative to `nowDate` into the
 * next upcoming timestamp (today if still in the future, otherwise tomorrow).
 */
export function resolveClockTargetMs(nowMs, targetHour, targetMinute) {
  const d = new Date(nowMs);
  const candidate = new Date(
    d.getFullYear(),
    d.getMonth(),
    d.getDate(),
    targetHour,
    targetMinute,
    0,
    0
  ).getTime();

  // Same-minute passed targets stay at "now" (0h) instead of jumping +24h -> clamped +10h
  if (candidate <= nowMs) {
    if (nowMs - candidate < 60_000) return nowMs;
    return new Date(
      d.getFullYear(),
      d.getMonth(),
      d.getDate() + 1,
      targetHour,
      targetMinute,
      0,
      0
    ).getTime();
  }
  return candidate;
}

/**
 * Computes edging targets and projections for a single regenerating bar.
 */
export function calculateBarEdging({ current, max, hourlyRegen, ticks, discreteUnit = false }) {
  const safeMax = Math.max(0.0001, Number(max) || 0);
  const safeCur = Math.min(Math.max(0, Number(current) || 0), safeMax);
  const safeRegen = Math.max(0, Number(hourlyRegen) || safeMax * 0.1);
  const safeTicks = Math.max(0, Math.floor(Number(ticks) || 0));

  const totalRegen = safeTicks * safeRegen;

  // Target level so that `target + totalRegen === max` (clamped at 0 if away >= full refill)
  const rawTarget = safeMax - totalRegen;
  const target = Math.max(0, rawTarget);
  const isBelowZero = rawTarget < -1e-9;
  const unavoidableOverflow = Math.max(0, totalRegen - safeMax);
  const ticksToFullFromZero = safeRegen > 0 ? Math.ceil((safeMax - 1e-9) / safeRegen) : 10;
  const maxZeroWasteTicks = safeRegen > 0 ? Math.floor((safeMax + 1e-9) / safeRegen) : 10;
  const extraTicksOverCap = Math.max(0, safeTicks - maxZeroWasteTicks);

  // How much to spend right now to reach `target`
  const exactToSpend = Math.max(0, safeCur - target);
  const isAlreadySafe = exactToSpend <= 1e-6;

  // What happens if the player leaves WITHOUT edging
  const projectedIfUntouchedRaw = safeCur + totalRegen;
  const projectedIfUntouched = Math.min(safeMax, projectedIfUntouchedRaw);
  const wastedIfUntouched = Math.max(0, projectedIfUntouchedRaw - safeMax);

  // What happens if the player edges down to `target`
  const afterExactEdge = Math.max(0, safeCur - exactToSpend);
  const projectedIfEdgedRaw = afterExactEdge + totalRegen;
  const projectedIfEdged = Math.min(safeMax, projectedIfEdgedRaw);
  const wastedIfEdged = Math.max(0, projectedIfEdgedRaw - safeMax);

  // For discrete-unit bars (Food/Hunger is spent in whole integer units of 1)
  let discrete = null;
  if (discreteUnit) {
    const unitsZeroWaste = Math.min(Math.floor(safeCur + 1e-9), Math.ceil(exactToSpend - 1e-9));
    const afterZeroWaste = Math.max(0, safeCur - unitsZeroWaste);
    const projectedZeroWaste = Math.min(safeMax, afterZeroWaste + totalRegen);
    const wasteZeroWaste = Math.max(0, afterZeroWaste + totalRegen - safeMax);

    const unitsConservative = Math.min(Math.floor(safeCur + 1e-9), Math.floor(exactToSpend + 1e-9));
    const afterConservative = Math.max(0, safeCur - unitsConservative);
    const projectedConservative = Math.min(safeMax, afterConservative + totalRegen);
    const wasteConservative = Math.max(0, afterConservative + totalRegen - safeMax);

    discrete = {
      unitsZeroWaste,
      afterZeroWaste,
      projectedZeroWaste,
      wasteZeroWaste,
      unitsConservative,
      afterConservative,
      projectedConservative,
      wasteConservative,
      canSpendWholeUnit: safeCur >= 1,
    };
  }

  return {
    current: safeCur,
    max: safeMax,
    hourlyRegen: safeRegen,
    ticks: safeTicks,
    totalRegen,
    rawTarget,
    target,
    isBelowZero,
    targetPct: (target / safeMax) * 100,
    currentPct: (safeCur / safeMax) * 100,
    exactToSpend,
    isAlreadySafe,
    exceedsFullCycle: totalRegen > safeMax + 1e-9,
    ticksToFullFromZero,
    maxZeroWasteTicks,
    extraTicksOverCap,
    unavoidableOverflow,
    projectedIfUntouched,
    wastedIfUntouched,
    projectedIfEdged,
    wastedIfEdged,
    discrete,
  };
}

/**
 * Estimates combat hits needed to burn `hpToBurn` Health given player Armor & Dodge %.
 * WarEra mechanics:
 * - Base attack costs 10 Health, reduced by Armor % down to a minimum of 1 Health.
 * - Dodge gives a chance to take 0 Health loss on a hit.
 * - Cannot attack if Health < 10.
 */
export function estimateCombatHits(hpToBurn, armorPct = 0, dodgePct = 0) {
  const burn = Math.max(0, Number(hpToBurn) || 0);
  const armor = Math.min(Math.max(0, Number(armorPct) || 0), 90);
  const dodge = Math.min(Math.max(0, Number(dodgePct) || 0), 90);

  const hpPerNonDodgedHit = Math.max(1, 10 * (1 - armor / 100));
  const avgHpPerClick = hpPerNonDodgedHit * (1 - dodge / 100);

  const hitsNoDodge = burn > 0 ? Math.ceil((burn - 1e-9) / hpPerNonDodgedHit) : 0;
  const expectedClicks = burn > 0 && avgHpPerClick > 0 ? Math.ceil((burn - 1e-9) / avgHpPerClick) : 0;

  return {
    hpPerNonDodgedHit,
    avgHpPerClick,
    hitsNoDodge,
    expectedClicks,
  };
}

/**
 * Full edging calculation combining Health, Food (Hunger), and the food→health interaction.
 */
export function calculateFullEdging({
  player,
  ticks,
  foodHealPercent = 15, // Steak default (15% of max HP, or overridden from API config)
  foodHealMode = 'percent', // 'percent' or 'flat'
  foodHealFlat = 20,
}) {
  const health = calculateBarEdging({
    current: player.hpCur,
    max: player.hpMax,
    hourlyRegen: player.hpRegen,
    ticks,
    discreteUnit: false,
  });

  const food = calculateBarEdging({
    current: player.foodCur,
    max: player.foodMax,
    hourlyRegen: player.foodRegen,
    ticks,
    discreteUnit: true,
  });

  // Note: cannot attack once HP < 10, so practical lowest reachable HP by fighting is < 10
  const practicalHpFloor = health.target < MIN_ATTACK_HP ? MIN_ATTACK_HP : health.target;
  const belowAttackFloorWarning = health.target < MIN_ATTACK_HP && health.current >= MIN_ATTACK_HP;

  // Combined sequence: eating `unitsZeroWaste` food restores HP, which you also burn in battle
  const foodToEat = food.discrete.unitsZeroWaste;
  const hpPerFood =
    foodHealMode === 'flat'
      ? Math.max(0, Number(foodHealFlat) || 0)
      : (player.hpMax * (Math.max(0, Number(foodHealPercent) || 0) / 100));

  const hpRestoredByFood = foodToEat * hpPerFood;
  // Total HP that must be burned in battle so you finish at `health.target` AND `food.discrete.afterZeroWaste`
  const combinedHpToBurn = Math.max(0, player.hpCur + hpRestoredByFood - health.target);

  const directHits = estimateCombatHits(health.exactToSpend, player.armorPct, player.dodgePct);
  const combinedHits = estimateCombatHits(combinedHpToBurn, player.armorPct, player.dodgePct);

  return {
    ticks,
    health,
    food,
    practicalHpFloor,
    belowAttackFloorWarning,
    foodToEat,
    hpPerFood,
    hpRestoredByFood,
    combinedHpToBurn,
    directHits,
    combinedHits,
  };
}

/**
 * Computes when Health and Food bars will reach full capacity from their current state,
 * aligned to the discrete hourly regen tick schedule.
 */
export function calculateFineTill(player, nowMs, nextRegenAtMs = null) {
  const nextTickMs = computeNextTick(nowMs, nextRegenAtMs);

  const ticksToFull = (cur, max, regen) => {
    const safeMax = Math.max(0.0001, Number(max) || 0);
    const safeCur = Math.min(Math.max(0, Number(cur) || 0), safeMax);
    const safeRegen = Math.max(0, Number(regen) || safeMax * 0.1);
    const deficit = Math.max(0, safeMax - safeCur);
    if (deficit <= 1e-6) return 0;
    if (safeRegen <= 0) return Infinity;
    return Math.ceil((deficit - 1e-9) / safeRegen);
  };

  const hpTicks = ticksToFull(player.hpCur, player.hpMax, player.hpRegen);
  const foodTicks = ticksToFull(player.foodCur, player.foodMax, player.foodRegen);
  const minTicks = Math.min(hpTicks, foodTicks);

  const tickTime = (n) => (n === 0 ? nowMs : Number.isFinite(n) ? nextTickMs + (n - 1) * HOUR_MS : null);

  return {
    hpTicks,
    foodTicks,
    minTicks,
    hpFullAtMs: tickTime(hpTicks),
    foodFullAtMs: tickTime(foodTicks),
    fineTillMs: tickTime(minTicks),
    isAlreadyFull: minTicks === 0,
    bothAlreadyFull: hpTicks === 0 && foodTicks === 0,
  };
}
