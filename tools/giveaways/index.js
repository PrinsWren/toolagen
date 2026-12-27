/**
 * Toolagen — Giveaway Finder Tool Module
 */

import { scanArticlesForGiveaways } from './api.js?v=1.0.84-dev';

const STORAGE_KEY_JOINED = 'warera_tools_joined_giveaways_v1';

const templateHtml = `
      <section class="panel" aria-labelledby="ga-heading">
        <div class="panel-header">
          <div>
            <h2 class="panel-title" id="ga-heading">Giveaway Finder</h2>
          </div>
          <div class="player-actions">
            <button type="button" class="btn btn-ghost" id="btn-ga-clear-joined" hidden>Clear Joined (<span id="ga-joined-count">0</span>)</button>
            <button type="button" class="btn btn-primary" id="btn-scan-giveaways">Scan</button>
          </div>
        </div>

        <div class="ga-filters-grid">
          <div class="field">
            <label for="ga-age-select"><span>Article Age</span></label>
            <select id="ga-age-select" class="ga-select">
              <option value="6">Last 6 hours</option>
              <option value="12">Last 12 hours</option>
              <option value="24" selected>Last 24 hours</option>
              <option value="48">Last 48 hours</option>
              <option value="72">Last 3 days</option>
              <option value="168">Last 7 days</option>
            </select>
          </div>

          <div class="field">
            <label for="ga-category-select"><span>Category / Tag</span></label>
            <select id="ga-category-select" class="ga-select">
              <option value="">All categories</option>
              <option value="entertainment">Entertainment</option>
              <option value="news">News</option>
              <option value="economy">Economy</option>
              <option value="politics">Politics</option>
              <option value="military">Military</option>
              <option value="guide">Guide</option>
              <option value="stats">Stats</option>
              <option value="begging">Begging</option>
              <option value="other">Other</option>
            </select>
          </div>

          <div class="field">
            <label for="ga-lang-select"><span>Language</span></label>
            <select id="ga-lang-select" class="ga-select">
              <option value="">All languages</option>
              <option value="en">English (en)</option>
              <option value="fr">French (fr)</option>
              <option value="es">Spanish (es)</option>
              <option value="de">German (de)</option>
              <option value="pt">Portuguese (pt)</option>
              <option value="pl">Polish (pl)</option>
              <option value="tr">Turkish (tr)</option>
              <option value="ru">Russian (ru)</option>
              <option value="ar">Arabic (ar)</option>
              <option value="id">Indonesian (id)</option>
              <option value="zh">Chinese (zh)</option>
              <option value="ja">Japanese (ja)</option>
            </select>
          </div>

          <div class="field">
            <label for="ga-search-input"><span>Filter Results</span></label>
            <div class="input-wrap">
              <input id="ga-search-input" type="text" placeholder="Title, author, keyword…" spellcheck="false" autocomplete="off" />
            </div>
          </div>
        </div>

        <div class="ga-toggles-row">
          <label class="checkbox-label">
            <input type="checkbox" id="ga-chk-keywords" />
            <span>Include text-only &ldquo;giveaway&rdquo; mentions</span>
          </label>
          <label class="checkbox-label">
            <input type="checkbox" id="ga-chk-hide-joined" checked />
            <span>Hide marked as joined</span>
          </label>
          <label class="checkbox-label">
            <input type="checkbox" id="ga-chk-positive" />
            <span>Positive score only</span>
          </label>
        </div>

        <div class="status-banner" id="ga-status-banner" hidden role="status" aria-live="polite"></div>
      </section>

      <section class="ga-results-section" aria-label="Giveaway scan results">
        <div class="ga-results-meta" id="ga-results-meta" hidden>
          <span id="ga-results-summary">0 giveaways</span>
          <span class="ga-api-hint">Joined marks are saved locally</span>
        </div>
        <div class="ga-results-list" id="ga-results-list">
          <div class="ga-empty-state">
            <p>Click <strong>Scan</strong> to check recent articles for giveaways.</p>
          </div>
        </div>
      </section>
`;

