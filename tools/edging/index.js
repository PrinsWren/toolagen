/**
 * Toolagen — Edging Calculator Tool Module
 */

import {
  HOUR_MS,
  MIN_ATTACK_HP,
  countRegenTicks,
  resolveClockTargetMs,
  calculateFullEdging,
  calculateFineTill,
} from './edging.js?v=1.0.87-dev';
import { ReturnClock } from './clock.js?v=1.0.87-dev';

const STORAGE_KEY_NOTIFY = 'toolagen_edging_notify_v1';
const EDGE_AUTOSYNC_INTERVAL_MS = 5 * 60_000;
const EDGE_POST_TICK_DELAY_MS = 15_000;
const BUFF_TIGHT_WINDOW_MS = 5 * 60_000;

const playerMetaHtml = `
            <span class="meta-chip">Lvl <strong class="mono" id="display-level">18</strong></span>
            <span class="meta-chip">Health <strong class="mono" id="display-hp-summary">92 / 100</strong></span>
            <span class="meta-chip">Food <strong class="mono" id="display-food-summary">7.4 / 8.0</strong></span>
            <span class="meta-chip">Armor <strong class="mono" id="display-armor">20%</strong> · Dodge <strong class="mono" id="display-dodge">8%</strong></span>
`;

const templateHtml = `
    <!-- Edging Calculator Workspace -->
    <section class="workspace-grid" aria-label="Edging Calculator">
      <!-- Left Column: Hours Counter + Interactive Clock -->
      <div class="panel time-controls">
        <div>
          <h2 class="panel-title">Away Time</h2>
        </div>

        <!-- Hours Counter -->
        <div class="field">
          <label for="hours-input">
            <span>Hours Away</span>
            <span class="mono" id="exact-duration-label">6h 00m</span>
          </label>
          <div class="hours-stepper">
            <button type="button" class="step-btn" id="btn-hours-minus" aria-label="Decrease hours by 1">−</button>
            <div class="hours-input-box">
              <input id="hours-input" type="number" min="0" max="10" step="0.5" value="6" />
              <span class="hours-unit">hrs</span>
            </div>
            <button type="button" class="step-btn" id="btn-hours-plus" aria-label="Increase hours by 1">+</button>
          </div>
        </div>

        <input id="hours-slider" class="hours-slider" type="range" min="0" max="10" step="0.5" value="6" aria-label="Hours away slider" />

        <div class="preset-row" role="group" aria-label="Quick hour presets">
          <button type="button" class="preset-btn" data-hours="2">2h</button>
          <button type="button" class="preset-btn" data-hours="4">4h</button>
          <button type="button" class="preset-btn is-active" data-hours="6">6h</button>
          <button type="button" class="preset-btn" data-hours="8">8h</button>
          <button type="button" class="preset-btn" data-hours="10">10h</button>
        </div>

        <div class="edge-max-away-note" id="edge-max-away-note" hidden role="status" aria-live="polite"></div>

        <!-- Interactive 12h Single-Ring Return Clock (0–10h) -->
        <div class="clock-section">
          <div class="clock-mount" id="return-clock-mount"></div>
          <div class="clock-time-row">
            <label for="clock-time-input" style="font-size:12px; color: var(--text-muted);">Return time</label>
            <input id="clock-time-input" type="time" step="60" />
          </div>
        </div>

        <!-- Regen Tick Breakdown -->
        <div class="tick-summary">
          <div class="tick-row">
            <span>Regen ticks</span>
            <span class="tick-pill mono" id="tick-count-pill">6 ticks</span>
          </div>
          <div class="tick-row">
            <span>Next tick</span>
            <span class="mono" id="next-tick-countdown">--:--</span>
          </div>
          <div class="tick-row">
            <span>Full in</span>
            <span class="mono fine-till-val" id="fine-till-countdown">--:--</span>
          </div>
        </div>

        <div class="edge-buff-warning" id="edge-buff-warning" hidden role="alert"></div>

        <!-- Edging Notifications -->
        <div class="edge-notify-card" id="edging-notify-card">
          <div class="edge-notify-head">
            <span class="edge-notify-title">Notifications</span>
            <div class="edge-notify-head-actions">
              <button type="button" class="btn btn-ghost edge-notify-mini-btn" id="btn-edge-notify-test">Test</button>
            </div>
          </div>

          <label class="edge-notify-row">
            <span class="checkbox-label">
              <input type="checkbox" id="chk-edge-notify-full" />
              <span>Full / next tick overflows</span>
            </span>
            <span class="mono edge-notify-eta" id="edge-notify-full-eta">Off</span>
          </label>

          <label class="edge-notify-row">
            <span class="checkbox-label">
              <input type="checkbox" id="chk-edge-notify-buff" />
              <span>While buffed: last fill tick</span>
            </span>
            <span class="edge-notify-eta-stack">
              <span class="mono edge-notify-eta" id="edge-notify-buff-eta">Off</span>
              <span class="mono edge-notify-subwarn" id="edge-notify-buff-warn" hidden></span>
            </span>
          </label>

          <label class="edge-notify-row">
            <span class="checkbox-label">
              <input type="checkbox" id="chk-edge-notify-ticks" />
              <span>After <strong id="edge-notify-ticks-label">6 ticks</strong> (away time)</span>
            </span>
            <span class="mono edge-notify-eta" id="edge-notify-ticks-eta">Off</span>
          </label>

          <div class="edge-notify-footer">
            <label class="checkbox-label">
              <input type="checkbox" id="chk-edge-notify-sound" checked />
              <span>Sound chime</span>
            </label>
            <span class="edge-notify-perm" id="edge-notify-perm"></span>
          </div>
        </div>
      </div>

      <!-- Right Column: Shown Target Health & Food Bars + Edging Plan -->
      <div class="bars-column">
        <!-- Health Target Bar Card -->
        <article class="bar-card" aria-labelledby="health-bar-heading">
          <div class="bar-header">
            <div class="bar-title-group">
              <div class="bar-icon is-health" aria-hidden="true">❤️</div>
              <div>
                <h2 class="bar-name" id="health-bar-heading">Health</h2>
                <div class="bar-regen-sub mono" id="hp-regen-sub">+10 / tick · +60 total</div>
              </div>
            </div>
            <div class="action-badge is-spend-health" id="hp-action-badge">Use up 52 HP</div>
          </div>

          <div class="visual-bar-wrap">
            <div class="target-callout" id="hp-target-callout" style="left: 40%;">Target ≤ 40</div>
            <div class="bar-track" role="img" id="hp-bar-aria" aria-label="Health edging target bar">
              <div class="bar-seg-keep is-health" id="hp-seg-keep" style="width: 40%;"></div>
              <div class="bar-seg-spend is-health" id="hp-seg-spend" style="left: 40%; width: 52%;"></div>
              <div class="bar-seg-regen-ghost" id="hp-seg-ghost" style="left: 40%; width: 60%;"></div>
              <div class="bar-target-line" id="hp-target-line" style="left: 40%;"></div>
              <div class="bar-overlay-text">
                <span id="hp-bar-left-label">Now: 92 / 100</span>
                <span id="hp-bar-right-label">Edge to ≤ 40</span>
              </div>
            </div>
          </div>

          <div class="bar-legend">
            <span class="legend-item"><span class="legend-swatch keep-h"></span> Keep</span>
            <span class="legend-item"><span class="legend-swatch spend-h"></span> Use up now</span>
            <span class="legend-item"><span class="legend-swatch target-line"></span> Target line</span>
          </div>

          <div class="metrics-row">
            <div class="metric-box">
              <div class="metric-label">Target</div>
              <div class="metric-value" id="hp-metric-target">40.0 / 100</div>
              <div class="metric-note" id="hp-metric-target-pct">40% of max</div>
            </div>
            <div class="metric-box">
              <div class="metric-label">After Edging</div>
              <div class="metric-value text-safe" id="hp-metric-edged">100 / 100</div>
              <div class="metric-note" id="hp-metric-edged-note">0 HP wasted</div>
            </div>
            <div class="metric-box">
              <div class="metric-label">Without Edging</div>
              <div class="metric-value text-danger" id="hp-metric-untouched">52 HP wasted</div>
              <div class="metric-note" id="hp-metric-hits">~7 hits</div>
            </div>
          </div>

          <div class="note-callout" id="hp-floor-warning" hidden></div>
        </article>

        <!-- Food (Hunger) Target Bar Card -->
        <article class="bar-card" aria-labelledby="food-bar-heading">
          <div class="bar-header">
            <div class="bar-title-group">
              <div class="bar-icon is-food" aria-hidden="true">🍖</div>
              <div>
                <h2 class="bar-name" id="food-bar-heading">Food</h2>
                <div class="bar-regen-sub mono" id="food-regen-sub">+0.8 / tick · +4.8 total</div>
              </div>
            </div>
            <div class="action-badge is-spend-food" id="food-action-badge">Eat 5 food</div>
          </div>

          <div class="visual-bar-wrap">
            <div class="target-callout" id="food-target-callout" style="left: 40%;">Target ≤ 3.2</div>
            <div class="bar-track" role="img" id="food-bar-aria" aria-label="Food edging target bar">
              <div class="bar-seg-keep is-food" id="food-seg-keep" style="width: 40%;"></div>
              <div class="bar-seg-spend is-food" id="food-seg-spend" style="left: 40%; width: 52.5%;"></div>
              <div class="bar-seg-regen-ghost" id="food-seg-ghost" style="left: 40%; width: 60%;"></div>
              <div class="bar-ticks-overlay" id="food-unit-ticks"></div>
              <div class="bar-target-line" id="food-target-line" style="left: 40%;"></div>
              <div class="bar-overlay-text">
                <span id="food-bar-left-label">Now: 7.4 / 8.0</span>
                <span id="food-bar-right-label">Edge to ≤ 3.2</span>
              </div>
            </div>
          </div>

          <div class="bar-legend">
            <span class="legend-item"><span class="legend-swatch keep-f"></span> Keep</span>
            <span class="legend-item"><span class="legend-swatch spend-f"></span> Eat now</span>
            <span class="legend-item"><span class="legend-swatch target-line"></span> Target</span>
          </div>

          <div class="metrics-row">
            <div class="metric-box">
              <div class="metric-label">Target</div>
              <div class="metric-value" id="food-metric-target">3.2 / 8.0</div>
              <div class="metric-note" id="food-metric-exact">Excess: 4.2</div>
            </div>
            <div class="metric-box">
              <div class="metric-label">Recommended Eat</div>
              <div class="metric-value text-safe" id="food-metric-zero-waste">Eat 5 → 2.4</div>
              <div class="metric-note" id="food-metric-zero-note">Returns at 7.2 / 8.0</div>
            </div>
            <div class="metric-box">
              <div class="metric-label">Without Edging</div>
              <div class="metric-value text-warn" id="food-metric-untouched">4.2 wasted</div>
              <div class="metric-note" id="food-metric-alt">Or eat 4 (0.2 wasted)</div>
            </div>
          </div>

          <div class="note-callout" id="food-overflow-warning" hidden></div>
        </article>

        <!-- Combined Food + Combat Edging Helper -->
        <article class="plan-card" aria-labelledby="plan-heading">
          <div class="plan-header">
            <div>
              <h2 class="panel-title" id="plan-heading">Combined Plan</h2>
            </div>
            <div class="food-selector" id="food-type-selector" role="group" aria-label="Food type for healing calculation">
              <button type="button" class="food-opt-btn" data-food="bread">Bread</button>
              <button type="button" class="food-opt-btn is-active" data-food="steak">Steak</button>
              <button type="button" class="food-opt-btn" data-food="cookedFish">Cooked Fish</button>
            </div>
          </div>
          <ol class="plan-steps" id="plan-steps-list"></ol>
        </article>
      </div>
    </section>
`;

