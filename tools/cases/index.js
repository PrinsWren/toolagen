/**
 * Toolagen — Case Luck Tool Module
 *
 * Live Case & Scrap EV (`Open & Scrap` vs `Sell`) combined with personal
 * case-opening luck scores, per-case-type toggles, and side-by-side General
 * vs Your-Luck verdicts.
 */
import { loadCaseMarketOnly, loadCaseLuckData } from './api.js?v=1.0.45-dev';
import {
  CASE_PROFILES,
  RARITY_ORDER,
  RARITY_LABELS,
  formatDropName,
  computeCaseLuckStats,
} from './engine.js?v=1.0.45-dev';

const STORAGE_KEY = 'toolagen_case_luck_prefs_v1';

const playerMetaHtml = `
            <span class="meta-chip">Opened <strong class="mono" id="cl-meta-opened">0</strong></span>
            <span class="meta-chip">Luck <strong class="mono" id="cl-meta-luck">—</strong></span>
`;

const templateHtml = `
      <section class="panel emp-settings-panel" aria-label="Case Luck controls">
        <div class="cl-top-controls">
          <div class="cl-case-toggles" id="cl-case-toggles" role="group" aria-label="Filter case types">
            ${Object.values(CASE_PROFILES)
              .map(
                (p) => `
              <label class="checkbox-label cl-case-chip">
                <input type="checkbox" data-cl-case="${p.code}" checked />
                <span>${p.name}</span>
              </label>
            `
              )
              .join('')}
          </div>

          <div class="field cl-pricing-field">
            <label for="cl-pricing-select"><span>Market Pricing</span></label>
            <select id="cl-pricing-select" class="ga-select">
              <option value="instant" selected>Instant (Bid / Ask)</option>
              <option value="limit">Limit (Ask / Bid)</option>
              <option value="official">Official Avg</option>
            </select>
          </div>
        </div>

        <div class="opt-run-bar">
          <span class="opt-run-hint mono" id="cl-status-hint">Check live market EV right away, or load a player above for personal luck scores</span>
          <button type="button" class="btn btn-primary" id="btn-cl-market">Check Live Market EV</button>
        </div>
      </section>

      <!-- General Overview KPI Strip -->
      <section class="mkt-kpi-grid" id="cl-kpi-grid" hidden aria-label="Overall case luck summary">
        <div class="mkt-kpi-card">
          <span class="mkt-kpi-label">Cases Opened (Selected)</span>
          <strong class="mkt-kpi-value mono" id="cl-kpi-total">0</strong>
          <span class="mkt-kpi-sub mono" id="cl-kpi-total-sub">—</span>
        </div>
        <div class="mkt-kpi-card">
          <span class="mkt-kpi-label">Overall Luck Score</span>
          <strong class="mkt-kpi-value mono" id="cl-kpi-pct">—</strong>
          <span class="mkt-kpi-sub mono" id="cl-kpi-pct-sub">—</span>
        </div>
        <div class="mkt-kpi-card">
          <span class="mkt-kpi-label">Scrap Luck Delta</span>
          <strong class="mkt-kpi-value mono" id="cl-kpi-scraps">—</strong>
          <span class="mkt-kpi-sub mono" id="cl-kpi-scraps-sub">—</span>
        </div>
        <div class="mkt-kpi-card">
          <span class="mkt-kpi-label">Best Pull</span>
          <strong class="mkt-kpi-value" id="cl-kpi-best">—</strong>
          <span class="mkt-kpi-sub mono" id="cl-kpi-best-sub">—</span>
        </div>
      </section>

      <!-- Market EV & Dual-Verdict Panel -->
      <section class="panel" id="cl-ev-panel" hidden aria-labelledby="cl-ev-heading">
        <div class="panel-header">
          <div>
            <h3 class="panel-title" id="cl-ev-heading">Sell vs Open &amp; Scrap — Dual Verdicts</h3>
          </div>
          <span class="ga-badge" id="cl-scrap-price-badge">Scraps: —</span>
        </div>
        <div class="cl-ev-grid" id="cl-ev-grid"></div>
      </section>

      <!-- Per-Case Breakdown Panels -->
      <div id="cl-case-breakdowns"></div>

      <div class="ga-empty-state" id="cl-empty-prompt">
        <p>Click <strong>Check Live Market EV</strong> to see whether to sell or open &amp; scrap cases right now — or load a player above to inspect up to 1,000 past case openings and get your personal luck-based verdict.</p>
      </div>
`;

