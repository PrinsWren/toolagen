/**
 * Toolagen — Case Luck Tool Module
 *
 * Shows TRUE Optimal Sell-or-Scrap EV (selling high-tier drops on the item market
 * instead of blindly scrapping everything!) alongside a polished Luck Card modal
 * with live case-type toggles at the bottom and visually rich per-case views.
 */
import { loadCaseMarketOnly, loadCaseLuckData } from './api.js?v=1.0.46-dev';
import {
  CASE_PROFILES,
  RARITY_ORDER,
  RARITY_LABELS,
  formatDropName,
  computeCaseLuckStats,
} from './engine.js?v=1.0.46-dev';

const STORAGE_KEY = 'toolagen_case_luck_prefs_v1';
const GAUGE_CIRC = 2 * Math.PI * 52; // r = 52

const playerMetaHtml = `
            <span class="meta-chip">Opened <strong class="mono" id="cl-meta-opened">0</strong></span>
            <span class="meta-chip">Luck <strong class="mono" id="cl-meta-luck">—</strong></span>
`;

function renderCaseTogglesHtml(prefix) {
  return Object.values(CASE_PROFILES)
    .map(
      (p) => `
      <label class="checkbox-label cl-case-chip">
        <input type="checkbox" data-cl-case="${p.code}" id="${prefix}-${p.code}" checked />
        <span class="emp-tier-dot is-${p.accentRarity}"></span>
        <span>${p.shortName}</span>
      </label>
    `
    )
    .join('');
}

function buildGaugeSvg(size, pct, color, label, sub) {
  const safePct = Math.max(0, Math.min(100, Number(pct) || 0));
  const offset = GAUGE_CIRC * (1 - safePct / 100);
  return `
    <svg class="cl-gauge-svg" width="${size}" height="${size}" viewBox="0 0 128 128" aria-hidden="true">
      <circle class="cl-gauge-track" cx="64" cy="64" r="52" />
      <circle
        class="cl-gauge-fill"
        cx="64" cy="64" r="52"
        style="stroke:${color}; stroke-dasharray:${GAUGE_CIRC.toFixed(1)}; stroke-dashoffset:${offset.toFixed(1)};"
      />
      <text x="64" y="61" text-anchor="middle" class="cl-gauge-val">${label}</text>
      <text x="64" y="79" text-anchor="middle" class="cl-gauge-sub">${sub}</text>
    </svg>
  `;
}

