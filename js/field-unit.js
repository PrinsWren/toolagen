/**
 * WRN-06 Field Unit — Production ES Module
 *
 * Powers the Ceramic Light / Graphite Dark hardware shell around:
 *  - All 8 real live tools mounted by js/app.js
 *  - Real 742-region Natural Earth/Voronoi vector world map
 *  - Physical Light / Dark mode rocker persisted in localStorage
 *  - Persistent channel strip & active module breadcrumb bar
 *  - 4-slot customizable Expansion Bay widgets (Edging synced bidirectionally
 *    with the real Edging Calculator, Active Wars pinging the map, quick ↗ links)
 */

import { WARERA_WORLD_SNAPSHOT } from './world-snapshot.js?v=1.0.53-dev';
import { WARERA_WORLD_GEO } from './world-geo.js?v=1.0.53-dev';
import { syncNativeTheme } from './native-bridge.js?v=1.0.53-dev';

const SVG_NS = 'http://www.w3.org/2000/svg';
const MODE_STORAGE_KEY = 'wrr_field_unit_mode_v1';
const WIDGET_STORAGE_KEY = 'wrr_field_unit_widgets_v1';
const DEFAULT_SLOTS = ['edging', 'wars', 'market', null];

const BANK_ASSIGNMENT = {
  war: [
    { id: 'bounty', code: 'A-01' },
    { id: 'edging', code: 'A-02' },
    { id: 'loot', code: 'A-03' },
  ],
  eco: [
    { id: 'market', code: 'B-01' },
    { id: 'optimizer', code: 'B-02' },
    { id: 'cases', code: 'B-03' },
    { id: 'giveaways', code: 'B-04' },
  ],
  press: [
    { id: 'pressroom', code: 'C-01' },
  ],
};

const TOOL_LABELS = {
  bounty: { code: 'A-01', name: 'Bounty Hunter' },
  edging: { code: 'A-02', name: 'Edging Calculator' },
  loot: { code: 'A-03', name: 'Loot Sniper' },
  market: { code: 'B-01', name: 'Market View' },
  optimizer: { code: 'B-02', name: 'Company Optimizer' },
  cases: { code: 'B-03', name: 'Case Analyser' },
  giveaways: { code: 'B-04', name: 'Giveaway Finder' },
  pressroom: { code: 'C-01', name: 'Pressroom' },
};

const BASE_SCHEME_RGB = {
  red: [188, 98, 92], deeppink: [176, 98, 128], pink: [186, 124, 138],
  orange: [194, 132, 88], deeporange: [188, 108, 82], lightorange: [204, 154, 106],
  amber: [198, 162, 92], yellow: [192, 178, 104], sand: [184, 168, 132],
  brown: [146, 118, 94], lime: [148, 174, 100], lightgreen: [128, 170, 118],
  green: [102, 156, 116], emerald: [88, 152, 130], olive: [130, 142, 88],
  teal: [90, 150, 148], cyan: [96, 158, 172], lightblue: [114, 152, 186],
  blue: [98, 134, 180], indigo: [112, 120, 174], violet: [140, 114, 172],
  purple: [150, 108, 158], gray: [126, 134, 132],
};

const MAP_PALETTES = {
  light: {
    ocean: '#cfd6d1',
    hatchStroke: 'rgba(34,35,32,0.44)',
    sat: 0.48,
    tint: [224, 220, 210],
    tintAmt: 0.40,
    min: 132,
    max: 214,
    neutralFill: '#d8d5cc',
    dimFill: '#dfdcd3',
    focusFill: '#bfcbbd',
    warColor: '#c45238',
    resColor: '#b88b2e',
    warDotStroke: '#f5f4ef',
    upColor: '#3f734c',
    dnColor: '#b8462c',
    warText: '#9e3a23',
    resText: '#855e14',
    resources: {
      gold: '#c79938', diamonds: '#3f8ea8', uranium: '#548e4e',
      lithium: '#8b5ca3', rareEarths: '#ba5a42', coal: '#6b7376',
    },
  },
  dark: {
    ocean: '#161b1a',
    hatchStroke: 'rgba(234,232,224,0.34)',
    sat: 0.62,
    tint: [36, 40, 38],
    tintAmt: 0.24,
    min: 54,
    max: 184,
    neutralFill: '#242927',
    dimFill: '#1d2120',
    focusFill: '#3b4540',
    warColor: '#df6d52',
    resColor: '#dfb567',
    warDotStroke: '#121514',
    upColor: '#7eb68b',
    dnColor: '#df6d52',
    warText: '#f2a18d',
    resText: '#f0d092',
    resources: {
      gold: '#dbb972', diamonds: '#86c5db', uranium: '#8fc789',
      lithium: '#c59ad8', rareEarths: '#db8c76', coal: '#8c9698',
    },
  },
};

const RESOURCE_LABELS = {
  gold: 'Gold', diamonds: 'Diamonds', uranium: 'Uranium',
  lithium: 'Lithium', rareEarths: 'Rare Earths', coal: 'Coal',
};

const WIDGET_CATALOG = [
  { id: 'edging', name: 'Edging Planner', cls: 'war', toolId: 'edging' },
  { id: 'wars', name: 'Active Wars · Ping Map', cls: 'war', toolId: 'bounty' },
  { id: 'market', name: 'Market cc/PP Pulse', cls: 'eco', toolId: 'market' },
  { id: 'loot', name: 'Loot Sniper Drops', cls: 'war', toolId: 'loot' },
  { id: 'optimizer', name: 'Company Optimizer', cls: 'eco', toolId: 'optimizer' },
  { id: 'press', name: 'Giveaways & Pressroom', cls: 'press', toolId: 'giveaways' },
];

const geo = WARERA_WORLD_GEO || { viewBox: '0 0 1000 500', landBg: '', paths: {}, centers: {} };

const state = {
  mode: 'light',
  snap: WARERA_WORLD_SNAPSHOT || { capturedAt: '', countries: {}, regions: [], battles: [] },
  mapMode: 'political',
  showCapitals: false,
  selectedCountryId: null,
  searchQuery: '',
  cam: { scale: 1, x: 0, y: 0 },
  drag: { active: false, moved: false, startX: 0, startY: 0, origX: 0, origY: 0 },
  edgingHours: 6,
  slots: DEFAULT_SLOTS.slice(),
  openPickerSlot: null,
  pingTimer: null,
};

let regionById = new Map();
let battleByRegion = new Map();
let battlesByCountry = new Map();
let countryStats = new Map();
let countryCentroids = new Map();
let countryColorCache = new Map();
const regionPathEls = new Map();

