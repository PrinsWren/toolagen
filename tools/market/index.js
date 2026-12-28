/**
 * Toolagen — Market View Tool Module
 *
 * Full live WarEra orderbook view (best buy/sell, spread, depth, divergence vs
 * WarEra's publicized average), price trend sparklines, and net cc/PP company
 * profitability across Instant (Bid/Ask), Limit (Ask/Bid), Mid, and Official Avg modes.
 */

import {
  loadMarketData,
  fetchSharedMarketHistory,
  fetchItemRecentTrades,
  loadAllItemsTradeHistory,
} from './api.js?v=1.0.87-dev';
import { PRICING_MODES, buildMarketRows } from './engine.js?v=1.0.87-dev';

const STORAGE_KEYS = {
  history: 'toolagen_market_history_v1',
  prefs: 'toolagen_market_prefs_v1',
  pins: 'toolagen_market_pins_v1',
};

const HISTORY_MIN_INTERVAL_MS = 5 * 60 * 1000; // Save at most 1 snapshot per 5 min
const HISTORY_MAX_POINTS = 72;

const templateHtml = `
      <section class="panel mkt-controls-panel" aria-labelledby="mkt-heading">
        <div class="panel-header">
          <div>
            <h2 class="panel-title" id="mkt-heading">Market View</h2>
          </div>
          <div class="player-actions">
            <button type="button" class="btn btn-ghost" id="btn-mkt-scan-trades" title="Scan WarEra executed trade history for all producible items (requires Private API key)">Scan Trade History</button>
            <select id="mkt-autorefresh-select" class="ga-select mkt-compact-select" aria-label="Auto-refresh interval" title="Auto-refresh interval">
              <option value="0" selected>Auto: Off</option>
              <option value="120">Auto: 2m</option>
              <option value="300">Auto: 5m</option>
            </select>
            <button type="button" class="btn btn-primary" id="btn-mkt-refresh">Refresh</button>
          </div>
        </div>

        <div class="mkt-mode-row">
          <div class="field mkt-mode-field">
            <span>Pricing Basis <span class="mkt-hint-inline">(live orderbook vs official avg)</span></span>
            <div class="emp-metric-toggle mkt-mode-toggle" id="mkt-mode-toggle" role="group" aria-label="Market pricing basis">
              <button type="button" class="emp-metric-btn is-active" data-mkt-mode="instant" title="Sell output at Best Buy Order (Bid), buy raw inputs at Best Sell Order (Ask)">Instant (Bid/Ask)</button>
              <button type="button" class="emp-metric-btn" data-mkt-mode="limit" title="List output at Best Sell Order (Ask), order raw inputs at Best Buy Order (Bid)">Limit (Ask/Bid)</button>
              <button type="button" class="emp-metric-btn" data-mkt-mode="mid" title="Live orderbook midpoint between Best Bid and Best Ask">Live Mid</button>
              <button type="button" class="emp-metric-btn" data-mkt-mode="official" title="WarEra publicized trailing average (for comparison)">Official Avg</button>
            </div>
          </div>

          <div class="mkt-filters-inline">
            <div class="field">
              <label for="mkt-cat-select"><span>Items</span></label>
              <select id="mkt-cat-select" class="ga-select">
                <option value="producible" selected>Producible (Raw &amp; Products)</option>
                <option value="raw">Raw Materials Only</option>
                <option value="product">Manufactured Only</option>
                <option value="all">All Market (incl. Cases)</option>
              </select>
            </div>

            <div class="field">
              <label for="mkt-sort-select"><span>Sort By</span></label>
              <select id="mkt-sort-select" class="ga-select">
                <option value="ccPerPP" selected>Best Net cc/PP</option>
                <option value="stability">Price Stability</option>
                <option value="bestBid">Best Buy (Bid)</option>
                <option value="bestAsk">Best Sell (Ask)</option>
                <option value="spread">Spread (%)</option>
                <option value="officialAvg">Official Avg</option>
                <option value="name">Name (A–Z)</option>
              </select>
            </div>

            <div class="field mkt-tax-field">
              <label for="mkt-tax-input" title="Optional fee/tax buffer deducted from sale price (note: WarEra charges market tax to buyers on purchase; sellers keep 100% of listing price)"><span>Fee / Tax %</span></label>
              <div class="input-wrap">
                <input id="mkt-tax-input" type="number" min="0" max="50" step="0.5" value="0" />
              </div>
            </div>

            <div class="field mkt-pp-field">
              <label for="mkt-daily-pp-input"><span>Daily PP Sim</span></label>
              <div class="input-wrap">
                <input id="mkt-daily-pp-input" type="number" min="0" max="100000" step="50" value="0" placeholder="e.g. 500" />
              </div>
            </div>

            <div class="field mkt-search-field">
              <label for="mkt-search-input"><span>Search</span></label>
              <div class="input-wrap">
                <input id="mkt-search-input" type="text" placeholder="Lead, bread, fish…" spellcheck="false" autocomplete="off" />
              </div>
            </div>
          </div>
        </div>

        <div class="status-banner" id="mkt-status-banner" hidden role="status" aria-live="polite"></div>
      </section>

      <!-- KPI Summary Strip -->
      <section class="mkt-kpi-grid" id="mkt-kpi-grid" hidden aria-label="Market highlights">
        <div class="mkt-kpi-card">
          <span class="mkt-kpi-label">Best Raw Company</span>
          <strong class="mkt-kpi-value" id="mkt-kpi-best-raw">—</strong>
          <span class="mkt-kpi-sub mono" id="mkt-kpi-best-raw-sub">—</span>
        </div>
        <div class="mkt-kpi-card">
          <span class="mkt-kpi-label">Best Manufactured</span>
          <strong class="mkt-kpi-value" id="mkt-kpi-best-prod">—</strong>
          <span class="mkt-kpi-sub mono" id="mkt-kpi-best-prod-sub">—</span>
        </div>
        <div class="mkt-kpi-card">
          <span class="mkt-kpi-label">Biggest Live vs Avg Gap</span>
          <strong class="mkt-kpi-value" id="mkt-kpi-divergence">—</strong>
          <span class="mkt-kpi-sub mono" id="mkt-kpi-divergence-sub">—</span>
        </div>
        <div class="mkt-kpi-card">
          <span class="mkt-kpi-label">Orderbook Snapshot</span>
          <strong class="mkt-kpi-value" id="mkt-kpi-snapshot">—</strong>
          <span class="mkt-kpi-sub mono" id="mkt-kpi-snapshot-sub">Click any row for orderbook</span>
        </div>
      </section>

      <!-- Main Market Table -->
      <section class="panel mkt-table-panel" id="mkt-table-panel" aria-label="Live market prices and cc per PP">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Live Orderbook &amp; Company Profitability</h3>
          </div>
          <div class="emp-header-actions">
            <button type="button" class="btn btn-ghost mkt-pin-filter-btn" id="btn-mkt-pinned-only" aria-pressed="false" hidden>★ Pinned (0)</button>
            <span class="ga-badge mono" id="mkt-row-count">0 items</span>
          </div>
        </div>

        <div class="mkt-table-scroll" id="mkt-table-wrap">
          <div class="ga-empty-state" id="mkt-empty-state">
            <p>Loading live WarEra orderbooks…</p>
          </div>
        </div>
      </section>
`;

