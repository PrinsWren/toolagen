/**
 * Toolagen — Main UI Controller
 */

import {
  isAndroidApp,
  getAndroidPermissionStatus,
  requestAndroidNotificationPermission,
  onAndroidPermissionChange,
  sendNativeNotification,
  pullNativeFiredState,
  clearNativeFiredKey,
  syncNativeAlertConfig,
  syncNativeTheme,
  openNativeExternalUrl,
  onAndroidResume,
  registerNativeBackHandler,
} from './native-bridge.js?v=1.0.19-dev';
import {
  loadPlayerProfile,
  refreshPlayerStats,
  verifyApiKey,
  scanArticlesForGiveaways,
  loadEmployeeManagerData,
  scanBountyHunterData,
  scanMuHelpRequests,
  getRateState,
  extractFoodConfigs,
  searchPlayerSuggestions,
  rankPlayerSuggestions,
  extractUserIdFromInput,
} from './warera-api.js?v=1.0.19-dev';
import {
  HOUR_MS,
  MIN_ATTACK_HP,
  countRegenTicks,
  resolveClockTargetMs,
  calculateFullEdging,
  calculateFineTill,
} from './edging.js?v=1.0.19-dev';
import { ReturnClock } from './clock.js?v=1.0.19-dev';
import {
  HAMMER_TIERS,
  formatTraitLabel,
  computeValuePerPP,
  computeCurrentRosterHourlyPP,
  optimizeToolAssignments,
  optimizeCompanyMoves,
} from './employees.js?v=1.0.19-dev';

const STORAGE_KEYS = {
  token: 'warera_tools_api_key_v1',
  identifier: 'warera_tools_player_id_v1',
  remember: 'warera_tools_remember_token_v1',
  pinnedPlayers: 'warera_tools_pinned_players_v1',
  recentPlayers: 'warera_tools_recent_players_v1',
  activeTab: 'warera_tools_active_tab_v1',
  joinedGiveaways: 'warera_tools_joined_giveaways_v1',
  customTheme: 'toolagen_custom_theme_v1',
  inventoryHammers: 'toolagen_inventory_hammers_v1',
  empCollapsedPanels: 'toolagen_emp_collapsed_panels_v1',
  empMetric: 'toolagen_emp_metric_v1',
  empLockedIds: 'toolagen_emp_locked_v1',
  bountyPrefs: 'toolagen_bounty_prefs_v1',
  dismissedContracts: 'toolagen_dismissed_contracts_v1',
  muHelperPrefs: 'toolagen_muhelper_prefs_v1',
  edgingNotifyPrefs: 'toolagen_edging_notify_v1',
  visibleTabs: 'toolagen_visible_tabs_v1',
  unreadNotifs: 'toolagen_unread_notifs_v1',
};

// Tools that share the global top Player Selector & carry the selected player across views
const PLAYER_TOOLS = new Set(['edging', 'employees', 'bounty', 'muhelper']);

const DEFAULT_THEME = {
  base: '#111315',
  accent: '#22c55e',
};

const MAX_PINNED_PLAYERS = 3;
const MAX_RECENT_PLAYERS = 3;

// Offline fallback roster (only used when api2.warera.io is unreachable / offline)
const OFFLINE_DEMO_ROSTER = [
  { id: 'demo_1', username: 'CommanderVex', level: 18, hpCur: 92, hpMax: 100, hpRegen: 10, foodCur: 7.4, foodMax: 8, foodRegen: 0.8, armorPct: 20, dodgePct: 8 },
  { id: 'demo_2', username: 'CommanderNova', level: 24, hpCur: 118, hpMax: 130, hpRegen: 13, foodCur: 9.2, foodMax: 10, foodRegen: 1.0, armorPct: 28, dodgePct: 12 },
  { id: 'demo_3', username: 'CommanderKael', level: 14, hpCur: 65, hpMax: 80, hpRegen: 8, foodCur: 5.5, foodMax: 7, foodRegen: 0.7, armorPct: 12, dodgePct: 4 },
  { id: 'demo_4', username: 'IronValkyrie', level: 31, hpCur: 140, hpMax: 150, hpRegen: 15, foodCur: 11.4, foodMax: 12, foodRegen: 1.2, armorPct: 36, dodgePct: 20 },
  { id: 'demo_5', username: 'AtlasPrime', level: 22, hpCur: 45, hpMax: 110, hpRegen: 11, foodCur: 3.1, foodMax: 9, foodRegen: 0.9, armorPct: 24, dodgePct: 16 },
  { id: 'demo_6', username: 'AtlasGuard', level: 16, hpCur: 84, hpMax: 90, hpRegen: 9, foodCur: 6.8, foodMax: 8, foodRegen: 0.8, armorPct: 16, dodgePct: 8 },
  { id: 'demo_7', username: 'ShadowWolf', level: 27, hpCur: 122, hpMax: 140, hpRegen: 14, foodCur: 10.6, foodMax: 11, foodRegen: 1.1, armorPct: 32, dodgePct: 24 },
  { id: 'demo_8', username: 'ShadowBlade', level: 19, hpCur: 30, hpMax: 100, hpRegen: 10, foodCur: 2.2, foodMax: 8, foodRegen: 0.8, armorPct: 20, dodgePct: 12 },
  { id: 'demo_9', username: 'RedBaron', level: 29, hpCur: 135, hpMax: 150, hpRegen: 15, foodCur: 12.1, foodMax: 14, foodRegen: 1.4, armorPct: 40, dodgePct: 16 },
  { id: 'demo_10', username: 'RedFox', level: 15, hpCur: 76, hpMax: 90, hpRegen: 9, foodCur: 6.0, foodMax: 7, foodRegen: 0.7, armorPct: 12, dodgePct: 8 },
  { id: 'demo_11', username: 'KiwamiHero', level: 21, hpCur: 104, hpMax: 120, hpRegen: 12, foodCur: 8.5, foodMax: 10, foodRegen: 1.0, armorPct: 24, dodgePct: 12 },
  { id: 'demo_12', username: 'WarlordRex', level: 35, hpCur: 148, hpMax: 150, hpRegen: 15, foodCur: 13.5, foodMax: 14, foodRegen: 1.4, armorPct: 40, dodgePct: 32 },
];

const state = {
  activeView: 'home',
  mode: 'demo', // 'demo' | 'live' | 'manual'
  player: {
    userId: '',
    username: 'Demo Commander',
    level: 18,
    hpCur: 92,
    hpMax: 100,
    hpRegen: 10,
    hpLevel: 5,
    foodCur: 7.4,
    foodMax: 8,
    foodRegen: 0.8,
    foodLevel: 4,
    armorPct: 20,
    dodgePct: 8,
  },
  foods: extractFoodConfigs(null),
  selectedFoodKey: 'steak',
  nextRegenAtMs: null, // from gameConfig.getDates.nextRegenAt
  lastFetchedAt: null,
  // Time selection mode: 'hours' tracks relative hoursAway, 'clock' tracks explicit clock target
  timeInputMode: 'hours',
  hoursAway: 6,
  clockHour: null,
  clockMinute: null,
};

const autofill = {
  items: [],
  activeIndex: 0,
  open: false,
  query: '',
  reqSeq: 0,
  timer: null,
  selectedUserId: null,
  selectedDemoPlayer: null,
};

// DOM References
const els = {
  goHomeBtn: document.getElementById('btn-go-home'),
  navFilterWrap: document.getElementById('nav-filter-wrap'),
  navFilterBtn: document.getElementById('btn-nav-filter'),
  navFilterDropdown: document.getElementById('nav-filter-dropdown'),
  navFilterAllBtn: document.getElementById('btn-nav-filter-all'),
  navFilterCatChks: Array.from(document.querySelectorAll('[data-filter-cat]')),
  navFilterToolChks: Array.from(document.querySelectorAll('[data-filter-tool]')),
  notifMenuWrap: document.getElementById('notif-menu-wrap'),
  notifToggleBtn: document.getElementById('btn-notif-toggle'),
  notifBadgeCount: document.getElementById('notif-badge-count'),
  notifDropdown: document.getElementById('notif-dropdown'),
  notifDropdownCount: document.getElementById('notif-dropdown-count'),
  notifDropdownList: document.getElementById('notif-dropdown-list'),
  notifDropdownPerm: document.getElementById('notif-dropdown-perm'),
  notifEnableBtn: document.getElementById('btn-notif-enable'),
  devBranchPill: document.getElementById('dev-branch-pill'),
  footerVersion: document.getElementById('footer-version'),
  branchSwitchSep: document.getElementById('branch-switch-sep'),
  branchSwitchLink: document.getElementById('branch-switch-link'),
  contactMenuWrap: document.getElementById('contact-menu-wrap'),
  contactToggleBtn: document.getElementById('btn-contact-toggle'),
  contactDropdown: document.getElementById('contact-dropdown'),
  contactForm: document.getElementById('contact-form'),
  contactTypeBtns: Array.from(document.querySelectorAll('[data-contact-type]')),
  contactMessageInput: document.getElementById('contact-message-input'),
  contactStatus: document.getElementById('contact-status'),
  themeMenuWrap: document.getElementById('theme-menu-wrap'),
  themeToggleBtn: document.getElementById('btn-theme-toggle'),
  themeDropdown: document.getElementById('theme-dropdown'),
  themeBaseInput: document.getElementById('theme-base-input'),
  themeAccentInput: document.getElementById('theme-accent-input'),
  themeBaseHex: document.getElementById('theme-base-hex'),
  themeAccentHex: document.getElementById('theme-accent-hex'),
  themeResetBtn: document.getElementById('btn-theme-reset'),
  themeSwatches: Array.from(document.querySelectorAll('.theme-swatch')),
  tabEdging: document.getElementById('tab-edging'),
  tabGiveaways: document.getElementById('tab-giveaways'),
  tabEmployees: document.getElementById('tab-employees'),
  tabBounty: document.getElementById('tab-bounty'),
  tabMuHelper: document.getElementById('tab-muhelper'),
  viewHome: document.getElementById('tool-view-home'),
  viewEdging: document.getElementById('tool-view-edging'),
  viewGiveaways: document.getElementById('tool-view-giveaways'),
  viewEmployees: document.getElementById('tool-view-employees'),
  viewBounty: document.getElementById('tool-view-bounty'),
  viewMuHelper: document.getElementById('tool-view-muhelper'),
  homeToolCards: Array.from(document.querySelectorAll('[data-open-tool]')),

  playerMetaMuHelper: document.getElementById('player-meta-muhelper'),
  muhStatMu: document.getElementById('muh-stat-mu'),
  muhStatBuff: document.getElementById('muh-stat-buff'),
  muhStatDebuff: document.getElementById('muh-stat-debuff'),
  muhStatUnhelped: document.getElementById('muh-stat-unhelped'),
  muhIntervalSelect: document.getElementById('muh-interval-select'),
  muhWatchBtn: document.getElementById('btn-muh-watch'),
  muhScanBtn: document.getElementById('btn-muh-scan'),
  muhChkUnhelpedOnly: document.getElementById('muh-chk-unhelped-only'),
  muhChkReqBuffed: document.getElementById('muh-chk-req-buffed'),
  muhChkReqNotDebuffed: document.getElementById('muh-chk-req-not-debuffed'),
  muhChkSelfBuffed: document.getElementById('muh-chk-self-buffed'),
  muhChkSelfNotDebuffed: document.getElementById('muh-chk-self-not-debuffed'),
  muhChkNotify: document.getElementById('muh-chk-notify'),
  muhNotifyConditions: document.getElementById('muh-notify-conditions'),
  muhWatchStatus: document.getElementById('muh-watch-status'),
  muhTestAlertBtn: document.getElementById('btn-muh-test-alert'),
  muhResetSeenBtn: document.getElementById('btn-muh-reset-seen'),
  muhEmptyPrompt: document.getElementById('muh-empty-prompt'),
  muhRequestsPanel: document.getElementById('muh-requests-panel'),
  muhRequestsCount: document.getElementById('muh-requests-count'),
  muhOpenMuLink: document.getElementById('muh-open-mu-link'),
  muhRequestsList: document.getElementById('muh-requests-list'),

  playerMetaBounty: document.getElementById('player-meta-bounty'),
  bhStatMu: document.getElementById('bh-stat-mu'),
  bhStatBuff: document.getElementById('bh-stat-buff'),
  bhStatReady: document.getElementById('bh-stat-ready'),
  bhStatMatches: document.getElementById('bh-stat-matches'),
  bhIntervalSelect: document.getElementById('bh-interval-select'),
  bhWatchBtn: document.getElementById('btn-bh-watch'),
  bhScanBtn: document.getElementById('btn-bh-scan'),
  bhChkContracts: document.getElementById('bh-chk-contracts'),
  bhChkOrders: document.getElementById('bh-chk-orders'),
  bhChkUpcoming: document.getElementById('bh-chk-upcoming'),
  bhChkBuffOnly: document.getElementById('bh-chk-buff-only'),
  bhChkReadyOnly: document.getElementById('bh-chk-ready-only'),
  bhChkNotify: document.getElementById('bh-chk-notify'),
  bhNotifyConditions: document.getElementById('bh-notify-conditions'),
  bhWatchStatus: document.getElementById('bh-watch-status'),
  bhTestAlertBtn: document.getElementById('btn-bh-test-alert'),
  bhResetSeenBtn: document.getElementById('btn-bh-reset-seen'),
  bhEmptyPrompt: document.getElementById('bh-empty-prompt'),
  bhMatchesPanel: document.getElementById('bh-matches-panel'),
  bhMatchesCount: document.getElementById('bh-matches-count'),
  bhMatchesList: document.getElementById('bh-matches-list'),
  bhOtherPanel: document.getElementById('bh-other-panel'),
  bhOtherHeader: document.getElementById('bh-other-header'),
  bhOtherCount: document.getElementById('bh-other-count'),
  bhFoldOther: document.getElementById('bh-fold-other'),
  bhBodyOther: document.getElementById('bh-body-other'),
  bhOtherList: document.getElementById('bh-other-list'),

  chkEdgeNotifyFull: document.getElementById('chk-edge-notify-full'),
  chkEdgeNotifyBuff: document.getElementById('chk-edge-notify-buff'),
  chkEdgeNotifyTicks: document.getElementById('chk-edge-notify-ticks'),
  chkEdgeNotifySound: document.getElementById('chk-edge-notify-sound'),
  edgeNotifyFullEta: document.getElementById('edge-notify-full-eta'),
  edgeNotifyBuffEta: document.getElementById('edge-notify-buff-eta'),
  edgeNotifyBuffWarn: document.getElementById('edge-notify-buff-warn'),
  edgeNotifyTicksLabel: document.getElementById('edge-notify-ticks-label'),
  edgeNotifyTicksEta: document.getElementById('edge-notify-ticks-eta'),
  edgeNotifyPerm: document.getElementById('edge-notify-perm'),
  btnEdgeNotifyTest: document.getElementById('btn-edge-notify-test'),
  edgeBuffWarning: document.getElementById('edge-buff-warning'),

  empHorizonSelect: document.getElementById('emp-horizon-select'),
  empMetricBtns: Array.from(document.querySelectorAll('[data-emp-metric]')),
  empChkRespectLocks: document.getElementById('emp-chk-respect-locks'),
  empChkReassignTools: document.getElementById('emp-chk-reassign-tools'),
  empEmptyPrompt: document.getElementById('emp-empty-prompt'),
  empStatCompanies: document.getElementById('emp-stat-companies'),
  empStatEmployees: document.getElementById('emp-stat-employees'),
  empStatEqTools: document.getElementById('emp-stat-eq-tools'),
  empStatTools: document.getElementById('emp-stat-tools'),
  empStatMgmt: document.getElementById('emp-stat-mgmt'),
  empToolsPanel: document.getElementById('emp-tools-panel'),
  empBodyTools: document.getElementById('emp-body-tools'),
  empFoldTools: document.getElementById('emp-fold-tools'),
  empToolsCount: document.getElementById('emp-tools-count'),
  empInvNote: document.getElementById('emp-inv-note'),
  empHammerTierGrid: document.getElementById('emp-hammer-tier-grid'),
  empClearInvHammersBtn: document.getElementById('btn-clear-inv-hammers'),
  empManualToolForm: document.getElementById('emp-manual-tool-form'),
  empToolBonusInput: document.getElementById('emp-tool-bonus-input'),
  empManualToolChips: document.getElementById('emp-manual-tool-chips'),
  empToolRecs: document.getElementById('emp-tool-recs'),
  empMovesPanel: document.getElementById('emp-moves-panel'),
  empBodyMoves: document.getElementById('emp-body-moves'),
  empFoldMoves: document.getElementById('emp-fold-moves'),
  empMovesCount: document.getElementById('emp-moves-count'),
  empMoveRecs: document.getElementById('emp-move-recs'),
  empRosterPanel: document.getElementById('emp-roster-panel'),
  empBodyRoster: document.getElementById('emp-body-roster'),
  empFoldRoster: document.getElementById('emp-fold-roster'),
  empRosterCount: document.getElementById('emp-roster-count'),
  empRosterList: document.getElementById('emp-roster-list'),
  empCollapsibleHeaders: Array.from(document.querySelectorAll('[data-collapse-panel]')),

  gaAgeSelect: document.getElementById('ga-age-select'),
  gaCategorySelect: document.getElementById('ga-category-select'),
  gaLangSelect: document.getElementById('ga-lang-select'),
  gaSearchInput: document.getElementById('ga-search-input'),
  gaChkKeywords: document.getElementById('ga-chk-keywords'),
  gaChkHideJoined: document.getElementById('ga-chk-hide-joined'),
  gaChkPositive: document.getElementById('ga-chk-positive'),
  gaScanBtn: document.getElementById('btn-scan-giveaways'),
  gaClearJoinedBtn: document.getElementById('btn-ga-clear-joined'),
  gaJoinedCount: document.getElementById('ga-joined-count'),
  gaStatusBanner: document.getElementById('ga-status-banner'),
  gaResultsMeta: document.getElementById('ga-results-meta'),
  gaResultsSummary: document.getElementById('ga-results-summary'),
  gaResultsList: document.getElementById('ga-results-list'),

  apiMenuWrap: document.getElementById('api-menu-wrap'),
  apiMenuToggle: document.getElementById('btn-api-menu-toggle'),
  apiDropdown: document.getElementById('api-dropdown'),
  apiModeBtnLabel: document.getElementById('api-mode-btn-label'),
  apiModeBadge: document.getElementById('api-mode-badge'),
  apiModeDesc: document.getElementById('api-mode-desc'),
  apiKeyStatus: document.getElementById('api-key-status'),
  sessionApiCounter: document.getElementById('session-api-counter'),

  connectPanel: document.getElementById('connect-panel'),
  connectBody: document.getElementById('connect-body'),
  connectKeyHint: document.getElementById('connect-key-hint'),
  playerStrip: document.getElementById('player-strip'),
  playerMetaEdging: document.getElementById('player-meta-edging'),
  playerMetaEmployees: document.getElementById('player-meta-employees'),
  foldHintLabel: document.getElementById('fold-hint-label'),
  minimizeConnectBtn: document.getElementById('btn-minimize-connect'),

  connectForm: document.getElementById('connect-form'),
  tokenInput: document.getElementById('api-token-input'),
  toggleTokenVisBtn: document.getElementById('btn-toggle-token-vis'),
  clearTokenBtn: document.getElementById('btn-clear-token'),
  identifierInput: document.getElementById('player-identifier-input'),
  playerHistoryBar: document.getElementById('player-history-bar'),
  autofillMenu: document.getElementById('autofill-menu'),
  autofillList: document.getElementById('autofill-list'),
  autofillSourceLabel: document.getElementById('autofill-source-label'),
  loadBtn: document.getElementById('btn-load-player'),
  refreshBtn: document.getElementById('btn-refresh-player'),
  rememberChk: document.getElementById('chk-remember-token'),
  lastSyncLabel: document.getElementById('last-sync-label'),
  statusBanner: document.getElementById('api-status-banner'),

  toggleManualBtn: document.getElementById('btn-toggle-manual'),
  manualEditor: document.getElementById('manual-editor'),
  mHpCur: document.getElementById('m-hp-cur'),
  mHpMax: document.getElementById('m-hp-max'),
  mHpRegen: document.getElementById('m-hp-regen'),
  mFoodCur: document.getElementById('m-food-cur'),
  mFoodMax: document.getElementById('m-food-max'),
  mFoodRegen: document.getElementById('m-food-regen'),
  mArmor: document.getElementById('m-armor'),
  mDodge: document.getElementById('m-dodge'),

  displayUsername: document.getElementById('display-username'),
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
  presetBtns: Array.from(document.querySelectorAll('.preset-btn')),
  clockMount: document.getElementById('return-clock-mount'),
  clockTimeInput: document.getElementById('clock-time-input'),
  tickCountPill: document.getElementById('tick-count-pill'),
  nextTickCountdown: document.getElementById('next-tick-countdown'),
  fineTillCountdown: document.getElementById('fine-till-countdown'),

  // Health bar elements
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

  // Food bar elements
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

  foodTypeBtns: Array.from(document.querySelectorAll('.food-opt-btn')),
  planStepsList: document.getElementById('plan-steps-list'),
};

const clock = new ReturnClock(els.clockMount, {
  onChange(hour, minute) {
    state.timeInputMode = 'clock';
    state.clockHour = hour;
    state.clockMinute = minute;
    rearmEdgingTicksTarget();
    renderAll();
  },
});

function fmtNum(val, decimals = 1) {
  if (!Number.isFinite(val)) return '0';
  const rounded = Math.round(val * Math.pow(10, decimals)) / Math.pow(10, decimals);
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(decimals);
}