let viewport = null;
let svg = null;
let mapRoot = null;
let layerGrat = null;
let layerLandBg = null;
let layerRegions = null;
let layerOccupied = null;
let layerCapitals = null;
let layerWars = null;
let layerPing = null;
let tooltip = null;
let initialized = false;

function loadMode() {
  try {
    const saved = localStorage.getItem(MODE_STORAGE_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch (_) {}
  return window.__FU_INIT_MODE === 'dark' ? 'dark' : 'light';
}

function saveMode(m) {
  try { localStorage.setItem(MODE_STORAGE_KEY, m); } catch (_) {}
}

function loadSlots() {
  try {
    const raw = JSON.parse(localStorage.getItem(WIDGET_STORAGE_KEY) || 'null');
    if (Array.isArray(raw) && raw.length === 4) return raw;
  } catch (_) {}
  return DEFAULT_SLOTS.slice();
}

function saveSlots() {
  try { localStorage.setItem(WIDGET_STORAGE_KEY, JSON.stringify(state.slots)); } catch (_) {}
}

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function setText(id, text) {
  const el = document.querySelector(`#${id}`);
  if (el) el.textContent = text;
}

function svgEl(tag, attrs) {
  const el = document.createElementNS(SVG_NS, tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  }
  return el;
}

function getPalette() {
  return MAP_PALETTES[state.mode] || MAP_PALETTES.light;
}

function clampByte(n, min, max) {
  return Math.max(min, Math.min(max, Math.round(n)));
}

function countryColor(cid) {
  const key = `${state.mode}:${cid}`;
  if (!countryColorCache.has(key)) {
    const pal = getPalette();
    const c = state.snap.countries[cid];
    const scheme = c ? c[2] : 'gray';
    const accent = c ? c[3] : 'normal';
    const base = BASE_SCHEME_RGB[scheme] || BASE_SCHEME_RGB.gray;
    const mult = accent === 'light' ? 1.1 : accent === 'dark' ? 0.85 : 1.0;
    const lum = 0.299 * base[0] + 0.587 * base[1] + 0.114 * base[2];
    let r = lum + (base[0] - lum) * pal.sat;
    let g = lum + (base[1] - lum) * pal.sat;
    let b = lum + (base[2] - lum) * pal.sat;
    r = (r * (1 - pal.tintAmt) + pal.tint[0] * pal.tintAmt) * mult;
    g = (g * (1 - pal.tintAmt) + pal.tint[1] * pal.tintAmt) * mult;
    b = (b * (1 - pal.tintAmt) + pal.tint[2] * pal.tintAmt) * mult;
    countryColorCache.set(key, `rgb(${clampByte(r, pal.min, pal.max)},${clampByte(g, pal.min, pal.max)},${clampByte(b, pal.min, pal.max)})`);
  }
  return countryColorCache.get(key);
}

function countryName(cid) {
  const c = state.snap.countries[cid];
  return c ? c[0] : cid ? `Country ${cid.slice(-4)}` : 'Unclaimed';
}

/* === 1. LIGHT / DARK HARDWARE MODE ENGINE === */
function applyFieldUnitMode(mode, { persist = true, clearCustom = true } = {}) {
  state.mode = mode === 'dark' ? 'dark' : 'light';
  const isDark = state.mode === 'dark';
  if (clearCustom) document.body.classList.remove('fu-custom-palette');
  document.body.setAttribute('data-fu-mode', state.mode);
  document.documentElement.setAttribute('data-theme', state.mode);

  const rocker = document.getElementById('btn-fu-mode-toggle');
  if (rocker) {
    rocker.setAttribute('aria-pressed', String(isDark));
  }

  const pal = getPalette();
  const oceanRect = document.getElementById('wrr-ocean-rect');
  if (oceanRect) oceanRect.setAttribute('fill', pal.ocean);
  const hatchLine = document.getElementById('wrr-occ-hatch-line');
  if (hatchLine) hatchLine.setAttribute('stroke', pal.hatchStroke);

  syncNativeTheme(isDark ? '#111312' : '#dad7ce', isDark);

  countryColorCache.clear();
  renderTopEmpires();
  renderMapState();
  renderWidgets();

  if (persist) saveMode(state.mode);
}

function wireThemeControls() {
  const rocker = document.getElementById('btn-fu-mode-toggle');
  if (rocker) {
    rocker.addEventListener('click', () => {
      applyFieldUnitMode(state.mode === 'light' ? 'dark' : 'light', { persist: true, clearCustom: true });
    });
  }

  const baseInput = document.getElementById('theme-base-input');
  const accentInput = document.getElementById('theme-accent-input');
  const resetBtn = document.getElementById('btn-theme-reset');
  const swatches = document.querySelectorAll('.theme-swatch');

  const enableCustom = () => {
    document.body.classList.add('fu-custom-palette');
  };
  if (baseInput) baseInput.addEventListener('input', enableCustom);
  if (accentInput) accentInput.addEventListener('input', enableCustom);
  swatches.forEach((b) => b.addEventListener('click', enableCustom));
  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      document.body.classList.remove('fu-custom-palette');
      applyFieldUnitMode(state.mode, { persist: false, clearCustom: true });
    });
  }
}

/* === 2. DISTRIBUTE REAL LIVE TOOL CARDS INTO 3 HARDWARE KEYPAD BANKS === */
function distributeKeypadCards() {
  const src = document.getElementById('home-tools-grid');
  const warBank = document.getElementById('fu-war-tools');
  const ecoBank = document.getElementById('fu-eco-tools');
  const pressBank = document.getElementById('fu-press-tools');
  if (!src || !warBank || !ecoBank || !pressBank) return false;

  const cards = Array.from(src.querySelectorAll('.home-tool-card[data-open-tool]'));
  if (!cards.length) return false;

  const byId = new Map(cards.map((el) => [el.dataset.openTool, el]));
  const placed = new Set();

  const place = (bankEl, list) => {
    for (const item of list) {
      const card = byId.get(item.id);
      if (!card) continue;
      placed.add(item.id);
      const tag = card.querySelector('.home-tool-tag');
      if (tag && !tag.querySelector('.fu-key-code')) {
        const badge = document.createElement('span');
        badge.className = 'fu-key-code';
        badge.textContent = item.code;
        tag.prepend(badge);
      }
      bankEl.appendChild(card);
    }
  };

  place(warBank, BANK_ASSIGNMENT.war);
  place(ecoBank, BANK_ASSIGNMENT.eco);
  place(pressBank, BANK_ASSIGNMENT.press);

  for (const card of cards) {
    if (placed.has(card.dataset.openTool)) continue;
    pressBank.appendChild(card);
  }

  src.classList.add('is-distributed');
  return true;
}

