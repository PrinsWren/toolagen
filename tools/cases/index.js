/**
 * Toolagen — Case Analyser Tool Module
 *
 * - Scans FULL lifetime `openCase` history (with incremental localStorage cache)
 * - Official in-game rates + true Toolbox Production skill scoring
 * - Exact Multinomial Monte Carlo luck percentiles
 * - 1 sleek unified card per case type (EV + Dual Verdicts + Rarity Bars + Best Pulls)
 * - Showcase Luck Card modal with live box-type toggles at the bottom
 */
import { loadCaseMarketOnly, loadCaseLuckData } from './api.js?v=1.0.57-dev';
import {
  CASE_PROFILES,
  RARITY_ORDER,
  RARITY_LABELS,
  formatDropName,
  computeCaseLuckStats,
} from './engine.js?v=1.0.57-dev';

const STORAGE_KEY = 'toolagen_case_luck_prefs_v2';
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
      <circle class="cl-gauge-track" cx="64" cy="64" r="52" style="stroke-width:8" />
      <circle
        class="cl-gauge-fill"
        cx="64" cy="64" r="52"
        style="stroke:${color}; stroke-width:8; stroke-dasharray:${GAUGE_CIRC.toFixed(1)}; stroke-dashoffset:${offset.toFixed(1)};"
      />
      <text x="64" y="60" text-anchor="middle" class="cl-gauge-val">${label}</text>
      <text x="64" y="79" text-anchor="middle" class="cl-gauge-sub">${sub}</text>
    </svg>
  `;
}

const templateHtml = `
      <section class="panel cl-master-panel" aria-label="Case Analyser overview and controls">
        <!-- Hero Luck Summary Overview (TOP) -->
        <div class="cl-hero-banner" id="cl-hero-banner" hidden aria-label="Overall case luck overview">
          <div class="cl-hero-left">
            <div class="cl-hero-gauge-box" id="cl-hero-gauge"></div>
            <div class="cl-hero-copy">
              <div class="cl-hero-eyebrow" id="cl-hero-eyebrow">Overall Case Luck</div>
              <div class="cl-hero-title-row">
                <div class="cl-hero-title" id="cl-hero-title">—</div>
                <span class="cl-hero-sub mono" id="cl-hero-sub">—</span>
              </div>
              <div class="cl-luck-meter-wrap" aria-hidden="true">
                <div class="cl-luck-meter">
                  <span class="cl-luck-meter-pin" id="cl-hero-meter-pin" style="left:50%"></span>
                </div>
                <div class="cl-luck-ticks mono">
                  <span>0th · Unlucky</span>
                  <span>50th · Avg</span>
                  <span>100th · Blessed</span>
                </div>
              </div>
            </div>
          </div>
          <div class="cl-hero-right">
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
            </div>
            <button type="button" class="btn btn-primary cl-hero-cta" id="btn-cl-open-modal-hero">✨ Luck Card</button>
          </div>
        </div>

        <!-- Unified Controls Strip (BELOW inside the same card) -->
        <div class="cl-controls-strip">
          <div class="cl-joined-bar">
            <div class="cl-case-toggles" id="cl-case-toggles" role="group" aria-label="Boxes counted in overall luck score">
              <span class="cl-toggles-caption">Score:</span>
              ${renderCaseTogglesHtml('cl-chk')}
            </div>

            <div class="cl-joined-right">
              <label class="cl-pricing-inline" for="cl-pricing-select">
                <span>Pricing</span>
                <select id="cl-pricing-select" class="ga-select">
                  <option value="instant" selected>Instant (Bid / Ask)</option>
                  <option value="limit">Limit (Ask / Bid)</option>
                  <option value="official">Official Avg</option>
                </select>
              </label>
              <button type="button" class="btn btn-ghost" id="btn-cl-resync" hidden title="Re-scan full lifetime case history from scratch">↻ Re-sync</button>
              <button type="button" class="btn btn-primary" id="btn-cl-market">Refresh Market EV</button>
            </div>
          </div>
          <div class="cl-status-line mono" id="cl-status-hint">Check live EV or load a player from the top bar for your full lifetime Luck Card</div>
        </div>
      </section>

      <div class="emp-inv-note is-warn" id="cl-api-warn" hidden></div>

      <!-- Unified, Clean Single Card Per Case Type -->
      <div class="cl-unified-grid" id="cl-case-breakdowns"></div>

      <div class="ga-empty-state" id="cl-empty-prompt">
        <p>Click <strong>Refresh Market EV</strong> to see Optimal Sell-or-Scrap values — or load a player from the top bar to scan your <strong>full lifetime case history</strong> and unlock your Luck Card.</p>
      </div>

      <!-- Showcase Luck Card Modal (with live box toggles at the bottom) -->
      <div class="cl-modal-backdrop" id="cl-luck-modal" hidden role="dialog" aria-modal="true" aria-labelledby="cl-modal-title">
        <div class="cl-modal-card">
          <button type="button" class="cl-modal-close" id="btn-cl-modal-close" aria-label="Close luck card">×</button>
          <div class="cl-modal-header">
            <span class="cl-modal-eyebrow">WarEra Lifetime Luck Report</span>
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
            <span class="cl-modal-method-note">Full lifetime history · Official rates · Exact Monte Carlo · Optimal Sell/Scrap</span>
          </div>
        </div>
      </div>