function fmtHHMM(ms) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function fmtDuration(ms) {
  const totalMins = Math.max(0, Math.round(ms / 60_000));
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

function fmtCountdown(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  const remS = s % 60;
  return `${String(m).padStart(2, '0')}m ${String(remS).padStart(2, '0')}s`;
}

function fmtCountdownLong(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const remS = s % 60;
  if (h > 0) {
    return `${h}h ${String(m).padStart(2, '0')}m ${String(remS).padStart(2, '0')}s`;
  }
  return `${String(m).padStart(2, '0')}m ${String(remS).padStart(2, '0')}s`;
}

function getActiveApiKey() {
  return (els.tokenInput.value || '').trim();
}

function showApiKeyStatus(message, type = 'info') {
  els.apiKeyStatus.textContent = message;
  els.apiKeyStatus.className = `status-banner api-key-status is-${type}`;
  els.apiKeyStatus.hidden = false;
}

function hideApiKeyStatus() {
  els.apiKeyStatus.hidden = true;
}

function updateApiModeUI() {
  const hasKey = Boolean(getActiveApiKey());
  els.apiMenuToggle.classList.toggle('is-player-api', hasKey);
  els.apiModeBadge.classList.toggle('is-player-api', hasKey);
  els.apiModeBtnLabel.textContent = hasKey ? 'Player API' : 'Public API';
  els.apiModeBadge.textContent = hasKey ? 'Private API' : 'Public API';
  els.apiModeDesc.textContent = hasKey
    ? 'Site-wide · Using your personal key (200 req/min)'
    : 'Site-wide · Public read-only mode';

  if (state.mode === 'live' && state.lastFetchedAt) {
    els.lastSyncLabel.textContent = `Synced ${fmtHHMM(state.lastFetchedAt)} · ${hasKey ? 'Player API' : 'Public API'}`;
  }
  if (els.connectKeyHint) {
    els.connectKeyHint.hidden = !hasKey;
  }
}

function renderFineTill(nowMs) {
  const ft = calculateFineTill(getProjectedPlayer(state.player, nowMs), nowMs, state.nextRegenAtMs);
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

function showBanner(message, type = 'info') {
  els.statusBanner.textContent = message;
  els.statusBanner.className = `status-banner is-${type}`;
  els.statusBanner.hidden = false;
}

function hideBanner() {
  els.statusBanner.hidden = true;
}

function syncManualInputsFromPlayer() {
  const p = state.player;
  els.mHpCur.value = fmtNum(p.hpCur, 1);
  els.mHpMax.value = fmtNum(p.hpMax, 1);
  els.mHpRegen.value = fmtNum(p.hpRegen, 2);
  els.mFoodCur.value = fmtNum(p.foodCur, 2);
  els.mFoodMax.value = fmtNum(p.foodMax, 1);
  els.mFoodRegen.value = fmtNum(p.foodRegen, 2);
  els.mArmor.value = fmtNum(p.armorPct, 1);
  els.mDodge.value = fmtNum(p.dodgePct, 1);
}

function clampCalloutPct(pct) {
  // Keep floating callout pill inside bar bounds
  return Math.min(Math.max(pct, 9), 91);
}

function computeCurrentTiming(nowMs) {
  let targetMs;
  if (state.timeInputMode === 'clock' && state.clockHour !== null && state.clockMinute !== null) {
    targetMs = resolveClockTargetMs(nowMs, state.clockHour, state.clockMinute);
    state.hoursAway = Math.max(0, (targetMs - nowMs) / HOUR_MS);
  } else {
    const hrs = Math.max(0, Math.min(24, Number(state.hoursAway) || 0));
    targetMs = nowMs + hrs * HOUR_MS;
    const td = new Date(targetMs);
    state.clockHour = td.getHours();
    state.clockMinute = td.getMinutes();
  }

  const tickInfo = countRegenTicks(nowMs, targetMs, state.nextRegenAtMs);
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

function renderAll() {
  const nowMs = Date.now();
  const timing = computeCurrentTiming(nowMs);
  const p = state.player;
  const foodObj = state.foods.find((f) => f.key === state.selectedFoodKey) || state.foods[1];

  const calc = calculateFullEdging({
    player: p,
    ticks: timing.ticks,
    foodHealPercent: foodObj.healPercent,
    foodHealMode: 'percent',
    foodHealFlat: foodObj.healFlat,
  });

  // Update API session counter
  const rl = getRateState();
  els.sessionApiCounter.textContent = `Calls: ${rl.requestCountThisSession}`;

  // Player summary strip
  if (
    (state.activeView === 'employees' || state.activeView === 'bounty' || state.activeView === 'muhelper') &&
    state.mode !== 'live' &&
    !empState.data
  ) {
    els.displayUsername.textContent = 'Select a player';
  } else {
    els.displayUsername.textContent =
      state.activeView === 'employees' && empState.data?.ownerUser?.username
        ? empState.data.ownerUser.username
        : p.username;
  }
  els.displayLevel.textContent = String(p.level);
  els.displayHpSummary.textContent = `${fmtNum(p.hpCur, 1)} / ${fmtNum(p.hpMax, 0)}`;
  els.displayFoodSummary.textContent = `${fmtNum(p.foodCur, 1)} / ${fmtNum(p.foodMax, 0)}`;
  els.displayArmor.textContent = `${fmtNum(p.armorPct, 0)}%`;
  els.displayDodge.textContent = `${fmtNum(p.dodgePct, 0)}%`;

  // Sync time inputs without fighting active typing
  const roundedHours = Math.round(state.hoursAway * 10) / 10;
  if (document.activeElement !== els.hoursInput) {
    els.hoursInput.value = fmtNum(roundedHours, 1);
  }
  els.hoursSlider.value = String(Math.min(16, Math.max(0, Math.round(state.hoursAway * 2) / 2)));
  els.exactDurationLabel.textContent = fmtDuration(timing.targetMs - nowMs);

  const hhmm = fmtHHMM(timing.targetMs);
  if (document.activeElement !== els.clockTimeInput) {
    els.clockTimeInput.value = hhmm;
  }

  // Highlight matching preset button
  els.presetBtns.forEach((btn) => {
    const presetVal = Number(btn.dataset.hours);
    btn.classList.toggle('is-active', Math.abs(state.hoursAway - presetVal) < 0.15);
  });

  // Render interactive 24h clock
  clock.render({
    nowMs,
    targetMs: timing.targetMs,
    tickTimes: timing.tickTimes,
    hoursAway: state.hoursAway,
    fullCycleHours: calc.health.ticksToFullFromZero,
  });

  // Regen tick summary
  els.tickCountPill.textContent = `${timing.ticks} ${timing.ticks === 1 ? 'tick' : 'ticks'}`;
  els.tickCountPill.classList.toggle('is-overflow', calc.health.exceedsFullCycle);
  els.nextTickCountdown.textContent = `${fmtCountdown(timing.nextTickMs - nowMs)} (${fmtHHMM(timing.nextTickMs)})`;
  renderFineTill(nowMs);
  evaluateEdgingNotifications(nowMs, timing);
  renderBountySummaryChips();
  renderMuHelperSummaryChips();
  renderNotificationsDropdown();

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
    els.hpTargetCallout.style.left = `${clampCalloutPct(0)}%`;
    els.hpTargetCallout.className = 'target-callout is-overflow';
    els.hpTargetCallout.textContent = `Max away: ${h.maxZeroWasteTicks}h (below 0)`;
    els.hpBarRight.textContent = h.exactToSpend > 0 ? `Drain all (${fmtNum(h.exactToSpend, 1)} HP)` : 'Already at 0 (still caps)';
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
    els.hpTargetCallout.style.left = `${clampCalloutPct(h.currentPct)}%`;
    els.hpTargetCallout.className = 'target-callout is-safe';
    els.hpTargetCallout.textContent = 'No waste ✓';
    els.hpBarRight.textContent = 'No waste';
    els.hpActionBadge.className = 'action-badge is-safe';
    els.hpActionBadge.textContent = 'No spend needed';
    els.hpMetricTarget.textContent = 'Safe';
    els.hpMetricTargetPct.textContent = `Current (${fmtNum(h.current, 1)}) is below ${fmtNum(h.target, 1)} cap threshold`;
  } else {
    els.hpTargetLine.style.left = `${h.targetPct}%`;
    els.hpTargetLine.className = 'bar-target-line';
    els.hpTargetCallout.style.left = `${clampCalloutPct(h.targetPct)}%`;
    els.hpTargetCallout.className = 'target-callout';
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
  els.hpMetricHits.textContent =
    h.isAlreadySafe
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
    els.foodTargetCallout.style.left = `${clampCalloutPct(0)}%`;
    els.foodTargetCallout.className = 'target-callout is-overflow';
    els.foodTargetCallout.textContent = `Max away: ${f.maxZeroWasteTicks}h (below 0)`;
    els.foodBarRight.textContent = fd.unitsZeroWaste > 0 ? `Eat all ${fd.unitsZeroWaste} food` : 'Already at 0 (still caps)';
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
    els.foodTargetCallout.style.left = `${clampCalloutPct(f.currentPct)}%`;
    els.foodTargetCallout.className = 'target-callout is-safe';
    els.foodTargetCallout.textContent = 'No waste ✓';
    els.foodBarRight.textContent = 'No waste';
    els.foodActionBadge.className = 'action-badge is-safe';
    els.foodActionBadge.textContent = 'No food needed';
    els.foodMetricTarget.textContent = 'Safe';
    els.foodMetricExact.textContent = `Current (${fmtNum(f.current, 1)}) is below ${fmtNum(f.target, 1)} cap threshold`;
  } else {
    els.foodTargetLine.style.left = `${f.targetPct}%`;
    els.foodTargetLine.className = 'bar-target-line';
    els.foodTargetCallout.style.left = `${clampCalloutPct(f.targetPct)}%`;
    els.foodTargetCallout.className = 'target-callout';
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
    const fDef = state.foods.find((x) => x.key === btn.dataset.food);
    if (fDef) {
      btn.textContent = `${fDef.label} (+${fmtNum(fDef.healPercent, 0)}%)`;
    }
    btn.classList.toggle('is-active', btn.dataset.food === state.selectedFoodKey);
  });

  const stepsHtml = [];
  if (h.isAlreadySafe && (f.isAlreadySafe || fd.unitsZeroWaste === 0)) {
    stepsHtml.push(
      `<li><strong>No spend needed until ${hhmm}.</strong> Both Health and Food stay below cap across all <strong>${timing.ticks} regen ticks</strong> (0 wasted).</li>`
    );
  } else {
    if (calc.foodToEat > 0) {
      stepsHtml.push(
        `<li>Eat <strong>${calc.foodToEat} × ${foodObj.label}</strong> (drops Food bar from <strong>${fmtNum(f.current, 1)}</strong> to <strong>${fmtNum(fd.afterZeroWaste, 1)}</strong>, restoring <strong>+${fmtNum(calc.hpRestoredByFood, 1)} HP</strong> total across fights).</li>`
      );
      stepsHtml.push(
        `<li>Burn a total of <strong>${fmtNum(calc.combinedHpToBurn, 1)} HP</strong> in battle (~<strong>${calc.combinedHits.expectedClicks} hits</strong> with ${fmtNum(p.armorPct, 0)}% armor &amp; ${fmtNum(p.dodgePct, 0)}% dodge) until your Health sits at <strong>≤ ${fmtNum(h.target, 1)} / ${fmtNum(h.max, 0)}</strong>.</li>`
      );
    } else if (!h.isAlreadySafe) {
      stepsHtml.push(
        `<li>Food bar is fine — no need to eat. Burn <strong>${fmtNum(h.exactToSpend, 1)} HP</strong> in battle (~<strong>${calc.directHits.expectedClicks} hits</strong>) down to <strong>≤ ${fmtNum(h.target, 1)} / ${fmtNum(h.max, 0)}</strong>.</li>`
      );
    }
    stepsHtml.push(
      `<li>When you return at <strong>${hhmm}</strong> (${timing.ticks} ticks later), you will wake up at <strong>${fmtNum(h.projectedIfEdged, 1)} / ${fmtNum(h.max, 0)} HP</strong> and <strong>${fmtNum(fd.projectedZeroWaste, 1)} / ${fmtNum(f.max, 0)} Food</strong>.</li>`
    );
  }

  els.planStepsList.innerHTML = stepsHtml.join('');
}

// === Event Wiring ===

// Top-right API dropdown toggle
function setApiDropdownOpen(open) {
  if (open) {
    if (els.themeDropdown && !els.themeDropdown.hidden) setThemeDropdownOpen(false);
    if (els.contactDropdown && !els.contactDropdown.hidden) setContactDropdownOpen(false);
    if (els.navFilterDropdown && !els.navFilterDropdown.hidden) setNavFilterDropdownOpen(false);
    if (els.notifDropdown && !els.notifDropdown.hidden) setNotifDropdownOpen(false);
  }
  els.apiDropdown.hidden = !open;
  els.apiMenuToggle.setAttribute('aria-expanded', String(open));
}

els.apiMenuToggle.addEventListener('click', (e) => {
  e.stopPropagation();
  setApiDropdownOpen(els.apiDropdown.hidden);
});

document.addEventListener('click', (e) => {
  if (!els.apiDropdown.hidden && !els.apiMenuWrap.contains(e.target)) {
    setApiDropdownOpen(false);
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !els.apiDropdown.hidden) {
    setApiDropdownOpen(false);
    els.apiMenuToggle.focus();
  }
});

// Token show/hide & clear
els.toggleTokenVisBtn.addEventListener('click', () => {
  const hidden = els.tokenInput.type === 'password';
  els.tokenInput.type = hidden ? 'text' : 'password';
  els.toggleTokenVisBtn.textContent = hidden ? 'Hide' : 'Show';
});

els.clearTokenBtn.addEventListener('click', () => {
  clearTimeout(keyDetectTimer);
  tokenLoadSeq += 1;
  lastVerifiedToken = '';
  els.tokenInput.value = '';
  els.rememberChk.checked = false;
  try {
    localStorage.removeItem(STORAGE_KEYS.token);
    localStorage.removeItem(STORAGE_KEYS.remember);
  } catch (_) {}
  updateApiModeUI();
  showApiKeyStatus('API key cleared. Switched to Public API.', 'info');
});

els.rememberChk.addEventListener('change', () => {
  try {
    if (els.rememberChk.checked) {
      localStorage.setItem(STORAGE_KEYS.remember, '1');
      if (els.tokenInput.value.trim()) {
        localStorage.setItem(STORAGE_KEYS.token, els.tokenInput.value.trim());
      }
    } else {
      localStorage.removeItem(STORAGE_KEYS.token);
      localStorage.removeItem(STORAGE_KEYS.remember);
    }
  } catch (_) {}
});

function setConnectionCollapsed(collapsed) {
  els.connectBody.hidden = collapsed;
  els.connectPanel.classList.toggle('is-collapsed', collapsed);
  els.playerStrip.setAttribute('aria-expanded', String(!collapsed));
  els.foldHintLabel.hidden = !collapsed;
  els.foldHintLabel.textContent = collapsed ? 'Switch ▾' : 'Hide ▴';
}

els.playerStrip.addEventListener('click', (e) => {
  if (e.target.closest('#btn-refresh-player')) return;
  setConnectionCollapsed(!els.connectBody.hidden);
});

els.playerStrip.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    setConnectionCollapsed(!els.connectBody.hidden);
  }
});

els.minimizeConnectBtn.addEventListener('click', () => setConnectionCollapsed(true));

// === Top-5 Autofill Dropdown Controller ===
function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function highlightMatch(username, query) {
  const safeName = escapeHtml(username);
  const q = (query || '').trim();
  if (!q) return safeName;
  const idx = username.toLowerCase().indexOf(q.toLowerCase());
  if (idx === -1) return safeName;
  const before = escapeHtml(username.slice(0, idx));
  const match = escapeHtml(username.slice(idx, idx + q.length));
  const after = escapeHtml(username.slice(idx + q.length));
  return `${before}<mark>${match}</mark>${after}`;
}

function closeAutofill() {
  autofill.open = false;
  els.autofillMenu.hidden = true;
  els.identifierInput.setAttribute('aria-expanded', 'false');
}

function renderAutofillMenu(sourceLabel = 'Top 5 closest players') {
  els.autofillSourceLabel.textContent = sourceLabel;
  if (!autofill.items.length) {
    els.autofillList.innerHTML = `<li class="autofill-empty">No matching players found.</li>`;
    autofill.open = true;
    els.autofillMenu.hidden = false;
    els.identifierInput.setAttribute('aria-expanded', 'true');
    return;
  }

  autofill.activeIndex = Math.min(Math.max(0, autofill.activeIndex), autofill.items.length - 1);
  els.autofillList.innerHTML = autofill.items
    .map((item, idx) => {
      const isAct = idx === autofill.activeIndex;
      const hint = isAct ? `<span class="autofill-enter-hint">Enter</span>` : '';
      const lvl = item.level ? `Lvl ${item.level}` : '';
      return `<li class="autofill-item${isAct ? ' is-active' : ''}" role="option" aria-selected="${isAct}" data-idx="${idx}">
        <span class="autofill-item-name">${highlightMatch(item.username, autofill.query)}</span>
        <span class="autofill-item-meta mono">${lvl}${hint}</span>
      </li>`;
    })
    .join('');

  autofill.open = true;
  els.autofillMenu.hidden = false;
  els.identifierInput.setAttribute('aria-expanded', 'true');
}

function applyAutofillSelection(item, { autoLoad = true } = {}) {
  if (!item) return;
  els.identifierInput.value = item.username;
  autofill.selectedUserId = item.isDemo ? null : item.id;
  autofill.selectedDemoPlayer = item.isDemo ? item : null;
  autofill.items = [];
  closeAutofill();
  if (autoLoad) {
    if (item.isDemo) {
      loadDemoPlayer(item);
    } else {
      handleLoadPlayer(null, { forcedIdentifier: item.id, displayHint: item.username });
    }
  }
}

function loadDemoPlayer(demo) {
  state.mode = 'demo';
  state.player = {
    userId: demo.id,
    username: demo.username,
    level: demo.level,
    hpCur: demo.hpCur,
    hpMax: demo.hpMax,
    hpRegen: demo.hpRegen,
    hpLevel: 5,
    foodCur: demo.foodCur,
    foodMax: demo.foodMax,
    foodRegen: demo.foodRegen,
    foodLevel: 4,
    armorPct: demo.armorPct,
    dodgePct: demo.dodgePct,
  };
  syncManualInputsFromPlayer();
  els.lastSyncLabel.textContent = `Demo profile: ${demo.username}`;
  showBanner(`Loaded offline demo stats for ${demo.username}.`, 'info');
  setConnectionCollapsed(true);
  renderAll();
}

async function triggerAutofillSearch(rawQuery) {
  const q = (rawQuery || '').trim();
  autofill.query = q;
  autofill.selectedUserId = null;
  autofill.selectedDemoPlayer = null;

  if (q.length < 2 || extractUserIdFromInput(q)) {
    autofill.items = [];
    closeAutofill();
    return;
  }

  const seq = ++autofill.reqSeq;
  const apiKey = els.tokenInput.value.trim();

  // Show lightweight searching indicator
  els.autofillSourceLabel.textContent = 'Searching WarEra…';
  els.autofillList.innerHTML = `<li class="autofill-empty">Looking up top 5 closest players…</li>`;
  els.autofillMenu.hidden = false;
  autofill.open = true;

  try {
    const matches = await searchPlayerSuggestions(q, apiKey, { limit: 5 });
    if (seq !== autofill.reqSeq) return;
    autofill.items = matches;
    autofill.activeIndex = 0;
    renderAutofillMenu('Top 5 closest players (WarEra live)');
  } catch (err) {
    if (seq !== autofill.reqSeq) return;
    // Offline/CORS fallback so autofill stays testable without network access
    if (err.code === 'NETWORK_ERROR') {
      const demoMatches = rankPlayerSuggestions(OFFLINE_DEMO_ROSTER, q, 5).map((d) => ({ ...d, isDemo: true }));
      autofill.items = demoMatches;
      autofill.activeIndex = 0;
      renderAutofillMenu('Top 5 closest (offline demo roster)');
    } else {
      autofill.items = [];
      closeAutofill();
    }
  }
}

els.identifierInput.addEventListener('input', () => {
  clearTimeout(autofill.timer);
  autofill.selectedUserId = null;
  autofill.selectedDemoPlayer = null;
  const val = els.identifierInput.value;
  if (val.trim().length < 2 || extractUserIdFromInput(val)) {
    autofill.items = [];
    closeAutofill();
    return;
  }
  autofill.timer = setTimeout(() => triggerAutofillSearch(val), 320);
});

els.identifierInput.addEventListener('keydown', (e) => {
  if (!autofill.open || !autofill.items.length) return;
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    autofill.activeIndex = (autofill.activeIndex + 1) % autofill.items.length;
    renderAutofillMenu(els.autofillSourceLabel.textContent);
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    autofill.activeIndex = (autofill.activeIndex - 1 + autofill.items.length) % autofill.items.length;
    renderAutofillMenu(els.autofillSourceLabel.textContent);
  } else if (e.key === 'Escape') {
    e.preventDefault();
    closeAutofill();
  } else if (e.key === 'Enter') {
    // Fill in the current top suggested (or arrow-highlighted) player and load it
    e.preventDefault();
    const picked = autofill.items[autofill.activeIndex] || autofill.items[0];
    applyAutofillSelection(picked, { autoLoad: true });
  }
});

els.autofillList.addEventListener('mousedown', (e) => {
  const li = e.target.closest('.autofill-item');
  if (!li) return;
  e.preventDefault(); // Prevent blur from closing before click resolves
  const idx = Number(li.dataset.idx);
  const picked = autofill.items[idx];
  applyAutofillSelection(picked, { autoLoad: true });
});

document.addEventListener('click', (e) => {
  if (!e.target.closest('.autocomplete-field')) {
    closeAutofill();
  }
});

// === Pinned & Recent Players Bar (max 3 pinned, max 3 unpinned recent) ===
const playerHistory = {
  pinned: [],
  recent: [],
};

function samePlayerEntry(a, b) {
  if (!a || !b) return false;
  if (a.userId && b.userId) return a.userId === b.userId;
  return (a.username || '').trim().toLowerCase() === (b.username || '').trim().toLowerCase();
}

function sanitizeHistoryList(raw, limit) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    const username = String(item?.username || '').trim();
    const userId = String(item?.userId || '').trim();
    if (!username && !userId) continue;
    const clean = { userId, username: username || userId };
    if (!out.some((x) => samePlayerEntry(x, clean))) {
      out.push(clean);
      if (out.length >= limit) break;
    }
  }
  return out;
}

function loadPlayerHistory() {
  try {
    const pinnedRaw = JSON.parse(localStorage.getItem(STORAGE_KEYS.pinnedPlayers) || '[]');
    const recentRaw = JSON.parse(localStorage.getItem(STORAGE_KEYS.recentPlayers) || '[]');
    playerHistory.pinned = sanitizeHistoryList(pinnedRaw, MAX_PINNED_PLAYERS);
    playerHistory.recent = sanitizeHistoryList(recentRaw, 8);
  } catch (_) {
    playerHistory.pinned = [];
    playerHistory.recent = [];
  }
}

function savePlayerHistory() {
  try {
    localStorage.setItem(STORAGE_KEYS.pinnedPlayers, JSON.stringify(playerHistory.pinned));
    localStorage.setItem(STORAGE_KEYS.recentPlayers, JSON.stringify(playerHistory.recent));
  } catch (_) {}
}

function recordUsedPlayer(userId, username) {
  const cleanName = String(username || '').trim();
  const cleanId = String(userId || '').trim();
  if (!cleanName && !cleanId) return;
  const entry = { userId: cleanId, username: cleanName || cleanId };

  // Keep matching pinned entry fresh
  playerHistory.pinned = playerHistory.pinned.map((p) => (samePlayerEntry(p, entry) ? entry : p));

  // Move to front of recent list
  playerHistory.recent = [entry, ...playerHistory.recent.filter((r) => !samePlayerEntry(r, entry))].slice(0, 8);
  savePlayerHistory();
  renderPlayerHistory();
}

function togglePinPlayer(entry) {
  const idx = playerHistory.pinned.findIndex((p) => samePlayerEntry(p, entry));
  if (idx >= 0) {
    const [removed] = playerHistory.pinned.splice(idx, 1);
    // Keep in recent list so unpinning moves it back to recents cleanly
    playerHistory.recent = [removed, ...playerHistory.recent.filter((r) => !samePlayerEntry(r, removed))].slice(0, 8);
  } else {
    if (playerHistory.pinned.length >= MAX_PINNED_PLAYERS) return;
    playerHistory.pinned.push({ userId: entry.userId || '', username: entry.username || entry.userId });
  }
  savePlayerHistory();
  renderPlayerHistory();
}

const PIN_ICON_SVG =
  '<svg width="11" height="11" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M9.828.722a.5.5 0 0 1 .354.146l4.95 4.95a.5.5 0 0 1 0 .707c-.48.48-1.072.588-1.503.588-.177 0-.335-.018-.46-.039l-3.134 3.134a6 6 0 0 1 .16 1.013c.046.702-.032 1.687-.72 2.375a.5.5 0 0 1-.707 0l-2.829-2.828-3.182 3.182c-.195.195-1.219.902-1.414.707s.512-1.22.707-1.414l3.182-3.182-2.828-2.829a.5.5 0 0 1 0-.707c.688-.688 1.673-.767 2.375-.72a6 6 0 0 1 1.013.16l3.134-3.133a3 3 0 0 1-.04-.461c0-.43.108-1.022.589-1.503a.5.5 0 0 1 .353-.146z"/></svg>';

function renderPlayerHistory() {
  if (!els.playerHistoryBar) return;
  const pinned = playerHistory.pinned.slice(0, MAX_PINNED_PLAYERS);
  const recents = playerHistory.recent
    .filter((r) => !pinned.some((p) => samePlayerEntry(p, r)))
    .slice(0, MAX_RECENT_PLAYERS);

  if (pinned.length === 0 && recents.length === 0) {
    els.playerHistoryBar.hidden = true;
    els.playerHistoryBar.innerHTML = '';
    return;
  }

  const currentEntry = state.mode === 'live' ? { userId: state.player.userId, username: state.player.username } : null;
  const pinsFull = pinned.length >= MAX_PINNED_PLAYERS;

  const chipHtml = (entry, isPinned) => {
    const isCurrent = currentEntry && samePlayerEntry(entry, currentEntry);
    const idAttr = escapeHtml(entry.userId || '');
    const nameAttr = escapeHtml(entry.username || '');
    const pinDisabled = !isPinned && pinsFull ? ' disabled' : '';
    const pinTitle = isPinned
      ? `Unpin ${entry.username}`
      : pinsFull
        ? `Max ${MAX_PINNED_PLAYERS} pinned players`
        : `Pin ${entry.username}`;

    return `
      <span class="player-chip${isPinned ? ' is-pinned' : ''}${isCurrent ? ' is-current' : ''}">
        <button type="button" class="player-chip-load" data-user-id="${idAttr}" data-username="${nameAttr}" title="Load ${nameAttr}">${nameAttr}</button>
        <button type="button" class="player-chip-pin" data-user-id="${idAttr}" data-username="${nameAttr}" title="${escapeHtml(pinTitle)}" aria-label="${escapeHtml(pinTitle)}"${pinDisabled}>${PIN_ICON_SVG}</button>
      </span>
    `;
  };

  const parts = [];
  if (pinned.length > 0) {
    parts.push('<span class="history-group-label">Pinned</span>');
    parts.push(pinned.map((p) => chipHtml(p, true)).join(''));
  }
  if (pinned.length > 0 && recents.length > 0) {
    parts.push('<span class="history-sep" aria-hidden="true"></span>');
  }
  if (recents.length > 0) {
    parts.push('<span class="history-group-label">Recent</span>');
    parts.push(recents.map((r) => chipHtml(r, false)).join(''));
  }

  els.playerHistoryBar.innerHTML = parts.join('');
  els.playerHistoryBar.hidden = false;
}

els.playerHistoryBar.addEventListener('click', (e) => {
  const pinBtn = e.target.closest('.player-chip-pin');
  if (pinBtn) {
    e.stopPropagation();
    togglePinPlayer({ userId: pinBtn.dataset.userId || '', username: pinBtn.dataset.username || '' });
    return;
  }
  const loadBtn = e.target.closest('.player-chip-load');
  if (loadBtn) {
    const id = loadBtn.dataset.userId || loadBtn.dataset.username || '';
    if (!id) return;
    els.identifierInput.value = loadBtn.dataset.username || id;
    autofill.selectedUserId = loadBtn.dataset.userId || null;
    autofill.selectedDemoPlayer = null;
    handleLoadPlayer(null, { forcedIdentifier: id });
  }
});

// === Site-Wide Private API Key Verification ===
let keyDetectTimer = null;
let lastVerifiedToken = '';
let tokenLoadSeq = 0;

function looksLikeApiToken(val) {
  const clean = (val || '').trim();
  return /^wae_[a-zA-Z0-9_-]{8,}$/i.test(clean) || clean.length >= 16;
}

function applyLoadedPlayerResult(result, apiKey, statusPrefix = 'Loaded live stats for', { showStatus = true } = {}) {
  const prevUserId = state.mode === 'live' ? state.player.userId : '';
  const nextUserId = result.player.userId || '';
  const switchedPlayer = Boolean(nextUserId && prevUserId && prevUserId !== nextUserId);

  state.mode = 'live';
  state.player = result.player;
  if (result.foods) state.foods = result.foods;
  state.lastFetchedAt = result.fetchedAt;
  if (result.dates?.nextRegenAt) {
    state.nextRegenAtMs = Date.parse(result.dates.nextRegenAt);
  }

  if (nextUserId && bhState.loadedUserId && bhState.loadedUserId !== nextUserId) {
    bhState.data = null;
    bhState.loadedUserId = '';
    bhState.notifiedKeys.clear();
    renderBountyHunter();
  }
  if (nextUserId && muhState.loadedUserId && muhState.loadedUserId !== nextUserId) {
    muhState.data = null;
    muhState.loadedUserId = '';
    muhState.notifiedKeys.clear();
    renderMuHelper();
  }
  if (switchedPlayer) {
    edgeNotifyState.firedKeys.full = '';
    edgeNotifyState.firedKeys.buff = '';
    clearNativeFiredKey('full');
    clearNativeFiredKey('buff');
    clearNativeFiredKey('bounty');
    clearNativeFiredKey('muhelper');
    saveEdgingNotifyPrefs();
  }
  updateNotifPermissionLabel();

  els.identifierInput.value = result.player.username;
  autofill.selectedUserId = result.player.userId;

  try {
    localStorage.setItem(STORAGE_KEYS.identifier, result.player.username);
  } catch (_) {}

  recordUsedPlayer(result.player.userId, result.player.username);

  syncManualInputsFromPlayer();
  els.lastSyncLabel.textContent = `Synced ${fmtHHMM(result.fetchedAt)} · ${apiKey ? 'Player API' : 'Public API'}`;
  els.refreshBtn.disabled = false;

  if (showStatus) {
    const multiNote =
      result.candidates && result.candidates.length > 1
        ? ` (matched "${result.player.username}" out of ${result.candidates.length} search results)`
        : '';
    showBanner(`${statusPrefix} ${result.player.username}${multiNote}.`, 'ok');
  }
  setConnectionCollapsed(true);
  renderAll();
}

