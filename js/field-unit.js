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

import { WARERA_WORLD_SNAPSHOT } from './world-snapshot.js?v=1.0.85-dev';
import { WARERA_WORLD_GEO } from './world-geo.js?v=1.0.85-dev';
import { trpcGet, trpcBatchGet } from './warera-api.js?v=1.0.85-dev';

const SVG_NS = 'http://www.w3.org/2000/svg';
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

// Exact official WarEra color scheme hex values (from app.warera.io palette)
const WARERA_SCHEME_HEX = {
  light: {
    red: { light: '#CE5053', normal: '#BE4347', dark: '#9F383B' },
    deeporange: { light: '#C15F50', normal: '#B15244', dark: '#944539' },
    orange: { light: '#BC6542', normal: '#AC5835', dark: '#904A2D' },
    lightorange: { light: '#A8743A', normal: '#99672D', dark: '#805626' },
    amber: { light: '#9B7B37', normal: '#8D6E2A', dark: '#765C24' },
    yellow: { light: '#838637', normal: '#76782A', dark: '#636423' },
    olive: { light: '#80836A', normal: '#73765D', dark: '#60624E' },
    lime: { light: '#708A56', normal: '#647D4A', dark: '#53683E' },
    lightgreen: { light: '#559150', normal: '#488444', dark: '#3C6E39' },
    green: { light: '#43935D', normal: '#368651', dark: '#2E7044' },
    emerald: { light: '#2C9569', normal: '#1A885C', dark: '#18714D' },
    teal: { light: '#2A9381', normal: '#178574', dark: '#166F61' },
    cyan: { light: '#2B8F9A', normal: '#19828C', dark: '#176C75' },
    lightblue: { light: '#2987C8', normal: '#1879B8', dark: '#16659A' },
    blue: { light: '#4479EA', normal: '#386BDA', dark: '#2F5AB6' },
    indigo: { light: '#7563FB', normal: '#6955EA', dark: '#5747C3' },
    purple: { light: '#915FDE', normal: '#8452CE', dark: '#6E44AC' },
    violet: { light: '#9E60C6', normal: '#9053B7', dark: '#784699' },
    pink: { light: '#B558A8', normal: '#A64B99', dark: '#8A3F80' },
    deeppink: { light: '#D04A68', normal: '#C03C5C', dark: '#A1334C' },
    brown: { light: '#857E7C', normal: '#78726F', dark: '#645F5D' },
    sand: { light: '#818174', normal: '#747467', dark: '#606156' },
    gray: { light: '#5F8890', normal: '#537B83', dark: '#45666D' },
  },
  dark: {
    red: { light: '#8A3133', normal: '#75292B', dark: '#602223' },
    deeporange: { light: '#813B31', normal: '#6D3229', dark: '#592921' },
    orange: { light: '#7D4027', normal: '#6A3620', dark: '#562C1A' },
    lightorange: { light: '#6F4A21', normal: '#5E3F1C', dark: '#4D3317' },
    amber: { light: '#664F1F', normal: '#56431A', dark: '#463615' },
    yellow: { light: '#55571F', normal: '#48491A', dark: '#3B3C15' },
    olive: { light: '#535543', normal: '#464839', dark: '#393A2E' },
    lime: { light: '#485A35', normal: '#3D4C2D', dark: '#313E24' },
    lightgreen: { light: '#345F31', normal: '#2C5029', dark: '#244222' },
    green: { light: '#27613A', normal: '#215231', dark: '#1B4328' },
    emerald: { light: '#156243', normal: '#135338', dark: '#10442E' },
    teal: { light: '#146054', normal: '#115147', dark: '#0F423A' },
    cyan: { light: '#155E66', normal: '#124F56', dark: '#104146' },
    lightblue: { light: '#145886', normal: '#114A71', dark: '#0F3C5C' },
    blue: { light: '#284E9E', normal: '#224286', dark: '#1B366D' },
    indigo: { light: '#4B3EAA', normal: '#3F3490', dark: '#332B76' },
    purple: { light: '#5F3B96', normal: '#50327F', dark: '#422968' },
    violet: { light: '#683C84', normal: '#583370', dark: '#48295C' },
    pink: { light: '#78366F', normal: '#662E5E', dark: '#53254D' },
    deeppink: { light: '#8B2C42', normal: '#762538', dark: '#611E2D' },
    brown: { light: '#575250', normal: '#494544', dark: '#3B3837' },
    sand: { light: '#53544A', normal: '#46473F', dark: '#393A33' },
    gray: { light: '#3C595E', normal: '#324B50', dark: '#293D41' },
  },
};

