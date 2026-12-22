/**
 * Toolagen — Loot Vulture Tool Module
 *
 * Simple & crystal-clear live loot tracker:
 * "For X damage, you can currently get: Y gear."
 */
import { loadLootVultureData } from './api.js?v=1.0.47-dev';
import {
  FOOD_OPTIONS,
  AMMO_OPTIONS,
  computePlayerCombatCapability,
  scoreBattleOpportunities,
} from './engine.js?v=1.0.47-dev';

const STORAGE_KEY = 'toolagen_loot_vulture_prefs_v1';

const playerMetaHtml = `
            <span class="meta-chip">Burst Hits <strong class="mono" id="lv-meta-hits">—</strong></span>
            <span class="meta-chip">Max Burst <strong class="mono" id="lv-meta-dmg">—</strong></span>
            <span class="meta-chip">Loot Chance <strong class="mono" id="lv-meta-loot">—</strong></span>
`;

const templateHtml = `
      <section class="panel emp-settings-panel" aria-label="Loot Vulture controls">
        <div class="opt-settings-grid lv-controls-grid">
          <div class="field">
            <label for="lv-food-select"><span>Food Used</span></label>
            <select id="lv-food-select" class="ga-select">
              ${FOOD_OPTIONS.map((f) => `<option value="${f.id}"${f.id === 'steak' ? ' selected' : ''}>${f.label}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label for="lv-ammo-select"><span>Ammo Tier</span></label>
            <select id="lv-ammo-select" class="ga-select">
              ${AMMO_OPTIONS.map((a) => `<option value="${a.id}"${a.id === 'lightAmmo' ? ' selected' : ''}>${a.label}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label for="lv-rarity-select"><span>Min Gear</span></label>
            <select id="lv-rarity-select" class="ga-select">
              <option value="all" selected>Any Rarity</option>
              <option value="uncommon">Uncommon+</option>
              <option value="rare">Rare+</option>
              <option value="epic">Epic+</option>
            </select>
          </div>
          <div class="field">
            <label for="lv-sort-select"><span>Sort By</span></label>
            <select id="lv-sort-select" class="ga-select">
              <option value="best_loot" selected>Best Gear for Least Damage</option>
              <option value="lowest_dmg">Lowest Damage Needed</option>
              <option value="highest_rarity">Highest Rarity Available</option>
              <option value="bounty">Highest Bounty / 1k</option>
            </select>
          </div>
        </div>

        <div class="emp-toggles-row opt-toggles-row">
          <label class="checkbox-label">
            <input type="checkbox" id="lv-chk-limit-cap" checked />
            <span>Only show gear I can reach right now</span>
          </label>
          <label class="checkbox-label">
            <input type="checkbox" id="lv-chk-use-food" checked />
            <span>Include available Food heals</span>
          </label>
        </div>

        <div class="opt-run-bar">
          <span class="opt-run-hint mono" id="lv-scan-hint">Click Scan Active Battles to see what gear each front pays</span>
          <button type="button" class="btn btn-primary" id="btn-lv-scan">Scan Active Battles</button>
        </div>
      </section>

      <section class="mkt-kpi-grid" id="lv-kpi-grid" hidden aria-label="Your current burst capability">
        <div class="mkt-kpi-card">
          <span class="mkt-kpi-label">Hits Available Now</span>
          <strong class="mkt-kpi-value mono" id="lv-kpi-hits">—</strong>
          <span class="mkt-kpi-sub mono" id="lv-kpi-hits-sub">—</span>
        </div>
        <div class="mkt-kpi-card">
          <span class="mkt-kpi-label">Max Burst Damage</span>
          <strong class="mkt-kpi-value mono text-safe" id="lv-kpi-dmg">—</strong>
          <span class="mkt-kpi-sub mono" id="lv-kpi-dmg-sub">—</span>
        </div>
        <div class="mkt-kpi-card">
          <span class="mkt-kpi-label">Bonus Case Drops</span>
          <strong class="mkt-kpi-value mono" id="lv-kpi-cases">—</strong>
          <span class="mkt-kpi-sub mono" id="lv-kpi-cases-sub">—</span>
        </div>
        <div class="mkt-kpi-card">
          <span class="mkt-kpi-label">HP Cost / Click</span>
          <strong class="mkt-kpi-value mono" id="lv-kpi-hpclick">—</strong>
          <span class="mkt-kpi-sub mono" id="lv-kpi-hpclick-sub">—</span>
        </div>
      </section>

      <section class="panel" id="lv-results-panel" hidden aria-labelledby="lv-results-heading">
        <div class="panel-header">
          <div>
            <h3 class="panel-title" id="lv-results-heading">What Gear You Can Get Right Now</h3>
          </div>
          <span class="ga-badge" id="lv-results-badge">0 fronts</span>
        </div>
        <div class="emp-inv-note" id="lv-filter-note" hidden></div>
        <div class="emp-rec-list" id="lv-results-list"></div>
      </section>

      <div class="ga-empty-state" id="lv-empty-prompt">
        <p>Click <strong>Scan Active Battles</strong> to see live gear thresholds — e.g. <em>"For 26.5k dmg → Uncommon Pants"</em> — straight from active WarEra round leaderboards.</p>
      </div>
`;

export default {
  id: 'loot',
  name: 'Loot Vulture',
  shortName: 'Loot',
  pageTitle: 'Toolagen — Loot Vulture',
  category: 'war',
  homeTag: 'Easy Gear & Loot',
  description:
    'Simple live loot finder: see exactly how much damage gets you Common, Uncommon, Rare, or Epic gear on each active front — filtered to your current HP & stats.',
  homeCta: 'Find gear →',
  usesPlayerBar: true,
  supportsManualOverride: false,
  supportsDemoMode: false,
  supportsNotifications: false,
  suppressDefaultLoadBanner: true,
  emptyIdentifierMessage:
    'Enter a player username/ID to see which gear tiers your current HP, Food, Skills & Armor can reach — or click Scan Active Battles directly.',
  playerMetaHtml,
  templateHtml,

  create(host) {
    const els = {
      foodSelect: document.getElementById('lv-food-select'),
      ammoSelect: document.getElementById('lv-ammo-select'),
      raritySelect: document.getElementById('lv-rarity-select'),
      sortSelect: document.getElementById('lv-sort-select'),
      chkLimitCap: document.getElementById('lv-chk-limit-cap'),
      chkUseFood: document.getElementById('lv-chk-use-food'),
      scanBtn: document.getElementById('btn-lv-scan'),
      scanHint: document.getElementById('lv-scan-hint'),
      metaHits: document.getElementById('lv-meta-hits'),
      metaDmg: document.getElementById('lv-meta-dmg'),
      metaLoot: document.getElementById('lv-meta-loot'),
      kpiGrid: document.getElementById('lv-kpi-grid'),
      kpiHits: document.getElementById('lv-kpi-hits'),
      kpiHitsSub: document.getElementById('lv-kpi-hits-sub'),
      kpiDmg: document.getElementById('lv-kpi-dmg'),
      kpiDmgSub: document.getElementById('lv-kpi-dmg-sub'),
      kpiCases: document.getElementById('lv-kpi-cases'),
      kpiCasesSub: document.getElementById('lv-kpi-cases-sub'),
      kpiHpClick: document.getElementById('lv-kpi-hpclick'),
      kpiHpClickSub: document.getElementById('lv-kpi-hpclick-sub'),
      resultsPanel: document.getElementById('lv-results-panel'),
      resultsBadge: document.getElementById('lv-results-badge'),
      filterNote: document.getElementById('lv-filter-note'),
      resultsList: document.getElementById('lv-results-list'),
      emptyPrompt: document.getElementById('lv-empty-prompt'),
    };

    const st = {
      data: null,
      loading: false,
      foodId: 'steak',
      ammoId: 'lightAmmo',
      minRarity: 'all',
      sortBy: 'best_loot',
      limitToCapability: true,
      useFood: true,
    };

    function loadPrefs() {
      try {
        const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
        if (raw && typeof raw === 'object') {
          if (FOOD_OPTIONS.some((f) => f.id === raw.foodId)) st.foodId = raw.foodId;
          if (AMMO_OPTIONS.some((a) => a.id === raw.ammoId)) st.ammoId = raw.ammoId;
          if (['all', 'uncommon', 'rare', 'epic'].includes(raw.minRarity)) st.minRarity = raw.minRarity;
          if (['best_loot', 'lowest_dmg', 'highest_rarity', 'bounty'].includes(raw.sortBy)) st.sortBy = raw.sortBy;
          if (typeof raw.limitToCapability === 'boolean') st.limitToCapability = raw.limitToCapability;
          if (typeof raw.useFood === 'boolean') st.useFood = raw.useFood;
        }
      } catch (_) {}
      if (els.foodSelect) els.foodSelect.value = st.foodId;
      if (els.ammoSelect) els.ammoSelect.value = st.ammoId;
      if (els.raritySelect) els.raritySelect.value = st.minRarity;
      if (els.sortSelect) els.sortSelect.value = st.sortBy;
      if (els.chkLimitCap) els.chkLimitCap.checked = st.limitToCapability;
      if (els.chkUseFood) els.chkUseFood.checked = st.useFood;
    }

    function savePrefs() {
      try {
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({
            foodId: st.foodId,
            ammoId: st.ammoId,
            minRarity: st.minRarity,
            sortBy: st.sortBy,
            limitToCapability: st.limitToCapability,
            useFood: st.useFood,
          })
        );
      } catch (_) {}
    }

    function fmtCompactDmg(v) {
      if (!Number.isFinite(v) || v <= 0) return '0';
      if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
      if (v >= 1_000) return `${(v / 1_000).toFixed(1)}k`;
      return String(Math.round(v));
    }

    function renderResults() {
      const { escapeHtml, fmtNum } = host.ui;
      if (!st.data) return;
      if (els.emptyPrompt) els.emptyPrompt.hidden = true;

      const foodObj = FOOD_OPTIONS.find((f) => f.id === st.foodId) || FOOD_OPTIONS[1];
      const ammoObj = AMMO_OPTIONS.find((a) => a.id === st.ammoId) || AMMO_OPTIONS[1];
      const capability = computePlayerCombatCapability(st.data.combatStats, {
        foodHealPct: foodObj.healPct,
        ammoBonusPct: ammoObj.bonusPct,
        useFood: st.useFood,
      });

      if (capability.hasStats) {
        const cs = st.data.combatStats;
        els.kpiGrid.hidden = false;
        els.metaHits.textContent = String(capability.maxHitsNow);
        els.metaDmg.textContent = fmtCompactDmg(capability.maxBurstDamage);
        els.metaLoot.textContent = `${fmtNum(capability.caseDropChancePerHitPct, 0)}%`;

        els.kpiHits.textContent = `${capability.maxHitsNow} hits`;
        els.kpiHitsSub.textContent = st.useFood
          ? `HP ${fmtNum(cs.hpCur, 0)}/${fmtNum(cs.hpMax, 0)} + ${capability.foodUnitsUsable} food`
          : `HP ${fmtNum(cs.hpCur, 0)}/${fmtNum(cs.hpMax, 0)} (no food)`;
        els.kpiDmg.textContent = fmtCompactDmg(capability.maxBurstDamage);
        els.kpiDmgSub.textContent = `${fmtCompactDmg(capability.avgDmgPerHit)} avg/hit · Full bar: ${fmtCompactDmg(capability.fullBarDamage)}`;
        els.kpiCases.textContent = `${fmtNum(capability.expectedCasesNow, 2)} cases`;
        els.kpiCasesSub.textContent = `${fmtNum(capability.caseDropChancePerHitPct, 0)}%/hit · Elite ${fmtNum(capability.expectedEliteNow, 3)}`;
        els.kpiHpClick.textContent = `${fmtNum(capability.avgHpPerClick, 2)} HP`;
        els.kpiHpClickSub.textContent = `Armor ${fmtNum(cs.armorPct, 0)}% · Dodge ${fmtNum(cs.dodgePct, 0)}%`;
      } else {
        els.kpiGrid.hidden = true;
        els.metaHits.textContent = '—';
        els.metaDmg.textContent = '—';
        els.metaLoot.textContent = '—';
      }

      const scored = scoreBattleOpportunities(st.data.battles, {
        regions: st.data.regions,
        countriesById: st.data.countriesById,
        itemsCfg: st.data.itemsCfg || {},
        capability,
        limitToCapability: st.limitToCapability,
        minRarity: st.minRarity,
        sortBy: st.sortBy,
      });

      els.resultsPanel.hidden = false;
      els.resultsBadge.textContent = `${scored.rows.length} shown${scored.hiddenCount > 0 ? ` · ${scored.hiddenCount} unreachable` : ''}`;

      if (els.filterNote) {
        if (!capability.hasStats && st.limitToCapability) {
          els.filterNote.className = 'emp-inv-note is-warn';
          els.filterNote.textContent =
            'Load a player above to check which gear tiers your current HP, Food, Skills & Armor can reach — showing all live gear ladders for now.';
          els.filterNote.hidden = false;
        } else if (capability.hasStats && st.limitToCapability && capability.maxHitsNow === 0) {
          els.filterNote.className = 'emp-inv-note is-warn';
          els.filterNote.textContent = !host.api.getActiveApiKey()
            ? 'Public API mode hides your current HP & Food bars (showing 0/0). Add your Player API key in the top-right API menu — or uncheck "Only show gear I can reach right now" to browse all live gear thresholds.'
            : 'Your current HP & Food cannot perform 1 hit right now. Enable Food heals, wait for regen, or uncheck the filter above to browse all fronts.';
          els.filterNote.hidden = false;
        } else if (capability.hasStats && st.limitToCapability && scored.hiddenCount > 0) {
          els.filterNote.className = 'emp-inv-note';
          els.filterNote.textContent = `Hid ${scored.hiddenCount} sides where even the cheapest gear drop requires more than your current ${fmtCompactDmg(capability.maxBurstDamage)} burst damage. Uncheck the toggle above to see higher tiers.`;
          els.filterNote.hidden = false;
        } else {
          els.filterNote.hidden = true;
        }
      }

      if (scored.rows.length === 0) {
        els.resultsList.innerHTML =
          '<div class="ga-empty-state"><p>No matching fronts found. Try lowering <strong>Min Gear</strong>, enabling Food heals, or unchecking <strong>Only show gear I can reach right now</strong>.</p></div>';
        return;
      }

      els.resultsList.innerHTML = scored.rows
        .slice(0, 36)
        .map((r) => {
          const bountyBadge =
            r.bountyPerK > 0 && r.bountyPool > 0
              ? `<span class="ga-badge is-embedded">${fmtNum(r.bountyPerK, 3)} cc/1k · Pool ${fmtNum(r.bountyPool, 0)}</span>`
              : '';

          let headline = '';
          if (r.bestClaimableTier) {
            const t = r.bestClaimableTier;
            const hitsTxt = t.hitsNeeded ? ` (~${t.hitsNeeded} ${t.hitsNeeded === 1 ? 'hit' : 'hits'})` : '';
            headline = `<span class="emp-tier-dot is-${t.rarity}"></span> You can get <strong>${escapeHtml(t.sampleItemLabel)}</strong> for <strong>${fmtCompactDmg(t.minDmgNeeded)} dmg</strong>${hitsTxt}`;
          } else if (r.cheapestTier) {
            const t = r.cheapestTier;
            const hitsTxt = t.hitsNeeded ? ` (~${t.hitsNeeded} ${t.hitsNeeded === 1 ? 'hit' : 'hits'})` : '';
            headline = `<span class="emp-tier-dot is-${t.rarity}"></span> For <strong>${fmtCompactDmg(t.minDmgNeeded)} dmg</strong>${hitsTxt} → <strong>${escapeHtml(t.sampleItemLabel)}</strong>`;
          } else {
            headline = 'No gear drops claimed yet — first hits take top loot slot';
          }

          const ladderHtml =
            r.lootLadder.length > 0
              ? `<div class="lv-ladder">
                  ${r.lootLadder
                    .map(
                      (t) => `
                    <span class="lv-ladder-pill is-${t.rarity}${t.claimableNow ? ' is-claimable' : ''}" title="${escapeHtml(t.sampleItemLabel)} · currently rank #${t.rankSlot} (${t.countInTier} in tier)">
                      <span class="emp-tier-dot is-${t.rarity}"></span>
                      <span>${escapeHtml(t.rarityLabel)}</span>
                      <strong class="mono">${fmtCompactDmg(t.minDmgNeeded)}</strong>
                      ${t.claimableNow ? '<span class="lv-check">✓</span>' : ''}
                    </span>
                  `
                    )
                    .join('')}
                </div>`
              : '';

          return `
            <div class="emp-rec-card lv-battle-card${r.bestClaimableTier ? ' is-claimable-card' : ''}">
              <div class="emp-rec-top">
                <div style="min-width:0; flex:1;">
                  <div class="lv-headline">${headline}</div>
                  <div class="emp-rec-sub">Fight for <strong>${escapeHtml(r.sideName)}</strong> vs ${escapeHtml(r.oppName)}${r.regionName ? ` · ${escapeHtml(r.regionName)}` : ''} · R${r.roundNumber} · ${r.totalLootSlots} loot ${r.totalLootSlots === 1 ? 'slot' : 'slots'} active</div>
                </div>
                <div class="ga-badges">
                  ${bountyBadge}
                  <a href="${escapeHtml(r.url)}" target="_blank" rel="noopener noreferrer" class="btn btn-ghost lv-fight-link">Fight ↗</a>
                </div>
              </div>
              ${ladderHtml}
            </div>
          `;
        })
        .join('');
    }

    async function runScan({ overridePlayer = null, playerIdentifier = '', apiKeyOverride = null } = {}) {
      if (st.loading) return;
      st.loading = true;
      if (els.scanBtn) {
        els.scanBtn.disabled = true;
        els.scanBtn.textContent = 'Scanning…';
      }
      if (els.scanHint) els.scanHint.textContent = 'Scanning live battles & gear drops…';
      try {
        const apiKey = apiKeyOverride !== null ? apiKeyOverride : host.api.getActiveApiKey();
        const player = overridePlayer || (host.state.mode === 'live' ? host.state.player : null);
        const data = await loadLootVultureData(player, apiKey, {
          playerIdentifier,
          onProgress: (msg) => {
            if (els.scanHint) els.scanHint.textContent = msg;
          },
        });
        st.data = data;
        if (data.normalizedPlayer) {
          host.player.applyLoadedPlayerResult(
            { player: data.normalizedPlayer, fetchedAt: data.fetchedAt },
            apiKey,
            'Loaded combat stats for',
            { showStatus: false }
          );
        }
        renderResults();
        if (els.scanHint) {
          els.scanHint.textContent = `Checked ${data.battles.length} active battles (${host.ui.fmtHHMM(data.fetchedAt)})`;
        }
        if (playerIdentifier && data.normalizedPlayer) {
          host.ui.showBanner(
            `Scanned ${data.battles.length} active battles with gear ladders for ${data.normalizedPlayer.username}.`,
            'success'
          );
        }
      } catch (err) {
        host.ui.showBanner(err?.message || 'Failed to scan active battles.', 'error');
        if (els.scanHint) els.scanHint.textContent = 'Scan failed — try again';
      } finally {
        st.loading = false;
        if (els.scanBtn) {
          els.scanBtn.disabled = false;
          els.scanBtn.textContent = 'Scan Active Battles';
        }
      }
    }

    if (els.scanBtn) els.scanBtn.addEventListener('click', () => runScan());
    [
      [els.foodSelect, 'foodId'],
      [els.ammoSelect, 'ammoId'],
      [els.raritySelect, 'minRarity'],
      [els.sortSelect, 'sortBy'],
    ].forEach(([el, key]) => {
      if (el) {
        el.addEventListener('change', () => {
          st[key] = el.value;
          savePrefs();
          renderResults();
        });
      }
    });
    if (els.chkLimitCap) {
      els.chkLimitCap.addEventListener('change', () => {
        st.limitToCapability = els.chkLimitCap.checked;
        savePrefs();
        renderResults();
      });
    }
    if (els.chkUseFood) {
      els.chkUseFood.addEventListener('change', () => {
        st.useFood = els.chkUseFood.checked;
        savePrefs();
        renderResults();
      });
    }

    return {
      init() {
        loadPrefs();
      },
      onActivate({ skipAutoCarry } = {}) {
        loadPrefs();
        if (!skipAutoCarry && !st.data && !st.loading && host.state.mode === 'live' && host.state.player.userId) {
          runScan({ overridePlayer: host.state.player });
        }
      },
      async customLoadPlayer({ identifier, apiKey }) {
        await runScan({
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