async function verifyAndApplyApiKey(apiKey, { isInitialRestore = false } = {}) {
  const clean = (apiKey || '').trim();
  updateApiModeUI();

  if (!clean) {
    lastVerifiedToken = '';
    hideApiKeyStatus();
    return;
  }

  // Wait until token looks complete (wae_... or 16+ chars)
  if (!looksLikeApiToken(clean) || clean === lastVerifiedToken) return;
  lastVerifiedToken = clean;
  const seq = ++tokenLoadSeq;

  if (els.rememberChk.checked) {
    try {
      localStorage.setItem(STORAGE_KEYS.token, clean);
      localStorage.setItem(STORAGE_KEYS.remember, '1');
    } catch (_) {}
  }

  showApiKeyStatus('Verifying private API key…', 'info');

  try {
    const result = await verifyApiKey(clean);
    if (seq !== tokenLoadSeq) return;

    if (result.dates?.nextRegenAt) {
      state.nextRegenAtMs = Date.parse(result.dates.nextRegenAt);
    }
    updateApiModeUI();
    renderAll();
    showApiKeyStatus('Private API key active (200 req/min site-wide).', 'ok');

    if (isInitialRestore) {
      const existingId = els.identifierInput.value.trim();
      if (existingId || state.activeView === 'employees' || state.activeView === 'bounty' || state.activeView === 'muhelper') {
        handleLoadPlayer(null, { forcedIdentifier: existingId });
      }
    } else if (state.activeView === 'employees' && (!empState.data || empState.loadedApiKey !== clean)) {
      handleLoadPlayer(null, { forcedIdentifier: state.mode === 'live' ? state.player.userId : '' });
    } else if (state.activeView === 'bounty' && state.mode !== 'live') {
      handleLoadPlayer(null, { forcedIdentifier: '' });
    } else if (state.activeView === 'muhelper') {
      if (state.mode === 'live' && state.player.userId) {
        runMuHelperScan({ refreshPlayer: false, isManual: true });
      } else {
        handleLoadPlayer(null, { forcedIdentifier: '' });
      }
    }
  } catch (err) {
    if (seq !== tokenLoadSeq) return;
    lastVerifiedToken = '';
    showApiKeyStatus(
      err.message || 'Could not verify API key.',
      err.code === 'AUTH_ERROR' ? 'error' : 'info'
    );
  }
}

els.tokenInput.addEventListener('paste', (e) => {
  clearTimeout(keyDetectTimer);
  const rawPasted = e.clipboardData?.getData('text') ?? '';
  const cleanPasted = rawPasted.replace(/[\r\n]+/g, '').trim();
  if (cleanPasted && (els.tokenInput.type === 'password' || looksLikeApiToken(cleanPasted))) {
    // Replace any existing or browser-autofilled value instead of appending onto it
    e.preventDefault();
    els.tokenInput.value = cleanPasted;
    lastVerifiedToken = '';
    updateApiModeUI();
    keyDetectTimer = setTimeout(() => verifyAndApplyApiKey(cleanPasted), 30);
    return;
  }
  keyDetectTimer = setTimeout(() => verifyAndApplyApiKey(els.tokenInput.value), 60);
});

els.tokenInput.addEventListener('input', () => {
  clearTimeout(keyDetectTimer);
  const val = els.tokenInput.value;
  updateApiModeUI();
  if (!val.trim()) {
    lastVerifiedToken = '';
    hideApiKeyStatus();
    return;
  }
  keyDetectTimer = setTimeout(() => verifyAndApplyApiKey(val), 450);
});

// Load player globally across all player-based tools (Edging Calculator, Employee Manager, etc.)
async function handleLoadPlayer(e, opts = {}) {
  e?.preventDefault();
  e?.stopPropagation?.();

  // If user clicked Load / pressed Enter while autofill has a top match and no exact ID selected, use top match
  if (!opts.forcedIdentifier && autofill.open && autofill.items.length > 0 && !autofill.selectedUserId) {
    const top = autofill.items[autofill.activeIndex] || autofill.items[0];
    applyAutofillSelection(top, { autoLoad: true });
    return;
  }

  if (autofill.selectedDemoPlayer && !opts.forcedIdentifier && state.activeView === 'edging') {
    loadDemoPlayer(autofill.selectedDemoPlayer);
    return;
  }

  const rawInput = els.identifierInput.value.trim();
  const identifier = opts.forcedIdentifier !== undefined ? opts.forcedIdentifier : autofill.selectedUserId || rawInput;
  const apiKey = getActiveApiKey();

  if (!identifier && !apiKey) {
    setConnectionCollapsed(false);
    showBanner(
      state.activeView === 'employees'
        ? 'Enter a player username/ID above — or add your Player API key in the top-right API menu to load your account & equipped hammers.'
        : 'Enter a username, User ID, or profile URL to load live stats.',
      'error'
    );
    return;
  }

  closeAutofill();

  if (els.rememberChk.checked && apiKey) {
    try {
      localStorage.setItem(STORAGE_KEYS.token, apiKey);
      localStorage.setItem(STORAGE_KEYS.remember, '1');
    } catch (_) {}
  }

  els.loadBtn.disabled = true;
  els.refreshBtn.disabled = true;
  els.loadBtn.textContent = 'Loading…';
  hideBanner();

  try {
    if (state.activeView === 'employees' || (!identifier && apiKey)) {
      if (state.activeView === 'employees') {
        empState.loading = true;
        showBanner('Loading workforce, equipped hammers, managers, and companies…', 'info');
      }
      const data = await loadEmployeeManagerData(apiKey, {
        playerIdentifier: identifier,
        fallbackUserId: opts.forcedIdentifier !== undefined && state.mode === 'live' ? state.player.userId : '',
      });
      empState.data = data;
      empState.loadedUserId = data.ownerUser?.id || '';
      empState.loadedApiKey = apiKey;

      if (data.normalizedPlayer) {
        applyLoadedPlayerResult(
          {
            player: data.normalizedPlayer,
            foods: data.foods,
            fetchedAt: data.fetchedAt,
          },
          apiKey,
          'Loaded live stats for',
          { showStatus: state.activeView !== 'employees' && state.activeView !== 'bounty' && state.activeView !== 'muhelper' }
        );
      } else {
        setConnectionCollapsed(true);
        els.refreshBtn.disabled = false;
      }

      if (state.activeView === 'employees') {
        const spareCount = getCombinedInventoryTools().length;
        const modeNote = data.usingOwnToken
          ? `${data.equippedToolsCount} equipped ${data.equippedToolsCount === 1 ? 'hammer' : 'hammers'} + ${spareCount} spare inventory ${spareCount === 1 ? 'hammer' : 'hammers'}`
          : 'public roster (add your own Player API key to read equipped hammers & hidden traits)';
        showBanner(
          `Loaded ${data.employees.length} employees across ${data.companies.length} companies for ${data.ownerUser?.username || 'player'} (${modeNote}).`,
          'ok'
        );
      }
      renderEmployeeAnalysis();
      renderAll();
      if (state.activeView === 'bounty' && data.normalizedPlayer) {
        await runBountyScan({ refreshPlayer: false, isManual: true });
      } else if (state.activeView === 'muhelper' && data.normalizedPlayer) {
        await runMuHelperScan({ refreshPlayer: false, isManual: true });
      }
    } else {
      const result = await loadPlayerProfile(identifier, apiKey);
      applyLoadedPlayerResult(result, apiKey, 'Loaded live stats for', {
        showStatus: state.activeView !== 'bounty' && state.activeView !== 'muhelper',
      });
      if (state.activeView === 'bounty') {
        await runBountyScan({ refreshPlayer: false, isManual: true });
      } else if (state.activeView === 'muhelper') {
        await runMuHelperScan({ refreshPlayer: false, isManual: true });
      }
    }
  } catch (err) {
    if (err.code !== 'COOLDOWN' && err.code !== 'RATE_LIMITED') {
      setConnectionCollapsed(false);
    }
    showBanner(err.message || 'Failed to load player data.', 'error');
    if (state.mode === 'live' || empState.data) els.refreshBtn.disabled = false;
  } finally {
    empState.loading = false;
    els.loadBtn.disabled = false;
    els.loadBtn.textContent = 'Load';
  }
}

els.connectForm.addEventListener('submit', handleLoadPlayer);
els.refreshBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  const activeId =
    (state.mode === 'live' && state.player.userId) ||
    empState.data?.ownerUser?.id ||
    els.identifierInput.value.trim();
  handleLoadPlayer(e, { forcedIdentifier: activeId });
});

// Manual Stats Editor
els.toggleManualBtn.addEventListener('click', () => {
  const willShow = els.manualEditor.hidden;
  els.manualEditor.hidden = !willShow;
  els.toggleManualBtn.textContent = willShow ? 'Close Manual' : 'Manual';
});

function readManualInputs() {
  const hpMax = Math.max(10, Number(els.mHpMax.value) || 100);
  const foodMax = Math.max(1, Number(els.mFoodMax.value) || 8);
  state.player.hpMax = hpMax;
  state.player.hpCur = Math.min(hpMax, Math.max(0, Number(els.mHpCur.value) || 0));
  state.player.hpRegen = Math.max(0.1, Number(els.mHpRegen.value) || hpMax * 0.1);
  state.player.foodMax = foodMax;
  state.player.foodCur = Math.min(foodMax, Math.max(0, Number(els.mFoodCur.value) || 0));
  state.player.foodRegen = Math.max(0.05, Number(els.mFoodRegen.value) || foodMax * 0.1);
  state.player.armorPct = Math.min(90, Math.max(0, Number(els.mArmor.value) || 0));
  state.player.dodgePct = Math.min(90, Math.max(0, Number(els.mDodge.value) || 0));
  if (state.mode === 'demo') {
    state.mode = 'manual';
    els.lastSyncLabel.textContent = 'Mode: Manual stats';
  }
  renderAll();
}

[
  els.mHpCur,
  els.mHpMax,
  els.mHpRegen,
  els.mFoodCur,
  els.mFoodMax,
  els.mFoodRegen,
  els.mArmor,
  els.mDodge,
].forEach((inp) => inp.addEventListener('input', readManualInputs));

// Auto-update default 10% regen when user edits Max Health or Max Food manually
els.mHpMax.addEventListener('change', () => {
  const max = Math.max(10, Number(els.mHpMax.value) || 100);
  els.mHpRegen.value = fmtNum(max * 0.1, 2);
  readManualInputs();
});
els.mFoodMax.addEventListener('change', () => {
  const max = Math.max(1, Number(els.mFoodMax.value) || 8);
  els.mFoodRegen.value = fmtNum(max * 0.1, 2);
  readManualInputs();
});

// Hours Counter Controls
function setHoursAway(hrs) {
  state.timeInputMode = 'hours';
  state.hoursAway = Math.min(24, Math.max(0, Number(hrs) || 0));
  rearmEdgingTicksTarget();
  renderAll();
}

els.hoursInput.addEventListener('input', () => setHoursAway(els.hoursInput.value));
els.hoursSlider.addEventListener('input', () => setHoursAway(els.hoursSlider.value));
els.hoursMinusBtn.addEventListener('click', () => setHoursAway(Math.floor(state.hoursAway - 0.001)));
els.hoursPlusBtn.addEventListener('click', () => setHoursAway(Math.ceil(state.hoursAway + 0.001)));

els.presetBtns.forEach((btn) => {
  btn.addEventListener('click', () => setHoursAway(Number(btn.dataset.hours)));
});

// Clock <input type="time">
els.clockTimeInput.addEventListener('input', () => {
  const val = els.clockTimeInput.value;
  if (!val || !val.includes(':')) return;
  const [hStr, mStr] = val.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (Number.isFinite(h) && Number.isFinite(m)) {
    state.timeInputMode = 'clock';
    state.clockHour = h;
    state.clockMinute = m;
    rearmEdgingTicksTarget();
    renderAll();
  }
});

// Food selector for combined edging plan
els.foodTypeBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    state.selectedFoodKey = btn.dataset.food;
    renderAll();
  });
});

// === Custom Paintbrush Theme Engine (default: clean dark mode) ===
function parseHex(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex(r, g, b) {
  return (
    '#' +
    [r, g, b]
      .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0'))
      .join('')
  );
}

function mixRgb(a, b, t) {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

function relLuminance([r, g, b]) {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

function loadSavedTheme() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.customTheme);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        base: parseHex(parsed?.base) ? parsed.base.toLowerCase() : DEFAULT_THEME.base,
        accent: parseHex(parsed?.accent) ? parsed.accent.toLowerCase() : DEFAULT_THEME.accent,
      };
    }
  } catch (_) {}
  return { ...DEFAULT_THEME };
}

function applyCustomTheme(baseHex, accentHex, { persist = false } = {}) {
  const baseRgb = parseHex(baseHex) || parseHex(DEFAULT_THEME.base);
  const accentRgb = parseHex(accentHex) || parseHex(DEFAULT_THEME.accent);
  const cleanBase = toHex(...baseRgb);
  const cleanAccent = toHex(...accentRgb);

  const isDark = relLuminance(baseRgb) < 0.45;
  const root = document.documentElement;
  root.setAttribute('data-theme', isDark ? 'dark' : 'light');

  const white = [255, 255, 255];
  const black = [0, 0, 0];

  const surface = isDark ? mixRgb(baseRgb, white, 0.055) : mixRgb(baseRgb, white, 0.78);
  const surfaceElev = isDark ? mixRgb(baseRgb, white, 0.1) : mixRgb(baseRgb, white, 0.48);
  const surfaceInset = isDark ? mixRgb(baseRgb, black, 0.2) : mixRgb(baseRgb, black, 0.05);
  const border = isDark ? mixRgb(baseRgb, white, 0.12) : mixRgb(baseRgb, black, 0.11);
  const borderStrong = isDark ? mixRgb(baseRgb, white, 0.21) : mixRgb(baseRgb, black, 0.21);

  const accentHover = mixRgb(accentRgb, isDark ? black : black, 0.14);
  const accentText = isDark ? mixRgb(accentRgb, white, 0.22) : mixRgb(accentRgb, black, 0.16);
  const onAccent = relLuminance(accentRgb) < 0.54 ? '#ffffff' : '#141311';

  const setVar = (k, v) => root.style.setProperty(k, v);
  setVar('--bg', cleanBase);
  setVar('--topbar-bg', `rgba(${baseRgb[0]}, ${baseRgb[1]}, ${baseRgb[2]}, 0.94)`);
  setVar('--surface', toHex(...surface));
  setVar('--surface-elevated', toHex(...surfaceElev));
  setVar('--surface-inset', toHex(...surfaceInset));
  setVar('--border', toHex(...border));
  setVar('--border-strong', toHex(...borderStrong));
  setVar('--bar-track-bg', toHex(...surfaceInset));

  setVar('--accent', cleanAccent);
  setVar('--accent-hover', toHex(...accentHover));
  setVar('--accent-dim', `rgba(${accentRgb[0]}, ${accentRgb[1]}, ${accentRgb[2]}, ${isDark ? 0.15 : 0.11})`);
  setVar('--accent-border', `rgba(${accentRgb[0]}, ${accentRgb[1]}, ${accentRgb[2]}, 0.36)`);
  setVar('--accent-text', toHex(...accentText));
  setVar('--on-accent', onAccent);
  setVar('--clock-arc-normal', `rgba(${accentRgb[0]}, ${accentRgb[1]}, ${accentRgb[2]}, 0.56)`);

  // Keep browser tab favicon synced with the user's chosen accent color
  const faviconEl = document.getElementById('site-favicon');
  if (faviconEl) {
    const encAccent = encodeURIComponent(cleanAccent);
    faviconEl.href = `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Cdefs%3E%3CclipPath id='g'%3E%3Ccircle cx='32' cy='32' r='26'/%3E%3C/clipPath%3E%3C/defs%3E%3Ccircle cx='32' cy='32' r='26' fill='%234a5058'/%3E%3Cg clip-path='url(%23g)'%3E%3Ccircle cx='26' cy='24' r='21' fill='%23606872' opacity='.55'/%3E%3Cpath d='M12 18c4-3 9-2 11 2 1 3-1 6 1 9 2 3 5 4 4 9-1 4-4 8-7 9-3 0-5-4-4-8 0-3-3-5-5-8-2-4-2-9 0-13Z' fill='%238a929c'/%3E%3Cpath d='M32 11c5-1 11 1 14 5 2 3 1 7-2 9-2 1-4 1-5 3-1 3 3 5 3 9 0 5-3 10-7 11-3 1-6-2-6-6 0-4 2-7 1-10-1-3-4-4-4-8 0-5 2-11 6-13Z' fill='%238a929c'/%3E%3Cpath d='M48 16c5 3 8 9 8 15 0 4-2 8-4 11-2-3-3-7-2-11 1-4-2-6-3-9-1-3 0-5 1-6Z' fill='%23767e88'/%3E%3C/g%3E%3Ccircle cx='32' cy='32' r='26' fill='none' stroke='%239ca3af' stroke-width='1.8'/%3E%3Cpath d='M10 23C10 14 18 9 27 12C30 10 34 9 38 9.5C49.5 11 57 21 56.5 33C56 43 47 50 35 50C43 47.5 47.5 40.5 47.5 32.5C47.5 23 41 17 32.5 17.5C30 17.7 28 18.5 26.5 19.5C27.5 25.5 23.5 31 17 31.5C15.2 31.6 14.5 30.2 15.8 29.2L21 25.2L20.5 20.5L15.8 18.8L11.4 23.2C10.6 24 10 23.8 10 23Z' fill='${encAccent}' stroke='%23111315' stroke-width='2' stroke-linejoin='round' paint-order='stroke'/%3E%3Cpath d='M56.5 32C57.5 44.5 47.5 55.5 34 55.5C25.5 55.5 19 52 14.8 47.2L10.8 49.6L13 35.5L26.5 40.2L22.2 42.6C25.5 46.2 30 48.2 35.5 48C46 47.5 54 41 56.5 32Z' fill='%230b0d10' stroke='%23e5e7eb' stroke-opacity='.35' stroke-width='1.4' stroke-linejoin='round' paint-order='stroke'/%3E%3C/svg%3E`;
  }

  if (els.themeBaseInput) els.themeBaseInput.value = cleanBase;
  if (els.themeAccentInput) els.themeAccentInput.value = cleanAccent;
  if (els.themeBaseHex) els.themeBaseHex.textContent = cleanBase;
  if (els.themeAccentHex) els.themeAccentHex.textContent = cleanAccent;

  els.themeSwatches.forEach((btn) => {
    const group = btn.closest('[data-swatch-target]')?.dataset.swatchTarget;
    const color = (btn.dataset.color || '').toLowerCase();
    const active = group === 'base' ? color === cleanBase : color === cleanAccent;
    btn.classList.toggle('is-selected', active);
  });

  if (persist) {
    try {
      localStorage.setItem(STORAGE_KEYS.customTheme, JSON.stringify({ base: cleanBase, accent: cleanAccent }));
    } catch (_) {}
  }

  syncNativeTheme(cleanBase, isDark);
}

function setThemeDropdownOpen(open) {
  if (open) {
    if (!els.apiDropdown.hidden) setApiDropdownOpen(false);
    if (els.contactDropdown && !els.contactDropdown.hidden) setContactDropdownOpen(false);
    if (els.navFilterDropdown && !els.navFilterDropdown.hidden) setNavFilterDropdownOpen(false);
    if (els.notifDropdown && !els.notifDropdown.hidden) setNotifDropdownOpen(false);
  }
  els.themeDropdown.hidden = !open;
  els.themeToggleBtn.setAttribute('aria-expanded', String(open));
}

// === Top-Left Topbar Tool Filter (War / Eco categories & individual tools) ===
const navFilterState = {
  visible: {
    edging: true,
    bounty: true,
    muhelper: true,
    giveaways: true,
    employees: true,
  },
};

function setNavFilterDropdownOpen(open) {
  if (!els.navFilterDropdown || !els.navFilterBtn) return;
  if (open) {
    if (!els.apiDropdown.hidden) setApiDropdownOpen(false);
    if (!els.themeDropdown.hidden) setThemeDropdownOpen(false);
    if (els.contactDropdown && !els.contactDropdown.hidden) setContactDropdownOpen(false);
    if (els.notifDropdown && !els.notifDropdown.hidden) setNotifDropdownOpen(false);
  }
  els.navFilterDropdown.hidden = !open;
  els.navFilterBtn.setAttribute('aria-expanded', String(open));
}

function loadNavFilterPrefs() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEYS.visibleTabs) || 'null');
    if (raw && typeof raw === 'object') {
      for (const k of Object.keys(navFilterState.visible)) {
        if (k in raw) navFilterState.visible[k] = Boolean(raw[k]);
      }
    }
  } catch (_) {}
}

function saveNavFilterPrefs() {
  try {
    localStorage.setItem(STORAGE_KEYS.visibleTabs, JSON.stringify(navFilterState.visible));
  } catch (_) {}
}

function applyNavFilterUI() {
  const tabMap = {
    edging: els.tabEdging,
    bounty: els.tabBounty,
    muhelper: els.tabMuHelper,
    giveaways: els.tabGiveaways,
    employees: els.tabEmployees,
  };
  let anyHidden = false;
  for (const [key, tabEl] of Object.entries(tabMap)) {
    const show = Boolean(navFilterState.visible[key]);
    if (tabEl) tabEl.hidden = !show;
    if (!show) anyHidden = true;
  }

  els.navFilterToolChks.forEach((chk) => {
    const k = chk.dataset.filterTool;
    if (k in navFilterState.visible) chk.checked = Boolean(navFilterState.visible[k]);
  });

  els.navFilterCatChks.forEach((catChk) => {
    const cat = catChk.dataset.filterCat;
    const catTools = els.navFilterToolChks.filter((t) => t.dataset.toolCat === cat);
    const checkedCount = catTools.filter((t) => navFilterState.visible[t.dataset.filterTool]).length;
    catChk.checked = checkedCount === catTools.length && catTools.length > 0;
    catChk.indeterminate = checkedCount > 0 && checkedCount < catTools.length;
  });

  if (els.navFilterBtn) {
    els.navFilterBtn.classList.toggle('is-filtered', anyHidden);
  }
  if (typeof syncToolTabsOverflow === 'function') syncToolTabsOverflow();
}

if (els.navFilterBtn) {
  els.navFilterBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    setNavFilterDropdownOpen(els.navFilterDropdown.hidden);
  });
}

els.navFilterCatChks.forEach((catChk) => {
  catChk.addEventListener('change', () => {
    const cat = catChk.dataset.filterCat;
    const checked = catChk.checked;
    els.navFilterToolChks
      .filter((t) => t.dataset.toolCat === cat)
      .forEach((t) => {
        navFilterState.visible[t.dataset.filterTool] = checked;
      });
    saveNavFilterPrefs();
    applyNavFilterUI();
  });
});

els.navFilterToolChks.forEach((toolChk) => {
  toolChk.addEventListener('change', () => {
    const k = toolChk.dataset.filterTool;
    if (k in navFilterState.visible) {
      navFilterState.visible[k] = toolChk.checked;
      saveNavFilterPrefs();
      applyNavFilterUI();
    }
  });
});

if (els.navFilterAllBtn) {
  els.navFilterAllBtn.addEventListener('click', () => {
    for (const k of Object.keys(navFilterState.visible)) {
      navFilterState.visible[k] = true;
    }
    saveNavFilterPrefs();
    applyNavFilterUI();
  });
}

document.addEventListener('click', (e) => {
  if (els.navFilterDropdown && !els.navFilterDropdown.hidden && !els.navFilterWrap.contains(e.target)) {
    setNavFilterDropdownOpen(false);
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && els.navFilterDropdown && !els.navFilterDropdown.hidden) {
    setNavFilterDropdownOpen(false);
    els.navFilterBtn.focus();
  }
});

// === Contact / Bug & Suggestion Feedback Menu ===
let contactType = 'suggestion'; // 'suggestion' | 'bug'

function setContactDropdownOpen(open) {
  if (!els.contactDropdown || !els.contactToggleBtn) return;
  if (open) {
    if (!els.apiDropdown.hidden) setApiDropdownOpen(false);
    if (!els.themeDropdown.hidden) setThemeDropdownOpen(false);
    if (els.navFilterDropdown && !els.navFilterDropdown.hidden) setNavFilterDropdownOpen(false);
    if (els.notifDropdown && !els.notifDropdown.hidden) setNotifDropdownOpen(false);
    if (els.contactStatus) els.contactStatus.hidden = true;
  }
  els.contactDropdown.hidden = !open;
  els.contactToggleBtn.setAttribute('aria-expanded', String(open));
  if (open && els.contactMessageInput) {
    setTimeout(() => els.contactMessageInput.focus(), 10);
  }
}

function setContactType(nextType) {
  contactType = nextType === 'bug' ? 'bug' : 'suggestion';
  els.contactTypeBtns.forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.contactType === contactType);
  });
  if (els.contactMessageInput) {
    els.contactMessageInput.placeholder =
      contactType === 'bug'
        ? 'Describe what went wrong and how to reproduce it…'
        : 'Suggest a new WarEra tool or improvement…';
  }
  if (els.contactStatus) els.contactStatus.hidden = true;
}

if (els.contactToggleBtn) {
  els.contactToggleBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    setContactDropdownOpen(els.contactDropdown.hidden);
  });
}

els.contactTypeBtns.forEach((btn) => {
  btn.addEventListener('click', () => setContactType(btn.dataset.contactType));
});