const MAP_PALETTES = {
  light: {
    ocean: '#bed0d4',
    hatchStroke: 'rgba(24,26,24,0.52)',
    neutralFill: '#d2cec4',
    dimFill: '#dad7cf',
    focusFill: '#a8c2b2',
    warColor: '#dc2626',
    resColor: '#d97706',
    warDotStroke: '#ffffff',
    upColor: '#1f8a4c',
    dnColor: '#c81e1e',
    warText: '#b91c1c',
    resText: '#b45309',
    resources: {
      gold: '#8D6E2A', diamonds: '#386BDA', uranium: '#368651',
      lithium: '#A64B99', rareEarths: '#537B83', coal: '#78726F',
    },
  },
  dark: {
    ocean: '#111b20',
    hatchStroke: 'rgba(244,242,235,0.42)',
    neutralFill: '#2a302e',
    dimFill: '#1d2221',
    focusFill: '#3b4f45',
    warColor: '#f05252',
    resColor: '#fbbf24',
    warDotStroke: '#0e1111',
    upColor: '#36b96c',
    dnColor: '#ef4f4f',
    warText: '#fca5a5',
    resText: '#fcd34d',
    resources: {
      gold: '#997324', diamonds: '#2F5AB6', uranium: '#2C7042',
      lithium: '#8A3F80', rareEarths: '#45666D', coal: '#645F5D',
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

const geo = WARERA_WORLD_GEO || { viewBox: '0 0 1000 483', width: 1000, height: 483, landBg: '', paths: {}, centers: {} };
const MAP_W = Number(geo.width) || 1000;
const MAP_H = Number(geo.height) || 483;

const state = {
  mode: 'light',
  snap: WARERA_WORLD_SNAPSHOT || { capturedAt: '', countries: {}, alliances: {}, regions: [], battles: [] },
  mapMode: 'political',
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
let regionsByCountry = new Map();
let battleByRegion = new Map();
let battlesByCountry = new Map();
let countryStats = new Map();
let countryCentroids = new Map();
let countryColorCache = new Map();
let allianceRegionCounts = new Map();
let allianceColorMap = new Map();
const regionPathEls = new Map();

let viewport = null;
let svg = null;
let mapRoot = null;
let layerGrat = null;
let layerLandBg = null;
let layerRegions = null;
let layerOccupied = null;
let layerWars = null;
let layerPing = null;
let tooltip = null;
let initialized = false;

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

function wareraSchemeColor(scheme, accent = 'normal') {
  const table = WARERA_SCHEME_HEX[state.mode] || WARERA_SCHEME_HEX.light;
  const sc = String(scheme || 'gray').toLowerCase();
  const ramp = table[sc] || table.gray;
  const acc = String(accent || 'normal').toLowerCase();
  return ramp[acc] || ramp.normal;
}

function countryColor(cid) {
  const key = `${state.mode}:${cid}`;
  if (!countryColorCache.has(key)) {
    const c = state.snap.countries[cid];
    const scheme = c ? c[2] : 'gray';
    const accent = c ? c[3] : 'normal';
    countryColorCache.set(key, wareraSchemeColor(scheme, accent));
  }
  return countryColorCache.get(key);
}

function countryName(cid) {
  const c = state.snap.countries[cid];
  return c ? c[0] : cid ? `Country ${cid.slice(-4)}` : 'Unclaimed';
}

function countryAllianceId(cid) {
  const c = state.snap.countries[cid];
  return c && c[4] ? String(c[4]) : '';
}

function allianceName(aid) {
  if (!aid) return 'Unaligned';
  const a = state.snap.alliances && state.snap.alliances[aid];
  return a && a[0] ? String(a[0]) : `Alliance ${aid.slice(-4)}`;
}

function allianceColor(aid) {
  if (!aid) return getPalette().neutralFill;
  const a = state.snap.alliances && state.snap.alliances[aid];
  if (a && a[1]) return wareraSchemeColor(a[1], a[2] || 'normal');
  return allianceColorMap.get(aid) || getPalette().neutralFill;
}

/* === 1. SYNC MAP PALETTE FROM UNIFIED APP THEME ENGINE === */
function syncMapTheme(mode) {
  state.mode = mode === 'dark' ? 'dark' : 'light';
  const pal = getPalette();
  const oceanRect = document.getElementById('wrr-ocean-rect');
  if (oceanRect) oceanRect.setAttribute('fill', pal.ocean);
  const hatchLine = document.getElementById('wrr-occ-hatch-line');
  if (hatchLine) hatchLine.setAttribute('stroke', pal.hatchStroke);
  const arrowWar = document.getElementById('wrr-arrow-war-path');
  if (arrowWar) arrowWar.setAttribute('fill', pal.warColor);
  const arrowRes = document.getElementById('wrr-arrow-res-path');
  if (arrowRes) arrowRes.setAttribute('fill', pal.resColor);

  countryColorCache.clear();
  renderMapState();
  renderWidgets();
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

  for (const [bankKey, el] of [['war', warBank], ['eco', ecoBank], ['press', pressBank]]) {
    const cntEl = document.querySelector(`[data-collapse-bank="${bankKey}"] .fu-well-cnt`);
    if (cntEl) cntEl.textContent = String(el.querySelectorAll('.home-tool-card').length);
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
  const realHomeBtn = document.getElementById('btn-go-home');
  const viewHome = document.getElementById('tool-view-home');

  if (homeKey && realHomeBtn) {
    homeKey.addEventListener('click', () => realHomeBtn.click());
  }

  let wasOnHome = false;
  const sync = () => {
    const onHome = Boolean(viewHome && !viewHome.hidden);
    if (homeKey) {
      homeKey.classList.toggle('is-active', onHome);
      homeKey.setAttribute('aria-current', onHome ? 'page' : 'false');
    }
    if (onHome && !wasOnHome) {
      renderWidgets();
    }
    wasOnHome = onHome;
  };

  sync();
  if (viewHome) {
    new MutationObserver(sync).observe(viewHome, { attributes: true, attributeFilter: ['hidden'] });
  }
}

/* === 4. VECTOR WORLD MAP ENGINE (DUAL-THEME) === */
function rebuildIndexes() {
  regionById = new Map();
  regionsByCountry = new Map();
  battleByRegion = new Map();
  battlesByCountry = new Map();
  countryStats = new Map();
  countryCentroids = new Map();
  countryColorCache = new Map();
  allianceRegionCounts = new Map();
  allianceColorMap = new Map();

  const centAcc = new Map();
  for (const r of state.snap.regions) {
    const [id, , , , cid, initCid, isCap] = r;
    regionById.set(id, r);
    if (!regionsByCountry.has(cid)) regionsByCountry.set(cid, []);
    regionsByCountry.get(cid).push(id);
    const aid = countryAllianceId(cid);
    if (aid) {
      allianceRegionCounts.set(aid, (allianceRegionCounts.get(aid) || 0) + 1);
    }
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

  // Fallback map using official WarEra scheme ramp if alliance metadata is missing
  const sortedAlliances = Array.from(allianceRegionCounts.entries()).sort((a, b) => b[1] - a[1]);
  sortedAlliances.forEach(([aid]) => {
    const a = state.snap.alliances && state.snap.alliances[aid];
    allianceColorMap.set(aid, a && a[1] ? wareraSchemeColor(a[1], a[2] || 'normal') : wareraSchemeColor('gray', 'normal'));
  });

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
  setText('wb-regions', String(state.snap.regions.length));
  setText('wb-occupied', String(totalOcc));
  setText('wb-wars', String(warCount));
  setText('wb-res', String(resCount));

  const snapTimeEl = document.querySelector('#wrr-snap-time');
  if (snapTimeEl && state.snap.capturedAt) {
    const d = new Date(state.snap.capturedAt);
    snapTimeEl.textContent = `UTC ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
  }

}

function buildBaseSvg() {
  if (!layerRegions) return;
  if (svg) svg.setAttribute('viewBox', geo.viewBox || `0 0 ${MAP_W} ${MAP_H}`);
  const oceanRect = document.getElementById('wrr-ocean-rect');
  if (oceanRect) {
    oceanRect.setAttribute('width', String(MAP_W));
    oceanRect.setAttribute('height', String(MAP_H));
  }
  if (layerGrat) {
    layerGrat.innerHTML = '';
    for (let x = 100; x < MAP_W; x += 100) {
      layerGrat.appendChild(svgEl('line', { x1: x, y1: 0, x2: x, y2: MAP_H, class: 'wrr-grat-line' }));
    }
    for (let y = 94; y < MAP_H; y += 94) {
      layerGrat.appendChild(svgEl('line', { x1: 0, y1: y, x2: MAP_W, y2: y, class: 'wrr-grat-line' }));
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

function getOriginPointForBattle(atkCid, targetPt) {
  if (!atkCid || !targetPt) return null;
  const rids = regionsByCountry.get(atkCid);
  if (rids && rids.length) {
    let bestPt = null;
    let bestDist = Infinity;
    for (const rid of rids) {
      const pt = geo.centers[rid];
      if (!pt) continue;
      const d = Math.hypot(pt[0] - targetPt[0], pt[1] - targetPt[1]);
      if (d < 4) continue;
      if (d < bestDist) {
        bestDist = d;
        bestPt = pt;
      }
    }
    if (bestPt) return bestPt;
  }
  return countryCentroids.get(atkCid) || null;
}

function renderMapState() {
  if (!layerRegions) return;
  const pal = getPalette();
  const q = state.searchQuery.trim().toLowerCase();
  const hasFilter = Boolean(state.selectedCountryId || q);
  const selectedAid = state.selectedCountryId ? countryAllianceId(state.selectedCountryId) : '';
  const matchesCountry = (cid) => {
    if (state.selectedCountryId) {
      if (state.mapMode === 'alliances' && selectedAid) {
        return countryAllianceId(cid) === selectedAid;
      }
      return cid === state.selectedCountryId;
    }
    if (q) {
      if (countryName(cid).toLowerCase().includes(q)) return true;
      if (state.mapMode === 'alliances') {
        const aid = countryAllianceId(cid);
        if (aid && allianceName(aid).toLowerCase().includes(q)) return true;
      }
      return false;
    }
    return true;
  };

  const occFrag = document.createDocumentFragment();

  for (const r of state.snap.regions) {
    const [rid, , , , cid, initCid, , , resource] = r;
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
    } else if (state.mapMode === 'alliances') {
      const aid = countryAllianceId(cid);
      if (aid) {
        fill = allianceColor(aid);
        if (hasFilter && !focused) dimmed = true;
      } else {
        fill = pal.dimFill;
        dimmed = true;
      }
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

  }

  if (layerOccupied) {
    layerOccupied.innerHTML = '';
    layerOccupied.appendChild(occFrag);
  }
  if (layerWars) {
    layerWars.innerHTML = '';
    if (state.mapMode === 'political' || state.mapMode === 'wars') {
      const arrowFrag = document.createDocumentFragment();
      const iconFrag = document.createDocumentFragment();
      const swordBaseScale = state.mapMode === 'wars' ? 0.30 : 0.22;
      const swordScale = swordBaseScale / Math.pow(state.cam.scale, 0.65);
      const trimPad = state.mapMode === 'wars' ? 4.2 : 3.2;

      for (const b of state.snap.battles) {
        const [, regId, atkC, defC, btype] = b;
        const to = geo.centers[regId];
        if (!to) continue;
        const isRes = btype === 'resistance';
        const focused = !hasFilter || matchesCountry(atkC) || matchesCountry(defC);
        const opacity = focused ? 1 : 0.16;
        const color = isRes ? pal.resColor : pal.warColor;

        // Directional attack arrow from attacker's nearest controlled region to target region
        const from = (!isRes && atkC && atkC !== defC) ? getOriginPointForBattle(atkC, to) : null;
        if (from) {
          const dx = to[0] - from[0];
          const dy = to[1] - from[1];
          const dist = Math.hypot(dx, dy);
          if (dist >= 8) {
            const trim = Math.min(dist * 0.42, trimPad);
            const ex = to[0] - (dx / dist) * trim;
            const ey = to[1] - (dy / dist) * trim;
            const mx = (from[0] + ex) / 2;
            const my = (from[1] + ey) / 2;
            const curve = Math.min(18, dist * 0.15);
            const nx = -dy / dist;
            const ny = dx / dist;
            const cx = mx + nx * curve;
            const cy = my + ny * curve;
            arrowFrag.appendChild(svgEl('path', {
              d: `M${from[0].toFixed(1)} ${from[1].toFixed(1)} Q${cx.toFixed(1)} ${cy.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`,
              class: 'wrr-war-arrow',
              stroke: color,
              'stroke-width': state.mapMode === 'wars' ? 1.15 : 0.9,
              'marker-end': `url(#${isRes ? 'wrr-arrow-res' : 'wrr-arrow-war'})`,
              opacity: focused ? 0.82 : 0.14,
            }));
          }
        }

        // Minimal crossed swords icon (same Lucide sword shape as War category, no circle, zoom counter-scaled)
        const tx = to[0].toFixed(1);
        const ty = to[1].toFixed(1);
        const g = svgEl('g', {
          class: 'wrr-war-swords',
          'data-x': tx,
          'data-y': ty,
          'data-base-s': swordBaseScale,
          transform: `translate(${tx} ${ty}) scale(${swordScale.toFixed(4)}) translate(-12 -12)`,
          opacity,
        });
        const swordsD = 'M14.5 17.5L3 6V3h3l11.5 11.5M13 19l6-6M16 16l4 4M19 21l2-2M9.5 17.5L21 6V3h-3L6.5 14.5M11 19l-6-6M8 16l-4 4M5 21l-2-2';
        g.appendChild(svgEl('path', {
          d: swordsD,
          fill: 'none',
          stroke: pal.warDotStroke,
          'stroke-width': 3.8,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          opacity: 0.86,
        }));
        g.appendChild(svgEl('path', {
          d: swordsD,
          fill: 'none',
          stroke: color,
          'stroke-width': 2.1,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        }));
        iconFrag.appendChild(g);
      }
      layerWars.appendChild(arrowFrag);
      layerWars.appendChild(iconFrag);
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
  } else if (state.mapMode === 'alliances') {
    const topAlliances = Array.from(allianceRegionCounts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 6);
    const items = topAlliances.map(([aid]) => {
      const name = allianceName(aid);
      const short = name.length > 14 ? `${name.slice(0, 12)}…` : name;
      return `<span class="leg-item" title="${escapeHtml(name)}"><i style="background:${allianceColor(aid)}"></i>${escapeHtml(short)}</span>`;
    }).join('');
    leg.innerHTML = `${items}<span class="leg-item"><i style="background:${pal.dimFill};border:1px solid rgba(255,255,255,0.2)"></i>Unaligned</span>
      <span class="wrr-snap-time" id="wrr-snap-time">${escapeHtml(snapText)}</span>`;
  } else {
    leg.innerHTML = `<span class="leg-item"><i style="background:${pal.warColor}"></i>War</span>
      <span class="leg-item"><i style="background:${pal.resColor}"></i>Resistance</span>
      <span class="leg-item"><i class="leg-occ"></i>Occupied</span>
      <span class="wrr-snap-time" id="wrr-snap-time">${escapeHtml(snapText)}</span>`;
  }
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
      const aid = countryAllianceId(state.selectedCountryId);
      if (dot) dot.style.background = state.mapMode === 'alliances' && aid ? allianceColor(aid) : countryColor(state.selectedCountryId);
      setText('wrr-sb-name', countryName(state.selectedCountryId));
      const statsEl = document.getElementById('wrr-sb-stats');
      if (statsEl) {
        const allyHtml = aid ? `<span style="width:100%;color:var(--text)">Alliance: <b>${escapeHtml(allianceName(aid))}</b></span>` : '';
        statsEl.innerHTML = `${allyHtml}<span>${st.regions} reg</span><span>${st.core} core</span><span>${st.occupied} occ</span><span style="color:${st.wars ? pal.warText : 'inherit'}">${st.wars} battles</span>`;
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
  renderMapState();
}

function applyTransform() {
  if (mapRoot) {
    mapRoot.setAttribute('transform', `translate(${state.cam.x.toFixed(1)},${state.cam.y.toFixed(1)}) scale(${state.cam.scale.toFixed(3)})`);
  }
  if (layerWars) {
    const scalePow = Math.pow(state.cam.scale, 0.65);
    layerWars.querySelectorAll('.wrr-war-swords').forEach((g) => {
      const baseS = Number(g.dataset.baseS) || 0.22;
      const x = g.dataset.x;
      const y = g.dataset.y;
      if (x && y) {
        g.setAttribute('transform', `translate(${x} ${y}) scale(${(baseS / scalePow).toFixed(4)}) translate(-12 -12)`);
      }
    });
  }
}

function clampPan() {
  const maxPanX = MAP_W * (state.cam.scale - 1);
  const maxPanY = MAP_H * (state.cam.scale - 1);
  state.cam.x = Math.max(-maxPanX, Math.min(0, state.cam.x));
  state.cam.y = Math.max(-maxPanY, Math.min(0, state.cam.y));
}

function zoomAt(factor, svgX = MAP_W / 2, svgY = MAP_H / 2) {
  const next = Math.max(1, Math.min(28, state.cam.scale * factor));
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
  state.cam.x = (MAP_W / 2) - pt[0] * state.cam.scale;
  state.cam.y = (MAP_H / 2) - pt[1] * state.cam.scale;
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
  if (!svg) return { x: MAP_W / 2, y: MAP_H / 2 };
  const pt = svg.createSVGPoint();
  pt.x = clientX;
  pt.y = clientY;
  const ctm = svg.getScreenCTM();
  return ctm ? pt.matrixTransform(ctm.inverse()) : { x: MAP_W / 2, y: MAP_H / 2 };
}

function showTooltip(rid, clientX, clientY) {
  if (!tooltip || !viewport) return;
  const r = regionById.get(rid);
  if (!r) { tooltip.hidden = true; return; }
  const [id, name, , , cid, initCid, isCap, dev, resource] = r;
  const battle = battleByRegion.get(id);
  const resTag = resource ? ` · ${RESOURCE_LABELS[resource] || resource}` : '';
  const capTag = isCap ? ' · ★ Capital' : '';
  const aid = countryAllianceId(cid);
  const allyHtml = aid ? `<div class="tt-row">Alliance: <b>${escapeHtml(allianceName(aid))}</b></div>` : '';
  const occHtml = cid !== initCid ? `<div class="tt-row">Occupied from <b>${escapeHtml(countryName(initCid))}</b></div>` : '';
  const battleHtml = battle
    ? `<div class="tt-battle${battle[4] === 'resistance' ? ' is-res' : ''}">${battle[4] === 'resistance' ? 'RESISTANCE' : 'ACTIVE WAR'}: ${escapeHtml(countryName(battle[2]))} vs ${escapeHtml(countryName(battle[3]))} (${battle[5]}–${battle[6]})</div>`
    : '';
  tooltip.innerHTML = `<div class="tt-region">${escapeHtml(name)}</div>
    <div class="tt-row">Controller: <b>${escapeHtml(countryName(cid))}</b>${capTag}</div>
    ${allyHtml}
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
    const cancelDrag = () => {
      if (!state.drag.active) return;
      state.drag.active = false;
      viewport.classList.remove('is-dragging');
    };
    window.addEventListener('pointercancel', cancelDrag);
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
      zoomAt(e.deltaY < 0 ? 1.26 : 0.79, sp.x, sp.y);
    }, { passive: false });
  }

  const bind = (id, fn) => { const el = document.querySelector(`#${id}`); if (el) el.addEventListener('click', fn); };
  bind('btn-zoom-in', () => zoomAt(1.45));
  bind('btn-zoom-out', () => zoomAt(0.69));
  bind('btn-zoom-reset', () => { state.cam = { scale: 1, x: 0, y: 0 }; applyTransform(); selectCountry(null); });
  bind('btn-clear-country', () => selectCountry(null));

  document.querySelectorAll('.wrr-lpill[data-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.mapMode = btn.dataset.mode;
      document.querySelectorAll('.wrr-lpill[data-mode]').forEach((b) => b.classList.toggle('is-active', b === btn));
      renderMapState();
    });
  });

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
        const apiKey = document.getElementById('api-token-input')?.value?.trim() || '';
        const [regionsObj, countriesList, battlesRes] = await Promise.all([
          trpcGet('region.getRegionsObject', {}, apiKey),
          trpcGet('country.getAllCountries', {}, apiKey),
          trpcGet('battle.getBattles', { isActive: true, limit: 100 }, apiKey),
        ]);
        const countries = {};
        const allianceIds = new Set();
        for (const c of Array.isArray(countriesList) ? countriesList : []) {
          if (!c || !c._id) continue;
          const aid = String(c.allianceId || '');
          if (aid) allianceIds.add(aid);
          countries[String(c._id)] = [String(c.name || ''), String(c.code || '').toLowerCase(), String(c.scheme || 'gray').toLowerCase(), String(c.mapAccent || 'normal').toLowerCase(), aid];
        }
        const alliances = { ...(state.snap.alliances || {}) };
        const aidArr = Array.from(allianceIds);
        for (let i = 0; i < aidArr.length; i += 10) {
          const chunk = aidArr.slice(i, i + 10);
          const batchRes = await trpcBatchGet(
            chunk.map((aid) => ({ procedure: 'alliance.getById', input: { allianceId: aid } })),
            apiKey
          ).catch(() => []);
          for (const a of batchRes) {
            if (a && a._id) {
              alliances[String(a._id)] = [String(a.name || ''), String(a.scheme || 'gray').toLowerCase(), String(a.mapAccent || 'normal').toLowerCase()];
            }
          }
        }
        const regions = [];
        for (const [rid, r] of Object.entries(regionsObj || {})) {
          if (!r || !Array.isArray(r.position) || r.position.length !== 2) continue;
          regions.push([String(rid), String(r.name || ''), +Number(r.position[0]).toFixed(1), +Number(r.position[1]).toFixed(1), String(r.country || ''), String(r.initialCountry || r.country || ''), r.isCapital ? 1 : 0, +Number(r.development || 0).toFixed(1), String(r.strategicResource || '')]);
        }
        const bItems = battlesRes && Array.isArray(battlesRes.items) ? battlesRes.items : Array.isArray(battlesRes) ? battlesRes : [];
        const battles = bItems.map((b) => [String(b._id || ''), String((b.defender && b.defender.region) || ''), String((b.attacker && b.attacker.country) || ''), String((b.defender && b.defender.country) || ''), String(b.type || 'war'), Number((b.attacker && b.attacker.wonRoundsCount) || 0), Number((b.defender && b.defender.wonRoundsCount) || 0), Math.round(Number((b.attacker && b.attacker.damages) || 0)), Math.round(Number((b.defender && b.defender.damages) || 0))]).filter((b) => b[0] && b[1]);
        state.snap = { capturedAt: new Date().toISOString(), countries, alliances, regions, battles };
        rebuildIndexes();
        renderMapState();
        if (state.selectedCountryId) selectCountry(state.selectedCountryId);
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
  const numOr = (id, fallback) => {
    const raw = document.getElementById(id)?.value;
    if (raw === undefined || raw === null || raw === '') return fallback;
    const v = parseFloat(raw);
    return Number.isFinite(v) ? v : fallback;
  };
  const hpCur = Math.max(0, numOr('m-hp-cur', 92));
  const hpMax = Math.max(10, numOr('m-hp-max', 100));
  const hpRegen = Math.max(0.01, numOr('m-hp-regen', 10));
  const fdCur = Math.max(0, numOr('m-food-cur', 7.4));
  const fdMax = Math.max(1, numOr('m-food-max', 8));
  const fdRegen = Math.max(0.01, numOr('m-food-regen', 0.8));
  const realSlider = document.getElementById('hours-slider');
  const hrs = realSlider ? parseFloat(realSlider.value) : state.edgingHours;
  return { hpCur, hpMax, hpRegen, fdCur, fdMax, fdRegen, hrs: Number.isFinite(hrs) ? hrs : state.edgingHours };
}