/* === 3. CHANNEL STRIP & ACTIVE MODULE BAR SYNC === */
function openRealTool(toolId) {
  const tab = document.getElementById(`tab-${toolId}`);
  const card = document.querySelector(`.home-tool-card[data-open-tool="${toolId}"]`);
  if (tab) tab.click();
  else if (card) card.click();
}

function wireNavigationSync() {
  const homeKey = document.getElementById('fu-home-key');
  const backBtn = document.getElementById('btn-fu-back-home');
  const realHomeBtn = document.getElementById('btn-go-home');
  const viewHome = document.getElementById('tool-view-home');
  const activeBar = document.getElementById('fu-active-tool-bar');
  const viewsContainer = document.getElementById('tool-views-container');

  const goHome = () => { if (realHomeBtn) realHomeBtn.click(); };
  if (homeKey) homeKey.addEventListener('click', goHome);
  if (backBtn) backBtn.addEventListener('click', goHome);

  const sync = () => {
    const onHome = Boolean(viewHome && !viewHome.hidden);
    if (homeKey) {
      homeKey.classList.toggle('is-active', onHome);
      homeKey.setAttribute('aria-current', onHome ? 'page' : 'false');
    }
    if (activeBar) activeBar.hidden = onHome;

    if (!onHome && viewsContainer) {
      const visibleView = Array.from(viewsContainer.querySelectorAll('.tool-view')).find((el) => !el.hidden);
      if (visibleView) {
        const tid = visibleView.id.replace('tool-view-', '');
        const meta = TOOL_LABELS[tid] || { code: 'MOD', name: tid.toUpperCase() };
        setText('fu-active-module-code', meta.code);
        setText('fu-active-module-label', meta.name);
      }
    }
  };

  sync();
  if (viewHome) {
    new MutationObserver(sync).observe(viewHome, { attributes: true, attributeFilter: ['hidden'] });
  }
  if (viewsContainer) {
    new MutationObserver(sync).observe(viewsContainer, { attributes: true, subtree: true, childList: true, attributeFilter: ['hidden'] });
  }
}