document.addEventListener('click', (e) => {
  if (els.contactDropdown && !els.contactDropdown.hidden && !els.contactMenuWrap.contains(e.target)) {
    setContactDropdownOpen(false);
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && els.contactDropdown && !els.contactDropdown.hidden) {
    setContactDropdownOpen(false);
    els.contactToggleBtn.focus();
  }
});

if (els.contactForm) {
  els.contactForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const msg = (els.contactMessageInput?.value || '').trim();
    if (!msg) {
      if (els.contactStatus) {
        els.contactStatus.textContent = 'Enter a message before submitting.';
        els.contactStatus.className = 'status-banner contact-status is-error';
        els.contactStatus.hidden = false;
      }
      els.contactMessageInput?.focus();
      return;
    }

    const isBug = contactType === 'bug';
    const prefix = isBug ? '[Bug]' : '[Suggestion]';
    const firstLine = msg.split(/\r?\n/)[0].trim();
    const shortSummary = firstLine.length > 64 ? `${firstLine.slice(0, 61)}…` : firstLine;
    const title = `${prefix} ${shortSummary}`;
    const isDev = typeof window !== 'undefined' && /\/dev(\/|$)/.test(window.location.pathname || '');
    const toolLabel =
      state.activeView === 'edging'
        ? 'Edging Calculator'
        : state.activeView === 'giveaways'
          ? 'Giveaway Finder'
          : state.activeView === 'employees'
            ? 'Employee Manager'
            : state.activeView === 'bounty'
              ? 'Bounty Hunter'
              : state.activeView === 'muhelper'
                ? 'MU Helper'
                : 'Home';

    const body = [
      `### ${isBug ? 'Bug Report' : 'Suggestion'}`,
      msg,
      '',
      '---',
      `*Tool: ${toolLabel} · Build: ${isDev ? 'dev' : 'main'}*`,
    ].join('\n');

    const params = new URLSearchParams({
      labels: isBug ? 'bug' : 'enhancement',
      title,
      body,
    });
    const issueUrl = `https://github.com/PrinsWren/toolagen/issues/new?${params.toString()}`;
    if (!openNativeExternalUrl(issueUrl)) {
      window.open(issueUrl, '_blank', 'noopener,noreferrer');
    }

    els.contactMessageInput.value = '';
    if (els.contactStatus) els.contactStatus.hidden = true;
    setContactDropdownOpen(false);
  });
}

els.themeToggleBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  setThemeDropdownOpen(els.themeDropdown.hidden);
});

document.addEventListener('click', (e) => {
  if (!els.themeDropdown.hidden && !els.themeMenuWrap.contains(e.target)) {
    setThemeDropdownOpen(false);
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !els.themeDropdown.hidden) {
    setThemeDropdownOpen(false);
    els.themeToggleBtn.focus();
  }
});

els.themeBaseInput.addEventListener('input', () => {
  applyCustomTheme(els.themeBaseInput.value, els.themeAccentInput.value, { persist: true });
});

els.themeAccentInput.addEventListener('input', () => {
  applyCustomTheme(els.themeBaseInput.value, els.themeAccentInput.value, { persist: true });
});

els.themeSwatches.forEach((btn) => {
  btn.addEventListener('click', () => {
    const group = btn.closest('[data-swatch-target]')?.dataset.swatchTarget;
    const color = btn.dataset.color;
    if (!color) return;
    if (group === 'base') {
      applyCustomTheme(color, els.themeAccentInput.value, { persist: true });
    } else if (group === 'accent') {
      applyCustomTheme(els.themeBaseInput.value, color, { persist: true });
    }
  });
});

els.themeResetBtn.addEventListener('click', () => {
  try {
    localStorage.removeItem(STORAGE_KEYS.customTheme);
  } catch (_) {}
  applyCustomTheme(DEFAULT_THEME.base, DEFAULT_THEME.accent);
});

// === Tool Tabs, Global Player Bar Sync & Home Navigation ===
function syncGlobalPlayerPanelForView() {
  const view = state.activeView;
  const usesPlayer = PLAYER_TOOLS.has(view);
  els.connectPanel.hidden = !usesPlayer;
  if (!usesPlayer) {
    hideBanner();
    return;
  }

  const isEdging = view === 'edging';
  const isEmployees = view === 'employees';
  const isBounty = view === 'bounty';
  const isMuHelper = view === 'muhelper';
  els.toggleManualBtn.hidden = !isEdging;
  if (!isEdging) {
    els.manualEditor.hidden = true;
    els.toggleManualBtn.textContent = 'Manual';
  }
  if (els.playerMetaEdging) els.playerMetaEdging.hidden = !isEdging;
  if (els.playerMetaEmployees) els.playerMetaEmployees.hidden = !isEmployees;
  if (els.playerMetaBounty) els.playerMetaBounty.hidden = !isBounty;
  if (els.playerMetaMuHelper) els.playerMetaMuHelper.hidden = !isMuHelper;
  if (els.connectKeyHint) els.connectKeyHint.hidden = !Boolean(getActiveApiKey());
  if (state.mode !== 'live') {
    els.lastSyncLabel.textContent = isEdging
      ? state.mode === 'manual'
        ? 'Mode: Manual stats'
        : 'Demo stats'
      : 'Not loaded';
  }
  els.refreshBtn.disabled = !(state.mode === 'live' || Boolean(empState.data));
}

function setActiveToolTab(tabKey, { skipAutoCarry = false } = {}) {
  const view =
    tabKey === 'giveaways'
      ? 'giveaways'
      : tabKey === 'edging'
        ? 'edging'
        : tabKey === 'employees'
          ? 'employees'
          : tabKey === 'bounty'
            ? 'bounty'
            : tabKey === 'muhelper'
              ? 'muhelper'
              : 'home';
  state.activeView = view;
  els.tabEdging.classList.toggle('is-active', view === 'edging');
  els.tabGiveaways.classList.toggle('is-active', view === 'giveaways');
  els.tabEmployees.classList.toggle('is-active', view === 'employees');
  if (els.tabBounty) els.tabBounty.classList.toggle('is-active', view === 'bounty');
  if (els.tabMuHelper) els.tabMuHelper.classList.toggle('is-active', view === 'muhelper');
  const activeTabEl =
    view === 'edging'
      ? els.tabEdging
      : view === 'giveaways'
        ? els.tabGiveaways
        : view === 'employees'
          ? els.tabEmployees
          : view === 'bounty'
            ? els.tabBounty
            : view === 'muhelper'
              ? els.tabMuHelper
              : null;
  if (activeTabEl && !activeTabEl.hidden && activeTabEl.scrollIntoView) {
    activeTabEl.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
  }
  els.viewHome.hidden = view !== 'home';
  els.viewEdging.hidden = view !== 'edging';
  els.viewGiveaways.hidden = view !== 'giveaways';
  els.viewEmployees.hidden = view !== 'employees';
  if (els.viewBounty) els.viewBounty.hidden = view !== 'bounty';
  if (els.viewMuHelper) els.viewMuHelper.hidden = view !== 'muhelper';
  document.title =
    view === 'giveaways'
      ? 'Toolagen — Giveaway Finder'
      : view === 'edging'
        ? 'Toolagen — Edging Calculator'
        : view === 'employees'
          ? 'Toolagen — Employee Manager'
          : view === 'bounty'
            ? 'Toolagen — Bounty Hunter'
            : view === 'muhelper'
              ? 'Toolagen — MU Helper'
              : 'Toolagen';
  try {
    localStorage.setItem(STORAGE_KEYS.activeTab, view);
  } catch (_) {}

  if (typeof history !== 'undefined' && history.replaceState) {
    const targetHash = view === 'home' ? '' : `#${view}`;
    if (window.location.hash !== targetHash) {
      history.replaceState(null, '', targetHash || window.location.pathname + window.location.search);
    }
  }

  syncGlobalPlayerPanelForView();
  renderAll();

  // Carry the active global player seamlessly into Employee Manager, Bounty Hunter, or MU Helper
  if (!skipAutoCarry && view === 'employees' && !empState.loading) {
    const apiKey = getActiveApiKey();
    if (
      state.mode === 'live' &&
      state.player.userId &&
      (empState.loadedUserId !== state.player.userId || empState.loadedApiKey !== apiKey)
    ) {
      handleLoadPlayer(null, { forcedIdentifier: state.player.userId });
    } else if (state.mode !== 'live' && !empState.data && apiKey) {
      handleLoadPlayer(null, { forcedIdentifier: '' });
    } else if (!empState.data) {
      setConnectionCollapsed(false);
    }
  } else if (!skipAutoCarry && view === 'bounty' && !bhState.scanning) {
    const apiKey = getActiveApiKey();
    if (state.mode === 'live' && state.player.userId && bhState.loadedUserId !== state.player.userId) {
      runBountyScan({ refreshPlayer: false, isManual: true });
    } else if (state.mode !== 'live' && !bhState.data && apiKey) {
      handleLoadPlayer(null, { forcedIdentifier: '' });
    } else if (state.mode !== 'live' && !bhState.data) {
      setConnectionCollapsed(false);
    }
  } else if (!skipAutoCarry && view === 'muhelper' && !muhState.scanning) {
    const apiKey = getActiveApiKey();
    if (state.mode === 'live' && state.player.userId && apiKey && muhState.loadedUserId !== state.player.userId) {
      runMuHelperScan({ refreshPlayer: false, isManual: true });
    } else if (state.mode !== 'live' && !muhState.data && apiKey) {
      handleLoadPlayer(null, { forcedIdentifier: '' });
    } else if (state.mode !== 'live' && !muhState.data) {
      setConnectionCollapsed(false);
    }
  }
}

window.addEventListener('hashchange', () => {
  const hashTab = (window.location.hash || '').replace(/^#/, '').toLowerCase();
  const validTabs = new Set(['home', 'edging', 'bounty', 'muhelper', 'giveaways', 'employees']);
  const nextView = validTabs.has(hashTab) ? hashTab : 'home';
  if (nextView !== state.activeView) {
    setActiveToolTab(nextView);
  }
});

els.goHomeBtn.addEventListener('click', () => setActiveToolTab('home'));
els.tabEdging.addEventListener('click', () => setActiveToolTab('edging'));
els.tabGiveaways.addEventListener('click', () => setActiveToolTab('giveaways'));
els.tabEmployees.addEventListener('click', () => setActiveToolTab('employees'));
if (els.tabBounty) els.tabBounty.addEventListener('click', () => setActiveToolTab('bounty'));
if (els.tabMuHelper) els.tabMuHelper.addEventListener('click', () => setActiveToolTab('muhelper'));
els.homeToolCards.forEach((card) => {
  card.addEventListener('click', () => setActiveToolTab(card.dataset.openTool));
});

// Translate vertical mouse wheel + click-and-drag into horizontal scroll on the topbar tool tabs
const toolTabsNav = document.querySelector('.tool-tabs');
function syncToolTabsOverflow() {
  if (!toolTabsNav) return;
  toolTabsNav.classList.toggle('has-overflow', toolTabsNav.scrollWidth > toolTabsNav.clientWidth + 2);
}
if (toolTabsNav) {
  syncToolTabsOverflow();
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => syncToolTabsOverflow()).observe(toolTabsNav);
  } else {
    window.addEventListener('resize', syncToolTabsOverflow);
  }
  toolTabsNav.addEventListener(
    'wheel',
    (e) => {
      if (toolTabsNav.scrollWidth > toolTabsNav.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        toolTabsNav.scrollLeft += e.deltaY;
      }
    },
    { passive: false }
  );

  let tabsDragActive = false;
  let tabsDragged = false;
  let tabsStartX = 0;
  let tabsStartScrollLeft = 0;

  toolTabsNav.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch' || e.button !== 0) return;
    if (toolTabsNav.scrollWidth <= toolTabsNav.clientWidth) return;
    tabsDragActive = true;
    tabsDragged = false;
    tabsStartX = e.clientX;
    tabsStartScrollLeft = toolTabsNav.scrollLeft;
  });

  window.addEventListener('pointermove', (e) => {
    if (!tabsDragActive) return;
    const dx = e.clientX - tabsStartX;
    if (!tabsDragged && Math.abs(dx) >= 5) {
      tabsDragged = true;
      toolTabsNav.classList.add('is-dragging');
    }
    if (tabsDragged) {
      toolTabsNav.scrollLeft = tabsStartScrollLeft - dx;
    }
  });

  const endTabsDrag = () => {
    if (!tabsDragActive) return;
    tabsDragActive = false;
    toolTabsNav.classList.remove('is-dragging');
    if (tabsDragged) {
      setTimeout(() => {
        tabsDragged = false;
      }, 0);
    }
  };

  window.addEventListener('pointerup', endTabsDrag);
  window.addEventListener('pointercancel', endTabsDrag);

  toolTabsNav.addEventListener(
    'click',
    (e) => {
      if (tabsDragged) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    true
  );
}

// === Shared Browser Notification & Chime Helper ===
function playAlertChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = [659.25, 880]; // E5 -> A5 crisp pleasant chime
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.12);
      gain.gain.setValueAtTime(0.001, now + i * 0.12);
      gain.gain.exponentialRampToValueAtTime(0.14, now + i * 0.12 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.12 + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.12);
      osc.stop(now + i * 0.12 + 0.3);
    });
    setTimeout(() => ctx.close().catch(() => {}), 700);
  } catch (_) {}
}

async function ensureNotifPermission() {
  if (isAndroidApp()) {
    return (await requestAndroidNotificationPermission()) || 'default';
  }
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  if (Notification.permission === 'denied') return 'denied';
  try {
    return await Notification.requestPermission();
  } catch (_) {
    return Notification.permission || 'default';
  }
}

function updateNotifPermissionLabel() {
  const autoSyncActive = state.mode === 'live' && Boolean(state.player.userId) && (edgeNotifyState.full || edgeNotifyState.buff);
  let permState = 'unsupported';
  let labelText = 'In-tab alerts only';

  if (isAndroidApp()) {
    permState = getAndroidPermissionStatus() || 'default';
    labelText =
      permState === 'granted'
        ? 'Android alerts: allowed'
        : permState === 'denied'
          ? 'Android alerts: blocked'
          : 'Android alerts: prompt on enable';
    if (els.edgeNotifyPerm) {
      els.edgeNotifyPerm.textContent = `${labelText}${autoSyncActive ? ' · Background sync on' : ''}`;
    }
  } else if (typeof window !== 'undefined' && 'Notification' in window) {
    permState = Notification.permission;
    labelText =
      permState === 'granted'
        ? 'Browser alerts: allowed'
        : permState === 'denied'
          ? 'Browser alerts: blocked'
          : 'Browser alerts: prompt on enable';
    if (els.edgeNotifyPerm) {
      els.edgeNotifyPerm.textContent = `${labelText}${autoSyncActive ? ' · Auto-sync on' : ''}`;
    }
  } else if (els.edgeNotifyPerm) {
    els.edgeNotifyPerm.textContent = `In-tab alerts only${autoSyncActive ? ' · Auto-sync on' : ''}`;
  }

  if (els.notifDropdownPerm) {
    els.notifDropdownPerm.textContent = labelText;
  }
  if (els.notifEnableBtn) {
    els.notifEnableBtn.hidden = permState !== 'default';
  }
}

let unreadNotifs = [];
let dropdownSeenNotifs = [];

function loadUnreadNotifs() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEYS.unreadNotifs) || '[]');
    if (Array.isArray(raw)) {
      unreadNotifs = raw
        .filter((x) => x && typeof x === 'object' && x.title)
        .slice(-10);
    }
  } catch (_) {
    unreadNotifs = [];
  }
}

function saveUnreadNotifs() {
  try {
    localStorage.setItem(STORAGE_KEYS.unreadNotifs, JSON.stringify(unreadNotifs.slice(-10)));
  } catch (_) {}
}

function resolveNotifToolMeta(channel) {
  if (channel === 'bounty') return { tool: 'bounty', toolLabel: 'Bounty Hunter' };
  if (channel === 'muhelper') return { tool: 'muhelper', toolLabel: 'MU Helper' };
  return { tool: 'edging', toolLabel: 'Edging' };
}

function syncNotifBellState() {
  if (!els.notifToggleBtn) return;
  const unreadCount = unreadNotifs.length;
  els.notifToggleBtn.classList.toggle('has-unread', unreadCount > 0);
  if (els.notifBadgeCount) {
    els.notifBadgeCount.textContent = unreadCount > 9 ? '9+' : String(unreadCount);
    els.notifBadgeCount.hidden = unreadCount === 0;
  }
}

function recordFiredNotification({ title, body, tag = '', channel = 'edging' }) {
  const nowMs = Date.now();
  const { tool, toolLabel } = resolveNotifToolMeta(channel);
  const entry = {
    id: `${tag || channel}:${nowMs}`,
    tool,
    toolLabel,
    title: String(title || 'Toolagen alert'),
    body: String(body || ''),
    firedAtMs: nowMs,
  };
  const isDropdownOpen = Boolean(els.notifDropdown && !els.notifDropdown.hidden);
  if (isDropdownOpen) {
    dropdownSeenNotifs = [entry, ...dropdownSeenNotifs].slice(0, 10);
    renderNotificationsDropdown();
    return;
  }
  const dup = unreadNotifs.find(
    (n) => n.title === entry.title && n.body === entry.body && nowMs - (n.firedAtMs || 0) < 10_000
  );
  if (!dup) {
    unreadNotifs = [entry, ...unreadNotifs].slice(0, 10);
    saveUnreadNotifs();
  }
  syncNotifBellState();
}

function sendToolagenAlert({
  title,
  body,
  playSound = true,
  tag = 'toolagen-alert',
  channel = 'edging',
  url = '',
  markUnread = true,
}) {
  if (markUnread) {
    recordFiredNotification({ title, body, tag, channel });
  }
  if (isAndroidApp()) {
    sendNativeNotification({ title, body, channel, tag, url });
    return;
  }
  if (playSound) playAlertChime();
  if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
    try {
      const n = new Notification(title, { body, tag });
      n.onclick = () => {
        window.focus();
        n.close();
      };
    } catch (_) {}
  }
}

onAndroidPermissionChange(() => updateNotifPermissionLabel());

// === Edging Calculator Notifications Controller (Set-and-Forget) ===
const EDGE_AUTOSYNC_INTERVAL_MS = 5 * 60_000;
const EDGE_POST_TICK_DELAY_MS = 15_000;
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
};

function isPlayerBuffActive(p, nowMs = Date.now()) {
  if (!p || !p.hasBuff) return false;
  if (p.buffEndAtMs && p.buffEndAtMs <= nowMs) return false;
  return true;
}

function isPlayerDebuffActive(p, nowMs = Date.now()) {
  if (!p || !p.hasDebuff) return false;
  if (p.debuffEndAtMs && p.debuffEndAtMs <= nowMs) return false;
  return true;
}

function getProjectedPlayer(p, nowMs = Date.now()) {
  if (!p || state.mode !== 'live' || !state.lastFetchedAt || nowMs <= state.lastFetchedAt) {
    return p;
  }
  const elapsedTicks = countRegenTicks(state.lastFetchedAt, nowMs, state.nextRegenAtMs).ticks;
  if (elapsedTicks <= 0) return p;
  return {
    ...p,
    hpCur: Math.min(p.hpMax, p.hpCur + elapsedTicks * p.hpRegen),
    foodCur: Math.min(p.foodMax, p.foodCur + elapsedTicks * p.foodRegen),
  };
}

function loadEdgingNotifyPrefs() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEYS.edgingNotifyPrefs) || 'null');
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
        // Keep an active or recently-fired (<1h) target across reloads; auto-rearm if stale from an earlier day
        if (raw.ticksTargetMs > Date.now() - HOUR_MS) {
          edgeNotifyState.ticksTargetMs = raw.ticksTargetMs;
          edgeNotifyState.ticksArmedCount = Number(raw.ticksArmedCount) || 0;
        }
      }
    }
  } catch (_) {}
  if (els.chkEdgeNotifyFull) els.chkEdgeNotifyFull.checked = edgeNotifyState.full;
  if (els.chkEdgeNotifyBuff) els.chkEdgeNotifyBuff.checked = edgeNotifyState.buff;
  if (els.chkEdgeNotifyTicks) els.chkEdgeNotifyTicks.checked = edgeNotifyState.ticks;
  if (els.chkEdgeNotifySound) els.chkEdgeNotifySound.checked = edgeNotifyState.sound;
  updateNotifPermissionLabel();
}