export default {
  id: 'cases',
  name: 'Case Luck',
  shortName: 'Cases',
  pageTitle: 'Toolagen — Case Luck',
  category: 'eco',
  homeTag: 'Luck & Case EV',
  description:
    'See live scrap EV (Sell vs Open & Scrap) alongside your personal case-opening luck scores, rarity breakdowns, and a luck-adjusted verdict per case type.',
  homeCta: 'Inspect cases →',
  usesPlayerBar: true,
  supportsManualOverride: false,
  supportsDemoMode: false,
  supportsNotifications: false,
  suppressDefaultLoadBanner: true,
  emptyIdentifierMessage:
    'Enter a player username/ID above to analyze their case opening luck — or click Check Live Market EV below.',
  playerMetaHtml,
  templateHtml,

  create(host) {
    const els = {
      caseToggles: document.getElementById('cl-case-toggles'),
      pricingSelect: document.getElementById('cl-pricing-select'),
      marketBtn: document.getElementById('btn-cl-market'),
      statusHint: document.getElementById('cl-status-hint'),
      metaOpened: document.getElementById('cl-meta-opened'),
      metaLuck: document.getElementById('cl-meta-luck'),
      kpiGrid: document.getElementById('cl-kpi-grid'),
      kpiTotal: document.getElementById('cl-kpi-total'),
      kpiTotalSub: document.getElementById('cl-kpi-total-sub'),
      kpiPct: document.getElementById('cl-kpi-pct'),
      kpiPctSub: document.getElementById('cl-kpi-pct-sub'),
      kpiScraps: document.getElementById('cl-kpi-scraps'),
      kpiScrapsSub: document.getElementById('cl-kpi-scraps-sub'),
      kpiBest: document.getElementById('cl-kpi-best'),
      kpiBestSub: document.getElementById('cl-kpi-best-sub'),
      evPanel: document.getElementById('cl-ev-panel'),
      scrapPriceBadge: document.getElementById('cl-scrap-price-badge'),
      evGrid: document.getElementById('cl-ev-grid'),
      breakdowns: document.getElementById('cl-case-breakdowns'),
      emptyPrompt: document.getElementById('cl-empty-prompt'),
    };

    const st = {
      data: null,
      loading: false,
      loadedUserId: '',
      pricingMode: 'instant',
      enabledCases: new Set(Object.keys(CASE_PROFILES)),
    };

    function loadPrefs() {
      try {
        const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
        if (raw && typeof raw === 'object') {
          if (['instant', 'limit', 'official'].includes(raw.pricingMode)) st.pricingMode = raw.pricingMode;
          if (Array.isArray(raw.enabledCases) && raw.enabledCases.length > 0) {
            st.enabledCases = new Set(raw.enabledCases.filter((c) => CASE_PROFILES[c]));
          }
        }
      } catch (_) {}
      if (els.pricingSelect) els.pricingSelect.value = st.pricingMode;
      if (els.caseToggles) {
        els.caseToggles.querySelectorAll('[data-cl-case]').forEach((chk) => {
          chk.checked = st.enabledCases.has(chk.dataset.clCase);
        });
      }
    }

    function savePrefs() {
      try {
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({
            pricingMode: st.pricingMode,
            enabledCases: Array.from(st.enabledCases),
          })
        );
      } catch (_) {}
    }

    function fmtSigned(v, dec = 1, suffix = '') {
      const s = v >= 0 ? '+' : '';
      return `${s}${host.ui.fmtNum(v, dec)}${suffix}`;
    }

    function renderAll() {
      const { escapeHtml, fmtNum } = host.ui;
      if (!st.data) return;
      if (els.emptyPrompt) els.emptyPrompt.hidden = true;

      const stats = computeCaseLuckStats(st.data.openings || [], {
        enabledCases: st.enabledCases,
        orderbooks: st.data.orderbooks || {},
        officialPrices: st.data.officialPrices || {},
        pricingMode: st.pricingMode,
      });

      const ov = stats.overview;
      const hasPlayer = Boolean(st.data.user);

      // Header meta
      els.metaOpened.textContent = hasPlayer ? String(ov.totalOpened) : '—';
      els.metaLuck.textContent = hasPlayer && ov.totalOpened > 0 ? `${ov.overallLabel} (${ov.overallPercentile.toFixed(0)}th)` : '—';

      // KPI Strip
      if (hasPlayer) {
        els.kpiGrid.hidden = false;
        els.kpiTotal.textContent = String(ov.totalOpened);
        els.kpiTotalSub.textContent = st.data.reachedHistoryEnd
          ? `${stats.activeCodes.length} case ${stats.activeCodes.length === 1 ? 'type' : 'types'} selected`
          : 'Last 1,000 openings scanned';
        els.kpiPct.textContent =
          ov.totalOpened > 0 ? `${ov.overallPercentile.toFixed(1)}th pct` : '—';
        els.kpiPct.className = `mkt-kpi-value mono ${ov.totalOpened > 0 ? (ov.overallPercentile >= 50 ? 'text-safe' : 'text-warn') : ''}`;
        els.kpiPctSub.textContent =
          ov.totalOpened > 0
            ? `${ov.overallLabel} · z=${fmtSigned(ov.overallZ, 2)}`
            : 'No openings in selected cases';
        els.kpiScraps.textContent =
          ov.totalOpened > 0 ? fmtSigned(ov.netLuckScraps, 0, ' scraps') : '—';
        els.kpiScraps.className = `mkt-kpi-value mono ${ov.netLuckScraps >= 0 ? 'text-safe' : 'text-warn'}`;
        els.kpiScrapsSub.textContent =
          ov.totalOpened > 0
            ? `${fmtNum(ov.totalActualScraps, 0)} vs ${fmtNum(ov.totalExpectedScraps, 0)} exp · ${fmtSigned(ov.netLuckCC, 1, ' cc')}`
            : '—';
        if (ov.bestPull) {
          els.kpiBest.textContent = formatDropName(ov.bestPull.dropCode);
          els.kpiBestSub.textContent = `${RARITY_LABELS[ov.bestPull.dropRarity] || ov.bestPull.dropRarity} · ${CASE_PROFILES[ov.bestPull.caseCode]?.shortName || ov.bestPull.caseCode}`;
        } else {
          els.kpiBest.textContent = '—';
          els.kpiBestSub.textContent = 'No openings yet';
        }
      } else {
        els.kpiGrid.hidden = true;
      }

      // Dual-Verdict Market EV Cards
      els.evPanel.hidden = false;
      els.scrapPriceBadge.textContent = `Scraps: ${ov.scrapUnitPrice > 0 ? `${fmtNum(ov.scrapUnitPrice, 4)} cc` : '—'}`;
      const apiWarnHtml =
        hasPlayer && ov.totalOpened === 0 && !host.api.getActiveApiKey()
          ? '<div class="emp-inv-note is-warn" style="grid-column:1 / -1; margin-bottom:4px;">Public API mode hides personal case-opening history (401). Add your Player API key in the top-right API menu to calculate your personal luck scores &amp; luck-adjusted verdicts.</div>'
          : '';
      els.evGrid.innerHTML = apiWarnHtml + stats.activeCodes
        .map((code) => {
          const c = stats.byCase[code];
          const genSign = c.evDiffPct >= 0 ? '+' : '';
          return `
            <div class="emp-company-card cl-ev-card">
              <div class="emp-company-head">
                <span class="emp-company-name">${escapeHtml(c.name)}</span>
                <span class="ga-badge mono">${c.count} opened</span>
              </div>
              <div class="cl-ev-meta mono">
                ${
                  c.tradable
                    ? `<span>Market: <strong>${fmtNum(c.sellCasePrice, 2)} cc</strong></span>
                       <span>Scrap EV: <strong>${fmtNum(c.expectedScrapEV_CC, 2)} cc</strong> (${fmtNum(c.expectedScrapsPerCase, 1)} scraps)</span>
                       <span>Diff: <strong class="${c.evDiffPct >= 0 ? 'text-safe' : 'text-warn'}">${genSign}${fmtNum(c.evDiffPct, 1)}%</strong></span>`
                    : `<span>Untradable container</span>
                       <span>Avg tier pts: <strong>${fmtNum(c.expectedScrapsPerCase, 1)}</strong></span>`
                }
              </div>
              <div class="cl-verdict-pair">
                <div class="cl-verdict-box">
                  <span class="cl-verdict-k">General Verdict</span>
                  <span class="mkt-stab-pill ${c.generalCls}">${escapeHtml(c.generalVerdict)}</span>
                </div>
                <div class="cl-verdict-box">
                  <span class="cl-verdict-k">Your Luck Verdict</span>
                  <span class="mkt-stab-pill ${c.luckVerdictCls}">${escapeHtml(c.luckVerdict)}</span>
                  <span class="cl-verdict-note mono">${escapeHtml(c.luckVerdictNote)}</span>
                </div>
              </div>
            </div>
          `;
        })
        .join('');

      // Case-by-Case Breakdown Panels
      els.breakdowns.innerHTML = stats.activeCodes
        .map((code) => {
          const c = stats.byCase[code];
          if (!hasPlayer || c.count === 0) {
            return `
              <section class="panel">
                <div class="panel-header">
                  <div>
                    <h3 class="panel-title">${escapeHtml(c.name)} — Drop Rates</h3>
                    <div class="emp-rec-sub">${escapeHtml(c.rateNote)}</div>
                  </div>
                  <span class="ga-badge">0 opened</span>
                </div>
                <div class="cl-rarity-bars">
                  ${RARITY_ORDER.map((r) => {
                    const ratePct = (CASE_PROFILES[code].rates[r] || 0) * 100;
                    if (ratePct <= 0) return '';
                    return `
                      <div class="cl-rarity-row">
                        <span class="cl-rarity-name"><span class="emp-tier-dot is-${r}"></span>${RARITY_LABELS[r]}</span>
                        <span class="mono cl-rarity-rate">${fmtNum(ratePct, ratePct < 1 ? 2 : 1)}%</span>
                        <div class="cl-bar-track"><div class="cl-bar-fill is-${r}" style="width:${Math.min(100, ratePct * 1.4)}%;"></div></div>
                        <span class="mono cl-rarity-nums">—</span>
                      </div>
                    `;
                  }).join('')}
                </div>
              </section>
            `;
          }

          const notableHtml =
            c.notablePulls.length > 0
              ? `<div class="cl-notable-row">
                  <span class="cl-notable-label">Notable pulls:</span>
                  ${c.notablePulls
                    .map(
                      (p) => `<span class="ga-badge"><span class="emp-tier-dot is-${p.dropRarity}"></span>${escapeHtml(formatDropName(p.dropCode))}</span>`
                    )
                    .join('')}
                </div>`
              : '';

          return `
            <section class="panel">
              <div class="panel-header">
                <div>
                  <h3 class="panel-title">${escapeHtml(c.name)}</h3>
                  <div class="emp-rec-sub">${escapeHtml(c.rateNote)} · ${c.count} opened</div>
                </div>
                <div class="ga-badges">
                  <span class="mkt-stab-pill ${c.luckCls}">${escapeHtml(c.luckLabel)} (${c.percentile.toFixed(0)}th pct)</span>
                  <span class="ga-badge mono">z=${fmtSigned(c.zScore, 2)}</span>
                </div>
              </div>
              <div class="cl-rarity-bars">
                ${RARITY_ORDER.map((r) => {
                  const ratePct = (CASE_PROFILES[code].rates[r] || 0) * 100;
                  const act = c.actualByRarity[r] || 0;
                  const exp = c.expectedByRarity[r] || 0;
                  if (ratePct <= 0 && act === 0) return '';
                  const diff = act - exp;
                  const diffCls = diff > 0.25 ? 'text-safe' : diff < -0.25 ? 'text-warn' : '';
                  const barW = Math.min(100, (act / Math.max(1, c.count)) * 140);
                  return `
                    <div class="cl-rarity-row">
                      <span class="cl-rarity-name"><span class="emp-tier-dot is-${r}"></span>${RARITY_LABELS[r]}</span>
                      <span class="mono cl-rarity-rate">${fmtNum(ratePct, ratePct < 1 ? 2 : 1)}%</span>
                      <div class="cl-bar-track"><div class="cl-bar-fill is-${r}" style="width:${barW}%;"></div></div>
                      <span class="mono cl-rarity-nums"><strong>${act}</strong> / ${fmtNum(exp, 1)} exp <span class="${diffCls}">(${fmtSigned(diff, 1)})</span></span>
                    </div>
                  `;
                }).join('')}
              </div>
              ${notableHtml}
            </section>
          `;
        })
        .join('');
    }

    async function checkMarketEV() {
      if (st.loading) return;
      st.loading = true;
      if (els.marketBtn) {
        els.marketBtn.disabled = true;
        els.marketBtn.textContent = 'Checking…';
      }
      try {
        const market = await loadCaseMarketOnly(host.api.getActiveApiKey());
        st.data = {
          ...(st.data || { user: null, openings: [], reachedHistoryEnd: true }),
          ...market,
        };
        renderAll();
        if (els.statusHint) els.statusHint.textContent = `Live market EV updated (${host.ui.fmtHHMM(market.fetchedAt)})`;
      } catch (err) {
        host.ui.showBanner(err?.message || 'Failed to load case market prices.', 'error');
      } finally {
        st.loading = false;
        if (els.marketBtn) {
          els.marketBtn.disabled = false;
          els.marketBtn.textContent = 'Check Live Market EV';
        }
      }
    }

    if (els.marketBtn) els.marketBtn.addEventListener('click', checkMarketEV);
    if (els.pricingSelect) {
      els.pricingSelect.addEventListener('change', () => {
        st.pricingMode = els.pricingSelect.value;
        savePrefs();
        renderAll();
      });
    }
    if (els.caseToggles) {
      els.caseToggles.addEventListener('change', (e) => {
        const chk = e.target.closest('[data-cl-case]');
        if (!chk) return;
        const code = chk.dataset.clCase;
        if (chk.checked) st.enabledCases.add(code);
        else if (st.enabledCases.size > 1) st.enabledCases.delete(code);
        else chk.checked = true; // Keep at least 1 selected
        savePrefs();
        renderAll();
      });
    }

    return {
      init() {
        loadPrefs();
      },
      onActivate({ skipAutoCarry } = {}) {
        loadPrefs();
        if (skipAutoCarry || st.loading) return;
        if (host.state.mode === 'live' && host.state.player.userId && st.loadedUserId !== host.state.player.userId) {
          host.player.handleLoadPlayer(null, { forcedIdentifier: host.state.player.userId });
        } else if (!st.data) {
          checkMarketEV();
        }
      },
      async customLoadPlayer({ identifier, apiKey, opts = {} }) {
        st.loading = true;
        if (els.statusHint) els.statusHint.textContent = 'Loading case opening history…';
        try {
          const data = await loadCaseLuckData(apiKey, {
            playerIdentifier: identifier,
            fallbackUserId:
              opts.forcedIdentifier !== undefined && host.state.mode === 'live' ? host.state.player.userId : '',
            onProgress: (msg) => {
              if (els.statusHint) els.statusHint.textContent = msg;
            },
          });
          st.data = data;
          st.loadedUserId = data.user?.id || '';
          if (data.normalizedPlayer) {
            host.player.applyLoadedPlayerResult(
              { player: data.normalizedPlayer, fetchedAt: data.fetchedAt },
              apiKey,
              'Loaded case history for',
              { showStatus: false }
            );
          }
          renderAll();
          if (els.statusHint) {
            els.statusHint.textContent = data.user
              ? `Loaded ${data.openings.length} openings for ${data.user.username}`
              : 'Live market EV loaded — load a player above for luck scores';
          }
          host.ui.showBanner(
            data.user
              ? `Loaded ${data.openings.length} case openings for ${data.user.username}.`
              : 'Loaded live case & scrap market EV.',
            'success'
          );
        } catch (err) {
          host.ui.showBanner(err?.message || 'Failed to load Case Luck data.', 'error');
        } finally {
          st.loading = false;
        }
      },
      isBusy() {
        return st.loading;
      },
    };
  },
};
