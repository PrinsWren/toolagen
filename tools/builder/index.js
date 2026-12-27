/**
 * Toolagen — Skill Builder & Optimizer Tool Module
 *
 * Fits natively into Toolagen's WRN-06 Field Unit hardware shell:
 * 1. Top Hero Overview (Damage/d, Eco Income, Fight Income, Fight Cost, Net/d, Cost / 1M dmg)
 * 2. Quick Target & Minimum Buttons (Min Net/d, Battle Bonus, Bounty/1M, Pill)
 * 3. Solver Action Deck (Next Level-Up, Max Damage, Max Profit, Gear Only) + Verdict & Math
 * 4. Expandable Curated Settings & Locks Drawer (3 clean columns)
 * 5. SVG Paperdoll Equipment + Interactive 10-Pip Skill & Mastery Board
 * 6. Collapsible Daily Costs & Income Breakdown
 */

import { DEFAULT_DEMO_SNAPSHOT, loadBuilderSnapshot } from './api.js?v=1.0.77-dev';
import {
  SKILL_DEFS,
  GEAR_CATALOG,
  ARMOR_SLOTS,
  ALL_GEAR_SLOTS,
  cloneState,
  createDefaultState,
  evaluateBuild,
  getGearItem,
  getGearIconSvg,
  isSkillLocked,
  isGearLocked,
  resolveItemPrice,
  skillUpgradeCost,
} from './engine.js?v=1.0.77-dev';
import {
  adviseNextLevelUps,
  solveMaxDamage,
  solveMaxProfit,
  solveGearOnly,
} from './solver.js?v=1.0.77-dev';
import { BUILDER_SCOPED_CSS } from './styles.js?v=1.0.77-dev';

const PREFS_KEY = 'toolagen_builder_prefs_v1';
const SAVED_KEY = 'toolagen_builder_saved_v1';

const NET_PRESETS = [
  [-200, 'Any (-200)'],
  [0, '0c'],
  [100, '+100c'],
  [250, '+250c'],
  [500, '+500c'],
];
const BONUS_PRESETS = [0, 20, 40, 60];
const BOUNTY_PRESETS = [0, 150, 300];

const playerMetaHtml = `
            <span class="meta-chip">Dmg/d <strong class="mono" id="bld-meta-dmg">—</strong></span>
            <span class="meta-chip">Net/d <strong class="mono" id="bld-meta-net">—</strong></span>
`;

