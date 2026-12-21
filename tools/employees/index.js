/**
 * Toolagen — Employee Manager Tool Module
 */

import { loadEmployeeManagerData } from './api.js?v=1.0.40-dev';
import {
  HAMMER_TIERS,
  formatItemLabel,
  formatTraitLabel,
  computeValuePerPP,
  computeCurrentRosterHourlyPP,
  optimizeToolAssignments,
  optimizeCompanyMoves,
} from './engine.js?v=1.0.40-dev';

const STORAGE_KEYS = {
  inventoryHammers: 'toolagen_inventory_hammers_v1',
  collapsedPanels: 'toolagen_emp_collapsed_panels_v1',
  metric: 'toolagen_emp_metric_v1',
  lockedIds: 'toolagen_emp_locked_v1',
};

const playerMetaHtml = `
            <span class="meta-chip">Companies <strong class="mono" id="emp-stat-companies">0</strong></span>
            <span class="meta-chip">Employees <strong class="mono" id="emp-stat-employees">0</strong></span>
            <span class="meta-chip">Equipped Hammers <strong class="mono" id="emp-stat-eq-tools">0</strong></span>
            <span class="meta-chip">Inventory Hammers <strong class="mono" id="emp-stat-tools">0</strong></span>
            <span class="meta-chip">Owner Mgmt <strong class="mono" id="emp-stat-mgmt">+0%</strong></span>
`;