function saveEdgingNotifyPrefs() {
  try {
    localStorage.setItem(
      STORAGE_KEYS.edgingNotifyPrefs,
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
  if (edgeAutoSyncInFlight || bhState.scanning) return;
  if (state.mode !== 'live' || !state.player.userId) return;
  if (!edgeNotifyState.full && !edgeNotifyState.buff) return;

  const rate = getRateState();
  if (rate.cooldownUntilMs && nowMs < rate.cooldownUntilMs) return;

  const lastFetch = state.lastFetchedAt || 0;
  const ageMs = nowMs - lastFetch;
  const tickJustPassed =
    lastFetch > 0 &&
    nowMs - EDGE_POST_TICK_DELAY_MS > lastFetch &&
    countRegenTicks(lastFetch, nowMs - EDGE_POST_TICK_DELAY_MS, state.nextRegenAtMs).ticks > 0;

  if (!force) {
    if (ageMs < EDGE_AUTOSYNC_INTERVAL_MS && !(tickJustPassed && nowMs - edgeLastAutoSyncAttemptMs >= 60_000)) {
      return;
    }
    if (nowMs - edgeLastAutoSyncAttemptMs < 60_000) return;
  } else if (ageMs < 2 * 60_000 || nowMs - edgeLastAutoSyncAttemptMs < 30_000) {
    return;
  }

  const targetUserId = state.player.userId;
  edgeAutoSyncInFlight = true;
  edgeLastAutoSyncAttemptMs = nowMs;
  try {
    const apiKey = getActiveApiKey();
    const fresh = await refreshPlayerStats(targetUserId, apiKey);
    if (fresh && state.mode === 'live' && state.player.userId === targetUserId) {
      state.player = fresh.player;
      state.lastFetchedAt = fresh.fetchedAt;
      syncManualInputsFromPlayer();
      els.lastSyncLabel.textContent = `Synced ${fmtHHMM(fresh.fetchedAt)} · ${apiKey ? 'Player API' : 'Public API'}`;
      els.sessionApiCounter.textContent = `Calls: ${getRateState().requestCountThisSession}`;
      renderAll();
      if (state.activeView === 'bounty') renderBountySummaryChips();
    }
  } catch (_) {
    // Silent background sync — never interrupt user UI on transient errors
  } finally {
    edgeAutoSyncInFlight = false;
  }
}

function mergeNativeFiredState() {
  const nativeFired = pullNativeFiredState();
  if (!nativeFired || typeof nativeFired !== 'object') return false;
  let changed = false;
  if (nativeFired.full && edgeNotifyState.firedKeys.full !== String(nativeFired.full)) {
    edgeNotifyState.firedKeys.full = String(nativeFired.full);
    recordFiredNotification({
      title: 'Edging alert triggered',
      body: 'Full / next tick overflow alert fired in background.',
      tag: `native-full-${nativeFired.full}`,
      channel: 'edging',
    });
    changed = true;
  }
  if (nativeFired.buff && edgeNotifyState.firedKeys.buff !== String(nativeFired.buff)) {
    edgeNotifyState.firedKeys.buff = String(nativeFired.buff);
    recordFiredNotification({
      title: 'Buffed last fill tick',
      body: 'Buffed last fill tick alert fired in background.',
      tag: `native-buff-${nativeFired.buff}`,
      channel: 'edging',
    });
    changed = true;
  }
  if (nativeFired.ticks && edgeNotifyState.firedKeys.ticks !== String(nativeFired.ticks)) {
    edgeNotifyState.firedKeys.ticks = String(nativeFired.ticks);
    recordFiredNotification({
      title: 'Away-time ticks reached',
      body: 'Scheduled away-time tick alert fired in background.',
      tag: `native-ticks-${nativeFired.ticks}`,
      channel: 'edging',
    });
    changed = true;
  }
  if (Array.isArray(nativeFired.bountyKeys)) {
    let addedBounty = 0;
    nativeFired.bountyKeys.forEach((k) => {
      if (k && !bhState.notifiedKeys.has(String(k))) {
        bhState.notifiedKeys.add(String(k));
        addedBounty += 1;
        changed = true;
      }
    });
    if (addedBounty > 0) {
      recordFiredNotification({
        title: addedBounty === 1 ? 'New Bounty Hunter alert' : `${addedBounty} new Bounty Hunter alerts`,
        body: 'An active MU contract or ordered bounty triggered while in background.',
        tag: `native-bounty-${Date.now()}`,
        channel: 'bounty',
      });
    }
  }
  if (Array.isArray(nativeFired.muHelpKeys)) {
    let addedMu = 0;
    nativeFired.muHelpKeys.forEach((k) => {
      if (k && !muhState.notifiedKeys.has(String(k))) {
        muhState.notifiedKeys.add(String(k));
        addedMu += 1;
        changed = true;
      }
    });
    if (addedMu > 0) {
      recordFiredNotification({
        title: addedMu === 1 ? 'New MU Help request' : `${addedMu} new MU Help requests`,
        body: 'A teammate posted a matching MU help request while in background.',
        tag: `native-muh-${Date.now()}`,
        channel: 'muhelper',
      });
    }
  }
  if (changed) saveEdgingNotifyPrefs();
  return changed;
}

onAndroidResume(() => {
  mergeNativeFiredState();
  updateNotifPermissionLabel();
  renderAll();
  maybeBackgroundSyncForEdgingAlerts(Date.now(), { force: true });
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    mergeNativeFiredState();
    maybeBackgroundSyncForEdgingAlerts(Date.now(), { force: true });
  }
});

const BUFF_TIGHT_WINDOW_MS = 5 * 60_000;

function computeBuffTightWindow(p, nowMs, nextTickMs) {
  if (!isPlayerBuffActive(p, nowMs) || !p?.buffEndAtMs || p.buffEndAtMs <= nowMs || !nextTickMs) {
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
  if (!els.edgeBuffWarning) return;
  if (state.mode === 'demo') {
    els.edgeBuffWarning.hidden = true;
    return;
  }
  const tight = computeBuffTightWindow(state.player, nowMs, timing?.nextTickMs);
  if (!tight) {
    els.edgeBuffWarning.hidden = true;
    return;
  }
  els.edgeBuffWarning.hidden = false;
  if (tight.alreadyPastLastTick) {
    els.edgeBuffWarning.innerHTML = `<strong>Tight buff window:</strong> Only <strong class="mono">${fmtCountdown(tight.marginMs)}</strong> left on your buff (ends <span class="mono">${fmtHHMM(tight.buffEndAtMs)}</span>) — dump hits fast!`;
  } else {
    els.edgeBuffWarning.innerHTML = `<strong>Tight buff window:</strong> Your buff ends <strong class="mono">${fmtCountdown(tight.marginMs)}</strong> after its last tick (<span class="mono">${fmtHHMM(tight.lastBuffTickMs)} → ${fmtHHMM(tight.buffEndAtMs)}</span>) — be ready to dump hits fast!`;
  }
}

function evaluateEdgingNotifications(nowMs, timing) {
  renderEdgingBuffWarning(nowMs, timing);
  if (!els.edgeNotifyFullEta) return;
  const p = state.player;
  const displayTicks = timing?.ticks ?? 0;
  if (els.edgeNotifyTicksLabel) {
    els.edgeNotifyTicksLabel.textContent = `${displayTicks} ${displayTicks === 1 ? 'tick' : 'ticks'}`;
  }

  // Never fire alerts for untouched Demo Commander stats on initial page load
  if (state.mode === 'demo') {
    const setDemoRow = (etaEl, armed) => {
      if (!etaEl) return;
      etaEl.textContent = armed ? 'Load player' : 'Off';
      etaEl.className = 'mono edge-notify-eta';
    };
    setDemoRow(els.edgeNotifyFullEta, edgeNotifyState.full);
    setDemoRow(els.edgeNotifyBuffEta, edgeNotifyState.buff);
    setDemoRow(els.edgeNotifyTicksEta, edgeNotifyState.ticks);
    if (els.edgeNotifyBuffWarn) els.edgeNotifyBuffWarn.hidden = true;
    return;
  }

  const uid = state.mode === 'live' && p.userId ? p.userId : 'manual';
  const projPlayer = getProjectedPlayer(p, nowMs);
  const ft = calculateFineTill(projPlayer, nowMs, state.nextRegenAtMs);
  let nextFullAlarmMs = 0;
  let nextBuffAlarmMs = 0;
  let nextBuffSessionKey = '';
  let nextTicksAlarmMs = 0;
  let nextTicksKey = '';

  // 1. Full / next tick overflows (fires once per fill cycle; auto-rearms once you spend HP & Food)
  const fullCycleKey = `${uid}:full`;
  if (!edgeNotifyState.full) {
    if (edgeNotifyState.firedKeys.full) {
      edgeNotifyState.firedKeys.full = '';
      saveEdgingNotifyPrefs();
    }
    els.edgeNotifyFullEta.textContent = 'Off';
    els.edgeNotifyFullEta.className = 'mono edge-notify-eta';
  } else if (ft.isAlreadyFull || (ft.fineTillMs && ft.fineTillMs - nowMs <= HOUR_MS)) {
    const isFullNow = ft.isAlreadyFull;
    els.edgeNotifyFullEta.textContent = isFullNow ? 'Full now (sent)' : `Next tick fills (${fmtHHMM(ft.fineTillMs)})`;
    els.edgeNotifyFullEta.className = 'mono edge-notify-eta is-fired';
    if (edgeNotifyState.firedKeys.full !== fullCycleKey) {
      edgeNotifyState.firedKeys.full = fullCycleKey;
      saveEdgingNotifyPrefs();
      sendToolagenAlert({
        title: isFullNow ? 'Toolagen — Bars Full!' : 'Toolagen — Next Tick Will Overflow',
        body: isFullNow
          ? `${p.username}: Health (${fmtNum(projPlayer.hpCur, 0)}/${fmtNum(projPlayer.hpMax, 0)}) or Food (${fmtNum(projPlayer.foodCur, 1)}/${fmtNum(projPlayer.foodMax, 0)}) is already full.`
          : `${p.username}: Next regen tick at ${fmtHHMM(ft.fineTillMs)} will cap your Health or Food. Spend now to avoid waste!`,
        playSound: edgeNotifyState.sound,
        tag: 'toolagen-edge-full',
      });
    }
  } else if (ft.fineTillMs) {
    if (edgeNotifyState.firedKeys.full === fullCycleKey) {
      edgeNotifyState.firedKeys.full = '';
      clearNativeFiredKey('full');
      saveEdgingNotifyPrefs();
    }
    const alertAtMs = ft.fineTillMs - HOUR_MS;
    nextFullAlarmMs = alertAtMs;
    els.edgeNotifyFullEta.textContent = `in ${fmtCountdownLong(alertAtMs - nowMs)}`;
    els.edgeNotifyFullEta.className = 'mono edge-notify-eta is-armed';
  } else {
    if (edgeNotifyState.firedKeys.full === fullCycleKey) {
      edgeNotifyState.firedKeys.full = '';
      clearNativeFiredKey('full');
      saveEdgingNotifyPrefs();
    }
    els.edgeNotifyFullEta.textContent = '—';
    els.edgeNotifyFullEta.className = 'mono edge-notify-eta';
  }

  // 2. While buffed: after last fill tick (fires strictly once per buff session; auto-arms again on next buff / next day)
  const buffActive = isPlayerBuffActive(p, nowMs);
  if (els.edgeNotifyBuffWarn) {
    els.edgeNotifyBuffWarn.hidden = true;
    els.edgeNotifyBuffWarn.textContent = '';
    els.edgeNotifyBuffWarn.className = 'mono edge-notify-subwarn';
  }
  if (!edgeNotifyState.buff) {
    if (edgeNotifyState.firedKeys.buff) {
      edgeNotifyState.firedKeys.buff = '';
      saveEdgingNotifyPrefs();
    }
    els.edgeNotifyBuffEta.textContent = 'Off';
    els.edgeNotifyBuffEta.className = 'mono edge-notify-eta';
  } else if (!buffActive) {
    els.edgeNotifyBuffEta.textContent = 'Waiting for buff';
    els.edgeNotifyBuffEta.className = 'mono edge-notify-eta';
  } else {
    const buffSessionKey = p.buffEndAtMs
      ? `${uid}:buff:${Math.floor(p.buffEndAtMs / 60_000)}`
      : `${uid}:buff:${new Date(nowMs).toISOString().slice(0, 10)}`;

    let targetMs = ft.isAlreadyFull ? nowMs : ft.fineTillMs || null;
    if (p.buffEndAtMs && p.buffEndAtMs > nowMs && timing?.nextTickMs) {
      const ticksBeforeBuffEnd = Math.floor((p.buffEndAtMs - timing.nextTickMs) / HOUR_MS);
      const lastBuffTickMs =
        ticksBeforeBuffEnd >= 0 ? timing.nextTickMs + ticksBeforeBuffEnd * HOUR_MS : 0;
      targetMs = targetMs ? Math.min(targetMs, lastBuffTickMs) : lastBuffTickMs;
    }

    const buffMarginAfterTargetMs =
      p.buffEndAtMs && targetMs ? p.buffEndAtMs - targetMs : p.buffEndAtMs ? p.buffEndAtMs - nowMs : null;
    const isTightBuffWindow =
      buffMarginAfterTargetMs !== null &&
      buffMarginAfterTargetMs >= 0 &&
      buffMarginAfterTargetMs < BUFF_TIGHT_WINDOW_MS;

    if (edgeNotifyState.firedKeys.buff === buffSessionKey) {
      els.edgeNotifyBuffEta.textContent = 'Sent (next buff armed)';
      els.edgeNotifyBuffEta.className = 'mono edge-notify-eta is-fired';
    } else if (!targetMs || targetMs <= nowMs) {
      edgeNotifyState.firedKeys.buff = buffSessionKey;
      saveEdgingNotifyPrefs();
      els.edgeNotifyBuffEta.textContent = 'Sent (next buff armed)';
      els.edgeNotifyBuffEta.className = 'mono edge-notify-eta is-fired';
      const remAfterFireMs = p.buffEndAtMs ? Math.max(0, p.buffEndAtMs - nowMs) : null;
      const fireTight = remAfterFireMs !== null && remAfterFireMs < BUFF_TIGHT_WINDOW_MS;
      sendToolagenAlert({
        title: fireTight ? 'Toolagen — Buffed Fill Tick (Be Fast!)' : 'Toolagen — Buffed Fill Tick Reached!',
        body: fireTight
          ? `${p.username}: Last fill tick landed — buff ends in ${fmtCountdown(remAfterFireMs)} (${fmtHHMM(p.buffEndAtMs)}), dump hits fast!`
          : `${p.username}: Your buff is active and your last fill tick has landed — dump hits now!`,
        playSound: edgeNotifyState.sound,
        tag: `toolagen-edge-buff-${buffSessionKey}`,
      });
    } else {
      els.edgeNotifyBuffEta.textContent = `in ${fmtCountdownLong(targetMs - nowMs)} (${fmtHHMM(targetMs)})`;
      els.edgeNotifyBuffEta.className = 'mono edge-notify-eta is-armed';
      if (isTightBuffWindow && els.edgeNotifyBuffWarn) {
        els.edgeNotifyBuffWarn.textContent = `${fmtCountdown(buffMarginAfterTargetMs)} left after tick`;
        els.edgeNotifyBuffWarn.className =
          buffMarginAfterTargetMs < 2 * 60_000
            ? 'mono edge-notify-subwarn is-urgent'
            : 'mono edge-notify-subwarn';
        els.edgeNotifyBuffWarn.hidden = false;
      }
      nextBuffAlarmMs = targetMs;
      nextBuffSessionKey = buffSessionKey;
    }
  }

  // 3. After X ticks have passed (linked to Away Time; fires once per armed window)
  if (!edgeNotifyState.ticks) {
    if (edgeNotifyState.firedKeys.ticks) {
      edgeNotifyState.firedKeys.ticks = '';
      saveEdgingNotifyPrefs();
    }
    els.edgeNotifyTicksEta.textContent = 'Off';
    els.edgeNotifyTicksEta.className = 'mono edge-notify-eta';
  } else {
    if (!edgeNotifyState.ticksTargetMs) rearmEdgingTicksTarget();
    const ticksKey = `${uid}:ticks:${Math.floor((edgeNotifyState.ticksTargetMs || nowMs) / 60_000)}`;
    const remMs = (edgeNotifyState.ticksTargetMs || nowMs) - nowMs;
    if (remMs <= 0) {
      els.edgeNotifyTicksEta.textContent = 'Time reached!';
      els.edgeNotifyTicksEta.className = 'mono edge-notify-eta is-fired';
      if (edgeNotifyState.firedKeys.ticks !== ticksKey) {
        edgeNotifyState.firedKeys.ticks = ticksKey;
        saveEdgingNotifyPrefs();
        sendToolagenAlert({
          title: `Toolagen — ${edgeNotifyState.ticksArmedCount} Ticks Passed!`,
          body: `${p.username}: Your ${edgeNotifyState.ticksArmedCount}-tick away window (${fmtHHMM(edgeNotifyState.ticksTargetMs)}) is complete.`,
          playSound: edgeNotifyState.sound,
          tag: `toolagen-edge-ticks-${ticksKey}`,
        });
      }
    } else {
      nextTicksAlarmMs = edgeNotifyState.ticksTargetMs || 0;
      nextTicksKey = ticksKey;
      els.edgeNotifyTicksEta.textContent = `in ${fmtCountdownLong(remMs)} (${fmtHHMM(edgeNotifyState.ticksTargetMs)})`;
      els.edgeNotifyTicksEta.className = 'mono edge-notify-eta is-armed';
    }
  }

  pushNativeAlertSnapshot({
    fullAlarmMs: nextFullAlarmMs,
    fullCycleKey,
    buffAlarmMs: nextBuffAlarmMs,
    buffSessionKey: nextBuffSessionKey,
    ticksAlarmMs: nextTicksAlarmMs,
    ticksKey: nextTicksKey,
    ticksArmedCount: edgeNotifyState.ticksArmedCount,
  });
}

function pushNativeAlertSnapshot(schedule = {}) {
  if (!isAndroidApp()) return;
  const isLive = state.mode === 'live' && Boolean(state.player.userId);
  syncNativeAlertConfig({
    userId: isLive ? state.player.userId : '',
    username: state.player.username || 'Player',
    apiKey: getActiveApiKey(),
    nextRegenAtMs: state.nextRegenAtMs || 0,
    edging: {
      full: edgeNotifyState.full,
      buff: edgeNotifyState.buff,
      ticks: edgeNotifyState.ticks,
      firedFull: edgeNotifyState.firedKeys.full || '',
      firedBuff: edgeNotifyState.firedKeys.buff || '',
      firedTicks: edgeNotifyState.firedKeys.ticks || '',
      fullAlarmMs: schedule.fullAlarmMs || 0,
      fullCycleKey: schedule.fullCycleKey || '',
      buffAlarmMs: schedule.buffAlarmMs || 0,
      buffSessionKey: schedule.buffSessionKey || '',
      ticksAlarmMs: schedule.ticksAlarmMs || 0,
      ticksKey: schedule.ticksKey || '',
      ticksArmedCount: schedule.ticksArmedCount || edgeNotifyState.ticksArmedCount || 0,
    },
    bounty: {
      enabled: Boolean(bhState.prefs.notify && isLive),
      contracts: Boolean(bhState.prefs.contracts),
      orders: Boolean(bhState.prefs.orders),
      upcoming: Boolean(bhState.prefs.upcoming),
      buffOnly: Boolean(bhState.prefs.buffOnly),
      readyOnly: Boolean(bhState.prefs.readyOnly),
      notifiedKeys: Array.from(bhState.notifiedKeys).slice(-60),
    },
    muHelper: {
      enabled: Boolean(muhState.prefs.notify && isLive && Boolean(getActiveApiKey())),
      reqBuffOnly: Boolean(muhState.prefs.reqBuffOnly),
      reqNotDebuffed: Boolean(muhState.prefs.reqNotDebuffed),
      selfBuffOnly: Boolean(muhState.prefs.selfBuffOnly),
      selfNotDebuffed: Boolean(muhState.prefs.selfNotDebuffed),
      notifiedKeys: Array.from(muhState.notifiedKeys).slice(-60),
    },
  });
}

[
  [els.chkEdgeNotifyFull, 'full'],
  [els.chkEdgeNotifyBuff, 'buff'],
  [els.chkEdgeNotifyTicks, 'ticks'],
  [els.chkEdgeNotifySound, 'sound'],
].forEach(([chk, key]) => {
  if (!chk) return;
  chk.addEventListener('change', async () => {
    edgeNotifyState[key] = chk.checked;
    if (key in edgeNotifyState.firedKeys) {
      edgeNotifyState.firedKeys[key] = '';
      clearNativeFiredKey(key);
    }
    if (key === 'ticks' && chk.checked) rearmEdgingTicksTarget();
    if (chk.checked && key !== 'sound') {
      await ensureNotifPermission();
    }
    updateNotifPermissionLabel();
    saveEdgingNotifyPrefs();
    renderAll();
  });
});

if (els.btnEdgeNotifyTest) {
  els.btnEdgeNotifyTest.addEventListener('click', async () => {
    await ensureNotifPermission();
    updateNotifPermissionLabel();
    sendToolagenAlert({
      title: 'Toolagen — Test Notification',
      body: 'Edging alerts are working! You will be notified when your armed tick or overflow triggers.',
      playSound: edgeNotifyState.sound,
      tag: 'toolagen-test',
    });
  });
}

// === Bounty Hunter Controller ===
const bhState = {
  data: null,
  scanning: false,
  loadedUserId: '',
  watching: false,
  watchTimer: null,
  nextScanAtMs: 0,
  notifiedKeys: new Set(),
  dismissedContracts: {},
  otherCollapsed: true,
  prefs: {
    contracts: true,
    orders: true,
    upcoming: true,
    buffOnly: false,
    readyOnly: true,
    notify: true,
    intervalSec: 120,
  },
};

function loadBountyPrefs() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEYS.bountyPrefs) || 'null');
    if (raw && typeof raw === 'object') {
      bhState.prefs = { ...bhState.prefs, ...raw };
    }
  } catch (_) {}
  try {
    const rawDismissed = JSON.parse(localStorage.getItem(STORAGE_KEYS.dismissedContracts) || 'null');
    const nowMs = Date.now();
    const cleaned = {};
    if (rawDismissed && typeof rawDismissed === 'object') {
      for (const [k, ts] of Object.entries(rawDismissed)) {
        if (nowMs - (Number(ts) || 0) <= 48 * 3600_000) cleaned[k] = Number(ts) || nowMs;
      }
    }
    bhState.dismissedContracts = cleaned;
  } catch (_) {
    bhState.dismissedContracts = {};
  }
  if (els.bhChkContracts) els.bhChkContracts.checked = bhState.prefs.contracts;
  if (els.bhChkOrders) els.bhChkOrders.checked = bhState.prefs.orders;
  if (els.bhChkUpcoming) els.bhChkUpcoming.checked = bhState.prefs.upcoming;
  if (els.bhChkBuffOnly) els.bhChkBuffOnly.checked = bhState.prefs.buffOnly;
  if (els.bhChkReadyOnly) els.bhChkReadyOnly.checked = bhState.prefs.readyOnly;
  if (els.bhChkNotify) els.bhChkNotify.checked = bhState.prefs.notify;
  if (els.bhNotifyConditions) {
    els.bhNotifyConditions.classList.toggle('is-muted', !bhState.prefs.notify);
  }
  if (els.bhIntervalSelect) els.bhIntervalSelect.value = String(bhState.prefs.intervalSec || 120);
}

function saveBountyPrefs() {
  try {
    localStorage.setItem(STORAGE_KEYS.bountyPrefs, JSON.stringify(bhState.prefs));
  } catch (_) {}
}

function dismissBountyContract(contractId) {
  if (!contractId) return;
  bhState.dismissedContracts[String(contractId)] = Date.now();
  try {
    localStorage.setItem(STORAGE_KEYS.dismissedContracts, JSON.stringify(bhState.dismissedContracts));
  } catch (_) {}
  renderBountyHunter();
}

function isPlayerAttackReady(p) {
  if (!p) return false;
  return (Number(p.hpCur) || 0) >= MIN_ATTACK_HP || (Number(p.foodCur) || 0) >= 1;
}

function isBountyLive(b, nowMs = Date.now()) {
  return !b?.effectiveAtMs || b.effectiveAtMs <= nowMs;
}

function getFilteredBountyMatches() {
  const data = bhState.data;
  if (!data) return [];
  const nowMs = Date.now();
  const list = [];
  if (bhState.prefs.contracts) {
    for (const c of data.muContracts) {
      if (c.contractId && bhState.dismissedContracts[c.contractId]) continue;
      list.push(c);
    }
  }
  if (bhState.prefs.orders) {
    for (const b of data.orderedBounties) {
      if (!bhState.prefs.upcoming && !isBountyLive(b, nowMs)) continue;
      list.push(b);
    }
  }
  return list;
}

function renderBountySummaryChips() {
  const p = state.player;
  const data = bhState.data;
  if (els.bhStatMu) els.bhStatMu.textContent = data?.muName || (p.muId ? `MU ${p.muId.slice(-4)}` : 'No MU');
  if (els.bhStatBuff) {
    const buffActive = isPlayerBuffActive(p);
    els.bhStatBuff.textContent = buffActive
      ? p.buffEndAtMs && p.buffEndAtMs > Date.now()
        ? `Active (${fmtCountdownLong(p.buffEndAtMs - Date.now())})`
        : 'Active'
      : 'Inactive';
  }
  if (els.bhStatReady) {
    const ready = isPlayerAttackReady(p);
    els.bhStatReady.textContent = ready
      ? `Yes (${fmtNum(p.hpCur, 0)} HP · ${fmtNum(p.foodCur, 1)} Food)`
      : `Low (${fmtNum(p.hpCur, 0)} HP · ${fmtNum(p.foodCur, 1)} Food)`;
  }
  if (els.bhStatMatches) {
    els.bhStatMatches.textContent = String(getFilteredBountyMatches().length);
  }
}

function renderBountyCard(item) {
  const nowMs = Date.now();
  const sideLabel = item.side === 'attacker' ? 'Attacker' : 'Defender';
  const regionPart = item.regionName ? ` · ${escapeHtml(item.regionName)}` : '';
  const roundPart = ` · Round ${item.roundNumber}`;

  if (item.kind === 'contract') {
    const dmgScopeLabel = item.carriedOver ? 'MU battle dmg' : 'MU round dmg';
    const progressPart =
      item.currentDamages != null && item.minimumDamage > 0
        ? ` · Progress: ${fmtNum(item.currentDamages, 0)} / ${fmtNum(item.minimumDamage, 0)} dmg`
        : item.roundMuDamages != null && item.minimumDamage > 0
          ? ` · Min dmg: ${fmtNum(item.minimumDamage, 0)} (${dmgScopeLabel}: ${fmtNum(item.roundMuDamages, 0)})`
          : ` · Min dmg: ${fmtNum(item.minimumDamage, 0)}`;
    const badgeHtml =
      item.verifiedActive === false
        ? '<span class="ga-badge is-keyword">Won Recently</span>'
        : '<span class="ga-badge is-embedded">MU Contract · Active</span>';
    const wonAgePart = item.effectiveAtMs ? `Won ${fmtRelativeAge(item.effectiveAtMs)}` : 'Won recently';
    const footerNote =
      item.verifiedActive === false
        ? `${wonAgePart} · Prior hits exist — verify fulfillment in-game`
        : item.carriedOver
          ? 'Active mercenary contract for your MU (carried over across rounds)'
          : 'Active mercenary contract for your MU';
    const dismissBtnHtml =
      item.verifiedActive === false && item.contractId
        ? `<button type="button" class="btn btn-ghost btn-sm bh-dismiss-contract-btn" data-contract-id="${escapeHtml(item.contractId)}" title="Hide this unverified contract if already completed">Dismiss</button>`
        : '';
    return `
      <div class="emp-rec-card">
        <div class="emp-rec-top">
          <div>
            <div class="emp-rec-title">${escapeHtml(item.attackerName)} vs ${escapeHtml(item.defenderName)} <span style="font-weight:400; color:var(--text-muted);">${regionPart}${roundPart}</span></div>
            <div class="emp-rec-sub">Fight for <strong>${escapeHtml(item.forCountryName)}</strong> (${sideLabel})${progressPart}</div>
          </div>
          <div class="ga-badges">
            ${badgeHtml}
            <span class="ga-badge mono">${fmtNum(item.perK, 3)} cc / 1k</span>
            <span class="ga-badge mono">${item.verifiedActive ? 'Pool' : 'Payout'} ${fmtNum(item.payout, 1)} cc</span>
          </div>
        </div>
        <div class="bh-card-actions">
          <span class="emp-rec-sub">${footerNote}</span>
          <div style="display:flex; align-items:center; gap:8px;">
            ${dismissBtnHtml}
            <a class="btn btn-primary ga-open-link" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">Open Battle ↗</a>
          </div>
        </div>
      </div>
    `;
  }

  const isLive = !item.effectiveAtMs || item.effectiveAtMs <= nowMs;
  const statusBadge = isLive
    ? '<span class="ga-badge is-embedded">Bounty Live</span>'
    : `<span class="ga-badge is-keyword">Live in ${fmtCountdownLong(item.effectiveAtMs - nowMs)} (${fmtHHMM(item.effectiveAtMs)})</span>`;
  const orderBadges = [
    item.hasMuOrder ? '<span class="ga-badge is-embedded">MU Order</span>' : '',
    item.hasCountryOrder ? '<span class="ga-badge">Country Order</span>' : '',
  ].join('');

  return `
    <div class="emp-rec-card">
      <div class="emp-rec-top">
        <div>
          <div class="emp-rec-title">${escapeHtml(item.attackerName)} vs ${escapeHtml(item.defenderName)} <span style="font-weight:400; color:var(--text-muted);">${regionPart}${roundPart}</span></div>
          <div class="emp-rec-sub">Bounty on <strong>${escapeHtml(item.forCountryName)}</strong> (${sideLabel}) · Pool remaining: ${fmtNum(item.moneyPool, 1)} / ${fmtNum(item.moneyPoolTotal, 1)} cc</div>
        </div>
        <div class="ga-badges">
          ${statusBadge}
          ${orderBadges}
          <span class="ga-badge mono">${fmtNum(item.perK, 3)} cc / 1k</span>
        </div>
      </div>
      <div class="bh-card-actions">
        <span class="emp-rec-sub">${isLive ? 'Bounty active now' : `Goes live at ${fmtHHMM(item.effectiveAtMs)}`}</span>
        <a class="btn btn-primary ga-open-link" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">Open Battle ↗</a>
      </div>
    </div>
  `;
}

function renderBountyHunter() {
  renderBountySummaryChips();
  const data = bhState.data;
  if (els.bhResetSeenBtn) {
    els.bhResetSeenBtn.hidden = bhState.notifiedKeys.size === 0;
  }

  if (!data) {
    if (els.bhEmptyPrompt) els.bhEmptyPrompt.hidden = false;
    if (els.bhMatchesPanel) els.bhMatchesPanel.hidden = true;
    if (els.bhOtherPanel) els.bhOtherPanel.hidden = true;
    return;
  }

  if (els.bhEmptyPrompt) els.bhEmptyPrompt.hidden = true;
  const matches = getFilteredBountyMatches();

  if (els.bhMatchesPanel) els.bhMatchesPanel.hidden = false;
  if (els.bhMatchesCount) {
    els.bhMatchesCount.textContent = `${matches.length} ${matches.length === 1 ? 'match' : 'matches'}`;
  }

  if (matches.length === 0) {
    els.bhMatchesList.innerHTML = `<div class="ga-empty-state"><p>No active MU contracts or bounties on your MU/Country ordered fights across ${data.activeBattlesCount} live battles.</p></div>`;
  } else {
    els.bhMatchesList.innerHTML = matches.map(renderBountyCard).join('');
  }

  const others = data.otherBounties.filter((b) => bhState.prefs.upcoming || isBountyLive(b));
  if (els.bhOtherPanel) els.bhOtherPanel.hidden = false;
  if (els.bhOtherCount) {
    els.bhOtherCount.textContent = `${others.length} ${others.length === 1 ? 'bounty' : 'bounties'}`;
  }
  if (others.length === 0) {
    els.bhOtherList.innerHTML = '<div class="ga-empty-state"><p>No other live bounties right now.</p></div>';
  } else {
    els.bhOtherList.innerHTML = others.map(renderBountyCard).join('');
  }
}