/* === 4. VECTOR WORLD MAP ENGINE (DUAL-THEME) === */
function rebuildIndexes() {
  regionById = new Map();
  battleByRegion = new Map();
  battlesByCountry = new Map();
  countryStats = new Map();
  countryCentroids = new Map();
  countryColorCache = new Map();

  const centAcc = new Map();
  for (const r of state.snap.regions) {
    const [id, , , , cid, initCid, isCap] = r;
    regionById.set(id, r);
    const pt = geo.centers[id];
    if (!countryStats.has(cid)) {
      countryStats.set(cid, { regions: 0, core: 0, occupied: 0, wars: 0, capitalPt: null });
    }
    const st = countryStats.get(cid);
    st.regions += 1;
    if (cid !== initCid) st.occupied += 1;
    else st.core += 1;
    if (isCap && pt) st.capitalPt = pt;
    if (pt) {
      if (!centAcc.has(cid)) centAcc.set(cid, { sx: 0, sy: 0, n: 0 });
      const acc = centAcc.get(cid);
      acc.sx += pt[0];
      acc.sy += pt[1];
      acc.n += 1;
    }
  }

  for (const [cid, acc] of centAcc.entries()) {
    const st = countryStats.get(cid);
    countryCentroids.set(cid, (st && st.capitalPt) || [acc.sx / acc.n, acc.sy / acc.n]);
  }

  let warCount = 0;
  let resCount = 0;
  for (const b of state.snap.battles) {
    const [, regId, atkC, defC, btype] = b;
    battleByRegion.set(regId, b);
    if (btype === 'resistance') resCount += 1;
    else warCount += 1;
    for (const side of [atkC, defC]) {
      if (!side) continue;
      if (!battlesByCountry.has(side)) battlesByCountry.set(side, []);
      battlesByCountry.get(side).push(b);
      if (countryStats.has(side)) countryStats.get(side).wars += 1;
    }
  }

  const totalOcc = state.snap.regions.filter((r) => r[4] !== r[5]).length;
  setText('wrr-stat-summary', `${state.snap.regions.length} reg · ${state.snap.battles.length} wars`);
  setText('wb-occupied', String(totalOcc));
  setText('wb-wars', String(warCount));
  setText('wb-res', String(resCount));

  const snapTimeEl = document.querySelector('#wrr-snap-time');
  if (snapTimeEl && state.snap.capturedAt) {
    const d = new Date(state.snap.capturedAt);
    snapTimeEl.textContent = `UTC ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
  }

  renderTopEmpires();
}

function buildBaseSvg() {
  if (!layerRegions) return;
  if (layerGrat) {
    layerGrat.innerHTML = '';
    for (let x = 100; x < 1000; x += 100) {
      layerGrat.appendChild(svgEl('line', { x1: x, y1: 0, x2: x, y2: 500, class: 'wrr-grat-line' }));
    }
    for (let y = 100; y < 500; y += 100) {
      layerGrat.appendChild(svgEl('line', { x1: 0, y1: y, x2: 1000, y2: y, class: 'wrr-grat-line' }));
    }
  }
  if (layerLandBg && geo.landBg) {
    layerLandBg.innerHTML = '';
    layerLandBg.appendChild(svgEl('path', { d: geo.landBg, class: 'wrr-land-bg' }));
  }

  layerRegions.innerHTML = '';
  regionPathEls.clear();
  const frag = document.createDocumentFragment();
  for (const r of state.snap.regions) {
    const rid = r[0];
    const d = geo.paths[rid];
    if (!d) continue;
    const p = svgEl('path', { d, class: 'wrr-reg', 'data-rid': rid });
    p.addEventListener('pointerenter', (e) => {
      p.classList.add('is-hovered');
      showTooltip(rid, e.clientX, e.clientY);
    });
    p.addEventListener('pointermove', (e) => showTooltip(rid, e.clientX, e.clientY));
    p.addEventListener('pointerleave', () => {
      p.classList.remove('is-hovered');
      if (tooltip) tooltip.hidden = true;
    });
    regionPathEls.set(rid, p);
    frag.appendChild(p);
  }
  layerRegions.appendChild(frag);
}

function renderMapState() {
  if (!layerRegions) return;
  const pal = getPalette();
  const q = state.searchQuery.trim().toLowerCase();
  const hasFilter = Boolean(state.selectedCountryId || q);
  const matchesCountry = (cid) => {
    if (state.selectedCountryId) return cid === state.selectedCountryId;
    if (q) return countryName(cid).toLowerCase().includes(q);
    return true;
  };

  const occFrag = document.createDocumentFragment();
  const capFrag = document.createDocumentFragment();

  for (const r of state.snap.regions) {
    const [rid, , , , cid, initCid, isCap, , resource] = r;
    const el = regionPathEls.get(rid);
    if (!el) continue;

    const isOcc = cid !== initCid;
    const battle = battleByRegion.get(rid);
    const focused = matchesCountry(cid);

    let fill = pal.neutralFill;
    let dimmed = false;

    if (state.mapMode === 'political') {
      fill = countryColor(cid);
      if (hasFilter && !focused) dimmed = true;
    } else if (state.mapMode === 'wars') {
      if (battle) fill = battle[4] === 'resistance' ? pal.resColor : pal.warColor;
      else {
        fill = focused && hasFilter ? pal.focusFill : pal.dimFill;
        dimmed = !battle && hasFilter && !focused;
      }
    } else if (state.mapMode === 'occupied') {
      if (isOcc) {
        fill = countryColor(cid);
        if (hasFilter && !focused) dimmed = true;
      } else {
        fill = pal.dimFill;
        dimmed = true;
      }
    } else if (state.mapMode === 'resources') {
      if (resource && pal.resources[resource]) {
        fill = pal.resources[resource];
        if (hasFilter && !focused) dimmed = true;
      } else {
        fill = pal.dimFill;
        dimmed = true;
      }
    }

    el.style.fill = fill;
    el.classList.toggle('is-dimmed', dimmed);
    el.classList.toggle('is-selected', Boolean(hasFilter && focused));
    el.classList.toggle('is-contested-war', Boolean(battle && battle[4] !== 'resistance' && (state.mapMode === 'political' || state.mapMode === 'wars')));
    el.classList.toggle('is-contested-res', Boolean(battle && battle[4] === 'resistance' && (state.mapMode === 'political' || state.mapMode === 'wars')));

    if (isOcc && (state.mapMode === 'political' || state.mapMode === 'occupied') && (!hasFilter || focused)) {
      const d = geo.paths[rid];
      if (d) occFrag.appendChild(svgEl('path', { d, class: 'wrr-occ-overlay' }));
    }
    if (state.showCapitals && isCap && (!hasFilter || focused)) {
      const pt = geo.centers[rid];
      if (pt) {
        const sz = 4.2;
        capFrag.appendChild(svgEl('rect', {
          x: (pt[0] - sz / 2).toFixed(1),
          y: (pt[1] - sz / 2).toFixed(1),
          width: sz,
          height: sz,
          transform: `rotate(45 ${pt[0].toFixed(1)} ${pt[1].toFixed(1)})`,
          class: 'wrr-cap-diamond',
        }));
      }
    }
  }

  if (layerOccupied) {
    layerOccupied.innerHTML = '';
    layerOccupied.appendChild(occFrag);
  }
  if (layerCapitals) {
    layerCapitals.innerHTML = '';
    layerCapitals.appendChild(capFrag);
    layerCapitals.hidden = !state.showCapitals;
  }

  if (layerWars) {
    layerWars.innerHTML = '';
    if (state.mapMode === 'political' || state.mapMode === 'wars') {
      const warFrag = document.createDocumentFragment();
      for (const b of state.snap.battles) {
        const [, regId, atkC, defC, btype] = b;
        const pt = geo.centers[regId];
        if (!pt) continue;
        const isRes = btype === 'resistance';
        const focused = !hasFilter || matchesCountry(atkC) || matchesCountry(defC);
        const opacity = focused ? 1 : 0.16;

        if (!isRes) {
          const src = countryCentroids.get(atkC);
          if (src) {
            const dist = Math.hypot(pt[0] - src[0], pt[1] - src[1]);
            if (dist > 14 && dist < 720) {
              const mx = (src[0] + pt[0]) / 2;
              const my = (src[1] + pt[1]) / 2 - Math.min(55, dist * 0.22);
              warFrag.appendChild(svgEl('path', {
                d: `M${src[0].toFixed(1)},${src[1].toFixed(1)} Q${mx.toFixed(1)},${my.toFixed(1)} ${pt[0].toFixed(1)},${pt[1].toFixed(1)}`,
                class: 'wrr-war-arc',
                stroke: pal.warColor,
                opacity: (focused ? 0.85 : 0.12).toFixed(2),
              }));
            }
          }
        }

        const color = isRes ? pal.resColor : pal.warColor;
        warFrag.appendChild(svgEl('circle', { cx: pt[0], cy: pt[1], r: state.mapMode === 'wars' ? 5.4 : 4.2, class: 'wrr-war-pulse', stroke: color, opacity }));
        warFrag.appendChild(svgEl('circle', { cx: pt[0], cy: pt[1], r: state.mapMode === 'wars' ? 3.8 : 2.9, fill: color, stroke: pal.warDotStroke, 'stroke-width': 0.9, 'vector-effect': 'non-scaling-stroke', class: 'wrr-war-dot', opacity }));
      }
      layerWars.appendChild(warFrag);
    }
  }

  renderLegend();
}

function renderLegend() {
  const leg = document.getElementById('wrr-legend-meta');
  if (!leg) return;
  const pal = getPalette();
  const prevSnap = leg.querySelector('#wrr-snap-time');
  const snapText = prevSnap ? prevSnap.textContent : 'Snapshot';
  if (state.mapMode === 'resources') {
    leg.innerHTML = `<span class="leg-item"><i style="background:${pal.resources.gold}"></i>Gold</span>
      <span class="leg-item"><i style="background:${pal.resources.diamonds}"></i>Diamonds</span>
      <span class="leg-item"><i style="background:${pal.resources.uranium}"></i>Uranium</span>
      <span class="leg-item"><i style="background:${pal.resources.lithium}"></i>Lithium</span>
      <span class="leg-item"><i style="background:${pal.resources.rareEarths}"></i>Rare</span>
      <span class="leg-item"><i style="background:${pal.resources.coal}"></i>Coal</span>
      <span class="wrr-snap-time" id="wrr-snap-time">${escapeHtml(snapText)}</span>`;
  } else {
    leg.innerHTML = `<span class="leg-item"><i style="background:${pal.warColor}"></i>War</span>
      <span class="leg-item"><i style="background:${pal.resColor}"></i>Resistance</span>
      <span class="leg-item"><i class="leg-occ"></i>Occupied</span>
      <span class="wrr-snap-time" id="wrr-snap-time">${escapeHtml(snapText)}</span>`;
  }
}

function renderTopEmpires() {
  const row = document.getElementById('wrr-empires-row');
  if (!row) return;
  const top = Array.from(countryStats.entries()).sort((a, b) => b[1].regions - a[1].regions).slice(0, 6);
  row.innerHTML = top
    .map(([cid, st]) => `<button type="button" class="wrr-emp-chip${state.selectedCountryId === cid ? ' is-active' : ''}" data-cid="${escapeHtml(cid)}">
      <span class="wrr-emp-dot" style="background:${countryColor(cid)}"></span>
      <span>${escapeHtml(countryName(cid))}</span>
      <span class="mono" style="opacity:.7">${st.regions}</span>
    </button>`)
    .join('');

  row.querySelectorAll('.wrr-emp-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cid = btn.dataset.cid;
      selectCountry(state.selectedCountryId === cid ? null : cid);
    });
  });
}

function selectCountry(cid) {
  state.selectedCountryId = cid || null;
  const card = document.getElementById('wrr-selected-banner');
  const bList = document.getElementById('wrr-sb-battles');
  const pal = getPalette();
  if (card) {
    if (!state.selectedCountryId) {
      card.hidden = true;
    } else {
      const st = countryStats.get(state.selectedCountryId) || { regions: 0, core: 0, occupied: 0, wars: 0 };
      const dot = document.getElementById('wrr-sb-dot');
      if (dot) dot.style.background = countryColor(state.selectedCountryId);
      setText('wrr-sb-name', countryName(state.selectedCountryId));
      const statsEl = document.getElementById('wrr-sb-stats');
      if (statsEl) {
        statsEl.innerHTML = `<span>${st.regions} reg</span><span>${st.core} core</span><span>${st.occupied} occ</span><span style="color:${st.wars ? pal.warText : 'inherit'}">${st.wars} battles</span>`;
      }
      if (bList) {
        const cbattles = battlesByCountry.get(state.selectedCountryId) || [];
        if (cbattles.length > 0) {
          bList.hidden = false;
          bList.innerHTML = cbattles.slice(0, 4).map((b) => {
            const reg = regionById.get(b[1]);
            const isRes = b[4] === 'resistance';
            return `<button type="button" class="wrr-ic-battle-btn" data-focus-rid="${escapeHtml(b[1])}">
              <span>${escapeHtml(reg ? reg[1] : 'Front')}</span>
              <span class="mono" style="color:${isRes ? pal.resText : pal.warText}">${isRes ? 'RES' : 'WAR'} ${b[5]}–${b[6]}</span>
            </button>`;
          }).join('');
          bList.querySelectorAll('[data-focus-rid]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
              e.stopPropagation();
              focusOnRegion(btn.dataset.focusRid, 2.8);
            });
          });
        } else {
          bList.hidden = true;
          bList.innerHTML = '';
        }
      }
      card.hidden = false;
    }
  }
  renderTopEmpires();
  renderMapState();
}

function applyTransform() {
  if (mapRoot) {
    mapRoot.setAttribute('transform', `translate(${state.cam.x.toFixed(1)},${state.cam.y.toFixed(1)}) scale(${state.cam.scale.toFixed(3)})`);
  }
}

function clampPan() {
  const maxPanX = 1000 * (state.cam.scale - 1);
  const maxPanY = 500 * (state.cam.scale - 1);
  state.cam.x = Math.max(-maxPanX, Math.min(0, state.cam.x));
  state.cam.y = Math.max(-maxPanY, Math.min(0, state.cam.y));
}

function zoomAt(factor, svgX = 500, svgY = 250) {
  const next = Math.max(1, Math.min(8, state.cam.scale * factor));
  const ratio = next / state.cam.scale;
  state.cam.x = svgX - (svgX - state.cam.x) * ratio;
  state.cam.y = svgY - (svgY - state.cam.y) * ratio;
  state.cam.scale = next;
  clampPan();
  applyTransform();
}

function focusOnRegion(rid, targetScale = 3.0) {
  const pt = geo.centers[rid];
  if (!pt) return;
  state.cam.scale = Math.max(state.cam.scale, targetScale);
  state.cam.x = 500 - pt[0] * state.cam.scale;
  state.cam.y = 250 - pt[1] * state.cam.scale;
  clampPan();
  applyTransform();
  if (layerPing) {
    layerPing.innerHTML = '';
    layerPing.appendChild(svgEl('circle', { cx: pt[0], cy: pt[1], r: 6, class: 'wrr-ping-ring', stroke: getPalette().warColor }));
    clearTimeout(state.pingTimer);
    state.pingTimer = setTimeout(() => { layerPing.innerHTML = ''; }, 3400);
  }
}

function clientToSvg(clientX, clientY) {
  if (!svg) return { x: 500, y: 250 };
  const pt = svg.createSVGPoint();
  pt.x = clientX;
  pt.y = clientY;
  const ctm = svg.getScreenCTM();
  return ctm ? pt.matrixTransform(ctm.inverse()) : { x: 500, y: 250 };
}

function showTooltip(rid, clientX, clientY) {
  if (!tooltip || !viewport) return;
  const r = regionById.get(rid);
  if (!r) { tooltip.hidden = true; return; }
  const [id, name, , , cid, initCid, isCap, dev, resource] = r;
  const battle = battleByRegion.get(id);
  const resTag = resource ? ` · ${RESOURCE_LABELS[resource] || resource}` : '';
  const capTag = isCap ? ' · ★ Capital' : '';
  const occHtml = cid !== initCid ? `<div class="tt-row">Occupied from <b>${escapeHtml(countryName(initCid))}</b></div>` : '';
  const battleHtml = battle
    ? `<div class="tt-battle${battle[4] === 'resistance' ? ' is-res' : ''}">${battle[4] === 'resistance' ? 'RESISTANCE' : 'ACTIVE WAR'}: ${escapeHtml(countryName(battle[2]))} vs ${escapeHtml(countryName(battle[3]))} (${battle[5]}–${battle[6]})</div>`
    : '';
  tooltip.innerHTML = `<div class="tt-region">${escapeHtml(name)}</div>
    <div class="tt-row">Controller: <b>${escapeHtml(countryName(cid))}</b>${capTag}</div>
    ${occHtml}
    <div class="tt-row">Dev ${dev}${escapeHtml(resTag)}</div>
    ${battleHtml}`;
  tooltip.hidden = false;

  const vr = viewport.getBoundingClientRect();
  let left = clientX - vr.left + 14;
  let top = clientY - vr.top + 14;
  if (left + 250 > vr.width) left = Math.max(8, clientX - vr.left - 256);
  if (top + 115 > vr.height) top = Math.max(8, clientY - vr.top - 110);
  tooltip.style.left = `${left}px`;
  tooltip.style.top = `${top}px`;
}

function wireMapEvents() {
  if (viewport) {
    viewport.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.wrr-intel-card, button, input, a')) return;
      const sp = clientToSvg(e.clientX, e.clientY);
      state.drag = { active: true, moved: false, startX: sp.x, startY: sp.y, origX: state.cam.x, origY: state.cam.y };
      viewport.classList.add('is-dragging');
    });
    window.addEventListener('pointermove', (e) => {
      if (!state.drag.active) return;
      const sp = clientToSvg(e.clientX, e.clientY);
      const dx = sp.x - state.drag.startX;
      const dy = sp.y - state.drag.startY;
      if (Math.hypot(dx, dy) > 3) state.drag.moved = true;
      state.cam.x = state.drag.origX + dx;
      state.cam.y = state.drag.origY + dy;
      clampPan();
      applyTransform();
    });
    window.addEventListener('pointerup', (e) => {
      if (!state.drag.active) return;
      const moved = state.drag.moved;
      state.drag.active = false;
      viewport.classList.remove('is-dragging');
      if (!moved && !e.target.closest('.wrr-intel-card, button, input, a')) {
        const regEl = e.target.closest('.wrr-reg');
        if (regEl) {
          const r = regionById.get(regEl.dataset.rid);
          if (r) selectCountry(state.selectedCountryId === r[4] ? null : r[4]);
        } else if (e.target.closest('#wrr-map-svg')) {
          selectCountry(null);
        }
      }
    });
    viewport.addEventListener('wheel', (e) => {
      e.preventDefault();
      const sp = clientToSvg(e.clientX, e.clientY);
      zoomAt(e.deltaY < 0 ? 1.24 : 0.8, sp.x, sp.y);
    }, { passive: false });
  }

  const bind = (id, fn) => { const el = document.querySelector(`#${id}`); if (el) el.addEventListener('click', fn); };
  bind('btn-zoom-in', () => zoomAt(1.35));
  bind('btn-zoom-out', () => zoomAt(0.74));
  bind('btn-zoom-reset', () => { state.cam = { scale: 1, x: 0, y: 0 }; applyTransform(); selectCountry(null); });
  bind('btn-clear-country', () => selectCountry(null));

  document.querySelectorAll('.wrr-lpill[data-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.mapMode = btn.dataset.mode;
      document.querySelectorAll('.wrr-lpill[data-mode]').forEach((b) => b.classList.toggle('is-active', b === btn));
      renderMapState();
    });
  });

  const capBtn = document.getElementById('btn-toggle-capitals');
  if (capBtn) {
    capBtn.addEventListener('click', () => {
      state.showCapitals = !state.showCapitals;
      capBtn.classList.toggle('is-active', state.showCapitals);
      capBtn.setAttribute('aria-pressed', String(state.showCapitals));
      renderMapState();
    });
  }

  const searchInput = document.getElementById('wrr-country-search');
  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      state.searchQuery = e.target.value;
      state.selectedCountryId = null;
      const card = document.getElementById('wrr-selected-banner');
      if (card) card.hidden = true;
      renderMapState();
    });
  }

  const syncBtn = document.getElementById('btn-sync-live');
  if (syncBtn) {
    syncBtn.addEventListener('click', async () => {
      syncBtn.disabled = true;
      syncBtn.textContent = 'Syncing…';
      try {
        const trpc = async (proc, inp) => {
          const u = `https://api2.warera.io/trpc/${encodeURIComponent(proc)}?input=${encodeURIComponent(JSON.stringify(inp))}`;
          const res = await fetch(u, { method: 'GET', headers: { Accept: 'application/json' }, credentials: 'omit' });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const j = await res.json();
          const d = j && j.result ? j.result.data : null;
          return d && typeof d === 'object' && 'json' in d ? d.json : d;
        };
        const [regionsObj, countriesList, battlesRes] = await Promise.all([
          trpc('region.getRegionsObject', {}),
          trpc('country.getAllCountries', {}),
          trpc('battle.getBattles', { isActive: true, limit: 100 }),
        ]);
        const countries = {};
        for (const c of Array.isArray(countriesList) ? countriesList : []) {
          if (!c || !c._id) continue;
          countries[String(c._id)] = [String(c.name || ''), String(c.code || '').toLowerCase(), String(c.scheme || 'gray').toLowerCase(), String(c.mapAccent || 'normal').toLowerCase()];
        }
        const regions = [];
        for (const [rid, r] of Object.entries(regionsObj || {})) {
          if (!r || !Array.isArray(r.position) || r.position.length !== 2) continue;
          regions.push([String(rid), String(r.name || ''), +Number(r.position[0]).toFixed(1), +Number(r.position[1]).toFixed(1), String(r.country || ''), String(r.initialCountry || r.country || ''), r.isCapital ? 1 : 0, +Number(r.development || 0).toFixed(1), String(r.strategicResource || '')]);
        }
        const bItems = battlesRes && Array.isArray(battlesRes.items) ? battlesRes.items : Array.isArray(battlesRes) ? battlesRes : [];
        const battles = bItems.map((b) => [String(b._id || ''), String((b.defender && b.defender.region) || ''), String((b.attacker && b.attacker.country) || ''), String((b.defender && b.defender.country) || ''), String(b.type || 'war'), Number((b.attacker && b.attacker.wonRoundsCount) || 0), Number((b.defender && b.defender.wonRoundsCount) || 0), Math.round(Number((b.attacker && b.attacker.damages) || 0)), Math.round(Number((b.defender && b.defender.damages) || 0))]).filter((b) => b[0] && b[1]);
        state.snap = { capturedAt: new Date().toISOString(), countries, regions, battles };
        rebuildIndexes();
        renderMapState();
        renderWidgets();
        syncBtn.textContent = '✓ Live';
        setTimeout(() => { syncBtn.textContent = '↻ Sync'; }, 1800);
      } catch (_) {
        syncBtn.textContent = 'Offline';
        setTimeout(() => { syncBtn.textContent = '↻ Sync'; }, 2000);
      } finally {
        syncBtn.disabled = false;
      }
    });
  }
}