export default {
  id: 'giveaways',
  name: 'Giveaway Finder',
  shortName: 'Giveaways',
  pageTitle: 'Toolagen — Giveaway Finder',
  category: 'eco',
  homeTag: 'Article Scanner',
  description: "Scan recent WarEra articles for embedded giveaways, filter by age or category, and track what you've joined.",
  homeCta: 'Open finder →',
  usesPlayerBar: false,
  supportsManualOverride: false,
  supportsNotifications: false,
  templateHtml,

  create(host) {
    const els = {
      ageSelect: document.getElementById('ga-age-select'),
      categorySelect: document.getElementById('ga-category-select'),
      langSelect: document.getElementById('ga-lang-select'),
      searchInput: document.getElementById('ga-search-input'),
      chkKeywords: document.getElementById('ga-chk-keywords'),
      chkHideJoined: document.getElementById('ga-chk-hide-joined'),
      chkPositive: document.getElementById('ga-chk-positive'),
      scanBtn: document.getElementById('btn-scan-giveaways'),
      clearJoinedBtn: document.getElementById('btn-ga-clear-joined'),
      joinedCount: document.getElementById('ga-joined-count'),
      statusBanner: document.getElementById('ga-status-banner'),
      resultsMeta: document.getElementById('ga-results-meta'),
      resultsSummary: document.getElementById('ga-results-summary'),
      resultsList: document.getElementById('ga-results-list'),
    };

    const giveawayState = {
      items: [],
      hasScanned: false,
      scanning: false,
      joinedKeys: new Set(),
    };

    function giveawayItemKey(item) {
      return item.giveawayIds && item.giveawayIds.length > 0
        ? `ga:${item.giveawayIds.join(',')}`
        : `art:${item.articleId}`;
    }

    function loadJoinedGiveaways() {
      try {
        const raw = JSON.parse(localStorage.getItem(STORAGE_KEY_JOINED) || '[]');
        if (Array.isArray(raw)) {
          giveawayState.joinedKeys = new Set(raw.map((k) => String(k)));
        }
      } catch (_) {
        giveawayState.joinedKeys = new Set();
      }
    }

    function saveJoinedGiveaways() {
      try {
        const capped = Array.from(giveawayState.joinedKeys).slice(-300);
        giveawayState.joinedKeys = new Set(capped);
        localStorage.setItem(STORAGE_KEY_JOINED, JSON.stringify(capped));
      } catch (_) {}
    }

    function showGaStatus(message, type = 'info') {
      els.statusBanner.textContent = message;
      els.statusBanner.className = `status-banner is-${type}`;
      els.statusBanner.hidden = false;
    }

    function renderGiveawayResults() {
      const joinedCount = giveawayState.joinedKeys.size;
      els.joinedCount.textContent = String(joinedCount);
      els.clearJoinedBtn.hidden = joinedCount === 0;

      if (!giveawayState.hasScanned) return;

      const includeKeywords = els.chkKeywords.checked;
      const hideJoined = els.chkHideJoined.checked;
      const query = (els.searchInput.value || '').trim().toLowerCase();
      const { escapeHtml, fmtRelativeAge } = host.ui;

      let hiddenJoinedCount = 0;
      const visible = giveawayState.items.filter((item) => {
        if (!includeKeywords && !item.hasEmbeddedGiveaway) return false;
        const key = giveawayItemKey(item);
        const isJoined = giveawayState.joinedKeys.has(key);
        if (hideJoined && isJoined) {
          hiddenJoinedCount += 1;
          return false;
        }
        if (query) {
          const hay = `${item.title} ${item.authorName} ${item.category} ${item.language} ${item.snippet}`.toLowerCase();
          if (!hay.includes(query)) return false;
        }
        return true;
      });

      els.resultsMeta.hidden = false;
      const hiddenNote = hiddenJoinedCount > 0 ? ` (${hiddenJoinedCount} joined hidden)` : '';
      els.resultsSummary.textContent = `Showing ${visible.length} ${visible.length === 1 ? 'giveaway' : 'giveaways'}${hiddenNote}`;

      if (visible.length === 0) {
        els.resultsList.innerHTML = `
          <div class="ga-empty-state">
            <p>${
              hiddenJoinedCount > 0
                ? 'All matching giveaways in this window are marked as joined. Uncheck <strong>Hide marked as joined</strong> to view them.'
                : 'No giveaways matched your current filters. Try widening the age window or enabling text-only mentions.'
            }</p>
          </div>
        `;
        return;
      }

      els.resultsList.innerHTML = visible
        .map((item) => {
          const key = giveawayItemKey(item);
          const isJoined = giveawayState.joinedKeys.has(key);
          const safeTitle = escapeHtml(item.title);
          const safeSnippet = escapeHtml(item.snippet || 'No text preview.');
          const safeAuthor = escapeHtml(item.authorName || item.authorId || 'Unknown author');
          const safeCat = escapeHtml(item.category || 'other');
          const safeLang = item.language ? escapeHtml(item.language.toUpperCase()) : '';
          const exactDate = new Date(item.publishedAtMs).toLocaleString();
          const relAge = fmtRelativeAge(item.publishedAtMs);

          const typeBadge = item.hasEmbeddedGiveaway
            ? `<span class="ga-badge is-embedded">Embedded Giveaway${item.giveawayIds.length > 1 ? ` ×${item.giveawayIds.length}` : ''}</span>`
            : '<span class="ga-badge is-keyword">Keyword Mention</span>';

          return `
            <article class="ga-card${isJoined ? ' is-joined' : ''}">
              <div class="ga-card-top">
                <div class="ga-badges">
                  ${typeBadge}
                  <span class="ga-badge">${safeCat}</span>
                  ${safeLang ? `<span class="ga-badge">${safeLang}</span>` : ''}
                </div>
                <span class="ga-time mono" title="${escapeHtml(exactDate)}">${relAge}</span>
              </div>
              <h3 class="ga-title">
                <a href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">${safeTitle}</a>
              </h3>
              <p class="ga-snippet">${safeSnippet}</p>
              <div class="ga-card-footer">
                <div class="ga-meta-stats">
                  <span>By <strong>${safeAuthor}</strong></span>
                  <span class="mono">♥ ${item.stats.likes} · 💬 ${item.stats.comments} · 👁 ${item.stats.views}</span>
                </div>
                <div class="ga-card-actions">
                  <a class="btn btn-primary ga-open-link" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">Open in WarEra ↗</a>
                  <button type="button" class="btn btn-ghost ga-join-btn${isJoined ? ' is-joined' : ''}" data-ga-key="${escapeHtml(key)}">${isJoined ? 'Joined ✓' : 'Mark Joined'}</button>
                </div>
              </div>
            </article>
          `;
        })
        .join('');
    }

    async function handleScanGiveaways() {
      if (giveawayState.scanning) return;
      giveawayState.scanning = true;
      els.scanBtn.disabled = true;
      els.scanBtn.textContent = 'Scanning…';

      const maxAgeHours = Number(els.ageSelect.value) || 24;
      const cat = els.categorySelect.value;
      const lang = els.langSelect.value;
      const positiveScoreOnly = els.chkPositive.checked;

      showGaStatus('Scanning recent WarEra articles…', 'info');

      try {
        const res = await scanArticlesForGiveaways(
          {
            maxAgeHours,
            categories: cat ? [cat] : [],
            languages: lang ? [lang] : [],
            positiveScoreOnly,
            maxPages: maxAgeHours >= 72 ? 12 : 8,
            onProgress({ page, scanned, found }) {
              showGaStatus(`Scanning page ${page}… ${scanned} articles checked, ${found} matches so far.`, 'info');
              host.ui.updateApiCounter();
            },
          },
          host.api.getActiveApiKey()
        );

        giveawayState.items = res.items;
        giveawayState.hasScanned = true;
        host.ui.updateApiCounter();

        const embeddedCount = res.items.filter((i) => i.hasEmbeddedGiveaway).length;
        const keywordOnlyCount = res.items.length - embeddedCount;
        const cutoffNote = res.hitPageCap ? ' (hit page cap)' : '';
        showGaStatus(
          `Scanned ${res.scannedCount} articles across ${res.pagesFetched} ${res.pagesFetched === 1 ? 'page' : 'pages'}${cutoffNote} — found ${embeddedCount} embedded ${embeddedCount === 1 ? 'giveaway' : 'giveaways'}${keywordOnlyCount > 0 ? ` + ${keywordOnlyCount} text mentions` : ''}.`,
          'ok'
        );
        renderGiveawayResults();
      } catch (err) {
        showGaStatus(err.message || 'Failed to scan WarEra articles.', 'error');
      } finally {
        giveawayState.scanning = false;
        els.scanBtn.disabled = false;
        els.scanBtn.textContent = 'Scan';
      }
    }

    els.scanBtn.addEventListener('click', handleScanGiveaways);
    els.searchInput.addEventListener('input', renderGiveawayResults);
    els.chkKeywords.addEventListener('change', renderGiveawayResults);
    els.chkHideJoined.addEventListener('change', renderGiveawayResults);
    const markFiltersDirty = () => {
      if (giveawayState.hasScanned) {
        showGaStatus('Search filters changed — click Scan to refresh results.', 'info');
      }
    };
    if (els.ageSelect) els.ageSelect.addEventListener('change', markFiltersDirty);
    if (els.categorySelect) els.categorySelect.addEventListener('change', markFiltersDirty);
    if (els.langSelect) els.langSelect.addEventListener('change', markFiltersDirty);
    if (els.chkPositive) els.chkPositive.addEventListener('change', markFiltersDirty);

    els.clearJoinedBtn.addEventListener('click', () => {
      giveawayState.joinedKeys.clear();
      saveJoinedGiveaways();
      renderGiveawayResults();
    });

    els.resultsList.addEventListener('click', (e) => {
      const joinBtn = e.target.closest('.ga-join-btn');
      if (!joinBtn) return;
      const key = joinBtn.dataset.gaKey;
      if (!key) return;
      if (giveawayState.joinedKeys.has(key)) {
        giveawayState.joinedKeys.delete(key);
      } else {
        giveawayState.joinedKeys.add(key);
      }
      saveJoinedGiveaways();
      renderGiveawayResults();
    });

    return {
      init() {
        loadJoinedGiveaways();
        renderGiveawayResults();
      },
      isBusy() {
        return giveawayState.scanning;
      },
    };
  },
};
