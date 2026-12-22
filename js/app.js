/**
 * Toolagen — Core Shell & Modular Tool Host
 *
 * All individual tools live in `tools/<toolId>/` and are registered via
 * `js/tools-registry.js`. This shell dynamically mounts their tabs, filter
 * toggles, home cards, player-bar chips, tool views, notifications, and
 * lifecycle hooks without hardcoding any tool names.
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
} from './native-bridge.js?v=1.0.54-dev';
import {
  loadPlayerProfile,
  refreshPlayerStats,
  verifyApiKey,
  resolveApiKeyOwnerId,
  getRateState,
  extractFoodConfigs,
  searchPlayerSuggestions,
  rankPlayerSuggestions,
  extractUserIdFromInput,
} from './warera-api.js?v=1.0.54-dev';
import { REGISTERED_TOOLS } from './tools-registry.js?v=1.0.54-dev';
import { initFieldUnit } from './field-unit.js?v=1.0.54-dev';

const APP_VERSION = 'v1.0.54-dev';

const STORAGE_KEYS = {
  token: 'warera_tools_api_key_v1',
  identifier: 'warera_tools_player_id_v1',
  remember: 'warera_tools_remember_token_v1',
  pinnedPlayers: 'warera_tools_pinned_players_v1',
  recentPlayers: 'warera_tools_recent_players_v1',
  activeTab: 'warera_tools_active_tab_v1',
  customTheme: 'toolagen_field_unit_theme_v2',
  visibleTabs: 'toolagen_visible_tabs_v1',
  topbarOrder: 'toolagen_topbar_order_v2',
  devTasks: 'toolagen_dev_private_tasks_v1',
  unreadNotifs: 'toolagen_unread_notifs_v1',
};

const DEFAULT_MODE_ACCENTS = {
  light: '#c45238',
  dark: '#df6d52',
};

const DEFAULT_THEME = {
  mode: 'light',
  accent: '',
};

const MAX_PINNED_PLAYERS = 3;
const MAX_RECENT_PLAYERS = 3;

const CATEGORY_ORDER = ['war', 'eco', 'utility'];
const CATEGORY_META = {
  war: {
    label: 'War',
    iconSvg: (size = 13) =>
      `<svg class="cat-icon is-war" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="14.5 17.5 3 6 3 3 6 3 17.5 14.5"/><line x1="13" x2="19" y1="19" y2="13"/><line x1="16" x2="20" y1="16" y2="20"/><line x1="19" x2="21" y1="21" y2="19"/></svg>`,
  },
  eco: {
    label: 'Eco',
    iconSvg: (size = 13) =>
      `<svg class="cat-icon is-eco" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v10"/><path d="M14.8 9.5a2.5 2.5 0 0 0-2.8-1.5c-1.4 0-2.5.8-2.5 1.9 0 1.2 1 1.6 2.5 2s2.5.8 2.5 2.1c0 1.2-1.1 2-2.6 2a2.6 2.6 0 0 1-2.8-1.5"/></svg>`,
  },
  utility: {
    label: 'Utility',
    iconSvg: (size = 13) =>
      `<svg class="cat-icon is-utility" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg>`,
  },
};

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

// Shared global application state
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
  nextRegenAtMs: null,
  lastFetchedAt: null,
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

// Dynamic tool registries populated at startup from REGISTERED_TOOLS
const toolsById = new Map();
const toolInstances = new Map();
const tabElsById = new Map();
const viewElsById = new Map();
const playerMetaElsById = new Map();
const PLAYER_TOOLS = new Set();
const VALID_TABS = new Set(['home']);

// Shell DOM References
const els = {
  goHomeBtn: document.getElementById('btn-go-home'),
  toolTabsNav: document.getElementById('tool-tabs'),
  homeToolsGrid: document.getElementById('home-tools-grid'),
  homeReorderBtn: document.getElementById('btn-home-reorder-bar'),
  homeReorderModal: document.getElementById('home-reorder-modal'),
  homeReorderCloseBtn: document.getElementById('btn-home-reorder-close'),
  homeReorderList: document.getElementById('home-reorder-list'),
  homeReorderUnpinnedWrap: document.getElementById('home-reorder-unpinned-wrap'),
  homeReorderUnpinned: document.getElementById('home-reorder-unpinned'),
  homeReorderResetBtn: document.getElementById('btn-home-reorder-reset'),
  homeReorderDoneBtn: document.getElementById('btn-home-reorder-done'),

  devTasksWrap: document.getElementById('dev-tasks-wrap'),
  devTasksToggleBtn: document.getElementById('btn-dev-tasks-toggle'),
  devTasksBadge: document.getElementById('dev-tasks-badge'),
  devTasksDropdown: document.getElementById('dev-tasks-dropdown'),
  devTasksMdBtn: document.getElementById('btn-dev-tasks-md'),
  devTasksClearDoneBtn: document.getElementById('btn-dev-tasks-clear-done'),
  devTasksForm: document.getElementById('dev-tasks-form'),
  devTasksInput: document.getElementById('dev-tasks-input'),
  devTasksFilters: document.getElementById('dev-tasks-filters'),
  devTasksList: document.getElementById('dev-tasks-list'),
  devTasksMdBox: document.getElementById('dev-tasks-md-box'),
  devTasksMdText: document.getElementById('dev-tasks-md-text'),
  devTasksCopyMdBtn: document.getElementById('btn-dev-tasks-copy-md'),
  devTasksImportMdBtn: document.getElementById('btn-dev-tasks-import-md'),
  playerMetaContainer: document.getElementById('player-meta-container'),
  toolViewsContainer: document.getElementById('tool-views-container'),
  viewHome: document.getElementById('tool-view-home'),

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
  themeModeLabel: document.getElementById('theme-mode-label'),
  themeModeBtns: Array.from(document.querySelectorAll('[data-fu-mode-btn]')),
  themeAccentInput: document.getElementById('theme-accent-input'),
  themeAccentHex: document.getElementById('theme-accent-hex'),
  themeResetBtn: document.getElementById('btn-theme-reset'),
  themeSwatches: Array.from(document.querySelectorAll('.theme-swatch')),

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
};

// === Shared Formatting & Status Helpers ===
function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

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

function getActiveApiKey() {
  return (els.tokenInput.value || '').trim();
}

function updateApiCounter() {
  const rl = getRateState();
  els.sessionApiCounter.textContent = `Calls: ${rl.requestCountThisSession}`;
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

function updateLivePlayerStats(player, fetchedAt, { updateSyncLabel = false } = {}) {
  if (!player) return;
  state.player = player;
  if (fetchedAt) state.lastFetchedAt = fetchedAt;
  syncManualInputsFromPlayer();
  if (updateSyncLabel && fetchedAt) {
    const apiKey = getActiveApiKey();
    els.lastSyncLabel.textContent = `Synced ${fmtHHMM(fetchedAt)} · ${apiKey ? 'Player API' : 'Public API'}`;
  }
}

function isAnyToolBusy() {
  for (const inst of toolInstances.values()) {
    if (inst.isBusy?.()) return true;
  }
  return false;
}

const homePinBtnsById = new Map();

function pinIconSvg(size = 13) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>`;
}

// === Dynamic Tool Mounting ===
function getDefaultToolOrder(tools = REGISTERED_TOOLS) {
  const catRank = (cat) => {
    const idx = CATEGORY_ORDER.indexOf(cat || 'utility');
    return idx >= 0 ? idx : CATEGORY_ORDER.length;
  };
  return tools
    .filter((t) => t && t.id)
    .slice()
    .sort((a, b) => {
      const ca = catRank(a.category);
      const cb = catRank(b.category);
      if (ca !== cb) return ca - cb;
      return String(a.name || a.id).localeCompare(String(b.name || b.id), 'en', { sensitivity: 'base' });
    })
    .map((t) => t.id);
}

function mountRegisteredTools() {
  const pinnedDefaults = {};
  const orderedIds = getDefaultToolOrder();
  const byId = new Map(REGISTERED_TOOLS.filter((t) => t && t.id).map((t) => [t.id, t]));
  const orderedTools = orderedIds.map((id) => byId.get(id)).filter(Boolean);

  for (const tool of orderedTools) {
    if (!tool || !tool.id) continue;
    toolsById.set(tool.id, tool);
    VALID_TABS.add(tool.id);
    if (tool.usesPlayerBar) PLAYER_TOOLS.add(tool.id);
    pinnedDefaults[tool.id] = true;

    const cat = tool.category || 'war';

    // 1. Topbar tool tab (shown only when pinned)
    const catMeta = CATEGORY_META[cat] || CATEGORY_META.war;
    const tabBtn = document.createElement('button');
    tabBtn.type = 'button';
    tabBtn.className = 'tool-tab';
    tabBtn.id = `tab-${tool.id}`;
    tabBtn.dataset.toolKey = tool.id;
    tabBtn.dataset.toolCat = cat;
    tabBtn.title = tool.name;
    tabBtn.innerHTML = `${catMeta.iconSvg(13)}<span>${escapeHtml(tool.name)}</span>`;
    tabBtn.addEventListener('click', () => setActiveToolTab(tool.id));
    els.toolTabsNav.appendChild(tabBtn);
    tabElsById.set(tool.id, tabBtn);

    // 2. Home overview card (always visible on homescreen; pin toggle controls topbar)
    const cardEl = document.createElement('div');
    cardEl.className = 'home-tool-card';
    cardEl.setAttribute('role', 'button');
    cardEl.tabIndex = 0;
    cardEl.dataset.openTool = tool.id;
    cardEl.innerHTML = `
      <div>
        <div class="home-tool-card-top">
          <span class="home-tool-tag">${catMeta.iconSvg(12)} ${escapeHtml(catMeta.label)} · ${escapeHtml(tool.homeTag || '')}</span>
          <button type="button" class="home-pin-btn is-pinned" data-pin-tool="${escapeHtml(tool.id)}" aria-pressed="true" aria-label="Pin ${escapeHtml(tool.name)} to top bar" title="Pinned to top bar (click to unpin)">${pinIconSvg(13)}</button>
        </div>
        <h2 class="home-tool-name">${escapeHtml(tool.name)}</h2>
        <p class="home-tool-desc">${escapeHtml(tool.description || '')}</p>
      </div>
      <span class="home-tool-cta">${escapeHtml(tool.homeCta || 'Open tool →')}</span>
    `;
    const pinBtn = cardEl.querySelector('[data-pin-tool]');
    if (pinBtn) {
      pinBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        togglePinnedTool(tool.id);
      });
      homePinBtnsById.set(tool.id, pinBtn);
    }
    cardEl.addEventListener('click', () => setActiveToolTab(tool.id));
    cardEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        setActiveToolTab(tool.id);
      }
    });
    els.homeToolsGrid.appendChild(cardEl);

    // 3. Player summary strip meta chips (if tool provides them)
    if (tool.playerMetaHtml && els.playerMetaContainer) {
      const metaSpan = document.createElement('span');
      metaSpan.className = 'player-meta-group';
      metaSpan.id = `player-meta-${tool.id}`;
      metaSpan.hidden = true;
      metaSpan.innerHTML = tool.playerMetaHtml;
      els.playerMetaContainer.appendChild(metaSpan);
      playerMetaElsById.set(tool.id, metaSpan);
    }

    // 4. Tool view container
    const viewEl = document.createElement('div');
    viewEl.className = 'tool-view';
    viewEl.id = `tool-view-${tool.id}`;
    viewEl.hidden = true;
    viewEl.innerHTML = tool.templateHtml || '';
    els.toolViewsContainer.appendChild(viewEl);
    viewElsById.set(tool.id, viewEl);
  }

  // 5. Instantiate each tool plugin with its scoped host API
  for (const tool of REGISTERED_TOOLS) {
    if (!tool || !tool.id || typeof tool.create !== 'function') continue;
    const host = {
      state,
      root: viewElsById.get(tool.id),
      playerMetaEl: playerMetaElsById.get(tool.id) || null,
      isAnyToolBusy,
      api: {
        getActiveApiKey,
        getRateState,
        refreshPlayerStats,
      },
      ui: {
        showBanner,
        hideBanner,
        setConnectionCollapsed,
        renderAll,
        updateApiCounter,
        setActiveToolTab,
        fmtNum,
        fmtHHMM,
        fmtDuration,
        fmtCountdown,
        fmtCountdownLong,
        fmtRelativeAge,
        escapeHtml,
        isPlayerBuffActive,
        isPlayerDebuffActive,
      },
      notify: {
        sendToolagenAlert,
        ensureNotifPermission,
        playAlertChime,
        updateNotifPermissionLabel,
        renderNotificationsDropdown,
        recordFiredNotification,
        pushNativeAlertSnapshot,
      },
      native: {
        isAndroidApp,
        clearNativeFiredKey,
        openNativeExternalUrl,
      },
      player: {
        applyLoadedPlayerResult,
        updateLivePlayerStats,
        handleLoadPlayer,
        syncManualInputsFromPlayer,
      },
    };
    const instance = tool.create(host) || {};
    toolInstances.set(tool.id, instance);
  }

  return pinnedDefaults;
}

// === Global Render Orchestrator ===
function renderAll() {
  const nowMs = Date.now();
  updateApiCounter();

  const activeTool = toolsById.get(state.activeView);
  const activeInst = toolInstances.get(state.activeView);
  const customName = activeInst?.getDisplayUsername?.();
  if (customName) {
    els.displayUsername.textContent = customName;
  } else if (activeTool?.usesPlayerBar && !activeTool?.supportsDemoMode && state.mode !== 'live' && !activeInst?.hasLoadedData?.()) {
    els.displayUsername.textContent = 'Select a player';
  } else {
    els.displayUsername.textContent = state.player.username;
  }

  for (const inst of toolInstances.values()) {
    inst.onRender?.(nowMs);
  }

  renderNotificationsDropdown();
  pushNativeAlertSnapshot();
}

// === Topbar API Dropdown ===
function setApiDropdownOpen(open) {
  if (open) {
    if (els.themeDropdown && !els.themeDropdown.hidden) setThemeDropdownOpen(false);
    if (els.contactDropdown && !els.contactDropdown.hidden) setContactDropdownOpen(false);
    if (els.notifDropdown && !els.notifDropdown.hidden) setNotifDropdownOpen(false);
    if (els.devTasksDropdown && !els.devTasksDropdown.hidden) setDevTasksDropdownOpen(false);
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
    e.preventDefault();
    const picked = autofill.items[autofill.activeIndex] || autofill.items[0];
    applyAutofillSelection(picked, { autoLoad: true });
  }
});

els.autofillList.addEventListener('mousedown', (e) => {
  const li = e.target.closest('.autofill-item');
  if (!li) return;
  e.preventDefault();
  const idx = Number(li.dataset.idx);
  const picked = autofill.items[idx];
  applyAutofillSelection(picked, { autoLoad: true });
});

document.addEventListener('click', (e) => {
  if (!e.target.closest('.autocomplete-field')) {
    closeAutofill();
  }
});

// === Pinned & Recent Players Bar ===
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

  playerHistory.pinned = playerHistory.pinned.map((p) => (samePlayerEntry(p, entry) ? entry : p));
  playerHistory.recent = [entry, ...playerHistory.recent.filter((r) => !samePlayerEntry(r, entry))].slice(0, 8);
  savePlayerHistory();
  renderPlayerHistory();
}

function togglePinPlayer(entry) {
  const idx = playerHistory.pinned.findIndex((p) => samePlayerEntry(p, entry));
  if (idx >= 0) {
    const [removed] = playerHistory.pinned.splice(idx, 1);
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

// === Site-Wide Private API Key Verification & Global Player Loader ===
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

  for (const [id, inst] of toolInstances.entries()) {
    inst.onPlayerLoaded?.({
      result,
      apiKey,
      switchedPlayer,
      isActiveTool: id === state.activeView,
    });
  }

  updateNotifPermissionLabel();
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
      const activeTool = toolsById.get(state.activeView);
      if (existingId || (activeTool?.usesPlayerBar && !activeTool?.supportsDemoMode)) {
        handleLoadPlayer(null, { forcedIdentifier: existingId });
      }
    } else {
      for (const [id, inst] of toolInstances.entries()) {
        inst.onApiKeyVerified?.({
          apiKey: clean,
          isInitialRestore,
          isActiveTool: id === state.activeView,
        });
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

async function handleLoadPlayer(e, opts = {}) {
  e?.preventDefault();
  e?.stopPropagation?.();

  if (!opts.forcedIdentifier && autofill.open && autofill.items.length > 0 && !autofill.selectedUserId) {
    const top = autofill.items[autofill.activeIndex] || autofill.items[0];
    applyAutofillSelection(top, { autoLoad: true });
    return;
  }

  const activeTool = toolsById.get(state.activeView);
  const activeInst = toolInstances.get(state.activeView);

  if (autofill.selectedDemoPlayer && !opts.forcedIdentifier && activeTool?.supportsDemoMode) {
    loadDemoPlayer(autofill.selectedDemoPlayer);
    return;
  }

  const rawInput = els.identifierInput.value.trim();
  const identifier = opts.forcedIdentifier !== undefined ? opts.forcedIdentifier : autofill.selectedUserId || rawInput;
  const apiKey = getActiveApiKey();

  if (!identifier && !apiKey) {
    setConnectionCollapsed(false);
    showBanner(
      activeTool?.emptyIdentifierMessage || 'Enter a username, User ID, or profile URL to load live stats.',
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
    if (typeof activeInst?.customLoadPlayer === 'function') {
      await activeInst.customLoadPlayer({ identifier, apiKey, opts });
      els.refreshBtn.disabled = !(state.mode === 'live' || activeInst.hasLoadedData?.());
    } else {
      let effectiveIdentifier = identifier;
      if (!effectiveIdentifier && apiKey) {
        effectiveIdentifier = await resolveApiKeyOwnerId(apiKey);
        if (!effectiveIdentifier) {
          throw new Error('Enter your WarEra username or User ID in the Player box to load your stats.');
        }
      }
      const result = await loadPlayerProfile(effectiveIdentifier, apiKey);
      applyLoadedPlayerResult(result, apiKey, 'Loaded live stats for', {
        showStatus: !activeTool?.suppressDefaultLoadBanner,
      });
    }
  } catch (err) {
    if (err.code !== 'COOLDOWN' && err.code !== 'RATE_LIMITED') {
      setConnectionCollapsed(false);
    }
    showBanner(err.message || 'Failed to load player data.', 'error');
    if (state.mode === 'live' || activeInst?.hasLoadedData?.()) els.refreshBtn.disabled = false;
  } finally {
    els.loadBtn.disabled = false;
    els.loadBtn.textContent = 'Load';
  }
}

els.connectForm.addEventListener('submit', handleLoadPlayer);
els.refreshBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  const activeInst = toolInstances.get(state.activeView);
  const activeId =
    (state.mode === 'live' && state.player.userId) ||
    activeInst?.getRefreshIdentifier?.() ||
    els.identifierInput.value.trim();
  handleLoadPlayer(e, { forcedIdentifier: activeId });
});

// === Manual Stats Editor ===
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

// === Custom Paintbrush Theme Engine ===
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

const themeState = {
  mode: 'light',
  accent: '',
};

function loadSavedTheme() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.customTheme);
    if (raw) {
      const parsed = JSON.parse(raw);
      const mode = parsed?.mode === 'dark' ? 'dark' : 'light';
      const accent = parseHex(parsed?.accent) ? parsed.accent.toLowerCase() : '';
      return { mode, accent };
    }
    const legacyMode = localStorage.getItem('wrr_field_unit_mode_v1');
    if (legacyMode === 'dark' || legacyMode === 'light') {
      return { mode: legacyMode, accent: '' };
    }
  } catch (_) {}
  return { ...DEFAULT_THEME };
}

function applyFieldTheme(mode, accentHex, { persist = false } = {}) {
  const cleanMode = mode === 'dark' ? 'dark' : 'light';
  const customAccent = parseHex(accentHex) ? accentHex.toLowerCase() : '';
  const effectiveAccent = customAccent || DEFAULT_MODE_ACCENTS[cleanMode];
  const accentRgb = parseHex(effectiveAccent) || parseHex(DEFAULT_MODE_ACCENTS[cleanMode]);
  const isDark = cleanMode === 'dark';

  themeState.mode = cleanMode;
  themeState.accent = customAccent;

  const root = document.documentElement;
  root.setAttribute('data-theme', cleanMode);
  document.body.setAttribute('data-fu-mode', cleanMode);

  const white = [255, 255, 255];
  const black = [0, 0, 0];
  const accentHover = isDark ? mixRgb(accentRgb, white, 0.1) : mixRgb(accentRgb, black, 0.14);
  const accentText = isDark ? mixRgb(accentRgb, white, 0.24) : mixRgb(accentRgb, black, 0.16);
  const onAccent = relLuminance(accentRgb) < 0.56 ? '#ffffff' : '#181412';

  const setVar = (k, v) => document.body.style.setProperty(k, v);
  setVar('--fu-orange', effectiveAccent);
  setVar('--accent', effectiveAccent);
  setVar('--accent-hover', toHex(...accentHover));
  setVar('--accent-dim', `rgba(${accentRgb[0]}, ${accentRgb[1]}, ${accentRgb[2]}, ${isDark ? 0.16 : 0.12})`);
  setVar('--accent-border', `rgba(${accentRgb[0]}, ${accentRgb[1]}, ${accentRgb[2]}, ${isDark ? 0.38 : 0.34})`);
  setVar('--accent-text', toHex(...accentText));
  setVar('--on-accent', onAccent);
  setVar('--clock-arc-normal', `rgba(${accentRgb[0]}, ${accentRgb[1]}, ${accentRgb[2]}, 0.62)`);

  const faviconEl = document.getElementById('site-favicon');
  if (faviconEl) {
    const encAccent = encodeURIComponent(effectiveAccent);
    faviconEl.href = `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Cdefs%3E%3CclipPath id='g'%3E%3Ccircle cx='32' cy='32' r='26'/%3E%3C/clipPath%3E%3C/defs%3E%3Ccircle cx='32' cy='32' r='26' fill='%234a5058'/%3E%3Cg clip-path='url(%23g)'%3E%3Ccircle cx='26' cy='24' r='21' fill='%23606872' opacity='.55'/%3E%3Cpath d='M12 18c4-3 9-2 11 2 1 3-1 6 1 9 2 3 5 4 4 9-1 4-4 8-7 9-3 0-5-4-4-8 0-3-3-5-5-8-2-4-2-9 0-13Z' fill='%238a929c'/%3E%3Cpath d='M32 11c5-1 11 1 14 5 2 3 1 7-2 9-2 1-4 1-5 3-1 3 3 5 3 9 0 5-3 10-7 11-3 1-6-2-6-6 0-4 2-7 1-10-1-3-4-4-4-8 0-5 2-11 6-13Z' fill='%238a929c'/%3E%3Cpath d='M48 16c5 3 8 9 8 15 0 4-2 8-4 11-2-3-3-7-2-11 1-4-2-6-3-9-1-3 0-5 1-6Z' fill='%23767e88'/%3E%3C/g%3E%3Ccircle cx='32' cy='32' r='26' fill='none' stroke='%239ca3af' stroke-width='1.8'/%3E%3Cpath d='M10 23C10 14 18 9 27 12C30 10 34 9 38 9.5C49.5 11 57 21 56.5 33C56 43 47 50 35 50C43 47.5 47.5 40.5 47.5 32.5C47.5 23 41 17 32.5 17.5C30 17.7 28 18.5 26.5 19.5C27.5 25.5 23.5 31 17 31.5C15.2 31.6 14.5 30.2 15.8 29.2L21 25.2L20.5 20.5L15.8 18.8L11.4 23.2C10.6 24 10 23.8 10 23Z' fill='${encAccent}' stroke='%23111315' stroke-width='2' stroke-linejoin='round' paint-order='stroke'/%3E%3Cpath d='M56.5 32C57.5 44.5 47.5 55.5 34 55.5C25.5 55.5 19 52 14.8 47.2L10.8 49.6L13 35.5L26.5 40.2L22.2 42.6C25.5 46.2 30 48.2 35.5 48C46 47.5 54 41 56.5 32Z' fill='%230b0d10' stroke='%23e5e7eb' stroke-opacity='.35' stroke-width='1.4' stroke-linejoin='round' paint-order='stroke'/%3E%3C/svg%3E`;
  }

  if (els.themeModeLabel) els.themeModeLabel.textContent = isDark ? 'Graphite Dark' : 'Ceramic Light';
  els.themeModeBtns.forEach((btn) => {
    const active = btn.dataset.fuModeBtn === cleanMode;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  });

  if (els.themeAccentInput) els.themeAccentInput.value = effectiveAccent;
  if (els.themeAccentHex) els.themeAccentHex.textContent = effectiveAccent;

  els.themeSwatches.forEach((btn) => {
    const color = (btn.dataset.color || '').toLowerCase();
    btn.classList.toggle('is-selected', color === effectiveAccent);
  });

  if (persist) {
    try {
      localStorage.setItem(STORAGE_KEYS.customTheme, JSON.stringify({ mode: cleanMode, accent: customAccent }));
    } catch (_) {}
  }

  syncNativeTheme(isDark ? '#111312' : '#dad7ce', isDark);
  window.dispatchEvent(new CustomEvent('toolagen:theme-change', { detail: { mode: cleanMode, accent: effectiveAccent } }));
}

function setThemeDropdownOpen(open) {
  if (open) {
    if (!els.apiDropdown.hidden) setApiDropdownOpen(false);
    if (els.contactDropdown && !els.contactDropdown.hidden) setContactDropdownOpen(false);
    if (els.notifDropdown && !els.notifDropdown.hidden) setNotifDropdownOpen(false);
    if (els.devTasksDropdown && !els.devTasksDropdown.hidden) setDevTasksDropdownOpen(false);
  }
  els.themeDropdown.hidden = !open;
  els.themeToggleBtn.setAttribute('aria-expanded', String(open));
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

els.themeModeBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    const nextMode = btn.dataset.fuModeBtn === 'dark' ? 'dark' : 'light';
    applyFieldTheme(nextMode, themeState.accent, { persist: true });
  });
});

if (els.themeAccentInput) {
  els.themeAccentInput.addEventListener('input', () => {
    applyFieldTheme(themeState.mode, els.themeAccentInput.value, { persist: true });
  });
}

els.themeSwatches.forEach((btn) => {
  btn.addEventListener('click', () => {
    const color = btn.dataset.color;
    if (!color) return;
    applyFieldTheme(themeState.mode, color, { persist: true });
  });
});

if (els.themeResetBtn) {
  els.themeResetBtn.addEventListener('click', () => {
    try {
      localStorage.removeItem(STORAGE_KEYS.customTheme);
      localStorage.removeItem('wrr_field_unit_mode_v1');
    } catch (_) {}
    applyFieldTheme(DEFAULT_THEME.mode, DEFAULT_THEME.accent);
  });
}

// === Homescreen Pinned & Ordered Topbar Tools ===
const pinnedTabsState = {
  pinned: {},
  order: [],
};

function normalizeTopbarOrder(rawOrder) {
  const defaultIds = getDefaultToolOrder();
  const validSet = new Set(Array.from(tabElsById.keys()));
  const out = [];
  if (Array.isArray(rawOrder)) {
    for (const id of rawOrder) {
      const k = String(id || '');
      if (validSet.has(k) && !out.includes(k)) out.push(k);
    }
  }
  for (const id of defaultIds) {
    if (validSet.has(id) && !out.includes(id)) out.push(id);
  }
  for (const id of validSet) {
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

function loadPinnedTabsPrefs() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEYS.visibleTabs) || 'null');
    if (raw && typeof raw === 'object') {
      for (const k of Object.keys(pinnedTabsState.pinned)) {
        if (k in raw) pinnedTabsState.pinned[k] = Boolean(raw[k]);
      }
    }
  } catch (_) {}
  try {
    const rawOrder = JSON.parse(localStorage.getItem(STORAGE_KEYS.topbarOrder) || 'null');
    pinnedTabsState.order = normalizeTopbarOrder(rawOrder);
  } catch (_) {
    pinnedTabsState.order = normalizeTopbarOrder(null);
  }
}

function savePinnedTabsPrefs() {
  try {
    localStorage.setItem(STORAGE_KEYS.visibleTabs, JSON.stringify(pinnedTabsState.pinned));
  } catch (_) {}
}

function saveTopbarOrderPrefs() {
  try {
    localStorage.setItem(STORAGE_KEYS.topbarOrder, JSON.stringify(pinnedTabsState.order));
  } catch (_) {}
}

function applyPinnedTabsUI() {
  pinnedTabsState.order = normalizeTopbarOrder(pinnedTabsState.order);
  for (const key of pinnedTabsState.order) {
    const tabEl = tabElsById.get(key);
    const isPinned = Boolean(pinnedTabsState.pinned[key]);
    if (tabEl) {
      tabEl.hidden = !isPinned;
      els.toolTabsNav.appendChild(tabEl);
    }
    const pinBtn = homePinBtnsById.get(key);
    if (pinBtn) {
      pinBtn.classList.toggle('is-pinned', isPinned);
      pinBtn.setAttribute('aria-pressed', String(isPinned));
      pinBtn.title = isPinned ? 'Pinned to top bar (click to unpin)' : 'Unpinned from top bar (click to pin)';
    }
  }
  if (els.homeReorderModal && !els.homeReorderModal.hidden) {
    renderHomeReorderList();
  }
  if (typeof syncToolTabsOverflow === 'function') syncToolTabsOverflow();
}

function togglePinnedTool(toolId) {
  if (!(toolId in pinnedTabsState.pinned)) return;
  pinnedTabsState.pinned[toolId] = !pinnedTabsState.pinned[toolId];
  savePinnedTabsPrefs();
  applyPinnedTabsUI();
}

function renderHomeReorderList() {
  if (!els.homeReorderList) return;
  const pinnedOrder = pinnedTabsState.order.filter((id) => Boolean(pinnedTabsState.pinned[id]));
  const unpinnedIds = pinnedTabsState.order.filter((id) => !pinnedTabsState.pinned[id]);

  if (pinnedOrder.length === 0) {
    els.homeReorderList.innerHTML =
      '<div class="home-reorder-empty">No tools pinned yet — click + below to add tools to your top bar.</div>';
  } else {
    els.homeReorderList.innerHTML = pinnedOrder
      .map((id, idx) => {
        const tool = toolsById.get(id);
        if (!tool) return '';
        const catMeta = CATEGORY_META[tool.category || 'war'] || CATEGORY_META.war;
        return `
          <div class="hr-vrow" data-reorder-id="${escapeHtml(id)}">
            <span class="hr-vrow-handle" aria-hidden="true">⋮⋮</span>
            <span class="hr-vrow-idx mono">${idx + 1}</span>
            <span class="hr-vrow-main">${catMeta.iconSvg(14)}<span class="hr-vrow-name">${escapeHtml(tool.name)}</span></span>
            <button type="button" class="hr-mini-btn is-unpin" data-reorder-pin="${escapeHtml(id)}" title="Hide from top bar" aria-label="Hide ${escapeHtml(tool.name)} from top bar">×</button>
          </div>
        `;
      })
      .join('');
  }

  if (els.homeReorderUnpinnedWrap && els.homeReorderUnpinned) {
    els.homeReorderUnpinnedWrap.hidden = unpinnedIds.length === 0;
    els.homeReorderUnpinned.innerHTML = unpinnedIds
      .map((id) => {
        const tool = toolsById.get(id);
        if (!tool) return '';
        const catMeta = CATEGORY_META[tool.category || 'war'] || CATEGORY_META.war;
        return `
          <button type="button" class="hr-unpinned-pill" data-reorder-pin="${escapeHtml(id)}" title="Pin ${escapeHtml(tool.name)} to top bar">
            ${catMeta.iconSvg(12)}
            <span>${escapeHtml(tool.name)}</span>
            <strong class="hr-plus">+</strong>
          </button>
        `;
      })
      .join('');
  }
}

function setHomeReorderPanelOpen(open) {
  if (!els.homeReorderModal || !els.homeReorderBtn) return;
  els.homeReorderModal.hidden = !open;
  els.homeReorderBtn.setAttribute('aria-expanded', String(open));
  document.body.classList.toggle('has-modal-open', open);
  if (open) renderHomeReorderList();
}

function commitReorderDomToState() {
  if (!els.homeReorderList) return;
  const newPinned = Array.from(els.homeReorderList.querySelectorAll('.hr-vrow[data-reorder-id]'))
    .map((el) => el.dataset.reorderId)
    .filter(Boolean);
  const unpinned = pinnedTabsState.order.filter((id) => !pinnedTabsState.pinned[id]);
  const seen = new Set();
  const merged = [];
  for (const id of [...newPinned, ...unpinned, ...pinnedTabsState.order]) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    merged.push(id);
  }
  pinnedTabsState.order = merged;
  saveTopbarOrderPrefs();
  applyPinnedTabsUI();
}

function wireHomeReorderEvents() {
  if (els.homeReorderBtn) {
    els.homeReorderBtn.addEventListener('click', () => {
      setHomeReorderPanelOpen(els.homeReorderModal.hidden);
    });
  }
  if (els.homeReorderDoneBtn) {
    els.homeReorderDoneBtn.addEventListener('click', () => setHomeReorderPanelOpen(false));
  }
  if (els.homeReorderCloseBtn) {
    els.homeReorderCloseBtn.addEventListener('click', () => setHomeReorderPanelOpen(false));
  }
  if (els.homeReorderModal) {
    els.homeReorderModal.addEventListener('click', (e) => {
      if (e.target === els.homeReorderModal) setHomeReorderPanelOpen(false);
    });
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && els.homeReorderModal && !els.homeReorderModal.hidden) {
      setHomeReorderPanelOpen(false);
      els.homeReorderBtn?.focus();
    }
  });
  if (els.homeReorderResetBtn) {
    els.homeReorderResetBtn.addEventListener('click', () => {
      pinnedTabsState.order = getDefaultToolOrder();
      for (const id of pinnedTabsState.order) pinnedTabsState.pinned[id] = true;
      savePinnedTabsPrefs();
      saveTopbarOrderPrefs();
      applyPinnedTabsUI();
    });
  }
  if (els.homeReorderUnpinned) {
    els.homeReorderUnpinned.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-reorder-pin]');
      if (btn) togglePinnedTool(btn.dataset.reorderPin);
    });
  }
  if (els.homeReorderList) {
    let activeDrag = null;

    const cleanupDrag = (commit) => {
      if (!activeDrag) return;
      const { row, ghost, onMove, onUp } = activeDrag;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      ghost.remove();
      row.classList.remove('is-dragging-placeholder');
      document.body.classList.remove('is-hr-dragging');
      activeDrag = null;
      if (commit) commitReorderDomToState();
    };

    els.homeReorderList.addEventListener('click', (e) => {
      const pinBtn = e.target.closest('[data-reorder-pin]');
      if (pinBtn) {
        togglePinnedTool(pinBtn.dataset.reorderPin);
      }
    });

    els.homeReorderList.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (e.target.closest('[data-reorder-pin]')) return;
      const row = e.target.closest('.hr-vrow');
      if (!row) return;
      const list = els.homeReorderList;
      const allRows = list.querySelectorAll('.hr-vrow');
      if (allRows.length < 2) return;

      e.preventDefault();
      const rect = row.getBoundingClientRect();
      const listRect = list.getBoundingClientRect();
      const startY = e.clientY;

      const ghost = row.cloneNode(true);
      ghost.classList.add('hr-drag-ghost');
      ghost.style.left = `${rect.left}px`;
      ghost.style.top = `${rect.top}px`;
      ghost.style.width = `${rect.width}px`;
      ghost.style.height = `${rect.height}px`;
      document.body.appendChild(ghost);

      row.classList.add('is-dragging-placeholder');
      document.body.classList.add('is-hr-dragging');

      const updateNumbers = () => {
        list.querySelectorAll('.hr-vrow .hr-vrow-idx').forEach((el, i) => {
          el.textContent = String(i + 1);
        });
      };

      const onMove = (ev) => {
        if (!activeDrag) return;
        const minTop = listRect.top - 10;
        const maxTop = listRect.bottom - rect.height + 10;
        const clampedTop = Math.max(minTop, Math.min(maxTop, rect.top + (ev.clientY - startY)));
        const dy = clampedTop - rect.top;
        ghost.style.transform = `translate3d(0, ${dy}px, 0)`;

        const ghostCenterY = clampedTop + rect.height / 2;
        const siblings = Array.from(list.querySelectorAll('.hr-vrow:not(.is-dragging-placeholder)'));
        let insertBeforeEl = null;
        for (const sib of siblings) {
          const sr = sib.getBoundingClientRect();
          if (ghostCenterY < sr.top + sr.height / 2) {
            insertBeforeEl = sib;
            break;
          }
        }
        if (insertBeforeEl) {
          if (row.nextElementSibling !== insertBeforeEl) {
            list.insertBefore(row, insertBeforeEl);
            updateNumbers();
          }
        } else if (list.lastElementChild !== row) {
          list.appendChild(row);
          updateNumbers();
        }
      };

      const onUp = () => cleanupDrag(true);

      activeDrag = { row, ghost, onMove, onUp };
      window.addEventListener('pointermove', onMove, { passive: true });
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    });
  }
}

// === DEV-Only Private Local Task List (100% browser localStorage, never committed) ===
const devTasksState = {
  items: [],
  filter: 'all',
  mdOpen: false,
};

function makeDevTaskId() {
  return `t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function loadDevTasks() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEYS.devTasks) || '[]');
    if (Array.isArray(raw)) {
      devTasksState.items = raw
        .filter((it) => it && typeof it === 'object' && typeof it.text === 'string')
        .map((it) => ({ id: String(it.id || makeDevTaskId()), text: it.text, done: Boolean(it.done) }));
    }
  } catch (_) {
    devTasksState.items = [];
  }
}

function saveDevTasks() {
  try {
    localStorage.setItem(STORAGE_KEYS.devTasks, JSON.stringify(devTasksState.items));
  } catch (_) {}
  updateDevTasksBadge();
}

function updateDevTasksBadge() {
  if (!els.devTasksBadge) return;
  const openCount = devTasksState.items.filter((it) => !it.done).length;
  els.devTasksBadge.textContent = String(openCount);
  els.devTasksBadge.hidden = openCount === 0;
}

function exportDevTasksMarkdown() {
  return devTasksState.items.map((it) => `- [${it.done ? 'x' : ' '}] ${it.text}`).join('\n');
}

function renderDevTasks() {
  updateDevTasksBadge();
  if (els.devTasksFilters) {
    els.devTasksFilters.querySelectorAll('[data-dt-filter]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.dtFilter === devTasksState.filter);
    });
  }
  if (els.devTasksMdBox) {
    els.devTasksMdBox.hidden = !devTasksState.mdOpen;
    if (els.devTasksMdBtn) els.devTasksMdBtn.setAttribute('aria-expanded', String(devTasksState.mdOpen));
    if (devTasksState.mdOpen && els.devTasksMdText && document.activeElement !== els.devTasksMdText) {
      els.devTasksMdText.value = exportDevTasksMarkdown();
    }
  }
  if (!els.devTasksList) return;
  const filtered = devTasksState.items.filter((it) => {
    if (devTasksState.filter === 'open') return !it.done;
    if (devTasksState.filter === 'done') return it.done;
    return true;
  });
  if (filtered.length === 0) {
    els.devTasksList.innerHTML = `<div class="dt-empty">${
      devTasksState.items.length === 0
        ? 'No tasks yet. Add one above or click MD to paste a checklist.'
        : 'No tasks match this filter.'
    }</div>`;
    return;
  }
  els.devTasksList.innerHTML = filtered
    .map((it) => {
      const fullIdx = devTasksState.items.indexOf(it);
      return `
        <div class="dt-row${it.done ? ' is-done' : ''}" data-dt-row="${escapeHtml(it.id)}">
          <input type="checkbox" class="dt-chk" data-dt-toggle="${escapeHtml(it.id)}"${it.done ? ' checked' : ''} aria-label="Mark task done" />
          <input type="text" class="dt-text-input" data-dt-edit="${escapeHtml(it.id)}" value="${escapeHtml(it.text)}" aria-label="Edit task" />
          <div class="dt-row-btns">
            <button type="button" class="dt-icon-btn" data-dt-up="${escapeHtml(it.id)}" title="Move up"${fullIdx <= 0 ? ' disabled' : ''}>↑</button>
            <button type="button" class="dt-icon-btn" data-dt-down="${escapeHtml(it.id)}" title="Move down"${fullIdx >= devTasksState.items.length - 1 ? ' disabled' : ''}>↓</button>
            <button type="button" class="dt-icon-btn is-del" data-dt-del="${escapeHtml(it.id)}" title="Delete task">×</button>
          </div>
        </div>
      `;
    })
    .join('');
}

function setDevTasksDropdownOpen(open) {
  if (!els.devTasksDropdown || !els.devTasksToggleBtn) return;
  if (open) {
    if (!els.apiDropdown.hidden) setApiDropdownOpen(false);
    if (!els.themeDropdown.hidden) setThemeDropdownOpen(false);
    if (els.contactDropdown && !els.contactDropdown.hidden) setContactDropdownOpen(false);
    if (els.notifDropdown && !els.notifDropdown.hidden) setNotifDropdownOpen(false);
    renderDevTasks();
  }
  els.devTasksDropdown.hidden = !open;
  els.devTasksToggleBtn.setAttribute('aria-expanded', String(open));
  if (open && els.devTasksInput) {
    setTimeout(() => els.devTasksInput.focus(), 10);
  }
}

function wireDevTasksEvents() {
  if (!els.devTasksToggleBtn || !els.devTasksDropdown) return;
  els.devTasksToggleBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    setDevTasksDropdownOpen(els.devTasksDropdown.hidden);
  });
  if (els.devTasksForm) {
    els.devTasksForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = (els.devTasksInput?.value || '').trim();
      if (!text) return;
      devTasksState.items.unshift({ id: makeDevTaskId(), text, done: false });
      els.devTasksInput.value = '';
      saveDevTasks();
      renderDevTasks();
      els.devTasksInput.focus();
    });
  }
  if (els.devTasksFilters) {
    els.devTasksFilters.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-dt-filter]');
      if (!btn) return;
      devTasksState.filter = btn.dataset.dtFilter || 'all';
      renderDevTasks();
    });
  }
  if (els.devTasksMdBtn) {
    els.devTasksMdBtn.addEventListener('click', () => {
      devTasksState.mdOpen = !devTasksState.mdOpen;
      renderDevTasks();
    });
  }
  if (els.devTasksClearDoneBtn) {
    els.devTasksClearDoneBtn.addEventListener('click', () => {
      devTasksState.items = devTasksState.items.filter((it) => !it.done);
      saveDevTasks();
      renderDevTasks();
    });
  }
  if (els.devTasksCopyMdBtn) {
    els.devTasksCopyMdBtn.addEventListener('click', async () => {
      const md = exportDevTasksMarkdown();
      if (els.devTasksMdText) els.devTasksMdText.value = md;
      try {
        await navigator.clipboard.writeText(md);
        showBanner('Copied private task list as Markdown.', 'success');
      } catch (_) {
        els.devTasksMdText?.select();
      }
    });
  }
  if (els.devTasksImportMdBtn) {
    els.devTasksImportMdBtn.addEventListener('click', () => {
      const raw = els.devTasksMdText?.value || '';
      const parsed = [];
      for (const line of raw.split(/\r?\n/)) {
        const m = /^\s*(?:[-*]\s+)?\[( |x|X)\]\s+(.+?)\s*$/.exec(line);
        if (m) {
          parsed.push({ id: makeDevTaskId(), done: m[1].toLowerCase() === 'x', text: m[2] });
        }
      }
      if (parsed.length === 0) return;
      devTasksState.items = parsed;
      saveDevTasks();
      renderDevTasks();
    });
  }
  if (els.devTasksList) {
    els.devTasksList.addEventListener('change', (e) => {
      const chk = e.target.closest('[data-dt-toggle]');
      if (!chk) return;
      const item = devTasksState.items.find((it) => it.id === chk.dataset.dtToggle);
      if (!item) return;
      item.done = chk.checked;
      saveDevTasks();
      renderDevTasks();
    });
    els.devTasksList.addEventListener('input', (e) => {
      const inp = e.target.closest('[data-dt-edit]');
      if (!inp) return;
      const item = devTasksState.items.find((it) => it.id === inp.dataset.dtEdit);
      if (!item) return;
      item.text = inp.value;
      saveDevTasks();
    });
    els.devTasksList.addEventListener('click', (e) => {
      const del = e.target.closest('[data-dt-del]');
      if (del) {
        devTasksState.items = devTasksState.items.filter((it) => it.id !== del.dataset.dtDel);
        saveDevTasks();
        renderDevTasks();
        return;
      }
      const up = e.target.closest('[data-dt-up]');
      if (up && !up.disabled) {
        const i = devTasksState.items.findIndex((it) => it.id === up.dataset.dtUp);
        if (i > 0) {
          [devTasksState.items[i - 1], devTasksState.items[i]] = [devTasksState.items[i], devTasksState.items[i - 1]];
          saveDevTasks();
          renderDevTasks();
        }
        return;
      }
      const down = e.target.closest('[data-dt-down]');
      if (down && !down.disabled) {
        const i = devTasksState.items.findIndex((it) => it.id === down.dataset.dtDown);
        if (i >= 0 && i < devTasksState.items.length - 1) {
          [devTasksState.items[i + 1], devTasksState.items[i]] = [devTasksState.items[i], devTasksState.items[i + 1]];
          saveDevTasks();
          renderDevTasks();
        }
      }
    });
  }
  document.addEventListener('click', (e) => {
    if (
      els.devTasksDropdown &&
      !els.devTasksDropdown.hidden &&
      els.devTasksWrap &&
      !els.devTasksWrap.contains(e.target)
    ) {
      setDevTasksDropdownOpen(false);
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && els.devTasksDropdown && !els.devTasksDropdown.hidden) {
      setDevTasksDropdownOpen(false);
      els.devTasksToggleBtn.focus();
    }
  });
}

// === Contact / Bug & Suggestion Feedback Menu ===
let contactType = 'suggestion';

function setContactDropdownOpen(open) {
  if (!els.contactDropdown || !els.contactToggleBtn) return;
  if (open) {
    if (!els.apiDropdown.hidden) setApiDropdownOpen(false);
    if (!els.themeDropdown.hidden) setThemeDropdownOpen(false);
    if (els.notifDropdown && !els.notifDropdown.hidden) setNotifDropdownOpen(false);
    if (els.devTasksDropdown && !els.devTasksDropdown.hidden) setDevTasksDropdownOpen(false);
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
    const toolLabel = toolsById.get(state.activeView)?.name || 'Home';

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

// === Tool Tabs, Global Player Bar Sync & Home Navigation ===
function syncGlobalPlayerPanelForView() {
  const view = state.activeView;
  const activeTool = toolsById.get(view);
  const activeInst = toolInstances.get(view);
  const usesPlayer = Boolean(activeTool?.usesPlayerBar);

  els.connectPanel.hidden = !usesPlayer;
  if (!usesPlayer) {
    hideBanner();
    return;
  }

  const supportsManual = Boolean(activeTool?.supportsManualOverride);
  els.toggleManualBtn.hidden = !supportsManual;
  if (!supportsManual) {
    els.manualEditor.hidden = true;
    els.toggleManualBtn.textContent = 'Manual';
  }

  for (const [id, metaEl] of playerMetaElsById.entries()) {
    metaEl.hidden = id !== view;
  }

  if (els.connectKeyHint) els.connectKeyHint.hidden = !Boolean(getActiveApiKey());
  if (state.mode !== 'live') {
    els.lastSyncLabel.textContent = activeTool?.supportsDemoMode
      ? state.mode === 'manual'
        ? 'Mode: Manual stats'
        : 'Demo stats'
      : 'Not loaded';
  }
  els.refreshBtn.disabled = !(state.mode === 'live' || Boolean(activeInst?.hasLoadedData?.()));
}

function setActiveToolTab(tabKey, { skipAutoCarry = false } = {}) {
  const view = VALID_TABS.has(tabKey) ? tabKey : 'home';
  const prevView = state.activeView;
  if (prevView !== view) {
    toolInstances.get(prevView)?.onDeactivate?.();
  }
  state.activeView = view;

  for (const [id, tabEl] of tabElsById.entries()) {
    tabEl.classList.toggle('is-active', id === view);
  }
  const activeTabEl = tabElsById.get(view) || null;
  if (activeTabEl && !activeTabEl.hidden && activeTabEl.scrollIntoView) {
    activeTabEl.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
  }

  els.viewHome.hidden = view !== 'home';
  for (const [id, viewEl] of viewElsById.entries()) {
    viewEl.hidden = id !== view;
  }

  const activeTool = toolsById.get(view);
  document.title = activeTool?.pageTitle || 'Toolagen — WarEra Tools by Bornagen';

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
  toolInstances.get(view)?.onActivate?.({ skipAutoCarry });
}

window.addEventListener('hashchange', () => {
  const hashTab = (window.location.hash || '').replace(/^#/, '').toLowerCase();
  const nextView = VALID_TABS.has(hashTab) ? hashTab : 'home';
  if (nextView !== state.activeView) {
    setActiveToolTab(nextView);
  }
});

els.goHomeBtn.addEventListener('click', () => setActiveToolTab('home'));

// Horizontal scroll & drag support on the topbar tool tabs
const toolTabsNav = els.toolTabsNav;
function syncToolTabsOverflow() {
  if (!toolTabsNav) return;
  toolTabsNav.classList.toggle('has-overflow', toolTabsNav.scrollWidth > toolTabsNav.clientWidth + 2);
}
if (toolTabsNav) {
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

// === Shared Browser Notification, Chime & Native Alert Snapshot ===
function playAlertChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = [659.25, 880];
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
  const onAndroid = isAndroidApp();
  let permState = 'unsupported';
  let labelText = 'In-tab alerts only';

  if (onAndroid) {
    permState = getAndroidPermissionStatus() || 'default';
    labelText =
      permState === 'granted'
        ? 'Android alerts: allowed'
        : permState === 'denied'
          ? 'Android alerts: blocked'
          : 'Android alerts: prompt on enable';
  } else if (typeof window !== 'undefined' && 'Notification' in window) {
    permState = Notification.permission;
    labelText =
      permState === 'granted'
        ? 'Browser alerts: allowed'
        : permState === 'denied'
          ? 'Browser alerts: blocked'
          : 'Browser alerts: prompt on enable';
  }

  for (const inst of toolInstances.values()) {
    inst.onPermissionUpdate?.({ permState, labelText, isAndroid: onAndroid });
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
let activeNotifDisableHandlers = new Map();

function loadUnreadNotifs() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEYS.unreadNotifs) || '[]');
    if (Array.isArray(raw)) {
      unreadNotifs = raw.filter((x) => x && typeof x === 'object' && x.title).slice(-10);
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
  const tool = toolsById.get(channel);
  if (tool) return { tool: tool.id, toolLabel: tool.shortName || tool.name };
  return { tool: channel || 'home', toolLabel: 'Toolagen' };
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

function pushNativeAlertSnapshot() {
  if (!isAndroidApp()) return;
  const isLive = state.mode === 'live' && Boolean(state.player.userId);
  const payload = {
    userId: isLive ? state.player.userId : '',
    username: state.player.username || 'Player',
    apiKey: getActiveApiKey(),
    nextRegenAtMs: state.nextRegenAtMs || 0,
  };
  for (const tool of REGISTERED_TOOLS) {
    if (!tool?.nativeAlertKey) continue;
    const inst = toolInstances.get(tool.id);
    if (typeof inst?.getNativeAlertConfig === 'function') {
      payload[tool.nativeAlertKey] = inst.getNativeAlertConfig();
    }
  }
  syncNativeAlertConfig(payload);
}

function mergeNativeFiredState() {
  const nativeFired = pullNativeFiredState();
  if (!nativeFired || typeof nativeFired !== 'object') return false;
  let changed = false;
  for (const inst of toolInstances.values()) {
    if (inst.mergeNativeFired?.(nativeFired)) {
      changed = true;
    }
  }
  return changed;
}

onAndroidPermissionChange(() => updateNotifPermissionLabel());

onAndroidResume(() => {
  mergeNativeFiredState();
  updateNotifPermissionLabel();
  renderAll();
  for (const inst of toolInstances.values()) {
    inst.onVisibilityOrResume?.();
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    mergeNativeFiredState();
    for (const inst of toolInstances.values()) {
      inst.onVisibilityOrResume?.();
    }
  }
});

// === Topbar Active Notifications Dropdown ===
function setNotifDropdownOpen(open) {
  if (!els.notifDropdown || !els.notifToggleBtn) return;
  if (open) {
    if (!els.apiDropdown.hidden) setApiDropdownOpen(false);
    if (!els.themeDropdown.hidden) setThemeDropdownOpen(false);
    if (els.contactDropdown && !els.contactDropdown.hidden) setContactDropdownOpen(false);
    if (els.devTasksDropdown && !els.devTasksDropdown.hidden) setDevTasksDropdownOpen(false);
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
  const nowMs = Date.now();
  const items = [];
  for (const tool of REGISTERED_TOOLS) {
    const inst = toolInstances.get(tool.id);
    if (typeof inst?.getActiveNotifications === 'function') {
      const toolItems = inst.getActiveNotifications(nowMs);
      if (Array.isArray(toolItems)) items.push(...toolItems);
    }
  }
  return items;
}

function renderNotificationsDropdown() {
  if (!els.notifToggleBtn || !els.notifDropdownList) return;
  const items = getActiveNotificationsList();
  const count = items.length;
  activeNotifDisableHandlers = new Map();
  for (const item of items) {
    if (item?.id && typeof item.onDisable === 'function') {
      activeNotifDisableHandlers.set(item.id, item.onDisable);
    }
  }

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
    const quickLinksHtml = REGISTERED_TOOLS.filter((t) => t.supportsNotifications)
      .map(
        (t) =>
          `<button type="button" class="btn btn-ghost notif-quick-btn" data-notif-jump="${escapeHtml(t.id)}">${escapeHtml(t.shortName || t.name)}</button>`
      )
      .join('');
    els.notifDropdownList.innerHTML = `
      <div class="notif-empty">
        <div>No active notifications right now.</div>
        ${quickLinksHtml ? `<div class="notif-quick-links">${quickLinksHtml}</div>` : ''}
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
      const disableFn = activeNotifDisableHandlers.get(id);
      if (disableFn) disableFn();
      renderNotificationsDropdown();
      return;
    }

    const jumpBtn = e.target.closest('[data-notif-jump]');
    if (jumpBtn) {
      const tool = jumpBtn.dataset.notifJump;
      if (tool && VALID_TABS.has(tool)) {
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

// === Bootstrap & Initialization ===
async function init() {
  // Mount all tools from js/tools-registry.js before restoring state
  pinnedTabsState.pinned = mountRegisteredTools();

  let savedToken = '';
  let savedTab = 'home';
  try {
    const hashTab = (window.location.hash || '').replace(/^#/, '').toLowerCase();
    const storedTab = localStorage.getItem(STORAGE_KEYS.activeTab) || 'home';
    savedTab = VALID_TABS.has(hashTab) ? hashTab : VALID_TABS.has(storedTab) ? storedTab : 'home';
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
  const isLocalPreview =
    typeof window !== 'undefined' &&
    (/^(localhost|127\.0\.0\.1)$/i.test(window.location.hostname || '') || window.location.protocol === 'file:');
  if (els.devTasksWrap) {
    els.devTasksWrap.hidden = !(isDevBuild || isLocalPreview);
    if (!els.devTasksWrap.hidden) {
      loadDevTasks();
      renderDevTasks();
      wireDevTasksEvents();
    }
  }
  if (isAndroidApp()) {
    if (els.footerVersion) els.footerVersion.textContent = `${APP_VERSION.replace('-dev', '')} Android`;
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
    if (els.footerVersion) els.footerVersion.textContent = APP_VERSION;
    if (els.branchSwitchSep) els.branchSwitchSep.hidden = false;
    if (els.branchSwitchLink) {
      els.branchSwitchLink.hidden = false;
      els.branchSwitchLink.href = '../';
      els.branchSwitchLink.textContent = 'Stable (main)';
    }
  } else {
    if (els.footerVersion) els.footerVersion.textContent = APP_VERSION.replace('-dev', '');
    if (els.branchSwitchSep) els.branchSwitchSep.hidden = true;
    if (els.branchSwitchLink) els.branchSwitchLink.hidden = true;
  }

  const savedTheme = loadSavedTheme();
  applyFieldTheme(savedTheme.mode, savedTheme.accent);
  loadPlayerHistory();

  for (const inst of toolInstances.values()) {
    inst.init?.();
  }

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
    if (els.notifDropdown && !els.notifDropdown.hidden) {
      setNotifDropdownOpen(false);
      return true;
    }
    if (els.devTasksDropdown && !els.devTasksDropdown.hidden) {
      setDevTasksDropdownOpen(false);
      return true;
    }
    if (state.activeView !== 'home') {
      setActiveToolTab('home');
      return true;
    }
    return false;
  });

  loadUnreadNotifs();
  loadPinnedTabsPrefs();
  applyPinnedTabsUI();
  wireHomeReorderEvents();
  syncToolTabsOverflow();
  setActiveToolTab(savedTab, { skipAutoCarry: true });
  syncManualInputsFromPlayer();
  updateApiModeUI();
  renderPlayerHistory();
  updateNotifPermissionLabel();
  renderAll();
  initFieldUnit();

  if (savedToken) {
    verifyAndApplyApiKey(savedToken, { isInitialRestore: true });
  } else if (els.identifierInput.value.trim() && PLAYER_TOOLS.has(state.activeView)) {
    handleLoadPlayer(null, { forcedIdentifier: els.identifierInput.value.trim() });
  }

  // Purely client-side 1s tick; full re-render on minute boundaries (ZERO extra API calls)
  let lastMinuteBucket = Math.floor(Date.now() / 60_000);
  setInterval(() => {
    const nowMs = Date.now();
    const minuteBucket = Math.floor(nowMs / 60_000);
    if (minuteBucket !== lastMinuteBucket) {
      lastMinuteBucket = minuteBucket;
      renderAll();
      for (const inst of toolInstances.values()) {
        inst.onMinuteTick?.(nowMs);
      }
    } else {
      for (const inst of toolInstances.values()) {
        inst.onTick?.(nowMs);
      }
      if (els.notifDropdown && !els.notifDropdown.hidden) renderNotificationsDropdown();
    }
  }, 1000);
}

init();