/* === 5. EXPANSION BAY: 4 CUSTOMIZABLE WIDGETS SYNCED WITH REAL TOOLS === */
function readLiveEdgingStats() {
  const hpCur = parseFloat(document.getElementById('m-hp-cur')?.value) || 92;
  const hpMax = Math.max(10, parseFloat(document.getElementById('m-hp-max')?.value) || 100);
  const hpRegen = parseFloat(document.getElementById('m-hp-regen')?.value) || 10;
  const fdCur = parseFloat(document.getElementById('m-food-cur')?.value) || 7.4;
  const fdMax = Math.max(1, parseFloat(document.getElementById('m-food-max')?.value) || 8);
  const fdRegen = parseFloat(document.getElementById('m-food-regen')?.value) || 0.8;
  const realSlider = document.getElementById('hours-slider');
  const hrs = realSlider ? parseFloat(realSlider.value) : state.edgingHours;
  return { hpCur, hpMax, hpRegen, fdCur, fdMax, fdRegen, hrs: Number.isFinite(hrs) ? hrs : state.edgingHours };
}

function widgetContent(id) {
  const pal = getPalette();
  if (id === 'edging') {
    const s = readLiveEdgingStats();
    const t = s.hrs;
    const hpT = Math.max(0, s.hpMax - t * s.hpRegen);
    const hpS = Math.max(0, Math.min(s.hpCur, +(s.hpCur - hpT).toFixed(1)));
    const fT = Math.max(0, +(s.fdMax - t * s.fdRegen).toFixed(1));
    const fS = Math.max(0, Math.min(s.fdCur, +(s.fdCur - fT).toFixed(1)));
    return {
      title: 'Edging Planner', cls: 'war', toolId: 'edging',
      html: `<div class="w-edg-row">
        <div class="w-edg-top mono"><span>HP (${s.hpCur}/${s.hpMax})</span><strong style="color:${pal.warText}" id="ww-hp">${hpS} HP</strong></div>
        <div class="w-bar hp"><i id="ww-hp-fill" style="width:${Math.min(100, s.hpCur / s.hpMax * 100).toFixed(1)}%"></i><b id="ww-hp-pin" style="left:${Math.min(100, hpT / s.hpMax * 100).toFixed(1)}%"></b></div>
      </div>
      <div class="w-edg-row">
        <div class="w-edg-top mono"><span>Food (${s.fdCur}/${s.fdMax})</span><strong style="color:${pal.resText}" id="ww-fd">${fS.toFixed(1)} Food</strong></div>
        <div class="w-bar fd"><i id="ww-fd-fill" style="width:${Math.min(100, s.fdCur / s.fdMax * 100).toFixed(1)}%"></i><b id="ww-fd-pin" style="left:${Math.min(100, fT / s.fdMax * 100).toFixed(1)}%"></b></div>
      </div>
      <div class="w-edg-foot">
        <div class="w-edg-top mono" style="font-size:10px"><span>Away (synced)</span><strong style="color:${pal.upColor}" id="ww-hrs">${Number.isInteger(t) ? t : t.toFixed(1)}h</strong></div>
        <input type="range" class="w-slider" id="ww-slider" min="0" max="16" step="0.5" value="${t}" aria-label="Away time hours" />
      </div>`,
    };
  }
  if (id === 'wars') {
    const top = state.snap.battles.slice(0, 3);
    return {
      title: 'Active Wars · Ping', cls: 'war', toolId: 'bounty',
      html: top.length
        ? top.map((b) => {
            const reg = regionById.get(b[1]);
            return `<button type="button" class="w-list-btn" data-ping="${escapeHtml(b[1])}">
              <span class="wl-main"><strong>${escapeHtml(reg ? reg[1] : 'Front')}</strong><span>${escapeHtml(countryName(b[2]))} vs ${escapeHtml(countryName(b[3]))}</span></span>
              <span class="mono" style="color:${b[4] === 'resistance' ? pal.resText : pal.warText}">${b[4] === 'resistance' ? 'RES' : 'WAR'} ${b[5]}–${b[6]}</span>
            </button>`;
          }).join('')
        : '<div style="font-size:11px;color:var(--text-dim)">No active battles in snapshot.</div>',
    };
  }
  if (id === 'market') {
    return {
      title: 'Market cc/PP Pulse', cls: 'eco', toolId: 'market',
      html: `<div class="w-kv-row mono"><span>Iron</span><svg width="44" height="14" aria-hidden="true"><polyline fill="none" stroke="${pal.upColor}" stroke-width="1.7" points="0,11 15,9 29,6 44,3"/></svg><span>1.42 <span class="up">+4.2%</span></span></div>
        <div class="w-kv-row mono"><span>Steak</span><svg width="44" height="14" aria-hidden="true"><polyline fill="none" stroke="${pal.upColor}" stroke-width="1.7" points="0,10 15,9 29,8 44,5"/></svg><span>0.88 <span class="up">+1.1%</span></span></div>
        <div class="w-kv-row mono"><span>Oil</span><svg width="44" height="14" aria-hidden="true"><polyline fill="none" stroke="${pal.dnColor}" stroke-width="1.7" points="0,4 15,6 29,9 44,11"/></svg><span>2.15 <span class="dn">-0.8%</span></span></div>`,
    };
  }
  if (id === 'loot') {
    return {
      title: 'Loot Sniper Drops', cls: 'war', toolId: 'loot',
      html: `<div class="w-kv-row"><span><strong>Rare Weapon</strong> · 38k</span><span class="mono up">Ready</span></div>
        <div class="w-kv-row"><span><strong>Epic Helmet</strong> · 115k</span><span class="mono" style="color:${pal.resText}">Steak</span></div>
        <div class="w-kv-row"><span><strong>Boots</strong> · 14k dmg</span><span class="mono up">Ready</span></div>`,
    };
  }
  if (id === 'optimizer') {
    return {
      title: 'Company Optimizer', cls: 'eco', toolId: 'optimizer',
      html: `<div class="w-kv-row mono"><span>Projected Gain</span><strong class="up">+14.2 cc/day</strong></div>
        <div class="w-kv-row mono"><span>Item Switches</span><span>1 pending</span></div>
        <div class="w-kv-row mono"><span>Hammer Swaps</span><span>2 upgrades</span></div>`,
    };
  }
  return {
    title: 'Giveaways & Press', cls: 'press', toolId: 'giveaways',
    html: `<div class="w-kv-row"><span>Active Giveaways</span><strong class="mono up">4 unjoined</strong></div>
      <div class="w-kv-row"><span>Local Drafts</span><strong class="mono">2 saved</strong></div>
      <div class="w-kv-row"><span>Studio</span><span>Pressroom Ready</span></div>`,
  };
}