function calcWidgetEdgingTargets(s, hrs) {
  const nowMs = Date.now();
  const nextTickMs = (() => {
    const now = new Date(nowMs);
    const nextHour = new Date(now);
    nextHour.setUTCHours(now.getUTCHours() + 1, 0, 0, 0);
    return nextHour.getTime();
  })();
  const targetMs = nowMs + Math.max(0, Number(hrs) || 0) * 3_600_000;
  const ticks = targetMs >= nextTickMs ? 1 + Math.floor((targetMs - nextTickMs) / 3_600_000) : 0;
  const hpT = Math.max(0, +(s.hpMax - ticks * s.hpRegen).toFixed(1));
  const hpS = Math.max(0, Math.min(s.hpCur, +(s.hpCur - hpT).toFixed(1)));
  const fT = Math.max(0, +(s.fdMax - ticks * s.fdRegen).toFixed(1));
  // Zero-waste discrete food spend (matches tools/edging/edging.js)
  const fS = s.fdCur > fT + 1e-6 ? Math.max(0, Math.min(Math.floor(s.fdCur), Math.ceil(s.fdCur - fT - 1e-9))) : 0;
  return { hpT, hpS, fT, fS, ticks };
}

function widgetContent(id) {
  const pal = getPalette();
  if (id === 'edging') {
    const s = readLiveEdgingStats();
    const t = s.hrs;
    const { hpT, hpS, fT, fS } = calcWidgetEdgingTargets(s, t);
    return {
      title: 'Edging Planner', cls: 'war', toolId: 'edging',
      html: `<div class="w-edg-row">
        <div class="w-edg-top mono"><span id="ww-hp-lbl">HP (${Math.round(s.hpCur)}/${Math.round(s.hpMax)})</span><strong style="color:${pal.warText}" id="ww-hp">${hpS} HP</strong></div>
        <div class="w-bar hp"><i id="ww-hp-fill" style="width:${Math.min(100, s.hpCur / s.hpMax * 100).toFixed(1)}%"></i><b id="ww-hp-pin" style="left:${Math.min(100, hpT / s.hpMax * 100).toFixed(1)}%"></b></div>
      </div>
      <div class="w-edg-row">
        <div class="w-edg-top mono"><span id="ww-fd-lbl">Food (${s.fdCur.toFixed(1)}/${s.fdMax.toFixed(1)})</span><strong style="color:${pal.resText}" id="ww-fd">${fS} Food</strong></div>
        <div class="w-bar fd"><i id="ww-fd-fill" style="width:${Math.min(100, s.fdCur / s.fdMax * 100).toFixed(1)}%"></i><b id="ww-fd-pin" style="left:${Math.min(100, fT / s.fdMax * 100).toFixed(1)}%"></b></div>
      </div>
      <div class="w-edg-foot">
        <div class="w-edg-top mono" style="font-size:10px"><span>Away (synced)</span><strong style="color:${pal.upColor}" id="ww-hrs">${Number.isInteger(t) ? t : t.toFixed(1)}h</strong></div>
        <input type="range" class="w-slider" id="ww-slider" min="0" max="10" step="0.5" value="${Math.min(10, t)}" aria-label="Away time hours" />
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
    const kpiGrid = document.getElementById('mkt-kpi-grid');
    if (kpiGrid && !kpiGrid.hidden) {
      const bestRaw = document.querySelector('#mkt-kpi-best-raw')?.textContent?.trim() || '—';
      const bestProd = document.querySelector('#mkt-kpi-best-prod')?.textContent?.trim() || '—';
      const snap = document.querySelector('#mkt-kpi-snapshot')?.textContent?.trim() || '—';
      return {
        title: 'Market cc/PP Pulse', cls: 'eco', toolId: 'market',
        html: `<div class="w-kv-row mono"><span>Best Raw</span><strong class="up">${escapeHtml(bestRaw)}</strong></div>
          <div class="w-kv-row mono"><span>Best Crafted</span><strong class="up">${escapeHtml(bestProd)}</strong></div>
          <div class="w-kv-row mono"><span>Snapshot</span><span>${escapeHtml(snap)}</span></div>`,
      };
    }
    return {
      title: 'Market cc/PP Pulse', cls: 'eco', toolId: 'market',
      html: `<div class="w-standby">
        <span class="w-standby-k mono">Standby</span>
        <span class="w-standby-msg">Open Market View to fetch live buy/sell orderbooks &amp; net cc/PP rankings.</span>
        <button type="button" class="w-open-cta mono" data-open-real="market">Open Market View ↗</button>
      </div>`,
    };
  }
  if (id === 'loot') {
    const cards = document.querySelectorAll('#tool-view-loot .lv-gear-card');
    if (cards.length > 0) {
      const claimable = document.querySelectorAll('#tool-view-loot .lv-gear-card.is-claimable-card').length;
      return {
        title: 'Loot Sniper Drops', cls: 'war', toolId: 'loot',
        html: `<div class="w-kv-row mono"><span>Tracked Drops</span><strong>${cards.length}</strong></div>
          <div class="w-kv-row mono"><span>Reachable Now</span><strong class="up">${claimable}</strong></div>
          <div class="w-kv-row mono"><span>Status</span><span>Live Scan Ready</span></div>`,
      };
    }
    return {
      title: 'Loot Sniper Drops', cls: 'war', toolId: 'loot',
      html: `<div class="w-standby">
        <span class="w-standby-k mono">Standby</span>
        <span class="w-standby-msg">Open Loot Sniper to scan active fronts for easy gear &amp; loot drops.</span>
        <button type="button" class="w-open-cta mono" data-open-real="loot">Open Loot Sniper ↗</button>
      </div>`,
    };
  }
  if (id === 'optimizer') {
    const optGrid = document.getElementById('opt-kpi-grid');
    if (optGrid && !optGrid.hidden) {
      const cur = document.querySelector('#opt-kpi-current')?.textContent?.trim() || '—';
      const opt = document.querySelector('#opt-kpi-optimized')?.textContent?.trim() || '—';
      const net = document.querySelector('#opt-kpi-net')?.textContent?.trim() || '—';
      return {
        title: 'Company Optimizer', cls: 'eco', toolId: 'optimizer',
        html: `<div class="w-kv-row mono"><span>Current</span><strong>${escapeHtml(cur)}</strong></div>
          <div class="w-kv-row mono"><span>Optimized</span><strong class="up">${escapeHtml(opt)}</strong></div>
          <div class="w-kv-row mono"><span>Net (30d)</span><strong class="up">${escapeHtml(net)}</strong></div>`,
      };
    }
    return {
      title: 'Company Optimizer', cls: 'eco', toolId: 'optimizer',
      html: `<div class="w-standby">
        <span class="w-standby-k mono">Standby</span>
        <span class="w-standby-msg">Open Company Optimizer to load your portfolio, swaps &amp; hammer upgrades.</span>
        <button type="button" class="w-open-cta mono" data-open-real="optimizer">Open Optimizer ↗</button>
      </div>`,
    };
  }
  const gaCards = document.querySelectorAll('#tool-view-giveaways .ga-card');
  if (gaCards.length > 0) {
    const joined = document.querySelectorAll('#tool-view-giveaways .ga-card.is-joined').length;
    return {
      title: 'Giveaways & Press', cls: 'press', toolId: 'giveaways',
      html: `<div class="w-kv-row mono"><span>Found Giveaways</span><strong>${gaCards.length}</strong></div>
        <div class="w-kv-row mono"><span>Unjoined</span><strong class="up">${Math.max(0, gaCards.length - joined)}</strong></div>
        <div class="w-kv-row mono"><span>Marked Joined</span><span>${joined}</span></div>`,
    };
  }
  return {
    title: 'Giveaways & Press', cls: 'press', toolId: 'giveaways',
    html: `<div class="w-standby">
      <span class="w-standby-k mono">Standby</span>
      <span class="w-standby-msg">Scan recent articles for giveaways or launch the Pressroom studio.</span>
      <div class="w-standby-btns">
        <button type="button" class="w-open-cta mono" data-open-real="giveaways">Giveaways ↗</button>
        <button type="button" class="w-open-cta mono" data-open-real="pressroom">Pressroom ↗</button>
      </div>
    </div>`,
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
    const toggle = (e) => {
      e.stopPropagation();
      const idx = Number(el.dataset.openPicker);
      state.openPickerSlot = state.openPickerSlot === idx ? null : idx;
      renderWidgets();
    };
    el.addEventListener('click', toggle);
    if (el.getAttribute('role') === 'button') {
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          toggle(e);
        }
      });
    }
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
      const t = Math.min(10, Math.max(0, parseFloat(wwSlider.value) || 0));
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
  const { hpT, hpS, fT, fS } = calcWidgetEdgingTargets(s, t);
  const hpLbl = grid.querySelector('#ww-hp-lbl');
  const fdLbl = grid.querySelector('#ww-fd-lbl');
  const hpEl = grid.querySelector('#ww-hp');
  const fdEl = grid.querySelector('#ww-fd');
  const hrsEl = grid.querySelector('#ww-hrs');
  if (hpLbl) hpLbl.textContent = `HP (${Math.round(s.hpCur)}/${Math.round(s.hpMax)})`;
  if (fdLbl) fdLbl.textContent = `Food (${s.fdCur.toFixed(1)}/${s.fdMax.toFixed(1)})`;
  if (hpEl) hpEl.textContent = `${hpS} HP`;
  if (fdEl) fdEl.textContent = `${fS} Food`;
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
  if (document.visibilityState && document.visibilityState !== 'visible') return;
  const viewHome = document.getElementById('tool-view-home');
  if (viewHome && viewHome.hidden) return;
  const realTick = document.getElementById('next-tick-countdown');
  const realText = realTick && realTick.textContent ? realTick.textContent.trim() : '';
  if (realText && realText !== '--:--') {
    setText('fu-next-tick', realText);
  } else {
    const now = new Date();
    const secs = (59 - now.getUTCMinutes()) * 60 + (59 - now.getUTCSeconds());
    setText('fu-next-tick', `${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`);
  }

  const grid = document.getElementById('fu-widgets-grid');
  if (grid && grid.querySelector('#ww-slider')) {
    updateEdgingWidgetNumbers();
  }
}

export function initFieldUnit() {
  if (initialized) return;
  initialized = true;

  state.mode = document.body.getAttribute('data-fu-mode') === 'dark' ? 'dark' : 'light';
  state.slots = loadSlots();

  viewport = document.getElementById('wrr-map-viewport');
  svg = document.getElementById('wrr-map-svg');
  mapRoot = document.getElementById('wrr-map-root');
  layerGrat = document.getElementById('wrr-layer-graticule');
  layerLandBg = document.getElementById('wrr-layer-landbg');
  layerRegions = document.getElementById('wrr-layer-regions');
  layerOccupied = document.getElementById('wrr-layer-occupied');
  layerWars = document.getElementById('wrr-layer-wars');
  layerPing = document.getElementById('wrr-layer-ping');
  tooltip = document.getElementById('wrr-map-tooltip');

  window.addEventListener('toolagen:theme-change', (e) => {
    syncMapTheme(e?.detail?.mode);
  });

  rebuildIndexes();
  buildBaseSvg();
  syncMapTheme(state.mode);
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
  document.querySelectorAll('[data-collapse-bank]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const well = btn.closest('.fu-key-well');
      if (!well) return;
      const collapsed = well.classList.toggle('is-collapsed');
      btn.setAttribute('aria-expanded', String(!collapsed));
    });
  });
  wireNavigationSync();
  tickTelemetry();
  setInterval(tickTelemetry, 600);
}