export default {
  id: 'market',
  name: 'Market View',
  shortName: 'Market',
  pageTitle: 'Toolagen — Market View',
  category: 'eco',
  homeTag: 'Orderbook & cc/PP',
  description:
    'Live WarEra buy/sell orderbooks, price trends, and true net cc/PP profitability so you can pick the best goods for your companies.',
  homeCta: 'Open market →',
  usesPlayerBar: false,
  supportsManualOverride: false,
  supportsDemoMode: false,
  supportsNotifications: false,
  templateHtml,

  create(host) {
    const els = {
      refreshBtn: document.getElementById('btn-mkt-refresh'),
      scanTradesBtn: document.getElementById('btn-mkt-scan-trades'),
      autoRefreshSelect: document.getElementById('mkt-autorefresh-select'),
      modeBtns: Array.from(host.root.querySelectorAll('[data-mkt-mode]')),
      catSelect: document.getElementById('mkt-cat-select'),
      sortSelect: document.getElementById('mkt-sort-select'),
      taxInput: document.getElementById('mkt-tax-input'),
      dailyPpInput: document.getElementById('mkt-daily-pp-input'),
      searchInput: document.getElementById('mkt-search-input'),
      pinnedOnlyBtn: document.getElementById('btn-mkt-pinned-only'),
      statusBanner: document.getElementById('mkt-status-banner'),
      kpiGrid: document.getElementById('mkt-kpi-grid'),
      kpiBestRaw: document.getElementById('mkt-kpi-best-raw'),
      kpiBestRawSub: document.getElementById('mkt-kpi-best-raw-sub'),
      kpiBestProd: document.getElementById('mkt-kpi-best-prod'),
      kpiBestProdSub: document.getElementById('mkt-kpi-best-prod-sub'),
      kpiDivergence: document.getElementById('mkt-kpi-divergence'),
      kpiDivergenceSub: document.getElementById('mkt-kpi-divergence-sub'),
      kpiSnapshot: document.getElementById('mkt-kpi-snapshot'),
      kpiSnapshotSub: document.getElementById('mkt-kpi-snapshot-sub'),
      rowCount: document.getElementById('mkt-row-count'),
      tableWrap: document.getElementById('mkt-table-wrap'),
      emptyState: document.getElementById('mkt-empty-state'),
    };

    const mktState = {
      data: null,
      loading: false,
      scanningTrades: false,
      pricingMode: 'instant', // 'instant' | 'limit' | 'mid' | 'official'
      category: 'producible',
      sortBy: 'ccPerPP',
      sortDir: 'desc',
      taxPct: 0,
      dailyPP: 0,
      pinnedOnly: false,
      pinnedCodes: new Set(),
      search: '',
      expandedCode: null,
      historyByCode: {},
      sharedHistoryByCode: {},
      tradesByCode: {}, // { [code]: { loading, error, trades } }
      autoRefreshTimer: null,
      autoRefreshSec: 0,
    };

    function loadPrefs() {
      try {
        const raw = JSON.parse(localStorage.getItem(STORAGE_KEYS.prefs) || 'null');
        if (raw && typeof raw === 'object') {
          if (['instant', 'limit', 'mid', 'official'].includes(raw.pricingMode)) {
            mktState.pricingMode = raw.pricingMode;
          }
          if (['producible', 'raw', 'product', 'all'].includes(raw.category)) {
            mktState.category = raw.category;
          }
          if (Number.isFinite(Number(raw.taxPct))) {
            mktState.taxPct = Math.max(0, Math.min(50, Number(raw.taxPct)));
          }
          if (Number.isFinite(Number(raw.dailyPP))) {
            mktState.dailyPP = Math.max(0, Math.min(100000, Number(raw.dailyPP)));
          }
        }
      } catch (_) {}

      try {
        const pins = JSON.parse(localStorage.getItem(STORAGE_KEYS.pins) || '[]');
        if (Array.isArray(pins)) {
          mktState.pinnedCodes = new Set(pins.map(String));
        }
      } catch (_) {}

      try {
        const hist = JSON.parse(localStorage.getItem(STORAGE_KEYS.history) || 'null');
        if (hist && typeof hist === 'object') {
          mktState.historyByCode = hist;
        }
      } catch (_) {}

      applyPrefControls();
    }

    function savePrefs() {
      try {
        localStorage.setItem(
          STORAGE_KEYS.prefs,
          JSON.stringify({
            pricingMode: mktState.pricingMode,
            category: mktState.category,
            taxPct: mktState.taxPct,
            dailyPP: mktState.dailyPP,
          })
        );
      } catch (_) {}
    }

    function savePins() {
      try {
        localStorage.setItem(STORAGE_KEYS.pins, JSON.stringify(Array.from(mktState.pinnedCodes)));
      } catch (_) {}
    }

    function saveHistory() {
      try {
        localStorage.setItem(STORAGE_KEYS.history, JSON.stringify(mktState.historyByCode));
      } catch (_) {}
    }

    function recordHistorySnapshot(rows, fetchedAt) {
      let changed = false;
      for (const r of rows) {
        if (!Number.isFinite(r.midPrice) || r.midPrice <= 0) continue;
        const arr = Array.isArray(mktState.historyByCode[r.code]) ? mktState.historyByCode[r.code] : [];
        const last = arr[arr.length - 1];
        if (!last || fetchedAt - last.ts >= HISTORY_MIN_INTERVAL_MS) {
          arr.push({
            ts: fetchedAt,
            mid: Number(r.midPrice.toFixed(5)),
            bid: r.bestBid !== null ? Number(r.bestBid.toFixed(5)) : null,
            ask: r.bestAsk !== null ? Number(r.bestAsk.toFixed(5)) : null,
            avg: Number(r.officialAvg.toFixed(5)),
          });
          while (arr.length > HISTORY_MAX_POINTS) arr.shift();
          mktState.historyByCode[r.code] = arr;
          changed = true;
        }
      }
      if (changed) saveHistory();
      return changed;
    }

    function applyPrefControls() {
      els.modeBtns.forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.mktMode === mktState.pricingMode);
      });
      if (els.catSelect) els.catSelect.value = mktState.category;
      if (els.sortSelect) els.sortSelect.value = mktState.sortBy;
      if (els.taxInput) els.taxInput.value = String(mktState.taxPct);
      if (els.dailyPpInput) els.dailyPpInput.value = mktState.dailyPP > 0 ? String(mktState.dailyPP) : '';
    }

    function setBanner(msg, type = 'ok') {
      if (!els.statusBanner) return;
      if (!msg) {
        els.statusBanner.hidden = true;
        els.statusBanner.textContent = '';
        return;
      }
      els.statusBanner.className = `status-banner is-${type}`;
      els.statusBanner.textContent = msg;
      els.statusBanner.hidden = false;
    }

    function fmtPrice(val) {
      if (val === null || val === undefined || !Number.isFinite(val)) return '—';
      if (val >= 10) return val.toFixed(2);
      if (val >= 1) return val.toFixed(3);
      return val.toFixed(4);
    }

    function fmtCcPerPP(val) {
      if (val === null || val === undefined || !Number.isFinite(val)) return '—';
      const sign = val < 0 ? '−' : '';
      const abs = Math.abs(val);
      return `${sign}${abs.toFixed(4)}`;
    }

    function fmtCompactQty(q) {
      if (!Number.isFinite(q) || q <= 0) return '0';
      if (q >= 1_000_000) return `${(q / 1_000_000).toFixed(1)}M`;
      if (q >= 10_000) return `${Math.round(q / 1_000)}k`;
      if (q >= 1_000) return `${(q / 1_000).toFixed(1)}k`;
      return String(Math.round(q));
    }

    function fmtSignedPct(val, decimals = 1) {
      if (val === null || val === undefined || !Number.isFinite(val)) return '—';
      const sign = val > 0 ? '+' : '';
      return `${sign}${val.toFixed(decimals)}%`;
    }

    function buildSparklineSvg(points, width = 76, height = 22) {
      if (!Array.isArray(points) || points.length < 2) return '';
      const vals = points.map((p) => p.price);
      const minV = Math.min(...vals);
      const maxV = Math.max(...vals);
      const span = maxV - minV || 1;
      const pad = 2;
      const coords = vals.map((v, idx) => {
        const x = pad + (idx / (vals.length - 1)) * (width - pad * 2);
        const y = height - pad - ((v - minV) / span) * (height - pad * 2);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      });
      const delta = vals[vals.length - 1] - vals[0];
      const stroke =
        Math.abs(delta) < 1e-6
          ? 'var(--text-muted)'
          : delta > 0
            ? 'var(--safe)'
            : 'var(--danger)';
      return `<svg class="mkt-sparkline" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" aria-hidden="true"><polyline fill="none" stroke="${stroke}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" points="${coords.join(' ')}" /></svg>`;
    }

    function renderOrderbookSide(levels, side) {
      if (!levels || levels.length === 0) {
        return `<div class="mkt-ob-empty">No open ${side === 'buy' ? 'buy' : 'sell'} orders</div>`;
      }
      const maxQty = Math.max(...levels.slice(0, 8).map((l) => l.quantity), 1);
      return levels
        .slice(0, 8)
        .map((lvl) => {
          const pctWidth = Math.max(4, Math.min(100, (lvl.quantity / maxQty) * 100));
          return `
            <div class="mkt-ob-row is-${side}">
              <span class="mkt-ob-bar" style="width:${pctWidth.toFixed(1)}%;"></span>
              <span class="mkt-ob-price mono">${fmtPrice(lvl.price)}</span>
              <span class="mkt-ob-qty mono">${lvl.quantity.toLocaleString()}${lvl.orderCount > 1 ? ` <span class="mkt-ob-orders">(${lvl.orderCount})</span>` : ''}</span>
            </div>
          `;
        })
        .join('');
    }

    function renderExpandedDrawer(row) {
      const { escapeHtml, fmtNum } = host.ui;
      const hasApiKey = Boolean(host.api.getActiveApiKey());
      const tradeEntry = mktState.tradesByCode[row.code];

      let profitBlockHtml = '';
      if (row.isProducible && row.profitByMode) {
        const modeCards = PRICING_MODES.map((m) => {
          const p = row.profitByMode[m.id];
          if (!p) return '';
          const activeCls = m.id === mktState.pricingMode ? ' is-active' : '';
          const valCls = p.netCcPerPP < 0 ? 'text-danger' : 'text-safe';
          return `
            <div class="mkt-mode-compare-card${activeCls}">
              <span class="mkt-mode-compare-label">${escapeHtml(m.shortLabel)}</span>
              <strong class="mono ${valCls}">${fmtCcPerPP(p.netCcPerPP)} cc/PP</strong>
              <span class="mkt-mode-compare-sub mono">Net ${fmtPrice(p.netPerUnit)} / unit</span>
            </div>
          `;
        }).join('');

        const activeP = row.activeProfit;
        const recipeRows =
          activeP.inputsBreakdown.length > 0
            ? activeP.inputsBreakdown
                .map(
                  (inp) =>
                    `<div class="mkt-recipe-line"><span>${inp.quantity}× ${escapeHtml(inp.label)} @ ${fmtPrice(inp.unitPrice)}</span><strong class="mono">−${fmtPrice(inp.totalCost)} cc</strong></div>`
                )
                .join('')
            : '<div class="mkt-recipe-line"><span>Raw extraction (no input materials)</span><strong class="mono">0.0000 cc</strong></div>';

        let makeVsBuyHtml = '';
        if (row.makeVsBuy) {
          const m = row.makeVsBuy;
          const isProduceInput = m.inputVerdict === 'produce_input';
          const isCraftFinished = m.finishedVerdict === 'craft';
          const inputBadge = isProduceInput
            ? `<span class="ga-badge is-embedded">Produce ${escapeHtml(m.inputLabels)} yourself</span>`
            : `<span class="ga-badge is-keyword">Buy ${escapeHtml(m.inputLabels)} on market</span>`;
          const bestRawTip =
            isProduceInput && m.bestRawBeatsInput
              ? ` (Note: running ${escapeHtml(m.bestRawLabel)} at <span class="mono">${fmtCcPerPP(m.bestRawCcPerPP)} cc/PP</span> instead of ${escapeHtml(m.inputLabels)} and buying ${escapeHtml(m.inputLabels)} at <span class="mono">${fmtCcPerPP(m.inputBuyCostPerRawPP)}</span> earns slightly more on the raw slot.)`
              : '';
          const inputExplain = isProduceInput
            ? `Self-supplying ${escapeHtml(m.inputLabels)} + crafting earns <strong class="mono ${m.selfSupplyCcPerPP < 0 ? 'text-danger' : 'text-safe'}">${fmtCcPerPP(m.selfSupplyCcPerPP)} cc/PP</strong> (${m.selfSupplyTotalPP} PP total) vs <span class="mono">${fmtCcPerPP(m.buyInputCcPerPP)} cc/PP</span> buying ${escapeHtml(m.inputLabels)} at <span class="mono">${fmtCcPerPP(m.inputBuyCostPerRawPP)} cc/PP</span>.${bestRawTip}`
            : `Buying ${escapeHtml(m.inputLabels)} at <strong class="mono">${fmtCcPerPP(m.inputBuyCostPerRawPP)} cc/PP</strong> lets you put all PP into ${escapeHtml(row.label)}, earning <strong class="mono ${m.buyInputCcPerPP < 0 ? 'text-danger' : 'text-safe'}">${fmtCcPerPP(m.buyInputCcPerPP)} cc/PP</strong> vs <span class="mono">${fmtCcPerPP(m.selfSupplyCcPerPP)} cc/PP</span> self-supplying (${m.selfSupplyTotalPP} PP total).`;

          const finishedBadge = isCraftFinished
            ? `<span class="ga-badge is-embedded">Cheaper to craft yourself</span>`
            : `<span class="ga-badge is-keyword">Cheaper to buy finished</span>`;
          const finishedExplain = isCraftFinished
            ? `Buying ${escapeHtml(m.inputLabels)} (${fmtPrice(m.inputBuyCost)} cc) + crafting saves <strong class="mono text-safe">${fmtCcPerPP(m.craftSavingsPerPP)} cc/PP</strong> vs buying ${escapeHtml(row.label)} at <span class="mono">${fmtPrice(m.buyFinishedPrice)} cc</span> — beats producing ${escapeHtml(m.bestRawLabel)} (${fmtCcPerPP(m.bestRawCcPerPP)} cc/PP).`
            : `Crafting only saves <strong class="mono ${m.craftSavingsPerPP < 0 ? 'text-danger' : ''}">${fmtCcPerPP(m.craftSavingsPerPP)} cc/PP</strong> vs buying ${escapeHtml(row.label)} at <span class="mono">${fmtPrice(m.buyFinishedPrice)} cc</span> — better to produce ${escapeHtml(m.bestRawLabel)} (<span class="mono">${fmtCcPerPP(m.bestRawCcPerPP)} cc/PP</span>) and buy ${escapeHtml(row.label)} directly.`;

          makeVsBuyHtml = `
            <div class="mkt-drawer-section">
              <div class="mkt-drawer-title">Produce Yourself vs Buy</div>
              <div class="mkt-mvb-grid">
                <div class="mkt-mvb-card">
                  <div class="mkt-mvb-head">
                    <span class="mkt-mvb-kicker">Running a ${escapeHtml(row.label)} company</span>
                    ${inputBadge}
                  </div>
                  <p class="mkt-mvb-text">${inputExplain}</p>
                </div>
                <div class="mkt-mvb-card">
                  <div class="mkt-mvb-head">
                    <span class="mkt-mvb-kicker">If you need ${escapeHtml(row.label)} to use</span>
                    ${finishedBadge}
                  </div>
                  <p class="mkt-mvb-text">${finishedExplain}</p>
                </div>
              </div>
            </div>
          `;
        }

        let depthWarnHtml = '';
        if (mktState.dailyPP > 0 && activeP?.ppPerUnit > 0) {
          const simUnits = mktState.dailyPP / activeP.ppPerUnit;
          if (mktState.pricingMode === 'instant' && row.bidAtBestQty > 0 && simUnits > row.bidAtBestQty) {
            const covPct = Math.round((row.bidAtBestQty / simUnits) * 100);
            depthWarnHtml = `<div class="mkt-recipe-line"><span class="text-warn">Depth note: Top bid depth covers ${covPct}% of ${fmtNum(simUnits, 0)} units/day (expect slippage past ${row.bidAtBestQty.toLocaleString()} units)</span><strong class="mono text-warn">Slippage</strong></div>`;
          }
        }

        profitBlockHtml = `
          ${makeVsBuyHtml}
          <div class="mkt-drawer-section">
            <div class="mkt-drawer-title">Company Profitability (${activeP.ppPerUnit} PP / unit)</div>
            <div class="mkt-mode-compare-grid">${modeCards}</div>
            <div class="mkt-recipe-box">
              <div class="mkt-recipe-line"><span>Sale revenue (${escapeHtml(PRICING_MODES.find((m) => m.id === mktState.pricingMode)?.shortLabel || '')}${mktState.taxPct > 0 ? `, −${mktState.taxPct}% fee` : ''})</span><strong class="mono text-safe">+${fmtPrice(activeP.afterTaxSale)} cc</strong></div>
              ${recipeRows}
              <div class="mkt-recipe-line is-total"><span>Net profit / unit (${activeP.ppPerUnit} PP)</span><strong class="mono ${activeP.netPerUnit < 0 ? 'text-danger' : 'text-safe'}">${activeP.netPerUnit >= 0 ? '+' : '−'}${fmtPrice(Math.abs(activeP.netPerUnit))} cc (${fmtCcPerPP(activeP.netCcPerPP)} cc/PP)</strong></div>
              ${depthWarnHtml}
            </div>
          </div>
        `;
      }

      let tradesHtml = '';
      if (tradeEntry?.loading) {
        tradesHtml = '<div class="mkt-trades-note">Loading executed trades from WarEra…</div>';
      } else if (tradeEntry?.error) {
        tradesHtml = `<div class="mkt-trades-note is-warn">${escapeHtml(tradeEntry.error)}</div>`;
      } else if (Array.isArray(tradeEntry?.trades)) {
        if (tradeEntry.trades.length === 0) {
          tradesHtml = '<div class="mkt-trades-note">No recent executed trades returned for this item.</div>';
        } else {
          const pts = tradeEntry.trades.map((t) => ({ ts: t.timestampMs, price: t.price }));
          const first = pts[0].price;
          const last = pts[pts.length - 1].price;
          const pct = first > 0 ? ((last - first) / first) * 100 : 0;
          const totalVol = tradeEntry.trades.reduce((s, t) => s + t.quantity, 0);
          const vwap =
            totalVol > 0
              ? tradeEntry.trades.reduce((s, t) => s + t.price * t.quantity, 0) / totalVol
              : last;
          tradesHtml = `
            <div class="mkt-trades-summary">
              ${buildSparklineSvg(pts, 130, 28)}
              <span class="mono">Last ${tradeEntry.trades.length} trades: <strong class="${pct >= 0 ? 'text-safe' : 'text-danger'}">${fmtSignedPct(pct, 2)}</strong> · VWAP <strong>${fmtPrice(vwap)}</strong> · Vol <strong>${fmtCompactQty(totalVol)}</strong></span>
            </div>
          `;
        }
      } else if (hasApiKey) {
        tradesHtml = `<button type="button" class="btn btn-ghost mkt-load-trades-btn" data-load-trades="${escapeHtml(row.code)}">Load recent executed trades (Private API)</button>`;
      } else {
        tradesHtml =
          '<div class="mkt-trades-note">Add your Private API key in the top-right API menu to inspect executed trade history, or keep refreshing to build local trend sparklines automatically.</div>';
      }

      const st = row.stability;
      const stabBadgeCls =
        st.status === 'stable'
          ? 'is-embedded'
          : st.status === 'spike'
            ? 'is-danger'
            : st.status === 'volatile' || st.status === 'rising'
              ? 'is-keyword'
              : '';
      const histChartHtml =
        st.hasHistory && st.historyPoints.length >= 2
          ? `
            <div class="mkt-trades-summary" style="margin-bottom:8px;">
              ${buildSparklineSvg(st.historyPoints, 150, 30)}
              <span class="mono">
                ${escapeHtml(st.longTermSpanLabel)} (${st.historySource === 'trades' ? `${st.historyPointCount} trades` : `${st.historyPointCount} pts`}):
                Low <strong>${fmtPrice(st.historyMin)}</strong> · Median <strong>${fmtPrice(st.historyMean)}</strong> · High <strong>${fmtPrice(st.historyMax)}</strong>
                (<strong class="${st.vsHistMeanPct >= 2 ? 'text-warn' : st.vsHistMeanPct <= -2 ? 'text-danger' : 'text-safe'}">${fmtSignedPct(st.vsHistMeanPct, 1)} vs avg</strong>)
              </span>
            </div>
          `
          : '';

      const stabilityBlockHtml = `
        <div class="mkt-drawer-section">
          <div class="mkt-mvb-head" style="margin-bottom:6px;">
            <span class="mkt-drawer-title" style="margin-bottom:0;">Price Stability &amp; Switch Risk</span>
            <span class="ga-badge ${stabBadgeCls}">${escapeHtml(st.label)} · ${st.score}/100</span>
          </div>
          ${histChartHtml}
          <p class="mkt-mvb-text" style="margin-bottom:8px;">${escapeHtml(st.advice)}</p>
          <div class="mkt-stab-metrics">
            <span class="mkt-stab-chip">vs Official Avg: <strong class="mono">${fmtSignedPct(row.midVsAvgPct, 1)}</strong></span>
            <span class="mkt-stab-chip">Buy / Sell Depth: <strong class="mono">${st.bidToAskRatio >= 1 ? `Buy ${st.bidToAskRatio.toFixed(1)}×` : `Sell ${(1 / Math.max(0.01, st.bidToAskRatio)).toFixed(1)}×`}</strong></span>
            <span class="mkt-stab-chip">Top Bid / Ask: <strong class="mono">${fmtCompactQty(st.bidAtBestCC)} / ${fmtCompactQty(st.askAtBestCC)} cc</strong></span>
            <span class="mkt-stab-chip">Visible Depth: <strong class="mono">${fmtCompactQty(st.bidDepthCC)} / ${fmtCompactQty(st.askDepthCC)} cc</strong></span>
            ${st.longTermRangePct !== null ? `<span class="mkt-stab-chip">${escapeHtml(st.longTermSpanLabel)} Swing: <strong class="mono">${st.longTermRangePct.toFixed(1)}%</strong></span>` : ''}
          </div>
        </div>
      `;

      return `
        <tr class="mkt-drawer-row">
          <td colspan="7">
            <div class="mkt-drawer">
              <div class="mkt-ob-grid">
                <div class="mkt-ob-col">
                  <div class="mkt-drawer-title">Top Buy Orders (Bids · Instant Sell Here)</div>
                  ${renderOrderbookSide(row.buyLevels, 'buy')}
                </div>
                <div class="mkt-ob-col">
                  <div class="mkt-drawer-title">Top Sell Orders (Asks · Instant Buy Here)</div>
                  ${renderOrderbookSide(row.sellLevels, 'sell')}
                </div>
              </div>
              ${stabilityBlockHtml}
              ${profitBlockHtml}
              <div class="mkt-drawer-section mkt-trades-section">
                <div class="mkt-drawer-title">Executed Trade History</div>
                ${tradesHtml}
              </div>
            </div>
          </td>
        </tr>
      `;
    }

    function renderMarket() {
      const { escapeHtml, fmtNum } = host.ui;
      if (!mktState.data) return;

      const built = buildMarketRows({
        itemCodes: mktState.data.itemCodes,
        officialPrices: mktState.data.officialPrices,
        orderbooksByCode: mktState.data.orderbooksByCode,
        gameItems: mktState.data.gameItems,
        historyByCode: mktState.historyByCode,
        sharedHistoryByCode: mktState.sharedHistoryByCode,
        tradesByCode: mktState.tradesByCode,
        pricingMode: mktState.pricingMode,
        taxPct: mktState.taxPct,
      });
      mktState.lastRows = built.rows;

      // Update KPI cards
      if (els.kpiGrid) els.kpiGrid.hidden = false;
      if (built.bestRaw) {
        els.kpiBestRaw.textContent = built.bestRaw.label;
        els.kpiBestRawSub.textContent = `${fmtCcPerPP(built.bestRaw.netCcPerPP)} cc/PP · Bid ${fmtPrice(built.bestRaw.bestBid)}`;
      } else {
        els.kpiBestRaw.textContent = '—';
        els.kpiBestRawSub.textContent = 'No data';
      }

      if (built.bestProduct) {
        els.kpiBestProd.textContent = built.bestProduct.label;
        els.kpiBestProdSub.textContent = `${fmtCcPerPP(built.bestProduct.netCcPerPP)} cc/PP · Net ${fmtPrice(built.bestProduct.activeProfit.netPerUnit)}/u`;
      } else {
        els.kpiBestProd.textContent = '—';
        els.kpiBestProdSub.textContent = 'No data';
      }

      if (built.biggestDivergence) {
        const d = built.biggestDivergence;
        els.kpiDivergence.textContent = d.label;
        els.kpiDivergenceSub.textContent = `${fmtSignedPct(d.midVsAvgPct, 1)} vs avg (Mid ${fmtPrice(d.midPrice)} vs ${fmtPrice(d.officialAvg)})`;
      } else {
        els.kpiDivergence.textContent = '—';
        els.kpiDivergenceSub.textContent = '—';
      }

      const tStr = new Date(mktState.data.fetchedAt).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      els.kpiSnapshot.textContent = `${built.rows.length} items live`;
      els.kpiSnapshotSub.textContent = `Updated ${tStr}`;

      // Update Pinned-only toggle pill
      if (els.pinnedOnlyBtn) {
        const pinCount = mktState.pinnedCodes.size;
        els.pinnedOnlyBtn.hidden = pinCount === 0;
        if (pinCount === 0 && mktState.pinnedOnly) mktState.pinnedOnly = false;
        els.pinnedOnlyBtn.textContent = mktState.pinnedOnly ? `★ Pinned only (${pinCount})` : `★ Pinned (${pinCount})`;
        els.pinnedOnlyBtn.classList.toggle('is-active', mktState.pinnedOnly);
        els.pinnedOnlyBtn.setAttribute('aria-pressed', String(mktState.pinnedOnly));
      }

      // Filter rows
      const q = mktState.search.trim().toLowerCase();
      let filtered = built.rows.filter((r) => {
        if (mktState.pinnedOnly && !mktState.pinnedCodes.has(r.code)) return false;
        if (mktState.category === 'producible' && !r.isProducible) return false;
        if (mktState.category === 'raw' && r.type !== 'raw') return false;
        if (mktState.category === 'product' && r.type !== 'product') return false;
        if (q && !r.label.toLowerCase().includes(q) && !r.code.toLowerCase().includes(q)) return false;
        return true;
      });

      // Sort rows (pinned watchlist items float to top; null/missing values stay at bottom)
      const dir = mktState.sortDir === 'asc' ? 1 : -1;
      const getNumericSortVal = (r, key) => {
        if (key === 'ccPerPP') return r.netCcPerPP;
        if (key === 'bestBid') return r.bestBid;
        if (key === 'bestAsk') return r.bestAsk;
        if (key === 'spread') return r.spreadPct;
        if (key === 'officialAvg') return r.officialAvg > 0 ? r.officialAvg : null;
        if (key === 'stability') return r.stability ? r.stability.score : null;
        if (key === 'midVsAvg') return r.midVsAvgPct;
        return r.netCcPerPP;
      };

      filtered.sort((a, b) => {
        const aPin = mktState.pinnedCodes.has(a.code) ? 1 : 0;
        const bPin = mktState.pinnedCodes.has(b.code) ? 1 : 0;
        if (aPin !== bPin) return bPin - aPin;
        const key = mktState.sortBy;
        if (key === 'name') {
          return a.label.localeCompare(b.label) * dir;
        }
        const av = getNumericSortVal(a, key);
        const bv = getNumericSortVal(b, key);
        const aMissing = av === null || av === undefined || !Number.isFinite(av);
        const bMissing = bv === null || bv === undefined || !Number.isFinite(bv);
        if (aMissing && bMissing) return a.label.localeCompare(b.label);
        if (aMissing) return 1;
        if (bMissing) return -1;
        if (av === bv) return a.label.localeCompare(b.label);
        return (av - bv) * dir;
      });

      if (els.rowCount) {
        els.rowCount.textContent = `${filtered.length} ${filtered.length === 1 ? 'item' : 'items'}`;
      }

      if (filtered.length === 0) {
        els.tableWrap.innerHTML =
          '<div class="ga-empty-state"><p>No market items match your current filter.</p></div>';
        return;
      }

      const modeShort = PRICING_MODES.find((m) => m.id === mktState.pricingMode)?.shortLabel || 'Instant';

      const bodyHtml = filtered
        .map((r) => {
          const isExpanded = mktState.expandedCode === r.code;
          const typeBadge =
            r.type === 'raw'
              ? '<span class="mkt-type-pill is-raw">Raw</span>'
              : r.type === 'product'
                ? '<span class="mkt-type-pill is-prod">Product</span>'
                : '<span class="mkt-type-pill">Market</span>';

          const spreadCls =
            r.spreadPct === null
              ? ''
              : r.spreadPct <= 2
                ? 'text-safe'
                : r.spreadPct >= 8
                  ? 'text-warn'
                  : '';

          const gapCls =
            r.midVsAvgPct === null
              ? ''
              : r.midVsAvgPct >= 1
                ? 'text-safe'
                : r.midVsAvgPct <= -1
                  ? 'text-danger'
                  : '';

          const st = r.stability;
          const stabPillCls =
            st.status === 'stable'
              ? 'is-stable'
              : st.status === 'spike'
                ? 'is-spike'
                : st.status === 'volatile' || st.status === 'rising'
                  ? 'is-warn'
                  : st.status === 'dip'
                    ? 'is-dip'
                    : 'is-steady';

          const stabilityCellHtml = `
            <div class="mkt-trend-cell" title="${escapeHtml(st.advice)}">
              <span class="mkt-stab-pill ${stabPillCls}">${escapeHtml(st.label)}</span>
              <span class="mkt-sub-line mono">${escapeHtml(st.subLabel)}</span>
            </div>
          `;

          let ccPerPPHtml = '<span class="mkt-sub-line">—</span>';
          if (r.isProducible && Number.isFinite(r.netCcPerPP)) {
            const valCls = r.netCcPerPP < 0 ? 'text-danger' : 'text-safe';
            const simDailyHtml =
              mktState.dailyPP > 0
                ? `<span class="mkt-sub-line mono mkt-sim-daily ${valCls}">${(r.netCcPerPP * mktState.dailyPP).toFixed(2)} cc/d</span>`
                : Number.isFinite(r.officialCcPerPP) && mktState.pricingMode !== 'official'
                  ? `<span class="mkt-sub-line mono" title="Official WarEra Avg cc/PP">Avg ${fmtCcPerPP(r.officialCcPerPP)}</span>`
                  : '';
            ccPerPPHtml = `
              <strong class="mono mkt-ccpp-val ${valCls}">${fmtCcPerPP(r.netCcPerPP)}</strong>
              ${simDailyHtml}
            `;
          }

          const isPinned = mktState.pinnedCodes.has(r.code);

          return `
            <tr class="mkt-row${isExpanded ? ' is-expanded' : ''}${isPinned ? ' is-pinned-row' : ''}" data-mkt-expand="${escapeHtml(r.code)}" tabindex="0" role="button" aria-expanded="${String(isExpanded)}">
              <td class="mkt-col-item">
                <div class="mkt-item-main">
                  <button type="button" class="mkt-pin-btn${isPinned ? ' is-pinned' : ''}" data-mkt-pin="${escapeHtml(r.code)}" title="${isPinned ? 'Unpin from watchlist' : 'Pin to top of watchlist'}" aria-label="${isPinned ? 'Unpin' : 'Pin'} ${escapeHtml(r.label)}">${isPinned ? '★' : '☆'}</button>
                  <span class="mkt-chevron" aria-hidden="true">${isExpanded ? '▾' : '▸'}</span>
                  <div>
                    <div class="mkt-item-name">${escapeHtml(r.label)} ${typeBadge}</div>
                    <div class="mkt-sub-line">${escapeHtml(r.recipeSummary)}</div>
                  </div>
                </div>
              </td>
              <td class="mkt-col-num">
                <div class="mono mkt-price-val text-safe">${fmtPrice(r.bestBid)}</div>
                <div class="mkt-sub-line mono">${fmtCompactQty(r.bidAtBestQty)} @ best</div>
              </td>
              <td class="mkt-col-num">
                <div class="mono mkt-price-val">${fmtPrice(r.bestAsk)}</div>
                <div class="mkt-sub-line mono">${fmtCompactQty(r.askAtBestQty)} @ best</div>
              </td>
              <td class="mkt-col-num">
                <div class="mono ${spreadCls}">${r.spreadPct !== null ? `${r.spreadPct.toFixed(1)}%` : '—'}</div>
                <div class="mkt-sub-line mono">${r.spreadAbs !== null ? fmtPrice(r.spreadAbs) : '—'}</div>
              </td>
              <td class="mkt-col-num">
                <div class="mono">${fmtPrice(r.officialAvg)}</div>
                <div class="mkt-sub-line mono ${gapCls}">${fmtSignedPct(r.midVsAvgPct, 1)} live</div>
              </td>
              <td class="mkt-col-trend">${stabilityCellHtml}</td>
              <td class="mkt-col-num mkt-col-ccpp">${ccPerPPHtml}</td>
            </tr>
            ${isExpanded ? renderExpandedDrawer(r) : ''}
          `;
        })
        .join('');

      const renderSortTh = (key, label, colCls) => {
        const active = mktState.sortBy === key;
        const ariaSort = active ? (mktState.sortDir === 'asc' ? 'ascending' : 'descending') : 'none';
        const arrow = active ? (mktState.sortDir === 'asc' ? '▲' : '▼') : '⇅';
        return `<th class="${colCls} mkt-th-sortable${active ? ' is-sorted' : ''}" data-mkt-sort="${key}" role="button" tabindex="0" aria-sort="${ariaSort}" title="Sort by ${escapeHtml(label)} (click again to reverse)"><span class="mkt-th-inner"><span>${escapeHtml(label)}</span><span class="mkt-sort-arrow" aria-hidden="true">${arrow}</span></span></th>`;
      };

      els.tableWrap.innerHTML = `
        <table class="mkt-table">
          <thead>
            <tr>
              ${renderSortTh('name', 'Item', 'mkt-col-item')}
              ${renderSortTh('bestBid', 'Best Buy (Bid)', 'mkt-col-num')}
              ${renderSortTh('bestAsk', 'Best Sell (Ask)', 'mkt-col-num')}
              ${renderSortTh('spread', 'Spread', 'mkt-col-num')}
              ${renderSortTh('officialAvg', 'Official Avg', 'mkt-col-num')}
              ${renderSortTh('stability', 'Stability', 'mkt-col-trend')}
              ${renderSortTh('ccPerPP', `Net cc/PP (${modeShort})`, 'mkt-col-num')}
            </tr>
          </thead>
          <tbody>${bodyHtml}</tbody>
        </table>
      `;
    }

    async function refreshMarket({ silent = false } = {}) {
      if (mktState.loading) return;
      mktState.loading = true;
      if (els.refreshBtn) {
        els.refreshBtn.disabled = true;
        els.refreshBtn.textContent = 'Loading…';
      }
      if (!silent) {
        setBanner('Fetching live WarEra orderbooks…', 'loading');
      }

      try {
        const apiKey = host.api.getActiveApiKey();
        const [data, sharedHist] = await Promise.all([
          loadMarketData(apiKey, {
            orderLimit: 12,
            onProgress: (done, total) => {
              if (!silent && total > 0) {
                setBanner(`Loading live orderbooks (${done}/${total} items)…`, 'loading');
              }
            },
          }),
          fetchSharedMarketHistory(),
        ]);
        mktState.data = data;
        if (sharedHist && sharedHist.items) {
          mktState.sharedHistoryByCode = sharedHist.items;
        }

        // First render to compute rows, record new local snapshot, then re-render only if a point was added
        renderMarket();
        if (mktState.lastRows && recordHistorySnapshot(mktState.lastRows, data.fetchedAt)) {
          renderMarket();
        }
        setBanner('', 'ok');
      } catch (err) {
        setBanner(err?.message || 'Failed to load WarEra market data.', 'error');
        if (!mktState.data && els.tableWrap) {
          els.tableWrap.innerHTML =
            '<div class="ga-empty-state"><p>Could not load market orderbooks. Click <strong>Refresh</strong> to retry.</p></div>';
        }
      } finally {
        mktState.loading = false;
        if (els.refreshBtn) {
          els.refreshBtn.disabled = false;
          els.refreshBtn.textContent = 'Refresh';
        }
      }
    }

    async function loadTradesForItem(code) {
      if (!code) return;
      const apiKey = host.api.getActiveApiKey();
      mktState.tradesByCode[code] = { loading: true, error: null, trades: null };
      renderMarket();
      try {
        const trades = await fetchItemRecentTrades(code, apiKey, 30);
        mktState.tradesByCode[code] = { loading: false, error: null, trades };
      } catch (err) {
        mktState.tradesByCode[code] = {
          loading: false,
          error: err?.message || 'Failed to load recent trades.',
          trades: null,
        };
      }
      renderMarket();
    }

    function updateAutoRefresh() {
      if (mktState.autoRefreshTimer) {
        clearInterval(mktState.autoRefreshTimer);
        mktState.autoRefreshTimer = null;
      }
      const sec = Number(els.autoRefreshSelect?.value) || 0;
      mktState.autoRefreshSec = sec;
      if (sec > 0) {
        mktState.autoRefreshTimer = setInterval(() => {
          if (host.state.activeView === 'market') {
            refreshMarket({ silent: true });
          }
        }, sec * 1000);
      }
    }

    async function scanAllTradeHistory() {
      if (mktState.scanningTrades || !mktState.data) return;
      const apiKey = host.api.getActiveApiKey();
      if (!apiKey) {
        setBanner('Add your Private API key in the top-right API menu to scan WarEra executed trade history.', 'error');
        return;
      }
      const targetCodes = mktState.data.itemCodes.filter((c) => {
        const cfg = mktState.data.gameItems?.[c];
        return cfg && (cfg.type === 'raw' || cfg.type === 'product') && Number(cfg.productionPoints) > 0;
      });
      mktState.scanningTrades = true;
      if (els.scanTradesBtn) {
        els.scanTradesBtn.disabled = true;
        els.scanTradesBtn.textContent = 'Scanning…';
      }
      setBanner(`Scanning executed trade history (0/${targetCodes.length} items)…`, 'loading');
      try {
        const map = await loadAllItemsTradeHistory(targetCodes, apiKey, {
          limit: 50,
          onProgress: (done, total) => {
            setBanner(`Scanning executed trade history (${done}/${total} items)…`, 'loading');
          },
        });
        Object.assign(mktState.tradesByCode, map);
        renderMarket();
        setBanner(`Loaded executed trade history for ${targetCodes.length} producible items.`, 'ok');
      } catch (err) {
        setBanner(err?.message || 'Failed to scan executed trade history.', 'error');
      } finally {
        mktState.scanningTrades = false;
        if (els.scanTradesBtn) {
          els.scanTradesBtn.disabled = false;
          els.scanTradesBtn.textContent = 'Scan Trade History';
        }
      }
    }

    // Event bindings
    if (els.refreshBtn) {
      els.refreshBtn.addEventListener('click', () => refreshMarket({ silent: false }));
    }
    if (els.scanTradesBtn) {
      els.scanTradesBtn.addEventListener('click', scanAllTradeHistory);
    }
    if (els.autoRefreshSelect) {
      els.autoRefreshSelect.addEventListener('change', updateAutoRefresh);
    }
    els.modeBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        mktState.pricingMode = btn.dataset.mktMode || 'instant';
        savePrefs();
        applyPrefControls();
        renderMarket();
      });
    });
    if (els.catSelect) {
      els.catSelect.addEventListener('change', () => {
        mktState.category = els.catSelect.value;
        savePrefs();
        renderMarket();
      });
    }
    function toggleColumnSort(key) {
      if (!key) return;
      if (mktState.sortBy === key) {
        mktState.sortDir = mktState.sortDir === 'desc' ? 'asc' : 'desc';
      } else {
        mktState.sortBy = key;
        mktState.sortDir = key === 'name' || key === 'spread' ? 'asc' : 'desc';
      }
      if (els.sortSelect && Array.from(els.sortSelect.options).some((o) => o.value === key)) {
        els.sortSelect.value = key;
      }
      renderMarket();
    }

    if (els.sortSelect) {
      els.sortSelect.addEventListener('change', () => {
        const key = els.sortSelect.value;
        mktState.sortBy = key;
        mktState.sortDir = key === 'name' || key === 'spread' ? 'asc' : 'desc';
        renderMarket();
      });
    }
    if (els.taxInput) {
      els.taxInput.addEventListener('input', () => {
        const v = Number(els.taxInput.value);
        mktState.taxPct = Number.isFinite(v) ? Math.max(0, Math.min(50, v)) : 0;
        savePrefs();
        renderMarket();
      });
    }
    if (els.dailyPpInput) {
      els.dailyPpInput.addEventListener('input', () => {
        const v = Number(els.dailyPpInput.value);
        mktState.dailyPP = Number.isFinite(v) ? Math.max(0, Math.min(100000, v)) : 0;
        savePrefs();
        renderMarket();
      });
    }
    if (els.pinnedOnlyBtn) {
      els.pinnedOnlyBtn.addEventListener('click', () => {
        mktState.pinnedOnly = !mktState.pinnedOnly;
        renderMarket();
      });
    }
    if (els.searchInput) {
      els.searchInput.addEventListener('input', () => {
        mktState.search = els.searchInput.value;
        renderMarket();
      });
    }
    if (els.tableWrap) {
      els.tableWrap.addEventListener('click', (e) => {
        const pinBtn = e.target.closest('[data-mkt-pin]');
        if (pinBtn) {
          e.stopPropagation();
          const code = pinBtn.dataset.mktPin;
          if (mktState.pinnedCodes.has(code)) mktState.pinnedCodes.delete(code);
          else mktState.pinnedCodes.add(code);
          savePins();
          renderMarket();
          return;
        }
        const sortTh = e.target.closest('[data-mkt-sort]');
        if (sortTh) {
          toggleColumnSort(sortTh.dataset.mktSort);
          return;
        }
        const tradeBtn = e.target.closest('[data-load-trades]');
        if (tradeBtn) {
          e.stopPropagation();
          loadTradesForItem(tradeBtn.dataset.loadTrades);
          return;
        }
        const row = e.target.closest('[data-mkt-expand]');
        if (!row) return;
        const code = row.dataset.mktExpand;
        const opening = mktState.expandedCode !== code;
        mktState.expandedCode = opening ? code : null;
        renderMarket();
        if (opening && host.api.getActiveApiKey() && !mktState.tradesByCode[code]) {
          loadTradesForItem(code);
        }
      });
      els.tableWrap.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        if (e.target.closest('.mkt-pin-btn')) return;
        const sortTh = e.target.closest('[data-mkt-sort]');
        if (sortTh) {
          e.preventDefault();
          toggleColumnSort(sortTh.dataset.mktSort);
          return;
        }
        const row = e.target.closest('[data-mkt-expand]');
        if (!row) return;
        e.preventDefault();
        const code = row.dataset.mktExpand;
        const opening = mktState.expandedCode !== code;
        mktState.expandedCode = opening ? code : null;
        renderMarket();
        if (opening && host.api.getActiveApiKey() && !mktState.tradesByCode[code]) {
          loadTradesForItem(code);
        }
      });
    }

    loadPrefs();

    return {
      onActivate() {
        if (!mktState.data && !mktState.loading) {
          refreshMarket({ silent: false });
        }
      },
      onApiKeyVerified() {
        // Re-render expanded drawer if open (e.g. to show Load Recent Trades button)
        if (mktState.data) renderMarket();
      },
      isBusy() {
        return Boolean(mktState.loading || mktState.scanningTrades);
      },
    };
  },
};