function renderWidgets() {
  const grid = document.getElementById('fu-widgets-grid');
  if (!grid) return;

  grid.innerHTML = state.slots
    .map((wid, idx) => {
      const pickerOpen = state.openPickerSlot === idx;
      const pickerHtml = pickerOpen
        ? `<div class="w-picker" role="menu">
            ${WIDGET_CATALOG.map((w) => `<button type="button" class="w-pick-opt${w.id === wid ? ' is-current' : ''}" data-pick="${w.id}" data-slot="${idx}"><span>${w.name}</span><span class="mono" style="font-size:9.5px;opacity:.65">${w.cls.toUpperCase()}</span></button>`).join('')}
          </div>`
        : '';

      if (!wid) {
        return `<div class="fu-widget is-empty" data-open-picker="${idx}" role="button" tabindex="0">
          <div class="empty-plus">+</div>
          <div class="empty-label">Add Module</div>
          <div class="empty-sub">Pin a tool snapshot</div>
          ${pickerHtml}
        </div>`;
      }

      const content = widgetContent(wid);
      return `<article class="fu-widget" data-slot-card="${idx}">
        <div class="w-head">
          <span class="w-title ${content.cls}">${escapeHtml(content.title)}</span>
          <div class="w-actions">
            <button type="button" class="w-act-btn" data-open-real="${content.toolId}" title="Open full tool">↗</button>
            <button type="button" class="w-act-btn" data-open-picker="${idx}" title="Swap module">⇄</button>
            <button type="button" class="w-act-btn" data-clear-slot="${idx}" title="Remove module">×</button>
          </div>
        </div>
        ${content.html}
        ${pickerHtml}
      </article>`;
    })
    .join('');

  grid.querySelectorAll('[data-open-real]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      openRealTool(el.dataset.openReal);
    });
  });

  grid.querySelectorAll('[data-open-picker]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const idx = Number(el.dataset.openPicker);
      state.openPickerSlot = state.openPickerSlot === idx ? null : idx;
      renderWidgets();
    });
  });

  grid.querySelectorAll('[data-clear-slot]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      state.slots[Number(el.dataset.clearSlot)] = null;
      state.openPickerSlot = null;
      saveSlots();
      renderWidgets();
    });
  });

  grid.querySelectorAll('[data-pick]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      state.slots[Number(el.dataset.slot)] = el.dataset.pick;
      state.openPickerSlot = null;
      saveSlots();
      renderWidgets();
    });
  });

  grid.querySelectorAll('[data-ping]').forEach((el) => {
    el.addEventListener('click', () => {
      const rid = el.dataset.ping;
      const reg = regionById.get(rid);
      if (!reg) return;
      if (state.mapMode !== 'political' && state.mapMode !== 'wars') {
        state.mapMode = 'wars';
        document.querySelectorAll('.wrr-lpill[data-mode]').forEach((b) => b.classList.toggle('is-active', b.dataset.mode === 'wars'));
      }
      selectCountry(reg[4]);
      focusOnRegion(rid, 3.0);
    });
  });

  const wwSlider = grid.querySelector('#ww-slider');
  if (wwSlider) {
    wwSlider.addEventListener('input', () => {
      const t = parseFloat(wwSlider.value);
      state.edgingHours = t;
      const realSlider = document.getElementById('hours-slider');
      if (realSlider) {
        realSlider.value = String(t);
        realSlider.dispatchEvent(new Event('input', { bubbles: true }));
      }
      updateEdgingWidgetNumbers(t);
    });
  }
}