`;

export default {
  id: 'cases',
  name: 'Case Analyser',
  shortName: 'Case Analyser',
  pageTitle: 'Toolagen — Case Analyser',
  category: 'eco',
  homeTag: 'Luck & Case EV',
  description:
    'Full lifetime luck inspector with exact multinomial percentiles, Optimal Sell-or-Scrap EV, and an interactive Luck Card modal.',
  homeCta: 'Inspect cases →',
  usesPlayerBar: true,
  supportsManualOverride: false,
  supportsDemoMode: false,
  supportsNotifications: false,
  suppressDefaultLoadBanner: true,
  emptyIdentifierMessage:
    'Enter a player username/ID above to open your Luck Card — or click Refresh Market EV below.',
  playerMetaHtml,
  templateHtml,

  create(host) {
    const els = {
      caseToggles: document.getElementById('cl-case-toggles'),
      modalToggles: document.getElementById('cl-modal-toggles'),
      pricingSelect: document.getElementById('cl-pricing-select'),
      marketBtn: document.getElementById('btn-cl-market'),
      resyncBtn: document.getElementById('btn-cl-resync'),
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
      heroMeterPin: document.getElementById('cl-hero-meter-pin'),
      heroEyebrow: document.getElementById('cl-hero-eyebrow'),
      heroTitle: document.getElementById('cl-hero-title'),
      heroSub: document.getElementById('cl-hero-sub'),
      heroOpened: document.getElementById('cl-hero-opened'),
      heroNetCC: document.getElementById('cl-hero-netcc'),
      heroBest: document.getElementById('cl-hero-best'),
      apiWarn: document.getElementById('cl-api-warn'),
      statusHint: document.getElementById('cl-status-hint'),
      metaOpened: document.getElementById('cl-meta-opened'),
      metaLuck: document.getElementById('cl-meta-luck'),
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
        ov.totalOpened > 0 ? 'exact pct' : 'no pulls'
      );
      els.modalVerdictBadge.textContent = ov.totalOpened > 0 ? ov.overallLabel : 'No openings yet';
      els.modalVerdictBadge.className = `cl-modal-verdict mkt-stab-pill ${ov.overallCls}`;
      els.mOpened.textContent = ov.totalOpened.toLocaleString();
      els.mMult.textContent = ov.totalOpened > 0 ? `${ov.overallRatio.toFixed(2)}×` : '—';
      const shownNetVal = ov.hasCCNet ? ov.netLuckCC : ov.netLuckScraps;
      els.mNetCC.textContent = ov.hasCCNet
        ? fmtSigned(ov.netLuckCC, 1, ' cc')
        : ov.totalOpened > 0
          ? fmtSigned(ov.netLuckScraps, 0, ' pts')
          : '—';
      els.mNetCC.className = `mono ${shownNetVal >= 0 ? 'text-safe' : 'text-warn'}`;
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

      const input = st.data.countsByCase
        ? {
            countsByCase: st.data.countsByCase,
            notablePulls: st.data.notablePulls || {},
            toolboxProdSum: st.data.toolboxProdSum ?? null,
            woodenCCSum: st.data.woodenCCSum ?? null,
          }
        : st.data.openings || [];

      const stats = computeCaseLuckStats(input, {
        enabledCases: st.enabledCases,
        orderbooks: st.data.orderbooks || {},
        officialPrices: st.data.officialPrices || {},
        itemMarketByRarity: st.data.itemMarketByRarity || {},
        itemMarketByCode: st.data.itemMarketByCode || {},
        weaponChancePct: st.data.weaponChancePct ?? 30,
        pricingMode: st.pricingMode,
        toolboxProdSum: st.data.toolboxProdSum ?? null,
        woodenCCSum: st.data.woodenCCSum ?? null,
      });

      const ov = stats.overview;
      const hasPlayer = Boolean(st.data.user);

      els.metaOpened.textContent = hasPlayer ? ov.totalOpened.toLocaleString() : '—';
      els.metaLuck.textContent =
        hasPlayer && ov.totalOpened > 0 ? `${ov.overallLabel} (${ov.overallPercentile.toFixed(0)}th)` : '—';

      if (els.resyncBtn) els.resyncBtn.hidden = !hasPlayer;

      // Hero Luck Banner
      if (hasPlayer) {
        els.heroBanner.hidden = false;
        els.heroGauge.innerHTML = buildGaugeSvg(
          80,
          ov.totalOpened > 0 ? ov.overallPercentile : 50,
          ov.overallColor,
          ov.totalOpened > 0 ? `${ov.overallPercentile.toFixed(0)}th` : '—',
          'PCT'
        );
        if (els.heroMeterPin) {
          const pinPct = ov.totalOpened > 0 ? Math.max(2, Math.min(98, ov.overallPercentile)) : 50;
          els.heroMeterPin.style.left = `${pinPct.toFixed(1)}%`;
          els.heroMeterPin.style.background = ov.overallColor;
        }
        const partialNote = st.data.reachedHistoryEnd === false ? ' · partial' : '';
        els.heroEyebrow.textContent = `${st.data.user.username} · ${stats.activeCodes.length} box ${stats.activeCodes.length === 1 ? 'type' : 'types'}${partialNote}`;
        els.heroTitle.textContent = ov.totalOpened > 0 ? ov.overallLabel : 'No case openings found';
        els.heroTitle.style.color = ov.overallColor;
        els.heroSub.textContent =
          ov.totalOpened > 0
            ? `${ov.overallRatio.toFixed(2)}× expected · z ${fmtSigned(ov.overallZ, 2)}`
            : 'Add your Player API key in top-right if Public API hid history';
        els.heroOpened.textContent = ov.totalOpened.toLocaleString();
        els.heroNetCC.textContent = ov.hasCCNet
          ? fmtSigned(ov.netLuckCC, 1, ' cc')
          : ov.totalOpened > 0
            ? fmtSigned(ov.netLuckScraps, 0, ' pts')
            : '—';
        const heroVal = ov.hasCCNet ? ov.netLuckCC : ov.netLuckScraps;
        els.heroNetCC.className = `mono ${heroVal >= 0 ? 'text-safe' : 'text-warn'}`;
        els.heroBest.textContent = ov.bestPull ? formatDropName(ov.bestPull.dropCode) : '—';
        updateModalContent(stats);
      } else {
        els.heroBanner.hidden = true;
      }

      if (els.apiWarn) {
        if (hasPlayer && ov.totalOpened === 0 && !host.api.getActiveApiKey()) {
          els.apiWarn.textContent =
            'Public API mode hides personal case-opening history. Add your Player API key in the top-right API menu to unlock your lifetime Luck Card.';
          els.apiWarn.hidden = false;
        } else {
          els.apiWarn.hidden = true;
        }
      }

      // ALWAYS show all 4 individual cards — checkboxes only change the overall luck score
      els.breakdowns.innerHTML = Object.keys(CASE_PROFILES)
        .map((code) => {
          const c = stats.byCase[code];
          const hasOpenings = hasPlayer && c.count > 0;
          const genSign = c.evDiffPct >= 0 ? '+' : '';

          const openIsBetter = c.sellCasePrice > 0 && c.optimalOpenEV_CC > c.sellCasePrice;
          const sellIsBetter = c.sellCasePrice > 0 && c.optimalOpenEV_CC < c.sellCasePrice;
          const evHeaderHtml = c.tradable
            ? `<div class="cl-u-ev-row">
                <div class="cl-u-ev-stat${sellIsBetter ? ' is-highlight' : ''}">
                  <span>Sell Case</span>
                  <strong class="mono${sellIsBetter ? ' text-safe' : ''}">${fmtNum(c.sellCasePrice, 2)} cc</strong>
                </div>
                <div class="cl-u-ev-stat${openIsBetter ? ' is-highlight' : ''}">
                  <span>Open (Optimal)</span>
                  <strong class="mono ${openIsBetter ? 'text-safe' : ''}">${fmtNum(c.optimalOpenEV_CC, 2)} cc <small class="mono ${c.evDiffPct >= 0 ? 'text-safe' : 'text-warn'}">${genSign}${fmtNum(c.evDiffPct, 1)}%</small></strong>
                </div>
              </div>
              <div class="cl-u-meta-line">
                <span>${escapeHtml(c.strategySummary)}</span>
                <span class="mono">Scrap-only: ${fmtNum(c.scrapAllEV_CC, 2)} cc</span>
              </div>`
            : c.kind === 'resource'
              ? `<div class="cl-u-meta-line">
                  <span>Untradable resource crate · keep or sell drops</span>
                  <span class="mono">${hasOpenings && c.actualWoodenCC > 0 ? `${fmtNum(c.actualWoodenCC / c.count, 2)} vs ${fmtNum(c.expectedResourceEV_CC, 2)} cc/box` : `Avg ${fmtNum(c.expectedResourceEV_CC, 2)} cc/box`}</span>
                </div>`
              : `<div class="cl-u-meta-line">
                  <span>Untradable tool crate · keep best, salvage spares</span>
                  <span class="mono">${hasOpenings ? `${fmtNum(c.actualProd / c.count, 1)} vs ${fmtNum(c.expectedProdPerBox, 1)} avg prod` : `Avg ${fmtNum(c.expectedProdPerBox, 1)} prod/box`}</span>
                </div>`;

          const generalNote = c.tradable
            ? c.sellCasePrice > 0 && c.scrapUnitPrice > 0
              ? `${genSign}${fmtNum(c.evDiffPct, 1)}% EV`
              : 'Live prices unavailable'
            : 'Untradable';

          const verdictStripHtml = `<div class="cl-u-verdicts">
            <div class="cl-u-verdict">
              <span class="cl-verdict-k">General</span>
              <span class="mkt-stab-pill ${c.generalCls}">${escapeHtml(c.generalVerdict)}</span>
              <span class="cl-verdict-note mono">${escapeHtml(generalNote)}</span>
            </div>
            <div class="cl-u-verdict">
              <span class="cl-verdict-k">Your Luck</span>
              <span class="mkt-stab-pill ${c.luckVerdictCls}">${escapeHtml(c.luckVerdict)}</span>
              <span class="cl-verdict-note mono">${escapeHtml(c.luckVerdictNote)}</span>
            </div>
          </div>`;

          const notableHtml =
            hasOpenings && c.notablePulls.length > 0
              ? `<div class="cl-notable-row">
                  <span class="cl-notable-label">Best pulls:</span>
                  ${c.notablePulls
                    .slice(0, 5)
                    .map(
                      (p) =>
                        `<span class="ga-badge"><span class="emp-tier-dot is-${p.dropRarity}"></span>${escapeHtml(formatDropName(p.dropCode))}${p.quantity > 1 ? ` ×${p.quantity}` : ''}</span>`
                    )
                    .join('')}
                </div>`
              : '';

          return `
            <section class="panel cl-unified-card is-accent-${c.accentRarity}">
              <div class="cl-u-head">
                <div class="cl-u-title-wrap">
                  <h3 class="panel-title"><span class="emp-tier-dot is-${c.accentRarity}"></span> ${escapeHtml(c.shortName)}</h3>
                  <span class="cl-u-sub mono">${hasOpenings ? `${c.count.toLocaleString()} opened` : escapeHtml(c.rateNote)}</span>
                </div>
                ${
                  hasOpenings
                    ? `<span class="mkt-stab-pill ${c.luckCls}">${escapeHtml(c.luckLabel)} · ${c.percentile.toFixed(0)}th pct</span>`
                    : `<span class="ga-badge">${c.tradable ? `${fmtNum(ov.scrapUnitPrice, 3)} cc/scrap` : 'Drop rates'}</span>`
                }
              </div>

              ${evHeaderHtml}
              ${verdictStripHtml}

              <div class="cl-rarity-bars">
                ${RARITY_ORDER.map((r) => {
                  const ratePct = (CASE_PROFILES[code].rates[r] || 0) * 100;
                  const act = hasOpenings ? c.actualByRarity[r] || 0 : 0;
                  const exp = hasOpenings ? c.expectedByRarity[r] || 0 : 0;
                  if (ratePct <= 0 && act === 0) return '';
                  const strat = c.perRarityStrategy[r];
                  const stratPill = c.tradable
                    ? strat.action === 'sell'
                      ? `<span class="cl-strat-pill is-sell" title="Sell (~${fmtNum(strat.marketCC, 1)} cc) vs scrap (~${fmtNum(strat.scrapCC, 1)} cc)">Sell</span>`
                      : `<span class="cl-strat-pill is-scrap" title="Scrap: ${strat.scraps} scraps (~${fmtNum(strat.scrapCC, 1)} cc)">Scrap</span>`
                    : '';
                  const diff = act - exp;
                  const diffCls = diff > 0.25 ? 'text-safe' : diff < -0.25 ? 'text-warn' : '';
                  const actPct = hasOpenings ? (act / Math.max(1, c.count)) * 100 : ratePct;
                  const barW = Math.min(100, actPct * 1.35);
                  const markerLeft = Math.min(99, ratePct * 1.35);
                  return `
                    <div class="cl-rarity-row${c.tradable ? ' has-strat' : ''} cl-u-rarity-row">
                      <span class="cl-rarity-name"><span class="emp-tier-dot is-${r}"></span>${RARITY_LABELS[r]}</span>
                      <div class="cl-bar-track">
                        <div class="cl-bar-fill is-${r}" style="width:${barW}%;"></div>
                        ${hasOpenings ? `<span class="cl-bar-marker" style="left:${markerLeft}%;" title="Expected ${fmtNum(ratePct, ratePct < 1 ? 2 : 1)}%"></span>` : ''}
                      </div>
                      ${stratPill}
                      <span class="mono cl-rarity-nums">${hasOpenings ? `<strong>${act.toLocaleString()}</strong> <span class="${diffCls}">(${fmtSigned(diff, diff === Math.round(diff) ? 0 : 1)})</span>` : `${fmtNum(ratePct, ratePct < 1 ? 2 : 1)}%`}</span>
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
        els.marketBtn.textContent = 'Refreshing…';
      }
      try {
        const market = await loadCaseMarketOnly(host.api.getActiveApiKey(), { force: true });
        st.data = {
          ...(st.data || { user: null, countsByCase: null, notablePulls: null, reachedHistoryEnd: true }),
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
          els.marketBtn.textContent = 'Refresh Market EV';
        }
      }
    }

    async function loadPlayerHistory({ identifier = '', apiKey = '', fallbackUserId = '', forceFullResync = false } = {}) {
      if (st.loading) return;
      st.loading = true;
      if (els.resyncBtn) els.resyncBtn.disabled = true;
      if (els.statusHint) {
        els.statusHint.textContent = forceFullResync
          ? 'Re-scanning full lifetime history…'
          : 'Loading full lifetime case history…';
      }
      try {
        const data = await loadCaseLuckData(apiKey, {
          playerIdentifier: identifier,
          fallbackUserId,
          forceFullResync,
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
          if (data.user) {
            const syncLabel = data.usedCache
              ? data.newSyncedCount > 0
                ? `+${data.newSyncedCount} synced`
                : 'cached'
              : data.reachedHistoryEnd
                ? 'full lifetime'
                : 'partial';
            els.statusHint.textContent = `${data.user.username}: ${data.totalOpenings.toLocaleString()} cases (${syncLabel})`;
          } else {
            els.statusHint.textContent = 'Live EV loaded — load a player above for your Luck Card';
          }
        }
        if (data.user && data.totalOpenings > 0 && !data.usedCache) {
          host.ui.showBanner(
            `Scanned ${data.totalOpenings.toLocaleString()} lifetime case openings for ${data.user.username}!`,
            'success'
          );
        }
      } catch (err) {
        host.ui.showBanner(err?.message || 'Failed to load Case Analyser data.', 'error');
      } finally {
        st.loading = false;
        if (els.resyncBtn) els.resyncBtn.disabled = false;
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
    if (els.resyncBtn) {
      els.resyncBtn.addEventListener('click', () => {
        if (!st.loadedUserId) return;
        loadPlayerHistory({
          identifier: st.loadedUserId,
          apiKey: host.api.getActiveApiKey(),
          forceFullResync: true,
        });
      });
    }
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
        await loadPlayerHistory({
          identifier,
          apiKey,
          fallbackUserId:
            opts.forcedIdentifier !== undefined && host.state.mode === 'live' ? host.state.player.userId : '',
        });
      },
      onApiKeyVerified({ isInitialRestore, isActiveTool }) {
        if (!isInitialRestore && isActiveTool && !st.loading) {
          if (host.state.mode === 'live' && host.state.player.userId) {
            loadPlayerHistory({ identifier: host.state.player.userId, apiKey: host.api.getActiveApiKey() });
          } else {
            checkMarketEV();
          }
        }
      },
      isBusy() {
        return st.loading;
      },
    };
  },
};
