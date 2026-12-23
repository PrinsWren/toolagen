/**
 * Toolagen — Company Optimizer v2.0 Tool Module
 *
 * Jointly optimizes company production items (with live orderbook prices,
 * price stability / spike protection, and 5 cc switch fees), employee moves /
 * swaps / 3-way rotations, and universal Hammer assignments in one unified plan.
 */

import { loadCompanyOptimizerData } from './api.js?v=1.0.76-dev';
import {
  HAMMER_TIERS,
  ITEM_LABELS,
  evaluateCurrentPortfolioSnapshot,
  formatItemLabel,
  formatTraitLabel,
  optimizeFullPortfolioAsync,
} from './engine.js?v=1.0.76-dev';

const STORAGE_KEYS = {
  inventoryHammers: 'toolagen_inventory_hammers_v1', // Shared with Employee Manager!
  marketHistory: 'toolagen_market_history_v1',       // Shared with Market View!
  prefs: 'toolagen_opt_prefs_v1',
  goals: 'toolagen_opt_goals_v1',
  lockedEmpIds: 'toolagen_emp_locked_v1',            // Shared contract locks!
  lockedCompIds: 'toolagen_opt_locked_comps_v1',
};

const RUN_MODE_NOTES = {
  full: '★ Recommended for maximum profit: jointly optimizes company items, employee traits/moves, and hammers together so cross-synergies (like pairing a Specialist with a switched company and a Legendary hammer) are never missed.',
  self_sufficiency:
    'Self-Sufficiency mode: maximizes Automated Engines (AE), employees, and hammers to hit your daily production goals first — Self-Work is only suggested as a last resort when full company capacity cannot cover a goal — and optimizes any leftover companies for maximum profit.',
  employees_only:
    'Employee Mover only: keeps your current company items and hammers fixed, and only optimizes employee moves, swaps, and 3-way rotations. Note: running Full Optimizer usually earns more by pairing traits with better items.',
  hammers_only:
    'Hammer Assigner only: keeps your current company items and employee placements fixed, and only optimizes equipped + spare hammer assignments. Note: running Full Optimizer usually earns more by matching hammers to optimized placements.',
  resources_only:
    'Resource Calculator only: keeps your current employees and hammers fixed, and only recommends which items each company should produce (factoring in switch fees & price stability). Note: running Full Optimizer usually earns more by moving matching Specialists to switched companies.',
};

const RUN_MODE_BTN_LABELS = {
  full: { run: 'Run Full Optimizer', rerun: 'Re-optimize Portfolio' },
  self_sufficiency: { run: 'Plan Self-Sufficiency', rerun: 'Re-plan Self-Sufficiency' },
  employees_only: { run: 'Find Employee Moves', rerun: 'Re-check Employee Moves' },
  hammers_only: { run: 'Assign Hammers', rerun: 'Re-assign Hammers' },
  resources_only: { run: 'Calculate Best Items', rerun: 'Recalculate Items' },
};

const GOAL_ITEM_ORDER = [
  'ammo',
  'lightAmmo',
  'heavyAmmo',
  'steak',
  'bread',
  'cookedFish',
  'cocain',
  'steel',
  'concrete',
  'oil',
  'paper',
  'lead',
  'iron',
  'limestone',
  'grain',
  'livestock',
  'fish',
  'coca',
  'petroleum',
  'wood',
];

const GOAL_ITEM_OPTIONS_HTML = GOAL_ITEM_ORDER.filter((code) => ITEM_LABELS[code])
  .map((code) => `<option value="${code}">${ITEM_LABELS[code]}</option>`)
  .join('');

const playerMetaHtml = `
            <span class="meta-chip">Companies <strong class="mono" id="opt-stat-companies">0</strong></span>
            <span class="meta-chip">Employees <strong class="mono" id="opt-stat-employees">0</strong></span>
            <span class="meta-chip">Hammers <strong class="mono" id="opt-stat-hammers">0</strong></span>
            <span class="meta-chip">Owner Mgmt <strong class="mono" id="opt-stat-mgmt">+0%</strong></span>
`;

const templateHtml = `
      <!-- Always-visible Top Portfolio Overview -->
      <section class="panel opt-overview-panel" id="opt-overview-panel" hidden aria-label="Current portfolio overview">
        <div class="opt-ov-head">
          <div class="opt-ov-title-wrap">
            <span class="opt-ov-eyebrow">CURRENT PORTFOLIO OVERVIEW</span>
            <span class="opt-ov-meta mono" id="opt-ov-meta">—</span>
          </div>
          <span class="ga-badge" id="opt-ov-ss-badge">—</span>
        </div>
        <div class="opt-ov-grid">
          <div class="opt-ov-metric">
            <span class="opt-ov-label">Current Profit / Day</span>
            <strong class="opt-ov-value mono" id="opt-ov-profit">—</strong>
            <span class="opt-ov-sub mono" id="opt-ov-profit-sub">—</span>
          </div>
          <div class="opt-ov-metric">
            <span class="opt-ov-label">Current Self-Sufficiency</span>
            <strong class="opt-ov-value mono" id="opt-ov-ss-pct">—</strong>
            <span class="opt-ov-sub mono" id="opt-ov-ss-sub">—</span>
          </div>
          <div class="opt-ov-metric">
            <span class="opt-ov-label" id="opt-ov-sw-label">Best Self-Work</span>
            <strong class="opt-ov-value opt-ov-value-sm" id="opt-ov-sw-target">—</strong>
            <span class="opt-ov-sub mono" id="opt-ov-sw-sub">—</span>
          </div>
        </div>
        <div class="opt-ov-sw-plan" id="opt-ov-sw-plan" hidden></div>
        <div class="opt-ov-products" id="opt-ov-products"></div>
      </section>

      <section class="panel emp-settings-panel" aria-label="Company optimizer options">
        <div class="opt-mode-bar" role="tablist" aria-label="Optimizer mode">
          <div class="opt-mode-tabs" id="opt-mode-tabs">
            <button type="button" class="btn btn-ghost opt-mode-btn is-active" data-opt-mode="full" role="tab" aria-selected="true">Full Optimizer ★</button>
            <button type="button" class="btn btn-ghost opt-mode-btn" data-opt-mode="self_sufficiency" role="tab" aria-selected="false">Self-Sufficiency</button>
            <button type="button" class="btn btn-ghost opt-mode-btn" data-opt-mode="employees_only" role="tab" aria-selected="false">Employee Mover</button>
            <button type="button" class="btn btn-ghost opt-mode-btn" data-opt-mode="hammers_only" role="tab" aria-selected="false">Hammer Assigner</button>
            <button type="button" class="btn btn-ghost opt-mode-btn" data-opt-mode="resources_only" role="tab" aria-selected="false">Resource Calculator</button>
          </div>
          <div class="opt-mode-note" id="opt-mode-note"></div>
          <div class="opt-heavy-warn" id="opt-full-heavy-warn" role="note">
            <span class="opt-heavy-warn-icon" aria-hidden="true">⚠</span>
            <span><strong>Heavy calculation:</strong> Full Optimizer runs a multi-seed search directly in your browser across every company’s production item, employee trait synergies, 2/3-way rotations, and hammer assignments simultaneously. Large portfolios (15+ companies or 30+ staff, especially with <em>Self-sufficient build only</em>) can briefly use noticeable CPU — use <em>Employee Mover</em>, <em>Hammer Assigner</em>, or <em>Resource Calculator</em> for instant single-focus runs.</span>
          </div>
        </div>

        <div class="opt-goals-box" id="opt-goals-box" hidden>
          <div class="emp-hammer-inv-head">
            <span class="emp-hammer-inv-title">Daily Self-Sufficiency Goals <span class="emp-hammer-inv-hint">(target items/day — leftover companies optimize for max profit)</span></span>
            <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
              <button type="button" class="btn btn-ghost emp-clear-hammers-btn" id="btn-opt-goal-preset">War Kit Preset (50 Ammo · 5 Steak · 1 Pill)</button>
              <button type="button" class="btn btn-ghost emp-clear-hammers-btn" id="btn-opt-clear-goals" hidden>Clear goals</button>
            </div>
          </div>
          <form class="opt-goal-form" id="opt-goal-form" autocomplete="off">
            <select id="opt-goal-item-select" class="ga-select" aria-label="Goal item">
              ${GOAL_ITEM_OPTIONS_HTML}
            </select>
            <div class="input-wrap opt-goal-qty-wrap">
              <input id="opt-goal-qty-input" type="number" min="1" max="100000" step="1" value="50" placeholder="Qty/day" aria-label="Daily quantity" />
            </div>
            <button type="submit" class="btn btn-ghost" id="btn-opt-add-goal">+ Add Goal</button>
            <label class="checkbox-label" title="Also allocate companies to produce the raw materials required by manufactured goals (e.g. Lead for Ammo)">
              <input type="checkbox" id="opt-chk-self-supply-raw" />
              <span>Also produce raw inputs myself</span>
            </label>
          </form>
          <div class="emp-manual-tool-chips" id="opt-goal-chips"></div>
        </div>

        <div class="opt-settings-grid">
          <div class="field" id="opt-field-horizon">
            <label for="opt-horizon-select"><span>Horizon</span></label>
            <select id="opt-horizon-select" class="ga-select">
              <option value="14">14 days</option>
              <option value="30" selected>30 days</option>
              <option value="60">60 days</option>
              <option value="90">90 days</option>
            </select>
          </div>

          <div class="field" id="opt-field-metric" hidden>
            <label for="opt-metric-select"><span>Optimize For</span></label>
            <select id="opt-metric-select" class="ga-select">
              <option value="cc" selected>Profit (cc/day)</option>
              <option value="pp">Raw Output (PP/h)</option>
            </select>
          </div>

          <div class="field" id="opt-field-pricing">
            <label for="opt-pricing-select"><span>Market Pricing</span></label>
            <select id="opt-pricing-select" class="ga-select">
              <option value="instant" selected>Instant (Bid / Ask)</option>
              <option value="limit">Limit (Ask / Bid)</option>
              <option value="mid">Orderbook Mid</option>
              <option value="official">Official Avg</option>
            </select>
          </div>

          <div class="field" id="opt-field-stability">
            <label for="opt-stability-select"><span>Price Stability Guard</span></label>
            <select id="opt-stability-select" class="ga-select">
              <option value="conservative">Conservative (Avoid spikes)</option>
              <option value="balanced" selected>Balanced (Recommended)</option>
              <option value="aggressive">Aggressive (Max spot profit)</option>
            </select>
          </div>
        </div>

        <div class="emp-toggles-row opt-toggles-row">
          <label class="checkbox-label" id="opt-lbl-allow-items">
            <input type="checkbox" id="opt-chk-allow-items" checked />
            <span>Optimize company items (<span id="opt-switch-fee-label">5</span> cc switch fee)</span>
          </label>
          <label class="checkbox-label" id="opt-lbl-full-self-sufficient" title="Only recommend builds that produce 100% of the raw materials required by their own manufactured products (no buying raw on the market)">
            <input type="checkbox" id="opt-chk-full-self-sufficient" />
            <span>Self-sufficient build only (no buying raw)</span>
          </label>
          <label class="checkbox-label" id="opt-lbl-ignore-spec" title="Treat all employees as having equal specialization so the optimizer finds the best long-term steady-state setup without clinging to old item specs">
            <input type="checkbox" id="opt-chk-ignore-spec" />
            <span>Ignore specialization</span>
          </label>
          <label class="checkbox-label" id="opt-lbl-respect-locks">
            <input type="checkbox" id="opt-chk-respect-locks" checked />
            <span>Respect 10-day contract locks</span>
          </label>
          <label class="checkbox-label" id="opt-lbl-reassign-tools">
            <input type="checkbox" id="opt-chk-reassign-tools" checked />
            <span>Reassign equipped hammers</span>
          </label>
        </div>

        <div class="emp-hammer-inv-box opt-hammer-box" id="opt-hammer-box">
          <div class="emp-hammer-inv-head">
            <span class="emp-hammer-inv-title">Spare Inventory Hammers <span class="emp-hammer-inv-hint">(saved locally — auto-assigned to optimal employees)</span></span>
            <button type="button" class="btn btn-ghost emp-clear-hammers-btn" id="btn-opt-clear-hammers" hidden>Clear spare</button>
          </div>
          <div class="emp-hammer-tier-grid" id="opt-hammer-tier-grid"></div>
          <form class="emp-manual-tool-bar" id="opt-manual-tool-form" autocomplete="off">
            <span class="emp-manual-tool-label">Or add exact rolled %:</span>
            <div class="input-wrap emp-tool-pct-wrap">
              <input id="opt-tool-bonus-input" type="number" min="1" max="100" step="0.5" placeholder="e.g. 34" />
            </div>
            <button type="submit" class="btn btn-ghost" id="btn-opt-add-tool">+ Add %</button>
            <div class="emp-manual-tool-chips" id="opt-manual-tool-chips"></div>
          </form>
        </div>

        <div class="opt-run-bar" id="opt-run-bar">
          <span class="opt-run-hint mono" id="opt-run-hint">Load a player above to begin</span>
          <button type="button" class="btn btn-primary" id="btn-opt-run" disabled>Run Optimizer</button>
        </div>

        <div class="emp-inv-note" id="opt-token-note" hidden></div>
      </section>

      <div class="ga-empty-state" id="opt-empty-prompt">
        <p>Select a player above — or click <strong>Load</strong> with your Player API key active — to jointly optimize company items, employee placements, and hammers.</p>
      </div>

      <!-- Portfolio Impact Summary Strip -->
      <section class="mkt-kpi-grid" id="opt-kpi-grid" hidden aria-label="Optimized portfolio impact">
        <div class="mkt-kpi-card">
          <span class="mkt-kpi-label" id="opt-kpi-current-label">Current Profit</span>
          <strong class="mkt-kpi-value mono" id="opt-kpi-current">—</strong>
          <span class="mkt-kpi-sub mono" id="opt-kpi-current-sub">Live orderbook · before wages</span>
        </div>
        <div class="mkt-kpi-card">
          <span class="mkt-kpi-label" id="opt-kpi-optimized-label">Optimized Steady Profit</span>
          <strong class="mkt-kpi-value mono text-safe" id="opt-kpi-optimized">—</strong>
          <span class="mkt-kpi-sub mono" id="opt-kpi-optimized-sub">—</span>
        </div>
        <div class="mkt-kpi-card" id="opt-kpi-switch-card">
          <span class="mkt-kpi-label">Upfront Switch Cost</span>
          <strong class="mkt-kpi-value mono" id="opt-kpi-switch-cost">0 cc</strong>
          <span class="mkt-kpi-sub mono" id="opt-kpi-switch-sub">0 item switches</span>
        </div>
        <div class="mkt-kpi-card">
          <span class="mkt-kpi-label" id="opt-kpi-net-label">Net Gain (30d)</span>
          <strong class="mkt-kpi-value mono text-safe" id="opt-kpi-net">—</strong>
          <span class="mkt-kpi-sub mono" id="opt-kpi-breakeven">—</span>
        </div>
      </section>

      <!-- Optimized Build Self-Sufficiency Banner -->
      <section class="opt-plan-ss-banner" id="opt-plan-ss-banner" hidden aria-label="Optimized build self-sufficiency status"></section>

      <!-- 0. Self-Sufficiency Goals & Self-Work Report -->
      <section class="panel" id="opt-goals-report-panel" hidden aria-labelledby="opt-goals-report-heading">
        <div class="panel-header">
          <div>
            <h3 class="panel-title" id="opt-goals-report-heading">Self-Sufficiency Goals &amp; Self-Work Plan</h3>
          </div>
          <span class="ga-badge" id="opt-goals-report-badge">—</span>
        </div>
        <div class="emp-rec-list" id="opt-goals-report-list"></div>
      </section>

      <!-- 1. Company Item Switches -->
      <section class="panel" id="opt-items-panel" hidden aria-labelledby="opt-items-heading">
        <div class="panel-header">
          <div>
            <h3 class="panel-title" id="opt-items-heading">1. Company Production Changes</h3>
          </div>
          <span class="ga-badge" id="opt-items-count">0 changes</span>
        </div>
        <div class="emp-rec-list" id="opt-items-list"></div>
      </section>

      <!-- 2. Employee Moves & Swaps -->
      <section class="panel" id="opt-moves-panel" hidden aria-labelledby="opt-moves-heading">
        <div class="panel-header">
          <div>
            <h3 class="panel-title" id="opt-moves-heading">2. Employee Moves &amp; Swaps</h3>
          </div>
          <span class="ga-badge" id="opt-moves-count">0 steps</span>
        </div>
        <div class="emp-rec-list" id="opt-moves-list"></div>
      </section>

      <!-- 3. Hammer Assignments -->
      <section class="panel" id="opt-tools-panel" hidden aria-labelledby="opt-tools-heading">
        <div class="panel-header">
          <div>
            <h3 class="panel-title" id="opt-tools-heading">3. Hammer Assignments (Optimal Final Placement)</h3>
          </div>
          <span class="ga-badge" id="opt-tools-count">0 changes</span>
        </div>
        <div class="emp-rec-list" id="opt-tools-list"></div>
        <details class="opt-all-hammers-details" id="opt-all-hammers-details" hidden>
          <summary class="opt-all-hammers-summary" id="opt-all-hammers-summary">Show all employee hammer assignments</summary>
          <div class="emp-rec-list" id="opt-all-hammers-list" style="margin-top:8px;"></div>
        </details>
      </section>

      <!-- 4. Final Optimized Blueprint -->
      <section class="panel" id="opt-blueprint-panel" hidden aria-labelledby="opt-blueprint-heading">
        <div class="panel-header">
          <div>
            <h3 class="panel-title" id="opt-blueprint-heading">Optimized Company Blueprint</h3>
          </div>
          <div class="ga-badges">
            <span class="ga-badge" id="opt-blueprint-ss-badge" hidden>—</span>
            <span class="ga-badge" id="opt-blueprint-count">0 companies</span>
          </div>
        </div>
        <div class="emp-roster-grid" id="opt-blueprint-list"></div>
      </section>
`;