function updateEdgingWidgetNumbers(overrideHours) {
  const grid = document.getElementById('fu-widgets-grid');
  if (!grid) return;
  const s = readLiveEdgingStats();
  const t = typeof overrideHours === 'number' ? overrideHours : s.hrs;
  const hpT = Math.max(0, s.hpMax - t * s.hpRegen);
  const hpS = Math.max(0, Math.min(s.hpCur, +(s.hpCur - hpT).toFixed(1)));
  const fT = Math.max(0, +(s.fdMax - t * s.fdRegen).toFixed(1));
  const fS = Math.max(0, Math.min(s.fdCur, +(s.fdCur - fT).toFixed(1)));
  const hpEl = grid.querySelector('#ww-hp');
  const fdEl = grid.querySelector('#ww-fd');
  const hrsEl = grid.querySelector('#ww-hrs');
  if (hpEl) hpEl.textContent = `${hpS} HP`;
  if (fdEl) fdEl.textContent = `${fS.toFixed(1)} Food`;
  if (hrsEl) hrsEl.textContent = `${Number.isInteger(t) ? t : t.toFixed(1)}h`;
  const hpPin = grid.querySelector('#ww-hp-pin');
  const fdPin = grid.querySelector('#ww-fd-pin');
  const hpFill = grid.querySelector('#ww-hp-fill');
  const fdFill = grid.querySelector('#ww-fd-fill');
  if (hpPin) hpPin.style.left = `${Math.min(100, hpT / s.hpMax * 100).toFixed(1)}%`;
  if (fdPin) fdPin.style.left = `${Math.min(100, fT / s.fdMax * 100).toFixed(1)}%`;
  if (hpFill) hpFill.style.width = `${Math.min(100, s.hpCur / s.hpMax * 100).toFixed(1)}%`;
  if (fdFill) fdFill.style.width = `${Math.min(100, s.fdCur / s.fdMax * 100).toFixed(1)}%`;
  const sl = grid.querySelector('#ww-slider');
  if (sl && document.activeElement !== sl) sl.value = String(t);
}