function updateBountyWatchStatusText() {
  if (!els.bhWatchStatus) return;
  if (!bhState.watching) {
    els.bhWatchStatus.textContent = bhState.data
      ? `Last scan ${fmtHHMM(bhState.data.fetchedAt)} · Watch Off`
      : 'Idle · Click Scan Now or turn Watch On';
    return;
  }
  const rem = Math.max(0, bhState.nextScanAtMs - Date.now());
  const gateNotes = [];
  if (bhState.prefs.buffOnly) gateNotes.push(isPlayerBuffActive(state.player) ? 'Buff ✓' : 'Waiting for buff');
  if (bhState.prefs.readyOnly) gateNotes.push(isPlayerAttackReady(state.player) ? 'HP/Food ✓' : 'Low HP/Food');
  const gateStr = gateNotes.length ? ` · ${gateNotes.join(', ')}` : '';
  els.bhWatchStatus.textContent = `Watching · Next scan in ${fmtCountdown(rem)}${gateStr}`;
}

async function runBountyScan({ refreshPlayer = false, isManual = false } = {}) {
  if (bhState.scanning) return;
  if (state.mode !== 'live' || !state.player.userId) {
    if (isManual) {
      setConnectionCollapsed(false);
      showBanner('Select and load a player above first so Bounty Hunter knows your MU, country, buff, and HP/Food.', 'error');
    }
    return;
  }

  bhState.scanning = true;
  if (els.bhScanBtn) {
    els.bhScanBtn.disabled = true;
    els.bhScanBtn.textContent = 'Scanning…';
  }

  try {
    const apiKey = getActiveApiKey();
    const data = await scanBountyHunterData(state.player, apiKey, { refreshPlayer });
    if (data.player) {
      state.player = data.player;
      state.lastFetchedAt = data.fetchedAt;
      syncManualInputsFromPlayer();
    }
    bhState.data = data;
    bhState.loadedUserId = state.player.userId;
    els.sessionApiCounter.textContent = `Calls: ${getRateState().requestCountThisSession}`;

    // Check notification gates & alert on any newly live MU contract or ordered bounty
    const matches = getFilteredBountyMatches().filter((m) => isBountyLive(m) && m.canNotify !== false);
    const buffOk = !bhState.prefs.buffOnly || isPlayerBuffActive(state.player);
    const readyOk = !bhState.prefs.readyOnly || isPlayerAttackReady(state.player);

    if (bhState.prefs.notify && buffOk && readyOk && matches.length > 0) {
      const freshLive = matches.filter((m) => !bhState.notifiedKeys.has(m.key));
      if (freshLive.length > 0) {
        freshLive.forEach((m) => bhState.notifiedKeys.add(m.key));
        const first = freshLive[0];
        const title =
          first.kind === 'contract'
            ? `MU Contract Live — ${first.attackerName} vs ${first.defenderName}`
            : `Bounty Live (${fmtNum(first.perK, 3)} cc/1k) — ${first.attackerName} vs ${first.defenderName}`;
        const body =
          freshLive.length > 1
            ? `${freshLive.length} live contracts/bounties match your orders! Click to open Toolagen.`
            : `${first.forCountryName} (${first.side}) · Pool ${fmtNum(first.moneyPool ?? first.payout, 1)} cc.`;
        sendToolagenAlert({
          title,
          body,
          playSound: true,
          tag: first.key,
          channel: 'bounty',
          url: first.url || '',
        });
      }
    }

    if (isManual) {
      const total = getFilteredBountyMatches().length;
      showBanner(
        `Scanned ${data.activeBattlesCount} active battles for ${state.player.username} (${data.muName}) — ${total} ${total === 1 ? 'match' : 'matches'} found.`,
        'ok'
      );
    }

    renderBountyHunter();
    updateBountyWatchStatusText();
    renderAll();
  } catch (err) {
    if (err.code === 'RATE_LIMITED' && bhState.watching) {
      setBountyWatching(false);
    }
    if (isManual || state.activeView === 'bounty') {
      showBanner(err.message || 'Failed to scan battles and bounties.', 'error');
    }
  } finally {
    bhState.scanning = false;
    if (els.bhScanBtn) {
      els.bhScanBtn.disabled = false;
      els.bhScanBtn.textContent = 'Scan Now';
    }
  }
}

function setBountyWatching(enabled) {
  bhState.watching = Boolean(enabled);
  if (bhState.watchTimer) {
    clearInterval(bhState.watchTimer);
    bhState.watchTimer = null;
  }
  if (els.bhWatchBtn) {
    els.bhWatchBtn.classList.toggle('is-watching', bhState.watching);
    els.bhWatchBtn.setAttribute('aria-pressed', String(bhState.watching));
    els.bhWatchBtn.textContent = bhState.watching ? 'Watch: On' : 'Watch: Off';
  }
  if (bhState.watching) {
    const intervalMs = Math.max(60, Number(bhState.prefs.intervalSec) || 120) * 1000;
    bhState.nextScanAtMs = Date.now() + intervalMs;
    bhState.watchTimer = setInterval(() => {
      bhState.nextScanAtMs = Date.now() + intervalMs;
      runBountyScan({ refreshPlayer: true, isManual: false });
    }, intervalMs);
    runBountyScan({ refreshPlayer: true, isManual: true });
  }
  updateBountyWatchStatusText();
  renderNotificationsDropdown();
}

if (els.bhScanBtn) {
  els.bhScanBtn.addEventListener('click', () => runBountyScan({ refreshPlayer: true, isManual: true }));
}
if (els.bhMatchesList) {
  els.bhMatchesList.addEventListener('click', (e) => {
    const btn = e.target.closest?.('.bh-dismiss-contract-btn');
    if (!btn) return;
    dismissBountyContract(btn.getAttribute('data-contract-id') || '');
  });
}
if (els.bhWatchBtn) {
  els.bhWatchBtn.addEventListener('click', async () => {
    if (!bhState.watching) {
      if (bhState.prefs.notify) await ensureNotifPermission();
      setBountyWatching(true);
    } else {
      setBountyWatching(false);
    }
  });
}
if (els.bhIntervalSelect) {
  els.bhIntervalSelect.addEventListener('change', () => {
    bhState.prefs.intervalSec = Number(els.bhIntervalSelect.value) || 120;
    saveBountyPrefs();
    if (bhState.watching) setBountyWatching(true);
  });
}

[
  [els.bhChkContracts, 'contracts'],
  [els.bhChkOrders, 'orders'],
  [els.bhChkUpcoming, 'upcoming'],
  [els.bhChkBuffOnly, 'buffOnly'],
  [els.bhChkReadyOnly, 'readyOnly'],
  [els.bhChkNotify, 'notify'],
].forEach(([chk, key]) => {
  if (!chk) return;
  chk.addEventListener('change', async () => {
    bhState.prefs[key] = chk.checked;
    if (key === 'notify' && chk.checked) await ensureNotifPermission();
    if (els.bhNotifyConditions) {
      els.bhNotifyConditions.classList.toggle('is-muted', !bhState.prefs.notify);
    }
    saveBountyPrefs();
    renderBountyHunter();
    updateBountyWatchStatusText();
    renderAll();
  });
});

if (els.bhTestAlertBtn) {
  els.bhTestAlertBtn.addEventListener('click', async () => {
    await ensureNotifPermission();
    sendToolagenAlert({
      title: 'Toolagen — Bounty Hunter Test Alert',
      body: 'Alerts are armed! You will be notified when an MU contract or ordered bounty goes live.',
      playSound: true,
      tag: 'toolagen-bh-test',
      channel: 'bounty',
    });
  });
}

if (els.bhResetSeenBtn) {
  els.bhResetSeenBtn.addEventListener('click', () => {
    bhState.notifiedKeys.clear();
    clearNativeFiredKey('bounty');
    renderBountyHunter();
    renderAll();
  });
}

if (els.bhOtherHeader) {
  const toggleOther = () => {
    bhState.otherCollapsed = !bhState.otherCollapsed;
    els.bhOtherPanel.classList.toggle('is-collapsed', bhState.otherCollapsed);
    els.bhBodyOther.hidden = bhState.otherCollapsed;
    els.bhOtherHeader.setAttribute('aria-expanded', String(!bhState.otherCollapsed));
    els.bhFoldOther.textContent = bhState.otherCollapsed ? 'Show ▾' : 'Hide ▴';
  };
  els.bhOtherHeader.addEventListener('click', toggleOther);
  els.bhOtherHeader.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggleOther();
    }
  });
}

// === MU Helper Controller ===
const muhState = {
  data: null,
  scanning: false,
  loadedUserId: '',
  watching: false,
  watchTimer: null,
  nextScanAtMs: 0,
  notifiedKeys: new Set(),
  prefs: {
    unhelpedOnly: true,
    reqBuffOnly: false,
    reqNotDebuffed: false,
    selfBuffOnly: false,
    selfNotDebuffed: false,
    notify: true,
    intervalSec: 120,
  },
};

function loadMuHelperPrefs() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEYS.muHelperPrefs) || 'null');
    if (raw && typeof raw === 'object') {
      muhState.prefs = { ...muhState.prefs, ...raw };
    }
  } catch (_) {}
  if (els.muhChkUnhelpedOnly) els.muhChkUnhelpedOnly.checked = muhState.prefs.unhelpedOnly;
  if (els.muhChkReqBuffed) els.muhChkReqBuffed.checked = muhState.prefs.reqBuffOnly;
  if (els.muhChkReqNotDebuffed) els.muhChkReqNotDebuffed.checked = muhState.prefs.reqNotDebuffed;
  if (els.muhChkSelfBuffed) els.muhChkSelfBuffed.checked = muhState.prefs.selfBuffOnly;
  if (els.muhChkSelfNotDebuffed) els.muhChkSelfNotDebuffed.checked = muhState.prefs.selfNotDebuffed;
  if (els.muhChkNotify) els.muhChkNotify.checked = muhState.prefs.notify;
  if (els.muhNotifyConditions) {
    els.muhNotifyConditions.classList.toggle('is-muted', !muhState.prefs.notify);
  }
  if (els.muhIntervalSelect) els.muhIntervalSelect.value = String(muhState.prefs.intervalSec || 120);
}

function saveMuHelperPrefs() {
  try {
    localStorage.setItem(STORAGE_KEYS.muHelperPrefs, JSON.stringify(muhState.prefs));
  } catch (_) {}
}

function isMuHelpRequesterBuffed(req, nowMs = Date.now()) {
  if (!req || !req.requesterHasBuff) return false;
  if (req.requesterBuffEndAtMs && req.requesterBuffEndAtMs <= nowMs) return false;
  return true;
}

function isMuHelpRequesterDebuffed(req, nowMs = Date.now()) {
  if (!req || !req.requesterHasDebuff) return false;
  if (req.requesterDebuffEndAtMs && req.requesterDebuffEndAtMs <= nowMs) return false;
  return true;
}

function getFilteredMuHelpRequests({ onlyUnhelped = muhState.prefs.unhelpedOnly } = {}) {
  const data = muhState.data;
  if (!data || !Array.isArray(data.requests)) return [];
  const nowMs = Date.now();
  return data.requests.filter((req) => {
    const expired = Boolean(req.isExpired || (req.expiresAtMs && req.expiresAtMs <= nowMs));
    const canHelpNow = req.canHelp && !expired;
    if (onlyUnhelped && !canHelpNow) return false;
    if (muhState.prefs.reqBuffOnly && !isMuHelpRequesterBuffed(req, nowMs)) return false;
    if (muhState.prefs.reqNotDebuffed && isMuHelpRequesterDebuffed(req, nowMs)) return false;
    return true;
  });
}

function renderMuHelperSummaryChips() {
  const p = state.player;
  const data = muhState.data;
  const nowMs = Date.now();
  if (els.muhStatMu) {
    els.muhStatMu.textContent = data?.muName || (p.muId ? `MU ${p.muId.slice(-4)}` : 'No MU');
  }
  if (els.muhStatBuff) {
    const buffActive = isPlayerBuffActive(p, nowMs);
    els.muhStatBuff.textContent = buffActive
      ? p.buffEndAtMs && p.buffEndAtMs > nowMs
        ? `Active (${fmtCountdownLong(p.buffEndAtMs - nowMs)})`
        : 'Active'
      : 'Inactive';
  }
  if (els.muhStatDebuff) {
    const debuffActive = isPlayerDebuffActive(p, nowMs);
    els.muhStatDebuff.textContent = debuffActive
      ? p.debuffEndAtMs && p.debuffEndAtMs > nowMs
        ? `Active (${fmtCountdownLong(p.debuffEndAtMs - nowMs)})`
        : 'Active'
      : 'None';
  }
  if (els.muhStatUnhelped) {
    const count = getFilteredMuHelpRequests({ onlyUnhelped: true }).length;
    els.muhStatUnhelped.textContent = String(count);
  }
}

function renderMuHelpCard(req) {
  const nowMs = Date.now();
  const expired = Boolean(req.isExpired || (req.expiresAtMs && req.expiresAtMs <= nowMs));
  const canHelpNow = req.canHelp && !expired;
  const buffed = isMuHelpRequesterBuffed(req, nowMs);
  const debuffed = isMuHelpRequesterDebuffed(req, nowMs);

  let statusBadge = '<span class="ga-badge">Active</span>';
  if (canHelpNow) {
    statusBadge = '<span class="ga-badge is-embedded">Needs your help</span>';
  } else if (req.isOwnRequest) {
    statusBadge = '<span class="ga-badge">Your request</span>';
  } else if (req.alreadyHelped) {
    statusBadge = '<span class="ga-badge is-embedded">Helped ✓</span>';
  } else if (req.isCompleted) {
    statusBadge = '<span class="ga-badge">Completed</span>';
  } else if (expired) {
    statusBadge = '<span class="ga-badge is-keyword">Expired</span>';
  }

  const buffBadge = buffed
    ? `<span class="ga-badge is-embedded">Buffed${req.requesterBuffEndAtMs && req.requesterBuffEndAtMs > nowMs ? ` · ${fmtCountdownLong(req.requesterBuffEndAtMs - nowMs)}` : ''}</span>`
    : '';
  const debuffBadge = debuffed
    ? `<span class="ga-badge is-danger">Debuffed${req.requesterDebuffEndAtMs && req.requesterDebuffEndAtMs > nowMs ? ` · ${fmtCountdownLong(req.requesterDebuffEndAtMs - nowMs)}` : ''}</span>`
    : '';

  const askFor = Math.max(1, req.askFor || 1);
  const received = Math.min(askFor, req.received || req.helpedCount || 0);
  const pct = Math.max(0, Math.min(100, (received / askFor) * 100));
  const lvlPart = req.requesterLevel ? ` · Lvl ${req.requesterLevel}` : '';
  const agePart = req.createdAtMs ? `Asked ${fmtRelativeAge(req.createdAtMs)}` : 'Active request';
  const leftPart =
    !expired && !req.isCompleted && req.expiresAtMs && req.expiresAtMs > nowMs
      ? ` · ${fmtCountdownLong(req.expiresAtMs - nowMs)} left`
      : '';

  return `
    <div class="emp-rec-card">
      <div class="emp-rec-top">
        <div>
          <div class="emp-rec-title">${escapeHtml(req.requesterName)}<span style="font-weight:400; color:var(--text-muted);">${lvlPart}</span></div>
          <div class="emp-rec-sub">${agePart}${leftPart}</div>
        </div>
        <div class="ga-badges">
          ${statusBadge}
          ${buffBadge}
          ${debuffBadge}
        </div>
      </div>
      <div class="muh-progress-row">
        <div class="muh-progress-track">
          <div class="muh-progress-fill" style="width:${pct}%"></div>
        </div>
        <span class="muh-progress-text mono">${received} / ${req.askFor || 0} helped</span>
      </div>
      <div class="bh-card-actions">
        <span class="emp-rec-sub">${canHelpNow ? 'Helps give +2 HP to teammate & +1 HP to you' : 'No action needed'}</span>
        <a class="btn ${canHelpNow ? 'btn-primary' : 'btn-ghost'} ga-open-link" href="${escapeHtml(req.url)}" target="_blank" rel="noopener noreferrer">Open MU ↗</a>
      </div>
    </div>
  `;
}

function renderMuHelper() {
  renderMuHelperSummaryChips();
  const data = muhState.data;
  if (els.muhResetSeenBtn) {
    els.muhResetSeenBtn.hidden = muhState.notifiedKeys.size === 0;
  }

  if (!data) {
    if (els.muhEmptyPrompt) els.muhEmptyPrompt.hidden = false;
    if (els.muhRequestsPanel) els.muhRequestsPanel.hidden = true;
    return;
  }

  if (els.muhEmptyPrompt) els.muhEmptyPrompt.hidden = true;
  if (els.muhRequestsPanel) els.muhRequestsPanel.hidden = false;

  if (els.muhOpenMuLink) {
    if (data.muId) {
      els.muhOpenMuLink.href = data.muUrl || `https://app.warera.io/mu/${data.muId}`;
      els.muhOpenMuLink.hidden = false;
    } else {
      els.muhOpenMuLink.hidden = true;
    }
  }

  const filtered = getFilteredMuHelpRequests();
  const unhelpedCount = getFilteredMuHelpRequests({ onlyUnhelped: true }).length;
  if (els.muhRequestsCount) {
    els.muhRequestsCount.textContent = muhState.prefs.unhelpedOnly
      ? `${unhelpedCount} need help`
      : `${filtered.length} ${filtered.length === 1 ? 'request' : 'requests'} · ${unhelpedCount} need help`;
  }

  if (!data.muId) {
    els.muhRequestsList.innerHTML =
      '<div class="ga-empty-state"><p>This player is not currently in a Military Unit (MU).</p></div>';
    return;
  }

  if (filtered.length === 0) {
    const hasFilter = muhState.prefs.reqBuffOnly || muhState.prefs.reqNotDebuffed;
    const totalUnhelpedRaw = data.requests.filter((r) => r.canHelp && (!r.expiresAtMs || r.expiresAtMs > Date.now())).length;
    els.muhRequestsList.innerHTML = `<div class="ga-empty-state"><p>${
      hasFilter && totalUnhelpedRaw > 0
        ? `No unhelped requests match your current requester filters (${totalUnhelpedRaw} other unhelped ${totalUnhelpedRaw === 1 ? 'request' : 'requests'} in ${escapeHtml(data.muName)}).`
        : `No unhelped MU help requests in ${escapeHtml(data.muName)} right now.`
    }</p></div>`;
    return;
  }

  els.muhRequestsList.innerHTML = filtered.map(renderMuHelpCard).join('');
}

function updateMuHelperWatchStatusText() {
  if (!els.muhWatchStatus) return;
  if (!muhState.watching) {
    els.muhWatchStatus.textContent = muhState.data
      ? `Last scan ${fmtHHMM(muhState.data.fetchedAt)} · Watch Off`
      : 'Idle · Click Scan Now or turn Watch On';
    return;
  }
  const rem = Math.max(0, muhState.nextScanAtMs - Date.now());
  const gateNotes = [];
  if (muhState.prefs.reqBuffOnly) gateNotes.push('Req buffed');
  if (muhState.prefs.reqNotDebuffed) gateNotes.push('Req not debuffed');
  if (muhState.prefs.selfBuffOnly) gateNotes.push(isPlayerBuffActive(state.player) ? 'Buff ✓' : 'Waiting for buff');
  if (muhState.prefs.selfNotDebuffed) gateNotes.push(!isPlayerDebuffActive(state.player) ? 'No debuff ✓' : 'Debuffed');
  const gateStr = gateNotes.length ? ` · ${gateNotes.join(', ')}` : '';
  els.muhWatchStatus.textContent = `Watching · Next scan in ${fmtCountdown(rem)}${gateStr}`;
}

async function runMuHelperScan({ refreshPlayer = false, isManual = false } = {}) {
  if (muhState.scanning) return;
  if (state.mode !== 'live' || !state.player.userId) {
    if (isManual) {
      setConnectionCollapsed(false);
      showBanner('Select and load a player above first so MU Helper knows your MU and buff/debuff status.', 'error');
    }
    return;
  }
  const apiKey = getActiveApiKey();
  if (!apiKey) {
    if (isManual || state.activeView === 'muhelper') {
      showBanner(
        'MU Helper requires your WarEra Private API key (open the top-right API menu) because WarEra authenticates MU help requests.',
        'error'
      );
    }
    return;
  }

  muhState.scanning = true;
  if (els.muhScanBtn) {
    els.muhScanBtn.disabled = true;
    els.muhScanBtn.textContent = 'Scanning…';
  }

  try {
    const data = await scanMuHelpRequests(state.player, apiKey, { refreshPlayer });
    if (data.player) {
      state.player = data.player;
      state.lastFetchedAt = data.fetchedAt;
      syncManualInputsFromPlayer();
    }
    muhState.data = data;
    muhState.loadedUserId = state.player.userId;
    els.sessionApiCounter.textContent = `Calls: ${getRateState().requestCountThisSession}`;

    // Notify on any newly discovered unhelped requests matching filters + self gates
    const matchingUnhelped = getFilteredMuHelpRequests({ onlyUnhelped: true });
    const nowMs = Date.now();
    const selfBuffOk = !muhState.prefs.selfBuffOnly || isPlayerBuffActive(state.player, nowMs);
    const selfNotDebuffedOk = !muhState.prefs.selfNotDebuffed || !isPlayerDebuffActive(state.player, nowMs);

    if (muhState.prefs.notify && selfBuffOk && selfNotDebuffedOk && matchingUnhelped.length > 0) {
      const fresh = matchingUnhelped.filter((r) => !muhState.notifiedKeys.has(r.key));
      if (fresh.length > 0) {
        fresh.forEach((r) => muhState.notifiedKeys.add(r.key));
        const first = fresh[0];
        const title =
          fresh.length === 1
            ? `MU Help Needed — ${first.requesterName}`
            : `${fresh.length} MU Help Requests Waiting`;
        const body =
          fresh.length === 1
            ? `${first.requesterName} asked for help in ${data.muName} (${first.received}/${first.askFor}). Open MU to help (+1 HP)!`
            : `${fresh.map((r) => r.requesterName).slice(0, 3).join(', ')}${fresh.length > 3 ? ` +${fresh.length - 3} more` : ''} in ${data.muName}.`;
        sendToolagenAlert({
          title,
          body,
          playSound: true,
          tag: first.key,
          channel: 'muhelper',
          url: data.muUrl || '',
        });
      }
    }

    if (isManual) {
      showBanner(
        `Scanned ${data.muName} — ${matchingUnhelped.length} unhelped ${matchingUnhelped.length === 1 ? 'request' : 'requests'} matching your filters.`,
        'ok'
      );
    }

    renderMuHelper();
    updateMuHelperWatchStatusText();
    renderAll();
  } catch (err) {
    if ((err.code === 'RATE_LIMITED' || err.code === 'AUTH_ERROR' || err.code === 'API_KEY_REQUIRED') && muhState.watching) {
      setMuHelperWatching(false);
    }
    if (isManual || state.activeView === 'muhelper') {
      showBanner(err.message || 'Failed to scan MU help requests.', 'error');
    }
  } finally {
    muhState.scanning = false;
    if (els.muhScanBtn) {
      els.muhScanBtn.disabled = false;
      els.muhScanBtn.textContent = 'Scan Now';
    }
  }
}

function setMuHelperWatching(enabled) {
  muhState.watching = Boolean(enabled);
  if (muhState.watchTimer) {
    clearInterval(muhState.watchTimer);
    muhState.watchTimer = null;
  }
  if (els.muhWatchBtn) {
    els.muhWatchBtn.classList.toggle('is-watching', muhState.watching);
    els.muhWatchBtn.setAttribute('aria-pressed', String(muhState.watching));
    els.muhWatchBtn.textContent = muhState.watching ? 'Watch: On' : 'Watch: Off';
  }
  if (muhState.watching) {
    const intervalMs = Math.max(60, Number(muhState.prefs.intervalSec) || 120) * 1000;
    muhState.nextScanAtMs = Date.now() + intervalMs;
    muhState.watchTimer = setInterval(() => {
      muhState.nextScanAtMs = Date.now() + intervalMs;
      runMuHelperScan({ refreshPlayer: true, isManual: false });
    }, intervalMs);
    runMuHelperScan({ refreshPlayer: true, isManual: true });
  }
  updateMuHelperWatchStatusText();
  renderNotificationsDropdown();
}

if (els.muhScanBtn) {
  els.muhScanBtn.addEventListener('click', () => runMuHelperScan({ refreshPlayer: true, isManual: true }));
}
if (els.muhWatchBtn) {
  els.muhWatchBtn.addEventListener('click', async () => {
    if (!muhState.watching) {
      if (muhState.prefs.notify) await ensureNotifPermission();
      setMuHelperWatching(true);
    } else {
      setMuHelperWatching(false);
    }
  });
}
if (els.muhIntervalSelect) {
  els.muhIntervalSelect.addEventListener('change', () => {
    muhState.prefs.intervalSec = Number(els.muhIntervalSelect.value) || 120;
    saveMuHelperPrefs();
    if (muhState.watching) setMuHelperWatching(true);
  });
}

[
  [els.muhChkUnhelpedOnly, 'unhelpedOnly'],
  [els.muhChkReqBuffed, 'reqBuffOnly'],
  [els.muhChkReqNotDebuffed, 'reqNotDebuffed'],
  [els.muhChkSelfBuffed, 'selfBuffOnly'],
  [els.muhChkSelfNotDebuffed, 'selfNotDebuffed'],
  [els.muhChkNotify, 'notify'],
].forEach(([chk, key]) => {
  if (!chk) return;
  chk.addEventListener('change', async () => {
    muhState.prefs[key] = chk.checked;
    if (key === 'notify' && chk.checked) await ensureNotifPermission();
    if (els.muhNotifyConditions) {
      els.muhNotifyConditions.classList.toggle('is-muted', !muhState.prefs.notify);
    }
    saveMuHelperPrefs();
    renderMuHelper();
    updateMuHelperWatchStatusText();
    renderAll();
  });
});

