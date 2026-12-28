/**
 * Toolagen — Skill Builder & Optimizer Tool Module (v1.0.87-dev)
 *
 * Persistent-shell architecture for 60fps surgical DOM updates:
 * 1. Hero Overview (Damage/d, Eco Income, Fight Income, Fight Cost, Net/d, Cost / 1M dmg)
 * 2. Quick Target Pills (Min Net/d, Battle Bonus, Bounty/1M, Pill)
 * 3. Solver Action Deck (Next Level-Up, Max Damage, Max Profit, Gear Only, Undo, Save, Code, Reset)
 * 4. Expandable Curated Settings & Locks Drawer (3 clear columns, live income readouts)
 * 5. Tactical Operator SVG Paperdoll + Interactive 10-Pip Skill & Mastery Board
 * 6. Collapsible Daily Costs & Income Breakdown
 */

import { DEFAULT_DEMO_SNAPSHOT, loadBuilderSnapshot } from './api.js?v=1.0.87-dev';
import {
  SKILL_DEFS,
  GEAR_CATALOG,
  ARMOR_SLOTS,
  ALL_GEAR_SLOTS,
  LEGAL_FIREARM_AMMO,
  RARITY_COLORS,
  cloneState,
  createDefaultState,
  evaluateBuild,
  getGearItem,
  getGearIconSvg,
  isSkillLocked,
  isGearLocked,
  normalizeGearAmmo,
  skillUpgradeCost,
} from './engine.js?v=1.0.87-dev';
import {
  adviseNextLevelUps,
  solveMaxDamage,
  solveMaxProfit,
  solveGearOnly,
} from './solver.js?v=1.0.87-dev';
import { BUILDER_SCOPED_CSS } from './styles.js?v=1.0.87-dev';

const PREFS_KEY = 'toolagen_builder_prefs_v3';
const SAVED_KEY = 'toolagen_builder_saved_v1';

const NET_PRESETS = [
  [-100, 'Burn (-100)'],
  [0, '0c'],
  [100, '+100c'],
  [250, '+250c'],
  [500, '+500c'],
];
const BONUS_PRESETS = [0, 20, 50, 75, 100];
const BOUNTY_PRESETS = [0, 30, 50, 75, 100];
const ACTIVE_HOURS_PRESETS = [16, 18, 24];

const playerMetaHtml = `
            <span class="meta-chip">Dmg/d <strong class="mono" id="bld-meta-dmg">—</strong></span>
            <span class="meta-chip">Net/d <strong class="mono" id="bld-meta-net">—</strong></span>
`;

const templateHtml = `
  <style id="bld-scoped-styles">${BUILDER_SCOPED_CSS}</style>
  <div class="bld-root" id="bld-root">
    <section class="panel" id="bld-hero-zone" aria-label="Current build overview"></section>
    <section class="panel bld-quick-bar" id="bld-quick-zone" aria-label="Quick targets and minimums"></section>
    <div id="bld-solver-zone" class="bld-root" style="gap:8px;"></div>
    <details class="panel bld-details" id="bld-settings-details">
      <summary class="bld-details-summary" id="bld-settings-summary"></summary>
      <div id="bld-settings-body"></div>
    </details>
    <div class="bld-workspace">
      <section class="panel" id="bld-paperdoll-zone" aria-label="Equipment paperdoll"></section>
      <section class="panel" id="bld-skills-zone" aria-label="Skills and mastery pips"></section>
    </div>
    <details class="panel bld-details" id="bld-ledger-details">
      <summary class="bld-details-summary" id="bld-ledger-summary"></summary>
      <div id="bld-ledger-body"></div>
    </details>
  </div>
`;