export default {
  id: 'optimizer',
  name: 'Company Optimizer',
  shortName: 'Optimizer',
  pageTitle: 'Toolagen — Company Optimizer',
  category: 'eco',
  homeTag: 'Full Portfolio',
  description:
    'Jointly optimize what every company produces, where every employee works, and who gets each hammer — factoring in live orderbooks, price stability, and switch fees.',
  homeCta: 'Open optimizer →',
  usesPlayerBar: true,
  supportsManualOverride: false,
  supportsDemoMode: false,
  supportsNotifications: false,
  suppressDefaultLoadBanner: true,
  emptyIdentifierMessage:
    'Enter a player username/ID above — or add your Player API key in the top-right API menu to optimize your companies, employees, and hammers.',
  playerMetaHtml,
  templateHtml,

  create(host) {
    const els = {
      overviewPanel: document.getElementById('opt-overview-panel'),
      ovMeta: document.getElementById('opt-ov-meta'),
      ovSsBadge: document.getElementById('opt-ov-ss-badge'),
      ovProfit: document.getElementById('opt-ov-profit'),
      ovProfitSub: document.getElementById('opt-ov-profit-sub'),
      ovSsPct: document.getElementById('opt-ov-ss-pct'),
      ovSsSub: document.getElementById('opt-ov-ss-sub'),
      ovSwLabel: document.getElementById('opt-ov-sw-label'),
      ovSwTarget: document.getElementById('opt-ov-sw-target'),
      ovSwSub: document.getElementById('opt-ov-sw-sub'),
      ovSwPlan: document.getElementById('opt-ov-sw-plan'),
      ovProducts: document.getElementById('opt-ov-products'),
      planSsBanner: document.getElementById('opt-plan-ss-banner'),
      blueprintSsBadge: document.getElementById('opt-blueprint-ss-badge'),
      lblFullSelfSufficient: document.getElementById('opt-lbl-full-self-sufficient'),
      chkFullSelfSufficient: document.getElementById('opt-chk-full-self-sufficient'),
      modeTabs: document.getElementById('opt-mode-tabs'),
      modeNote: document.getElementById('opt-mode-note'),
      fullHeavyWarn: document.getElementById('opt-full-heavy-warn'),
      goalsBox: document.getElementById('opt-goals-box'),
      goalForm: document.getElementById('opt-goal-form'),
      goalItemSelect: document.getElementById('opt-goal-item-select'),
      goalQtyInput: document.getElementById('opt-goal-qty-input'),
      goalPresetBtn: document.getElementById('btn-opt-goal-preset'),
      clearGoalsBtn: document.getElementById('btn-opt-clear-goals'),
      chkSelfSupplyRaw: document.getElementById('opt-chk-self-supply-raw'),
      goalChips: document.getElementById('opt-goal-chips'),
      goalsReportPanel: document.getElementById('opt-goals-report-panel'),
      goalsReportBadge: document.getElementById('opt-goals-report-badge'),
      goalsReportList: document.getElementById('opt-goals-report-list'),
      lblAllowItems: document.getElementById('opt-lbl-allow-items'),
      lblIgnoreSpec: document.getElementById('opt-lbl-ignore-spec'),
      lblRespectLocks: document.getElementById('opt-lbl-respect-locks'),
      lblReassignTools: document.getElementById('opt-lbl-reassign-tools'),
      hammerBox: document.getElementById('opt-hammer-box'),
      fieldHorizon: document.getElementById('opt-field-horizon'),
      fieldMetric: document.getElementById('opt-field-metric'),
      fieldPricing: document.getElementById('opt-field-pricing'),
      fieldStability: document.getElementById('opt-field-stability'),
      metricSelect: document.getElementById('opt-metric-select'),
      horizonSelect: document.getElementById('opt-horizon-select'),
      pricingSelect: document.getElementById('opt-pricing-select'),
      stabilitySelect: document.getElementById('opt-stability-select'),
      chkAllowItems: document.getElementById('opt-chk-allow-items'),
      chkIgnoreSpec: document.getElementById('opt-chk-ignore-spec'),
      chkRespectLocks: document.getElementById('opt-chk-respect-locks'),
      chkReassignTools: document.getElementById('opt-chk-reassign-tools'),
      switchFeeLabel: document.getElementById('opt-switch-fee-label'),
      hammerTierGrid: document.getElementById('opt-hammer-tier-grid'),
      clearHammersBtn: document.getElementById('btn-opt-clear-hammers'),
      manualToolForm: document.getElementById('opt-manual-tool-form'),
      toolBonusInput: document.getElementById('opt-tool-bonus-input'),
      manualToolChips: document.getElementById('opt-manual-tool-chips'),
      runBtn: document.getElementById('btn-opt-run'),
      runHint: document.getElementById('opt-run-hint'),
      tokenNote: document.getElementById('opt-token-note'),
      emptyPrompt: document.getElementById('opt-empty-prompt'),
      statCompanies: document.getElementById('opt-stat-companies'),
      statEmployees: document.getElementById('opt-stat-employees'),
      statHammers: document.getElementById('opt-stat-hammers'),
      statMgmt: document.getElementById('opt-stat-mgmt'),
      kpiGrid: document.getElementById('opt-kpi-grid'),
      kpiCurrentLabel: document.getElementById('opt-kpi-current-label'),
      kpiCurrent: document.getElementById('opt-kpi-current'),
      kpiCurrentSub: document.getElementById('opt-kpi-current-sub'),
      kpiOptimizedLabel: document.getElementById('opt-kpi-optimized-label'),
      kpiOptimized: document.getElementById('opt-kpi-optimized'),
      kpiOptimizedSub: document.getElementById('opt-kpi-optimized-sub'),
      kpiSwitchCard: document.getElementById('opt-kpi-switch-card'),
      kpiSwitchCost: document.getElementById('opt-kpi-switch-cost'),
      kpiSwitchSub: document.getElementById('opt-kpi-switch-sub'),
      kpiNetLabel: document.getElementById('opt-kpi-net-label'),
      kpiNet: document.getElementById('opt-kpi-net'),
      kpiBreakeven: document.getElementById('opt-kpi-breakeven'),
      itemsPanel: document.getElementById('opt-items-panel'),
      itemsCount: document.getElementById('opt-items-count'),
      itemsList: document.getElementById('opt-items-list'),
      movesPanel: document.getElementById('opt-moves-panel'),
      movesCount: document.getElementById('opt-moves-count'),
      movesList: document.getElementById('opt-moves-list'),
      toolsPanel: document.getElementById('opt-tools-panel'),
      toolsHeading: document.getElementById('opt-tools-heading'),
      toolsCount: document.getElementById('opt-tools-count'),
      toolsList: document.getElementById('opt-tools-list'),
      allHammersDetails: document.getElementById('opt-all-hammers-details'),
      allHammersSummary: document.getElementById('opt-all-hammers-summary'),
      allHammersList: document.getElementById('opt-all-hammers-list'),
      itemsHeading: document.getElementById('opt-items-heading'),
      movesHeading: document.getElementById('opt-moves-heading'),
      blueprintPanel: document.getElementById('opt-blueprint-panel'),
      blueprintCount: document.getElementById('opt-blueprint-count'),
      blueprintList: document.getElementById('opt-blueprint-list'),
    };

    const optState = {
      data: null,
      loading: false,
      computing: false,
      dirty: false,
      lastPlan: null,
      lastComputeMs: 0,
      loadedUserId: '',
      loadedApiKey: '',
      horizonDays: 30,
      pricingMode: 'instant',
      stabilityMode: 'balanced',
      runMode: 'full',
      optMetric: 'cc',
      selfSupplyRawInputs: false,
      fullSelfSufficientOnly: false,
      goals: [],
      allowItemChanges: true,
      ignoreSpecialization: false,
      respectContractLocks: true,
      includeEquippedReassign: true,
      rarityCounts: [0, 0, 0, 0, 0, 0],
      manualTools: [],
      manualLockedEmpIds: new Set(),
      lockedCompIds: new Set(),
      doneKeys: new Set(),
    };

    function inferHammerTierKey(pct) {
      if (pct >= 46) return 'mythic';
      if (pct >= 31) return 'legendary';
      if (pct >= 21) return 'epic';
      if (pct >= 13) return 'rare';
      if (pct >= 7) return 'uncommon';
      return 'common';
    }

    function loadPrefs() {
      try {
        const raw = JSON.parse(localStorage.getItem(STORAGE_KEYS.prefs) || 'null');
        if (raw && typeof raw === 'object') {
          if ([14, 30, 60, 90].includes(Number(raw.horizonDays))) optState.horizonDays = Number(raw.horizonDays);
          if (['instant', 'limit', 'mid', 'official'].includes(raw.pricingMode)) optState.pricingMode = raw.pricingMode;
          if (['conservative', 'balanced', 'aggressive'].includes(raw.stabilityMode)) {
            optState.stabilityMode = raw.stabilityMode;
          }
          if (['full', 'self_sufficiency', 'employees_only', 'hammers_only', 'resources_only'].includes(raw.runMode)) {
            optState.runMode = raw.runMode;
          }
          if (['cc', 'pp'].includes(raw.optMetric)) optState.optMetric = raw.optMetric;
          if (typeof raw.selfSupplyRawInputs === 'boolean') optState.selfSupplyRawInputs = raw.selfSupplyRawInputs;
          if (typeof raw.fullSelfSufficientOnly === 'boolean') optState.fullSelfSufficientOnly = raw.fullSelfSufficientOnly;
          if (typeof raw.allowItemChanges === 'boolean') optState.allowItemChanges = raw.allowItemChanges;
          if (typeof raw.ignoreSpecialization === 'boolean') optState.ignoreSpecialization = raw.ignoreSpecialization;
          if (typeof raw.respectContractLocks === 'boolean') optState.respectContractLocks = raw.respectContractLocks;
          if (typeof raw.includeEquippedReassign === 'boolean') {
            optState.includeEquippedReassign = raw.includeEquippedReassign;
          }
        }
      } catch (_) {}

      try {
        const rawInv = JSON.parse(localStorage.getItem(STORAGE_KEYS.inventoryHammers) || 'null');
        if (rawInv && typeof rawInv === 'object') {
          if (Array.isArray(rawInv.rarityCounts)) {
            optState.rarityCounts = HAMMER_TIERS.map((_, i) =>
              Math.max(0, Math.min(99, Math.floor(Number(rawInv.rarityCounts[i]) || 0)))
            );
          }
          if (Array.isArray(rawInv.manualTools)) {
            optState.manualTools = rawInv.manualTools
              .filter((t) => t && Number(t.bonusPct) > 0)
              .map((t) => ({
                id: String(t.id || `manual_${Math.random().toString(36).slice(2, 7)}`),
                code: 'hammer',
                family: 'hammer',
                rarity: String(t.rarity || inferHammerTierKey(Number(t.bonusPct))),
                bonusPct: Number(t.bonusPct),
                durability: null,
                isBroken: false,
              }));
          }
        }
      } catch (_) {}

      try {
        const rawLocks = JSON.parse(localStorage.getItem(STORAGE_KEYS.lockedEmpIds) || '[]');
        if (Array.isArray(rawLocks)) optState.manualLockedEmpIds = new Set(rawLocks.map(String));
      } catch (_) {}

      try {
        const rawCompLocks = JSON.parse(localStorage.getItem(STORAGE_KEYS.lockedCompIds) || '[]');
        if (Array.isArray(rawCompLocks)) optState.lockedCompIds = new Set(rawCompLocks.map(String));
      } catch (_) {}

      try {
        const rawGoals = JSON.parse(localStorage.getItem(STORAGE_KEYS.goals) || '[]');
        if (Array.isArray(rawGoals)) {
          optState.goals = rawGoals
            .filter((g) => g && g.itemCode && ITEM_LABELS[g.itemCode] && Number(g.qtyPerDay) > 0)
            .map((g) => ({ itemCode: String(g.itemCode), qtyPerDay: Math.max(1, Math.round(Number(g.qtyPerDay))) }));
        }
      } catch (_) {}

      if (els.horizonSelect) els.horizonSelect.value = String(optState.horizonDays);
      if (els.metricSelect) els.metricSelect.value = optState.optMetric;
      if (els.pricingSelect) els.pricingSelect.value = optState.pricingMode;
      if (els.stabilitySelect) els.stabilitySelect.value = optState.stabilityMode;
      if (els.chkSelfSupplyRaw) els.chkSelfSupplyRaw.checked = optState.selfSupplyRawInputs;
      if (els.chkFullSelfSufficient) els.chkFullSelfSufficient.checked = optState.fullSelfSufficientOnly;
      if (els.chkAllowItems) els.chkAllowItems.checked = optState.allowItemChanges;
      if (els.chkIgnoreSpec) els.chkIgnoreSpec.checked = optState.ignoreSpecialization;
      if (els.chkRespectLocks) els.chkRespectLocks.checked = optState.respectContractLocks;
      if (els.chkReassignTools) els.chkReassignTools.checked = optState.includeEquippedReassign;
    }

    function savePrefs() {
      try {
        localStorage.setItem(
          STORAGE_KEYS.prefs,
          JSON.stringify({
            horizonDays: optState.horizonDays,
            pricingMode: optState.pricingMode,
            stabilityMode: optState.stabilityMode,
            runMode: optState.runMode,
            optMetric: optState.optMetric,
            selfSupplyRawInputs: optState.selfSupplyRawInputs,
            fullSelfSufficientOnly: optState.fullSelfSufficientOnly,
            allowItemChanges: optState.allowItemChanges,
            ignoreSpecialization: optState.ignoreSpecialization,
            respectContractLocks: optState.respectContractLocks,
            includeEquippedReassign: optState.includeEquippedReassign,
          })
        );
      } catch (_) {}
    }

    function saveGoals() {
      try {
        localStorage.setItem(STORAGE_KEYS.goals, JSON.stringify(optState.goals));
      } catch (_) {}
    }

    function saveInventoryHammers() {
      try {
        localStorage.setItem(
          STORAGE_KEYS.inventoryHammers,
          JSON.stringify({
            rarityCounts: optState.rarityCounts,
            manualTools: optState.manualTools,
          })
        );
      } catch (_) {}
    }

    function saveLocks() {
      try {
        localStorage.setItem(STORAGE_KEYS.lockedEmpIds, JSON.stringify(Array.from(optState.manualLockedEmpIds)));
        localStorage.setItem(STORAGE_KEYS.lockedCompIds, JSON.stringify(Array.from(optState.lockedCompIds)));
      } catch (_) {}
    }

    function getLocalMarketHistory() {
      try {
        const raw = JSON.parse(localStorage.getItem(STORAGE_KEYS.marketHistory) || 'null');
        return raw && typeof raw === 'object' ? raw : {};
      } catch (_) {
        return {};
      }
    }

    function getCombinedInventoryTools() {
      const list = [];
      HAMMER_TIERS.forEach((tier, idx) => {
        const count = optState.rarityCounts[idx] || 0;
        for (let k = 0; k < count; k++) {
          list.push({
            id: `tier_${tier.key}_${k + 1}`,
            code: `hammer${idx + 1}`,
            family: 'hammer',
            rarity: tier.key,
            bonusPct: tier.typicalPct,
            isApproxTier: true,
            durability: null,
            isBroken: false,
          });
        }
      });
      for (const t of optState.manualTools) list.push(t);
      return list;
    }

    function fmtSigned(val, decimals = 2, suffix = '') {
      const sign = val >= 0 ? '+' : '';
      return `${sign}${host.ui.fmtNum(val, decimals)}${suffix}`;
    }

    function fmtToolLabel(tool) {
      if (!tool) return 'No hammer';
      const rar = tool.rarity ? tool.rarity.charAt(0).toUpperCase() + tool.rarity.slice(1) : '';
      const pctStr = tool.isApproxTier
        ? `~+${host.ui.fmtNum(tool.bonusPct, 0)}%`
        : `+${host.ui.fmtNum(tool.bonusPct, 1)}%`;
      return `${rar ? rar + ' ' : ''}Hammer (${pctStr})`;
    }

    function stabPillClass(status) {
      if (status === 'strong') return 'is-stable';
      if (status === 'spike') return 'is-spike';
      if (status === 'volatile' || status === 'sell_pressure') return 'is-warn';
      if (status === 'dip') return 'is-dip';
      return 'is-steady';
    }

    function renderHammerControls() {
      const { escapeHtml, fmtNum } = host.ui;
      const totalSpare = optState.rarityCounts.reduce((a, b) => a + b, 0) + optState.manualTools.length;
      if (els.clearHammersBtn) els.clearHammersBtn.hidden = totalSpare === 0;

      if (els.hammerTierGrid) {
        els.hammerTierGrid.innerHTML = HAMMER_TIERS.map((tier, idx) => {
          const count = optState.rarityCounts[idx] || 0;
          return `
            <div class="emp-hammer-tier-card${count > 0 ? ' has-count' : ''}">
              <div class="emp-tier-top">
                <span class="emp-tier-name"><span class="emp-tier-dot is-${tier.key}"></span>${escapeHtml(tier.label)}</span>
                <span class="emp-tier-pct mono">~${tier.typicalPct}%</span>
              </div>
              <div class="emp-tier-stepper">
                <button type="button" class="emp-tier-btn" data-opt-tier-idx="${idx}" data-opt-tier-delta="-1"${count <= 0 ? ' disabled' : ''}>−</button>
                <span class="emp-tier-count mono">${count}</span>
                <button type="button" class="emp-tier-btn" data-opt-tier-idx="${idx}" data-opt-tier-delta="1">+</button>
              </div>
            </div>
          `;
        }).join('');
      }

      if (els.manualToolChips) {
        els.manualToolChips.innerHTML = optState.manualTools
          .map((t) => {
            const rar = t.rarity ? t.rarity.charAt(0).toUpperCase() + t.rarity.slice(1) : 'Hammer';
            return `
              <span class="player-chip is-pinned">
                <span class="player-chip-load mono" style="cursor:default;">${escapeHtml(rar)} +${fmtNum(t.bonusPct, 1)}%</span>
                <button type="button" class="player-chip-pin" data-opt-remove-tool="${escapeHtml(t.id)}" title="Remove hammer">×</button>
              </span>
            `;
          })
          .join('');
      }
    }

    function renderModeAndGoalsUI() {
      const { escapeHtml, fmtNum } = host.ui;
      const mode = optState.runMode;

      if (els.modeTabs) {
        els.modeTabs.querySelectorAll('[data-opt-mode]').forEach((btn) => {
          const active = btn.dataset.optMode === mode;
          btn.classList.toggle('is-active', active);
          btn.setAttribute('aria-selected', String(active));
        });
      }
      if (els.modeNote) {
        els.modeNote.textContent = RUN_MODE_NOTES[mode] || RUN_MODE_NOTES.full;
        els.modeNote.classList.toggle('is-recommended', mode === 'full');
      }
      if (els.fullHeavyWarn) {
        els.fullHeavyWarn.hidden = mode !== 'full';
      }
      if (els.goalsBox) {
        els.goalsBox.hidden = mode !== 'self_sufficiency';
      }
      if (els.clearGoalsBtn) {
        els.clearGoalsBtn.hidden = optState.goals.length === 0;
      }
      if (els.goalChips) {
        if (optState.goals.length === 0) {
          els.goalChips.innerHTML =
            '<span style="color:var(--text-muted); font-size:12px;">No daily goals yet — add an item above or click War Kit Preset.</span>';
        } else {
          els.goalChips.innerHTML = optState.goals
            .map(
              (g) => `
              <span class="player-chip is-pinned">
                <span class="player-chip-load mono" style="cursor:default;">${fmtNum(g.qtyPerDay, 0)}/day ${escapeHtml(formatItemLabel(g.itemCode))}</span>
                <button type="button" class="player-chip-pin" data-opt-remove-goal="${escapeHtml(g.itemCode)}" title="Remove goal">×</button>
              </span>
            `
            )
            .join('');
        }
      }

      // Show only relevant settings, toggles & hammer controls for the selected mode
      const isSubEmpOrHam = mode === 'employees_only' || mode === 'hammers_only';
      const usingRawPP = isSubEmpOrHam && optState.optMetric === 'pp';
      if (els.fieldHorizon) els.fieldHorizon.hidden = mode === 'hammers_only';
      if (els.fieldMetric) els.fieldMetric.hidden = !isSubEmpOrHam;
      if (els.fieldPricing) els.fieldPricing.hidden = usingRawPP;
      if (els.fieldStability) els.fieldStability.hidden = isSubEmpOrHam;
      if (els.lblAllowItems) els.lblAllowItems.hidden = mode !== 'full';
      if (els.lblFullSelfSufficient) els.lblFullSelfSufficient.hidden = mode !== 'full';
      if (els.lblIgnoreSpec) els.lblIgnoreSpec.hidden = mode === 'hammers_only';
      if (els.lblRespectLocks) els.lblRespectLocks.hidden = mode === 'hammers_only' || mode === 'resources_only';
      if (els.lblReassignTools) els.lblReassignTools.hidden = mode === 'employees_only' || mode === 'resources_only';
      if (els.hammerBox) els.hammerBox.hidden = mode === 'employees_only' || mode === 'resources_only';
    }

    function updateHeaderAndRunBar() {
      const data = optState.data;
      const invTools = getCombinedInventoryTools();
      renderModeAndGoalsUI();
      renderHammerControls();

      if (!data) {
        if (els.runBtn) {
          els.runBtn.disabled = true;
          els.runBtn.textContent = 'Run Optimizer';
        }
        if (els.runHint) {
          els.runHint.className = 'opt-run-hint mono';
          els.runHint.textContent = 'Load a player above to begin';
        }
        return;
      }

      if (els.switchFeeLabel) els.switchFeeLabel.textContent = String(data.changeItemCost || 5);
      els.statCompanies.textContent = String(data.companies.length);
      els.statEmployees.textContent = String(data.employees.length);
      els.statHammers.textContent = data.usingOwnToken
        ? `${data.equippedToolsCount} eq · ${invTools.length} inv`
        : `${invTools.length} inv (key for eq)`;
      els.statMgmt.textContent = `+${data.ownerManagementPts * 2}% (Lvl ${data.ownerManagementLvl})`;

      if (els.tokenNote) {
        if (!data.usingOwnToken) {
          els.tokenNote.className = 'emp-inv-note is-warn';
          els.tokenNote.textContent =
            'Public roster mode: WarEra hides equipped hammers and hidden traits unless your own Player API key is entered in the top-right API menu.';
          els.tokenNote.hidden = false;
        } else {
          els.tokenNote.hidden = true;
        }
      }

      if (els.runBtn) {
        const missingGoals = optState.runMode === 'self_sufficiency' && optState.goals.length === 0;
        const labels = RUN_MODE_BTN_LABELS[optState.runMode] || RUN_MODE_BTN_LABELS.full;
        els.runBtn.disabled = optState.loading || optState.computing || missingGoals;
        if (optState.computing) {
          els.runBtn.textContent = 'Optimizing…';
        } else if (optState.lastPlan) {
          els.runBtn.textContent = labels.rerun;
        } else {
          els.runBtn.textContent = labels.run;
        }
      }

      if (els.runHint) {
        const missingGoals = optState.runMode === 'self_sufficiency' && optState.goals.length === 0;
        if (optState.computing) {
          els.runHint.className = 'opt-run-hint mono';
          els.runHint.textContent = 'Calculating optimal companies, moves & hammers…';
        } else if (missingGoals) {
          els.runHint.className = 'opt-run-hint mono text-warn';
          els.runHint.textContent = 'Add at least 1 daily goal above (or click War Kit Preset)';
        } else if (optState.lastPlan && optState.dirty) {
          els.runHint.className = 'opt-run-hint mono text-warn';
          els.runHint.textContent = 'Options changed — click Re-optimize to update plan';
        } else if (optState.lastPlan) {
          els.runHint.className = 'opt-run-hint mono text-safe';
          els.runHint.textContent = `Plan up to date (${optState.lastComputeMs} ms)`;
        } else {
          const btnLabel = (RUN_MODE_BTN_LABELS[optState.runMode] || RUN_MODE_BTN_LABELS.full).run;
          els.runHint.className = 'opt-run-hint mono';
          els.runHint.textContent = `Ready (${data.companies.length} companies, ${data.employees.length} staff) — click ${btnLabel}`;
        }
      }
    }

    function markOptionsDirty() {
      optState.dirty = true;
      updateHeaderAndRunBar();
      // If a plan is already displayed, update lock button states in the Blueprint without re-running the solver
      if (optState.lastPlan) {
        renderBlueprintLockStatesOnly();
      }
    }

    function renderBlueprintLockStatesOnly() {
      if (!els.blueprintList) return;
      els.blueprintList.querySelectorAll('[data-opt-lock-emp]').forEach((btn) => {
        const locked = optState.manualLockedEmpIds.has(btn.dataset.optLockEmp);
        btn.classList.toggle('is-locked', locked);
        btn.textContent = locked ? '🔒 Locked' : '🔓 Movable';
      });
      els.blueprintList.querySelectorAll('[data-opt-lock-comp]').forEach((btn) => {
        const locked = optState.lockedCompIds.has(btn.dataset.optLockComp);
        btn.classList.toggle('is-locked', locked);
        btn.textContent = locked ? '🔒 Item Pinned' : '🔓 Switchable';
      });
    }

    function pricingModeDisplayLabel(mode) {
      if (mode === 'limit') return 'Limit (Ask/Bid)';
      if (mode === 'mid') return 'Orderbook Mid';
      if (mode === 'official') return 'Official Avg';
      return 'Instant (Bid/Ask)';
    }

    function renderCurrentOverview() {
      if (!els.overviewPanel) return;
      const data = optState.data;
      if (!data) {
        els.overviewPanel.hidden = true;
        return;
      }
      const { escapeHtml, fmtNum } = host.ui;
      const snap = evaluateCurrentPortfolioSnapshot({
        employees: data.employees,
        companies: data.companies,
        gameItems: data.gameItems,
        producibleCodes: data.producibleCodes,
        officialPrices: data.officialPrices,
        orderbooksByCode: data.orderbooksByCode,
        sharedHistoryByCode: data.sharedHistoryByCode,
        localHistoryByCode: getLocalMarketHistory(),
        pricingMode: optState.pricingMode,
        stabilityMode: optState.stabilityMode,
        ownerSkills: data.ownerSkills,
      });
      const ss = snap.selfSufficiency;
      const pricingLbl = pricingModeDisplayLabel(optState.pricingMode);

      els.overviewPanel.hidden = false;
      if (els.ovMeta) {
        const who = data.ownerUser?.username || 'Player';
        els.ovMeta.textContent = `${who} · ${snap.companyCount} ${snap.companyCount === 1 ? 'company' : 'companies'} · ${snap.employeeCount} staff · ${pricingLbl}`;
      }
      if (els.ovProfit) {
        els.ovProfit.textContent = `${fmtNum(snap.currentDailyCC, 2)} cc/d`;
        els.ovProfit.className = `opt-ov-value mono ${snap.currentDailyCC < 0 ? 'text-warn' : ''}`;
      }
      if (els.ovProfitSub) {
        els.ovProfitSub.textContent = `${fmtNum(snap.currentDailyPP, 0)} PP/d total output`;
      }

      if (ss.isPureRaw) {
        if (els.ovSsPct) {
          els.ovSsPct.textContent = '100%';
          els.ovSsPct.className = 'opt-ov-value mono text-safe';
        }
        if (els.ovSsSub) els.ovSsSub.textContent = 'Pure raw production · no raw inputs needed';
        if (els.ovSsBadge) {
          els.ovSsBadge.className = 'ga-badge is-embedded';
          els.ovSsBadge.textContent = 'Pure Raw · 100%';
        }
      } else if (ss.isSelfSufficient) {
        if (els.ovSsPct) {
          els.ovSsPct.textContent = '100%';
          els.ovSsPct.className = 'opt-ov-value mono text-safe';
        }
        if (els.ovSsSub) els.ovSsSub.textContent = `All ${ss.rawBalance.length} raw input${ss.rawBalance.length === 1 ? '' : 's'} self-supplied`;
        if (els.ovSsBadge) {
          els.ovSsBadge.className = 'ga-badge is-embedded';
          els.ovSsBadge.textContent = '100% Self-Sufficient ✓';
        }
      } else {
        if (els.ovSsPct) {
          els.ovSsPct.textContent = `${fmtNum(ss.selfSufficiencyPct, 0)}%`;
          els.ovSsPct.className = `opt-ov-value mono ${ss.selfSufficiencyPct < 50 ? 'text-danger' : 'text-warn'}`;
        }
        if (els.ovSsSub) {
          els.ovSsSub.textContent = `Buys missing raw (~${fmtNum(ss.totalBuyCostPerDay, 2)} cc/d)`;
        }
        if (els.ovSsBadge) {
          els.ovSsBadge.className = 'ga-badge is-keyword';
          els.ovSsBadge.textContent = `Not Self-Sufficient · Buys Raw`;
        }
      }

      // Best Self-Work card & priority order (deficits first when not self-sufficient)
      const sw = snap.selfWork;
      if (!sw || !sw.bestProfit) {
        if (els.ovSwLabel) els.ovSwLabel.textContent = 'Best Self-Work';
        if (els.ovSwTarget) {
          els.ovSwTarget.className = 'opt-ov-value opt-ov-value-sm';
          els.ovSwTarget.textContent = '—';
        }
        if (els.ovSwSub) els.ovSwSub.textContent = 'No companies loaded';
        if (els.ovSwPlan) els.ovSwPlan.hidden = true;
      } else if (!ss.isSelfSufficient && sw.hasActionableDeficit) {
        const firstDef = sw.deficitPriorities.find((p) => p.hasCompany);
        if (els.ovSwLabel) els.ovSwLabel.textContent = 'Self-Work First (Deficit)';
        if (els.ovSwTarget) {
          els.ovSwTarget.className = 'opt-ov-value opt-ov-value-sm text-warn';
          els.ovSwTarget.textContent = `${firstDef.company.name} (${firstDef.matLabel})`;
        }
        if (els.ovSwSub) {
          els.ovSwSub.textContent = `${firstDef.worksNeeded}×/d (${firstDef.energyNeeded}E) · then ${sw.bestProfit.company.name} (${fmtSigned(sw.bestProfit.ccPerWork, 2, ' cc/work')})`;
        }
        if (els.ovSwPlan) {
          let stepNum = 0;
          const chips = sw.deficitPriorities
            .map((p) => {
              if (p.hasCompany) {
                stepNum++;
                return `<span class="opt-ov-chip is-deficit"><span class="opt-ov-chip-name"><strong>${stepNum}. Cover ${escapeHtml(p.matLabel)}:</strong> ${escapeHtml(p.company.name)}</span><span class="opt-ov-chip-val mono">${p.worksNeeded}×/d (${p.energyNeeded}E · ${fmtSigned(p.ccPerWork, 2, ' cc/work')})</span></span>`;
              }
              return `<span class="opt-ov-chip is-deficit"><span class="opt-ov-chip-name"><strong>Missing ${escapeHtml(p.matLabel)}</strong> <span class="opt-ov-chip-for">(no company producing it)</span></span><span class="opt-ov-chip-val mono">−${fmtNum(p.deficitPerDay, 1)}/d · buy ~${fmtNum(p.buyCostPerDay, 2)} cc/d</span></span>`;
            })
            .join('');
          const tailChip =
            sw.remainingWorks > 0
              ? `<span class="opt-ov-chip is-ok"><span class="opt-ov-chip-name"><strong>Then max profit:</strong> ${escapeHtml(sw.bestProfit.company.name)} (${escapeHtml(sw.bestProfit.itemLabel)})</span><span class="opt-ov-chip-val mono">${sw.remainingWorks}×/d left · ${fmtSigned(sw.bestProfit.ccPerWork, 2, ' cc/work')}</span></span>`
              : `<span class="opt-ov-chip is-ok"><span class="opt-ov-chip-name"><strong>Max profit after deficits:</strong> ${escapeHtml(sw.bestProfit.company.name)} (${escapeHtml(sw.bestProfit.itemLabel)})</span><span class="opt-ov-chip-val mono">${fmtSigned(sw.bestProfit.ccPerWork, 2, ' cc/work')} · deficits exceed ${Math.round(sw.dailyEnergyRegen)}E/d regen</span></span>`;
          els.ovSwPlan.innerHTML = `<div class="opt-ov-sw-eyebrow mono">Self-Work Priority Order (Cover deficits first · Prod Lvl ${sw.prodLevel})</div><div class="opt-ov-sw-steps">${chips}${tailChip}</div>`;
          els.ovSwPlan.hidden = false;
        }
      } else {
        if (els.ovSwLabel) els.ovSwLabel.textContent = 'Best Self-Work';
        if (els.ovSwTarget) {
          els.ovSwTarget.className = `opt-ov-value opt-ov-value-sm ${sw.bestProfit.ccPerWork >= 0 ? 'text-safe' : 'text-warn'}`;
          els.ovSwTarget.textContent = `${sw.bestProfit.company.name} (${sw.bestProfit.itemLabel})`;
        }
        if (els.ovSwSub) {
          els.ovSwSub.textContent = `${fmtSigned(sw.bestProfit.ccPerWork, 2, ' cc/work')} · ~${fmtNum(sw.bestProfit.dailyProfitCC, 2)} cc/d (${sw.maxDailyWorks}× at +${fmtNum(sw.bestProfit.bonusPct, 0)}%)`;
        }
        if (els.ovSwPlan) {
          if (!ss.isSelfSufficient && sw.deficitPriorities.length > 0) {
            const missingChips = sw.deficitPriorities
              .map(
                (p) =>
                  `<span class="opt-ov-chip is-deficit"><span class="opt-ov-chip-name"><strong>Missing ${escapeHtml(p.matLabel)}</strong> <span class="opt-ov-chip-for">(no owned company)</span></span><span class="opt-ov-chip-val mono">−${fmtNum(p.deficitPerDay, 1)}/d · buy ~${fmtNum(p.buyCostPerDay, 2)} cc/d</span></span>`
              )
              .join('');
            els.ovSwPlan.innerHTML = `<div class="opt-ov-sw-eyebrow mono">Self-Work Note (No owned company for missing raw — work ${escapeHtml(sw.bestProfit.company.name)} for max profit)</div><div class="opt-ov-sw-steps">${missingChips}</div>`;
            els.ovSwPlan.hidden = false;
          } else {
            els.ovSwPlan.hidden = true;
          }
        }
      }

      if (els.ovProducts) {
        if (ss.hasManufacturedProducts) {
          els.ovProducts.innerHTML = ss.rawBalance
            .map((r) => {
              const prodNames = r.consumers.map((c) => c.label).join(', ');
              const cls = r.isCovered ? 'is-ok' : 'is-deficit';
              const statusTxt = r.isCovered
                ? `${fmtNum(r.coveragePct, 0)}% ✓`
                : `−${fmtNum(r.deficitPerDay, 1)}/d · ~${fmtNum(r.buyCostPerDay, 2)} cc/d`;
              return `
                <div class="opt-ov-chip ${cls}" title="Used by ${escapeHtml(prodNames)}">
                  <span class="opt-ov-chip-name"><strong>${escapeHtml(r.label)}</strong> <span class="opt-ov-chip-for">for ${escapeHtml(prodNames)}</span></span>
                  <span class="opt-ov-chip-val mono">${fmtNum(r.producedPerDay, 1)} / ${fmtNum(r.neededPerDay, 1)} · ${statusTxt}</span>
                </div>
              `;
            })
            .join('');
        } else {
          els.ovProducts.innerHTML = ss.producedSummary
            .map(
              (p) => `
                <div class="opt-ov-chip is-ok">
                  <span class="opt-ov-chip-name"><strong>${escapeHtml(p.label)}</strong></span>
                  <span class="opt-ov-chip-val mono">${fmtNum(p.unitsPerDay, 1)}/d · Raw ✓</span>
                </div>
              `
            )
            .join('');
        }
      }
    }

    function hidePlanPanels(promptText = '') {
      if (els.kpiGrid) els.kpiGrid.hidden = true;
      if (els.planSsBanner) els.planSsBanner.hidden = true;
      if (els.blueprintSsBadge) els.blueprintSsBadge.hidden = true;
      if (els.goalsReportPanel) els.goalsReportPanel.hidden = true;
      if (els.itemsPanel) els.itemsPanel.hidden = true;
      if (els.movesPanel) els.movesPanel.hidden = true;
      if (els.toolsPanel) els.toolsPanel.hidden = true;
      if (els.blueprintPanel) els.blueprintPanel.hidden = true;
      if (els.emptyPrompt) {
        els.emptyPrompt.hidden = false;
        if (promptText) {
          els.emptyPrompt.innerHTML = `<p>${promptText}</p>`;
        }
      }
    }

    async function runOptimizerNow() {
      if (!optState.data || optState.computing || optState.loading) return;
      optState.computing = true;
      updateHeaderAndRunBar();

      // Defer one tick so the browser paints "Optimizing…" immediately
      await new Promise((resolve) => setTimeout(resolve, 0));
      try {
        const data = optState.data;
        const invTools = getCombinedInventoryTools();
        const t0 = performance.now();
        const plan = await optimizeFullPortfolioAsync(
          {
            employees: data.employees,
            companies: data.companies,
            gameItems: data.gameItems,
            producibleCodes: data.producibleCodes,
            officialPrices: data.officialPrices,
            orderbooksByCode: data.orderbooksByCode,
            sharedHistoryByCode: data.sharedHistoryByCode,
            localHistoryByCode: getLocalMarketHistory(),
            inventoryTools: invTools,
            horizonDays: optState.horizonDays,
            pricingMode: optState.pricingMode,
            stabilityMode: optState.stabilityMode,
            runMode: optState.runMode,
            optMetric: optState.optMetric,
            selfSufficiencyGoals: optState.goals,
            selfSupplyRawInputs: optState.selfSupplyRawInputs,
            requireSelfSufficient: optState.runMode === 'full' && optState.fullSelfSufficientOnly,
            ownerSkills: data.ownerSkills,
            allowItemChanges: optState.allowItemChanges,
            ignoreSpecialization: optState.ignoreSpecialization,
            includeEquippedReassign: optState.includeEquippedReassign,
            respectContractLocks: optState.respectContractLocks,
            lockedEmployeeIds: optState.manualLockedEmpIds,
            lockedCompanyIds: optState.lockedCompIds,
            changeItemCost: data.changeItemCost,
          },
          {
            budgetMs: 14,
            onProgress: (msg) => {
              if (els.runHint && optState.computing) {
                els.runHint.className = 'opt-run-hint mono';
                els.runHint.textContent = msg;
              }
            },
          }
        );
        optState.lastComputeMs = Math.max(1, Math.round(performance.now() - t0));
        optState.lastPlan = plan;
        optState.doneKeys.clear();
        optState.dirty = false;
        renderPlanResults(plan);
      } catch (err) {
        host.ui.showBanner(err?.message || 'Optimizer calculation failed — try again.', 'error');
      } finally {
        optState.computing = false;
        updateHeaderAndRunBar();
      }
    }

    function renderPlanResults(plan) {
      const { escapeHtml, fmtNum } = host.ui;
      const data = optState.data;
      if (!data || !plan) return;
      if (els.emptyPrompt) els.emptyPrompt.hidden = true;

      // KPI Strip (adapts cleanly to Profit cc/d vs Raw Output PP/d)
      const isPP = plan.optMetric === 'pp';
      const unitDay = isPP ? 'PP/d' : 'cc/d';
      const unitTot = isPP ? 'PP' : 'cc';
      const mode = plan.runMode || 'full';
      els.kpiGrid.hidden = false;
      if (els.kpiCurrentLabel) els.kpiCurrentLabel.textContent = isPP ? 'Current Output' : 'Current Profit';
      if (els.kpiOptimizedLabel) els.kpiOptimizedLabel.textContent = isPP ? 'Optimized Steady Output' : 'Optimized Steady Profit';
      if (els.kpiSwitchCard) els.kpiSwitchCard.hidden = mode === 'employees_only' || mode === 'hammers_only';
      els.kpiCurrent.textContent = `${fmtNum(plan.currentDailyCC, isPP ? 1 : 2)} ${unitDay}`;
      els.kpiCurrentSub.textContent = `${data.companies.length} companies · ${data.employees.length} staff${isPP ? '' : ' · gross'}`;
      els.kpiOptimized.textContent = `${fmtNum(plan.optimizedSteadyDailyCC, isPP ? 1 : 2)} ${unitDay}`;
      const pctLift =
        plan.currentDailyCC > 0.01 ? ((plan.steadyDailyGainCC / plan.currentDailyCC) * 100).toFixed(1) : '0.0';
      if (plan.steadyDailyGainCC > 0.005) {
        els.kpiOptimizedSub.textContent = `${fmtSigned(plan.steadyDailyGainCC, isPP ? 1 : 2, ` ${unitDay}`)} (+${pctLift}%)`;
      } else if (plan.steadyDailyGainCC < -0.005) {
        els.kpiOptimizedSub.textContent = `${fmtSigned(plan.steadyDailyGainCC, isPP ? 1 : 2, ` ${unitDay}`)} (${pctLift}%) · Goal trade-off`;
      } else {
        els.kpiOptimizedSub.textContent = 'Already at optimal steady rate';
      }
      els.kpiSwitchCost.textContent = `${fmtNum(plan.switchCostCC, 0)} cc`;
      els.kpiSwitchSub.textContent = `${plan.itemChanges.length} ${plan.itemChanges.length === 1 ? 'company switch' : 'company switches'}`;
      els.kpiNetLabel.textContent = mode === 'hammers_only' ? `Daily Gain (${unitDay})` : `Net Gain (${plan.horizonDays}d)`;
      if (mode === 'hammers_only') {
        els.kpiNet.textContent =
          plan.steadyDailyGainCC > 0.005 ? fmtSigned(plan.steadyDailyGainCC, isPP ? 1 : 2, ` ${unitDay}`) : 'Optimal';
        els.kpiNet.className = 'mkt-kpi-value mono text-safe';
        els.kpiBreakeven.textContent =
          plan.toolChanges.length > 0 ? `${plan.toolChanges.length} hammer ${plan.toolChanges.length === 1 ? 'change' : 'changes'} · Instant` : 'Hammers already optimal';
      } else if (plan.totalNetHorizonCC > 0.05) {
        els.kpiNet.textContent = fmtSigned(plan.totalNetHorizonCC, 1, ` ${unitTot}`);
        els.kpiNet.className = 'mkt-kpi-value mono text-safe';
        els.kpiBreakeven.textContent = plan.portfolioBreakEvenDay
          ? `Break-even: Day ${plan.portfolioBreakEvenDay}`
          : `Break-even: >${plan.horizonDays}d`;
      } else if (plan.totalNetHorizonCC < -0.05) {
        els.kpiNet.textContent = fmtSigned(plan.totalNetHorizonCC, 1, ` ${unitTot}`);
        els.kpiNet.className = 'mkt-kpi-value mono text-warn';
        els.kpiBreakeven.textContent = 'Cost of self-sufficiency goals';
      } else {
        els.kpiNet.textContent = 'Optimal';
        els.kpiNet.className = 'mkt-kpi-value mono text-safe';
        els.kpiBreakeven.textContent = 'No profitable changes found';
      }

      // Refresh top current overview so it always reflects active pricing
      renderCurrentOverview();

      // Build Self-Sufficiency Banner (always shown after optimization!)
      const optSS = plan.optimizedSelfSufficiency;
      if (els.planSsBanner && optSS) {
        els.planSsBanner.hidden = false;
        if (optSS.isSelfSufficient) {
          els.planSsBanner.className = 'opt-plan-ss-banner is-ok';
          const desc = optSS.isPureRaw
            ? 'Pure raw-material build — zero raw inputs need to be purchased.'
            : `All ${optSS.rawBalance.length} raw input${optSS.rawBalance.length === 1 ? '' : 's'} for your manufactured products are 100% produced internally — no market raw buying needed.`;
          const chipsHtml = optSS.hasManufacturedProducts
            ? `<div class="opt-plan-ss-chips">${optSS.rawBalance
                .map(
                  (r) => `
                  <span class="opt-ov-chip is-ok">
                    <span class="opt-ov-chip-name"><strong>${escapeHtml(r.label)}</strong> <span class="opt-ov-chip-for">for ${escapeHtml(r.consumers.map((c) => c.label).join(', '))}</span></span>
                    <span class="opt-ov-chip-val mono">${fmtNum(r.producedPerDay, 1)} / ${fmtNum(r.neededPerDay, 1)} · 100% ✓</span>
                  </span>`
                )
                .join('')}</div>`
            : '';
          els.planSsBanner.innerHTML = `
            <div class="opt-plan-ss-top">
              <div>
                <div class="opt-plan-ss-title">✓ Build is 100% Self-Sufficient</div>
                <div class="opt-plan-ss-sub">${escapeHtml(desc)}</div>
              </div>
              <span class="ga-badge is-embedded">${optSS.isPureRaw ? 'Pure Raw · 100%' : '0 cc/d Raw Buy'}</span>
            </div>
            ${chipsHtml}
          `;
        } else {
          els.planSsBanner.className = 'opt-plan-ss-banner is-deficit';
          const deficitItems = optSS.rawBalance.filter((r) => !r.isCovered);
          const actionBtnHtml =
            plan.runMode === 'full' && !plan.requireSelfSufficient
              ? '<button type="button" class="btn btn-ghost opt-quick-ss-btn" data-opt-quick-ss="1">Enforce Self-Sufficient Only &amp; Re-run</button>'
              : plan.requireSelfSufficient
                ? '<span class="ga-badge is-keyword">Locked companies prevented 100% coverage</span>'
                : '';
          const chipsHtml = `<div class="opt-plan-ss-chips">${optSS.rawBalance
            .map((r) => {
              const prodNames = r.consumers.map((c) => c.label).join(', ');
              const cls = r.isCovered ? 'is-ok' : 'is-deficit';
              const valTxt = r.isCovered
                ? `${fmtNum(r.producedPerDay, 1)} / ${fmtNum(r.neededPerDay, 1)} · 100% ✓`
                : `${fmtNum(r.producedPerDay, 1)} / ${fmtNum(r.neededPerDay, 1)} · Buy ${fmtNum(r.deficitPerDay, 1)}/d (~${fmtNum(r.buyCostPerDay, 2)} cc/d)`;
              return `
                <span class="opt-ov-chip ${cls}">
                  <span class="opt-ov-chip-name"><strong>${escapeHtml(r.label)}</strong> <span class="opt-ov-chip-for">for ${escapeHtml(prodNames)}</span></span>
                  <span class="opt-ov-chip-val mono">${valTxt}</span>
                </span>
              `;
            })
            .join('')}</div>`;
          els.planSsBanner.innerHTML = `
            <div class="opt-plan-ss-top">
              <div>
                <div class="opt-plan-ss-title">⚠ Not Self-Sufficient (${fmtNum(optSS.selfSufficiencyPct, 0)}%) — Requires buying raw inputs</div>
                <div class="opt-plan-ss-sub">Missing ${deficitItems.length} raw input${deficitItems.length === 1 ? '' : 's'} totaling <strong class="mono">~${fmtNum(optSS.totalBuyCostPerDay, 2)} cc/d</strong> on the market (${escapeHtml(pricingModeDisplayLabel(plan.pricingMode))}).</div>
              </div>
              ${actionBtnHtml}
            </div>
            ${chipsHtml}
          `;
        }
      }

      if (els.blueprintSsBadge && optSS) {
        els.blueprintSsBadge.hidden = false;
        if (optSS.isSelfSufficient) {
          els.blueprintSsBadge.className = 'ga-badge is-embedded';
          els.blueprintSsBadge.textContent = optSS.isPureRaw ? 'Pure Raw · 100%' : '100% Self-Sufficient ✓';
        } else {
          els.blueprintSsBadge.className = 'ga-badge is-keyword';
          els.blueprintSsBadge.textContent = `Not Self-Sufficient (${fmtNum(optSS.selfSufficiencyPct, 0)}%) · Buys Raw`;
        }
      }

      // 0. Self-Sufficiency Goals & Self-Work Report
      const ssRep = plan.selfSufficiencyReport;
      if (els.goalsReportPanel) {
        if (!ssRep) {
          els.goalsReportPanel.hidden = true;
        } else {
          els.goalsReportPanel.hidden = false;
          const summaryTxt = ssRep.allMetByCompanies
            ? 'All goals met by companies ✓'
            : ssRep.feasibleWithSelfWork
              ? `Self-Work: ${ssRep.totalSelfWorkActions}×/day (${ssRep.totalSelfWorkEnergy}/${Math.round(ssRep.dailyEnergyRegen)} Energy)`
              : `Shortfall · Prod Lvl ${ssRep.ownerProdLevel} (${fmtNum(ssRep.ownerProdTotal, 0)} PP/work)`;
          els.goalsReportBadge.textContent = summaryTxt;
          const publicWarnHtml =
            !data.usingOwnToken && data.employees.length === 0
              ? '<div class="emp-inv-note is-warn" style="margin-bottom:8px;">Public API mode hides your employees (only Automated Engines are counted). Enter your Player API key in the top-right API menu so your employees &amp; hammers count toward Self-Sufficiency.</div>'
              : '';
          const capTipHtml =
            !ssRep.allMetByCompanies && ssRep.totalRequiredPP > 0
              ? `<div class="emp-inv-note" style="margin-bottom:8px;">Goal demand: <strong>${fmtNum(ssRep.totalRequiredPP, 0)} PP/d</strong> · Company output on goals: <strong>${fmtNum(ssRep.totalAchievedPP, 0)} PP/d</strong>${ssRep.trappedSurplusPP > 30 ? ` (${fmtNum(ssRep.trappedSurplusPP, 0)} PP/d surplus capped by Break Room slots)` : ''}.${ssRep.selfSupplyRawInputs ? ' Tip: uncheck "Also produce raw inputs myself" (buy raw inputs on market) or upgrade Break Room / AE on short companies to reduce Self-Work.' : ' Tip: upgrade Break Room / Automated Engine or add hammers on short companies to eliminate Self-Work.'}</div>`
              : '';
          els.goalsReportList.innerHTML =
            publicWarnHtml +
            capTipHtml +
            ssRep.goals
            .map((g) => {
              let statusBadge = '';
              let advice = '';
              if (g.status === 'met') {
                statusBadge = '<span class="ga-badge is-embedded">Met by companies ✓</span>';
                advice = `Produced by ${escapeHtml(g.producingCompanies.join(', '))} (${fmtNum(g.achievedQty, 1)}/${fmtNum(g.targetQty, 0)} per day).`;
              } else if (g.status === 'self_work') {
                statusBadge = `<span class="ga-badge is-keyword">Last resort: Self-work ${g.workActionsPerDay}×/day (${g.energyPerDay} Energy)</span>`;
                advice = `All available AE &amp; employees cover ${fmtNum(g.achievedQty, 1)}/${fmtNum(g.targetQty, 0)}/day. As a last resort, self-work ${g.workActionsPerDay}×/day in ${escapeHtml(g.producingCompanies[0])} (${fmtNum(g.ppPerWork, 1)} PP/work at Prod Lvl ${ssRep.ownerProdLevel}) or buy shortfall for ~${fmtNum(g.marketBuyShortfallCC, 2)} cc/d.`;
              } else {
                statusBadge = `<span class="ga-badge is-danger">Shortfall (−${fmtNum(g.shortfallQty, 1)}/day)</span>`;
                const swHint =
                  g.producingCompanies.length > 0
                    ? `Self-work needs ${g.workActionsPerDay}×/day (${g.energyPerDay} Energy vs ${Math.round(ssRep.dailyEnergyRegen)} daily regen).`
                    : 'Not enough companies to assign one to this item.';
                advice = `${swHint} Buy shortfall on market for ~${fmtNum(g.marketBuyShortfallCC, 2)} cc/d.`;
              }
              return `
                <div class="emp-rec-card${g.status === 'shortfall' ? ' is-loss' : ''}">
                  <div class="emp-rec-top">
                    <div>
                      <div class="emp-rec-title">${escapeHtml(g.label)} <span style="font-weight:400; color:var(--text-muted);">· Goal: ${fmtNum(g.targetQty, 0)}/day (${fmtNum(g.requiredDailyPP, 0)} PP/d)</span></div>
                      <div class="emp-rec-sub">${advice}</div>
                    </div>
                    <div class="ga-badges">
                      ${g.isAutoRawInput ? '<span class="ga-badge">Auto raw input</span>' : ''}
                      ${statusBadge}
                    </div>
                  </div>
                </div>
              `;
            })
            .join('');
        }
      }

      const showItems = mode === 'full' || mode === 'self_sufficiency' || mode === 'resources_only';
      const showMoves = mode === 'full' || mode === 'self_sufficiency' || mode === 'employees_only';
      const showTools = mode === 'full' || mode === 'self_sufficiency' || mode === 'hammers_only';
      if (els.itemsHeading) {
        els.itemsHeading.textContent = mode === 'resources_only' ? 'Recommended Company Production' : '1. Company Production Changes';
      }
      if (els.movesHeading) {
        els.movesHeading.textContent = mode === 'employees_only' ? 'Employee Moves & Swaps' : '2. Employee Moves & Swaps';
      }
      if (els.toolsHeading) {
        els.toolsHeading.textContent = mode === 'hammers_only' ? 'Hammer Assignments' : '3. Hammer Assignments (Optimal Final Placement)';
      }

      // 1. Company Item Switches
      const effectiveItemsEnabled = mode !== 'full' || optState.allowItemChanges;
      els.itemsPanel.hidden = !showItems;
      els.itemsCount.textContent =
        plan.itemChanges.length > 0
          ? `${plan.itemChanges.length} ${plan.itemChanges.length === 1 ? 'switch' : 'switches'} · −${fmtNum(plan.switchCostCC, 0)} cc fee`
          : effectiveItemsEnabled
            ? 'No item switches needed'
            : 'Item switching off';

      if (plan.itemChanges.length === 0) {
        els.itemsList.innerHTML = `<div class="ga-empty-state"><p>${
          effectiveItemsEnabled
            ? 'Your companies are already set to their best stable items for this horizon.'
            : 'Company item optimization is disabled above.'
        }</p></div>`;
      } else {
        els.itemsList.innerHTML = plan.itemChanges
          .map((chg) => {
            const doneKey = `item:${chg.company.id}:${chg.toItem}`;
            const isDone = optState.doneKeys.has(doneKey);
            const be =
              chg.breakEvenDay === 1
                ? 'Day 1'
                : chg.breakEvenDay
                  ? `Day ${chg.breakEvenDay}`
                  : `>${plan.horizonDays}d`;
            return `
              <div class="emp-rec-card${isDone ? ' is-step-done' : ''}" data-step-card="${escapeHtml(doneKey)}">
                <div class="emp-rec-top">
                  <div>
                    <div class="emp-rec-title">${escapeHtml(chg.company.name)}: ${escapeHtml(chg.fromLabel)} → <strong>${escapeHtml(chg.toLabel)}</strong></div>
                    <div class="emp-rec-sub">${escapeHtml(chg.reasons.join(' · '))}</div>
                  </div>
                  <div class="ga-badges">
                    <span class="mkt-stab-pill ${stabPillClass(chg.toStabilityStatus)}">${escapeHtml(chg.toStabilityLabel)}</span>
                    <span class="ga-badge">−${fmtNum(chg.switchCostCC, 0)} cc fee</span>
                    <button type="button" class="step-done-btn${isDone ? ' is-done' : ''}" data-opt-done="${escapeHtml(doneKey)}" aria-pressed="${String(isDone)}">${isDone ? '✓ Done' : 'Done'}</button>
                  </div>
                </div>
                <div class="emp-rec-metrics">
                  <div class="emp-metric-pill">
                    <span>Steady gain</span>
                    <strong class="mono text-safe">${fmtSigned(chg.steadyDeltaCC, 2, ' cc/d')}</strong>
                  </div>
                  <div class="emp-metric-pill">
                    <span>Break-even (incl. fee)</span>
                    <strong class="mono">${be}</strong>
                  </div>
                  <div class="emp-metric-pill">
                    <span>Net over ${plan.horizonDays}d</span>
                    <strong class="mono text-safe">${fmtSigned(chg.netHorizonCC, 1, ' cc')}</strong>
                  </div>
                </div>
              </div>
            `;
          })
          .join('');
      }

      // 2. Employee Moves & Swaps
      els.movesPanel.hidden = !showMoves;
      els.movesCount.textContent =
        plan.moveSteps.length > 0
          ? `${plan.moveSteps.length} ${plan.moveSteps.length === 1 ? 'step' : 'steps'}${plan.lockedEmpCount > 0 ? ` · ${plan.lockedEmpCount} locked` : ''}`
          : `Optimal${plan.lockedEmpCount > 0 ? ` · ${plan.lockedEmpCount} locked` : ''}`;

      if (plan.moveSteps.length === 0) {
        els.movesList.innerHTML =
          '<div class="ga-empty-state"><p>No employee moves or swaps needed.</p></div>';
      } else {
        const shortEmpName = (emp) => String(emp?.name || '').trim().split(/\s+/)[0] || String(emp?.name || '');
        els.movesList.innerHTML = plan.moveSteps
          .map((rec) => {
            const doneKey = `move:${rec.stepNumber}:${rec.employee.id}`;
            const isDone = optState.doneKeys.has(doneKey);
            let title = '';
            let badge = 'Move';
            let rotationHtml = '';
            let subLine = escapeHtml(rec.reasons.join(' · '));

            if (rec.type === 'swap') {
              badge = 'Swap';
              title = `Swap ${escapeHtml(rec.employee.name)} (${escapeHtml(rec.fromCompany.name)}) ⇄ ${escapeHtml(rec.swapEmployee.name)} (${escapeHtml(rec.toCompany.name)})`;
            } else if (rec.type === 'rotation' && rec.moves.length >= 3) {
              const ep = rec.executionPlan;
              if (ep && Array.isArray(ep.swaps) && ep.swaps.length > 0) {
                const hubName = escapeHtml(ep.hubCompany.name);
                badge = `${rec.moves.length}-way Rotation · ${ep.swapCount} swaps`;
                title = `${rec.moves.length}-Way Employee Rotation <span class="opt-rot-title-meta">(${ep.swapCount} sequential swaps · anchored at ${hubName})</span>`;

                const targetsHtml = rec.moves
                  .map(
                    (m) =>
                      `<span class="opt-rot-target-pill"><strong>${escapeHtml(shortEmpName(m.employee))}</strong> → ${escapeHtml(m.toCompany.name)} <span class="opt-rot-target-item">(${escapeHtml(m.toItemLabel)})</span></span>`
                  )
                  .join('');

                const swapsHtml = ep.swaps
                  .map((s) => {
                    const subKey = `${doneKey}:sub:${s.subIndex}`;
                    const subDone = isDone || optState.doneKeys.has(subKey);
                    const subLabel = `${rec.stepNumber}${String.fromCharCode(96 + s.subIndex)}`;
                    const leftLoc = s.leftRelocated
                      ? `<span class="opt-rot-now">now in ${hubName}</span>`
                      : escapeHtml(ep.hubCompany.name);
                    const leftShort = escapeHtml(shortEmpName(s.leftEmployee));
                    const rightShort = escapeHtml(shortEmpName(s.rightEmployee));
                    const rightCompName = escapeHtml(s.rightCompany.name);
                    const leftFinalName = escapeHtml(s.leftFinalCompany.name);
                    const outcomes = [
                      `<span class="opt-rot-outcome is-final">${leftShort} → ${leftFinalName} ✓</span>`,
                      s.rightLandsFinal
                        ? `<span class="opt-rot-outcome is-final">${rightShort} → ${hubName} ✓</span>`
                        : `<span class="opt-rot-outcome is-wait">${rightShort} waits in ${hubName}</span>`,
                    ].join('');

                    return `
                      <button type="button" class="opt-rot-step${subDone ? ' is-sub-done' : ''}" data-opt-subdone="${escapeHtml(subKey)}" data-parent-done="${escapeHtml(doneKey)}" aria-pressed="${String(subDone)}">
                        <span class="opt-rot-step-idx mono">${escapeHtml(subLabel)}</span>
                        <span class="opt-rot-step-body">
                          <span class="opt-rot-step-main">Swap <strong>${escapeHtml(s.leftEmployee.name)}</strong> (${leftLoc}) ⇄ <strong>${escapeHtml(s.rightEmployee.name)}</strong> (${rightCompName})</span>
                          <span class="opt-rot-outcomes">${outcomes}</span>
                        </span>
                        <span class="opt-rot-step-chk mono" aria-hidden="true">${subDone ? '✓' : '○'}</span>
                      </button>
                    `;
                  })
                  .join('');

                let altHtml = '';
                if (ep.openSlotPlan && Array.isArray(ep.openSlotPlan.steps) && ep.openSlotPlan.steps.length > 0) {
                  const parkName = escapeHtml(ep.openSlotPlan.parkCompany.name);
                  const altStepsHtml = ep.openSlotPlan.steps
                    .map((st, idx) => {
                      const verb = st.action === 'park' ? 'Park' : 'Move';
                      return `<li><span class="mono opt-rot-alt-num">${idx + 1}.</span> ${verb} <strong>${escapeHtml(st.employee.name)}</strong>: ${escapeHtml(st.fromCompany.name)} → <strong>${escapeHtml(st.toCompany.name)}</strong> <span class="opt-rot-alt-note">(${escapeHtml(st.note)})</span></li>`;
                    })
                    .join('');
                  altHtml = `
                    <details class="opt-rot-alt">
                      <summary class="opt-rot-alt-summary">Alternative: use open slot in ${parkName} (${ep.openSlotPlan.steps.length} direct moves, no swaps)</summary>
                      <ol class="opt-rot-alt-list">${altStepsHtml}</ol>
                    </details>
                  `;
                }

                rotationHtml = `
                  <div class="opt-rot-box">
                    <div class="opt-rot-section-label mono">Final Destinations</div>
                    <div class="opt-rot-targets">${targetsHtml}</div>
                    <div class="opt-rot-section-label mono">Execute in order (${ep.swapCount} swaps · no open slots needed)</div>
                    <div class="opt-rot-steps">${swapsHtml}</div>
                    ${altHtml}
                  </div>
                `;
              } else {
                badge = `${rec.moves.length}-way Rotation`;
                title =
                  'Rotate: ' +
                  rec.moves
                    .map(
                      (m) =>
                        `${escapeHtml(m.employee.name)} (${escapeHtml(m.fromCompany.name)} → ${escapeHtml(m.toCompany.name)})`
                    )
                    .join(' · ');
              }
            } else {
              title = `Move ${escapeHtml(rec.employee.name)}: ${escapeHtml(rec.fromCompany.name)} → ${escapeHtml(rec.toCompany.name)} (${escapeHtml(rec.moves[0].toItemLabel)})`;
            }

            const be =
              rec.breakEvenDay === 1
                ? 'Immediate (Day 1)'
                : rec.breakEvenDay
                  ? `Day ${rec.breakEvenDay}`
                  : `>${plan.horizonDays}d`;
            return `
              <div class="emp-rec-card${isDone ? ' is-step-done' : ''}" data-step-card="${escapeHtml(doneKey)}">
                <div class="emp-rec-top">
                  <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                    <span class="emp-rank-badge mono">Step ${rec.stepNumber}</span>
                    <div>
                      <div class="emp-rec-title">${title}</div>
                      <div class="emp-rec-sub">${subLine}</div>
                    </div>
                  </div>
                  <div class="ga-badges">
                    <span class="ga-badge">${badge}</span>
                    ${rec.worseInitially ? '<span class="ga-badge is-keyword">Worse at first</span>' : '<span class="ga-badge is-embedded">Immediate gain</span>'}
                    <button type="button" class="step-done-btn${isDone ? ' is-done' : ''}" data-opt-done="${escapeHtml(doneKey)}" aria-pressed="${String(isDone)}">${isDone ? '✓ Done' : 'Done'}</button>
                  </div>
                </div>
                ${rotationHtml}
                <div class="emp-rec-metrics">
                  <div class="emp-metric-pill">
                    <span>Day 1 impact</span>
                    <strong class="mono ${rec.day1DeltaCC < 0 ? 'text-warn' : 'text-safe'}">${fmtSigned(rec.day1DeltaCC, isPP ? 1 : 2, ` ${unitDay}`)}</strong>
                  </div>
                  <div class="emp-metric-pill">
                    <span>Break-even</span>
                    <strong class="mono">${be}</strong>
                  </div>
                  <div class="emp-metric-pill">
                    <span>Net over ${plan.horizonDays}d</span>
                    <strong class="mono text-safe">${fmtSigned(rec.netHorizonCC, 1, ` ${unitTot}`)}</strong>
                  </div>
                </div>
              </div>
            `;
          })
          .join('');
      }

      // 3. Hammer Assignments (grouped & ordered by company with compact dividers)
      els.toolsPanel.hidden = !showTools;
      els.toolsCount.textContent = `${plan.totalToolsScanned} ${plan.totalToolsScanned === 1 ? 'hammer' : 'hammers'} · ${plan.toolChanges.length} ${plan.toolChanges.length === 1 ? 'change' : 'changes'}`;

      const compOrderMap = new Map(
        Array.isArray(plan.blueprint) ? plan.blueprint.map((bp, idx) => [bp.company.id, idx]) : []
      );
      const groupToolRowsByCompany = (rows, sortWithinFn) => {
        const groups = new Map();
        for (const row of rows) {
          const cid = row.finalCompany?.id || row.finalCompany?.name || 'unknown';
          let grp = groups.get(cid);
          if (!grp) {
            grp = {
              compId: cid,
              companyName: row.finalCompany?.name || 'Company',
              itemLabel: row.finalItemLabel || '',
              orderIdx: compOrderMap.has(cid) ? compOrderMap.get(cid) : 9999,
              rows: [],
            };
            groups.set(cid, grp);
          }
          grp.rows.push(row);
        }
        const sortedGroups = Array.from(groups.values()).sort((a, b) => {
          if (a.orderIdx !== b.orderIdx) return a.orderIdx - b.orderIdx;
          return a.companyName.localeCompare(b.companyName);
        });
        for (const grp of sortedGroups) {
          if (sortWithinFn) grp.rows.sort(sortWithinFn);
        }
        return sortedGroups;
      };

      const renderToolCompDivider = (grp, countLabel) => `
        <div class="opt-tool-comp-divider">
          <span class="opt-tool-comp-name">${escapeHtml(grp.companyName)}</span>
          <span class="opt-tool-comp-item mono">${escapeHtml(grp.itemLabel)}</span>
          <span class="opt-tool-comp-line" aria-hidden="true"></span>
          <span class="opt-tool-comp-cnt mono">${escapeHtml(countLabel)}</span>
        </div>
      `;

      if (plan.toolChanges.length === 0) {
        els.toolsList.innerHTML =
          plan.totalToolsScanned === 0
            ? '<div class="ga-empty-state"><p>No hammers detected yet. Add your Private API key or enter spare hammers above.</p></div>'
            : '<div class="ga-empty-state"><p>All hammers are already optimally assigned for the final company plan.</p></div>';
      } else {
        const changeGroups = groupToolRowsByCompany(
          plan.toolChanges,
          (a, b) => b.deltaFromCurrentCC - a.deltaFromCurrentCC
        );
        els.toolsList.innerHTML = changeGroups
          .map((grp) => {
            const divider = renderToolCompDivider(
              grp,
              `${grp.rows.length} ${grp.rows.length === 1 ? 'change' : 'changes'}`
            );
            const cards = grp.rows
              .map((row) => {
                const curLabel = row.currentTool ? fmtToolLabel(row.currentTool) : 'None';
                const recLabel = row.recommendedTool ? fmtToolLabel(row.recommendedTool) : 'None';
                let badge = '';
                let detail = '';
                if (row.action === 'equip_inventory') {
                  badge = `<span class="ga-badge is-embedded">Equip ${escapeHtml(recLabel)} (Inventory)</span>`;
                  detail = `Current: ${escapeHtml(curLabel)} → ${fmtSigned(row.deltaFromCurrentCC, isPP ? 1 : 2, ` ${unitDay}`)}`;
                } else if (row.action === 'move_from_employee') {
                  const fromWho = row.recommendedTool?.currentOwnerName || 'coworker';
                  badge = `<span class="ga-badge is-embedded">Give ${escapeHtml(recLabel)} (from ${escapeHtml(fromWho)})</span>`;
                  detail = `Current: ${escapeHtml(curLabel)} → ${fmtSigned(row.deltaFromCurrentCC, isPP ? 1 : 2, ` ${unitDay}`)}`;
                } else if (row.action === 'unequip_loss') {
                  badge = '<span class="ga-badge is-danger">Unequip hammer (net loss!)</span>';
                  detail = `${escapeHtml(curLabel)} suppresses Improviser (+25% bare) — unequipping gains ${fmtSigned(row.deltaFromCurrentCC, isPP ? 1 : 2, ` ${unitDay}`)}`;
                } else {
                  const toWho = row.movedToEmployeeName ? `Move hammer to ${escapeHtml(row.movedToEmployeeName)}` : 'Move hammer';
                  const toDest = row.movedToEmployeeName
                    ? `${escapeHtml(row.movedToEmployeeName)}${row.movedToCompanyName ? ` (${escapeHtml(row.movedToCompanyName)})` : ''}`
                    : 'another employee';
                  badge = `<span class="ga-badge is-keyword">${toWho}</span>`;
                  detail = `Current: ${escapeHtml(curLabel)} → Higher value on ${toDest}`;
                }
                const doneKey = `tool:${row.employee.id}:${row.action}`;
                const isDone = optState.doneKeys.has(doneKey);
                return `
                  <div class="emp-rec-card${row.action === 'unequip_loss' ? ' is-loss' : ''}${isDone ? ' is-step-done' : ''}" data-step-card="${escapeHtml(doneKey)}">
                    <div class="emp-rec-top">
                      <div>
                        <div class="emp-rec-title">${escapeHtml(row.employee.name)} <span style="font-weight:400; color:var(--text-muted);">· Prod ${fmtNum(row.employee.P, 0)}</span></div>
                        <div class="emp-rec-sub">${detail}</div>
                      </div>
                      <div class="ga-badges">
                        ${row.isHandy ? '<span class="ga-badge is-embedded">Handy (+40%)</span>' : ''}
                        ${row.isImproviser ? '<span class="ga-badge is-keyword">Improviser (+25% bare)</span>' : ''}
                        ${badge}
                        <button type="button" class="step-done-btn${isDone ? ' is-done' : ''}" data-opt-done="${escapeHtml(doneKey)}" aria-pressed="${String(isDone)}">${isDone ? '✓ Done' : 'Done'}</button>
                      </div>
                    </div>
                  </div>
                `;
              })
              .join('');
            return divider + cards;
          })
          .join('');
      }

      // Optional full employee hammer overview inside Hammer Assigner mode (grouped by company)
      if (els.allHammersDetails && els.allHammersList) {
        const allRows = Array.isArray(plan.toolRows) ? plan.toolRows : [];
        if (mode === 'hammers_only' && allRows.length > 0) {
          els.allHammersDetails.hidden = false;
          if (els.allHammersSummary) {
            els.allHammersSummary.textContent = `All employee hammer assignments (${allRows.length} employees)`;
          }
          const allGroups = groupToolRowsByCompany(allRows, (a, b) => {
            const pctDiff = (Number(b.recommendedTool?.bonusPct) || 0) - (Number(a.recommendedTool?.bonusPct) || 0);
            if (Math.abs(pctDiff) > 0.05) return pctDiff;
            return (Number(b.employee?.P) || 0) - (Number(a.employee?.P) || 0);
          });
          els.allHammersList.innerHTML = allGroups
            .map((grp) => {
              const divider = renderToolCompDivider(grp, `${grp.rows.length} staff`);
              const cards = grp.rows
                .map((r) => {
                  const curL = r.currentTool ? fmtToolLabel(r.currentTool) : 'None';
                  const recL = r.recommendedTool ? fmtToolLabel(r.recommendedTool) : 'None';
                  const statusTxt =
                    r.action === 'keep'
                      ? '<span class="ga-badge is-embedded">Keep ✓</span>'
                      : r.action === 'none'
                        ? '<span class="ga-badge">No hammer</span>'
                        : `<span class="ga-badge is-keyword">${escapeHtml(recL)}</span>`;
                  return `
                    <div class="emp-rec-card">
                      <div class="emp-rec-top">
                        <div>
                          <div class="emp-rec-title">${escapeHtml(r.employee.name)} <span style="font-weight:400; color:var(--text-muted);">· Prod ${fmtNum(r.employee.P, 0)}</span></div>
                          <div class="emp-rec-sub">Current: ${escapeHtml(curL)} → Recommended: ${escapeHtml(recL)}</div>
                        </div>
                        <div class="ga-badges">
                          ${r.isHandy ? '<span class="ga-badge is-embedded">Handy (+40%)</span>' : ''}
                          ${r.isImproviser ? '<span class="ga-badge is-keyword">Improviser (+25% bare)</span>' : ''}
                          ${statusTxt}
                        </div>
                      </div>
                    </div>
                  `;
                })
                .join('');
              return divider + cards;
            })
            .join('');
        } else {
          els.allHammersDetails.hidden = true;
        }
      }

      // 4. Optimized Company Blueprint
      els.blueprintPanel.hidden = false;
      els.blueprintCount.textContent = `${plan.blueprint.length} ${plan.blueprint.length === 1 ? 'company' : 'companies'}`;
      els.blueprintList.innerHTML = plan.blueprint
        .map((bp) => {
          const staffRows =
            bp.staff.length === 0
              ? '<div class="emp-worker-row" style="color:var(--text-dim);">No employees assigned</div>'
              : bp.staff
                  .map((s) => {
                    const e = s.employee;
                    const traitsTxt = e.traits.length ? e.traits.map(formatTraitLabel).join(', ') : 'No traits';
                    const toolTxt = s.assignedTool ? fmtToolLabel(s.assignedTool) : 'No hammer';
                    const movedBadge = s.movedFromCompany
                      ? `<span class="ga-badge is-embedded">from ${escapeHtml(s.movedFromCompany.name)}</span>`
                      : '';
                    const lockCtrl = s.isApiLocked
                      ? '<span class="ga-badge is-keyword">🔒 Contract</span>'
                      : `<button type="button" class="emp-lock-btn${s.isManualLocked ? ' is-locked' : ''}" data-opt-lock-emp="${escapeHtml(e.id)}">${s.isManualLocked ? '🔒 Locked' : '🔓 Movable'}</button>`;
                    return `
                      <div class="emp-worker-row">
                        <div>
                          <strong>${escapeHtml(e.name)}</strong> ${movedBadge}
                          <div style="color:var(--text-muted); font-size:11.5px;">${escapeHtml(traitsTxt)} · ${escapeHtml(toolTxt)}</div>
                        </div>
                        <div class="emp-worker-right">${lockCtrl}</div>
                      </div>
                    `;
                  })
                  .join('');

          const itemBadge = bp.itemChanged
            ? `<span class="ga-badge is-embedded">${escapeHtml(bp.fromItemLabel)} → ${escapeHtml(bp.toItemLabel)}</span>`
            : `<span class="ga-badge">${escapeHtml(bp.toItemLabel)}</span>`;

          const deltaDay = bp.afterSteadyDailyCC - bp.beforeDailyCC;

          return `
            <div class="emp-company-card">
              <div class="emp-company-head">
                <span class="emp-company-name">${escapeHtml(bp.company.name)}</span>
                <div class="ga-badges">
                  ${itemBadge}
                  <span class="mkt-stab-pill ${stabPillClass(bp.toStabilityStatus)}">${escapeHtml(bp.toStabilityLabel)}</span>
                  <span class="ga-badge mono">${bp.staff.length}/${bp.company.maxSlots}</span>
                  <button type="button" class="emp-lock-btn${bp.isItemLocked ? ' is-locked' : ''}" data-opt-lock-comp="${escapeHtml(bp.company.id)}" title="Pin this company to keep its current item">${bp.isItemLocked ? '🔒 Item Pinned' : '🔓 Switchable'}</button>
                </div>
              </div>
              <div class="opt-bp-sub mono">
                <span>${fmtNum(bp.beforeDailyCC, isPP ? 1 : 2)} → <strong>${fmtNum(bp.afterSteadyDailyCC, isPP ? 1 : 2)} ${unitDay}</strong> (${fmtSigned(deltaDay, isPP ? 1 : 2)})</span>
                ${isPP ? '<span>Raw output mode</span>' : `<span>${fmtNum(bp.toCcPerPP, 4)} cc/PP</span>`}
              </div>
              ${staffRows}
            </div>
          `;
        })
        .join('');
    }

    // Event listeners (changing options NEVER blocks the UI — user clicks Run Optimizer when ready)
    if (els.modeTabs) {
      els.modeTabs.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-opt-mode]');
        if (!btn) return;
        const nextMode = btn.dataset.optMode;
        if (!nextMode || nextMode === optState.runMode) return;
        optState.runMode = nextMode;
        savePrefs();
        markOptionsDirty();
      });
    }
    if (els.goalForm) {
      els.goalForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const itemCode = els.goalItemSelect?.value;
        const qtyPerDay = Math.round(Number(els.goalQtyInput?.value));
        if (!itemCode || !ITEM_LABELS[itemCode] || !Number.isFinite(qtyPerDay) || qtyPerDay <= 0) return;
        const existing = optState.goals.find((g) => g.itemCode === itemCode);
        if (existing) existing.qtyPerDay = qtyPerDay;
        else optState.goals.push({ itemCode, qtyPerDay });
        saveGoals();
        markOptionsDirty();
      });
    }
    if (els.goalChips) {
      els.goalChips.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-opt-remove-goal]');
        if (!btn) return;
        optState.goals = optState.goals.filter((g) => g.itemCode !== btn.dataset.optRemoveGoal);
        saveGoals();
        markOptionsDirty();
      });
    }
    if (els.goalPresetBtn) {
      els.goalPresetBtn.addEventListener('click', () => {
        optState.goals = [
          { itemCode: 'ammo', qtyPerDay: 50 },
          { itemCode: 'steak', qtyPerDay: 5 },
          { itemCode: 'cocain', qtyPerDay: 1 },
        ];
        saveGoals();
        markOptionsDirty();
      });
    }
    if (els.clearGoalsBtn) {
      els.clearGoalsBtn.addEventListener('click', () => {
        optState.goals = [];
        saveGoals();
        markOptionsDirty();
      });
    }
    if (els.chkSelfSupplyRaw) {
      els.chkSelfSupplyRaw.addEventListener('change', () => {
        optState.selfSupplyRawInputs = els.chkSelfSupplyRaw.checked;
        savePrefs();
        markOptionsDirty();
      });
    }
    if (els.runBtn) {
      els.runBtn.addEventListener('click', runOptimizerNow);
    }
    if (els.horizonSelect) {
      els.horizonSelect.addEventListener('change', () => {
        optState.horizonDays = Number(els.horizonSelect.value) || 30;
        savePrefs();
        markOptionsDirty();
      });
    }
    if (els.metricSelect) {
      els.metricSelect.addEventListener('change', () => {
        optState.optMetric = els.metricSelect.value === 'pp' ? 'pp' : 'cc';
        savePrefs();
        markOptionsDirty();
      });
    }
    if (els.pricingSelect) {
      els.pricingSelect.addEventListener('change', () => {
        optState.pricingMode = els.pricingSelect.value;
        savePrefs();
        renderCurrentOverview();
        markOptionsDirty();
      });
    }
    if (els.stabilitySelect) {
      els.stabilitySelect.addEventListener('change', () => {
        optState.stabilityMode = els.stabilitySelect.value;
        savePrefs();
        renderCurrentOverview();
        markOptionsDirty();
      });
    }
    if (els.chkAllowItems) {
      els.chkAllowItems.addEventListener('change', () => {
        optState.allowItemChanges = els.chkAllowItems.checked;
        savePrefs();
        markOptionsDirty();
      });
    }
    if (els.chkFullSelfSufficient) {
      els.chkFullSelfSufficient.addEventListener('change', () => {
        optState.fullSelfSufficientOnly = els.chkFullSelfSufficient.checked;
        savePrefs();
        markOptionsDirty();
      });
    }
    if (els.planSsBanner) {
      els.planSsBanner.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-opt-quick-ss]');
        if (!btn) return;
        optState.runMode = 'full';
        optState.fullSelfSufficientOnly = true;
        if (els.chkFullSelfSufficient) els.chkFullSelfSufficient.checked = true;
        savePrefs();
        runOptimizerNow();
      });
    }
    if (els.chkIgnoreSpec) {
      els.chkIgnoreSpec.addEventListener('change', () => {
        optState.ignoreSpecialization = els.chkIgnoreSpec.checked;
        savePrefs();
        markOptionsDirty();
      });
    }
    if (els.chkRespectLocks) {
      els.chkRespectLocks.addEventListener('change', () => {
        optState.respectContractLocks = els.chkRespectLocks.checked;
        savePrefs();
        markOptionsDirty();
      });
    }
    if (els.chkReassignTools) {
      els.chkReassignTools.addEventListener('change', () => {
        optState.includeEquippedReassign = els.chkReassignTools.checked;
        savePrefs();
        markOptionsDirty();
      });
    }

    if (els.hammerTierGrid) {
      els.hammerTierGrid.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-opt-tier-idx]');
        if (!btn) return;
        const idx = Number(btn.dataset.optTierIdx);
        const delta = Number(btn.dataset.optTierDelta) || 0;
        if (!Number.isInteger(idx) || idx < 0 || idx >= HAMMER_TIERS.length) return;
        optState.rarityCounts[idx] = Math.max(0, Math.min(99, (optState.rarityCounts[idx] || 0) + delta));
        saveInventoryHammers();
        markOptionsDirty();
      });
    }

    if (els.clearHammersBtn) {
      els.clearHammersBtn.addEventListener('click', () => {
        optState.rarityCounts = [0, 0, 0, 0, 0, 0];
        optState.manualTools = [];
        saveInventoryHammers();
        markOptionsDirty();
      });
    }

    if (els.manualToolForm) {
      els.manualToolForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const pct = Number(els.toolBonusInput.value);
        if (!Number.isFinite(pct) || pct <= 0 || pct > 100) return;
        optState.manualTools.push({
          id: `manual_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
          code: 'hammer',
          family: 'hammer',
          rarity: inferHammerTierKey(pct),
          bonusPct: pct,
          durability: null,
          isBroken: false,
        });
        els.toolBonusInput.value = '';
        saveInventoryHammers();
        markOptionsDirty();
      });
    }

    if (els.manualToolChips) {
      els.manualToolChips.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-opt-remove-tool]');
        if (!btn) return;
        optState.manualTools = optState.manualTools.filter((t) => t.id !== btn.dataset.optRemoveTool);
        saveInventoryHammers();
        markOptionsDirty();
      });
    }

    const handleStepDoneClick = (e) => {
      const subBtn = e.target.closest('[data-opt-subdone]');
      if (subBtn) {
        const subKey = subBtn.dataset.optSubdone;
        const parentKey = subBtn.dataset.parentDone;
        if (!subKey) return;
        const nowDone = !optState.doneKeys.has(subKey);
        if (nowDone) optState.doneKeys.add(subKey);
        else optState.doneKeys.delete(subKey);
        subBtn.classList.toggle('is-sub-done', nowDone);
        subBtn.setAttribute('aria-pressed', String(nowDone));
        const chkEl = subBtn.querySelector('.opt-rot-step-chk');
        if (chkEl) chkEl.textContent = nowDone ? '✓' : '○';

        const card = subBtn.closest('.emp-rec-card');
        if (card && parentKey) {
          const allSubs = Array.from(card.querySelectorAll('[data-opt-subdone]'));
          const allDone = allSubs.length > 0 && allSubs.every((el) => optState.doneKeys.has(el.dataset.optSubdone));
          const parentBtn = card.querySelector('[data-opt-done]');
          if (allDone) {
            optState.doneKeys.add(parentKey);
            card.classList.add('is-step-done');
            if (parentBtn) {
              parentBtn.classList.add('is-done');
              parentBtn.setAttribute('aria-pressed', 'true');
              parentBtn.textContent = '✓ Done';
            }
          } else {
            optState.doneKeys.delete(parentKey);
            card.classList.remove('is-step-done');
            if (parentBtn) {
              parentBtn.classList.remove('is-done');
              parentBtn.setAttribute('aria-pressed', 'false');
              parentBtn.textContent = 'Done';
            }
          }
        }
        return;
      }

      const btn = e.target.closest('[data-opt-done]');
      if (!btn) return;
      const key = btn.dataset.optDone;
      if (!key) return;
      const nowDone = !optState.doneKeys.has(key);
      if (nowDone) optState.doneKeys.add(key);
      else optState.doneKeys.delete(key);
      btn.classList.toggle('is-done', nowDone);
      btn.setAttribute('aria-pressed', String(nowDone));
      btn.textContent = nowDone ? '✓ Done' : 'Done';
      const card = btn.closest('.emp-rec-card');
      if (card) {
        card.classList.toggle('is-step-done', nowDone);
        card.querySelectorAll('[data-opt-subdone]').forEach((el) => {
          const sk = el.dataset.optSubdone;
          if (!sk) return;
          if (nowDone) optState.doneKeys.add(sk);
          else optState.doneKeys.delete(sk);
          el.classList.toggle('is-sub-done', nowDone);
          el.setAttribute('aria-pressed', String(nowDone));
          const chkEl = el.querySelector('.opt-rot-step-chk');
          if (chkEl) chkEl.textContent = nowDone ? '✓' : '○';
        });
      }
    };
    [els.itemsList, els.movesList, els.toolsList].forEach((el) => {
      if (el) el.addEventListener('click', handleStepDoneClick);
    });

    if (els.blueprintList) {
      els.blueprintList.addEventListener('click', (e) => {
        const empBtn = e.target.closest('[data-opt-lock-emp]');
        if (empBtn) {
          const id = empBtn.dataset.optLockEmp;
          if (optState.manualLockedEmpIds.has(id)) optState.manualLockedEmpIds.delete(id);
          else optState.manualLockedEmpIds.add(id);
          saveLocks();
          markOptionsDirty();
          return;
        }
        const compBtn = e.target.closest('[data-opt-lock-comp]');
        if (compBtn) {
          const id = compBtn.dataset.optLockComp;
          if (optState.lockedCompIds.has(id)) optState.lockedCompIds.delete(id);
          else optState.lockedCompIds.add(id);
          saveLocks();
          markOptionsDirty();
        }
      });
    }

    return {
      init() {
        loadPrefs();
        updateHeaderAndRunBar();
      },
      onActivate({ skipAutoCarry } = {}) {
        loadPrefs(); // Re-read shared hammers/locks if edited in Employee Manager
        updateHeaderAndRunBar();
        if (optState.data) renderCurrentOverview();
        if (skipAutoCarry || optState.loading) return;
        const apiKey = host.api.getActiveApiKey();
        if (
          host.state.mode === 'live' &&
          host.state.player.userId &&
          (optState.loadedUserId !== host.state.player.userId || optState.loadedApiKey !== apiKey)
        ) {
          host.player.handleLoadPlayer(null, { forcedIdentifier: host.state.player.userId });
        } else if (host.state.mode !== 'live' && !optState.data && apiKey) {
          host.player.handleLoadPlayer(null, { forcedIdentifier: '' });
        } else if (!optState.data) {
          host.ui.setConnectionCollapsed(false);
        }
      },
      onApiKeyVerified({ apiKey, isInitialRestore, isActiveTool } = {}) {
        if (!isInitialRestore && isActiveTool && (!optState.data || optState.loadedApiKey !== apiKey)) {
          host.player.handleLoadPlayer(null, {
            forcedIdentifier: host.state.mode === 'live' ? host.state.player.userId : '',
          });
        }
      },
      async customLoadPlayer({ identifier, apiKey, opts = {} }) {
        if (optState.loading) return;
        optState.loading = true;
        updateHeaderAndRunBar();
        host.ui.showBanner('Loading companies, employees, and live market orderbooks…', 'info');
        try {
          const data = await loadCompanyOptimizerData(apiKey, {
            playerIdentifier: identifier,
            fallbackUserId:
              opts.forcedIdentifier !== undefined && host.state.mode === 'live' ? host.state.player.userId : '',
            fallbackIdentifier: host.state.mode === 'live' ? host.state.player.username || '' : '',
            onProgress: (msg) => {
              host.ui.showBanner(msg, 'info');
            },
          });
          optState.data = data;
          optState.lastPlan = null;
          optState.dirty = false;
          optState.loadedUserId = data.ownerUser?.id || '';
          optState.loadedApiKey = apiKey;

          if (data.normalizedPlayer) {
            host.player.applyLoadedPlayerResult(
              {
                player: data.normalizedPlayer,
                foods: data.foods,
                fetchedAt: data.fetchedAt,
              },
              apiKey,
              'Loaded live stats for',
              { showStatus: false }
            );
          } else {
            host.ui.setConnectionCollapsed(true);
          }

          hidePlanPanels(
            `Loaded <strong>${data.companies.length} companies</strong> &amp; <strong>${data.employees.length} employees</strong> for <strong>${host.ui.escapeHtml(data.ownerUser?.username || 'player')}</strong>. Configure options &amp; spare hammers above, then click <strong>Run Optimizer</strong>.`
          );
          renderCurrentOverview();
          updateHeaderAndRunBar();

          const spareCount = getCombinedInventoryTools().length;
          const modeNote = data.usingOwnToken
            ? `${data.equippedToolsCount} equipped + ${spareCount} spare hammers`
            : 'public roster (add your own Player API key to read equipped hammers & hidden traits)';
          host.ui.showBanner(
            `Loaded ${data.companies.length} companies & ${data.employees.length} employees for ${data.ownerUser?.username || 'player'} (${modeNote}). Click Run Optimizer when ready.`,
            'success'
          );
        } catch (err) {
          host.ui.showBanner(err?.message || 'Failed to load Company Optimizer data.', 'error');
        } finally {
          optState.loading = false;
          updateHeaderAndRunBar();
        }
      },
      isBusy() {
        return optState.loading || optState.computing;
      },
    };
  },
};