if (els.muhTestAlertBtn) {
  els.muhTestAlertBtn.addEventListener('click', async () => {
    await ensureNotifPermission();
    sendToolagenAlert({
      title: 'Toolagen — MU Helper Test Alert',
      body: 'Alerts are armed! You will be notified when an MU teammate posts a help request matching your filters.',
      playSound: true,
      tag: 'toolagen-muh-test',
      channel: 'muhelper',
    });
  });
}

if (els.muhResetSeenBtn) {
  els.muhResetSeenBtn.addEventListener('click', () => {
    muhState.notifiedKeys.clear();
    clearNativeFiredKey('muhelper');
    renderMuHelper();
    renderAll();
  });
}

// === Topbar Active Notifications Dropdown ===
function setNotifDropdownOpen(open) {
  if (!els.notifDropdown || !els.notifToggleBtn) return;
  if (open) {
    if (!els.apiDropdown.hidden) setApiDropdownOpen(false);
    if (!els.themeDropdown.hidden) setThemeDropdownOpen(false);
    if (els.contactDropdown && !els.contactDropdown.hidden) setContactDropdownOpen(false);
    if (els.navFilterDropdown && !els.navFilterDropdown.hidden) setNavFilterDropdownOpen(false);
    if (unreadNotifs.length > 0) {
      dropdownSeenNotifs = [...unreadNotifs, ...dropdownSeenNotifs].slice(0, 10);
      unreadNotifs = [];
      saveUnreadNotifs();
    }
    renderNotificationsDropdown();
  } else {
    dropdownSeenNotifs = [];
  }
  els.notifDropdown.hidden = !open;
  els.notifToggleBtn.setAttribute('aria-expanded', String(open));
  syncNotifBellState();
}

function getActiveNotificationsList() {
  const items = [];
  const nowMs = Date.now();
  const isLive = state.mode === 'live' && Boolean(state.player.userId);
  const onAndroid = isAndroidApp();

  if (edgeNotifyState.full) {
    const statusText = els.edgeNotifyFullEta?.textContent || 'Armed';
    const isFired = els.edgeNotifyFullEta?.classList.contains('is-fired');
    const isArmed = els.edgeNotifyFullEta?.classList.contains('is-armed');
    items.push({
      id: 'edge:full',
      tool: 'edging',
      toolLabel: 'Edging',
      title: 'Full / next tick overflows',
      meta: statusText,
      tone: isFired ? 'fired' : isArmed ? 'armed' : '',
      stopLabel: 'Off',
    });
  }

  if (edgeNotifyState.buff) {
    const baseStatus = els.edgeNotifyBuffEta?.textContent || 'Waiting for buff';
    const warnSub = els.edgeNotifyBuffWarn && !els.edgeNotifyBuffWarn.hidden ? els.edgeNotifyBuffWarn.textContent : '';
    const statusText = warnSub ? `${baseStatus} · ${warnSub}` : baseStatus;
    const isFired = els.edgeNotifyBuffEta?.classList.contains('is-fired') || Boolean(warnSub);
    const isArmed = els.edgeNotifyBuffEta?.classList.contains('is-armed');
    items.push({
      id: 'edge:buff',
      tool: 'edging',
      toolLabel: 'Edging',
      title: 'Buffed last fill tick',
      meta: statusText,
      tone: isFired ? 'fired' : isArmed ? 'armed' : '',
      stopLabel: 'Off',
    });
  }

  if (edgeNotifyState.ticks) {
    const ticksLbl = els.edgeNotifyTicksLabel?.textContent || `${edgeNotifyState.ticksArmedCount || 0} ticks`;
    const statusText = els.edgeNotifyTicksEta?.textContent || 'Armed';
    const isFired = els.edgeNotifyTicksEta?.classList.contains('is-fired');
    const isArmed = els.edgeNotifyTicksEta?.classList.contains('is-armed');
    items.push({
      id: 'edge:ticks',
      tool: 'edging',
      toolLabel: 'Edging',
      title: `After ${ticksLbl}`,
      meta: statusText,
      tone: isFired ? 'fired' : isArmed ? 'armed' : '',
      stopLabel: 'Off',
    });
  }

  const bountyActive = bhState.prefs.notify && (bhState.watching || (onAndroid && isLive));
  if (bountyActive) {
    const targets = [];
    if (bhState.prefs.contracts) targets.push('MU contracts');
    if (bhState.prefs.orders) targets.push('Ordered bounties');
    const gates = [];
    if (bhState.prefs.buffOnly) gates.push('Buffed');
    if (bhState.prefs.readyOnly) gates.push('HP/Food ready');
    const timingStr = bhState.watching
      ? `Next scan in ${fmtCountdown(Math.max(0, bhState.nextScanAtMs - nowMs))}`
      : 'Background sync (15m)';
    items.push({
      id: 'bounty:watch',
      tool: 'bounty',
      toolLabel: 'Bounty Hunter',
      title: targets.length ? targets.join(' & ') : 'Bounty alerts',
      meta: `${timingStr}${gates.length ? ` · ${gates.join(', ')}` : ''}`,
      tone: 'armed',
      stopLabel: bhState.watching ? 'Stop' : 'Off',
    });
  }

  const muHelperActive =
    muhState.prefs.notify && (muhState.watching || (onAndroid && isLive && Boolean(getActiveApiKey())));
  if (muHelperActive) {
    const filters = [];
    if (muhState.prefs.reqBuffOnly) filters.push('Req buffed');
    if (muhState.prefs.reqNotDebuffed) filters.push('Req not debuffed');
    if (muhState.prefs.selfBuffOnly) filters.push('I am buffed');
    if (muhState.prefs.selfNotDebuffed) filters.push('I am not debuffed');
    const timingStr = muhState.watching
      ? `Next scan in ${fmtCountdown(Math.max(0, muhState.nextScanAtMs - nowMs))}`
      : 'Background sync (15m)';
    const unhelpedCount = muhState.data ? getFilteredMuHelpRequests({ onlyUnhelped: true }).length : null;
    const countStr = unhelpedCount != null ? ` · ${unhelpedCount} waiting` : '';
    items.push({
      id: 'muhelper:watch',
      tool: 'muhelper',
      toolLabel: 'MU Helper',
      title: muhState.data?.muName ? `${muhState.data.muName} help requests` : 'MU help requests',
      meta: `${timingStr}${countStr}${filters.length ? ` · ${filters.join(', ')}` : ''}`,
      tone: unhelpedCount && unhelpedCount > 0 ? 'fired' : 'armed',
      stopLabel: muhState.watching ? 'Stop' : 'Off',
    });
  }

  return items;
}

function renderNotificationsDropdown() {
  if (!els.notifToggleBtn || !els.notifDropdownList) return;
  const items = getActiveNotificationsList();
  const count = items.length;

  syncNotifBellState();
  if (els.notifDropdownCount) {
    els.notifDropdownCount.textContent = `${count} active`;
  }

  const triggeredHtml = dropdownSeenNotifs
    .map((n) => {
      const timeStr = n.firedAtMs ? fmtHHMM(n.firedAtMs) : '';
      return `
        <div class="notif-item is-new">
          <button type="button" class="notif-item-main" data-notif-jump="${escapeHtml(n.tool)}">
            <span class="notif-item-head">
              <span class="notif-item-tool">${escapeHtml(n.toolLabel)}</span>
              <span class="notif-new-pill">New${timeStr ? ` · ${escapeHtml(timeStr)}` : ''}</span>
            </span>
            <span class="notif-item-title">${escapeHtml(n.title)}</span>
            ${n.body ? `<span class="notif-item-meta">${escapeHtml(n.body)}</span>` : ''}
          </button>
        </div>
      `;
    })
    .join('');

  if (count === 0 && !triggeredHtml) {
    els.notifDropdownList.innerHTML = `
      <div class="notif-empty">
        <div>No active notifications right now.</div>
        <div class="notif-quick-links">
          <button type="button" class="btn btn-ghost notif-quick-btn" data-notif-jump="edging">Edging</button>
          <button type="button" class="btn btn-ghost notif-quick-btn" data-notif-jump="bounty">Bounty Hunter</button>
          <button type="button" class="btn btn-ghost notif-quick-btn" data-notif-jump="muhelper">MU Helper</button>
        </div>
      </div>
    `;
    return;
  }

  const activeHtml = items
    .map((item) => {
      const toneClass = item.tone === 'fired' ? ' is-fired' : item.tone === 'armed' ? ' is-armed' : '';
      return `
        <div class="notif-item">
          <button type="button" class="notif-item-main" data-notif-jump="${escapeHtml(item.tool)}">
            <span class="notif-item-head">
              <span class="notif-item-tool">${escapeHtml(item.toolLabel)}</span>
            </span>
            <span class="notif-item-title">${escapeHtml(item.title)}</span>
            <span class="notif-item-meta mono${toneClass}">${escapeHtml(item.meta)}</span>
          </button>
          <button type="button" class="notif-item-stop" data-notif-stop="${escapeHtml(item.id)}" aria-label="Disable ${escapeHtml(item.title)}" title="Disable">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18"/>
              <line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>
      `;
    })
    .join('');

  els.notifDropdownList.innerHTML = `${triggeredHtml}${activeHtml}`;
}

if (els.notifToggleBtn) {
  els.notifToggleBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    setNotifDropdownOpen(els.notifDropdown.hidden);
  });
}

if (els.notifEnableBtn) {
  els.notifEnableBtn.addEventListener('click', async () => {
    await ensureNotifPermission();
    updateNotifPermissionLabel();
  });
}

if (els.notifDropdownList) {
  els.notifDropdownList.addEventListener('click', (e) => {
    const stopBtn = e.target.closest('[data-notif-stop]');
    if (stopBtn) {
      e.stopPropagation();
      const id = stopBtn.dataset.notifStop || '';
      if (id === 'edge:full') {
        edgeNotifyState.full = false;
        edgeNotifyState.firedKeys.full = '';
        if (els.chkEdgeNotifyFull) els.chkEdgeNotifyFull.checked = false;
        clearNativeFiredKey('full');
        saveEdgingNotifyPrefs();
        updateNotifPermissionLabel();
        renderAll();
      } else if (id === 'edge:buff') {
        edgeNotifyState.buff = false;
        edgeNotifyState.firedKeys.buff = '';
        if (els.chkEdgeNotifyBuff) els.chkEdgeNotifyBuff.checked = false;
        clearNativeFiredKey('buff');
        saveEdgingNotifyPrefs();
        updateNotifPermissionLabel();
        renderAll();
      } else if (id === 'edge:ticks') {
        edgeNotifyState.ticks = false;
        edgeNotifyState.firedKeys.ticks = '';
        if (els.chkEdgeNotifyTicks) els.chkEdgeNotifyTicks.checked = false;
        clearNativeFiredKey('ticks');
        saveEdgingNotifyPrefs();
        updateNotifPermissionLabel();
        renderAll();
      } else if (id === 'bounty:watch') {
        if (bhState.watching) {
          setBountyWatching(false);
        } else {
          bhState.prefs.notify = false;
          if (els.bhChkNotify) els.bhChkNotify.checked = false;
          if (els.bhNotifyConditions) els.bhNotifyConditions.classList.add('is-muted');
          saveBountyPrefs();
          renderAll();
        }
      } else if (id === 'muhelper:watch') {
        if (muhState.watching) {
          setMuHelperWatching(false);
        } else {
          muhState.prefs.notify = false;
          if (els.muhChkNotify) els.muhChkNotify.checked = false;
          if (els.muhNotifyConditions) els.muhNotifyConditions.classList.add('is-muted');
          saveMuHelperPrefs();
          renderAll();
        }
      }
      renderNotificationsDropdown();
      return;
    }

    const jumpBtn = e.target.closest('[data-notif-jump]');
    if (jumpBtn) {
      const tool = jumpBtn.dataset.notifJump;
      if (tool) {
        setNotifDropdownOpen(false);
        setActiveToolTab(tool);
      }
    }
  });
}

document.addEventListener('click', (e) => {
  if (els.notifDropdown && !els.notifDropdown.hidden && !els.notifMenuWrap.contains(e.target)) {
    setNotifDropdownOpen(false);
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && els.notifDropdown && !els.notifDropdown.hidden) {
    setNotifDropdownOpen(false);
    els.notifToggleBtn.focus();
  }
});

// === Employee Manager Controller ===
const empState = {
  data: null,
  loading: false,
  loadedUserId: '',
  loadedApiKey: '',
  metric: 'cc', // 'cc' | 'pp'
  manualLockedIds: new Set(),
  rarityCounts: [0, 0, 0, 0, 0, 0],
  manualTools: [],
  collapsed: {
    tools: false,
    moves: false,
    roster: false,
  },
};

function loadEmpPrefs() {
  try {
    const savedMetric = localStorage.getItem(STORAGE_KEYS.empMetric);
    if (savedMetric === 'pp' || savedMetric === 'cc') {
      empState.metric = savedMetric;
    }
    const rawLocks = JSON.parse(localStorage.getItem(STORAGE_KEYS.empLockedIds) || '[]');
    if (Array.isArray(rawLocks)) {
      empState.manualLockedIds = new Set(rawLocks.map(String));
    }
  } catch (_) {}
  applyEmpMetricUI();
}

function saveEmpMetric() {
  try {
    localStorage.setItem(STORAGE_KEYS.empMetric, empState.metric);
  } catch (_) {}
}

function saveEmpManualLocks() {
  try {
    localStorage.setItem(STORAGE_KEYS.empLockedIds, JSON.stringify(Array.from(empState.manualLockedIds)));
  } catch (_) {}
}

function applyEmpMetricUI() {
  els.empMetricBtns.forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.empMetric === empState.metric);
  });
}

function loadEmpCollapsedPanels() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEYS.empCollapsedPanels) || 'null');
    if (raw && typeof raw === 'object') {
      empState.collapsed = {
        tools: Boolean(raw.tools),
        moves: Boolean(raw.moves),
        roster: Boolean(raw.roster),
      };
    }
  } catch (_) {}
}

function saveEmpCollapsedPanels() {
  try {
    localStorage.setItem(STORAGE_KEYS.empCollapsedPanels, JSON.stringify(empState.collapsed));
  } catch (_) {}
}

function applyEmpCollapsedUI() {
  const configs = [
    { key: 'tools', panel: els.empToolsPanel, body: els.empBodyTools, fold: els.empFoldTools },
    { key: 'moves', panel: els.empMovesPanel, body: els.empBodyMoves, fold: els.empFoldMoves },
    { key: 'roster', panel: els.empRosterPanel, body: els.empBodyRoster, fold: els.empFoldRoster },
  ];
  for (const cfg of configs) {
    if (!cfg.panel || !cfg.body) continue;
    const isCol = Boolean(empState.collapsed[cfg.key]);
    cfg.panel.classList.toggle('is-collapsed', isCol);
    cfg.body.hidden = isCol;
    if (cfg.fold) cfg.fold.textContent = isCol ? 'Show ▾' : 'Hide ▴';
    const header = cfg.panel.querySelector('[data-collapse-panel]');
    if (header) header.setAttribute('aria-expanded', String(!isCol));
  }
}

function toggleEmpPanelCollapse(key) {
  if (!(key in empState.collapsed)) return;
  empState.collapsed[key] = !empState.collapsed[key];
  saveEmpCollapsedPanels();
  applyEmpCollapsedUI();
}

els.empCollapsibleHeaders.forEach((hdr) => {
  hdr.addEventListener('click', () => {
    toggleEmpPanelCollapse(hdr.dataset.collapsePanel);
  });
  hdr.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggleEmpPanelCollapse(hdr.dataset.collapsePanel);
    }
  });
});