const templateHtml = `
  <style id="bld-scoped-styles">${BUILDER_SCOPED_CSS}</style>
  <div class="bld-root" id="bld-root"></div>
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
    v: 1,
    l: state.level,
    mp: state.masteryPoints,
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
  if (!raw || typeof raw !== 'object' || !raw.sk || !raw.g) return null;
  return raw;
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
    'Enter a WarEra username/ID in the top bar to load your live skills, level, and equipment — or tweak the sample build below.',
  playerMetaHtml,
  templateHtml,

  create(host) {
    const rootEl = document.getElementById('bld-root');
    const metaDmgEl = document.getElementById('bld-meta-dmg');
    const metaNetEl = document.getElementById('bld-meta-net');

    const st = {
      snapshot: DEFAULT_DEMO_SNAPSHOT,
      build: createDefaultState(DEFAULT_DEMO_SNAPSHOT),
      loadedUserId: '',
      loading: false,
      activeSolver: null, // null | 'next' | 'max_dmg' | 'max_profit' | 'gear_only'
      verdict: null,
      showMath: false,
      settingsOpen: false,
      optBonusesOpen: false,
      ledgerOpen: false,
      savedOpen: false,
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
          st.build.settings = { ...st.build.settings, ...prefs };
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
        const adv = adviseNextLevelUps(st.build, st.snapshot, { horizonLevels: 2, objective: 'damage' });
        st.heatmap = adv.skillHeatmap;
      } catch (_) {
        st.heatmap = null;
      }
    }

    function runSolver(mode) {
      if (st.activeSolver === mode && mode !== 'refresh') {
        st.activeSolver = null;
        st.verdict = null;
        render();
        return;
      }
      const targetMode = mode === 'refresh' ? st.activeSolver : mode;
      if (!targetMode) return;
      st.activeSolver = targetMode;

      if (targetMode === 'next') {
        const res = adviseNextLevelUps(st.build, st.snapshot, { horizonLevels: 3, objective: 'damage' });
        st.verdict = res;
        st.heatmap = res.skillHeatmap;
      } else if (targetMode === 'max_dmg') {
        st.verdict = solveMaxDamage(st.build, st.snapshot);
      } else if (targetMode === 'max_profit') {
        st.verdict = solveMaxProfit(st.build, st.snapshot);
      } else if (targetMode === 'gear_only') {
        st.verdict = solveGearOnly(st.build, st.snapshot, { goal: 'damage' });
      }
      render();
    }

    function maybeRefreshVerdict() {
      if (st.activeSolver) {
        runSolver('refresh');
      } else {
        refreshHeatmap();
        render();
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

    function slotStatLabel(slot, item) {
      if (!item) return '';
      if (slot === 'weapon') return `+${item.atk} ATK`;
      if (slot === 'ammo') return item.bonusPct > 0 ? `+${item.bonusPct}% ATK` : '0%';
      if (slot === 'helmet') return item.critChance > 0 ? `+${item.critChance}% Crit` : '—';
      if (slot === 'chest' || slot === 'pants') return item.armor > 0 ? `+${item.armor} Arm` : '—';
      if (slot === 'gloves') return item.precision > 0 ? `+${item.precision}% Prec` : '—';
      if (slot === 'boots') return item.dodge > 0 ? `+${item.dodge} Dod` : '—';
      if (slot === 'food') return `+${item.healPct}% HP`;
      if (slot === 'pill') return item.active ? '+60%/8h' : 'Off';
      return '';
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
      const options = GEAR_CATALOG[slot] || [];

      return `
        <div class="bld-slot-card is-${item.rarity}">
          <div class="bld-slot-top">
            <span class="bld-slot-name-wrap">
              ${getGearIconSvg(item.code, 13)}
              <span>${label}</span>
            </span>
            <button type="button" class="bld-slot-lock${locked ? ' is-locked' : ''}" data-bld-gear-lock="${slot}" title="Lock ${label}">${locked ? '🔒' : '🔓'}</button>
          </div>
          <select class="bld-slot-select" data-bld-gear-select="${slot}" aria-label="${label}" ${isAmmoDisabled ? 'disabled' : ''}>
            ${options
              .map(
                (opt) =>
                  `<option value="${opt.id}"${opt.id === currentId ? ' selected' : ''}>${escapeHtml(opt.label)}</option>`
              )
              .join('')}
          </select>
          <div class="bld-slot-meta">
            <span>${isAmmoDisabled ? 'Knife N/A' : slotStatLabel(slot, item)}</span>
            <span>${priceStr}</span>
          </div>
        </div>
      `;
    }

    function renderSkillRow(def, ev) {
      const lvl = st.build.skills[def.id] || 0;
      const mast = st.build.mastery[def.id] || 0;
      const locked = isSkillLocked(st.build, def.id);
      const isRecTarget =
        st.activeSolver === 'next' &&
        st.verdict &&
        st.verdict.recommendedSkill === def.id &&
        st.verdict.recommendedToLevel > lvl;

      const heatInfo = st.heatmap?.[def.id];
      const heatPct = heatInfo ? heatInfo.heat : 0;
      const heatLabel = heatInfo ? heatInfo.label : '—';

      let pipsHtml = '';
      for (let i = 1; i <= def.maxLvl; i++) {
        const isOn = i <= lvl;
        const isRec = isRecTarget && i === st.verdict.recommendedToLevel;
        const cls = isOn
          ? (def.group === 'eco' ? 'bld-pip is-eco' : 'bld-pip is-on')
          : (isRec ? 'bld-pip is-rec' : 'bld-pip');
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
              ${isRecTarget ? `<span class="bld-delta-pill is-warn">${st.verdict.waitLevels > 0 ? `+${st.verdict.waitLevels}L` : 'NOW'}</span>` : ''}
            </div>
            <div class="bld-skill-right">
              <span>${nextCost}</span>
              <button type="button" class="bld-mast-btn" data-bld-mast="${def.id}" title="Click to increment Mastery (right-click or Shift-click to decrement)">◆${mast}</button>
            </div>
          </div>
          <div class="bld-pips">${pipsHtml}</div>
          <div class="bld-skill-foot">
            <div class="bld-heat-track"><div class="bld-heat-fill" style="width:${heatPct}%"></div></div>
            <span>${heatLabel}</span>
          </div>
        </div>
      `;
    }

    function render() {
      if (!rootEl) return;
      const { escapeHtml } = host.ui;
      const ev = evaluateBuild(st.build, st.snapshot);
      const { kpis, combatStats, ledger, sp, breakdown } = ev;
      const s = st.build.settings;
      const prev = st.verdict;

      if (metaDmgEl) metaDmgEl.textContent = fmtDmgCompact(kpis.damagePerDay);
      if (metaNetEl) metaNetEl.textContent = `${fmtSigned(kpis.netPerDay, 0)}c`;

      const dDmg = prev ? prev.proposedEval.kpis.damagePerDay - kpis.damagePerDay : 0;
      const dNet = prev ? prev.proposedEval.kpis.netPerDay - kpis.netPerDay : 0;
      const dCost1M = prev ? prev.proposedEval.kpis.costPer1M - kpis.costPer1M : 0;

      const totalInc = Math.max(1, ledger.totalIncome);
      const ecoPct = Math.round((ledger.ecoIncome / totalInc) * 100);
      const fightPct = 100 - ecoPct;
      const burnPct = Math.min(100, Math.round((ledger.fightCost / totalInc) * 100));

      const locksCount = countLocks();
      const sourceBadge = st.snapshot.source === 'live'
        ? `<span class="bld-delta-pill is-pos">LIVE · ${escapeHtml(st.snapshot.username)}</span>`
        : `<span class="bld-delta-pill is-warn">SAMPLE BUILD · LOAD PLAYER IN TOP BAR</span>`;

      const minNetLabel = `${s.minNetPerDay >= 0 ? '+' : ''}${Math.round(s.minNetPerDay)}c`;
      const settingsSummary = `Net ≥ ${minNetLabel} · Bonus +${s.battleBonusPct}% · Bounty ${s.bountyPer1M}c/1M · Comp: ${s.companiesPolicy === 'cap' ? `Cap ${s.companiesCap}` : s.companiesPolicy === 'keep' ? 'Keep' : 'Auto'} · ${locksCount} locked`;

      const verdictToneClass = prev
        ? (prev.mode === 'next' && prev.verdict === 'SAVE_SP'
            ? 'is-warn'
            : prev.feasible === false
              ? 'is-neg'
              : prev.mode === 'max_profit'
                ? 'is-pos'
                : 'is-pri')
        : 'is-pri';

      rootEl.innerHTML = `
        <!-- 1. HERO CURRENT OVERVIEW -->
        <section class="panel" aria-label="Current build overview">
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
                <span class="bld-kpi-val">${fmtDmgCompact(kpis.damagePerDay)}</span>
                ${prev && Math.abs(dDmg) >= 50 ? `<span class="bld-delta-pill ${dDmg >= 0 ? 'is-pos' : 'is-neg'}">${dDmg >= 0 ? '+' : ''}${fmtDmgCompact(Math.abs(dDmg)).replace(/^/, dDmg < 0 ? '-' : '')}</span>` : ''}
              </div>
              <div class="bld-kpi-sub">${Math.round(combatStats.hitsPerDay)} hits · ${Math.round(combatStats.avgDmgPerHit)} avg</div>
            </div>

            <div class="bld-kpi-card">
              <div class="bld-kpi-bar" style="background:#3b82f6"></div>
              <div class="bld-kpi-label">Eco Income</div>
              <div class="bld-kpi-val-row">
                <span class="bld-kpi-val">+${fmtMoney(kpis.ecoIncome, 1)}c</span>
              </div>
              <div class="bld-kpi-sub">${combatStats.companiesCount} comp + work</div>
            </div>

            <div class="bld-kpi-card">
              <div class="bld-kpi-bar" style="background:var(--safe)"></div>
              <div class="bld-kpi-label">Fight Income</div>
              <div class="bld-kpi-val-row">
                <span class="bld-kpi-val">+${fmtMoney(kpis.fightIncome, 1)}c</span>
              </div>
              <div class="bld-kpi-sub">bounty + loot + cases</div>
            </div>

            <div class="bld-kpi-card">
              <div class="bld-kpi-bar" style="background:var(--health)"></div>
              <div class="bld-kpi-label">Fight Cost</div>
              <div class="bld-kpi-val-row">
                <span class="bld-kpi-val is-neg">-${fmtMoney(kpis.fightCost, 1)}c</span>
              </div>
              <div class="bld-kpi-sub">food + ammo + wear</div>
            </div>

            <div class="bld-kpi-card">
              <div class="bld-kpi-bar" style="background:${kpis.netPerDay >= s.minNetPerDay ? 'var(--safe)' : 'var(--warn)'}"></div>
              <div class="bld-kpi-label">Net / day</div>
              <div class="bld-kpi-val-row">
                <span class="bld-kpi-val ${kpis.netPerDay >= 0 ? 'is-pos' : 'is-neg'}">${fmtSigned(kpis.netPerDay, 1)}c</span>
                ${prev && Math.abs(dNet) >= 0.5 ? `<span class="bld-delta-pill ${dNet >= 0 ? 'is-pos' : 'is-neg'}">${fmtSigned(dNet, 0)}</span>` : ''}
              </div>
              <div class="bld-kpi-sub">min target ${minNetLabel}</div>
            </div>

            <div class="bld-kpi-card">
              <div class="bld-kpi-bar" style="background:var(--warn)"></div>
              <div class="bld-kpi-label">Cost / 1M dmg</div>
              <div class="bld-kpi-val-row">
                <span class="bld-kpi-val">${fmtMoney(kpis.costPer1M, 0)}c</span>
                ${prev && Math.abs(dCost1M) >= 2 ? `<span class="bld-delta-pill ${dCost1M <= 0 ? 'is-pos' : 'is-neg'}">${fmtSigned(dCost1M, 0)}</span>` : ''}
              </div>
              <div class="bld-kpi-sub">fight cost per 1M</div>
            </div>
          </div>

          <div class="bld-combat-strip">
            <div class="bld-combat-stats">
              <span>ATK <strong>${Math.round(combatStats.baseAtk)}</strong></span>
              <span>PREC <strong class="${combatStats.precisionRaw > 100 ? 'is-over' : ''}">${Math.round(combatStats.precisionRaw)}%${combatStats.overflowAtk > 0 ? ` (+${Math.round(combatStats.overflowAtk)})` : ''}</strong></span>
              <span>CRIT <strong>${Math.round(combatStats.critChancePct)}%/+${Math.round(combatStats.critDmgPct)}%</strong></span>
              <span>ARM <strong>${Math.round(combatStats.armorEff)}%</strong></span>
              <span>DOD <strong>${Math.round(combatStats.dodgeEff)}%</strong></span>
              <span>HP <strong>${Math.round(combatStats.hpMax)}</strong></span>
              <span>LOOT <strong>${Math.round(combatStats.lootChancePct)}%</strong></span>
            </div>
            <span>Eco ${ecoPct}% · Fight ${fightPct}% · Burn ${burnPct}%</span>
          </div>
          <div class="bld-cashbar" aria-hidden="true">
            <div class="bld-cashbar-eco" style="width:${ecoPct}%"></div>
            <div class="bld-cashbar-fight" style="width:${fightPct}%"></div>
          </div>
        </section>

        <!-- 2. QUICK TARGET & MINIMUM BUTTONS -->
        <section class="panel bld-quick-bar" aria-label="Quick targets and minimums">
          <div class="bld-pill-group">
            <span class="bld-group-label">Min Net/d:</span>
            ${NET_PRESETS.map(
              ([v, lbl]) =>
                `<button type="button" class="bld-pill${Number(s.minNetPerDay) === v ? ' is-active' : ''}" data-bld-min-net="${v}">${lbl}</button>`
            ).join('')}
          </div>
          <div class="bld-pill-group">
            <span class="bld-group-label">Bonus:</span>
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
        </section>

        <!-- 3. SOLVER ACTION DECK -->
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
            <button type="button" class="btn btn-ghost dt-mini-btn" id="btn-bld-save">Save</button>
            <button type="button" class="btn btn-ghost dt-mini-btn" id="btn-bld-saved-toggle">Saved (${st.savedBuilds.length})</button>
            <button type="button" class="btn btn-ghost dt-mini-btn" id="btn-bld-share">Code</button>
            <button type="button" class="btn btn-ghost dt-mini-btn" id="btn-bld-reset">Reset</button>
          </div>
        </div>

        ${
          st.savedOpen
            ? `
          <div class="bld-saved-bar">
            ${
              st.savedBuilds.length === 0
                ? `<span style="color:var(--text-muted)">No saved builds yet. Click <strong>Save</strong> to bookmark your current setup.</span>`
                : st.savedBuilds
                    .map(
                      (b, idx) => `
                  <span class="bld-saved-chip">
                    <button type="button" data-bld-load-saved="${idx}">${escapeHtml(b.name)}</button>
                    <button type="button" data-bld-del-saved="${idx}" title="Delete" style="color:var(--text-dim)">×</button>
                  </span>`
                    )
                    .join('')
            }
          </div>`
            : ''
        }

        ${
          prev
            ? `
          <section class="bld-verdict" aria-live="polite">
            <div class="bld-verdict-head">
              <div class="bld-verdict-title-wrap">
                <span class="bld-delta-pill ${verdictToneClass}">${escapeHtml(prev.badge)}</span>
                <span class="bld-verdict-title">${escapeHtml(prev.title)}</span>
              </div>
              <div class="bld-head-right">
                <button type="button" class="btn btn-ghost dt-mini-btn" id="btn-bld-math">${st.showMath ? 'Hide Math ▴' : 'Show Math ▾'}</button>
                <button type="button" class="btn btn-ghost dt-mini-btn" id="btn-bld-dismiss">Dismiss</button>
                <button type="button" class="btn btn-primary dt-mini-btn" id="btn-bld-apply">Apply Plan</button>
              </div>
            </div>
            <p class="bld-verdict-body">${escapeHtml(prev.body)}</p>
            ${
              prev.chips?.length
                ? `<div class="bld-verdict-chips">
                    ${prev.chips
                      .map(
                        (c) => `
                      <div class="bld-vchip${c.highlight ? ' is-hi' : ''}">
                        <div class="bld-vchip-lbl">${escapeHtml(c.label)}</div>
                        <div class="bld-vchip-val">${escapeHtml(c.value)}</div>
                      </div>`
                      )
                      .join('')}
                  </div>`
                : ''
            }
            ${
              st.showMath
                ? `<div class="bld-math-box">
                    <div class="bld-math-title">Formula Inspector (Clean-Room WarEra EV)</div>
                    <div>BaseAtk = ${escapeHtml(breakdown.formulaBaseAtk)}</div>
                    <div>AvgDmg/Hit = ${escapeHtml(breakdown.formulaAvgDmg)}</div>
                    <div>HP/Hit = ${escapeHtml(breakdown.formulaHpPerHit)}</div>
                    <div>Hits/Day = ${escapeHtml(breakdown.formulaDailyHits)}</div>
                    <div>Cost/1M = ${escapeHtml(breakdown.formulaCostPer1M)}</div>
                    <div style="color:var(--text-muted);font-family:var(--font-sans);margin-top:2px;">${escapeHtml(breakdown.note)}</div>
                  </div>`
                : ''
            }
          </section>`
            : ''
        }

        <!-- 4. EXPANDABLE CURATED SETTINGS & LOCKS DRAWER -->
        <details class="panel bld-details" id="bld-settings-details"${st.settingsOpen ? ' open' : ''}>
          <summary class="bld-details-summary">
            <span>⚙ Settings &amp; Locks <span class="bld-delta-pill is-warn" style="margin-left:6px">${locksCount} locked</span></span>
            <span class="bld-summary-meta">${escapeHtml(settingsSummary)} ▾</span>
          </summary>
          <div class="bld-settings-grid">
            <!-- Col 1: Targets & Economy -->
            <div class="bld-settings-col">
              <div class="bld-col-title">Targets &amp; Economy</div>
              <label class="bld-setting-row">
                <span>Min Net / day (coins)</span>
                <input type="number" class="bld-setting-input" data-bld-setting="minNetPerDay" value="${Math.round(s.minNetPerDay)}" />
              </label>
              <input type="range" class="bld-range" min="-300" max="800" step="25" data-bld-setting-range="minNetPerDay" value="${Math.max(-300, Math.min(800, s.minNetPerDay))}" />
              <label class="bld-setting-row">
                <span>Min Damage / day (K)</span>
                <input type="number" min="0" step="10" class="bld-setting-input" data-bld-setting="minDamagePerDay" value="${Math.round(s.minDamagePerDay)}" />
              </label>
              <div class="bld-setting-row">
                <span>Energy → Work Split</span>
                <label class="checkbox-label"><input type="checkbox" data-bld-flag="energyAuto"${s.energyAuto ? ' checked' : ''} /><span>Auto</span></label>
              </div>
              <div class="bld-setting-row">
                <input type="range" class="bld-range" min="0" max="${Math.round(combatStats.energyWorkCap)}" step="5" data-bld-setting-range="energyWork" value="${Math.round(combatStats.energyWork)}"${s.energyAuto ? ' disabled' : ''} />
                <span class="mono" style="width:62px;text-align:right">${Math.round(combatStats.energyWork)}/${Math.round(combatStats.energyWorkCap)}</span>
              </div>
              <div>
                <div style="margin-bottom:4px;color:var(--text-muted)">Companies Policy</div>
                <div class="bld-pill-group">
                  ${[['auto', 'Auto'], ['keep', 'Keep'], ['cap', 'Cap at']].map(
                    ([k, l]) =>
                      `<button type="button" class="bld-pill${s.companiesPolicy === k ? ' is-active' : ''}" data-bld-comp-policy="${k}">${l}</button>`
                  ).join('')}
                  ${s.companiesPolicy === 'cap' ? `<input type="number" min="1" max="12" class="bld-setting-input" style="width:52px" data-bld-setting="companiesCap" value="${s.companiesCap}" />` : ''}
                </div>
              </div>
            </div>

            <!-- Col 2: Battle, Rewards & Level -->
            <div class="bld-settings-col">
              <div class="bld-col-title">Battle, Rewards &amp; Level</div>
              <div class="bld-chk-grid">
                <label><span>Bonus %</span><input type="number" class="bld-setting-input" style="width:100%;margin-top:2px" data-bld-setting="battleBonusPct" value="${s.battleBonusPct}" /></label>
                <label><span>Bounty / 1M</span><input type="number" class="bld-setting-input" style="width:100%;margin-top:2px" data-bld-setting="bountyPer1M" value="${s.bountyPer1M}" /></label>
                <label><span>Level (what-if)</span><input type="number" min="1" max="120" class="bld-setting-input" style="width:100%;margin-top:2px" id="bld-input-level" value="${st.build.level}" /></label>
                <label><span>Extra Mastery</span><input type="number" min="0" max="50" class="bld-setting-input" style="width:100%;margin-top:2px" id="bld-input-mastery" value="${st.build.masteryPoints}" /></label>
              </div>
              <div class="bld-setting-row">
                <span>MU Help HP / day</span>
                <div class="bld-pill-group">
                  ${[0, 10, 20].map(
                    (h) => `<button type="button" class="bld-pill${Number(s.muHelpHp) === h ? ' is-active' : ''}" data-bld-mu-hp="${h}">+${h}</button>`
                  ).join('')}
                </div>
              </div>
              <div class="bld-chk-grid">
                <label class="checkbox-label"><input type="checkbox" data-bld-flag="includeScrap"${s.includeScrap ? ' checked' : ''} /><span>Scrap Refund</span></label>
                <label class="checkbox-label"><input type="checkbox" data-bld-flag="includeMissions"${s.includeMissions ? ' checked' : ''} /><span>Missions + Daily</span></label>
                <label class="checkbox-label"><input type="checkbox" data-bld-flag="includeLeagues"${s.includeLeagues ? ' checked' : ''} /><span>Leagues Share</span></label>
                <label class="checkbox-label"><input type="checkbox" data-bld-flag="autoLootEv"${s.autoLootEv ? ' checked' : ''} /><span>Auto Loot EV</span></label>
              </div>
              ${!s.autoLootEv ? `<label class="bld-setting-row"><span>Custom Loot / 1M</span><input type="number" class="bld-setting-input" data-bld-setting="customLootPer1M" value="${s.customLootPer1M}" /></label>` : ''}
              <button type="button" class="btn btn-ghost dt-mini-btn" id="btn-bld-opt-bonuses" style="align-self:flex-start">${st.optBonusesOpen ? '▾ Hide Optional Bonuses' : '▸ Optional Bonuses'}</button>
              ${st.optBonusesOpen ? `
                <div class="bld-chk-grid">
                  <label class="checkbox-label"><input type="checkbox" data-bld-flag="strategicBonus"${s.strategicBonus ? ' checked' : ''} /><span>Strategic Res. (+8%)</span></label>
                  <label class="checkbox-label"><input type="checkbox" data-bld-flag="tournamentBonus"${s.tournamentBonus ? ' checked' : ''} /><span>Tournament (+12%)</span></label>
                </div>` : ''}
            </div>

            <!-- Col 3: Locks (Skills & Gear) -->
            <div class="bld-settings-col">
              <div class="bld-setting-row">
                <span class="bld-col-title">Locks (Skills &amp; Gear)</span>
                <div class="bld-pill-group">
                  <button type="button" class="bld-pill${st.build.locks.allSkills ? ' is-warn-on' : ''}" id="btn-bld-lock-all-skills">${st.build.locks.allSkills ? '🔒 All Skills' : 'Lock Skills'}</button>
                  <button type="button" class="bld-pill${st.build.locks.allGear ? ' is-warn-on' : ''}" id="btn-bld-lock-all-gear">${st.build.locks.allGear ? '🔒 All Gear' : 'Lock Gear'}</button>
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
        </details>

        <!-- 5. MAIN WORKSPACE: PAPERDOLL + INTERACTIVE SKILL PIPS -->
        <div class="bld-workspace">
          <section class="panel" aria-label="Equipment paperdoll">
            <div class="bld-panel-head">
              <div>
                <div class="bld-eyebrow">EQUIPMENT PAPERDOLL</div>
              </div>
              <button type="button" class="bld-pill${st.build.locks.allGear ? ' is-warn-on' : ''}" data-bld-toggle-gear-all="1">${st.build.locks.allGear ? '🔒 Gear Locked' : '🔓 Lock All'}</button>
            </div>
            <div class="bld-paperdoll-grid">
              <div class="bld-slot-col">
                ${ARMOR_SLOTS.map((slot) => renderGearSlotCard(slot, slot[0].toUpperCase() + slot.slice(1), ev)).join('')}
              </div>
              <div class="bld-paperdoll-center">
                <svg viewBox="0 0 110 205" width="108" height="200" fill="none" stroke-width="2" aria-label="Character equipment silhouette">
                  <circle cx="55" cy="25" r="16" fill="var(--accent-dim)" stroke="var(--accent)"/>
                  <rect x="31" y="48" width="48" height="58" rx="9" fill="var(--safe-dim)" stroke="var(--safe)"/>
                  <path d="M31 57 L13 94 L22 101 L33 72" fill="var(--surface-inset)" stroke="var(--border-strong)"/>
                  <path d="M79 57 L97 94 L88 101 L77 72" fill="var(--surface-inset)" stroke="var(--border-strong)"/>
                  <rect x="33" y="112" width="19" height="54" rx="4" fill="var(--safe-dim)" stroke="var(--safe)"/>
                  <rect x="58" y="112" width="19" height="54" rx="4" fill="var(--safe-dim)" stroke="var(--safe)"/>
                  <rect x="31" y="170" width="23" height="15" rx="3" fill="var(--surface-inset)" stroke="var(--border-strong)"/>
                  <rect x="56" y="170" width="23" height="15" rx="3" fill="var(--surface-inset)" stroke="var(--border-strong)"/>
                  <text x="55" y="200" text-anchor="middle" font-size="11" font-family="var(--font-mono)" fill="var(--text-muted)">LV.${st.build.level}</text>
                </svg>
                <div class="bld-wear-readout">
                  <div class="is-cost">Wear -${fmtMoney(ledger.weaponWear + ledger.armorWear, 1)}c/d</div>
                  ${s.includeScrap ? `<div class="is-refund">Scrap +${fmtMoney(ledger.scrapRefund, 1)}c/d</div>` : ''}
                </div>
              </div>
              <div class="bld-slot-col">
                ${renderGearSlotCard('weapon', 'Weapon', ev)}
                ${renderGearSlotCard('ammo', 'Ammo', ev)}
                ${renderGearSlotCard('food', 'Food', ev)}
                ${renderGearSlotCard('pill', 'Pill', ev)}
              </div>
            </div>
          </section>

          <section class="panel" aria-label="Skills and mastery pips">
            <div class="bld-panel-head">
              <div class="bld-eyebrow">SKILLS &amp; MASTERY PIPS</div>
              <div class="bld-head-right">
                <span class="bld-delta-pill ${sp.left >= 0 ? 'is-warn' : 'is-neg'}">SP ${sp.used}/${sp.budget} (${sp.left >= 0 ? `${sp.left} left` : sp.left})</span>
                <span class="bld-delta-pill is-pri">◆ ${sp.masteryUsed}/${sp.masteryBudget}</span>
              </div>
            </div>
            <div class="bld-skills-split">
              <div class="bld-skill-group">
                <div class="bld-col-title">Fighting (9)</div>
                ${SKILL_DEFS.filter((d) => d.group === 'fight').map((d) => renderSkillRow(d, ev)).join('')}
              </div>
              <div class="bld-skill-group">
                <div class="bld-col-title">Economy (4)</div>
                ${SKILL_DEFS.filter((d) => d.group === 'eco').map((d) => renderSkillRow(d, ev)).join('')}
              </div>
            </div>
          </section>
        </div>

        <!-- 6. COLLAPSIBLE DAILY COSTS & INCOME BREAKDOWN -->
        <details class="panel bld-details" id="bld-ledger-details"${st.ledgerOpen ? ' open' : ''}>
          <summary class="bld-details-summary">
            <span>Daily Costs &amp; Income Breakdown</span>
            <span class="bld-summary-meta" style="color:${kpis.netPerDay >= 0 ? 'var(--safe-text,var(--safe))' : 'var(--health-text,var(--health))'}">Net ${fmtSigned(kpis.netPerDay, 1)}c/d · Cost/1M ${fmtMoney(kpis.costPer1M, 0)}c ▾</span>
          </summary>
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
              <div class="bld-ledger-head is-inc"><span>Daily Income</span><span>+${fmtMoney(ledger.totalIncome, 1)}c</span></div>
              <div class="bld-ledger-row"><span>Self work (${Math.round(combatStats.energyWork)} energy)</span><span>+${fmtMoney(ledger.selfWorkIncome, 1)}c</span></div>
              <div class="bld-ledger-row"><span>Companies (${combatStats.companiesCount} × mgmt)</span><span>+${fmtMoney(ledger.companiesIncome, 1)}c</span></div>
              <div class="bld-ledger-row"><span>Bounty + Battle loot</span><span>+${fmtMoney(ledger.bountyIncome + ledger.battleLootIncome, 1)}c</span></div>
              <div class="bld-ledger-row"><span>Cases + Missions + Leagues</span><span>+${fmtMoney(ledger.casesIncome + ledger.missionsIncome + ledger.leaguesIncome, 1)}c</span></div>
              <div class="bld-ledger-row"><span>Scrap refund</span><span>+${fmtMoney(ledger.scrapRefund, 1)}c</span></div>
            </div>
          </div>
        </details>
      `;

      // Bind dynamic summary toggle state cleanly
      const settingsEl = document.getElementById('bld-settings-details');
      if (settingsEl) {
        settingsEl.addEventListener('toggle', () => {
          st.settingsOpen = settingsEl.open;
        });
      }
      const ledgerEl = document.getElementById('bld-ledger-details');
      if (ledgerEl) {
        ledgerEl.addEventListener('toggle', () => {
          st.ledgerOpen = ledgerEl.open;
        });
      }
    }

    async function syncPlayer({ overridePlayer = null, playerIdentifier = '', apiKeyOverride = null, force = false } = {}) {
      if (st.loading) return;
      st.loading = true;
      render();
      try {
        const apiKey = apiKeyOverride ?? host.api.getActiveApiKey?.() ?? '';
        const targetPlayer = overridePlayer || (host.state.mode === 'live' ? host.state.player : null);
        const snap = await loadBuilderSnapshot(targetPlayer, apiKey, { playerIdentifier, force });
        st.snapshot = snap;
        const prevSettings = { ...st.build.settings };
        st.build = createDefaultState(snap);
        st.build.settings = { ...st.build.settings, ...prevSettings };
        st.loadedUserId = snap.userId || '';
        st.activeSolver = null;
        st.verdict = null;
        refreshHeatmap();
        if (snap.source === 'live') {
          host.ui.showBanner(`Loaded ${snap.username} (Lv.${snap.level}) into Skill Builder.`, 'ok');
        }
      } catch (err) {
        host.ui.showBanner(err?.message || 'Failed to sync player data into Skill Builder.', 'error');
      } finally {
        st.loading = false;
        render();
      }
    }

    // Event delegation on rootEl
    if (rootEl) {
      rootEl.addEventListener('click', (e) => {
        const target = e.target;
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
        const compBtn = target.closest('[data-bld-comp-policy]');
        if (compBtn) {
          st.build.settings.companiesPolicy = compBtn.dataset.bldCompPolicy;
          persistPrefs();
          maybeRefreshVerdict();
          return;
        }
        const solveBtn = target.closest('[data-bld-solve]');
        if (solveBtn) {
          runSolver(solveBtn.dataset.bldSolve);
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
        if (target.closest('#btn-bld-sync')) {
          syncPlayer({ force: true });
          return;
        }
        if (target.closest('#btn-bld-math')) {
          st.showMath = !st.showMath;
          render();
          return;
        }
        if (target.closest('#btn-bld-dismiss')) {
          st.activeSolver = null;
          st.verdict = null;
          render();
          return;
        }
        if (target.closest('#btn-bld-apply') && st.verdict?.proposedState) {
          st.build = cloneState(st.verdict.proposedState);
          st.activeSolver = null;
          st.verdict = null;
          refreshHeatmap();
          host.ui.showBanner('Applied optimized build plan.', 'ok');
          render();
          return;
        }
        if (target.closest('#btn-bld-opt-bonuses')) {
          st.optBonusesOpen = !st.optBonusesOpen;
          render();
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
          st.build = createDefaultState(st.snapshot);
          st.activeSolver = null;
          st.verdict = null;
          refreshHeatmap();
          render();
          return;
        }
        if (target.closest('#btn-bld-saved-toggle')) {
          st.savedOpen = !st.savedOpen;
          render();
          return;
        }
        if (target.closest('#btn-bld-save')) {
          const defaultName = `Lv.${st.build.level} Build #${st.savedBuilds.length + 1}`;
          const name = window.prompt('Save build as:', defaultName);
          if (name && name.trim()) {
            st.savedBuilds.unshift({ name: name.trim().slice(0, 32), state: cloneState(st.build), savedAt: Date.now() });
            persistSaved();
            st.savedOpen = true;
            render();
          }
          return;
        }
        const loadSavedBtn = target.closest('[data-bld-load-saved]');
        if (loadSavedBtn) {
          const idx = Number(loadSavedBtn.dataset.bldLoadSaved);
          const item = st.savedBuilds[idx];
          if (item?.state) {
            st.build = cloneState(item.state);
            st.activeSolver = null;
            st.verdict = null;
            refreshHeatmap();
            render();
          }
          return;
        }
        const delSavedBtn = target.closest('[data-bld-del-saved]');
        if (delSavedBtn) {
          const idx = Number(delSavedBtn.dataset.bldDelSaved);
          st.savedBuilds.splice(idx, 1);
          persistSaved();
          render();
          return;
        }
        if (target.closest('#btn-bld-share')) {
          const code = encodeShareCode(st.build);
          const entered = window.prompt('Copy this build code, or paste another code to import:', code);
          if (entered && entered.trim() && entered.trim() !== code) {
            try {
              const parsed = decodeShareCode(entered);
              if (parsed) {
                st.build.level = Number(parsed.l) || st.build.level;
                st.build.masteryPoints = Number(parsed.mp) || 0;
                st.build.skills = { ...st.build.skills, ...parsed.sk };
                if (parsed.ms) st.build.mastery = { ...st.build.mastery, ...parsed.ms };
                st.build.gear = { ...st.build.gear, ...parsed.g };
                if (parsed.st) st.build.settings = { ...st.build.settings, ...parsed.st };
                refreshHeatmap();
                host.ui.showBanner('Imported build code.', 'ok');
                render();
              }
            } catch (_) {
              host.ui.showBanner('Invalid build share code.', 'error');
            }
          }
        }
      });

      rootEl.addEventListener('change', (e) => {
        const target = e.target;
        const gearSel = target.closest('[data-bld-gear-select]');
        if (gearSel) {
          const slot = gearSel.dataset.bldGearSelect;
          st.build.gear[slot] = gearSel.value;
          maybeRefreshVerdict();
          return;
        }
        const setInput = target.closest('[data-bld-setting]');
        if (setInput) {
          const key = setInput.dataset.bldSetting;
          st.build.settings[key] = Number(setInput.value) || 0;
          persistPrefs();
          maybeRefreshVerdict();
          return;
        }
        const flagChk = target.closest('[data-bld-flag]');
        if (flagChk) {
          const key = flagChk.dataset.bldFlag;
          st.build.settings[key] = flagChk.checked;
          persistPrefs();
          maybeRefreshVerdict();
          return;
        }
        if (target.id === 'bld-input-level') {
          st.build.level = Math.max(1, Math.min(120, Number(target.value) || 37));
          maybeRefreshVerdict();
          return;
        }
        if (target.id === 'bld-input-mastery') {
          st.build.masteryPoints = Math.max(0, Math.min(50, Number(target.value) || 0));
          maybeRefreshVerdict();
        }
      });

      rootEl.addEventListener('input', (e) => {
        const range = e.target.closest('[data-bld-setting-range]');
        if (!range) return;
        const key = range.dataset.bldSettingRange;
        st.build.settings[key] = Number(range.value) || 0;
        persistPrefs();
        // Fast live update without rebuilding range mid-drag? Keep simple responsive update:
        if (key === 'energyWork') st.build.settings.energyAuto = false;
        refreshHeatmap();
        const ev = evaluateBuild(st.build, st.snapshot);
        if (metaDmgEl) metaDmgEl.textContent = fmtDmgCompact(ev.kpis.damagePerDay);
        if (metaNetEl) metaNetEl.textContent = `${fmtSigned(ev.kpis.netPerDay, 0)}c`;
      });
    }

    return {
      init() {
        loadSaved();
        refreshHeatmap();
        render();
      },
      onActivate({ skipAutoCarry } = {}) {
        const curUid = host.state.mode === 'live' ? host.state.player.userId : '';
        if (!skipAutoCarry && !st.loading && curUid && st.loadedUserId !== curUid) {
          syncPlayer({ overridePlayer: host.state.player });
        } else {
          render();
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