function fmtMoney(v, d = 1) {
  if (!Number.isFinite(v)) return '0';
  return Number(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
}

function fmtSigned(v, d = 1) {
  return `${v >= 0 ? '+' : ''}${fmtMoney(v, d)}`;
}

function fmtDmgCompact(v) {
  if (!Number.isFinite(v) || v <= 0) return '0';
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(1)}K`;
  return String(Math.round(v));
}

function encodeShareCode(state) {
  const payload = {
    v: 3,
    l: state.level,
    mp: state.masteryPoints,
    avg: Boolean(state.gearUseMarketAvg),
    sk: state.skills,
    ms: state.mastery,
    g: state.gear,
    st: state.settings,
  };
  return btoa(unescape(encodeURIComponent(JSON.stringify(payload))));
}

function decodeShareCode(code) {
  const clean = String(code || '').trim();
  if (!clean) return null;
  const raw = JSON.parse(decodeURIComponent(escape(atob(clean))));
  const isPlainObj = (v) => Boolean(v && typeof v === 'object' && !Array.isArray(v));
  if (!isPlainObj(raw) || !isPlainObj(raw.sk) || !isPlainObj(raw.g)) return null;
  return raw;
}

function buildWeaponBaySilhouette(weaponId, stroke, fill) {
  switch (weaponId) {
    case 'none':
      return `
        <rect x="44" y="290" width="92" height="22" rx="6" fill="none" stroke="${stroke}" stroke-width="1.3" stroke-dasharray="4 4" opacity="0.55"/>
        <text x="90" y="305" text-anchor="middle" fill="${stroke}" font-size="9" font-family="ui-monospace,monospace" opacity="0.7" letter-spacing="1.2">UNARMED</text>
      `;
    case 'knife':
      return `
        <path d="M40 301 L58 296 L60 306 L40 305 Z" fill="${stroke}" fill-opacity="0.35" stroke="${stroke}" stroke-width="1.5"/>
        <rect x="60" y="294" width="5" height="14" rx="1.5" fill="${stroke}" stroke="none"/>
        <path d="M65 296 L128 296 C136 296 142 300 144 303 L122 306 L65 305 Z" fill="${fill}" stroke="${stroke}" stroke-width="1.8"/>
        <line x1="70" y1="300" x2="124" y2="300" stroke="${stroke}" stroke-width="1" opacity="0.65"/>
      `;
    case 'gun':
      return `
        <path d="M60 288 H114 L118 292 V298 H88 L81 314 H67 L72 298 H60 Z" fill="${fill}" stroke="${stroke}" stroke-width="1.8"/>
        <rect x="114" y="290" width="12" height="5" rx="1" fill="${stroke}" stroke="none" opacity="0.85"/>
        <path d="M84 298 V305 H92 V298" fill="none" stroke="${stroke}" stroke-width="1.2"/>
        <line x1="65" y1="292" x2="108" y2="292" stroke="${stroke}" stroke-width="1" opacity="0.6"/>
        <rect x="61" y="285" width="4" height="3" rx="1" fill="${stroke}" stroke="none"/>
      `;
    case 'rifle':
      return `
        <path d="M28 295 L50 293 H66 V291 H108 V294 H150 V298 H108 V302 H88 L85 314 H76 L79 302 H66 L61 312 H53 L56 301 L28 307 Z" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>
        <rect x="148" y="293" width="6" height="6" rx="1" fill="${stroke}" stroke="none"/>
        <rect x="76" y="286" width="22" height="4" rx="1.5" fill="var(--surface-inset)" stroke="${stroke}" stroke-width="1.2"/>
        <line x1="112" y1="296" x2="144" y2="296" stroke="${stroke}" stroke-width="1.1" opacity="0.7"/>
      `;
    case 'sniper':
      return `
        <path d="M20 298 L46 296 H72 V295 H156 V299 H114 L106 303 H88 L83 313 H75 L78 303 H62 L57 311 H49 L52 302 L20 307 Z" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>
        <!-- Heavy Scope -->
        <rect x="62" y="283" width="38" height="8" rx="2.5" fill="var(--surface-inset)" stroke="${stroke}" stroke-width="1.5"/>
        <line x1="69" y1="291" x2="69" y2="295" stroke="${stroke}" stroke-width="1.6"/>
        <line x1="92" y1="291" x2="92" y2="295" stroke="${stroke}" stroke-width="1.6"/>
        <!-- Bipod & Muzzle Brake -->
        <line x1="118" y1="299" x2="127" y2="313" stroke="${stroke}" stroke-width="1.4" opacity="0.8"/>
        <rect x="155" y="293" width="8" height="7" rx="1.5" fill="${stroke}" stroke="none"/>
      `;
    case 'tank':
      return `
        <!-- Barrel -->
        <rect x="108" y="286" width="48" height="6" rx="2" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>
        <rect x="152" y="284" width="6" height="10" rx="1.5" fill="${stroke}" stroke="none"/>
        <!-- Turret -->
        <path d="M62 295 L70 282 H104 L112 295 Z" fill="${fill}" stroke="${stroke}" stroke-width="1.8"/>
        <rect x="78" y="278" width="14" height="4" rx="1" fill="${stroke}" stroke="none" opacity="0.8"/>
        <!-- Hull & Treads -->
        <path d="M34 303 L44 295 H128 L138 303 Z" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>
        <rect x="30" y="303" width="112" height="12" rx="6" fill="var(--surface-inset)" stroke="${stroke}" stroke-width="1.8"/>
        <circle cx="42" cy="309" r="3" fill="${stroke}" stroke="none"/>
        <circle cx="60" cy="309" r="3" fill="${stroke}" stroke="none"/>
        <circle cx="78" cy="309" r="3" fill="${stroke}" stroke="none"/>
        <circle cx="96" cy="309" r="3" fill="${stroke}" stroke="none"/>
        <circle cx="114" cy="309" r="3" fill="${stroke}" stroke="none"/>
        <circle cx="130" cy="309" r="3" fill="${stroke}" stroke="none"/>
      `;
    case 'jet':
      return `
        <!-- Fighter Jet Silhouette -->
        <path d="M26 301 L48 296 L78 294 L118 296 L154 300 L118 305 L78 307 L44 305 Z" fill="${fill}" stroke="${stroke}" stroke-width="1.7"/>
        <!-- Swept Wing & Tail Fin -->
        <path d="M74 294 L58 282 H70 L98 294 Z" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>
        <path d="M40 297 L30 282 H42 L56 296 Z" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>
        <!-- Cockpit Canopy -->
        <path d="M102 295 C112 287 128 289 135 297" fill="var(--text)" fill-opacity="0.5" stroke="${stroke}" stroke-width="1.4"/>
        <!-- Afterburner Glow -->
        <path d="M26 299 L14 301 L26 303" fill="${stroke}" fill-opacity="0.65" stroke="none"/>
      `;
    default:
      return `<g transform="translate(76,286)" stroke="${stroke}" stroke-width="1.8">${getGearIconSvg(weaponId || 'knife', 28).replace(/^<svg[^>]*>|<\/svg>$/g, '')}</g>`;
  }
}

function buildOperatorSvg(ev, level) {
  const g = ev.gearResolved;
  const col = (slot) => {
    const it = g[slot];
    if (!it || it.id === 'none') return { stroke: 'var(--border-strong)', fill: 'transparent', dash: '3 2', op: 0.45 };
    const hex = RARITY_COLORS[it.rarity] || '#9ca3af';
    return { stroke: hex, fill: `${hex}28`, dash: 'none', op: 1 };
  };
  const h = col('helmet');
  const c = col('chest');
  const gl = col('gloves');
  const p = col('pants');
  const b = col('boots');
  const w = col('weapon');
  const weapItem = g.weapon || { id: 'knife', label: 'Knife', rarity: 'common' };
  const weapCaption = `${String(weapItem.label || 'Knife').toUpperCase()} · ${String(weapItem.rarity || 'common').toUpperCase()}`;

  return `
    <svg class="bld-doll-svg" viewBox="0 0 180 342" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="Tactical Operator equipment silhouette">
      <!-- Top Level Nameplate Pill -->
      <rect x="54" y="4" width="72" height="19" rx="9.5" fill="var(--surface-inset)" stroke="var(--border-strong)" stroke-width="1.2"/>
      <text x="90" y="17.5" text-anchor="middle" font-size="11" font-weight="800" letter-spacing="0.06em" font-family="var(--font-mono)" fill="var(--text)">LV.${level}</text>

      <!-- Subtle tactical floor reticle beneath boots -->
      <ellipse cx="90" cy="259" rx="52" ry="7.5" fill="var(--surface-inset)" stroke="var(--border)" stroke-width="1.2"/>
      <line x1="28" y1="259" x2="152" y2="259" stroke="var(--border)" stroke-dasharray="3 3" stroke-width="1"/>

      <!-- Helmet & Visor -->
      <g class="bld-doll-part" data-doll-part="helmet" opacity="${h.op}">
        <path d="M66 49 C66 27 114 27 114 49 L116 59 L106 63 L74 63 L64 59 Z" fill="${h.fill}" stroke="${h.stroke}" stroke-dasharray="${h.dash}"/>
        <path d="M72 46 H108 L104 54 H76 Z" fill="var(--text)" fill-opacity="0.72" stroke="${h.stroke}" stroke-width="1.2"/>
        <rect x="61" y="47" width="5" height="11" rx="2" fill="${h.stroke}" stroke="none"/>
        <rect x="114" y="47" width="5" height="11" rx="2" fill="${h.stroke}" stroke="none"/>
        <path d="M77 65 H103 V71 H77 Z" fill="var(--surface-inset)" stroke="var(--border-strong)" stroke-width="1.2"/>
      </g>

      <!-- Chest Armor Rig & Pauldrons -->
      <g class="bld-doll-part" data-doll-part="chest" opacity="${c.op}">
        <path d="M52 77 L68 70 H112 L128 77 L122 113 L116 142 H64 L58 113 Z" fill="${c.fill}" stroke="${c.stroke}" stroke-dasharray="${c.dash}"/>
        <!-- Shoulder Pauldrons -->
        <path d="M54 76 Q40 78 36 93 L50 101 L58 89 Z" fill="${c.fill}" stroke="${c.stroke}" stroke-dasharray="${c.dash}"/>
        <path d="M126 76 Q140 78 144 93 L130 101 L122 89 Z" fill="${c.fill}" stroke="${c.stroke}" stroke-dasharray="${c.dash}"/>
        <!-- Modular Plate Carrier Lines -->
        <rect x="71" y="84" width="38" height="31" rx="4" fill="${c.fill}" stroke="${c.stroke}" stroke-width="1.3"/>
        <line x1="74" y1="95" x2="106" y2="95" stroke="${c.stroke}" stroke-width="1.1" opacity="0.7"/>
        <line x1="74" y1="104" x2="106" y2="104" stroke="${c.stroke}" stroke-width="1.1" opacity="0.7"/>
        <!-- Tactical Belt -->
        <rect x="63" y="136" width="54" height="9" rx="2" fill="var(--surface-inset)" stroke="${c.stroke}" stroke-width="1.4"/>
        <rect x="84" y="135" width="12" height="11" rx="2" fill="${c.stroke}" stroke="none" opacity="0.85"/>
      </g>

      <!-- Arms & Tactical Gloves -->
      <g class="bld-doll-part" data-doll-part="gloves" opacity="${gl.op}">
        <path d="M40 97 L32 130 L46 132 L53 101" fill="var(--surface-inset)" stroke="var(--border-strong)" stroke-width="1.5"/>
        <path d="M140 97 L148 130 L134 132 L127 101" fill="var(--surface-inset)" stroke="var(--border-strong)" stroke-width="1.5"/>
        <path d="M30 130 L27 152 L43 155 L48 132 Z" fill="${gl.fill}" stroke="${gl.stroke}" stroke-dasharray="${gl.dash}"/>
        <path d="M150 130 L153 152 L137 155 L132 132 Z" fill="${gl.fill}" stroke="${gl.stroke}" stroke-dasharray="${gl.dash}"/>
      </g>

      <!-- Armored Pants & Greaves -->
      <g class="bld-doll-part" data-doll-part="pants" opacity="${p.op}">
        <path d="M64 146 H87 L84 221 H62 L58 182 Z" fill="${p.fill}" stroke="${p.stroke}" stroke-dasharray="${p.dash}"/>
        <path d="M93 146 H116 L122 182 L118 221 H96 Z" fill="${p.fill}" stroke="${p.stroke}" stroke-dasharray="${p.dash}"/>
        <!-- Knee Pads -->
        <rect x="63" y="179" width="19" height="14" rx="4" fill="${p.fill}" stroke="${p.stroke}" stroke-width="1.4"/>
        <rect x="98" y="179" width="19" height="14" rx="4" fill="${p.fill}" stroke="${p.stroke}" stroke-width="1.4"/>
      </g>

      <!-- Heavy Combat Boots -->
      <g class="bld-doll-part" data-doll-part="boots" opacity="${b.op}">
        <path d="M62 222 H84 V245 L52 250 Q49 241 59 237 Z" fill="${b.fill}" stroke="${b.stroke}" stroke-dasharray="${b.dash}"/>
        <path d="M96 222 H118 L121 237 Q131 241 128 250 L96 245 Z" fill="${b.fill}" stroke="${b.stroke}" stroke-dasharray="${b.dash}"/>
      </g>

      <!-- Detailed Weapon Display Bay beneath feet -->
      <g class="bld-doll-part bld-weapon-bay" data-doll-part="weapon">
        <rect x="8" y="272" width="164" height="62" rx="10" fill="var(--surface-inset)" stroke="${w.stroke}" stroke-width="1.5"/>
        <rect x="11" y="275" width="158" height="56" rx="8" fill="${w.fill}" fill-opacity="0.35" stroke="none"/>
        <!-- Corner reticle ticks -->
        <path d="M14 282 V278 H18 M166 282 V278 H162 M14 324 V328 H18 M166 324 V328 H162" stroke="${w.stroke}" stroke-width="1.1" opacity="0.7"/>
        ${buildWeaponBaySilhouette(weapItem.id, w.stroke, w.fill)}
        <text x="90" y="328" text-anchor="middle" font-size="8.5" font-weight="800" letter-spacing="0.08em" font-family="var(--font-mono)" fill="${w.stroke}">${weapCaption}</text>
      </g>
    </svg>
  `;
}

export default {
  id: 'builder',
  name: 'Skill Builder',
  shortName: 'Skill Builder',
  pageTitle: 'Toolagen — Skill Builder',
  category: 'war',
  homeTag: 'Skills, Gear & ROI',
  description:
    'Plan next level-ups (spend now vs. save SP), solve Max Damage / Max Profit / Gear Only with custom targets & locks, and audit daily combat + economy ROI.',
  homeCta: 'Open builder →',
  usesPlayerBar: true,
  supportsManualOverride: false,
  supportsDemoMode: false,
  supportsNotifications: false,
  suppressDefaultLoadBanner: true,
  emptyIdentifierMessage:
    'Enter a WarEra username/ID in the top bar to load your live skills, rank bonus, and equipment — or tweak the sample build below.',
  playerMetaHtml,
  templateHtml,

  create(host) {
    const els = {
      root: document.getElementById('bld-root'),
      hero: document.getElementById('bld-hero-zone'),
      quick: document.getElementById('bld-quick-zone'),
      solver: document.getElementById('bld-solver-zone'),
      settingsDetails: document.getElementById('bld-settings-details'),
      settingsSummary: document.getElementById('bld-settings-summary'),
      settingsBody: document.getElementById('bld-settings-body'),
      paperdoll: document.getElementById('bld-paperdoll-zone'),
      skills: document.getElementById('bld-skills-zone'),
      ledgerDetails: document.getElementById('bld-ledger-details'),
      ledgerSummary: document.getElementById('bld-ledger-summary'),
      ledgerBody: document.getElementById('bld-ledger-body'),
      metaDmg: document.getElementById('bld-meta-dmg'),
      metaNet: document.getElementById('bld-meta-net'),
    };

    const st = {
      snapshot: DEFAULT_DEMO_SNAPSHOT,
      build: createDefaultState(DEFAULT_DEMO_SNAPSHOT),
      undoStack: [],
      loadedUserId: '',
      loading: false,
      activeSolver: null, // null | 'next' | 'max_dmg' | 'max_profit' | 'gear_only'
      nextObjective: 'damage', // 'damage' | 'profit'
      verdict: null,
      showMath: false,
      inlineDrawer: null, // null | 'save' | 'saved' | 'share'
      savedBuilds: [],
      heatmap: null,
    };

    function loadSaved() {
      try {
        const list = JSON.parse(localStorage.getItem(SAVED_KEY) || '[]');
        st.savedBuilds = Array.isArray(list) ? list : [];
      } catch (_) {
        st.savedBuilds = [];
      }
      try {
        const prefs = JSON.parse(localStorage.getItem(PREFS_KEY) || 'null');
        if (prefs && typeof prefs === 'object') {
          const {
            militaryRankBonusPct: _r,
            companiesCap: _c,
            companiesPolicy: _cp,
            energyWork: _ew,
            muHelpHp: _mu,
            bountyPer1M: _bp,
            battleBonusPct: _bb,
            ...rest
          } = prefs;
          st.build.settings = { ...st.build.settings, ...rest };
        }
      } catch (_) {}
    }

    function persistPrefs() {
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(st.build.settings));
      } catch (_) {}
    }

    function persistSaved() {
      try {
        localStorage.setItem(SAVED_KEY, JSON.stringify(st.savedBuilds.slice(0, 12)));
      } catch (_) {}
    }

    function refreshHeatmap() {
      try {
        const adv = adviseNextLevelUps(st.build, st.snapshot, {
          horizonLevels: 2,
          objective: st.nextObjective,
        });
        st.heatmap = adv.skillHeatmap;
      } catch (_) {
        st.heatmap = null;
      }
    }

    function runSolver(mode) {
      if (st.activeSolver === mode && mode !== 'refresh') {
        st.activeSolver = null;
        st.verdict = null;
        renderAllZones();
        return;
      }
      const targetMode = mode === 'refresh' ? st.activeSolver : mode;
      if (!targetMode) return;
      st.activeSolver = targetMode;

      if (targetMode === 'next') {
        const res = adviseNextLevelUps(st.build, st.snapshot, {
          horizonLevels: 3,
          objective: st.nextObjective,
        });
        st.verdict = res;
        st.heatmap = res.skillHeatmap;
      } else if (targetMode === 'max_dmg') {
        st.verdict = solveMaxDamage(st.build, st.snapshot);
      } else if (targetMode === 'max_profit') {
        st.verdict = solveMaxProfit(st.build, st.snapshot);
      } else if (targetMode === 'gear_only') {
        st.verdict = solveGearOnly(st.build, st.snapshot, { goal: 'damage' });
      }
      renderAllZones();
    }

    function maybeRefreshVerdict() {
      if (st.activeSolver) {
        runSolver('refresh');
      } else {
        refreshHeatmap();
        renderAllZones();
      }
    }

    function countLocks() {
      const sCount = st.build.locks.allSkills
        ? SKILL_DEFS.length
        : SKILL_DEFS.filter((d) => isSkillLocked(st.build, d.id)).length;
      const gCount = st.build.locks.allGear
        ? ALL_GEAR_SLOTS.length
        : ALL_GEAR_SLOTS.filter((slot) => isGearLocked(st.build, slot)).length;
      return sCount + gCount;
    }

    function slotStatLabel(slot, item, ev) {
      if (!item) return '';
      const resolved = ev.gearResolved.stats?.[slot];
      const v = resolved ? resolved.value : 0;
      const rollTag = resolved?.isRolled ? ' <span class="bld-rolled-tag" title="Exact stat from your equipped item">ROLLED</span>' : '';
      if (slot === 'weapon') {
        const wCrit = resolved?.critChance ?? item.critChance ?? 0;
        return `+${Math.round(v)} ATK${wCrit > 0 ? ` · ${Math.round(wCrit)}%C` : ''}${rollTag}`;
      }
      if (slot === 'ammo') return item.bonusPct > 0 ? `+${item.bonusPct}% ATK` : '0%';
      if (slot === 'helmet') return v > 0 ? `+${Math.round(v)}% CDmg${rollTag}` : '—';
      if (slot === 'chest' || slot === 'pants') return v > 0 ? `+${Math.round(v)} Arm${rollTag}` : '—';
      if (slot === 'gloves') return v > 0 ? `+${Math.round(v)}% Prec${rollTag}` : '—';
      if (slot === 'boots') return v > 0 ? `+${Math.round(v)} Dod${rollTag}` : '—';
      if (slot === 'food') return `+${item.healPct}% HP`;
      if (slot === 'pill') return item.active ? '+60% ATK' : 'Off';
      return '';
    }

    function renderHeroZone(ev) {
      if (!els.hero) return;
      const { escapeHtml } = host.ui;
      const { kpis, combatStats, ledger, sp } = ev;
      const s = st.build.settings;
      const prev = st.verdict;

      if (els.metaDmg) els.metaDmg.textContent = fmtDmgCompact(kpis.damagePerDay);
      if (els.metaNet) els.metaNet.textContent = `${fmtSigned(kpis.netPerDay, 0)}c`;

      const dDmg = prev ? prev.proposedEval.kpis.damagePerDay - kpis.damagePerDay : 0;
      const dNet = prev ? prev.proposedEval.kpis.netPerDay - kpis.netPerDay : 0;
      const dCost1M = prev ? prev.proposedEval.kpis.costPer1M - kpis.costPer1M : 0;

      const totalInc = Math.max(1, ledger.totalIncome);
      const ecoPct = Math.round((ledger.ecoIncome / totalInc) * 100);
      const fightPct = 100 - ecoPct;
      const burnPct = Math.min(100, Math.round((ledger.fightCost / totalInc) * 100));

      const sourceBadge = st.snapshot.source === 'live'
        ? `<span class="bld-delta-pill is-pos">LIVE · ${escapeHtml(st.snapshot.username)} · Rank #${st.snapshot.militaryRank || 1} (+${combatStats.milRankBonusPct.toFixed(1)}%)</span>`
        : `<span class="bld-delta-pill is-warn">SAMPLE BUILD · LOAD PLAYER ABOVE</span>`;

      const minNetLabel = `${s.minNetPerDay >= 0 ? '+' : ''}${Math.round(s.minNetPerDay)}c`;

      els.hero.innerHTML = `
        <div class="bld-panel-head">
          <div class="bld-head-left">
            <span class="bld-eyebrow">CURRENT BUILD OVERVIEW</span>
            ${sourceBadge}
          </div>
          <div class="bld-head-right">
            <span class="mono" style="font-size:11.5px;color:var(--text-muted)">Lv.${st.build.level} · SP ${sp.used}/${sp.budget} (<strong style="color:${sp.left >= 0 ? 'var(--text)' : 'var(--health-text)'}">${sp.left >= 0 ? `${sp.left} left` : sp.left}</strong>)</span>
            <button type="button" class="btn btn-ghost dt-mini-btn" id="btn-bld-sync" ${st.loading ? 'disabled' : ''}>${st.loading ? 'Syncing…' : '↻ Sync'}</button>
          </div>
        </div>
        <div class="bld-kpi-grid">
          <div class="bld-kpi-card">
            <div class="bld-kpi-bar" style="background:var(--accent)"></div>
            <div class="bld-kpi-label">Damage / day</div>
            <div class="bld-kpi-val-row">
              <span class="bld-kpi-val" id="bld-kpi-dmg">${fmtDmgCompact(kpis.damagePerDay)}</span>
              ${prev && Math.abs(dDmg) >= 50 ? `<span class="bld-delta-pill ${dDmg >= 0 ? 'is-pos' : 'is-neg'}">${dDmg < 0 ? '-' : '+'}${fmtDmgCompact(Math.abs(dDmg))}</span>` : ''}
            </div>
            <div class="bld-kpi-sub" id="bld-kpi-dmg-sub">${Math.round(combatStats.hitsPerDay)} hits · ${Math.round(combatStats.avgDmgPerHit)} avg</div>
          </div>
          <div class="bld-kpi-card">
            <div class="bld-kpi-bar" style="background:#3b82f6"></div>
            <div class="bld-kpi-label">Eco Income</div>
            <div class="bld-kpi-val-row">
              <span class="bld-kpi-val" id="bld-kpi-eco">+${fmtMoney(kpis.ecoIncome, 1)}c</span>
            </div>
            <div class="bld-kpi-sub" id="bld-kpi-eco-sub">${combatStats.companiesCount} comp + ${Math.round(combatStats.energyWork)} eng</div>
          </div>
          <div class="bld-kpi-card">
            <div class="bld-kpi-bar" style="background:var(--safe)"></div>
            <div class="bld-kpi-label">Fight Income</div>
            <div class="bld-kpi-val-row">
              <span class="bld-kpi-val" id="bld-kpi-finc">+${fmtMoney(kpis.fightIncome, 1)}c</span>
            </div>
            <div class="bld-kpi-sub">bounty + loot + cases</div>
          </div>
          <div class="bld-kpi-card">
            <div class="bld-kpi-bar" style="background:var(--health)"></div>
            <div class="bld-kpi-label">Fight Cost</div>
            <div class="bld-kpi-val-row">
              <span class="bld-kpi-val is-neg" id="bld-kpi-fcost">-${fmtMoney(kpis.fightCost, 1)}c</span>
            </div>
            <div class="bld-kpi-sub">food + ammo + wear</div>
          </div>
          <div class="bld-kpi-card">
            <div class="bld-kpi-bar" id="bld-kpi-net-bar" style="background:${kpis.netPerDay >= s.minNetPerDay ? 'var(--safe)' : 'var(--warn)'}"></div>
            <div class="bld-kpi-label">Net / day</div>
            <div class="bld-kpi-val-row">
              <span class="bld-kpi-val ${kpis.netPerDay >= 0 ? 'is-pos' : 'is-neg'}" id="bld-kpi-net">${fmtSigned(kpis.netPerDay, 1)}c</span>
              ${prev && Math.abs(dNet) >= 0.5 ? `<span class="bld-delta-pill ${dNet >= 0 ? 'is-pos' : 'is-neg'}">${fmtSigned(dNet, 0)}</span>` : ''}
            </div>
            <div class="bld-kpi-sub" id="bld-kpi-net-sub">min target ${minNetLabel}</div>
          </div>
          <div class="bld-kpi-card">
            <div class="bld-kpi-bar" style="background:var(--warn)"></div>
            <div class="bld-kpi-label">Cost / 1M dmg</div>
            <div class="bld-kpi-val-row">
              <span class="bld-kpi-val" id="bld-kpi-c1m">${fmtMoney(kpis.costPer1M, 0)}c</span>
              ${prev && Math.abs(dCost1M) >= 2 ? `<span class="bld-delta-pill ${dCost1M <= 0 ? 'is-pos' : 'is-neg'}">${fmtSigned(dCost1M, 0)}</span>` : ''}
            </div>
            <div class="bld-kpi-sub">fight cost per 1M</div>
          </div>
        </div>
        <div class="bld-combat-strip">
          <div class="bld-combat-stats" id="bld-combat-stats">
            <span>EFF ATK <strong>${Math.round(combatStats.effectiveAtk)}</strong></span>
            <span>PREC <strong class="${combatStats.precisionRaw > 100 ? 'is-over' : ''}">${Math.round(combatStats.precisionRaw)}%${combatStats.overflowAtk > 0 ? ` (+${Math.round(combatStats.overflowAtk)})` : ''}</strong></span>
            <span>CRIT <strong>${Math.round(combatStats.critChancePct)}%/+${Math.round(combatStats.critDmgPct)}%</strong></span>
            <span>ARM <strong>${Math.round(combatStats.armorEff)}%</strong></span>
            <span>DOD <strong>${Math.round(combatStats.dodgeEff)}%</strong></span>
            <span>HP <strong>${Math.round(combatStats.hpMax)}</strong></span>
            <span>LOOT <strong>${Math.round(combatStats.lootChancePct)}%</strong></span>
          </div>
          <span id="bld-mix-text">Eco ${ecoPct}% · Fight ${fightPct}% · Burn ${burnPct}%</span>
        </div>
        <div class="bld-cashbar" aria-hidden="true">
          <div class="bld-cashbar-eco" id="bld-cb-eco" style="width:${ecoPct}%"></div>
          <div class="bld-cashbar-fight" id="bld-cb-fight" style="width:${fightPct}%"></div>
        </div>
      `;
    }

    function renderQuickZone() {
      if (!els.quick) return;
      const s = st.build.settings;
      els.quick.innerHTML = `
        <div class="bld-pill-group">
          <span class="bld-group-label">Min Net/d:</span>
          ${NET_PRESETS.map(
            ([v, lbl]) =>
              `<button type="button" class="bld-pill${Number(s.minNetPerDay) === v ? ' is-active' : ''}" data-bld-min-net="${v}">${lbl}</button>`
          ).join('')}
        </div>
        <div class="bld-pill-group">
          <span class="bld-group-label">Battle Bonus:</span>
          ${BONUS_PRESETS.map(
            (v) =>
              `<button type="button" class="bld-pill${Number(s.battleBonusPct) === v ? ' is-active' : ''}" data-bld-bonus="${v}">+${v}%</button>`
          ).join('')}
        </div>
        <div class="bld-pill-group">
          <span class="bld-group-label">Bounty/1M:</span>
          ${BOUNTY_PRESETS.map(
            (v) =>
              `<button type="button" class="bld-pill${Number(s.bountyPer1M) === v ? ' is-active' : ''}" data-bld-bounty="${v}">${v}c</button>`
          ).join('')}
        </div>
        <button type="button" class="bld-pill${st.build.gear.pill === 'on' ? ' is-warn-on' : ''}" id="btn-bld-pill-toggle">Pill: ${st.build.gear.pill === 'on' ? 'ON' : 'OFF'}</button>
      `;
    }

    function renderSolverZone(ev) {
      if (!els.solver) return;
      const { escapeHtml } = host.ui;
      const s = st.build.settings;
      const prev = st.verdict;
      const minNetLabel = `${s.minNetPerDay >= 0 ? '+' : ''}${Math.round(s.minNetPerDay)}c`;
      const verdictToneClass = prev
        ? (prev.mode === 'next' && prev.verdict === 'SAVE_SP'
            ? 'is-warn'
            : prev.feasible === false
              ? 'is-neg'
              : prev.mode === 'max_profit'
                ? 'is-pos'
                : 'is-pri')
        : 'is-pri';

      const drawerHtml = st.inlineDrawer === 'save'
        ? `<div class="bld-inline-drawer">
            <div class="bld-inline-row">
              <input type="text" class="bld-text-input" id="bld-save-name" maxlength="32" value="Lv.${st.build.level} Build #${st.savedBuilds.length + 1}" placeholder="Build name…" />
              <button type="button" class="btn btn-primary dt-mini-btn" id="btn-bld-save-confirm">Save Build</button>
              <button type="button" class="btn btn-ghost dt-mini-btn" id="btn-bld-drawer-close">Cancel</button>
            </div>
          </div>`
        : st.inlineDrawer === 'saved'
          ? `<div class="bld-inline-drawer">
              <div class="bld-inline-row">
                ${
                  st.savedBuilds.length === 0
                    ? `<span style="color:var(--text-muted)">No saved builds yet. Click <strong>Save</strong> to bookmark your setup.</span>`
                    : st.savedBuilds
                        .map(
                          (b, idx) => `<span class="bld-saved-chip">
                            <button type="button" data-bld-load-saved="${idx}">${escapeHtml(b.name)}</button>
                            <button type="button" data-bld-del-saved="${idx}" title="Delete" style="color:var(--text-dim)">×</button>
                          </span>`
                        )
                        .join('')
                }
                <button type="button" class="btn btn-ghost dt-mini-btn" id="btn-bld-drawer-close" style="margin-left:auto">Close</button>
              </div>
            </div>`
          : st.inlineDrawer === 'share'
            ? `<div class="bld-inline-drawer">
                <div class="bld-inline-row">
                  <input type="text" class="bld-text-input" id="bld-share-input" value="${escapeHtml(encodeShareCode(st.build))}" />
                  <button type="button" class="btn btn-primary dt-mini-btn" id="btn-bld-share-copy">Copy</button>
                  <button type="button" class="btn btn-ghost dt-mini-btn" id="btn-bld-share-import">Import</button>
                  <button type="button" class="btn btn-ghost dt-mini-btn" id="btn-bld-drawer-close">Close</button>
                </div>
              </div>`
            : '';

      const calib = st.snapshot.liveApiTotals;
      const calibHtml = calib
        ? `<div style="border-top:1px solid var(--border);margin-top:4px;padding-top:4px;color:var(--text-muted)">API Check → ATK ${calib.attack ?? '—'} · PREC ${calib.precision ?? '—'}% · ARM ${calib.armor ?? '—'}% · DOD ${calib.dodge ?? '—'}% · HP ${calib.health ?? '—'}</div>`
        : '';

      const frontierHtml = prev?.frontier?.length
        ? `<div class="bld-frontier-strip">
            ${prev.frontier.map((f) => {
              const isAct = prev.mode === 'max_profit' ? f.goal === 'profit' : (f.goal === 'damage' && Number(s.minNetPerDay) === f.floor);
              return `<button type="button" class="bld-frontier-btn${isAct ? ' is-active' : ''}" data-bld-frontier-floor="${f.floor}" data-bld-frontier-goal="${f.goal}">
                <div class="bld-frontier-lbl">${escapeHtml(f.label)}</div>
                <div class="bld-frontier-vals">${f.damageK.toFixed(0)}K · ${fmtSigned(f.netPerDay, 0)}c</div>
              </button>`;
            }).join('')}
          </div>`
        : '';

      els.solver.innerHTML = `
        <div class="bld-solver-deck" role="group" aria-label="Optimizer actions">
          <button type="button" class="bld-solver-btn${st.activeSolver === 'next' ? ' is-active' : ''}" data-bld-solve="next">
            <div class="bld-solver-btn-top"><span class="bld-solver-title">Next Level-Up</span><span class="bld-solver-dot" style="background:var(--warn)"></span></div>
            <div class="bld-solver-sub">Spend now vs. Save SP</div>
          </button>
          <button type="button" class="bld-solver-btn${st.activeSolver === 'max_dmg' ? ' is-active' : ''}" data-bld-solve="max_dmg">
            <div class="bld-solver-btn-top"><span class="bld-solver-title">Max Damage</span><span class="bld-solver-dot" style="background:var(--accent)"></span></div>
            <div class="bld-solver-sub">Min Net ${minNetLabel}/d</div>
          </button>
          <button type="button" class="bld-solver-btn${st.activeSolver === 'max_profit' ? ' is-active' : ''}" data-bld-solve="max_profit">
            <div class="bld-solver-btn-top"><span class="bld-solver-title">Max Profit</span><span class="bld-solver-dot" style="background:var(--safe)"></span></div>
            <div class="bld-solver-sub">Highest Net / day</div>
          </button>
          <button type="button" class="bld-solver-btn${st.activeSolver === 'gear_only' ? ' is-active' : ''}" data-bld-solve="gear_only">
            <div class="bld-solver-btn-top"><span class="bld-solver-title">Gear Only</span><span class="bld-solver-dot" style="background:#3b82f6"></span></div>
            <div class="bld-solver-sub">Keep skills fixed</div>
          </button>
          <div class="bld-solver-utils">
            ${st.undoStack.length > 0 ? `<button type="button" class="btn btn-ghost dt-mini-btn" id="btn-bld-undo">↩ Undo</button>` : ''}
            <button type="button" class="btn btn-ghost dt-mini-btn" id="btn-bld-save">Save</button>
            <button type="button" class="btn btn-ghost dt-mini-btn" id="btn-bld-saved-toggle">Saved (${st.savedBuilds.length})</button>
            <button type="button" class="btn btn-ghost dt-mini-btn" id="btn-bld-share">Code</button>
            <button type="button" class="btn btn-ghost dt-mini-btn" id="btn-bld-reset">Reset</button>
          </div>
        </div>
        ${drawerHtml}
        ${
          prev
            ? `<section class="bld-verdict" aria-live="polite">
                <div class="bld-verdict-head">
                  <div class="bld-verdict-title-wrap">
                    <span class="bld-delta-pill ${verdictToneClass}">${escapeHtml(prev.badge)}</span>
                    <span class="bld-verdict-title">${escapeHtml(prev.title)}</span>
                  </div>
                  <div class="bld-head-right">
                    ${
                      prev.mode === 'next'
                        ? `<div class="bld-pill-group">
                            <button type="button" class="bld-pill is-sm${st.nextObjective === 'damage' ? ' is-active' : ''}" data-bld-next-obj="damage">Dmg</button>
                            <button type="button" class="bld-pill is-sm${st.nextObjective === 'profit' ? ' is-active' : ''}" data-bld-next-obj="profit">Profit</button>
                          </div>`
                        : ''
                    }
                    <button type="button" class="btn btn-ghost dt-mini-btn" id="btn-bld-math">${st.showMath ? 'Hide Math ▴' : 'Show Math ▾'}</button>
                    <button type="button" class="btn btn-ghost dt-mini-btn" id="btn-bld-dismiss">Dismiss</button>
                    ${prev.verdict === 'SAVE_SP' ? '' : '<button type="button" class="btn btn-primary dt-mini-btn" id="btn-bld-apply">Apply Plan</button>'}
                  </div>
                </div>
                <p class="bld-verdict-body">${escapeHtml(prev.body)}</p>
                ${
                  prev.chips?.length
                    ? `<div class="bld-verdict-chips">
                        ${prev.chips.map((c) => `<div class="bld-vchip${c.highlight ? ' is-hi' : ''}">
                          <div class="bld-vchip-lbl">${escapeHtml(c.label)}</div>
                          <div class="bld-vchip-val">${escapeHtml(c.value)}</div>
                        </div>`).join('')}
                      </div>`
                    : ''
                }
                ${frontierHtml}
                ${
                  st.showMath
                    ? (() => {
                        const isPropChange = prev.proposedEval && prev.proposedEval !== prev.baseEval && prev.verdict !== 'SAVE_SP';
                        const bd = isPropChange ? prev.proposedEval.breakdown : ev.breakdown;
                        const label = isPropChange
                          ? 'Proposed Plan Formula Inspector (Clean-Room WarEra EV)'
                          : 'Formula Inspector (Clean-Room WarEra EV)';
                        return `<div class="bld-math-box">
                        <div class="bld-math-title">${label}</div>
                        <div>BaseAtk = ${escapeHtml(bd.formulaBaseAtk)}</div>
                        <div>AvgDmg/Hit = ${escapeHtml(bd.formulaAvgDmg)}</div>
                        <div>HP/Hit = ${escapeHtml(bd.formulaHpPerHit)}</div>
                        <div>Hits/Day = ${escapeHtml(bd.formulaDailyHits)}</div>
                        <div>Cost/1M = ${escapeHtml(bd.formulaCostPer1M)}</div>
                        <div style="color:var(--text-muted);font-family:var(--font-sans);margin-top:2px;">${escapeHtml(bd.note)}</div>
                        ${calibHtml}
                      </div>`;
                      })()
                    : ''
                }
              </section>`
            : ''
        }
      `;
    }

    function renderSettingsZone(ev) {
      if (!els.settingsSummary || !els.settingsBody) return;
      const { escapeHtml } = host.ui;
      const s = st.build.settings;
      const { combatStats, ledger } = ev;
      const locksCount = countLocks();
      const minNetLabel = `${s.minNetPerDay >= 0 ? '+' : ''}${Math.round(s.minNetPerDay)}c`;
      const summary = `Net ≥ ${minNetLabel} · Rank +${combatStats.milRankBonusPct.toFixed(1)}% · Bounty ${s.bountyPer1M}c/1M · Comp: ${s.companiesPolicy === 'cap' ? `Cap ${s.companiesCap}` : s.companiesPolicy === 'keep' ? 'Keep' : 'Auto'} · ${locksCount} locked`;

      els.settingsSummary.innerHTML = `
        <span>⚙ Settings &amp; Locks <span class="bld-delta-pill is-warn" style="margin-left:6px">${locksCount} locked</span></span>
        <span class="bld-summary-meta">${escapeHtml(summary)} ▾</span>
      `;

      els.settingsBody.innerHTML = `
        <div class="bld-settings-grid">
          <div class="bld-settings-col">
            <div class="bld-col-title">Profit &amp; Economy</div>
            <label class="bld-setting-row">
              <span>Min Net / day (coins)</span>
              <input type="number" class="bld-setting-input" id="bld-num-minnet" data-bld-setting="minNetPerDay" value="${Math.round(s.minNetPerDay)}" />
            </label>
            <input type="range" class="bld-range" id="bld-rng-minnet" min="-250" max="600" step="25" data-bld-setting-range="minNetPerDay" value="${Math.max(-250, Math.min(600, s.minNetPerDay))}" />
            <div class="bld-setting-hint">Floor respected by Max Damage &amp; Gear Only</div>

            <label class="bld-setting-row" style="margin-top:4px">
              <span>Min Damage / day (K)</span>
              <input type="number" class="bld-setting-input" id="bld-num-mindmg" min="0" step="50" data-bld-setting="minDamagePerDay" value="${Math.max(0, Math.round(Number(s.minDamagePerDay) || 0))}" />
            </label>
            <div class="bld-setting-hint">Optional floor respected by Max Profit, Max Damage &amp; Gear Only</div>

            <div class="bld-setting-row" style="margin-top:2px">
              <span>Work Energy</span>
              <label class="checkbox-label"><input type="checkbox" data-bld-flag="energyAuto"${s.energyAuto ? ' checked' : ''} /><span>Auto</span></label>
            </div>
            <div class="bld-setting-row">
              <input type="range" class="bld-range" id="bld-rng-energy" min="0" max="${Math.round(combatStats.energyWorkCap)}" step="5" data-bld-setting-range="energyWork" value="${Math.round(combatStats.energyWork)}"${s.energyAuto ? ' disabled' : ''} />
              <span class="mono" id="bld-lbl-energy" style="width:62px;text-align:right">${Math.round(combatStats.energyWork)}/${Math.round(combatStats.energyWorkCap)}</span>
            </div>

            <div>
              <div style="margin-bottom:4px;color:var(--text-muted)">Companies Policy ${st.snapshot.source === 'live' ? '<span class="bld-rolled-tag">AUTO</span>' : ''}</div>
              <div class="bld-pill-group">
                ${[['auto', 'Auto'], ['keep', 'Keep'], ['cap', 'Cap at']].map(
                  ([k, l]) => `<button type="button" class="bld-pill is-sm${s.companiesPolicy === k ? ' is-active' : ''}" data-bld-comp-policy="${k}">${l}</button>`
                ).join('')}
                ${s.companiesPolicy === 'cap' ? `<input type="number" min="1" max="12" class="bld-setting-input" style="width:52px" data-bld-setting="companiesCap" value="${s.companiesCap}" />` : ''}
              </div>
            </div>

            <div class="bld-chk-grid">
              <label><span>Player Level</span><input type="number" min="1" max="120" class="bld-setting-input" style="width:100%;margin-top:2px" id="bld-input-level" value="${st.build.level}" /></label>
              <label><span>Extra Mastery</span><input type="number" min="0" max="50" class="bld-setting-input" style="width:100%;margin-top:2px" id="bld-input-mastery" value="${st.build.masteryPoints}" /></label>
            </div>
          </div>

          <div class="bld-settings-col">
            <div class="bld-col-title">Combat &amp; Income</div>
            <div class="bld-chk-grid">
              <label><span>Rank Bonus % ${st.snapshot.source === 'live' ? '<span class="bld-rolled-tag">AUTO</span>' : ''}</span><input type="number" step="0.5" min="0" max="100" class="bld-setting-input" style="width:100%;margin-top:2px" id="bld-num-rank" data-bld-setting="militaryRankBonusPct" value="${s.militaryRankBonusPct}" /></label>
              <label><span>Battle Bonus %</span><input type="number" step="5" class="bld-setting-input" style="width:100%;margin-top:2px" id="bld-num-bonus" data-bld-setting="battleBonusPct" value="${s.battleBonusPct}" /></label>
            </div>
            <label class="bld-setting-row">
              <span>Bounty / 1M dmg (cc)</span>
              <input type="number" min="0" max="200" step="5" class="bld-setting-input" id="bld-num-bounty" data-bld-setting="bountyPer1M" value="${s.bountyPer1M}" />
            </label>
            <input type="range" class="bld-range" id="bld-rng-bounty" min="0" max="150" step="5" data-bld-setting-range="bountyPer1M" value="${Math.max(0, Math.min(150, s.bountyPer1M))}" />
            <div class="bld-setting-hint">Typical WarEra contracts: 30–100 cc / 1M dmg</div>

            <div class="bld-setting-row">
              <span>MU Help HP / day ${st.snapshot.source === 'live' ? '<span class="bld-rolled-tag">AUTO</span>' : ''}</span>
              <div class="bld-pill-group">
                ${[0, 10, 20].map((h) => `<button type="button" class="bld-pill is-sm${Number(s.muHelpHp) === h ? ' is-active' : ''}" data-bld-mu-hp="${h}">+${h}</button>`).join('')}
              </div>
            </div>
            <div class="bld-setting-row">
              <span title="Pill ON caps burst regen window to 18h (1.8×)">Active Hours / day</span>
              <div class="bld-pill-group">
                ${ACTIVE_HOURS_PRESETS.map((h) => `<button type="button" class="bld-pill is-sm${Number(s.activeHours) === h ? ' is-active' : ''}" data-bld-active-hrs="${h}">${h}h</button>`).join('')}
              </div>
            </div>
            <div class="bld-setting-hint">Pill ON caps burst window to 18h (1.8× regen)</div>

            <div class="bld-chk-list">
              <div class="bld-chk-row"><label class="checkbox-label"><input type="checkbox" data-bld-flag="includeScrap"${s.includeScrap ? ' checked' : ''} /><span>Scrap Refund</span></label><span class="bld-chk-val" id="bld-cv-scrap">+${fmtMoney(ledger.scrapRefund, 1)}c</span></div>
              <div class="bld-chk-row"><label class="checkbox-label"><input type="checkbox" data-bld-flag="includeCases"${s.includeCases ? ' checked' : ''} /><span>Case Drops</span></label><span class="bld-chk-val" id="bld-cv-cases">+${fmtMoney(ledger.casesIncome, 1)}c</span></div>
              <div class="bld-chk-row"><label class="checkbox-label"><input type="checkbox" data-bld-flag="includeMissions"${s.includeMissions ? ' checked' : ''} /><span>Missions + Daily</span></label><span class="bld-chk-val" id="bld-cv-missions">+${fmtMoney(ledger.missionsIncome, 0)}c</span></div>
              <div class="bld-chk-row"><label class="checkbox-label"><input type="checkbox" data-bld-flag="includeLeagues"${s.includeLeagues ? ' checked' : ''} /><span>Leagues Share</span></label><span class="bld-chk-val" id="bld-cv-leagues">+${fmtMoney(ledger.leaguesIncome, 0)}c</span></div>
              <div class="bld-chk-row"><label class="checkbox-label"><input type="checkbox" data-bld-flag="autoLootEv"${s.autoLootEv ? ' checked' : ''} /><span>Auto Battle Loot</span></label><span class="bld-chk-val" id="bld-cv-loot">+${fmtMoney(ledger.battleLootIncome, 1)}c</span></div>
            </div>
            ${!s.autoLootEv ? `<label class="bld-setting-row"><span>Custom Loot / 1M</span><input type="number" class="bld-setting-input" data-bld-setting="customLootPer1M" value="${s.customLootPer1M}" /></label>` : ''}
            <div class="bld-chk-grid">
              <label class="checkbox-label"><input type="checkbox" data-bld-flag="strategicBonus"${s.strategicBonus ? ' checked' : ''} /><span>Strategic Res.</span></label>
              <label class="checkbox-label"><input type="checkbox" data-bld-flag="tournamentBonus"${s.tournamentBonus ? ' checked' : ''} /><span>Tourney (+12%)</span></label>
            </div>
          </div>

          <div class="bld-settings-col">
            <div class="bld-setting-row">
              <span class="bld-col-title">Solver Locks</span>
              <div class="bld-pill-group">
                <button type="button" class="bld-pill is-sm${st.build.locks.allSkills ? ' is-warn-on' : ''}" id="btn-bld-lock-all-skills">${st.build.locks.allSkills ? '🔒 All Skills' : 'Lock Skills'}</button>
                <button type="button" class="bld-pill is-sm${st.build.locks.allGear ? ' is-warn-on' : ''}" id="btn-bld-lock-all-gear">${st.build.locks.allGear ? '🔒 All Gear' : 'Lock Gear'}</button>
              </div>
            </div>
            <div>
              <div style="margin-bottom:4px;color:var(--text-muted)">Pin Skills</div>
              <div class="bld-lock-chips">
                ${SKILL_DEFS.map((d) => {
                  const lk = isSkillLocked(st.build, d.id);
                  return `<button type="button" class="bld-lock-chip${lk ? ' is-locked' : ''}" data-bld-skill-lock="${d.id}">${d.short} ${st.build.skills[d.id] || 0}${lk ? ' 🔒' : ''}</button>`;
                }).join('')}
              </div>
            </div>
            <div>
              <div style="margin-bottom:4px;color:var(--text-muted)">Pin Gear &amp; Consumables</div>
              <div class="bld-lock-chips">
                ${ALL_GEAR_SLOTS.map((slot) => {
                  const lk = isGearLocked(st.build, slot);
                  return `<button type="button" class="bld-lock-chip${lk ? ' is-locked' : ''}" data-bld-gear-lock="${slot}">${slot[0].toUpperCase() + slot.slice(1)}${lk ? ' 🔒' : ''}</button>`;
                }).join('')}
              </div>
            </div>
          </div>
        </div>
      `;
    }

    function renderGearSlotCard(slot, label, ev) {
      const { escapeHtml } = host.ui;
      const currentId = st.build.gear[slot];
      const item = ev.gearResolved[slot] || getGearItem(slot, currentId);
      const locked = isGearLocked(st.build, slot);
      const isAmmoDisabled = slot === 'ammo' && !ev.gearResolved.weapon.usesAmmo;
      const price = ev.gearResolved.prices[slot] || 0;
      const priceStr = slot === 'ammo'
        ? (isAmmoDisabled ? '0c' : `${price.toFixed(2)}/h`)
        : slot === 'pill'
          ? (item.active ? `${fmtMoney(price, 0)}c/d` : '0c')
          : `${fmtMoney(price, price < 10 ? 1 : 0)}c`;

      const propId = st.verdict?.proposedState?.gear?.[slot];
      const propItem = propId && propId !== currentId ? getGearItem(slot, propId) : null;

      const selectOpts = slot === 'ammo' && ev.gearResolved.weapon.usesAmmo
        ? (GEAR_CATALOG.ammo || []).filter((opt) => LEGAL_FIREARM_AMMO.includes(opt.id))
        : (GEAR_CATALOG[slot] || []);

      return `
        <div class="bld-slot-card is-${item.rarity}" data-bld-hover-slot="${slot}">
          <div class="bld-slot-top">
            <span class="bld-slot-name-wrap">
              ${getGearIconSvg(item.code, 13)}
              <span>${label}</span>
            </span>
            <button type="button" class="bld-slot-lock${locked ? ' is-locked' : ''}" data-bld-gear-lock="${slot}" title="Lock ${label}">${locked ? '🔒' : '🔓'}</button>
          </div>
          <select class="bld-slot-select" id="bld-sel-${slot}" data-bld-gear-select="${slot}" aria-label="${label}" ${isAmmoDisabled ? 'disabled' : ''}>
            ${selectOpts.map((opt) => `<option value="${opt.id}"${opt.id === currentId ? ' selected' : ''}>${escapeHtml(opt.label)}</option>`).join('')}
          </select>
          <div class="bld-slot-meta">
            <span>${isAmmoDisabled ? 'Knife N/A' : slotStatLabel(slot, item, ev)}</span>
            <span>${priceStr}</span>
          </div>
          ${propItem ? `<div class="bld-slot-diff">→ ${escapeHtml(propItem.label)}</div>` : ''}
        </div>
      `;
    }

    function renderPaperdollZone(ev) {
      if (!els.paperdoll) return;
      const { ledger } = ev;
      els.paperdoll.innerHTML = `
        <div class="bld-panel-head">
          <div class="bld-head-left">
            <span class="bld-eyebrow">EQUIPMENT PAPERDOLL</span>
            <div class="bld-pill-group">
              ${[['1', 'Com'], ['2', 'Unc'], ['3', 'Rare'], ['4', 'Epic']].map(
                ([t, lbl]) => `<button type="button" class="bld-pill is-sm" data-bld-all-tier="${t}" title="Equip all unlocked armor as ${lbl}">${lbl}</button>`
              ).join('')}
              <button type="button" class="bld-pill is-sm${st.build.gearUseMarketAvg ? ' is-active' : ''}" id="btn-bld-roll-mode" title="Toggle between your exact equipped rolled stats and market-average replacement rolls for unlocked slots">${st.build.gearUseMarketAvg ? 'Avg Rolls' : 'Rolled'}</button>
            </div>
          </div>
          <button type="button" class="bld-pill is-sm${st.build.locks.allGear ? ' is-warn-on' : ''}" data-bld-toggle-gear-all="1">${st.build.locks.allGear ? '🔒 Locked' : '🔓 Lock All'}</button>
        </div>
        <div class="bld-paperdoll-grid">
          <div class="bld-slot-col">
            ${ARMOR_SLOTS.map((slot) => renderGearSlotCard(slot, slot[0].toUpperCase() + slot.slice(1), ev)).join('')}
          </div>
          <div class="bld-paperdoll-center">
            ${buildOperatorSvg(ev, st.build.level)}
            <div class="bld-wear-readout" id="bld-wear-readout">
              <div class="is-cost">Wear -${fmtMoney(ledger.weaponWear + ledger.armorWear, 1)}c/d</div>
              ${st.build.settings.includeScrap ? `<div class="is-refund">Scrap +${fmtMoney(ledger.scrapRefund, 1)}c/d</div>` : ''}
            </div>
          </div>
          <div class="bld-slot-col">
            ${renderGearSlotCard('weapon', 'Weapon', ev)}
            ${renderGearSlotCard('ammo', 'Ammo', ev)}
            ${renderGearSlotCard('food', 'Food', ev)}
            ${renderGearSlotCard('pill', 'Pill', ev)}
          </div>
        </div>
      `;
    }

    function renderSkillsZone(ev) {
      if (!els.skills) return;
      const { sp } = ev;
      const prev = st.verdict;

      const renderRow = (def) => {
        const lvl = st.build.skills[def.id] || 0;
        const propLvl = prev?.proposedState?.skills?.[def.id];
        const diff = propLvl != null ? propLvl - lvl : 0;
        const mast = st.build.mastery[def.id] || 0;
        const locked = isSkillLocked(st.build, def.id);
        const isRecTarget =
          st.activeSolver === 'next' &&
          prev &&
          prev.recommendedSkill === def.id &&
          prev.recommendedToLevel > lvl;

        const heatInfo = st.heatmap?.[def.id];
        const heatPct = heatInfo ? heatInfo.heat : 0;
        const heatLabel = heatInfo ? heatInfo.label : '—';

        let pipsHtml = '';
        for (let i = 1; i <= def.maxLvl; i++) {
          let cls = 'bld-pip';
          if (i <= lvl) {
            if (diff < 0 && i > propLvl) cls = 'bld-pip is-ghost-rem';
            else cls = def.group === 'eco' ? 'bld-pip is-eco' : 'bld-pip is-on';
          } else if (diff > 0 && i <= propLvl) {
            cls = isRecTarget ? 'bld-pip is-rec' : 'bld-pip is-ghost-add';
          } else if (isRecTarget && i === prev.recommendedToLevel) {
            cls = 'bld-pip is-rec';
          }
          pipsHtml += `<button type="button" class="${cls}" data-bld-skill="${def.id}" data-bld-lvl="${i}" title="Set ${def.name} to Lv.${i}"></button>`;
        }

        const nextCost = lvl < def.maxLvl ? `${skillUpgradeCost(lvl)}SP` : 'MAX';
        return `
          <div class="bld-skill-row">
            <div class="bld-skill-top">
              <div class="bld-skill-left">
                <button type="button" class="bld-slot-lock${locked ? ' is-locked' : ''}" data-bld-skill-lock="${def.id}" title="Lock ${def.name}">${locked ? '🔒' : '🔓'}</button>
                <span class="bld-skill-name">${def.name}</span>
                <span class="bld-skill-lvl">Lv.${lvl}</span>
                ${diff > 0 ? `<span class="bld-delta-pill ${isRecTarget ? 'is-warn' : 'is-pos'}">+${diff}</span>` : diff < 0 ? `<span class="bld-delta-pill is-neg">${diff}</span>` : ''}
              </div>
              <div class="bld-skill-right">
                <span>${nextCost}</span>
                <button type="button" class="bld-mast-btn" data-bld-mast="${def.id}" title="Click to add Mastery (Shift+click to subtract)">◆${mast}</button>
              </div>
            </div>
            <div class="bld-pips">${pipsHtml}</div>
            <div class="bld-skill-foot">
              <div class="bld-heat-track"><div class="bld-heat-fill" style="width:${heatPct}%"></div></div>
              <span>${heatLabel}</span>
            </div>
          </div>
        `;
      };

      els.skills.innerHTML = `
        <div class="bld-panel-head">
          <span class="bld-eyebrow">SKILLS &amp; MASTERY PIPS</span>
          <div class="bld-head-right">
            <span class="bld-delta-pill ${sp.left >= 0 ? 'is-warn' : 'is-neg'}">SP ${sp.used}/${sp.budget} (${sp.left >= 0 ? `${sp.left} left` : sp.left})</span>
            <span class="bld-delta-pill is-pri">◆ ${sp.masteryUsed}/${sp.masteryBudget}</span>
          </div>
        </div>
        <div class="bld-skills-split">
          <div class="bld-skill-group">
            <div class="bld-col-title">Fighting (9)</div>
            ${SKILL_DEFS.filter((d) => d.group === 'fight').map(renderRow).join('')}
          </div>
          <div class="bld-skill-group">
            <div class="bld-col-title">Economy (4)</div>
            ${SKILL_DEFS.filter((d) => d.group === 'eco').map(renderRow).join('')}
          </div>
        </div>
      `;
    }

    function renderLedgerZone(ev) {
      if (!els.ledgerSummary || !els.ledgerBody) return;
      const { kpis, combatStats, ledger } = ev;
      els.ledgerSummary.innerHTML = `
        <span>Daily Costs &amp; Income Breakdown</span>
        <span class="bld-summary-meta" style="color:${kpis.netPerDay >= 0 ? 'var(--safe-text,var(--safe))' : 'var(--health-text,var(--health))'}">Net ${fmtSigned(kpis.netPerDay, 1)}c/d · Cost/1M ${fmtMoney(kpis.costPer1M, 0)}c ▾</span>
      `;
      els.ledgerBody.innerHTML = `
        <div class="bld-ledger-grid">
          <div class="bld-ledger-col">
            <div class="bld-ledger-head is-cost"><span>Fighting Costs</span><span>-${fmtMoney(ledger.fightCost, 1)}c</span></div>
            <div class="bld-ledger-row"><span>Food (×${Math.round(combatStats.foodUnitsPerDay)})</span><span>-${fmtMoney(ledger.foodCost, 1)}c</span></div>
            <div class="bld-ledger-row"><span>Ammo</span><span>-${fmtMoney(ledger.ammoCost, 1)}c</span></div>
            <div class="bld-ledger-row"><span>Pill</span><span>-${fmtMoney(ledger.pillCost, 1)}c</span></div>
            <div class="bld-ledger-row"><span>Weapon wear (1%/hit)</span><span>-${fmtMoney(ledger.weaponWear, 1)}c</span></div>
            <div class="bld-ledger-row"><span>Armor wear (non-dodged)</span><span>-${fmtMoney(ledger.armorWear, 1)}c</span></div>
          </div>
          <div class="bld-ledger-col">
            <div class="bld-ledger-head is-inc"><span>Economy Income</span><span>+${fmtMoney(ledger.ecoIncome, 1)}c</span></div>
            <div class="bld-ledger-row"><span>Companies (AE, ×${combatStats.companiesCount}${ledger.companiesIsLive ? ' · live' : ''})</span><span>+${fmtMoney(ledger.autoEngineIncome, 1)}c</span></div>
            <div class="bld-ledger-row"><span>Employees (MGMT ${combatStats.mgmtVal}${ledger.companiesIsLive ? (ledger.companiesHasLiveEmployees ? ' · live' : ' · est.') : ''})</span><span>+${fmtMoney(ledger.employeesIncome, 1)}c</span></div>
            <div class="bld-ledger-row"><span>Self work (${Math.round(combatStats.energyWork)}/${Math.round(combatStats.energyWorkCap)} eng × ${(combatStats.activeHours / 10).toFixed(1)})</span><span>+${fmtMoney(ledger.selfWorkIncome, 1)}c</span></div>
            <div class="bld-ledger-row"><span>Missions + Daily</span><span>+${fmtMoney(ledger.missionsIncome, 1)}c</span></div>
            <div class="bld-ledger-row"><span>Weekly Leagues</span><span>+${fmtMoney(ledger.leaguesIncome, 1)}c</span></div>
            <div class="bld-ledger-head is-inc" style="margin-top:8px"><span>Fight Income</span><span>+${fmtMoney(ledger.fightIncome, 1)}c</span></div>
            <div class="bld-ledger-row"><span>Cases (${Math.round(combatStats.hitsPerDay * combatStats.precisionPct / 100)} hit × ${combatStats.lootChancePct.toFixed(0)}%)</span><span>+${fmtMoney(ledger.casesIncome, 1)}c</span></div>
            <div class="bld-ledger-row"><span>Battle loot${st.build.settings.autoLootEv !== false && st.snapshot?.battleLootPer1M > 0 ? ' (history)' : ''}</span><span>+${fmtMoney(ledger.battleLootIncome, 1)}c</span></div>
            <div class="bld-ledger-row"><span>Bounty (${st.build.settings.bountyPer1M}c/1M)</span><span>+${fmtMoney(ledger.bountyIncome, 1)}c</span></div>
            <div class="bld-ledger-row"><span>Scrap refund (0%-break)</span><span>+${fmtMoney(ledger.scrapRefund, 1)}c</span></div>
          </div>
        </div>
      `;
    }

    function renderAllZones() {
      const ev = evaluateBuild(st.build, st.snapshot);
      renderHeroZone(ev);
      renderQuickZone();
      renderSolverZone(ev);
      renderSettingsZone(ev);
      renderPaperdollZone(ev);
      renderSkillsZone(ev);
      renderLedgerZone(ev);
    }

    // Surgical 60fps in-place update for slider drags (zero focus loss!)
    function patchLiveMetrics() {
      const ev = evaluateBuild(st.build, st.snapshot);
      const { kpis, combatStats, ledger } = ev;
      const s = st.build.settings;
      const setTxt = (id, txt) => {
        const el = document.getElementById(id);
        if (el) el.textContent = txt;
      };
      setTxt('bld-kpi-dmg', fmtDmgCompact(kpis.damagePerDay));
      setTxt('bld-kpi-dmg-sub', `${Math.round(combatStats.hitsPerDay)} hits · ${Math.round(combatStats.avgDmgPerHit)} avg`);
      setTxt('bld-kpi-eco', `+${fmtMoney(kpis.ecoIncome, 1)}c`);
      setTxt('bld-kpi-eco-sub', `${combatStats.companiesCount} comp + ${Math.round(combatStats.energyWork)} eng`);
      setTxt('bld-kpi-finc', `+${fmtMoney(kpis.fightIncome, 1)}c`);
      setTxt('bld-kpi-fcost', `-${fmtMoney(kpis.fightCost, 1)}c`);
      const netEl = document.getElementById('bld-kpi-net');
      if (netEl) {
        netEl.textContent = `${fmtSigned(kpis.netPerDay, 1)}c`;
        netEl.className = `bld-kpi-val ${kpis.netPerDay >= 0 ? 'is-pos' : 'is-neg'}`;
      }
      setTxt('bld-kpi-net-sub', `min target ${s.minNetPerDay >= 0 ? '+' : ''}${Math.round(s.minNetPerDay)}c`);
      setTxt('bld-kpi-c1m', `${fmtMoney(kpis.costPer1M, 0)}c`);
      setTxt('bld-lbl-energy', `${Math.round(combatStats.energyWork)}/${Math.round(combatStats.energyWorkCap)}`);
      setTxt('bld-cv-scrap', `+${fmtMoney(ledger.scrapRefund, 1)}c`);
      setTxt('bld-cv-cases', `+${fmtMoney(ledger.casesIncome, 1)}c`);
      setTxt('bld-cv-missions', `+${fmtMoney(ledger.missionsIncome, 0)}c`);
      setTxt('bld-cv-leagues', `+${fmtMoney(ledger.leaguesIncome, 0)}c`);
      setTxt('bld-cv-loot', `+${fmtMoney(ledger.battleLootIncome, 1)}c`);
      if (els.metaDmg) els.metaDmg.textContent = fmtDmgCompact(kpis.damagePerDay);
      if (els.metaNet) els.metaNet.textContent = `${fmtSigned(kpis.netPerDay, 0)}c`;

      const numMinNet = document.getElementById('bld-num-minnet');
      if (numMinNet && document.activeElement !== numMinNet) numMinNet.value = String(Math.round(s.minNetPerDay));
      const numBounty = document.getElementById('bld-num-bounty');
      if (numBounty && document.activeElement !== numBounty) numBounty.value = String(Math.round(s.bountyPer1M));

      const totalInc = Math.max(1, ledger.totalIncome);
      const ecoPct = Math.round((ledger.ecoIncome / totalInc) * 100);
      const fightPct = 100 - ecoPct;
      const burnPct = Math.min(100, Math.round((ledger.fightCost / totalInc) * 100));
      setTxt('bld-mix-text', `Eco ${ecoPct}% · Fight ${fightPct}% · Burn ${burnPct}%`);
      const cbEco = document.getElementById('bld-cb-eco');
      const cbFight = document.getElementById('bld-cb-fight');
      if (cbEco) cbEco.style.width = `${ecoPct}%`;
      if (cbFight) cbFight.style.width = `${fightPct}%`;
    }

    async function syncPlayer({ overridePlayer = null, playerIdentifier = '', apiKeyOverride = null, force = false } = {}) {
      if (st.loading) return;
      st.loading = true;
      renderHeroZone(evaluateBuild(st.build, st.snapshot));
      try {
        const apiKey = apiKeyOverride ?? host.api.getActiveApiKey?.() ?? '';
        const targetPlayer = overridePlayer || (host.state.mode === 'live' ? host.state.player : null);
        const snap = await loadBuilderSnapshot(targetPlayer, apiKey, { playerIdentifier, force });
        st.snapshot = snap;
        const keepPrefs = { ...st.build.settings };
        st.build = createDefaultState(snap);
        // Preserve only non-profile UI toggles; player-derived settings (Rank, Companies, MU Help, Energy, Pill) always auto-load fresh
        st.build.settings = {
          ...st.build.settings,
          minNetPerDay: keepPrefs.minNetPerDay,
          minDamagePerDay: keepPrefs.minDamagePerDay,
          battleBonusPct: keepPrefs.battleBonusPct,
          bountyPer1M: keepPrefs.bountyPer1M,
          includeScrap: keepPrefs.includeScrap,
          includeCases: keepPrefs.includeCases,
          includeMissions: keepPrefs.includeMissions,
          includeLeagues: keepPrefs.includeLeagues,
          activeHours: keepPrefs.activeHours,
          autoLootEv: keepPrefs.autoLootEv,
          customLootPer1M: keepPrefs.customLootPer1M,
          strategicBonus: keepPrefs.strategicBonus,
          tournamentBonus: keepPrefs.tournamentBonus,
          energyAuto: keepPrefs.energyAuto,
          ...(keepPrefs.energyAuto === false ? { energyWork: keepPrefs.energyWork } : {}),
        };
        st.loadedUserId = snap.userId || '';
        st.activeSolver = null;
        st.verdict = null;
        st.undoStack = [];
        refreshHeatmap();
        if (snap.source === 'live') {
          host.ui.showBanner(`Loaded ${snap.username} (Lv.${snap.level} · Rank #${snap.militaryRank} +${snap.militaryRankBonusPct.toFixed(1)}%).`, 'ok');
        }
      } catch (err) {
        host.ui.showBanner(err?.message || 'Failed to sync player data into Skill Builder.', 'error');
      } finally {
        st.loading = false;
        renderAllZones();
      }
    }

    // Event delegation
    if (els.root) {
      els.root.addEventListener('click', (e) => {
        const target = e.target;

        // SVG Paperdoll part click focuses corresponding slot select
        const dollPart = target.closest('[data-doll-part]');
        if (dollPart) {
          const sel = document.getElementById(`bld-sel-${dollPart.dataset.dollPart}`);
          if (sel) {
            sel.focus();
            sel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }
          return;
        }

        const minNetBtn = target.closest('[data-bld-min-net]');
        if (minNetBtn) {
          st.build.settings.minNetPerDay = Number(minNetBtn.dataset.bldMinNet) || 0;
          persistPrefs();
          maybeRefreshVerdict();
          return;
        }
        const bonusBtn = target.closest('[data-bld-bonus]');
        if (bonusBtn) {
          st.build.settings.battleBonusPct = Number(bonusBtn.dataset.bldBonus) || 0;
          persistPrefs();
          maybeRefreshVerdict();
          return;
        }
        const bountyBtn = target.closest('[data-bld-bounty]');
        if (bountyBtn) {
          st.build.settings.bountyPer1M = Number(bountyBtn.dataset.bldBounty) || 0;
          persistPrefs();
          maybeRefreshVerdict();
          return;
        }
        const muBtn = target.closest('[data-bld-mu-hp]');
        if (muBtn) {
          st.build.settings.muHelpHp = Number(muBtn.dataset.bldMuHp) || 0;
          persistPrefs();
          maybeRefreshVerdict();
          return;
        }
        const hrsBtn = target.closest('[data-bld-active-hrs]');
        if (hrsBtn) {
          st.build.settings.activeHours = Number(hrsBtn.dataset.bldActiveHrs) || 24;
          persistPrefs();
          maybeRefreshVerdict();
          return;
        }
        const compBtn = target.closest('[data-bld-comp-policy]');
        if (compBtn) {
          st.build.settings.companiesPolicy = compBtn.dataset.bldCompPolicy;
          persistPrefs();
          maybeRefreshVerdict();
          return;
        }
        const tierBtn = target.closest('[data-bld-all-tier]');
        if (tierBtn) {
          const t = Number(tierBtn.dataset.bldAllTier);
          for (const slot of ARMOR_SLOTS) {
            if (!isGearLocked(st.build, slot) && GEAR_CATALOG[slot]?.[t]) {
              st.build.gear[slot] = GEAR_CATALOG[slot][t].id;
            }
          }
          maybeRefreshVerdict();
          return;
        }
        const solveBtn = target.closest('[data-bld-solve]');
        if (solveBtn) {
          runSolver(solveBtn.dataset.bldSolve);
          return;
        }
        const nextObjBtn = target.closest('[data-bld-next-obj]');
        if (nextObjBtn) {
          st.nextObjective = nextObjBtn.dataset.bldNextObj;
          runSolver('refresh');
          return;
        }
        const frontierBtn = target.closest('[data-bld-frontier-floor]');
        if (frontierBtn) {
          const goal = frontierBtn.dataset.bldFrontierGoal;
          if (goal === 'profit') {
            st.activeSolver = 'max_profit';
            runSolver('refresh');
          } else {
            st.build.settings.minNetPerDay = Number(frontierBtn.dataset.bldFrontierFloor) || 0;
            persistPrefs();
            st.activeSolver = 'max_dmg';
            runSolver('refresh');
          }
          return;
        }
        const pipBtn = target.closest('[data-bld-skill]');
        if (pipBtn) {
          const id = pipBtn.dataset.bldSkill;
          const lvl = Number(pipBtn.dataset.bldLvl) || 0;
          st.build.skills[id] = st.build.skills[id] === lvl ? Math.max(0, lvl - 1) : lvl;
          maybeRefreshVerdict();
          return;
        }
        const mastBtn = target.closest('[data-bld-mast]');
        if (mastBtn) {
          const id = mastBtn.dataset.bldMast;
          const cur = st.build.mastery[id] || 0;
          st.build.mastery[id] = e.shiftKey ? Math.max(0, cur - 1) : Math.min(10, cur + 1);
          maybeRefreshVerdict();
          return;
        }
        const skLockBtn = target.closest('[data-bld-skill-lock]');
        if (skLockBtn) {
          const id = skLockBtn.dataset.bldSkillLock;
          st.build.locks.skills[id] = !st.build.locks.skills[id];
          maybeRefreshVerdict();
          return;
        }
        const grLockBtn = target.closest('[data-bld-gear-lock]');
        if (grLockBtn) {
          const slot = grLockBtn.dataset.bldGearLock;
          st.build.locks.gear[slot] = !st.build.locks.gear[slot];
          maybeRefreshVerdict();
          return;
        }
        if (target.closest('#btn-bld-pill-toggle')) {
          st.build.gear.pill = st.build.gear.pill === 'on' ? 'off' : 'on';
          maybeRefreshVerdict();
          return;
        }
        if (target.closest('#btn-bld-roll-mode')) {
          st.build.gearUseMarketAvg = !st.build.gearUseMarketAvg;
          maybeRefreshVerdict();
          return;
        }
        if (target.closest('#btn-bld-sync')) {
          syncPlayer({ force: true });
          return;
        }
        if (target.closest('#btn-bld-math')) {
          st.showMath = !st.showMath;
          renderSolverZone(evaluateBuild(st.build, st.snapshot));
          return;
        }
        if (target.closest('#btn-bld-dismiss')) {
          st.activeSolver = null;
          st.verdict = null;
          renderAllZones();
          return;
        }
        if (target.closest('#btn-bld-apply') && st.verdict?.proposedState) {
          st.undoStack.push(cloneState(st.build));
          if (st.undoStack.length > 10) st.undoStack.shift();
          st.build = cloneState(st.verdict.proposedState);
          st.activeSolver = null;
          st.verdict = null;
          refreshHeatmap();
          host.ui.showBanner('Applied optimized build plan. Click ↩ Undo to revert.', 'ok');
          renderAllZones();
          return;
        }
        if (target.closest('#btn-bld-undo') && st.undoStack.length > 0) {
          st.build = st.undoStack.pop();
          st.activeSolver = null;
          st.verdict = null;
          refreshHeatmap();
          renderAllZones();
          return;
        }
        if (target.closest('#btn-bld-lock-all-skills')) {
          st.build.locks.allSkills = !st.build.locks.allSkills;
          maybeRefreshVerdict();
          return;
        }
        if (target.closest('#btn-bld-lock-all-gear') || target.closest('[data-bld-toggle-gear-all]')) {
          st.build.locks.allGear = !st.build.locks.allGear;
          maybeRefreshVerdict();
          return;
        }
        if (target.closest('#btn-bld-reset')) {
          st.undoStack.push(cloneState(st.build));
          if (st.undoStack.length > 10) st.undoStack.shift();
          st.build = createDefaultState(st.snapshot);
          st.activeSolver = null;
          st.verdict = null;
          refreshHeatmap();
          renderAllZones();
          return;
        }
        if (target.closest('#btn-bld-save')) {
          st.inlineDrawer = st.inlineDrawer === 'save' ? null : 'save';
          renderSolverZone(evaluateBuild(st.build, st.snapshot));
          return;
        }
        if (target.closest('#btn-bld-save-confirm')) {
          const inp = document.getElementById('bld-save-name');
          const name = (inp?.value || `Lv.${st.build.level} Build`).trim().slice(0, 32);
          st.savedBuilds.unshift({ name, state: cloneState(st.build), savedAt: Date.now() });
          if (st.savedBuilds.length > 12) st.savedBuilds.length = 12;
          persistSaved();
          st.inlineDrawer = 'saved';
          host.ui.showBanner(`Saved "${name}".`, 'ok');
          renderSolverZone(evaluateBuild(st.build, st.snapshot));
          return;
        }
        if (target.closest('#btn-bld-saved-toggle')) {
          st.inlineDrawer = st.inlineDrawer === 'saved' ? null : 'saved';
          renderSolverZone(evaluateBuild(st.build, st.snapshot));
          return;
        }
        if (target.closest('#btn-bld-share')) {
          st.inlineDrawer = st.inlineDrawer === 'share' ? null : 'share';
          renderSolverZone(evaluateBuild(st.build, st.snapshot));
          return;
        }
        if (target.closest('#btn-bld-share-copy')) {
          const inp = document.getElementById('bld-share-input');
          if (inp) {
            inp.select();
            navigator.clipboard?.writeText(inp.value).catch(() => {});
            host.ui.showBanner('Build code copied to clipboard.', 'ok');
          }
          return;
        }
        if (target.closest('#btn-bld-share-import')) {
          const inp = document.getElementById('bld-share-input');
          try {
            const parsed = decodeShareCode(inp?.value);
            if (!parsed) throw new Error('Invalid');
            st.undoStack.push(cloneState(st.build));
            if (st.undoStack.length > 10) st.undoStack.shift();
            const rawL = parsed.l != null && parsed.l !== '' ? Number(parsed.l) : NaN;
            st.build.level = Number.isFinite(rawL) ? Math.max(1, Math.min(120, Math.round(rawL))) : st.build.level;
            // v2 share codes stored unspent mastery in mp; v3 stores extra bonus mastery above level-50
            const rawMp = Number(parsed.v || 0) >= 3 && parsed.mp != null && parsed.mp !== '' ? Number(parsed.mp) : 0;
            st.build.masteryPoints = Number.isFinite(rawMp) ? Math.max(0, Math.min(50, Math.round(rawMp))) : 0;
            st.build.gearUseMarketAvg = Boolean(parsed.avg);
            if (parsed.sk && typeof parsed.sk === 'object') {
              for (const def of SKILL_DEFS) {
                if (parsed.sk[def.id] != null) {
                  st.build.skills[def.id] = Math.max(0, Math.min(def.maxLvl, Math.round(Number(parsed.sk[def.id]) || 0)));
                }
              }
            }
            if (parsed.ms && typeof parsed.ms === 'object') {
              for (const def of SKILL_DEFS) {
                if (parsed.ms[def.id] != null) {
                  st.build.mastery[def.id] = Math.max(0, Math.min(10, Math.round(Number(parsed.ms[def.id]) || 0)));
                }
              }
            }
            if (parsed.g && typeof parsed.g === 'object') {
              const cleanGear = { ...st.build.gear };
              for (const slot of ALL_GEAR_SLOTS) {
                if (typeof parsed.g[slot] === 'string' && GEAR_CATALOG[slot]?.some((x) => x.id === parsed.g[slot])) {
                  cleanGear[slot] = parsed.g[slot];
                }
              }
              st.build.gear = normalizeGearAmmo(cleanGear);
            }
            if (parsed.st && typeof parsed.st === 'object' && !Array.isArray(parsed.st)) {
              const allowedKeys = Object.keys(st.build.settings);
              for (const k of allowedKeys) {
                if (k in parsed.st && typeof parsed.st[k] === typeof st.build.settings[k]) {
                  if (k === 'companiesPolicy' && !['auto', 'keep', 'cap'].includes(parsed.st[k])) continue;
                  if (typeof parsed.st[k] === 'number' && !Number.isFinite(parsed.st[k])) continue;
                  st.build.settings[k] = parsed.st[k];
                }
              }
            }
            st.activeSolver = null;
            st.verdict = null;
            st.inlineDrawer = null;
            refreshHeatmap();
            host.ui.showBanner('Imported build code.', 'ok');
            renderAllZones();
          } catch (_) {
            host.ui.showBanner('Invalid build share code.', 'error');
          }
          return;
        }
        if (target.closest('#btn-bld-drawer-close')) {
          st.inlineDrawer = null;
          renderSolverZone(evaluateBuild(st.build, st.snapshot));
          return;
        }
        const loadSavedBtn = target.closest('[data-bld-load-saved]');
        if (loadSavedBtn) {
          const item = st.savedBuilds[Number(loadSavedBtn.dataset.bldLoadSaved)];
          if (item?.state) {
            st.undoStack.push(cloneState(st.build));
            if (st.undoStack.length > 10) st.undoStack.shift();
            st.build = cloneState(item.state);
            st.activeSolver = null;
            st.verdict = null;
            st.inlineDrawer = null;
            refreshHeatmap();
            renderAllZones();
          }
          return;
        }
        const delSavedBtn = target.closest('[data-bld-del-saved]');
        if (delSavedBtn) {
          st.savedBuilds.splice(Number(delSavedBtn.dataset.bldDelSaved), 1);
          persistSaved();
          renderSolverZone(evaluateBuild(st.build, st.snapshot));
        }
      });

      // Paperdoll hover sync: hovering slot card glows matching soldier SVG armor part
      els.root.addEventListener('pointerover', (e) => {
        const card = e.target.closest('[data-bld-hover-slot]');
        if (!card) return;
        const part = els.root.querySelector(`[data-doll-part="${card.dataset.bldHoverSlot}"]`);
        if (part) part.classList.add('is-hovered');
      });
      els.root.addEventListener('pointerout', (e) => {
        const card = e.target.closest('[data-bld-hover-slot]');
        if (!card) return;
        const part = els.root.querySelector(`[data-doll-part="${card.dataset.bldHoverSlot}"]`);
        if (part) part.classList.remove('is-hovered');
      });

      els.root.addEventListener('change', (e) => {
        const target = e.target;
        const gearSel = target.closest('[data-bld-gear-select]');
        if (gearSel) {
          const slot = gearSel.dataset.bldGearSelect;
          st.build.gear[slot] = gearSel.value;
          if (slot === 'weapon' || slot === 'ammo') {
            normalizeGearAmmo(st.build.gear);
          }
          maybeRefreshVerdict();
          return;
        }
        const setInput = target.closest('[data-bld-setting]');
        if (setInput) {
          st.build.settings[setInput.dataset.bldSetting] = Number(setInput.value) || 0;
          persistPrefs();
          maybeRefreshVerdict();
          return;
        }
        const setRange = target.closest('[data-bld-setting-range]');
        if (setRange) {
          st.build.settings[setRange.dataset.bldSettingRange] = Number(setRange.value) || 0;
          if (setRange.dataset.bldSettingRange === 'energyWork') st.build.settings.energyAuto = false;
          persistPrefs();
          maybeRefreshVerdict();
          return;
        }
        const flagChk = target.closest('[data-bld-flag]');
        if (flagChk) {
          const flag = flagChk.dataset.bldFlag;
          if (flag === 'energyAuto' && !flagChk.checked) {
            st.build.settings.energyWork = Math.round(evaluateBuild(st.build, st.snapshot).combatStats.energyWork);
          }
          st.build.settings[flag] = flagChk.checked;
          persistPrefs();
          maybeRefreshVerdict();
          return;
        }
        if (target.id === 'bld-input-level') {
          const rawLvl = Number(target.value);
          st.build.level = Math.max(1, Math.min(120, target.value !== '' && Number.isFinite(rawLvl) ? Math.round(rawLvl) : 37));
          maybeRefreshVerdict();
          return;
        }
        if (target.id === 'bld-input-mastery') {
          st.build.masteryPoints = Math.max(0, Math.min(50, Number(target.value) || 0));
          maybeRefreshVerdict();
        }
      });

      // Surgical 60fps live metrics update during slider drags / number typing
      els.root.addEventListener('input', (e) => {
        const range = e.target.closest('[data-bld-setting-range]');
        if (range) {
          const key = range.dataset.bldSettingRange;
          st.build.settings[key] = Number(range.value) || 0;
          if (key === 'energyWork') st.build.settings.energyAuto = false;
          patchLiveMetrics();
          return;
        }
        const num = e.target.closest('[data-bld-setting]');
        if (num) {
          const key = num.dataset.bldSetting;
          const v = Number(num.value);
          if (Number.isFinite(v)) {
            st.build.settings[key] = v;
            patchLiveMetrics();
          }
        }
      });
    }

    return {
      init() {
        loadSaved();
        refreshHeatmap();
        renderAllZones();
      },
      onActivate({ skipAutoCarry } = {}) {
        const curUid = host.state.mode === 'live' ? host.state.player.userId : '';
        if (!skipAutoCarry && !st.loading && curUid && st.loadedUserId !== curUid) {
          syncPlayer({ overridePlayer: host.state.player });
        } else {
          renderAllZones();
        }
      },
      onPlayerLoaded({ result, apiKey, isActiveTool }) {
        if (isActiveTool && result?.player?.userId && result.player.userId !== st.loadedUserId) {
          syncPlayer({ overridePlayer: result.player, apiKeyOverride: apiKey });
        }
      },
      async customLoadPlayer({ identifier, apiKey }) {
        await syncPlayer({
          overridePlayer: host.state.mode === 'live' ? host.state.player : null,
          playerIdentifier: identifier || '',
          apiKeyOverride: apiKey,
        });
      },
      isBusy() {
        return st.loading;
      },
    };
  },
};