function loadInventoryHammers() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEYS.inventoryHammers) || 'null');
    if (raw && typeof raw === 'object') {
      if (Array.isArray(raw.rarityCounts)) {
        empState.rarityCounts = HAMMER_TIERS.map((_, i) => Math.max(0, Math.min(99, Math.floor(Number(raw.rarityCounts[i]) || 0))));
      }
      if (Array.isArray(raw.manualTools)) {
        empState.manualTools = raw.manualTools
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
}

function saveInventoryHammers() {
  try {
    localStorage.setItem(
      STORAGE_KEYS.inventoryHammers,
      JSON.stringify({
        rarityCounts: empState.rarityCounts,
        manualTools: empState.manualTools,
      })
    );
  } catch (_) {}
}

function inferHammerTierKey(pct) {
  if (pct >= 51) return 'mythic';
  if (pct >= 36) return 'legendary';
  if (pct >= 23) return 'epic';
  if (pct >= 13) return 'rare';
  if (pct >= 7) return 'uncommon';
  return 'common';
}

function getCombinedInventoryTools() {
  const list = [];
  HAMMER_TIERS.forEach((tier, idx) => {
    const count = empState.rarityCounts[idx] || 0;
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
  for (const t of empState.manualTools) {
    list.push(t);
  }
  return list;
}

function fmtSigned(val, decimals = 2, suffix = '') {
  const sign = val >= 0 ? '+' : '';
  return `${sign}${fmtNum(val, decimals)}${suffix}`;
}

function fmtToolLabel(tool) {
  if (!tool) return 'No hammer';
  const rar = tool.rarity ? tool.rarity.charAt(0).toUpperCase() + tool.rarity.slice(1) : '';
  const pctStr = tool.isApproxTier ? `~+${fmtNum(tool.bonusPct, 0)}%` : `+${fmtNum(tool.bonusPct, 1)}%`;
  const brokenTag = tool.isBroken ? ' [Broken]' : '';
  return `${rar ? rar + ' ' : ''}Hammer (${pctStr})${brokenTag}`;
}

function renderHammerTierControls() {
  if (!els.empHammerTierGrid) return;
  const totalSpare = empState.rarityCounts.reduce((a, b) => a + b, 0) + empState.manualTools.length;
  if (els.empClearInvHammersBtn) {
    els.empClearInvHammersBtn.hidden = totalSpare === 0;
  }

  els.empHammerTierGrid.innerHTML = HAMMER_TIERS.map((tier, idx) => {
    const count = empState.rarityCounts[idx] || 0;
    return `
      <div class="emp-hammer-tier-card${count > 0 ? ' has-count' : ''}">
        <div class="emp-tier-top">
          <span class="emp-tier-name"><span class="emp-tier-dot is-${tier.key}"></span>${escapeHtml(tier.label)}</span>
          <span class="emp-tier-pct mono">~${tier.typicalPct}%</span>
        </div>
        <div class="emp-tier-stepper">
          <button type="button" class="emp-tier-btn" data-tier-idx="${idx}" data-tier-delta="-1" aria-label="Remove ${escapeHtml(tier.label)} hammer"${count <= 0 ? ' disabled' : ''}>−</button>
          <span class="emp-tier-count mono">${count}</span>
          <button type="button" class="emp-tier-btn" data-tier-idx="${idx}" data-tier-delta="1" aria-label="Add ${escapeHtml(tier.label)} hammer">+</button>
        </div>
      </div>
    `;
  }).join('');
}

function renderManualToolChips() {
  if (!els.empManualToolChips) return;
  els.empManualToolChips.innerHTML = empState.manualTools
    .map((t) => {
      const rar = t.rarity ? t.rarity.charAt(0).toUpperCase() + t.rarity.slice(1) : 'Hammer';
      return `
        <span class="player-chip is-pinned">
          <span class="player-chip-load mono" style="cursor:default;">${escapeHtml(rar)} +${fmtNum(t.bonusPct, 1)}%</span>
          <button type="button" class="player-chip-pin" data-remove-manual-tool="${escapeHtml(t.id)}" title="Remove hammer">×</button>
        </span>
      `;
    })
    .join('');
}

function renderEmployeeAnalysis() {
  const data = empState.data;
  const combinedInventoryTools = getCombinedInventoryTools();
  renderHammerTierControls();
  renderManualToolChips();
  els.empStatTools.textContent = String(combinedInventoryTools.length);

  if (!data) {
    if (els.empEmptyPrompt) els.empEmptyPrompt.hidden = false;
    return;
  }

  if (els.empEmptyPrompt) els.empEmptyPrompt.hidden = true;
  const horizonDays = Number(els.empHorizonSelect.value) || 30;
  const metric = empState.metric === 'pp' ? 'pp' : 'cc';
  const respectContractLocks = els.empChkRespectLocks ? els.empChkRespectLocks.checked : true;
  const includeEquippedReassign = els.empChkReassignTools.checked;
  const companiesById = new Map(data.companies.map((c) => [c.id, c]));

  els.empStatCompanies.textContent = String(data.companies.length);
  els.empStatEmployees.textContent = String(data.employees.length);
  if (els.empStatEqTools) {
    els.empStatEqTools.textContent = data.usingOwnToken ? String(data.equippedToolsCount) : 'Hidden (need own key)';
  }
  els.empStatMgmt.textContent = `+${data.ownerManagementPts * 2}% (Lvl ${data.ownerManagementLvl})`;
  applyEmpCollapsedUI();

  // 1. Multi-step Company Move & Swap Optimizer (independent of Hammer Priority)
  const moveOpt = optimizeCompanyMoves({
    employees: data.employees,
    companies: data.companies,
    horizonDays,
    metric,
    gameItems: data.gameItems,
    prices: data.prices,
    lockedEmployeeIds: empState.manualLockedIds,
    respectContractLocks,
  });

  // 2. Universal Hammer Priority (evaluated strictly at each employee's actual current company)
  const toolOpt = optimizeToolAssignments({
    employees: data.employees,
    companiesById,
    inventoryTools: combinedInventoryTools,
    includeEquippedReassign,
    placementAssignment: null,
    metric,
    gameItems: data.gameItems,
    prices: data.prices,
  });

  els.empToolsPanel.hidden = false;
  els.empToolsCount.textContent = `${toolOpt.totalToolsScanned} ${toolOpt.totalToolsScanned === 1 ? 'hammer' : 'hammers'} · ${toolOpt.changesCount} ${toolOpt.changesCount === 1 ? 'change' : 'changes'}`;

  if (!data.usingOwnToken) {
    els.empInvNote.className = 'emp-inv-note is-warn';
    els.empInvNote.textContent =
      'Public roster mode: WarEra hides equipped hammers and hidden traits unless your own Player API key is entered in the top-right API menu. Add hammers below to simulate assignments.';
    els.empInvNote.hidden = false;
  } else {
    els.empInvNote.className = 'emp-inv-note';
    els.empInvNote.textContent =
      `Detected ${data.equippedToolsCount} equipped ${data.equippedToolsCount === 1 ? 'hammer' : 'hammers'} on your employees via your Player API key. Set any spare unequipped hammers in your inventory below.`;
    els.empInvNote.hidden = false;
  }

  const actionableTools = toolOpt.rankedEmployees
    .map((row, idx) => ({ row, rank: idx + 1 }))
    .filter(
      ({ row }) =>
        row.action === 'equip_inventory' ||
        row.action === 'move_from_employee' ||
        row.action === 'unequip_loss' ||
        row.action === 'unequip'
    );

  if (toolOpt.rankedEmployees.length === 0) {
    els.empToolRecs.innerHTML = '<div class="ga-empty-state"><p>No employees hired in active companies.</p></div>';
  } else if (actionableTools.length === 0) {
    els.empToolRecs.innerHTML =
      toolOpt.totalToolsScanned === 0
        ? '<div class="ga-empty-state"><p>No hammers found yet. Add your Player API key or enter spare inventory hammers above.</p></div>'
        : '<div class="ga-empty-state"><p>All hammers are already optimally assigned — no swaps needed.</p></div>';
  } else {
    // Group actionable hammer swaps by company in the exact order of `data.companies`
    const companyOrder = new Map(data.companies.map((c, i) => [c.id, i]));
    const groupsByCompId = new Map();

    for (const entry of actionableTools) {
      const actualCid = entry.row.employee.companyId || '__unassigned';
      const actualComp = companiesById.get(actualCid) || { id: actualCid, name: 'Unassigned', itemCode: '—' };
      if (!groupsByCompId.has(actualCid)) {
        groupsByCompId.set(actualCid, {
          comp: actualComp,
          order: companyOrder.has(actualCid) ? companyOrder.get(actualCid) : 9999,
          items: [],
        });
      }
      groupsByCompId.get(actualCid).items.push(entry);
    }

    const sortedGroups = Array.from(groupsByCompId.values()).sort((a, b) => a.order - b.order);

    els.empToolRecs.innerHTML = sortedGroups
      .map((group) => {
        const cardsHtml = group.items
          .map(({ row, rank }) => {
            const emp = row.employee;

            const curLabel = row.currentTool ? fmtToolLabel(row.currentTool) : 'None';
            const recLabel = row.recommendedTool ? fmtToolLabel(row.recommendedTool) : 'None';

            let actionBadge = '<span class="ga-badge">Swap</span>';
            let detailLine = `Current: ${escapeHtml(curLabel)}`;

            if (row.action === 'equip_inventory') {
              actionBadge = `<span class="ga-badge is-embedded">Give ${escapeHtml(recLabel)} (Inventory)</span>`;
              detailLine = `Current: ${escapeHtml(curLabel)} → ${fmtSigned(row.deltaFromCurrentPP, 2, ' PP/hr')}${Math.abs(row.deltaFromCurrentCC) > 0.01 ? ` (${fmtSigned(row.deltaFromCurrentCC, 2, ' cc/d')})` : ''}`;
            } else if (row.action === 'move_from_employee') {
              const fromWho = row.recommendedTool?.currentOwnerName || 'coworker';
              actionBadge = `<span class="ga-badge is-embedded">Give ${escapeHtml(recLabel)} (from ${escapeHtml(fromWho)})</span>`;
              detailLine = `Current: ${escapeHtml(curLabel)} → ${fmtSigned(row.deltaFromCurrentPP, 2, ' PP/hr')}${Math.abs(row.deltaFromCurrentCC) > 0.01 ? ` (${fmtSigned(row.deltaFromCurrentCC, 2, ' cc/d')})` : ''}`;
            } else if (row.action === 'unequip_loss') {
              actionBadge = '<span class="ga-badge is-danger">Unequip hammer (net loss!)</span>';
              detailLine = `${escapeHtml(curLabel)} suppresses Improviser (+25% bare) — unequipping gains ${fmtSigned(row.deltaFromCurrentPP, 2, ' PP/hr')}`;
            } else if (row.action === 'unequip') {
              actionBadge = '<span class="ga-badge is-keyword">Move hammer higher up</span>';
              detailLine = `Current: ${escapeHtml(curLabel)} → Generates more value on a higher-ranked employee`;
            }

            const otherTraits = (emp.traits || [])
              .filter((t) => t.code !== 'handy' && t.code !== 'improviser')
              .map((t) => `<span class="ga-badge">${escapeHtml(formatTraitLabel(t))}</span>`)
              .join('');

            const traitBadge = row.isHandy
              ? '<span class="ga-badge is-embedded">Needs hammer (Handy +40%)</span>'
              : row.isImproviser
                ? '<span class="ga-badge is-keyword">Improviser (+25% bare)</span>'
                : '';

            return `
              <div class="emp-rec-card${row.action === 'unequip_loss' ? ' is-loss' : ''}">
                <div class="emp-rec-top">
                  <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                    <span class="emp-rank-badge mono">#${rank}</span>
                    <div>
                      <div class="emp-rec-title">${escapeHtml(emp.name)} <span style="font-weight:400; color:var(--text-muted);">· Prod ${fmtNum(emp.P, 0)}</span></div>
                      <div class="emp-rec-sub">${detailLine}</div>
                    </div>
                  </div>
                  <div class="ga-badges">
                    ${otherTraits}
                    ${traitBadge}
                    ${actionBadge}
                  </div>
                </div>
              </div>
            `;
          })
          .join('');

        return `
          <div class="emp-tool-comp-group">
            <div class="emp-tool-comp-head">
              <span class="emp-tool-comp-name">${escapeHtml(group.comp.name)}</span>
              <div class="ga-badges">
                <span class="ga-badge">${escapeHtml(group.comp.itemCode || '—')}</span>
                <span class="ga-badge mono">${group.items.length} ${group.items.length === 1 ? 'change' : 'changes'}</span>
              </div>
            </div>
            ${cardsHtml}
          </div>
        `;
      })
      .join('');
  }

  // 3. Render Company Move & Swap Recommendations
  els.empMovesPanel.hidden = false;
  const unitLabel = metric === 'cc' ? 'cc' : 'PP';
  const totalNetGain = moveOpt.recommendations.reduce((s, r) => s + r.netHorizonMetric, 0);
  const lockedSuffix = moveOpt.lockedCount > 0 ? ` · ${moveOpt.lockedCount} locked` : '';
  els.empMovesCount.textContent =
    moveOpt.recommendations.length > 0
      ? `${moveOpt.recommendations.length} ${moveOpt.recommendations.length === 1 ? 'step' : 'steps'} · ${fmtSigned(totalNetGain, 1, ` ${unitLabel} over ${horizonDays}d`)}${lockedSuffix}`
      : `Optimal${lockedSuffix}`;

  if (moveOpt.recommendations.length === 0) {
    els.empMoveRecs.innerHTML = `<div class="ga-empty-state"><p>Current company assignments are already optimal over a ${horizonDays}-day horizon.</p></div>`;
  } else {
    els.empMoveRecs.innerHTML = moveOpt.recommendations
      .map((rec) => {
        const title =
          rec.type === 'swap'
            ? `Swap ${escapeHtml(rec.employee.name)} (${escapeHtml(rec.fromCompany.name)}) ⇄ ${escapeHtml(rec.swapEmployee.name)} (${escapeHtml(rec.toCompany.name)})`
            : `Move ${escapeHtml(rec.employee.name)}: ${escapeHtml(rec.fromCompany.name)} → ${escapeHtml(rec.toCompany.name)}`;

        const involvedTraits = [
          ...(rec.employee.traits || []),
          ...(rec.swapEmployee?.traits || []),
        ];
        const seenCodes = new Set();
        const traitPills = involvedTraits
          .filter((t) => {
            if (!t?.code || seenCodes.has(t.code)) return false;
            seenCodes.add(t.code);
            return true;
          })
          .slice(0, 6)
          .map((t) => `<span class="ga-badge">${escapeHtml(formatTraitLabel(t))}</span>`)
          .join('');

        const breakEvenText =
          rec.breakEvenDay === 1
            ? 'Immediate (Day 1)'
            : rec.breakEvenDay
              ? `Day ${rec.breakEvenDay}`
              : `>${horizonDays}d`;

        return `
          <div class="emp-rec-card">
            <div class="emp-rec-top">
              <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                <span class="emp-rank-badge mono">Step ${rec.stepNumber}</span>
                <div>
                  <div class="emp-rec-title">${title}</div>
                  <div class="emp-rec-sub">${escapeHtml(rec.reasons.join(' · '))}</div>
                </div>
              </div>
              <div class="ga-badges">
                <span class="ga-badge">${rec.type === 'swap' ? 'Swap' : 'Move'}</span>
                ${rec.worseInitially ? '<span class="ga-badge is-keyword">Worse at first</span>' : '<span class="ga-badge is-embedded">Immediate gain</span>'}
                ${traitPills}
              </div>
            </div>
            <div class="emp-rec-metrics">
              <div class="emp-metric-pill">
                <span>Day 1 impact</span>
                <strong class="mono ${rec.day1DeltaMetric < 0 ? 'text-warn' : 'text-safe'}">${fmtSigned(rec.day1DeltaMetric, 2, ` ${unitLabel}/d`)}</strong>
              </div>
              <div class="emp-metric-pill">
                <span>Break-even</span>
                <strong class="mono">${breakEvenText}</strong>
              </div>
              <div class="emp-metric-pill">
                <span>Net over ${horizonDays}d</span>
                <strong class="mono text-safe">${fmtSigned(rec.netHorizonMetric, 1, ` ${unitLabel}`)}</strong>
              </div>
            </div>
          </div>
        `;
      })
      .join('');
  }

  // 4. Companies & Roster overview
  els.empRosterPanel.hidden = false;
  if (els.empRosterCount) {
    els.empRosterCount.textContent = `${data.companies.length} ${data.companies.length === 1 ? 'company' : 'companies'} · ${data.employees.length} ${data.employees.length === 1 ? 'employee' : 'employees'}`;
  }
  const rosterByComp = new Map();
  for (const c of data.companies) rosterByComp.set(c.id, []);
  for (const emp of data.employees) {
    if (!rosterByComp.has(emp.companyId)) rosterByComp.set(emp.companyId, []);
    rosterByComp.get(emp.companyId).push(emp);
  }

  els.empRosterList.innerHTML = data.companies
    .map((comp) => {
      const workers = rosterByComp.get(comp.id) || [];
      const valInfo = computeValuePerPP(comp.itemCode, data.gameItems, data.prices);
      const rows =
        workers.length === 0
          ? '<div class="emp-worker-row" style="color:var(--text-dim);">No employees assigned</div>'
          : workers
              .map((emp) => {
                const hrPP = computeCurrentRosterHourlyPP(emp);
                const specPct = Number(emp.specializations?.[comp.itemCode]) || 0;
                const traitsTxt = emp.traits.length ? emp.traits.map(formatTraitLabel).join(', ') : 'No traits';
                const toolTxt = emp.tool ? fmtToolLabel(emp.tool) : data.usingOwnToken ? 'No hammer' : 'Tool hidden';
                const apiLocked = Boolean(emp.isContractLocked);
                const manualLocked = empState.manualLockedIds.has(emp.id);
                const daysLeft =
                  emp.contractLockedUntilMs && emp.contractLockedUntilMs > Date.now()
                    ? Math.ceil((emp.contractLockedUntilMs - Date.now()) / 86_400_000)
                    : null;
                const lockControl = apiLocked
                  ? `<span class="ga-badge is-keyword" title="Locked by 10-day long-term contract (cannot be moved or fired)">🔒 Contract${daysLeft ? ` (${daysLeft}d)` : ''}</span>`
                  : `<button type="button" class="emp-lock-btn${manualLocked ? ' is-locked' : ''}" data-toggle-emp-lock="${escapeHtml(emp.id)}" title="${manualLocked ? 'Unlock employee for swaps/moves' : 'Mark as locked on 10-day long-term contract'}">${manualLocked ? '🔒 10d Contract' : '🔓 Movable'}</button>`;
                return `
                  <div class="emp-worker-row">
                    <div>
                      <strong>${escapeHtml(emp.name)}</strong>
                      <span style="color:var(--text-dim);"> · Prod ${fmtNum(emp.P, 0)} · Hap ${fmtNum(emp.H, 0)} · Spec ${fmtNum(specPct, 0)}%</span>
                      <div style="color:var(--text-muted); font-size:11.5px;">${escapeHtml(traitsTxt)} · ${escapeHtml(toolTxt)}</div>
                    </div>
                    <div class="emp-worker-right">
                      ${lockControl}
                      <span class="mono">${fmtNum(hrPP, 2)} PP/hr</span>
                    </div>
                  </div>
                `;
              })
              .join('');

      return `
        <div class="emp-company-card">
          <div class="emp-company-head">
            <span class="emp-company-name">${escapeHtml(comp.name)}</span>
            <div class="ga-badges">
              <span class="ga-badge">${escapeHtml(comp.itemCode || '—')}${valInfo.ccPerPP > 0 ? ` · ${fmtNum(valInfo.ccPerPP, 2)} cc/PP` : ''}</span>
              <span class="ga-badge mono">${workers.length}/${comp.maxSlots}</span>
              ${comp.manager?.active ? `<span class="ga-badge is-embedded">Mgr L${comp.manager.level}</span>` : ''}
              ${comp.isHomeCountry ? '<span class="ga-badge is-embedded">Home +5%</span>' : ''}
              ${comp.taxPct > 0 ? `<span class="ga-badge">Tax ${fmtNum(comp.taxPct, 0)}%</span>` : ''}
            </div>
          </div>
          ${rows}
        </div>
      `;
    })
    .join('');
}

els.empHorizonSelect.addEventListener('change', renderEmployeeAnalysis);
els.empMetricBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    empState.metric = btn.dataset.empMetric === 'pp' ? 'pp' : 'cc';
    saveEmpMetric();
    applyEmpMetricUI();
    renderEmployeeAnalysis();
  });
});
if (els.empChkRespectLocks) {
  els.empChkRespectLocks.addEventListener('change', renderEmployeeAnalysis);
}
els.empChkReassignTools.addEventListener('change', renderEmployeeAnalysis);
if (els.empRosterList) {
  els.empRosterList.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-toggle-emp-lock]');
    if (!btn) return;
    const empId = btn.dataset.toggleEmpLock;
    if (!empId) return;
    if (empState.manualLockedIds.has(empId)) {
      empState.manualLockedIds.delete(empId);
    } else {
      empState.manualLockedIds.add(empId);
    }
    saveEmpManualLocks();
    renderEmployeeAnalysis();
  });
}

if (els.empHammerTierGrid) {
  els.empHammerTierGrid.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-tier-idx]');
    if (!btn) return;
    const idx = Number(btn.dataset.tierIdx);
    const delta = Number(btn.dataset.tierDelta) || 0;
    if (!Number.isInteger(idx) || idx < 0 || idx >= HAMMER_TIERS.length) return;
    empState.rarityCounts[idx] = Math.max(0, Math.min(99, (empState.rarityCounts[idx] || 0) + delta));
    saveInventoryHammers();
    renderEmployeeAnalysis();
  });
}

if (els.empClearInvHammersBtn) {
  els.empClearInvHammersBtn.addEventListener('click', () => {
    empState.rarityCounts = [0, 0, 0, 0, 0, 0];
    empState.manualTools = [];
    saveInventoryHammers();
    renderEmployeeAnalysis();
  });
}

els.empManualToolForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const pct = Number(els.empToolBonusInput.value);
  if (!Number.isFinite(pct) || pct <= 0) return;
  const rarity = inferHammerTierKey(pct);
  empState.manualTools.push({
    id: `manual_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    code: 'hammer',
    family: 'hammer',
    rarity,
    bonusPct: pct,
    durability: null,
    isBroken: false,
  });
  els.empToolBonusInput.value = '';
  saveInventoryHammers();
  renderEmployeeAnalysis();
});

els.empManualToolChips.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-remove-manual-tool]');
  if (!btn) return;
  const id = btn.dataset.removeManualTool;
  empState.manualTools = empState.manualTools.filter((t) => t.id !== id);
  saveInventoryHammers();
  renderEmployeeAnalysis();
});

// === Giveaway Finder Controller ===
const giveawayState = {
  items: [],
  hasScanned: false,
  scanning: false,
  joinedKeys: new Set(),
};

function giveawayItemKey(item) {
  return (item.giveawayIds && item.giveawayIds[0]) ? `ga:${item.giveawayIds[0]}` : `art:${item.articleId}`;
}

function loadJoinedGiveaways() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEYS.joinedGiveaways) || '[]');
    if (Array.isArray(raw)) {
      giveawayState.joinedKeys = new Set(raw.map((k) => String(k)));
    }
  } catch (_) {
    giveawayState.joinedKeys = new Set();
  }
}

function saveJoinedGiveaways() {
  try {
    localStorage.setItem(STORAGE_KEYS.joinedGiveaways, JSON.stringify(Array.from(giveawayState.joinedKeys)));
  } catch (_) {}
}

function showGaStatus(message, type = 'info') {
  els.gaStatusBanner.textContent = message;
  els.gaStatusBanner.className = `status-banner is-${type}`;
  els.gaStatusBanner.hidden = false;
}

function fmtRelativeAge(ms) {
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return 'just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ${mins % 60}m ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ${hrs % 24}h ago`;
}

function renderGiveawayResults() {
  const joinedCount = giveawayState.joinedKeys.size;
  els.gaJoinedCount.textContent = String(joinedCount);
  els.gaClearJoinedBtn.hidden = joinedCount === 0;

  if (!giveawayState.hasScanned) return;

  const includeKeywords = els.gaChkKeywords.checked;
  const hideJoined = els.gaChkHideJoined.checked;
  const query = (els.gaSearchInput.value || '').trim().toLowerCase();

  let hiddenJoinedCount = 0;
  const visible = giveawayState.items.filter((item) => {
    if (!includeKeywords && !item.hasEmbeddedGiveaway) return false;
    const key = giveawayItemKey(item);
    const isJoined = giveawayState.joinedKeys.has(key);
    if (hideJoined && isJoined) {
      hiddenJoinedCount += 1;
      return false;
    }
    if (query) {
      const hay = `${item.title} ${item.authorName} ${item.category} ${item.language} ${item.snippet}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  els.gaResultsMeta.hidden = false;
  const hiddenNote = hiddenJoinedCount > 0 ? ` (${hiddenJoinedCount} joined hidden)` : '';
  els.gaResultsSummary.textContent = `Showing ${visible.length} ${visible.length === 1 ? 'giveaway' : 'giveaways'}${hiddenNote}`;

  if (visible.length === 0) {
    els.gaResultsList.innerHTML = `
      <div class="ga-empty-state">
        <p>${
          hiddenJoinedCount > 0
            ? 'All matching giveaways in this window are marked as joined. Uncheck <strong>Hide marked as joined</strong> to view them.'
            : 'No giveaways matched your current filters. Try widening the age window or enabling text-only mentions.'
        }</p>
      </div>
    `;
    return;
  }

  els.gaResultsList.innerHTML = visible
    .map((item) => {
      const key = giveawayItemKey(item);
      const isJoined = giveawayState.joinedKeys.has(key);
      const safeTitle = escapeHtml(item.title);
      const safeSnippet = escapeHtml(item.snippet || 'No text preview.');
      const safeAuthor = escapeHtml(item.authorName || item.authorId || 'Unknown author');
      const safeCat = escapeHtml(item.category || 'other');
      const safeLang = item.language ? escapeHtml(item.language.toUpperCase()) : '';
      const exactDate = new Date(item.publishedAtMs).toLocaleString();
      const relAge = fmtRelativeAge(item.publishedAtMs);

      const typeBadge = item.hasEmbeddedGiveaway
        ? `<span class="ga-badge is-embedded">Embedded Giveaway${item.giveawayIds.length > 1 ? ` ×${item.giveawayIds.length}` : ''}</span>`
        : '<span class="ga-badge is-keyword">Keyword Mention</span>';

      return `
        <article class="ga-card${isJoined ? ' is-joined' : ''}">
          <div class="ga-card-top">
            <div class="ga-badges">
              ${typeBadge}
              <span class="ga-badge">${safeCat}</span>
              ${safeLang ? `<span class="ga-badge">${safeLang}</span>` : ''}
            </div>
            <span class="ga-time mono" title="${escapeHtml(exactDate)}">${relAge}</span>
          </div>
          <h3 class="ga-title">
            <a href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">${safeTitle}</a>
          </h3>
          <p class="ga-snippet">${safeSnippet}</p>
          <div class="ga-card-footer">
            <div class="ga-meta-stats">
              <span>By <strong>${safeAuthor}</strong></span>
              <span class="mono">♥ ${item.stats.likes} · 💬 ${item.stats.comments} · 👁 ${item.stats.views}</span>
            </div>
            <div class="ga-card-actions">
              <a class="btn btn-primary ga-open-link" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">Open in WarEra ↗</a>
              <button type="button" class="btn btn-ghost ga-join-btn${isJoined ? ' is-joined' : ''}" data-ga-key="${escapeHtml(key)}">${isJoined ? 'Joined ✓' : 'Mark Joined'}</button>
            </div>
          </div>
        </article>
      `;
    })
    .join('');
}

async function handleScanGiveaways() {
  if (giveawayState.scanning) return;
  giveawayState.scanning = true;
  els.gaScanBtn.disabled = true;
  els.gaScanBtn.textContent = 'Scanning…';

  const maxAgeHours = Number(els.gaAgeSelect.value) || 24;
  const cat = els.gaCategorySelect.value;
  const lang = els.gaLangSelect.value;
  const positiveScoreOnly = els.gaChkPositive.checked;

  showGaStatus('Scanning recent WarEra articles…', 'info');

  try {
    const res = await scanArticlesForGiveaways(
      {
        maxAgeHours,
        categories: cat ? [cat] : [],
        languages: lang ? [lang] : [],
        positiveScoreOnly,
        maxPages: maxAgeHours >= 72 ? 12 : 8,
        onProgress({ page, scanned, found }) {
          showGaStatus(`Scanning page ${page}… ${scanned} articles checked, ${found} matches so far.`, 'info');
          els.sessionApiCounter.textContent = `Calls: ${getRateState().requestCountThisSession}`;
        },
      },
      getActiveApiKey()
    );

    giveawayState.items = res.items;
    giveawayState.hasScanned = true;
    els.sessionApiCounter.textContent = `Calls: ${getRateState().requestCountThisSession}`;

    const embeddedCount = res.items.filter((i) => i.hasEmbeddedGiveaway).length;
    const keywordOnlyCount = res.items.length - embeddedCount;
    const cutoffNote = res.reachedCutoff ? '' : ' (hit page cap)';
    showGaStatus(
      `Scanned ${res.scannedCount} articles across ${res.pagesFetched} ${res.pagesFetched === 1 ? 'page' : 'pages'}${cutoffNote} — found ${embeddedCount} embedded ${embeddedCount === 1 ? 'giveaway' : 'giveaways'}${keywordOnlyCount > 0 ? ` + ${keywordOnlyCount} text mentions` : ''}.`,
      'ok'
    );
    renderGiveawayResults();
  } catch (err) {
    showGaStatus(err.message || 'Failed to scan WarEra articles.', 'error');
  } finally {
    giveawayState.scanning = false;
    els.gaScanBtn.disabled = false;
    els.gaScanBtn.textContent = 'Scan';
  }
}

els.gaScanBtn.addEventListener('click', handleScanGiveaways);
els.gaSearchInput.addEventListener('input', renderGiveawayResults);
els.gaChkKeywords.addEventListener('change', renderGiveawayResults);
els.gaChkHideJoined.addEventListener('change', renderGiveawayResults);

els.gaClearJoinedBtn.addEventListener('click', () => {
  giveawayState.joinedKeys.clear();
  saveJoinedGiveaways();
  renderGiveawayResults();
});

els.gaResultsList.addEventListener('click', (e) => {
  const joinBtn = e.target.closest('.ga-join-btn');
  if (!joinBtn) return;
  const key = joinBtn.dataset.gaKey;
  if (!key) return;
  if (giveawayState.joinedKeys.has(key)) {
    giveawayState.joinedKeys.delete(key);
  } else {
    giveawayState.joinedKeys.add(key);
  }
  saveJoinedGiveaways();
  renderGiveawayResults();
});

// Restore optional saved preferences
async function init() {
  let savedToken = '';
  let savedTab = 'home';
  try {
    const hashTab = (window.location.hash || '').replace(/^#/, '').toLowerCase();
    const validTabs = new Set(['home', 'edging', 'bounty', 'muhelper', 'giveaways', 'employees']);
    savedTab = validTabs.has(hashTab) ? hashTab : localStorage.getItem(STORAGE_KEYS.activeTab) || 'home';
    const remember = localStorage.getItem(STORAGE_KEYS.remember) === '1';
    els.rememberChk.checked = remember;
    if (remember) {
      savedToken = localStorage.getItem(STORAGE_KEYS.token) || '';
      if (savedToken) {
        els.tokenInput.value = savedToken;
      }
    }

    const savedId = localStorage.getItem(STORAGE_KEYS.identifier);
    if (savedId) {
      els.identifierInput.value = savedId;
    }
  } catch (_) {}

  const isDevBuild = typeof window !== 'undefined' && /\/dev(\/|$)/.test(window.location.pathname || '');
  if (isAndroidApp()) {
    if (els.footerVersion) els.footerVersion.textContent = 'v1.0.0 Android';
    if (els.branchSwitchSep) els.branchSwitchSep.hidden = false;
    if (els.branchSwitchLink) {
      els.branchSwitchLink.hidden = false;
      els.branchSwitchLink.href = 'https://toolagen.warera.tools/';
      els.branchSwitchLink.target = '_blank';
      els.branchSwitchLink.rel = 'noopener noreferrer';
      els.branchSwitchLink.textContent = 'Web version ↗';
    }
  } else if (isDevBuild) {
    if (els.devBranchPill) els.devBranchPill.hidden = false;
    if (els.footerVersion) els.footerVersion.textContent = 'v1.0.0-dev';
    if (els.branchSwitchSep) els.branchSwitchSep.hidden = false;
    if (els.branchSwitchLink) {
      els.branchSwitchLink.hidden = false;
      els.branchSwitchLink.href = '../';
      els.branchSwitchLink.textContent = 'Stable (main)';
    }
  } else {
    if (els.branchSwitchSep) els.branchSwitchSep.hidden = true;
    if (els.branchSwitchLink) els.branchSwitchLink.hidden = true;
  }

  const savedTheme = loadSavedTheme();
  applyCustomTheme(savedTheme.base, savedTheme.accent);
  loadPlayerHistory();
  loadJoinedGiveaways();
  loadInventoryHammers();
  loadEmpPrefs();
  loadEmpCollapsedPanels();
  loadEdgingNotifyPrefs();
  loadBountyPrefs();
  loadMuHelperPrefs();

  // Merge any notifications fired natively by Android while the app was closed
  mergeNativeFiredState();

  registerNativeBackHandler(() => {
    if (!els.apiDropdown.hidden) {
      setApiDropdownOpen(false);
      return true;
    }
    if (!els.themeDropdown.hidden) {
      setThemeDropdownOpen(false);
      return true;
    }
    if (els.contactDropdown && !els.contactDropdown.hidden) {
      setContactDropdownOpen(false);
      return true;
    }
    if (els.navFilterDropdown && !els.navFilterDropdown.hidden) {
      setNavFilterDropdownOpen(false);
      return true;
    }
    if (els.notifDropdown && !els.notifDropdown.hidden) {
      setNotifDropdownOpen(false);
      return true;
    }
    if (state.activeView !== 'home') {
      setActiveToolTab('home');
      return true;
    }
    return false;
  });
  loadUnreadNotifs();
  loadNavFilterPrefs();
  applyNavFilterUI();
  applyEmpCollapsedUI();
  renderHammerTierControls();
  renderManualToolChips();
  setActiveToolTab(savedTab, { skipAutoCarry: true });
  syncManualInputsFromPlayer();
  updateApiModeUI();
  renderPlayerHistory();
  renderGiveawayResults();
  renderBountyHunter();
  updateBountyWatchStatusText();
  renderMuHelper();
  updateMuHelperWatchStatusText();
  renderAll();

  if (savedToken) {
    verifyAndApplyApiKey(savedToken, { isInitialRestore: true });
  } else if (els.identifierInput.value.trim() && PLAYER_TOOLS.has(state.activeView)) {
    handleLoadPlayer(null, { forcedIdentifier: els.identifierInput.value.trim() });
  }

  // Purely client-side 1s tick for the countdowns & notifications; full re-render only when minute changes (ZERO API calls)
  let lastMinuteBucket = Math.floor(Date.now() / 60_000);
  setInterval(() => {
    const nowMs = Date.now();
    const minuteBucket = Math.floor(nowMs / 60_000);
    if (minuteBucket !== lastMinuteBucket) {
      lastMinuteBucket = minuteBucket;
      renderAll();
      maybeBackgroundSyncForEdgingAlerts(nowMs);
    } else {
      const timing = computeCurrentTiming(nowMs);
      els.nextTickCountdown.textContent = `${fmtCountdown(timing.nextTickMs - nowMs)} (${fmtHHMM(timing.nextTickMs)})`;
      renderFineTill(nowMs);
      evaluateEdgingNotifications(nowMs, timing);
      maybeBackgroundSyncForEdgingAlerts(nowMs);
      if (bhState.watching) updateBountyWatchStatusText();
      if (muhState.watching) updateMuHelperWatchStatusText();
      if (els.notifDropdown && !els.notifDropdown.hidden) renderNotificationsDropdown();
    }
  }, 1000);
}

init();