const templateHtml = `
      <section class="panel emp-settings-panel" aria-label="Case Luck controls">
        <div class="cl-top-controls">
          <div class="cl-case-toggles" id="cl-case-toggles" role="group" aria-label="Filter case types">
            ${renderCaseTogglesHtml('cl-chk')}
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
          <span class="opt-run-hint mono" id="cl-status-hint">Check live Optimal EV or load a player above for your Luck Card</span>
          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <button type="button" class="btn btn-ghost" id="btn-cl-open-modal" hidden>✨ View Luck Card</button>
            <button type="button" class="btn btn-primary" id="btn-cl-market">Check Live Market EV</button>
          </div>
        </div>
      </section>

      <!-- Compact Hero Luck Summary Banner -->
      <section class="cl-hero-banner" id="cl-hero-banner" hidden aria-label="Overall case luck overview">
        <div class="cl-hero-left">
          <div id="cl-hero-gauge"></div>
          <div class="cl-hero-copy">
            <div class="cl-hero-eyebrow" id="cl-hero-eyebrow">Overall Case Luck</div>
            <div class="cl-hero-title" id="cl-hero-title">—</div>
            <div class="cl-hero-sub mono" id="cl-hero-sub">—</div>
          </div>
        </div>
        <div class="cl-hero-stats">
          <div class="cl-hero-stat">
            <span>Opened</span>
            <strong class="mono" id="cl-hero-opened">0</strong>
          </div>
          <div class="cl-hero-stat">
            <span>Net Luck</span>
            <strong class="mono" id="cl-hero-netcc">—</strong>
          </div>
          <div class="cl-hero-stat">
            <span>Best Pull</span>
            <strong id="cl-hero-best">—</strong>
          </div>
          <button type="button" class="btn btn-primary" id="btn-cl-open-modal-hero">✨ Luck Card</button>
        </div>
      </section>

      <!-- Optimal Sell vs Open EV & Dual Verdicts -->
      <section class="panel" id="cl-ev-panel" hidden aria-labelledby="cl-ev-heading">
        <div class="panel-header">
          <div>
            <h3 class="panel-title" id="cl-ev-heading">Sell Case vs Open (Optimal Sell-or-Scrap)</h3>
            <div class="emp-rec-sub" id="cl-ev-source-note">Values each drop at the better of selling it on the Item Market or scrapping it.</div>
          </div>
          <span class="ga-badge" id="cl-scrap-price-badge">Scraps: —</span>
        </div>
        <div class="cl-ev-grid" id="cl-ev-grid"></div>
      </section>

      <!-- Visually Polished Case-by-Case Breakdown Cards -->
      <div class="cl-breakdowns-grid" id="cl-case-breakdowns"></div>

      <div class="ga-empty-state" id="cl-empty-prompt">
        <p>Click <strong>Check Live Market EV</strong> to see true Optimal Sell-or-Scrap values — or load a player above to unlock your animated <strong>Luck Card</strong> and inspect up to 1,000 past openings.</p>
      </div>

      <!-- Showcase Luck Card Modal (with live box toggles at the bottom) -->
      <div class="cl-modal-backdrop" id="cl-luck-modal" hidden role="dialog" aria-modal="true" aria-labelledby="cl-modal-title">
        <div class="cl-modal-card">
          <button type="button" class="cl-modal-close" id="btn-cl-modal-close" aria-label="Close luck card">×</button>
          <div class="cl-modal-header">
            <span class="cl-modal-eyebrow">WarEra Luck Report</span>
            <h2 class="cl-modal-title" id="cl-modal-title">Player Luck Card</h2>
          </div>

          <div class="cl-modal-gauge-wrap" id="cl-modal-gauge"></div>
          <div class="cl-modal-verdict" id="cl-modal-verdict-badge">Average</div>

          <div class="cl-modal-stats">
            <div class="cl-mstat">
              <span>Opened</span>
              <strong class="mono" id="cl-m-opened">0</strong>
            </div>
            <div class="cl-mstat">
              <span>Luck Multiplier</span>
              <strong class="mono" id="cl-m-mult">1.00×</strong>
            </div>
            <div class="cl-mstat">
              <span>Net Value vs Exp</span>
              <strong class="mono" id="cl-m-netcc">—</strong>
            </div>
            <div class="cl-mstat">
              <span>Z-Score</span>
              <strong class="mono" id="cl-m-z">0.00</strong>
            </div>
          </div>

          <div class="cl-modal-best" id="cl-modal-best">
            <span class="cl-modal-best-label">Best Pull</span>
            <strong id="cl-modal-best-name">—</strong>
            <span class="cl-modal-best-sub mono" id="cl-modal-best-sub">—</span>
          </div>

          <div class="cl-modal-toggles-wrap">
            <span class="cl-modal-toggles-label">Boxes counted in score</span>
            <div class="cl-case-toggles cl-modal-toggles" id="cl-modal-toggles" role="group" aria-label="Boxes counted in luck score">
              ${renderCaseTogglesHtml('cl-mchk')}
            </div>
          </div>
        </div>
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
    'True Sell-vs-Open EV (selling high-tier drops instead of scrapping everything) plus an interactive Luck Card modal with live box toggles.',
  homeCta: 'Inspect cases →',
  usesPlayerBar: true,
  supportsManualOverride: false,
  supportsDemoMode: false,
  supportsNotifications: false,
  suppressDefaultLoadBanner: true,
  emptyIdentifierMessage:
    'Enter a player username/ID above to open your Luck Card — or click Check Live Market EV below.',
  playerMetaHtml,
  templateHtml,

  create(host) {
    const els = {
      caseToggles: document.getElementById('cl-case-toggles'),
      modalToggles: document.getElementById('cl-modal-toggles'),
      pricingSelect: document.getElementById('cl-pricing-select'),
      marketBtn: document.getElementById('btn-cl-market'),
      openModalBtn: document.getElementById('btn-cl-open-modal'),
      openModalHeroBtn: document.getElementById('btn-cl-open-modal-hero'),
      closeModalBtn: document.getElementById('btn-cl-modal-close'),
      modal: document.getElementById('cl-luck-modal'),
      modalTitle: document.getElementById('cl-modal-title'),
      modalGauge: document.getElementById('cl-modal-gauge'),
      modalVerdictBadge: document.getElementById('cl-modal-verdict-badge'),
      mOpened: document.getElementById('cl-m-opened'),
      mMult: document.getElementById('cl-m-mult'),
      mNetCC: document.getElementById('cl-m-netcc'),
      mZ: document.getElementById('cl-m-z'),
      mBest: document.getElementById('cl-modal-best'),
      mBestName: document.getElementById('cl-modal-best-name'),
      mBestSub: document.getElementById('cl-modal-best-sub'),
      heroBanner: document.getElementById('cl-hero-banner'),
      heroGauge: document.getElementById('cl-hero-gauge'),
      heroEyebrow: document.getElementById('cl-hero-eyebrow'),
      heroTitle: document.getElementById('cl-hero-title'),
      heroSub: document.getElementById('cl-hero-sub'),
      heroOpened: document.getElementById('cl-hero-opened'),
      heroNetCC: document.getElementById('cl-hero-netcc'),
      heroBest: document.getElementById('cl-hero-best'),
      statusHint: document.getElementById('cl-status-hint'),
      metaOpened: document.getElementById('cl-meta-opened'),
      metaLuck: document.getElementById('cl-meta-luck'),
      evPanel: document.getElementById('cl-ev-panel'),
      evSourceNote: document.getElementById('cl-ev-source-note'),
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

    function syncAllToggleCheckboxes() {
      [els.caseToggles, els.modalToggles].forEach((container) => {
        if (!container) return;
        container.querySelectorAll('[data-cl-case]').forEach((chk) => {
          chk.checked = st.enabledCases.has(chk.dataset.clCase);
        });
      });
    }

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
      syncAllToggleCheckboxes();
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

    function setModalOpen(open) {
      if (!els.modal) return;
      els.modal.hidden = !open;
      document.body.classList.toggle('has-modal-open', open);
    }

    function updateModalContent(stats) {
      if (!st.data?.user || !stats) return;
      const ov = stats.overview;
      els.modalTitle.textContent = `${st.data.user.username}'s Luck Card`;
      els.modalGauge.innerHTML = buildGaugeSvg(
        176,
        ov.totalOpened > 0 ? ov.overallPercentile : 50,
        ov.overallColor,
        ov.totalOpened > 0 ? `${ov.overallPercentile.toFixed(0)}th` : '—',
        ov.totalOpened > 0 ? 'percentile' : 'no pulls'
      );
      els.modalVerdictBadge.textContent = ov.totalOpened > 0 ? ov.overallLabel : 'No openings yet';
      els.modalVerdictBadge.className = `cl-modal-verdict mkt-stab-pill ${ov.overallCls}`;
      els.mOpened.textContent = String(ov.totalOpened);
      els.mMult.textContent = ov.totalOpened > 0 ? `${ov.overallRatio.toFixed(2)}×` : '—';
      els.mNetCC.textContent =
        ov.tradableOpened > 0 ? fmtSigned(ov.netLuckCC, 1, ' cc') : ov.totalOpened > 0 ? fmtSigned(ov.netLuckScraps, 0, ' pts') : '—';
      els.mNetCC.className = `mono ${ov.overallZ >= 0 ? 'text-safe' : 'text-warn'}`;
      els.mZ.textContent = ov.totalOpened > 0 ? fmtSigned(ov.overallZ, 2) : '—';

      if (ov.bestPull) {
        els.mBest.className = `cl-modal-best is-${ov.bestPull.dropRarity}`;
        els.mBestName.textContent = formatDropName(ov.bestPull.dropCode);
        els.mBestSub.textContent = `${RARITY_LABELS[ov.bestPull.dropRarity] || ov.bestPull.dropRarity} · ${CASE_PROFILES[ov.bestPull.caseCode]?.shortName || ov.bestPull.caseCode}`;
      } else {
        els.mBest.className = 'cl-modal-best';
        els.mBestName.textContent = '—';
        els.mBestSub.textContent = 'Toggle boxes below or load a player';
      }
    }

    function renderAll() {
      const { escapeHtml, fmtNum } = host.ui;
      if (!st.data) return;
      if (els.emptyPrompt) els.emptyPrompt.hidden = true;

      const stats = computeCaseLuckStats(st.data.openings || [], {
        enabledCases: st.enabledCases,
        orderbooks: st.data.orderbooks || {},
        officialPrices: st.data.officialPrices || {},
        itemMarketByRarity: st.data.itemMarketByRarity || {},
        pricingMode: st.pricingMode,
      });

      const ov = stats.overview;
      const hasPlayer = Boolean(st.data.user);

      els.metaOpened.textContent = hasPlayer ? String(ov.totalOpened) : '—';
      els.metaLuck.textContent =
        hasPlayer && ov.totalOpened > 0 ? `${ov.overallLabel} (${ov.overallPercentile.toFixed(0)}th)` : '—';

      if (els.openModalBtn) els.openModalBtn.hidden = !hasPlayer;

      // Hero Luck Banner
      if (hasPlayer) {
        els.heroBanner.hidden = false;
        els.heroGauge.innerHTML = buildGaugeSvg(
          88,
          ov.totalOpened > 0 ? ov.overallPercentile : 50,
          ov.overallColor,
          ov.totalOpened > 0 ? `${ov.overallPercentile.toFixed(0)}th` : '—',
          'pct'
        );
        els.heroEyebrow.textContent = `${st.data.user.username} · ${stats.activeCodes.length} box ${stats.activeCodes.length === 1 ? 'type' : 'types'}`;
        els.heroTitle.textContent = ov.totalOpened > 0 ? ov.overallLabel : 'No case openings found';
        els.heroTitle.style.color = ov.overallColor;
        els.heroSub.textContent =
          ov.totalOpened > 0
            ? `${ov.overallRatio.toFixed(2)}× expected value · z=${fmtSigned(ov.overallZ, 2)}`
            : 'Add your Player API key in top-right if Public API hid history';
        els.heroOpened.textContent = String(ov.totalOpened);
        els.heroNetCC.textContent = ov.tradableOpened > 0 ? fmtSigned(ov.netLuckCC, 1, ' cc') : '—';
        els.heroNetCC.className = `mono ${ov.netLuckCC >= 0 ? 'text-safe' : 'text-warn'}`;
        els.heroBest.textContent = ov.bestPull ? formatDropName(ov.bestPull.dropCode) : '—';
        updateModalContent(stats);
      } else {
        els.heroBanner.hidden = true;
      }

      // Optimal EV & Dual Verdicts
      els.evPanel.hidden = false;
      els.scrapPriceBadge.textContent = `Scraps: ${ov.scrapUnitPrice > 0 ? `${fmtNum(ov.scrapUnitPrice, 4)} cc` : '—'}`;
      if (els.evSourceNote) {
        els.evSourceNote.textContent = st.data.isLiveItemMarket
          ? `Using live Item Market fresh-gear sales (n=${st.data.itemMarketSampleCount}) — choosing max(Sell Item, Scrap) per rarity.`
          : 'Using calibrated Item Market rarity premiums (add Player API key for live itemMarket sales) — choosing max(Sell Item, Scrap) per rarity.';
      }

      const apiWarnHtml =
        hasPlayer && ov.totalOpened === 0 && !host.api.getActiveApiKey()
          ? '<div class="emp-inv-note is-warn" style="grid-column:1 / -1; margin-bottom:4px;">Public API mode hides personal case-opening history (401). Add your Player API key in the top-right API menu to unlock your personal Luck Card &amp; luck-adjusted verdicts.</div>'
          : '';

      els.evGrid.innerHTML =
        apiWarnHtml +
        stats.activeCodes
          .map((code) => {
            const c = stats.byCase[code];
            const genSign = c.evDiffPct >= 0 ? '+' : '';
            const scrSign = c.scrapOnlyDiffPct >= 0 ? '+' : '';
            return `
              <div class="cl-ev-card is-accent-${c.accentRarity}">
                <div class="emp-company-head">
                  <span class="emp-company-name"><span class="emp-tier-dot is-${c.accentRarity}"></span> ${escapeHtml(c.name)}</span>
                  <span class="ga-badge mono">${c.count} opened</span>
                </div>
                ${
                  c.tradable
                    ? `<div class="cl-ev-strip">
                        <div class="cl-ev-stat">
                          <span>Sell Case</span>
                          <strong class="mono">${fmtNum(c.sellCasePrice, 2)} cc</strong>
                        </div>
                        <div class="cl-ev-stat is-highlight">
                          <span>Optimal Open EV</span>
                          <strong class="mono ${c.evDiffPct >= 0 ? 'text-safe' : ''}">${fmtNum(c.optimalOpenEV_CC, 2)} cc</strong>
                          <small class="mono ${c.evDiffPct >= 0 ? 'text-safe' : 'text-warn'}">${genSign}${fmtNum(c.evDiffPct, 1)}%</small>
                        </div>
                        <div class="cl-ev-stat">
                          <span>Scrap-All EV</span>
                          <strong class="mono">${fmtNum(c.scrapAllEV_CC, 2)} cc</strong>
                          <small class="mono">${scrSign}${fmtNum(c.scrapOnlyDiffPct, 1)}%</small>
                        </div>
                      </div>`
                    : `<div class="cl-ev-strip">
                        <div class="cl-ev-stat"><span>Container</span><strong>Untradable</strong></div>
                        <div class="cl-ev-stat is-highlight"><span>Avg Tier Pts</span><strong class="mono">${fmtNum(c.expectedScrapsPerCase, 1)}</strong></div>
                      </div>`
                }
                <div class="cl-strategy-line">Strategy: <strong>${escapeHtml(c.strategySummary)}</strong></div>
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

      // Visually Polished Case-by-Case Breakdown Cards
      els.breakdowns.innerHTML = stats.activeCodes
        .map((code) => {
          const c = stats.byCase[code];
          const hasOpenings = hasPlayer && c.count > 0;
          const notableHtml =
            hasOpenings && c.notablePulls.length > 0
              ? `<div class="cl-notable-row">
                  <span class="cl-notable-label">Best pulls:</span>
                  ${c.notablePulls
                    .map(
                      (p) => `<span class="ga-badge"><span class="emp-tier-dot is-${p.dropRarity}"></span>${escapeHtml(formatDropName(p.dropCode))}</span>`
                    )
                    .join('')}
                </div>`
              : '';

          return `
            <section class="panel cl-case-card is-accent-${c.accentRarity}">
              <div class="panel-header">
                <div>
                  <h3 class="panel-title"><span class="emp-tier-dot is-${c.accentRarity}"></span> ${escapeHtml(c.name)}</h3>
                  <div class="emp-rec-sub">${escapeHtml(c.rateNote)}${hasOpenings ? ` · ${c.count} opened` : ''}</div>
                </div>
                <div class="ga-badges">
                  ${
                    hasOpenings
                      ? `<span class="mkt-stab-pill ${c.luckCls}">${escapeHtml(c.luckLabel)} · ${c.percentile.toFixed(0)}th pct</span>
                         <span class="ga-badge mono">${c.luckRatio.toFixed(2)}×</span>`
                      : '<span class="ga-badge">Drop rates</span>'
                  }
                </div>
              </div>
              <div class="cl-rarity-bars">
                ${RARITY_ORDER.map((r) => {
                  const ratePct = (CASE_PROFILES[code].rates[r] || 0) * 100;
                  const act = hasOpenings ? c.actualByRarity[r] || 0 : 0;
                  const exp = hasOpenings ? c.expectedByRarity[r] || 0 : 0;
                  if (ratePct <= 0 && act === 0) return '';
                  const strat = c.perRarityStrategy[r];
                  const stratPill = c.tradable
                    ? strat.action === 'sell'
                      ? `<span class="cl-strat-pill is-sell" title="Sell fresh item (~${fmtNum(strat.marketCC, 1)} cc) vs scrap (~${fmtNum(strat.scrapCC, 1)} cc)">Sell +${fmtNum(strat.premiumPct, 0)}%</span>`
                      : `<span class="cl-strat-pill is-scrap" title="Scrap yield: ${strat.scraps} scraps (~${fmtNum(strat.scrapCC, 1)} cc)">Scrap</span>`
                    : '';
                  const diff = act - exp;
                  const diffCls = diff > 0.25 ? 'text-safe' : diff < -0.25 ? 'text-warn' : '';
                  const barW = hasOpenings
                    ? Math.min(100, (act / Math.max(1, c.count)) * 135)
                    : Math.min(100, ratePct * 1.35);
                  const markerLeft = Math.min(99, ratePct * 1.35);
                  return `
                    <div class="cl-rarity-row${c.tradable ? ' has-strat' : ''}">
                      <span class="cl-rarity-name"><span class="emp-tier-dot is-${r}"></span>${RARITY_LABELS[r]}</span>
                      <span class="mono cl-rarity-rate">${fmtNum(ratePct, ratePct < 1 ? 2 : 1)}%</span>
                      <div class="cl-bar-track">
                        <div class="cl-bar-fill is-${r}" style="width:${barW}%;"></div>
                        ${hasOpenings ? `<span class="cl-bar-marker" style="left:${markerLeft}%;" title="Expected ${fmtNum(ratePct, 2)}%"></span>` : ''}
                      </div>
                      ${stratPill}
                      <span class="mono cl-rarity-nums">${hasOpenings ? `<strong>${act}</strong> / ${fmtNum(exp, 1)} <span class="${diffCls}">(${fmtSigned(diff, 1)})</span>` : '—'}</span>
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
        if (els.statusHint) els.statusHint.textContent = `Optimal EV updated (${host.ui.fmtHHMM(market.fetchedAt)})`;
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

    function handleToggleChange(e) {
      const chk = e.target.closest('[data-cl-case]');
      if (!chk) return;
      const code = chk.dataset.clCase;
      if (chk.checked) st.enabledCases.add(code);
      else if (st.enabledCases.size > 1) st.enabledCases.delete(code);
      else chk.checked = true;
      syncAllToggleCheckboxes();
      savePrefs();
      renderAll();
    }

    if (els.marketBtn) els.marketBtn.addEventListener('click', checkMarketEV);
    if (els.openModalBtn) els.openModalBtn.addEventListener('click', () => setModalOpen(true));
    if (els.openModalHeroBtn) els.openModalHeroBtn.addEventListener('click', () => setModalOpen(true));
    if (els.closeModalBtn) els.closeModalBtn.addEventListener('click', () => setModalOpen(false));
    if (els.modal) {
      els.modal.addEventListener('click', (e) => {
        if (e.target === els.modal) setModalOpen(false);
      });
    }
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && els.modal && !els.modal.hidden) setModalOpen(false);
    });
    if (els.pricingSelect) {
      els.pricingSelect.addEventListener('change', () => {
        st.pricingMode = els.pricingSelect.value;
        savePrefs();
        renderAll();
      });
    }
    if (els.caseToggles) els.caseToggles.addEventListener('change', handleToggleChange);
    if (els.modalToggles) els.modalToggles.addEventListener('change', handleToggleChange);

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
        if (els.statusHint) els.statusHint.textContent = 'Loading case openings & Optimal EV…';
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
              : 'Live Optimal EV loaded — load a player above for your Luck Card';
          }
          if (data.user && data.openings.length > 0) {
            host.ui.showBanner(
              `Loaded ${data.openings.length} case openings for ${data.user.username}. Click ✨ Luck Card to view your showcase!`,
              'success'
            );
          }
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
