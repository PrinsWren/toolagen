/**
 * Toolagen — Loot Sniper Tool Module
 *
 * Clean, zero-clutter gear-for-damage finder:
 * Pick a rarity filter → see the exact gear icon, item name, and damage needed,
 * honoring your country's alliances, defensive pacts, NAPs, and wars by default.
 */
import { loadLootSniperData } from './api.js?v=1.0.75-dev';
import {
  FOOD_OPTIONS,
  AMMO_OPTIONS,
  extractFoodOptions,
  getGearIconSvg,
  computePlayerCombatCapability,
  scoreBattleOpportunities,
} from './engine.js?v=1.0.75-dev';

const STORAGE_KEY = 'toolagen_loot_vulture_prefs_v1';

const RARITY_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'uncommon', label: 'Uncommon+' },
  { id: 'rare', label: 'Rare+' },
  { id: 'epic', label: 'Epic+' },
];

const SORT_LABELS = {
  best_loot: 'Best Value',
  lowest_dmg: 'Lowest Dmg',
  highest_rarity: 'Highest Tier',
  bounty: 'Best Bounty',
};

const playerMetaHtml = `
            <span class="meta-chip">Burst <strong class="mono" id="lv-meta-dmg">—</strong></span>
            <span class="meta-chip">Hits <strong class="mono" id="lv-meta-hits">—</strong></span>
`;

const templateHtml = `
      <section class="panel emp-settings-panel lv-controls-panel" aria-label="Loot Sniper controls">
        <div class="lv-primary-bar">
          <div class="lv-rarity-pills" id="lv-rarity-pills" role="group" aria-label="Minimum gear rarity">
            ${RARITY_FILTERS.map(
              (f) =>
                `<button type="button" class="lv-rarity-pill${f.id === 'all' ? ' is-active' : ''}" data-lv-rarity="${f.id}">${f.label}</button>`
            ).join('')}
          </div>

          <label class="checkbox-label lv-cap-toggle">
            <input type="checkbox" id="lv-chk-limit-cap" checked />
            <span>Only gear I can reach now</span>
          </label>

          <label class="checkbox-label lv-cap-toggle" title="Hide fighting against allies, defensive pacts, coalition, or active NAPs, and hide fighting for countries at war with yours">
            <input type="checkbox" id="lv-chk-diplomacy" checked />
            <span>Honor Allies, Pacts &amp; Wars</span>
          </label>

          <button type="button" class="btn btn-primary lv-scan-btn" id="btn-lv-scan">Scan Battles</button>
        </div>

        <details class="lv-setup-details" id="lv-setup-details">
          <summary class="lv-setup-summary">
            <span>⚙ Combat Setup</span>
            <span class="lv-setup-summary-meta mono" id="lv-setup-summary-meta">Steak · Light Ammo · Best Value</span>
          </summary>
          <div class="opt-settings-grid lv-setup-grid">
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
              <label for="lv-sort-select"><span>Sort By</span></label>
              <select id="lv-sort-select" class="ga-select">
                <option value="best_loot" selected>Best Gear for Least Damage</option>
                <option value="lowest_dmg">Lowest Damage Needed</option>
                <option value="highest_rarity">Highest Rarity Available</option>
                <option value="bounty">Highest Bounty / 1M</option>
              </select>
            </div>
            <div class="field lv-setup-checkbox-field">
              <label class="checkbox-label">
                <input type="checkbox" id="lv-chk-use-food" checked />
                <span>Include available Food heals</span>
              </label>
            </div>
          </div>
        </details>

        <div class="lv-status-row">
          <span class="opt-run-hint mono" id="lv-scan-hint">Click Scan Battles to check live gear thresholds</span>
          <span class="lv-cap-strip mono" id="lv-cap-strip" hidden></span>
        </div>
      </section>

      <section class="panel lv-results-panel" id="lv-results-panel" hidden aria-labelledby="lv-results-heading">
        <div class="panel-header">
          <h3 class="panel-title" id="lv-results-heading">Available Gear Drops</h3>
          <span class="ga-badge" id="lv-results-badge">0 fronts</span>
        </div>
        <div class="emp-inv-note" id="lv-filter-note" hidden></div>
        <div class="lv-cards-list" id="lv-results-list"></div>
      </section>

      <div class="ga-empty-state" id="lv-empty-prompt">
        <p>Click <strong>Scan Battles</strong> to see live gear drops — each card shows the item icon and exact damage needed to claim it.</p>
      </div>
`;