const templateHtml = `
      <section class="panel emp-settings-panel" aria-label="Employee optimizer options">
        <div class="emp-settings-row">
          <div class="emp-settings-selects">
            <div class="field">
              <label for="emp-horizon-select"><span>Move Horizon</span></label>
              <select id="emp-horizon-select" class="ga-select">
                <option value="7">7 days</option>
                <option value="14">14 days</option>
                <option value="30" selected>30 days</option>
                <option value="60">60 days</option>
                <option value="90">90 days</option>
              </select>
            </div>

            <div class="field">
              <span>Optimize For</span>
              <div class="emp-metric-toggle" id="emp-metric-toggle" role="group" aria-label="Optimize employees for Profit or Production">
                <button type="button" class="emp-metric-btn is-active" data-emp-metric="cc">Profit (cc)</button>
                <button type="button" class="emp-metric-btn" data-emp-metric="pp">Production (PP)</button>
              </div>
            </div>
          </div>

          <div class="emp-toggles-row">
            <label class="checkbox-label">
              <input type="checkbox" id="emp-chk-respect-locks" checked />
              <span>Respect 10-day contract locks</span>
            </label>
            <label class="checkbox-label">
              <input type="checkbox" id="emp-chk-reassign-tools" checked />
              <span>Reassign equipped hammers</span>
            </label>
          </div>
        </div>
      </section>

      <div class="ga-empty-state" id="emp-empty-prompt">
        <p>Select a player above — or click <strong>Load</strong> with your Player API key active — to analyze hammers and company moves.</p>
      </div>

      <!-- Tool Assignment Recommendations (Ranked Best -> Worst, Collapsible) -->
      <section class="panel emp-collapsible-panel" id="emp-tools-panel" hidden aria-labelledby="emp-tools-heading">
        <div class="panel-header emp-collapsible-header" data-collapse-panel="tools" role="button" tabindex="0" aria-expanded="true" aria-controls="emp-body-tools">
          <div>
            <h3 class="panel-title" id="emp-tools-heading">Hammer Priority (Best → Worst)</h3>
          </div>
          <div class="emp-header-actions">
            <span class="ga-badge" id="emp-tools-count">0 changes</span>
            <span class="fold-hint" id="emp-fold-tools">Hide ▴</span>
          </div>
        </div>

        <div class="emp-panel-body" id="emp-body-tools">
          <div class="emp-inv-note" id="emp-inv-note" hidden></div>

          <div class="emp-hammer-inv-box">
            <div class="emp-hammer-inv-head">
              <span class="emp-hammer-inv-title">Unequipped Inventory Hammers <span class="emp-hammer-inv-hint">(saved locally — WarEra API only exposes equipped hammers)</span></span>
              <button type="button" class="btn btn-ghost emp-clear-hammers-btn" id="btn-clear-inv-hammers" hidden>Clear spare</button>
            </div>

            <div class="emp-hammer-tier-grid" id="emp-hammer-tier-grid"></div>

            <form class="emp-manual-tool-bar" id="emp-manual-tool-form" autocomplete="off">
              <span class="emp-manual-tool-label">Or add exact rolled %:</span>
              <div class="input-wrap emp-tool-pct-wrap">
                <input id="emp-tool-bonus-input" type="number" min="1" max="100" step="0.5" placeholder="e.g. 34" />
              </div>
              <button type="submit" class="btn btn-ghost" id="btn-add-manual-tool">+ Add %</button>
              <div class="emp-manual-tool-chips" id="emp-manual-tool-chips"></div>
            </form>
          </div>

          <div class="emp-rec-list" id="emp-tool-recs"></div>
        </div>
      </section>

      <!-- Company Move & Swap Recommendations (Collapsible) -->
      <section class="panel emp-collapsible-panel" id="emp-moves-panel" hidden aria-labelledby="emp-moves-heading">
        <div class="panel-header emp-collapsible-header" data-collapse-panel="moves" role="button" tabindex="0" aria-expanded="true" aria-controls="emp-body-moves">
          <div>
            <h3 class="panel-title" id="emp-moves-heading">Company Moves &amp; Swaps</h3>
          </div>
          <div class="emp-header-actions">
            <span class="ga-badge" id="emp-moves-count">0 moves</span>
            <span class="fold-hint" id="emp-fold-moves">Hide ▴</span>
          </div>
        </div>
        <div class="emp-panel-body" id="emp-body-moves">
          <div class="emp-rec-list" id="emp-move-recs"></div>
        </div>
      </section>

      <!-- Current Companies & Roster Overview (Collapsible) -->
      <section class="panel emp-collapsible-panel" id="emp-roster-panel" hidden aria-labelledby="emp-roster-heading">
        <div class="panel-header emp-collapsible-header" data-collapse-panel="roster" role="button" tabindex="0" aria-expanded="true" aria-controls="emp-body-roster">
          <div>
            <h3 class="panel-title" id="emp-roster-heading">Companies &amp; Roster</h3>
          </div>
          <div class="emp-header-actions">
            <span class="ga-badge" id="emp-roster-count">0 companies</span>
            <span class="fold-hint" id="emp-fold-roster">Hide ▴</span>
          </div>
        </div>
        <div class="emp-panel-body" id="emp-body-roster">
          <div class="emp-roster-grid" id="emp-roster-list"></div>
        </div>
      </section>
`;