export default {
  id: 'edging',
  name: 'Edging Calculator',
  shortName: 'Edging',
  pageTitle: 'Toolagen — Edging Calculator',
  category: 'war',
  homeTag: 'Regen Planner',
  description: "Plan Health and Food spend before going AFK so hourly ticks don't overflow your bars, with tick and buff alerts.",
  homeCta: 'Open calculator →',
  usesPlayerBar: true,
  supportsManualOverride: true,
  supportsDemoMode: true,
  supportsNotifications: true,
  suppressDefaultLoadBanner: false,
  nativeAlertKey: 'edging',
  playerMetaHtml,
  templateHtml,

  create(host) {
    const els = {
      displayLevel: document.getElementById('display-level'),
      displayHpSummary: document.getElementById('display-hp-summary'),
      displayFoodSummary: document.getElementById('display-food-summary'),
      displayArmor: document.getElementById('display-armor'),
      displayDodge: document.getElementById('display-dodge'),

      hoursInput: document.getElementById('hours-input'),
      hoursSlider: document.getElementById('hours-slider'),
      hoursMinusBtn: document.getElementById('btn-hours-minus'),
      hoursPlusBtn: document.getElementById('btn-hours-plus'),
      exactDurationLabel: document.getElementById('exact-duration-label'),
      presetBtns: Array.from(host.root.querySelectorAll('.preset-btn')),
      maxAwayNote: document.getElementById('edge-max-away-note'),
      clockMount: document.getElementById('return-clock-mount'),
      clockTimeInput: document.getElementById('clock-time-input'),
      tickCountPill: document.getElementById('tick-count-pill'),
      nextTickCountdown: document.getElementById('next-tick-countdown'),
      fineTillCountdown: document.getElementById('fine-till-countdown'),
      buffWarning: document.getElementById('edge-buff-warning'),

      chkNotifyFull: document.getElementById('chk-edge-notify-full'),
      chkNotifyBuff: document.getElementById('chk-edge-notify-buff'),
      chkNotifyTicks: document.getElementById('chk-edge-notify-ticks'),
      chkNotifySound: document.getElementById('chk-edge-notify-sound'),
      notifyFullEta: document.getElementById('edge-notify-full-eta'),
      notifyBuffEta: document.getElementById('edge-notify-buff-eta'),
      notifyBuffWarn: document.getElementById('edge-notify-buff-warn'),
      notifyTicksLabel: document.getElementById('edge-notify-ticks-label'),
      notifyTicksEta: document.getElementById('edge-notify-ticks-eta'),
      notifyPerm: document.getElementById('edge-notify-perm'),
      btnNotifyTest: document.getElementById('btn-edge-notify-test'),

      hpRegenSub: document.getElementById('hp-regen-sub'),
      hpActionBadge: document.getElementById('hp-action-badge'),
      hpTargetCallout: document.getElementById('hp-target-callout'),
      hpSegKeep: document.getElementById('hp-seg-keep'),
      hpSegSpend: document.getElementById('hp-seg-spend'),
      hpSegGhost: document.getElementById('hp-seg-ghost'),
      hpTargetLine: document.getElementById('hp-target-line'),
      hpBarLeft: document.getElementById('hp-bar-left-label'),
      hpBarRight: document.getElementById('hp-bar-right-label'),
      hpMetricTarget: document.getElementById('hp-metric-target'),
      hpMetricTargetPct: document.getElementById('hp-metric-target-pct'),
      hpMetricEdged: document.getElementById('hp-metric-edged'),
      hpMetricEdgedNote: document.getElementById('hp-metric-edged-note'),
      hpMetricUntouched: document.getElementById('hp-metric-untouched'),
      hpMetricHits: document.getElementById('hp-metric-hits'),
      hpFloorWarning: document.getElementById('hp-floor-warning'),

      foodRegenSub: document.getElementById('food-regen-sub'),
      foodActionBadge: document.getElementById('food-action-badge'),
      foodTargetCallout: document.getElementById('food-target-callout'),
      foodSegKeep: document.getElementById('food-seg-keep'),
      foodSegSpend: document.getElementById('food-seg-spend'),
      foodSegGhost: document.getElementById('food-seg-ghost'),
      foodUnitTicks: document.getElementById('food-unit-ticks'),
      foodTargetLine: document.getElementById('food-target-line'),
      foodBarLeft: document.getElementById('food-bar-left-label'),
      foodBarRight: document.getElementById('food-bar-right-label'),
      foodMetricTarget: document.getElementById('food-metric-target'),
      foodMetricExact: document.getElementById('food-metric-exact'),
      foodMetricZeroWaste: document.getElementById('food-metric-zero-waste'),
      foodMetricZeroNote: document.getElementById('food-metric-zero-note'),
      foodMetricUntouched: document.getElementById('food-metric-untouched'),
      foodMetricAlt: document.getElementById('food-metric-alt'),
      foodOverflowWarning: document.getElementById('food-overflow-warning'),

      foodTypeBtns: Array.from(host.root.querySelectorAll('.food-opt-btn')),
      planStepsList: document.getElementById('plan-steps-list'),
    };

    const edgeState = {
      selectedFoodKey: 'steak',
      timeInputMode: 'hours',
      hoursAway: 6,
      clockHour: null,
      clockMinute: null,
    };

    let edgeAutoSyncInFlight = false;
    let edgeLastAutoSyncAttemptMs = 0;

    const edgeNotifyState = {
      full: false,
      buff: false,
      ticks: false,
      sound: true,
      ticksTargetMs: null,
      ticksArmedCount: 0,
      firedKeys: {
        full: '',
        buff: '',
        ticks: '',
      },
      lastSchedule: {},
    };

    function showMaxAwayNotice() {
      if (!els.maxAwayNote) return;
      if (els.maxAwayNote.hidden) {
        els.maxAwayNote.innerHTML =
          '<strong>10h max zero-loss limit:</strong> Both Health and Food regenerate 10% of max per hourly tick, so empty bars reach 100% cap in 10 ticks (~10h). Going past 10h always overflows and wastes regen.';
        els.maxAwayNote.hidden = false;
      }
      els.maxAwayNote.classList.remove('is-pulse');
      void els.maxAwayNote.offsetWidth;
      els.maxAwayNote.classList.add('is-pulse');
    }

    function hideMaxAwayNotice() {
      if (!els.maxAwayNote) return;
      els.maxAwayNote.hidden = true;
      els.maxAwayNote.classList.remove('is-pulse');
    }

    const clock = new ReturnClock(els.clockMount, {
      onChange(hour, minute, snappedMins) {
        if (snappedMins === 0) {
          edgeState.timeInputMode = 'hours';
          edgeState.hoursAway = 0;
        } else {
          edgeState.timeInputMode = 'clock';
          edgeState.clockHour = hour;
          edgeState.clockMinute = minute;
        }
        if (edgeNotifyState.ticks) rearmEdgingTicksTarget();
        host.ui.renderAll();
      },
      onLimitReached() {
        showMaxAwayNotice();
      },
    });

    function positionTargetCallout(el, rawPct, extraClass = '') {
      const p = Math.max(0, Math.min(100, Number(rawPct) || 0));
      let edgeCls = '';
      if (p <= 14) {
        el.style.left = '0%';
        edgeCls = ' is-edge-left';
      } else if (p >= 86) {
        el.style.left = '100%';
        edgeCls = ' is-edge-right';
      } else {
        el.style.left = `${p}%`;
      }
      el.className = `target-callout${extraClass ? ` ${extraClass}` : ''}${edgeCls}`;
    }

    function getProjectedPlayer(p, nowMs = Date.now()) {
      if (!p || host.state.mode !== 'live' || !host.state.lastFetchedAt || nowMs <= host.state.lastFetchedAt) {
        return p;
      }
      const elapsedTicks = countRegenTicks(host.state.lastFetchedAt, nowMs, host.state.nextRegenAtMs).ticks;
      if (elapsedTicks <= 0) return p;
      return {
        ...p,
        hpCur: Math.min(p.hpMax, p.hpCur + elapsedTicks * p.hpRegen),
        foodCur: Math.min(p.foodMax, p.foodCur + elapsedTicks * p.foodRegen),
      };
    }

    function computeCurrentTiming(nowMs) {
      let targetMs;
      if (edgeState.timeInputMode === 'clock' && edgeState.clockHour !== null && edgeState.clockMinute !== null) {
        targetMs = resolveClockTargetMs(nowMs, edgeState.clockHour, edgeState.clockMinute);
        const maxTargetMs = nowMs + 10 * HOUR_MS;
        if (targetMs > maxTargetMs) {
          targetMs = maxTargetMs;
          const clampedTd = new Date(targetMs);
          edgeState.clockHour = clampedTd.getHours();
          edgeState.clockMinute = clampedTd.getMinutes();
        }
        edgeState.hoursAway = Math.max(0, Math.min(10, (targetMs - nowMs) / HOUR_MS));
      } else {
        const hrs = Math.max(0, Math.min(10, Number(edgeState.hoursAway) || 0));
        edgeState.hoursAway = hrs;
        targetMs = nowMs + hrs * HOUR_MS;
        const td = new Date(targetMs);
        edgeState.clockHour = td.getHours();
        edgeState.clockMinute = td.getMinutes();
      }
      const tickInfo = countRegenTicks(nowMs, targetMs, host.state.nextRegenAtMs);
      return { nowMs, targetMs, ...tickInfo };
    }

    function renderFoodTicks(maxFood) {
      els.foodUnitTicks.innerHTML = '';
      const wholeMax = Math.floor(maxFood);
      if (wholeMax <= 1 || wholeMax > 30) return;
      for (let i = 1; i < wholeMax; i++) {
        const tick = document.createElement('div');
        tick.className = 'bar-unit-tick';
        tick.style.left = `${(i / maxFood) * 100}%`;
        els.foodUnitTicks.appendChild(tick);
      }
    }

    function renderFineTill(nowMs) {
      const { fmtHHMM, fmtCountdownLong } = host.ui;
      const ft = calculateFineTill(getProjectedPlayer(host.state.player, nowMs), nowMs, host.state.nextRegenAtMs);
      els.fineTillCountdown.classList.toggle('is-full', ft.isAlreadyFull);

      const hpNote = ft.hpTicks === 0 ? 'HP full now' : ft.hpFullAtMs ? `HP full at ${fmtHHMM(ft.hpFullAtMs)}` : 'HP: —';
      const foodNote = ft.foodTicks === 0 ? 'Food full now' : ft.foodFullAtMs ? `Food full at ${fmtHHMM(ft.foodFullAtMs)}` : 'Food: —';
      els.fineTillCountdown.title = `${hpNote} · ${foodNote}`;

      if (ft.bothAlreadyFull) {
        els.fineTillCountdown.textContent = 'Full';
      } else if (ft.isAlreadyFull) {
        const which = ft.hpTicks === 0 ? 'HP' : 'Food';
        els.fineTillCountdown.textContent = `Full (${which})`;
      } else if (ft.fineTillMs) {
        els.fineTillCountdown.textContent = `${fmtCountdownLong(ft.fineTillMs - nowMs)} (${fmtHHMM(ft.fineTillMs)})`;
      } else {
        els.fineTillCountdown.textContent = '—';
      }
    }

    function loadEdgingNotifyPrefs() {
      try {
        const raw = JSON.parse(localStorage.getItem(STORAGE_KEY_NOTIFY) || 'null');
        if (raw && typeof raw === 'object') {
          edgeNotifyState.full = Boolean(raw.full);
          edgeNotifyState.buff = Boolean(raw.buff);
          edgeNotifyState.ticks = Boolean(raw.ticks);
          edgeNotifyState.sound = raw.sound !== false;
          if (raw.firedKeys && typeof raw.firedKeys === 'object') {
            edgeNotifyState.firedKeys.full = String(raw.firedKeys.full || '');
            edgeNotifyState.firedKeys.buff = String(raw.firedKeys.buff || '');
            edgeNotifyState.firedKeys.ticks = String(raw.firedKeys.ticks || '');
          }
          if (Number.isFinite(raw.ticksTargetMs)) {
            if (raw.ticksTargetMs > Date.now() - HOUR_MS) {
              edgeNotifyState.ticksTargetMs = raw.ticksTargetMs;
              edgeNotifyState.ticksArmedCount = Number(raw.ticksArmedCount) || 0;
            }
          }
        }
      } catch (_) {}
      if (els.chkNotifyFull) els.chkNotifyFull.checked = edgeNotifyState.full;
      if (els.chkNotifyBuff) els.chkNotifyBuff.checked = edgeNotifyState.buff;
      if (els.chkNotifyTicks) els.chkNotifyTicks.checked = edgeNotifyState.ticks;
      if (els.chkNotifySound) els.chkNotifySound.checked = edgeNotifyState.sound;
      host.notify.updateNotifPermissionLabel();
    }

    function saveEdgingNotifyPrefs() {
      try {
        localStorage.setItem(
          STORAGE_KEY_NOTIFY,
          JSON.stringify({
            full: edgeNotifyState.full,
            buff: edgeNotifyState.buff,
            ticks: edgeNotifyState.ticks,
            sound: edgeNotifyState.sound,
            ticksTargetMs: edgeNotifyState.ticksTargetMs,
            ticksArmedCount: edgeNotifyState.ticksArmedCount,
            firedKeys: edgeNotifyState.firedKeys,
          })
        );
      } catch (_) {}
    }

    function rearmEdgingTicksTarget() {
      const nowMs = Date.now();
      const timing = computeCurrentTiming(nowMs);
      edgeNotifyState.ticksTargetMs = timing.targetMs;
      edgeNotifyState.ticksArmedCount = timing.ticks;
      edgeNotifyState.firedKeys.ticks = '';
      saveEdgingNotifyPrefs();
    }

    async function maybeBackgroundSyncForEdgingAlerts(nowMs = Date.now(), { force = false } = {}) {
      if (edgeAutoSyncInFlight || host.isAnyToolBusy()) return;
      if (host.state.mode !== 'live' || !host.state.player.userId) return;
      if (!edgeNotifyState.full && !edgeNotifyState.buff) return;

      const rate = host.api.getRateState();
      if (rate.blockedRemainingMs > 0) return;

      const lastFetch = host.state.lastFetchedAt || 0;
      const ageMs = nowMs - lastFetch;
      const tickJustPassed =
        lastFetch > 0 &&
        nowMs - EDGE_POST_TICK_DELAY_MS > lastFetch &&
        countRegenTicks(lastFetch, nowMs - EDGE_POST_TICK_DELAY_MS, host.state.nextRegenAtMs).ticks > 0;

      if (!force) {
        if (ageMs < EDGE_AUTOSYNC_INTERVAL_MS && !(tickJustPassed && nowMs - edgeLastAutoSyncAttemptMs >= 60_000)) {
          return;
        }
        if (nowMs - edgeLastAutoSyncAttemptMs < 60_000) return;
      } else if (ageMs < 2 * 60_000 || nowMs - edgeLastAutoSyncAttemptMs < 30_000) {
        return;
      }

      const targetUserId = host.state.player.userId;
      edgeAutoSyncInFlight = true;
      edgeLastAutoSyncAttemptMs = nowMs;
      try {
        const apiKey = host.api.getActiveApiKey();
        const fresh = await host.api.refreshPlayerStats(targetUserId, apiKey);
        if (fresh && host.state.mode === 'live' && host.state.player.userId === targetUserId) {
          host.player.updateLivePlayerStats(fresh.player, fresh.fetchedAt, { updateSyncLabel: true });
          host.ui.updateApiCounter();
          host.ui.renderAll();
        }
      } catch (_) {
        // Silent background sync — never interrupt user UI on transient errors
      } finally {
        edgeAutoSyncInFlight = false;
      }
    }

    function computeBuffTightWindow(p, nowMs, nextTickMs) {
      if (!host.ui.isPlayerBuffActive(p, nowMs) || !p?.buffEndAtMs || p.buffEndAtMs <= nowMs || !nextTickMs) {
        return null;
      }
      const ticksBeforeBuffEnd = Math.floor((p.buffEndAtMs - nextTickMs) / HOUR_MS);
      if (ticksBeforeBuffEnd >= 0) {
        const lastBuffTickMs = nextTickMs + ticksBeforeBuffEnd * HOUR_MS;
        const marginMs = p.buffEndAtMs - lastBuffTickMs;
        if (marginMs >= 0 && marginMs < BUFF_TIGHT_WINDOW_MS) {
          return {
            alreadyPastLastTick: false,
            lastBuffTickMs,
            buffEndAtMs: p.buffEndAtMs,
            marginMs,
          };
        }
        return null;
      }
      const remMs = p.buffEndAtMs - nowMs;
      if (remMs > 0 && remMs < BUFF_TIGHT_WINDOW_MS) {
        return {
          alreadyPastLastTick: true,
          lastBuffTickMs: 0,
          buffEndAtMs: p.buffEndAtMs,
          marginMs: remMs,
        };
      }
      return null;
    }

    function renderEdgingBuffWarning(nowMs, timing) {
      if (!els.buffWarning) return;
      if (host.state.mode === 'demo') {
        els.buffWarning.hidden = true;
        return;
      }
      const tight = computeBuffTightWindow(host.state.player, nowMs, timing?.nextTickMs);
      if (!tight) {
        els.buffWarning.hidden = true;
        return;
      }
      const { fmtCountdown, fmtHHMM } = host.ui;
      els.buffWarning.hidden = false;
      if (tight.alreadyPastLastTick) {
        els.buffWarning.innerHTML = `<strong>Tight buff window:</strong> Only <strong class="mono">${fmtCountdown(tight.marginMs)}</strong> left on your buff (ends <span class="mono">${fmtHHMM(tight.buffEndAtMs)}</span>) — dump hits fast!`;
      } else {
        els.buffWarning.innerHTML = `<strong>Tight buff window:</strong> Your buff ends <strong class="mono">${fmtCountdown(tight.marginMs)}</strong> after its last tick (<span class="mono">${fmtHHMM(tight.lastBuffTickMs)} → ${fmtHHMM(tight.buffEndAtMs)}</span>) — be ready to dump hits fast!`;
      }
    }

    function evaluateEdgingNotifications(nowMs, timing) {
      renderEdgingBuffWarning(nowMs, timing);
      if (!els.notifyFullEta) return;
      const { fmtNum, fmtHHMM, fmtCountdown, fmtCountdownLong, isPlayerBuffActive } = host.ui;
      const p = host.state.player;
      const displayTicks = timing?.ticks ?? 0;
      if (els.notifyTicksLabel) {
        els.notifyTicksLabel.textContent = `${displayTicks} ${displayTicks === 1 ? 'tick' : 'ticks'}`;
      }

      if (host.state.mode === 'demo') {
        const setDemoRow = (etaEl, armed) => {
          if (!etaEl) return;
          etaEl.textContent = armed ? 'Load player' : 'Off';
          etaEl.className = 'mono edge-notify-eta';
        };
        setDemoRow(els.notifyFullEta, edgeNotifyState.full);
        setDemoRow(els.notifyBuffEta, edgeNotifyState.buff);
        setDemoRow(els.notifyTicksEta, edgeNotifyState.ticks);
        if (els.notifyBuffWarn) els.notifyBuffWarn.hidden = true;
        return;
      }

      const uid = host.state.mode === 'live' && p.userId ? p.userId : 'manual';
      const projPlayer = getProjectedPlayer(p, nowMs);
      const ft = calculateFineTill(projPlayer, nowMs, host.state.nextRegenAtMs);
      let nextFullAlarmMs = 0;
      let nextBuffAlarmMs = 0;
      let nextBuffSessionKey = '';
      let nextTicksAlarmMs = 0;
      let nextTicksKey = '';

      // 1. Full / next tick overflows
      const fullCycleKey = `${uid}:full`;
      if (!edgeNotifyState.full) {
        if (edgeNotifyState.firedKeys.full) {
          edgeNotifyState.firedKeys.full = '';
          saveEdgingNotifyPrefs();
        }
        els.notifyFullEta.textContent = 'Off';
        els.notifyFullEta.className = 'mono edge-notify-eta';
      } else if (ft.isAlreadyFull || (ft.fineTillMs && ft.fineTillMs - nowMs <= HOUR_MS)) {
        const isFullNow = ft.isAlreadyFull;
        els.notifyFullEta.textContent = isFullNow ? 'Full now (sent)' : `Next tick fills (${fmtHHMM(ft.fineTillMs)})`;
        els.notifyFullEta.className = 'mono edge-notify-eta is-fired';
        if (edgeNotifyState.firedKeys.full !== fullCycleKey) {
          edgeNotifyState.firedKeys.full = fullCycleKey;
          saveEdgingNotifyPrefs();
          host.notify.sendToolagenAlert({
            title: isFullNow ? 'Toolagen — Bars Full!' : 'Toolagen — Next Tick Will Overflow',
            body: isFullNow
              ? `${p.username}: Health (${fmtNum(projPlayer.hpCur, 0)}/${fmtNum(projPlayer.hpMax, 0)}) or Food (${fmtNum(projPlayer.foodCur, 1)}/${fmtNum(projPlayer.foodMax, 0)}) is already full.`
              : `${p.username}: Next regen tick at ${fmtHHMM(ft.fineTillMs)} will cap your Health or Food. Spend now to avoid waste!`,
            playSound: edgeNotifyState.sound,
            tag: 'toolagen-edge-full',
            channel: 'edging',
          });
        }
      } else if (ft.fineTillMs) {
        if (edgeNotifyState.firedKeys.full === fullCycleKey) {
          edgeNotifyState.firedKeys.full = '';
          host.native.clearNativeFiredKey('full');
          saveEdgingNotifyPrefs();
        }
        const alertAtMs = ft.fineTillMs - HOUR_MS;
        nextFullAlarmMs = alertAtMs;
        els.notifyFullEta.textContent = `in ${fmtCountdownLong(alertAtMs - nowMs)}`;
        els.notifyFullEta.className = 'mono edge-notify-eta is-armed';
      } else {
        if (edgeNotifyState.firedKeys.full === fullCycleKey) {
          edgeNotifyState.firedKeys.full = '';
          host.native.clearNativeFiredKey('full');
          saveEdgingNotifyPrefs();
        }
        els.notifyFullEta.textContent = '—';
        els.notifyFullEta.className = 'mono edge-notify-eta';
      }

      // 2. While buffed: after last fill tick
      const buffActive = isPlayerBuffActive(p, nowMs);
      if (els.notifyBuffWarn) {
        els.notifyBuffWarn.hidden = true;
        els.notifyBuffWarn.textContent = '';
        els.notifyBuffWarn.className = 'mono edge-notify-subwarn';
      }
      if (!edgeNotifyState.buff) {
        if (edgeNotifyState.firedKeys.buff) {
          edgeNotifyState.firedKeys.buff = '';
          saveEdgingNotifyPrefs();
        }
        els.notifyBuffEta.textContent = 'Off';
        els.notifyBuffEta.className = 'mono edge-notify-eta';
      } else if (!buffActive) {
        els.notifyBuffEta.textContent = 'Waiting for buff';
        els.notifyBuffEta.className = 'mono edge-notify-eta';
      } else {
        const buffSessionKey = p.buffEndAtMs
          ? `${uid}:buff:${Math.floor(p.buffEndAtMs / 60_000)}`
          : `${uid}:buff:${new Date(nowMs).toISOString().slice(0, 10)}`;

        let targetMs = ft.isAlreadyFull ? nowMs : ft.fineTillMs || null;
        if (p.buffEndAtMs && p.buffEndAtMs > nowMs && timing?.nextTickMs) {
          const ticksBeforeBuffEnd = Math.floor((p.buffEndAtMs - timing.nextTickMs) / HOUR_MS);
          const lastBuffTickMs = ticksBeforeBuffEnd >= 0 ? timing.nextTickMs + ticksBeforeBuffEnd * HOUR_MS : 0;
          targetMs = targetMs ? Math.min(targetMs, lastBuffTickMs) : lastBuffTickMs;
        }
        const buffCycleKey = targetMs ? `${buffSessionKey}@${Math.floor(targetMs / 60_000)}` : buffSessionKey;

        const buffMarginAfterTargetMs =
          p.buffEndAtMs && targetMs ? p.buffEndAtMs - targetMs : p.buffEndAtMs ? p.buffEndAtMs - nowMs : null;
        const isTightBuffWindow =
          buffMarginAfterTargetMs !== null &&
          buffMarginAfterTargetMs >= 0 &&
          buffMarginAfterTargetMs < BUFF_TIGHT_WINDOW_MS;

        if (edgeNotifyState.firedKeys.buff === buffCycleKey) {
          els.notifyBuffEta.textContent = 'Sent (next buff armed)';
          els.notifyBuffEta.className = 'mono edge-notify-eta is-fired';
        } else if (!targetMs || targetMs <= nowMs) {
          edgeNotifyState.firedKeys.buff = buffCycleKey;
          saveEdgingNotifyPrefs();
          els.notifyBuffEta.textContent = 'Sent (next buff armed)';
          els.notifyBuffEta.className = 'mono edge-notify-eta is-fired';
          const remAfterFireMs = p.buffEndAtMs ? Math.max(0, p.buffEndAtMs - nowMs) : null;
          const fireTight = remAfterFireMs !== null && remAfterFireMs < BUFF_TIGHT_WINDOW_MS;
          host.notify.sendToolagenAlert({
            title: fireTight ? 'Toolagen — Buffed Fill Tick (Be Fast!)' : 'Toolagen — Buffed Fill Tick Reached!',
            body: fireTight
              ? `${p.username}: Last fill tick landed — buff ends in ${fmtCountdown(remAfterFireMs)} (${fmtHHMM(p.buffEndAtMs)}), dump hits fast!`
              : `${p.username}: Your buff is active and your last fill tick has landed — dump hits now!`,
            playSound: edgeNotifyState.sound,
            tag: `toolagen-edge-buff-${buffCycleKey}`,
            channel: 'edging',
          });
        } else {
          els.notifyBuffEta.textContent = `in ${fmtCountdownLong(targetMs - nowMs)} (${fmtHHMM(targetMs)})`;
          els.notifyBuffEta.className = 'mono edge-notify-eta is-armed';
          if (isTightBuffWindow && els.notifyBuffWarn) {
            els.notifyBuffWarn.textContent = `${fmtCountdown(buffMarginAfterTargetMs)} left after tick`;
            els.notifyBuffWarn.className =
              buffMarginAfterTargetMs < 2 * 60_000
                ? 'mono edge-notify-subwarn is-urgent'
                : 'mono edge-notify-subwarn';
            els.notifyBuffWarn.hidden = false;
          }
          nextBuffAlarmMs = targetMs;
          nextBuffSessionKey = buffCycleKey;
        }
      }

      // 3. After X ticks have passed (linked to Away Time)
      if (!edgeNotifyState.ticks) {
        if (edgeNotifyState.firedKeys.ticks) {
          edgeNotifyState.firedKeys.ticks = '';
          saveEdgingNotifyPrefs();
        }
        els.notifyTicksEta.textContent = 'Off';
        els.notifyTicksEta.className = 'mono edge-notify-eta';
      } else {
        if (!edgeNotifyState.ticksTargetMs) rearmEdgingTicksTarget();
        const ticksKey = `${uid}:ticks:${Math.floor((edgeNotifyState.ticksTargetMs || nowMs) / 60_000)}`;
        const remMs = (edgeNotifyState.ticksTargetMs || nowMs) - nowMs;
        if (remMs <= 0 && (edgeNotifyState.ticksArmedCount || 0) > 0) {
          els.notifyTicksEta.textContent = 'Time reached!';
          els.notifyTicksEta.className = 'mono edge-notify-eta is-fired';
          if (edgeNotifyState.firedKeys.ticks !== ticksKey) {
            edgeNotifyState.firedKeys.ticks = ticksKey;
            saveEdgingNotifyPrefs();
            host.notify.sendToolagenAlert({
              title: `Toolagen — ${edgeNotifyState.ticksArmedCount} Ticks Passed!`,
              body: `${p.username}: Your ${edgeNotifyState.ticksArmedCount}-tick away window (${fmtHHMM(edgeNotifyState.ticksTargetMs)}) is complete.`,
              playSound: edgeNotifyState.sound,
              tag: `toolagen-edge-ticks-${ticksKey}`,
              channel: 'edging',
            });
          }
        } else if (remMs <= 0) {
          els.notifyTicksEta.textContent = 'Set away time > 0 ticks';
          els.notifyTicksEta.className = 'mono edge-notify-eta';
        } else {
          nextTicksAlarmMs = edgeNotifyState.ticksTargetMs || 0;
          nextTicksKey = ticksKey;
          els.notifyTicksEta.textContent = `in ${fmtCountdownLong(remMs)} (${fmtHHMM(edgeNotifyState.ticksTargetMs)})`;
          els.notifyTicksEta.className = 'mono edge-notify-eta is-armed';
        }
      }

      edgeNotifyState.lastSchedule = {
        fullAlarmMs: nextFullAlarmMs,
        fullCycleKey,
        buffAlarmMs: nextBuffAlarmMs,
        buffSessionKey: nextBuffSessionKey,
        ticksAlarmMs: nextTicksAlarmMs,
        ticksKey: nextTicksKey,
        ticksArmedCount: edgeNotifyState.ticksArmedCount,
      };
      host.notify.pushNativeAlertSnapshot();
    }

    function renderEdging(nowMs) {
      const { fmtNum, fmtHHMM, fmtDuration, fmtCountdown } = host.ui;
      const timing = computeCurrentTiming(nowMs);
      const p = getProjectedPlayer(host.state.player, nowMs);
      const foods = host.state.foods;
      const foodObj = foods.find((f) => f.key === edgeState.selectedFoodKey) || foods[1] || foods[0];
      const useFlatHeal = foodObj.healMode === 'flat' && Number(foodObj.healFlat) > 0 && !(Number(foodObj.healPercent) > 0);

      const calc = calculateFullEdging({
        player: p,
        ticks: timing.ticks,
        foodHealPercent: foodObj.healPercent,
        foodHealMode: useFlatHeal ? 'flat' : 'percent',
        foodHealFlat: foodObj.healFlat,
      });

      // Player meta chips
      els.displayLevel.textContent = String(p.level);
      els.displayHpSummary.textContent = `${fmtNum(p.hpCur, 1)} / ${fmtNum(p.hpMax, 0)}`;
      els.displayFoodSummary.textContent = `${fmtNum(p.foodCur, 1)} / ${fmtNum(p.foodMax, 0)}`;
      els.displayArmor.textContent = `${fmtNum(p.armorPct, 0)}%`;
      els.displayDodge.textContent = `${fmtNum(p.dodgePct, 0)}%`;

      // Sync time inputs without fighting active typing
      const roundedHours = Math.round(edgeState.hoursAway * 10) / 10;
      if (document.activeElement !== els.hoursInput) {
        els.hoursInput.value = fmtNum(roundedHours, 1);
      }
      els.hoursSlider.value = String(Math.min(10, Math.max(0, Math.round(edgeState.hoursAway * 2) / 2)));
      els.exactDurationLabel.textContent = fmtDuration(timing.targetMs - nowMs);

      const hhmm = fmtHHMM(timing.targetMs);
      if (document.activeElement !== els.clockTimeInput) {
        els.clockTimeInput.value = hhmm;
      }

      els.presetBtns.forEach((btn) => {
        const presetVal = Number(btn.dataset.hours);
        btn.classList.toggle('is-active', Math.abs(edgeState.hoursAway - presetVal) < 0.15);
      });

      clock.render({
        nowMs,
        targetMs: timing.targetMs,
        tickTimes: timing.tickTimes,
        hoursAway: edgeState.hoursAway,
        fullCycleHours: calc.health.ticksToFullFromZero,
      });

      els.tickCountPill.textContent = `${timing.ticks} ${timing.ticks === 1 ? 'tick' : 'ticks'}`;
      els.tickCountPill.classList.toggle('is-overflow', calc.health.exceedsFullCycle);
      els.nextTickCountdown.textContent = `${fmtCountdown(timing.nextTickMs - nowMs)} (${fmtHHMM(timing.nextTickMs)})`;
      renderFineTill(nowMs);
      evaluateEdgingNotifications(nowMs, timing);

      // === HEALTH BAR RENDERING ===
      const h = calc.health;
      const hpMaxAwayClock = fmtHHMM(timing.nextTickMs + Math.max(0, h.maxZeroWasteTicks - 1) * HOUR_MS);
      els.hpRegenSub.textContent = `+${fmtNum(h.hourlyRegen, 1)} / tick · +${fmtNum(h.totalRegen, 1)} over ${timing.ticks} ticks`;

      const hpKeepPct = Math.min(h.currentPct, h.targetPct);
      const hpSpendPct = Math.max(0, h.currentPct - h.targetPct);

      els.hpSegKeep.style.width = `${hpKeepPct}%`;
      els.hpSegSpend.style.left = `${hpKeepPct}%`;
      els.hpSegSpend.style.width = `${hpSpendPct}%`;

      const hpGhostStart = h.isAlreadySafe ? h.currentPct : h.targetPct;
      const hpGhostWidth = Math.min(100 - hpGhostStart, (h.totalRegen / h.max) * 100);
      els.hpSegGhost.style.left = `${hpGhostStart}%`;
      els.hpSegGhost.style.width = `${hpGhostWidth}%`;

      if (h.isBelowZero) {
        els.hpTargetLine.style.left = '0%';
        els.hpTargetLine.className = 'bar-target-line';
        positionTargetCallout(els.hpTargetCallout, 0, 'is-overflow');
        els.hpTargetCallout.textContent = `Max away: ${h.maxZeroWasteTicks}h (below 0)`;
        els.hpBarRight.textContent =
          h.exactToSpend > 0 ? `Drain all (${fmtNum(h.exactToSpend, 1)} HP)` : 'Already at 0 (still caps)';
        els.hpActionBadge.className = 'action-badge is-spend-health';
        els.hpActionBadge.textContent =
          h.exactToSpend > 0
            ? `Drain all · +${fmtNum(h.unavoidableOverflow, 1)} HP wasted`
            : `Max away ${h.maxZeroWasteTicks}h · ${fmtNum(h.unavoidableOverflow, 1)} HP wasted`;
        els.hpMetricTarget.textContent = `0 / ${fmtNum(h.max, 0)} (raw ${fmtNum(h.rawTarget, 1)})`;
        els.hpMetricTargetPct.textContent = `Max zero-waste away: ${h.maxZeroWasteTicks} ticks (~${h.maxZeroWasteTicks}h)`;
      } else if (h.isAlreadySafe) {
        els.hpTargetLine.style.left = `${h.currentPct}%`;
        els.hpTargetLine.className = 'bar-target-line is-safe';
        positionTargetCallout(els.hpTargetCallout, h.currentPct, 'is-safe');
        els.hpTargetCallout.textContent = 'No waste ✓';
        els.hpBarRight.textContent = 'No waste';
        els.hpActionBadge.className = 'action-badge is-safe';
        els.hpActionBadge.textContent = 'No spend needed';
        els.hpMetricTarget.textContent = 'Safe';
        els.hpMetricTargetPct.textContent = `Current (${fmtNum(h.current, 1)}) is below ${fmtNum(h.target, 1)} cap threshold`;
      } else {
        els.hpTargetLine.style.left = `${h.targetPct}%`;
        els.hpTargetLine.className = 'bar-target-line';
        positionTargetCallout(els.hpTargetCallout, h.targetPct);
        els.hpTargetCallout.textContent = h.target <= 0 ? 'Drain to min (0)' : `Target ≤ ${fmtNum(h.target, 1)}`;
        els.hpBarRight.textContent = `Use up ${fmtNum(h.exactToSpend, 1)} HP`;
        els.hpActionBadge.className = 'action-badge is-spend-health';
        els.hpActionBadge.textContent = `Use up ${fmtNum(h.exactToSpend, 1)} HP`;
        els.hpMetricTarget.textContent = `${fmtNum(h.target, 1)} / ${fmtNum(h.max, 0)}`;
        els.hpMetricTargetPct.textContent = `${fmtNum(h.targetPct, 0)}% of max`;
      }

      els.hpBarLeft.textContent = `Now: ${fmtNum(h.current, 1)} / ${fmtNum(h.max, 0)}`;

      els.hpMetricEdged.textContent = `${fmtNum(h.projectedIfEdged, 1)} / ${fmtNum(h.max, 0)}`;
      els.hpMetricEdgedNote.textContent = h.isBelowZero
        ? `At least ${fmtNum(h.unavoidableOverflow, 1)} HP wasted past ${h.maxZeroWasteTicks} ticks`
        : h.isAlreadySafe
          ? `${fmtNum(h.max - h.projectedIfUntouched, 1)} HP headroom left at return`
          : '0 HP wasted at return';

      if (h.wastedIfUntouched > 0.05) {
        els.hpMetricUntouched.className = 'metric-value text-danger';
        els.hpMetricUntouched.textContent = `${fmtNum(h.wastedIfUntouched, 1)} HP wasted`;
      } else {
        els.hpMetricUntouched.className = 'metric-value text-safe';
        els.hpMetricUntouched.textContent = '0 HP wasted';
      }
      els.hpMetricHits.textContent = h.isAlreadySafe
        ? 'No hits needed'
        : `~${calc.directHits.expectedClicks} hits (${fmtNum(calc.directHits.hpPerNonDodgedHit, 1)} HP/hit)`;

      if (h.isBelowZero) {
        els.hpFloorWarning.hidden = false;
        els.hpFloorWarning.innerHTML =
          `<strong>Target is below 0 (${fmtNum(h.rawTarget, 1)} HP):</strong> Max time you can be away without wasting Health regen is <strong>${h.maxZeroWasteTicks} ticks (~${h.maxZeroWasteTicks}h, until ${hpMaxAwayClock})</strong> from empty. ` +
          `At <strong>${timing.ticks} ticks</strong>, you will waste at least <strong>${fmtNum(h.unavoidableOverflow, 1)} HP</strong> even if fully drained (<strong>${fmtNum(h.wastedIfUntouched, 1)} HP</strong> if untouched).` +
          (calc.belowAttackFloorWarning ? ` Note: WarEra also stops attacks once Health drops below ${MIN_ATTACK_HP} HP.` : '');
      } else if (calc.belowAttackFloorWarning) {
        els.hpFloorWarning.hidden = false;
        els.hpFloorWarning.textContent =
          `Note: WarEra stops attacks once Health drops below ${MIN_ATTACK_HP} HP. Drain as close to < ${MIN_ATTACK_HP} HP as possible.`;
      } else {
        els.hpFloorWarning.hidden = true;
      }

      // === FOOD (HUNGER) BAR RENDERING ===
      const f = calc.food;
      const fd = f.discrete;
      const foodMaxAwayClock = fmtHHMM(timing.nextTickMs + Math.max(0, f.maxZeroWasteTicks - 1) * HOUR_MS);
      els.foodRegenSub.textContent = `+${fmtNum(f.hourlyRegen, 2)} / tick · +${fmtNum(f.totalRegen, 2)} over ${timing.ticks} ticks`;

      renderFoodTicks(f.max);

      const foodKeepPct = Math.min(f.currentPct, f.targetPct);
      const foodSpendPct = Math.max(0, f.currentPct - f.targetPct);

      els.foodSegKeep.style.width = `${foodKeepPct}%`;
      els.foodSegSpend.style.left = `${foodKeepPct}%`;
      els.foodSegSpend.style.width = `${foodSpendPct}%`;

      const foodGhostStart = f.isAlreadySafe ? f.currentPct : f.targetPct;
      const foodGhostWidth = Math.min(100 - foodGhostStart, (f.totalRegen / f.max) * 100);
      els.foodSegGhost.style.left = `${foodGhostStart}%`;
      els.foodSegGhost.style.width = `${foodGhostWidth}%`;

      if (f.isBelowZero) {
        els.foodTargetLine.style.left = '0%';
        els.foodTargetLine.className = 'bar-target-line';
        positionTargetCallout(els.foodTargetCallout, 0, 'is-overflow');
        els.foodTargetCallout.textContent = `Max away: ${f.maxZeroWasteTicks}h (below 0)`;
        els.foodBarRight.textContent =
          fd.unitsZeroWaste > 0 ? `Eat all ${fd.unitsZeroWaste} food` : 'Already at 0 (still caps)';
        els.foodActionBadge.className = 'action-badge is-spend-food';
        els.foodActionBadge.textContent =
          fd.unitsZeroWaste > 0
            ? `Eat ${fd.unitsZeroWaste} · +${fmtNum(fd.wasteZeroWaste, 2)} wasted`
            : `Max away ${f.maxZeroWasteTicks}h · ${fmtNum(f.unavoidableOverflow, 2)} wasted`;
        els.foodMetricTarget.textContent = `0 / ${fmtNum(f.max, 0)} (raw ${fmtNum(f.rawTarget, 2)})`;
        els.foodMetricExact.textContent = `Max zero-waste away: ${f.maxZeroWasteTicks} ticks (~${f.maxZeroWasteTicks}h)`;
      } else if (f.isAlreadySafe) {
        els.foodTargetLine.style.left = `${f.currentPct}%`;
        els.foodTargetLine.className = 'bar-target-line is-safe';
        positionTargetCallout(els.foodTargetCallout, f.currentPct, 'is-safe');
        els.foodTargetCallout.textContent = 'No waste ✓';
        els.foodBarRight.textContent = 'No waste';
        els.foodActionBadge.className = 'action-badge is-safe';
        els.foodActionBadge.textContent = 'No food needed';
        els.foodMetricTarget.textContent = 'Safe';
        els.foodMetricExact.textContent = `Current (${fmtNum(f.current, 1)}) is below ${fmtNum(f.target, 1)} cap threshold`;
      } else {
        els.foodTargetLine.style.left = `${f.targetPct}%`;
        els.foodTargetLine.className = 'bar-target-line';
        positionTargetCallout(els.foodTargetCallout, f.targetPct);
        els.foodTargetCallout.textContent = f.target <= 0 ? 'Drain to min (0)' : `Target ≤ ${fmtNum(f.target, 1)}`;
        els.foodBarRight.textContent = `Eat ${fd.unitsZeroWaste} food`;
        if (fd.unitsZeroWaste === 0) {
          els.foodActionBadge.className = 'action-badge is-safe';
          els.foodActionBadge.textContent = 'No food needed';
        } else {
          els.foodActionBadge.className = 'action-badge is-spend-food';
          els.foodActionBadge.textContent = `Eat ${fd.unitsZeroWaste} food`;
        }
        els.foodMetricTarget.textContent = `${fmtNum(f.target, 1)} / ${fmtNum(f.max, 0)}`;
        els.foodMetricExact.textContent = `Exact excess: ${fmtNum(f.exactToSpend, 2)}`;
      }

      els.foodBarLeft.textContent = `Now: ${fmtNum(f.current, 1)} / ${fmtNum(f.max, 0)}`;

      els.foodMetricZeroWaste.textContent =
        fd.unitsZeroWaste > 0
          ? `Eat ${fd.unitsZeroWaste} → ${fmtNum(fd.afterZeroWaste, 1)}`
          : `Keep ${fmtNum(f.current, 1)}`;
      els.foodMetricZeroNote.textContent =
        fd.wasteZeroWaste > 0.05
          ? `Returns full (+${fmtNum(fd.wasteZeroWaste, 2)} wasted)`
          : `Returns at ${fmtNum(fd.projectedZeroWaste, 1)} / ${fmtNum(f.max, 0)} (0 waste)`;

      if (f.wastedIfUntouched > 0.05) {
        els.foodMetricUntouched.className = 'metric-value text-warn';
        els.foodMetricUntouched.textContent = `${fmtNum(f.wastedIfUntouched, 2)} wasted`;
      } else {
        els.foodMetricUntouched.className = 'metric-value text-safe';
        els.foodMetricUntouched.textContent = '0 wasted';
      }

      if (fd.unitsConservative !== fd.unitsZeroWaste && fd.wasteConservative > 0.01) {
        els.foodMetricAlt.textContent = `Or eat ${fd.unitsConservative} (${fmtNum(fd.wasteConservative, 2)} wasted)`;
      } else {
        els.foodMetricAlt.textContent = f.isBelowZero
          ? `Full regen in ${f.maxZeroWasteTicks} ticks`
          : f.isAlreadySafe
            ? 'No food needed'
            : 'Clean whole-unit match';
      }

      if (f.isBelowZero) {
        els.foodOverflowWarning.hidden = false;
        const afterAllWasteNote =
          fd.wasteZeroWaste > f.unavoidableOverflow + 0.01
            ? ` (<strong>${fmtNum(fd.wasteZeroWaste, 2)} Food</strong> after eating all ${fd.unitsZeroWaste} whole food, or <strong>${fmtNum(f.wastedIfUntouched, 2)} Food</strong> if untouched)`
            : ` (<strong>${fmtNum(f.wastedIfUntouched, 2)} Food</strong> if untouched)`;
        els.foodOverflowWarning.innerHTML =
          `<strong>Target is below 0 (${fmtNum(f.rawTarget, 2)} Food):</strong> Max time you can be away without wasting Food regen is <strong>${f.maxZeroWasteTicks} ticks (~${f.maxZeroWasteTicks}h, until ${foodMaxAwayClock})</strong> from empty. ` +
          `At <strong>${timing.ticks} ticks</strong>, you will waste at least <strong>${fmtNum(f.unavoidableOverflow, 2)} Food</strong> even from empty${afterAllWasteNote}.`;
      } else {
        els.foodOverflowWarning.hidden = true;
      }

      // === COMBINED EDGING SEQUENCE ===
      els.foodTypeBtns.forEach((btn) => {
        const fDef = foods.find((x) => x.key === btn.dataset.food);
        if (fDef) {
          btn.textContent = `${fDef.label} (+${fmtNum(fDef.healPercent, 0)}%)`;
        }
        btn.classList.toggle('is-active', btn.dataset.food === edgeState.selectedFoodKey);
      });

      const stepsHtml = [];
      const hpWake = Math.min(h.max, Math.max(0, p.hpCur + calc.hpRestoredByFood - calc.combinedHpToBurn) + h.totalRegen);
      if (h.isAlreadySafe && f.isAlreadySafe) {
        stepsHtml.push(
          `<li><strong>No spend needed until ${hhmm}.</strong> Both Health and Food stay below cap across all <strong>${timing.ticks} regen ticks</strong> (0 wasted).</li>`
        );
      } else {
        if (calc.foodToEat > 0) {
          const weaveNote =
            p.hpCur + calc.hpPerFood > p.hpMax
              ? ' — fight first as needed so healing never overcaps HP'
              : '';
          stepsHtml.push(
            `<li>Eat <strong>${calc.foodToEat} × ${foodObj.label}</strong> (drops Food bar from <strong>${fmtNum(f.current, 1)}</strong> to <strong>${fmtNum(fd.afterZeroWaste, 1)}</strong>, restoring <strong>+${fmtNum(calc.hpRestoredByFood, 1)} HP</strong>${weaveNote}).</li>`
          );
          if (calc.combinedHpToBurn > 0.05) {
            const hpTargetPhrase =
              h.target <= 0
                ? `as low as possible (<strong>&lt; 10 HP</strong> attack floor)`
                : `<strong>≤ ${fmtNum(h.target, 1)} / ${fmtNum(h.max, 0)}</strong>`;
            stepsHtml.push(
              `<li>Burn a total of <strong>${fmtNum(calc.combinedHpToBurn, 1)} HP</strong> in battle (~<strong>${calc.combinedHits.expectedClicks} hits</strong> with ${fmtNum(p.armorPct, 0)}% armor &amp; ${fmtNum(p.dodgePct, 0)}% dodge) until your Health sits at ${hpTargetPhrase}.</li>`
            );
          } else {
            stepsHtml.push(
              `<li>Health stays safely below <strong>${fmtNum(h.target, 1)} / ${fmtNum(h.max, 0)}</strong> even after eating — no extra hits needed.</li>`
            );
          }
        } else if (!h.isAlreadySafe) {
          const hpTargetPhrase =
            h.target <= 0
              ? `as low as possible (<strong>&lt; 10 HP</strong> attack floor)`
              : `<strong>≤ ${fmtNum(h.target, 1)} / ${fmtNum(h.max, 0)}</strong>`;
          stepsHtml.push(
            `<li>${f.isAlreadySafe ? 'Food bar is fine — no need to eat.' : 'Wait until Food reaches 1.0 before eating.'} Burn <strong>${fmtNum(h.exactToSpend, 1)} HP</strong> in battle (~<strong>${calc.directHits.expectedClicks} hits</strong>) down to ${hpTargetPhrase}.</li>`
          );
        } else if (!f.isAlreadySafe && fd.unitsZeroWaste === 0) {
          stepsHtml.push(
            `<li>Food will overflow before <strong>${hhmm}</strong>, but your bar is below <strong>1.0</strong> so you cannot eat yet (wait until next tick to eat 1).</li>`
          );
        }
        const projHp = calc.foodToEat > 0 ? hpWake : h.projectedIfEdged;
        const projFood = calc.foodToEat > 0 ? fd.projectedZeroWaste : f.projectedIfUntouched;
        stepsHtml.push(
          `<li>When you return at <strong>${hhmm}</strong> (${timing.ticks} ticks later), you will wake up at <strong>${fmtNum(projHp, 1)} / ${fmtNum(h.max, 0)} HP</strong> and <strong>${fmtNum(projFood, 1)} / ${fmtNum(f.max, 0)} Food</strong>.</li>`
        );
      }

      els.planStepsList.innerHTML = stepsHtml.join('');
    }

    // Event wiring
    let ticksRearmTimer = null;
    function setHoursAway(hrs) {
      const raw = Number(hrs);
      if (Number.isFinite(raw) && raw > 10) {
        showMaxAwayNotice();
      } else if (Number.isFinite(raw) && raw < 10) {
        hideMaxAwayNotice();
      }
      edgeState.timeInputMode = 'hours';
      edgeState.hoursAway = Math.min(10, Math.max(0, Number.isFinite(raw) ? raw : 0));
      if (edgeNotifyState.ticks) {
        clearTimeout(ticksRearmTimer);
        ticksRearmTimer = setTimeout(() => rearmEdgingTicksTarget(), 200);
      }
      host.ui.renderAll();
    }

    els.hoursInput.addEventListener('input', () => setHoursAway(els.hoursInput.value));
    els.hoursSlider.addEventListener('input', () => setHoursAway(els.hoursSlider.value));
    {
      let sliderDragging = false;
      els.hoursSlider.addEventListener('pointerdown', () => { sliderDragging = true; });
      window.addEventListener('pointerup', () => { sliderDragging = false; });
      window.addEventListener('pointercancel', () => { sliderDragging = false; });
      window.addEventListener('pointermove', (e) => {
        if (!sliderDragging) return;
        const rect = els.hoursSlider.getBoundingClientRect();
        if (e.clientX > rect.right - 2) {
          showMaxAwayNotice();
        }
      });
      els.hoursSlider.addEventListener('keydown', (e) => {
        if (['ArrowRight', 'ArrowUp', 'PageUp'].includes(e.key) && Number(els.hoursSlider.value) >= 10) {
          showMaxAwayNotice();
        }
      });
    }
    els.hoursMinusBtn.addEventListener('click', () => setHoursAway(Math.floor(edgeState.hoursAway - 0.001)));
    els.hoursPlusBtn.addEventListener('click', () => {
      if (edgeState.hoursAway >= 10 || Math.ceil(edgeState.hoursAway + 0.001) > 10) {
        showMaxAwayNotice();
        return;
      }
      setHoursAway(Math.ceil(edgeState.hoursAway + 0.001));
    });

    els.presetBtns.forEach((btn) => {
      btn.addEventListener('click', () => setHoursAway(Number(btn.dataset.hours)));
    });

    els.clockTimeInput.addEventListener('input', () => {
      const val = els.clockTimeInput.value;
      if (!val || !val.includes(':')) return;
      const [hStr, mStr] = val.split(':');
      const h = Number(hStr);
      const m = Number(mStr);
      if (Number.isFinite(h) && Number.isFinite(m)) {
        const nowMs = Date.now();
        const rawTargetMs = resolveClockTargetMs(nowMs, h, m);
        if (rawTargetMs > nowMs + 10 * HOUR_MS) {
          showMaxAwayNotice();
        } else {
          hideMaxAwayNotice();
        }
        edgeState.timeInputMode = 'clock';
        edgeState.clockHour = h;
        edgeState.clockMinute = m;
        rearmEdgingTicksTarget();
        host.ui.renderAll();
      }
    });

    els.foodTypeBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        edgeState.selectedFoodKey = btn.dataset.food;
        host.ui.renderAll();
      });
    });

    [
      [els.chkNotifyFull, 'full'],
      [els.chkNotifyBuff, 'buff'],
      [els.chkNotifyTicks, 'ticks'],
      [els.chkNotifySound, 'sound'],
    ].forEach(([chk, key]) => {
      if (!chk) return;
      chk.addEventListener('change', async () => {
        edgeNotifyState[key] = chk.checked;
        if (key in edgeNotifyState.firedKeys) {
          edgeNotifyState.firedKeys[key] = '';
          host.native.clearNativeFiredKey(key);
        }
        if (key === 'ticks' && chk.checked) rearmEdgingTicksTarget();
        if (chk.checked && key !== 'sound') {
          await host.notify.ensureNotifPermission();
        }
        host.notify.updateNotifPermissionLabel();
        saveEdgingNotifyPrefs();
        host.ui.renderAll();
      });
    });

    if (els.btnNotifyTest) {
      els.btnNotifyTest.addEventListener('click', async () => {
        await host.notify.ensureNotifPermission();
        host.notify.updateNotifPermissionLabel();
        host.notify.sendToolagenAlert({
          title: 'Toolagen — Test Notification',
          body: 'Edging alerts are working! You will be notified when your armed tick or overflow triggers.',
          playSound: edgeNotifyState.sound,
          tag: 'toolagen-test',
          channel: 'edging',
        });
      });
    }

    return {
      init() {
        loadEdgingNotifyPrefs();
      },
      onRender(nowMs) {
        renderEdging(nowMs);
      },
      onTick(nowMs) {
        const timing = computeCurrentTiming(nowMs);
        els.nextTickCountdown.textContent = `${host.ui.fmtCountdown(timing.nextTickMs - nowMs)} (${host.ui.fmtHHMM(timing.nextTickMs)})`;
        renderFineTill(nowMs);
        evaluateEdgingNotifications(nowMs, timing);
        maybeBackgroundSyncForEdgingAlerts(nowMs);
      },
      onMinuteTick(nowMs) {
        maybeBackgroundSyncForEdgingAlerts(nowMs);
      },
      onVisibilityOrResume() {
        maybeBackgroundSyncForEdgingAlerts(Date.now(), { force: true });
      },
      onPlayerLoaded({ switchedPlayer }) {
        if (switchedPlayer) {
          edgeNotifyState.firedKeys.full = '';
          edgeNotifyState.firedKeys.buff = '';
          edgeNotifyState.firedKeys.ticks = '';
          edgeNotifyState.ticksTargetMs = null;
          host.native.clearNativeFiredKey('full');
          host.native.clearNativeFiredKey('buff');
          host.native.clearNativeFiredKey('ticks');
          saveEdgingNotifyPrefs();
        }
      },
      onPermissionUpdate({ labelText, isAndroid }) {
        if (!els.notifyPerm) return;
        const autoSyncActive =
          host.state.mode === 'live' && Boolean(host.state.player.userId) && (edgeNotifyState.full || edgeNotifyState.buff);
        const suffix = autoSyncActive ? (isAndroid ? ' · Background sync on' : ' · Auto-sync on') : '';
        els.notifyPerm.textContent = `${labelText}${suffix}`;
      },
      mergeNativeFired(nativeFired) {
        if (!nativeFired || typeof nativeFired !== 'object') return false;
        let changed = false;
        if (nativeFired.full && edgeNotifyState.firedKeys.full !== String(nativeFired.full)) {
          edgeNotifyState.firedKeys.full = String(nativeFired.full);
          host.notify.recordFiredNotification({
            title: 'Edging alert triggered',
            body: 'Full / next tick overflow alert fired in background.',
            tag: `native-full-${nativeFired.full}`,
            channel: 'edging',
          });
          changed = true;
        }
        if (nativeFired.buff && edgeNotifyState.firedKeys.buff !== String(nativeFired.buff)) {
          edgeNotifyState.firedKeys.buff = String(nativeFired.buff);
          host.notify.recordFiredNotification({
            title: 'Buffed last fill tick',
            body: 'Buffed last fill tick alert fired in background.',
            tag: `native-buff-${nativeFired.buff}`,
            channel: 'edging',
          });
          changed = true;
        }
        if (nativeFired.ticks && edgeNotifyState.firedKeys.ticks !== String(nativeFired.ticks)) {
          edgeNotifyState.firedKeys.ticks = String(nativeFired.ticks);
          host.notify.recordFiredNotification({
            title: 'Away-time ticks reached',
            body: 'Scheduled away-time tick alert fired in background.',
            tag: `native-ticks-${nativeFired.ticks}`,
            channel: 'edging',
          });
          changed = true;
        }
        if (changed) saveEdgingNotifyPrefs();
        return changed;
      },
      getNativeAlertConfig() {
        const s = edgeNotifyState.lastSchedule || {};
        return {
          full: edgeNotifyState.full,
          buff: edgeNotifyState.buff,
          ticks: edgeNotifyState.ticks,
          firedFull: edgeNotifyState.firedKeys.full || '',
          firedBuff: edgeNotifyState.firedKeys.buff || '',
          firedTicks: edgeNotifyState.firedKeys.ticks || '',
          fullAlarmMs: s.fullAlarmMs || 0,
          fullCycleKey: s.fullCycleKey || '',
          buffAlarmMs: s.buffAlarmMs || 0,
          buffSessionKey: s.buffSessionKey || '',
          ticksAlarmMs: s.ticksAlarmMs || 0,
          ticksKey: s.ticksKey || '',
          ticksArmedCount: s.ticksArmedCount || edgeNotifyState.ticksArmedCount || 0,
        };
      },
      getActiveNotifications() {
        const items = [];
        if (edgeNotifyState.full) {
          const statusText = els.notifyFullEta?.textContent || 'Armed';
          const isFired = els.notifyFullEta?.classList.contains('is-fired');
          const isArmed = els.notifyFullEta?.classList.contains('is-armed');
          items.push({
            id: 'edge:full',
            tool: 'edging',
            toolLabel: 'Edging',
            title: 'Full / next tick overflows',
            meta: statusText,
            tone: isFired ? 'fired' : isArmed ? 'armed' : '',
            onDisable() {
              edgeNotifyState.full = false;
              edgeNotifyState.firedKeys.full = '';
              if (els.chkNotifyFull) els.chkNotifyFull.checked = false;
              host.native.clearNativeFiredKey('full');
              saveEdgingNotifyPrefs();
              host.notify.updateNotifPermissionLabel();
              host.ui.renderAll();
            },
          });
        }
        if (edgeNotifyState.buff) {
          const baseStatus = els.notifyBuffEta?.textContent || 'Waiting for buff';
          const warnSub = els.notifyBuffWarn && !els.notifyBuffWarn.hidden ? els.notifyBuffWarn.textContent : '';
          const statusText = warnSub ? `${baseStatus} · ${warnSub}` : baseStatus;
          const isFired = els.notifyBuffEta?.classList.contains('is-fired') || Boolean(warnSub);
          const isArmed = els.notifyBuffEta?.classList.contains('is-armed');
          items.push({
            id: 'edge:buff',
            tool: 'edging',
            toolLabel: 'Edging',
            title: 'Buffed last fill tick',
            meta: statusText,
            tone: isFired ? 'fired' : isArmed ? 'armed' : '',
            onDisable() {
              edgeNotifyState.buff = false;
              edgeNotifyState.firedKeys.buff = '';
              if (els.chkNotifyBuff) els.chkNotifyBuff.checked = false;
              host.native.clearNativeFiredKey('buff');
              saveEdgingNotifyPrefs();
              host.notify.updateNotifPermissionLabel();
              host.ui.renderAll();
            },
          });
        }
        if (edgeNotifyState.ticks) {
          const ticksLbl = els.notifyTicksLabel?.textContent || `${edgeNotifyState.ticksArmedCount || 0} ticks`;
          const statusText = els.notifyTicksEta?.textContent || 'Armed';
          const isFired = els.notifyTicksEta?.classList.contains('is-fired');
          const isArmed = els.notifyTicksEta?.classList.contains('is-armed');
          items.push({
            id: 'edge:ticks',
            tool: 'edging',
            toolLabel: 'Edging',
            title: `After ${ticksLbl}`,
            meta: statusText,
            tone: isFired ? 'fired' : isArmed ? 'armed' : '',
            onDisable() {
              edgeNotifyState.ticks = false;
              edgeNotifyState.firedKeys.ticks = '';
              if (els.chkNotifyTicks) els.chkNotifyTicks.checked = false;
              host.native.clearNativeFiredKey('ticks');
              saveEdgingNotifyPrefs();
              host.notify.updateNotifPermissionLabel();
              host.ui.renderAll();
            },
          });
        }
        return items;
      },
      isBusy() {
        return edgeAutoSyncInFlight;
      },
    };
  },
};