export default {
  id: 'loot',
  name: 'Loot Sniper',
  shortName: 'Loot Sniper',
  pageTitle: 'Toolagen — Loot Sniper',
  category: 'war',
  homeTag: 'Easy Gear & Loot',
  description:
    'Simple live loot finder: pick a rarity filter and see the exact gear icon and damage needed on each active front — filtered to your current HP & stats.',
  homeCta: 'Find gear →',
  usesPlayerBar: true,
  supportsManualOverride: false,
  supportsDemoMode: false,
  supportsNotifications: false,
  suppressDefaultLoadBanner: true,
  emptyIdentifierMessage:
    'Enter a player username/ID to filter drops to your current HP, Food & Armor — or click Scan Battles directly.',
  playerMetaHtml,
  templateHtml,

  create(host) {
    const els = {
      rarityPills: document.getElementById('lv-rarity-pills'),
      foodSelect: document.getElementById('lv-food-select'),
      ammoSelect: document.getElementById('lv-ammo-select'),
      sortSelect: document.getElementById('lv-sort-select'),
      chkLimitCap: document.getElementById('lv-chk-limit-cap'),
      chkDiplomacy: document.getElementById('lv-chk-diplomacy'),
      chkUseFood: document.getElementById('lv-chk-use-food'),
      setupSummaryMeta: document.getElementById('lv-setup-summary-meta'),
      scanBtn: document.getElementById('btn-lv-scan'),
      scanHint: document.getElementById('lv-scan-hint'),
      capStrip: document.getElementById('lv-cap-strip'),
      metaHits: document.getElementById('lv-meta-hits'),
      metaDmg: document.getElementById('lv-meta-dmg'),
      resultsPanel: document.getElementById('lv-results-panel'),
      resultsBadge: document.getElementById('lv-results-badge'),
      filterNote: document.getElementById('lv-filter-note'),
      resultsList: document.getElementById('lv-results-list'),
      emptyPrompt: document.getElementById('lv-empty-prompt'),
    };

    const st = {
      data: null,
      loading: false,
      loadedUserId: '',
      foodOptions: FOOD_OPTIONS,
      foodId: 'steak',
      ammoId: 'lightAmmo',
      minRarity: 'all',
      sortBy: 'best_loot',
      limitToCapability: true,
      honorDiplomacy: true,
      useFood: true,
    };

    function hydrateFoodSelect(itemsCfg) {
      const opts = extractFoodOptions(itemsCfg);
      st.foodOptions = opts;
      if (!opts.some((f) => f.id === st.foodId)) {
        st.foodId = opts.find((f) => f.id === 'steak')?.id || opts[0]?.id || 'steak';
      }
      if (els.foodSelect) {
        els.foodSelect.innerHTML = opts
          .map(
            (f) =>
              `<option value="${host.ui.escapeHtml(f.id)}"${f.id === st.foodId ? ' selected' : ''}>${host.ui.escapeHtml(f.label)}</option>`
          )
          .join('');
      }
    }

    function syncFilterUI() {
      if (els.rarityPills) {
        els.rarityPills.querySelectorAll('[data-lv-rarity]').forEach((btn) => {
          btn.classList.toggle('is-active', btn.dataset.lvRarity === st.minRarity);
        });
      }
      if (els.foodSelect) els.foodSelect.value = st.foodId;
      if (els.ammoSelect) els.ammoSelect.value = st.ammoId;
      if (els.sortSelect) els.sortSelect.value = st.sortBy;
      if (els.chkLimitCap) els.chkLimitCap.checked = st.limitToCapability;
      if (els.chkDiplomacy) els.chkDiplomacy.checked = st.honorDiplomacy;
      if (els.chkUseFood) els.chkUseFood.checked = st.useFood;

      if (els.setupSummaryMeta) {
        const foodName = (st.foodOptions.find((f) => f.id === st.foodId)?.label || 'Steak').split(' (')[0];
        const ammoName = (AMMO_OPTIONS.find((a) => a.id === st.ammoId)?.label || 'Light Ammo').split(' (')[0];
        const sortName = SORT_LABELS[st.sortBy] || 'Best Value';
        els.setupSummaryMeta.textContent = `${st.useFood ? foodName : 'No Food'} · ${ammoName} · ${sortName}`;
      }
    }

    function loadPrefs() {
      try {
        const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
        if (raw && typeof raw === 'object') {
          if (st.foodOptions.some((f) => f.id === raw.foodId)) st.foodId = raw.foodId;
          if (AMMO_OPTIONS.some((a) => a.id === raw.ammoId)) st.ammoId = raw.ammoId;
          if (['all', 'uncommon', 'rare', 'epic'].includes(raw.minRarity)) st.minRarity = raw.minRarity;
          if (['best_loot', 'lowest_dmg', 'highest_rarity', 'bounty'].includes(raw.sortBy)) st.sortBy = raw.sortBy;
          if (typeof raw.limitToCapability === 'boolean') st.limitToCapability = raw.limitToCapability;
          if (typeof raw.honorDiplomacy === 'boolean') st.honorDiplomacy = raw.honorDiplomacy;
          if (typeof raw.useFood === 'boolean') st.useFood = raw.useFood;
        }
      } catch (_) {}
      syncFilterUI();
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
            honorDiplomacy: st.honorDiplomacy,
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

      const foodObj = st.foodOptions.find((f) => f.id === st.foodId) || st.foodOptions[1] || st.foodOptions[0];
      const ammoObj = AMMO_OPTIONS.find((a) => a.id === st.ammoId) || AMMO_OPTIONS[1];
      const capability = computePlayerCombatCapability(st.data.combatStats, {
        foodHealPct: foodObj.healPct,
        ammoBonusPct: ammoObj.bonusPct,
        useFood: st.useFood,
      });

      if (capability.hasStats) {
        if (els.metaHits) els.metaHits.textContent = String(capability.maxHitsNow);
        if (els.metaDmg) els.metaDmg.textContent = fmtCompactDmg(capability.maxBurstDamage);
        if (els.capStrip) {
          els.capStrip.innerHTML = `Max <strong>${fmtCompactDmg(capability.maxBurstDamage)}</strong> dmg · <strong>${capability.maxHitsNow}</strong> hits · ${fmtNum(capability.caseDropChancePerHitPct, 0)}% case/hit`;
          els.capStrip.hidden = false;
        }
      } else {
        if (els.metaHits) els.metaHits.textContent = '—';
        if (els.metaDmg) els.metaDmg.textContent = '—';
        if (els.capStrip) els.capStrip.hidden = true;
      }

      const playerUserId =
        st.data.playerUserId ||
        st.data.combatStats?.userId ||
        (host.state.mode === 'live' ? host.state.player?.userId : '') ||
        '';
      const playerMuId =
        st.data.playerMuId ||
        st.data.combatStats?.muId ||
        (host.state.mode === 'live' ? host.state.player?.muId : '') ||
        '';
      const playerCountryId =
        st.data.playerCountryId ||
        st.data.combatStats?.countryId ||
        (host.state.mode === 'live' ? host.state.player?.countryId : '') ||
        '';
      const scored = scoreBattleOpportunities(st.data.battles, {
        regions: st.data.regions,
        countriesById: st.data.countriesById,
        itemsCfg: st.data.itemsCfg || {},
        capability,
        limitToCapability: st.limitToCapability,
        minRarity: st.minRarity,
        sortBy: st.sortBy,
        playerUserId,
        playerMuId,
        playerCountryId,
        honorDiplomacy: st.honorDiplomacy,
      });

      els.resultsPanel.hidden = false;
      const activeFilterLabel = RARITY_FILTERS.find((f) => f.id === st.minRarity)?.label || 'All';
      els.resultsBadge.textContent =
        st.minRarity !== 'all'
          ? `${scored.rows.length} ${activeFilterLabel}`
          : `${scored.rows.length} ${scored.rows.length === 1 ? 'front' : 'fronts'}`;

      if (els.filterNote) {
        const hiddenParts = [];
        if (scored.hiddenDiplomacyCount > 0) {
          hiddenParts.push(`${scored.hiddenDiplomacyCount} diplomatic conflicts (Allies/Pacts/Wars)`);
        }
        if (scored.hiddenCount > 0) {
          hiddenParts.push(`${scored.hiddenCount} unreachable above ${fmtCompactDmg(capability.maxBurstDamage)} dmg`);
        }
        if (!capability.hasStats && st.limitToCapability) {
          els.filterNote.className = 'emp-inv-note is-warn';
          els.filterNote.textContent =
            'Load a player above to filter by your current burst damage & country diplomacy — showing all matching drops for now.';
          els.filterNote.hidden = false;
        } else if (capability.hasStats && st.limitToCapability && capability.maxHitsNow === 0) {
          els.filterNote.className = 'emp-inv-note is-warn';
          els.filterNote.textContent = !host.api.getActiveApiKey()
            ? 'Public API mode hides your current HP & Food bars. Add your Player API key (top-right) or uncheck "Only gear I can reach now".'
            : 'No HP or Food available for a hit right now. Enable Food heals or uncheck "Only gear I can reach now".';
          els.filterNote.hidden = false;
        } else if (st.honorDiplomacy && !playerCountryId) {
          els.filterNote.className = 'emp-inv-note is-warn';
          els.filterNote.textContent =
            'Load a player above to apply your country\'s alliances, pacts & wars filter.';
          els.filterNote.hidden = false;
        } else if (hiddenParts.length > 0) {
          els.filterNote.className = 'emp-inv-note';
          els.filterNote.textContent = `Hid ${hiddenParts.join(' · ')}.`;
          els.filterNote.hidden = false;
        } else {
          els.filterNote.hidden = true;
        }
      }

      if (scored.rows.length === 0) {
        els.resultsList.innerHTML =
          '<div class="ga-empty-state"><p>No matching drops right now. Try selecting a lower rarity filter or unchecking <strong>Only gear I can reach now</strong>.</p></div>';
        return;
      }

      els.resultsList.innerHTML = scored.rows
        .slice(0, 36)
        .map((r) => {
          const p = r.primaryTier;
          const iconRarity = p ? p.rarity : 'common';
          const iconSvg = p ? getGearIconSvg(p.sampleItemCode, 20) : getGearIconSvg('shield', 20);
          const perM = r.bountyPerK * 1000;
          const bountyBadge =
            r.bountyPerK > 0 && r.bountyPool > 0
              ? `<span class="ga-badge is-embedded">${fmtNum(perM, perM < 10 ? 2 : 1)} cc/1M</span>`
              : '';

          const hitsPill =
            p && p.hitsNeeded
              ? `<span class="lv-hits-pill mono">~${p.hitsNeeded} ${p.hitsNeeded === 1 ? 'hit' : 'hits'}</span>`
              : '';
          const checkMark = p && p.claimableNow ? '<span class="lv-check" title="Reachable right now">✓</span>' : '';

          const itemRowHtml = p
            ? `<div class="lv-item-row">
                <strong class="lv-item-name is-rar-${p.rarity}" title="${escapeHtml(p.sampleItemLabel)}">${escapeHtml(p.sampleItemLabel)}</strong>
                <span class="lv-item-status">${hitsPill}${checkMark}</span>
              </div>
              <div class="lv-dmg-row">
                <strong class="mono lv-dmg-num">${fmtCompactDmg(p.minDmgNeeded)} dmg</strong>
                ${bountyBadge}
              </div>`
            : `<div class="lv-item-row">
                <strong class="lv-item-name">Open loot slot</strong>
              </div>
              ${bountyBadge ? `<div class="lv-dmg-row">${bountyBadge}</div>` : ''}`;

          // Show only OTHER tiers that survived the strict filter (never repeat the primary tier)
          const extraTiers = p
            ? r.lootLadder.filter((t) => t.rarity !== p.rarity)
            : r.lootLadder;
          const extraHtml =
            extraTiers.length > 0
              ? `<div class="lv-extra-tiers">
                  ${extraTiers
                    .map(
                      (t) =>
                        `<span class="lv-mini-tier is-${t.rarity}${t.claimableNow ? ' is-claimable' : ''}" title="${escapeHtml(t.sampleItemLabel)} · rank #${t.rankSlot}"><span class="emp-tier-dot is-${t.rarity}"></span>${escapeHtml(t.rarityLabel)} <strong class="mono">${fmtCompactDmg(t.minDmgNeeded)}</strong></span>`
                    )
                    .join('')}
                </div>`
              : '';

          const isAttacker = r.side === 'attacker';
          const roleLabel = isAttacker ? 'Attack for' : 'Defend for';
          const roleIcon = isAttacker ? '⚔' : '🛡';
          const roleClass = isAttacker ? 'is-attacker' : 'is-defender';
          const battleMeta = [r.oppName ? `vs ${r.oppName}` : '', r.regionName || '', `R${r.roundNumber}`]
            .filter(Boolean)
            .join(' · ');

          return `
            <div class="lv-gear-card${p && p.claimableNow ? ' is-claimable-card' : ''}">
              <div class="lv-card-top">
                <div class="lv-icon-badge is-${iconRarity}" aria-hidden="true">${iconSvg}</div>
                <div class="lv-card-head">
                  ${itemRowHtml}
                </div>
              </div>
              <div class="lv-side-box ${roleClass}">
                <div class="lv-side-primary">
                  <span class="lv-role-pill ${roleClass}">${roleIcon} ${roleLabel}</span>
                  <strong class="lv-side-target" title="${escapeHtml(r.sideName)}">${escapeHtml(r.sideName)}</strong>
                </div>
                ${battleMeta ? `<div class="lv-side-meta" title="${escapeHtml(battleMeta)}">${escapeHtml(battleMeta)}</div>` : ''}
              </div>
              ${extraHtml}
              <div class="lv-card-footer">
                <a href="${escapeHtml(r.url)}" target="_blank" rel="noopener noreferrer" class="btn btn-ghost lv-fight-link" title="Open battle — ${roleLabel} ${escapeHtml(r.sideName)} vs ${escapeHtml(r.oppName)}">Fight for ${escapeHtml(r.sideName)} ↗</a>
              </div>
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
      if (els.scanHint) els.scanHint.textContent = 'Scanning live battles…';
      try {
        const apiKey = apiKeyOverride !== null ? apiKeyOverride : host.api.getActiveApiKey();
        const player = overridePlayer || (host.state.mode === 'live' ? host.state.player : null);
        const data = await loadLootSniperData(player, apiKey, {
          playerIdentifier,
          onProgress: (msg) => {
            if (els.scanHint) els.scanHint.textContent = msg;
          },
        });
        st.data = data;
        st.loadedUserId = data.playerUserId || data.normalizedPlayer?.userId || '';
        hydrateFoodSelect(data.itemsCfg);
        syncFilterUI();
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
            `Scanned ${data.battles.length} active battles for ${data.normalizedPlayer.username}.`,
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
          els.scanBtn.textContent = 'Scan Battles';
        }
      }
    }

    if (els.scanBtn) els.scanBtn.addEventListener('click', () => runScan());
    if (els.rarityPills) {
      els.rarityPills.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-lv-rarity]');
        if (!btn) return;
        st.minRarity = btn.dataset.lvRarity;
        syncFilterUI();
        savePrefs();
        renderResults();
      });
    }
    [
      [els.foodSelect, 'foodId'],
      [els.ammoSelect, 'ammoId'],
      [els.sortSelect, 'sortBy'],
    ].forEach(([el, key]) => {
      if (el) {
        el.addEventListener('change', () => {
          st[key] = el.value;
          syncFilterUI();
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
    if (els.chkDiplomacy) {
      els.chkDiplomacy.addEventListener('change', () => {
        st.honorDiplomacy = els.chkDiplomacy.checked;
        savePrefs();
        renderResults();
      });
    }
    if (els.chkUseFood) {
      els.chkUseFood.addEventListener('change', () => {
        st.useFood = els.chkUseFood.checked;
        syncFilterUI();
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
        const curUid = host.state.mode === 'live' ? host.state.player.userId : '';
        if (!skipAutoCarry && !st.loading && curUid && (!st.data || st.loadedUserId !== curUid)) {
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