export default {
  id: 'employees',
  name: 'Employee Manager',
  shortName: 'Employees',
  pageTitle: 'Toolagen — Employee Manager',
  category: 'eco',
  homeTag: 'Workforce Optimizer',
  description: 'Rank universal hammer priority (Best → Worst) and find optimal multi-day company moves & swaps across all traits.',
  homeCta: 'Open manager →',
  usesPlayerBar: true,
  supportsManualOverride: false,
  supportsDemoMode: false,
  supportsNotifications: false,
  suppressDefaultLoadBanner: true,
  emptyIdentifierMessage:
    'Enter a player username/ID above — or add your Player API key in the top-right API menu to load your account & equipped hammers.',
  playerMetaHtml,
  templateHtml,

  create(host) {
    const els = {
      horizonSelect: document.getElementById('emp-horizon-select'),
      metricBtns: Array.from(host.root.querySelectorAll('[data-emp-metric]')),
      chkRespectLocks: document.getElementById('emp-chk-respect-locks'),
      chkReassignTools: document.getElementById('emp-chk-reassign-tools'),
      emptyPrompt: document.getElementById('emp-empty-prompt'),
      statCompanies: document.getElementById('emp-stat-companies'),
      statEmployees: document.getElementById('emp-stat-employees'),
      statEqTools: document.getElementById('emp-stat-eq-tools'),
      statTools: document.getElementById('emp-stat-tools'),
      statMgmt: document.getElementById('emp-stat-mgmt'),
      toolsPanel: document.getElementById('emp-tools-panel'),
      bodyTools: document.getElementById('emp-body-tools'),
      foldTools: document.getElementById('emp-fold-tools'),
      toolsCount: document.getElementById('emp-tools-count'),
      invNote: document.getElementById('emp-inv-note'),
      hammerTierGrid: document.getElementById('emp-hammer-tier-grid'),
      clearInvHammersBtn: document.getElementById('btn-clear-inv-hammers'),
      manualToolForm: document.getElementById('emp-manual-tool-form'),
      toolBonusInput: document.getElementById('emp-tool-bonus-input'),
      manualToolChips: document.getElementById('emp-manual-tool-chips'),
      toolRecs: document.getElementById('emp-tool-recs'),
      movesPanel: document.getElementById('emp-moves-panel'),
      bodyMoves: document.getElementById('emp-body-moves'),
      foldMoves: document.getElementById('emp-fold-moves'),
      movesCount: document.getElementById('emp-moves-count'),
      moveRecs: document.getElementById('emp-move-recs'),
      rosterPanel: document.getElementById('emp-roster-panel'),
      bodyRoster: document.getElementById('emp-body-roster'),
      foldRoster: document.getElementById('emp-fold-roster'),
      rosterCount: document.getElementById('emp-roster-count'),
      rosterList: document.getElementById('emp-roster-list'),
      collapsibleHeaders: Array.from(host.root.querySelectorAll('[data-collapse-panel]')),
    };

    const empState = {
      data: null,
      loading: false,
      loadedUserId: '',
      loadedApiKey: '',
      metric: 'cc', // 'cc' | 'pp'
      manualLockedIds: new Set(),
      doneKeys: new Set(),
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
        const savedMetric = localStorage.getItem(STORAGE_KEYS.metric);
        if (savedMetric === 'pp' || savedMetric === 'cc') {
          empState.metric = savedMetric;
        }
        const rawLocks = JSON.parse(localStorage.getItem(STORAGE_KEYS.lockedIds) || '[]');
        if (Array.isArray(rawLocks)) {
          empState.manualLockedIds = new Set(rawLocks.map(String));
        }
      } catch (_) {}
      applyEmpMetricUI();
    }

    function saveEmpMetric() {
      try {
        localStorage.setItem(STORAGE_KEYS.metric, empState.metric);
      } catch (_) {}
    }

    function saveEmpManualLocks() {
      try {
        localStorage.setItem(STORAGE_KEYS.lockedIds, JSON.stringify(Array.from(empState.manualLockedIds)));
      } catch (_) {}
    }

    function applyEmpMetricUI() {
      els.metricBtns.forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.empMetric === empState.metric);
      });
    }

    function loadEmpCollapsedPanels() {
      try {
        const raw = JSON.parse(localStorage.getItem(STORAGE_KEYS.collapsedPanels) || 'null');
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
        localStorage.setItem(STORAGE_KEYS.collapsedPanels, JSON.stringify(empState.collapsed));
      } catch (_) {}
    }

    function applyEmpCollapsedUI() {
      const configs = [
        { key: 'tools', panel: els.toolsPanel, body: els.bodyTools, fold: els.foldTools },
        { key: 'moves', panel: els.movesPanel, body: els.bodyMoves, fold: els.foldMoves },
        { key: 'roster', panel: els.rosterPanel, body: els.bodyRoster, fold: els.foldRoster },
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

    els.collapsibleHeaders.forEach((hdr) => {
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

    function inferHammerTierKey(pct) {
      if (pct >= 51) return 'mythic';
      if (pct >= 36) return 'legendary';
      if (pct >= 23) return 'epic';
      if (pct >= 13) return 'rare';
      if (pct >= 7) return 'uncommon';
      return 'common';
    }

    function loadInventoryHammers() {
      try {
        const raw = JSON.parse(localStorage.getItem(STORAGE_KEYS.inventoryHammers) || 'null');
        if (raw && typeof raw === 'object') {
          if (Array.isArray(raw.rarityCounts)) {
            empState.rarityCounts = HAMMER_TIERS.map((_, i) =>
              Math.max(0, Math.min(99, Math.floor(Number(raw.rarityCounts[i]) || 0)))
            );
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
      return `${sign}${host.ui.fmtNum(val, decimals)}${suffix}`;
    }

    function fmtToolLabel(tool) {
      if (!tool) return 'No hammer';
      const rar = tool.rarity ? tool.rarity.charAt(0).toUpperCase() + tool.rarity.slice(1) : '';
      const pctStr = tool.isApproxTier
        ? `~+${host.ui.fmtNum(tool.bonusPct, 0)}%`
        : `+${host.ui.fmtNum(tool.bonusPct, 1)}%`;
      const brokenTag = tool.isBroken ? ' [Broken]' : '';
      return `${rar ? rar + ' ' : ''}Hammer (${pctStr})${brokenTag}`;
    }

    function renderHammerTierControls() {
      if (!els.hammerTierGrid) return;
      const { escapeHtml } = host.ui;
      const totalSpare = empState.rarityCounts.reduce((a, b) => a + b, 0) + empState.manualTools.length;
      if (els.clearInvHammersBtn) {
        els.clearInvHammersBtn.hidden = totalSpare === 0;
      }

      els.hammerTierGrid.innerHTML = HAMMER_TIERS.map((tier, idx) => {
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
      if (!els.manualToolChips) return;
      const { escapeHtml, fmtNum } = host.ui;
      els.manualToolChips.innerHTML = empState.manualTools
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
      const { escapeHtml, fmtNum } = host.ui;
      const data = empState.data;
      const combinedInventoryTools = getCombinedInventoryTools();
      renderHammerTierControls();
      renderManualToolChips();
      els.statTools.textContent = String(combinedInventoryTools.length);

      if (!data) {
        if (els.emptyPrompt) els.emptyPrompt.hidden = false;
        return;
      }

      if (els.emptyPrompt) els.emptyPrompt.hidden = true;
      const horizonDays = Number(els.horizonSelect.value) || 30;
      const metric = empState.metric === 'pp' ? 'pp' : 'cc';
      const respectContractLocks = els.chkRespectLocks ? els.chkRespectLocks.checked : true;
      const includeEquippedReassign = els.chkReassignTools.checked;
      const companiesById = new Map(data.companies.map((c) => [c.id, c]));

      els.statCompanies.textContent = String(data.companies.length);
      els.statEmployees.textContent = String(data.employees.length);
      if (els.statEqTools) {
        els.statEqTools.textContent = data.usingOwnToken ? String(data.equippedToolsCount) : 'Hidden (need own key)';
      }
      els.statMgmt.textContent = `+${data.ownerManagementPts * 2}% (Lvl ${data.ownerManagementLvl})`;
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

      els.toolsPanel.hidden = false;
      els.toolsCount.textContent = `${toolOpt.totalToolsScanned} ${toolOpt.totalToolsScanned === 1 ? 'hammer' : 'hammers'} · ${toolOpt.changesCount} ${toolOpt.changesCount === 1 ? 'change' : 'changes'}`;

      if (!data.usingOwnToken) {
        els.invNote.className = 'emp-inv-note is-warn';
        els.invNote.textContent =
          'Public roster mode: WarEra hides equipped hammers and hidden traits unless your own Player API key is entered in the top-right API menu. Add hammers below to simulate assignments.';
        els.invNote.hidden = false;
      } else {
        els.invNote.className = 'emp-inv-note';
        els.invNote.textContent =
          `Detected ${data.equippedToolsCount} equipped ${data.equippedToolsCount === 1 ? 'hammer' : 'hammers'} on your employees via your Player API key. Set any spare unequipped hammers in your inventory below.`;
        els.invNote.hidden = false;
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
        els.toolRecs.innerHTML = '<div class="ga-empty-state"><p>No employees hired in active companies.</p></div>';
      } else if (actionableTools.length === 0) {
        els.toolRecs.innerHTML =
          toolOpt.totalToolsScanned === 0
            ? '<div class="ga-empty-state"><p>No hammers found yet. Add your Player API key or enter spare inventory hammers above.</p></div>'
            : '<div class="ga-empty-state"><p>All hammers are already optimally assigned — no swaps needed.</p></div>';
      } else {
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

        els.toolRecs.innerHTML = sortedGroups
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
                  const destLabel = row.movedToEmployeeName
                    ? `Move hammer to ${escapeHtml(row.movedToEmployeeName)}`
                    : 'Move hammer higher up';
                  const destCompSuffix = row.movedToCompanyName ? ` (${escapeHtml(row.movedToCompanyName)})` : '';
                  actionBadge = `<span class="ga-badge is-keyword">${destLabel}</span>`;
                  detailLine = row.movedToEmployeeName
                    ? `Current: ${escapeHtml(curLabel)} → Reassign to ${escapeHtml(row.movedToEmployeeName)}${destCompSuffix} for higher output`
                    : `Current: ${escapeHtml(curLabel)} → Generates more value on a higher-ranked employee`;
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

                const doneKey = `tool:${emp.id}:${row.action}`;
                const isDone = empState.doneKeys.has(doneKey);
                return `
                  <div class="emp-rec-card${row.action === 'unequip_loss' ? ' is-loss' : ''}${isDone ? ' is-step-done' : ''}">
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
                        <button type="button" class="step-done-btn${isDone ? ' is-done' : ''}" data-emp-done="${escapeHtml(doneKey)}" aria-pressed="${String(isDone)}">${isDone ? '✓ Done' : 'Done'}</button>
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
                    <span class="ga-badge">${escapeHtml(formatItemLabel(group.comp.itemCode))}</span>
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
      els.movesPanel.hidden = false;
      const unitLabel = metric === 'cc' ? 'cc' : 'PP';
      const totalNetGain =
        Number.isFinite(moveOpt.totalNetHorizonMetric)
          ? moveOpt.totalNetHorizonMetric
          : moveOpt.recommendations.reduce((s, r) => s + r.netHorizonMetric, 0);
      const lockedSuffix = moveOpt.lockedCount > 0 ? ` · ${moveOpt.lockedCount} locked` : '';
      els.movesCount.textContent =
        moveOpt.recommendations.length > 0
          ? `${moveOpt.recommendations.length} ${moveOpt.recommendations.length === 1 ? 'step' : 'steps'} · ${fmtSigned(totalNetGain, 1, ` ${unitLabel} over ${horizonDays}d`)}${lockedSuffix}`
          : `Optimal${lockedSuffix}`;

      if (moveOpt.recommendations.length === 0) {
        els.moveRecs.innerHTML = `<div class="ga-empty-state"><p>Current company assignments are already optimal over a ${horizonDays}-day horizon.</p></div>`;
      } else {
        els.moveRecs.innerHTML = moveOpt.recommendations
          .map((rec) => {
            let title = '';
            let typeBadge = 'Move';
            if (rec.type === 'swap') {
              typeBadge = 'Swap';
              title = `Swap ${escapeHtml(rec.employee.name)} (${escapeHtml(rec.fromCompany.name)}) ⇄ ${escapeHtml(rec.swapEmployee.name)} (${escapeHtml(rec.toCompany.name)})`;
            } else if (rec.type === 'rotation' && Array.isArray(rec.moves) && rec.moves.length >= 3) {
              typeBadge = `${rec.moves.length}-way Rotation`;
              title =
                'Rotate: ' +
                rec.moves
                  .map(
                    (m) =>
                      `${escapeHtml(m.employee.name)} (${escapeHtml(m.fromCompany.name)} → ${escapeHtml(m.toCompany.name)})`
                  )
                  .join(' · ');
            } else {
              title = `Move ${escapeHtml(rec.employee.name)}: ${escapeHtml(rec.fromCompany.name)} → ${escapeHtml(rec.toCompany.name)}`;
            }

            const involvedEmps =
              Array.isArray(rec.moves) && rec.moves.length > 0
                ? rec.moves.map((m) => m.employee)
                : [rec.employee, rec.swapEmployee].filter(Boolean);
            const involvedTraits = involvedEmps.flatMap((e) => e.traits || []);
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

            const doneKey = `move:${rec.stepNumber}:${rec.employee.id}`;
            const isDone = empState.doneKeys.has(doneKey);
            return `
              <div class="emp-rec-card${isDone ? ' is-step-done' : ''}">
                <div class="emp-rec-top">
                  <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                    <span class="emp-rank-badge mono">Step ${rec.stepNumber}</span>
                    <div>
                      <div class="emp-rec-title">${title}</div>
                      <div class="emp-rec-sub">${escapeHtml(rec.reasons.join(' · '))}</div>
                    </div>
                  </div>
                  <div class="ga-badges">
                    <span class="ga-badge">${typeBadge}</span>
                    ${rec.worseInitially ? '<span class="ga-badge is-keyword">Worse at first</span>' : '<span class="ga-badge is-embedded">Immediate gain</span>'}
                    ${traitPills}
                    <button type="button" class="step-done-btn${isDone ? ' is-done' : ''}" data-emp-done="${escapeHtml(doneKey)}" aria-pressed="${String(isDone)}">${isDone ? '✓ Done' : 'Done'}</button>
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
      els.rosterPanel.hidden = false;
      if (els.rosterCount) {
        els.rosterCount.textContent = `${data.companies.length} ${data.companies.length === 1 ? 'company' : 'companies'} · ${data.employees.length} ${data.employees.length === 1 ? 'employee' : 'employees'}`;
      }
      const rosterByComp = new Map();
      for (const c of data.companies) rosterByComp.set(c.id, []);
      for (const emp of data.employees) {
        if (!rosterByComp.has(emp.companyId)) rosterByComp.set(emp.companyId, []);
        rosterByComp.get(emp.companyId).push(emp);
      }

      els.rosterList.innerHTML = data.companies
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
                  <span class="ga-badge">${escapeHtml(formatItemLabel(comp.itemCode))}${valInfo.ccPerPP > 0 ? ` · ${fmtNum(valInfo.ccPerPP, 2)} cc/PP` : ''}</span>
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

    els.horizonSelect.addEventListener('change', renderEmployeeAnalysis);
    els.metricBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        empState.metric = btn.dataset.empMetric === 'pp' ? 'pp' : 'cc';
        saveEmpMetric();
        applyEmpMetricUI();
        renderEmployeeAnalysis();
      });
    });
    if (els.chkRespectLocks) {
      els.chkRespectLocks.addEventListener('change', renderEmployeeAnalysis);
    }
    els.chkReassignTools.addEventListener('change', renderEmployeeAnalysis);
    const handleEmpDoneClick = (e) => {
      const btn = e.target.closest('[data-emp-done]');
      if (!btn) return;
      const key = btn.dataset.empDone;
      if (!key) return;
      const nowDone = !empState.doneKeys.has(key);
      if (nowDone) empState.doneKeys.add(key);
      else empState.doneKeys.delete(key);
      btn.classList.toggle('is-done', nowDone);
      btn.setAttribute('aria-pressed', String(nowDone));
      btn.textContent = nowDone ? '✓ Done' : 'Done';
      const card = btn.closest('.emp-rec-card');
      if (card) card.classList.toggle('is-step-done', nowDone);
    };
    if (els.toolRecs) els.toolRecs.addEventListener('click', handleEmpDoneClick);
    if (els.moveRecs) els.moveRecs.addEventListener('click', handleEmpDoneClick);

    if (els.rosterList) {
      els.rosterList.addEventListener('click', (e) => {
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

    if (els.hammerTierGrid) {
      els.hammerTierGrid.addEventListener('click', (e) => {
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

    if (els.clearInvHammersBtn) {
      els.clearInvHammersBtn.addEventListener('click', () => {
        empState.rarityCounts = [0, 0, 0, 0, 0, 0];
        empState.manualTools = [];
        saveInventoryHammers();
        renderEmployeeAnalysis();
      });
    }

    els.manualToolForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const pct = Number(els.toolBonusInput.value);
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
      els.toolBonusInput.value = '';
      saveInventoryHammers();
      renderEmployeeAnalysis();
    });

    els.manualToolChips.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-remove-manual-tool]');
      if (!btn) return;
      const id = btn.dataset.removeManualTool;
      empState.manualTools = empState.manualTools.filter((t) => t.id !== id);
      saveInventoryHammers();
      renderEmployeeAnalysis();
    });

    return {
      init() {
        loadInventoryHammers();
        loadEmpPrefs();
        loadEmpCollapsedPanels();
        applyEmpCollapsedUI();
        renderHammerTierControls();
        renderManualToolChips();
      },
      onActivate({ skipAutoCarry }) {
        if (skipAutoCarry || empState.loading) return;
        const apiKey = host.api.getActiveApiKey();
        if (
          host.state.mode === 'live' &&
          host.state.player.userId &&
          (empState.loadedUserId !== host.state.player.userId || empState.loadedApiKey !== apiKey)
        ) {
          host.player.handleLoadPlayer(null, { forcedIdentifier: host.state.player.userId });
        } else if (host.state.mode !== 'live' && !empState.data && apiKey) {
          host.player.handleLoadPlayer(null, { forcedIdentifier: '' });
        } else if (!empState.data) {
          host.ui.setConnectionCollapsed(false);
        }
      },
      onApiKeyVerified({ apiKey, isInitialRestore, isActiveTool }) {
        if (!isInitialRestore && isActiveTool && (!empState.data || empState.loadedApiKey !== apiKey)) {
          host.player.handleLoadPlayer(null, {
            forcedIdentifier: host.state.mode === 'live' ? host.state.player.userId : '',
          });
        }
      },
      async customLoadPlayer({ identifier, apiKey, opts }) {
        empState.loading = true;
        host.ui.showBanner('Loading workforce, equipped hammers, managers, and companies…', 'info');
        try {
          const data = await loadEmployeeManagerData(apiKey, {
            playerIdentifier: identifier,
            fallbackUserId:
              opts.forcedIdentifier !== undefined && host.state.mode === 'live' ? host.state.player.userId : '',
          });
          empState.data = data;
          empState.loadedUserId = data.ownerUser?.id || '';
          empState.loadedApiKey = apiKey;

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

          const spareCount = getCombinedInventoryTools().length;
          const modeNote = data.usingOwnToken
            ? `${data.equippedToolsCount} equipped ${data.equippedToolsCount === 1 ? 'hammer' : 'hammers'} + ${spareCount} spare inventory ${spareCount === 1 ? 'hammer' : 'hammers'}`
            : 'public roster (add your own Player API key to read equipped hammers & hidden traits)';
          host.ui.showBanner(
            `Loaded ${data.employees.length} employees across ${data.companies.length} companies for ${data.ownerUser?.username || 'player'} (${modeNote}).`,
            'ok'
          );
          renderEmployeeAnalysis();
          host.ui.renderAll();
          return true;
        } finally {
          empState.loading = false;
        }
      },
      getDisplayUsername() {
        return empState.data?.ownerUser?.username || '';
      },
      hasLoadedData() {
        return Boolean(empState.data);
      },
      getRefreshIdentifier() {
        return empState.data?.ownerUser?.id || '';
      },
      isBusy() {
        return empState.loading;
      },
    };
  },
};