function tickTelemetry() {
  const realTick = document.getElementById('next-tick-countdown');
  const realText = realTick && realTick.textContent ? realTick.textContent.trim() : '';
  if (realText && realText !== '--:--') {
    setText('fu-next-tick', realText);
  } else {
    const now = new Date();
    const secs = (59 - now.getUTCMinutes()) * 60 + (59 - now.getUTCSeconds());
    setText('fu-next-tick', `${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`);
  }

  const playerName = document.getElementById('display-username')?.textContent?.trim();
  if (playerName) setText('fu-active-player-chip', playerName);

  const grid = document.getElementById('fu-widgets-grid');
  if (grid && grid.querySelector('#ww-slider')) {
    updateEdgingWidgetNumbers();
  }
}

export function initFieldUnit() {
  if (initialized) return;
  initialized = true;

  state.mode = loadMode();
  state.slots = loadSlots();

  viewport = document.getElementById('wrr-map-viewport');
  svg = document.getElementById('wrr-map-svg');
  mapRoot = document.getElementById('wrr-map-root');
  layerGrat = document.getElementById('wrr-layer-graticule');
  layerLandBg = document.getElementById('wrr-layer-landbg');
  layerRegions = document.getElementById('wrr-layer-regions');
  layerOccupied = document.getElementById('wrr-layer-occupied');
  layerCapitals = document.getElementById('wrr-layer-capitals');
  layerWars = document.getElementById('wrr-layer-wars');
  layerPing = document.getElementById('wrr-layer-ping');
  tooltip = document.getElementById('wrr-map-tooltip');

  wireThemeControls();
  rebuildIndexes();
  buildBaseSvg();
  applyFieldUnitMode(state.mode, { persist: false, clearCustom: false });
  applyTransform();
  wireMapEvents();

  const resetBtn = document.getElementById('btn-reset-widgets');
  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      state.slots = DEFAULT_SLOTS.slice();
      state.openPickerSlot = null;
      saveSlots();
      renderWidgets();
    });
  }

  document.addEventListener('click', () => {
    if (state.openPickerSlot !== null) {
      state.openPickerSlot = null;
      renderWidgets();
    }
  });

  renderWidgets();
  distributeKeypadCards();
  wireNavigationSync();
  tickTelemetry();
  setInterval(tickTelemetry, 600);
}
