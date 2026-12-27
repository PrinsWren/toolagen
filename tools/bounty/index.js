/**
 * Toolagen — Bounty Hunter Tool Module
 */

import { scanBountyHunterData } from './api.js?v=1.0.85-dev';

const STORAGE_KEY_PREFS = 'toolagen_bounty_prefs_v1';
const STORAGE_KEY_CLEARED = 'toolagen_bounty_cleared_v1';
const MIN_ATTACK_HP = 10;

const playerMetaHtml = `
            <span class="meta-chip">MU <strong id="bh-stat-mu">—</strong></span>
            <span class="meta-chip">Buff <strong id="bh-stat-buff">Inactive</strong></span>
            <span class="meta-chip">Attack Ready <strong id="bh-stat-ready">—</strong></span>
            <span class="meta-chip">Matches <strong class="mono" id="bh-stat-matches">0</strong></span>
`;

const templateHtml = `
      <section class="panel" aria-labelledby="bh-heading">
        <div class="panel-header">
          <div>
            <h2 class="panel-title" id="bh-heading">Bounty Hunter</h2>
          </div>
          <div class="bh-actions-bar">
            <select id="bh-interval-select" class="ga-select bh-interval-select" aria-label="Watch interval">
              <option value="60">Every 1 min</option>
              <option value="120" selected>Every 2 min</option>
              <option value="300">Every 5 min</option>
              <option value="600">Every 10 min</option>
            </select>
            <button type="button" class="btn btn-ghost" id="btn-bh-watch" aria-pressed="false">Watch: Off</button>
            <button type="button" class="btn btn-primary" id="btn-bh-scan">Scan Now</button>
          </div>
        </div>

        <div class="bh-config-split">
          <div class="bh-config-group">
            <div class="bh-group-head">
              <span class="bh-group-title">Scan Targets</span>
              <span class="bh-group-tag">What to show</span>
            </div>
            <div class="bh-group-list">
              <label class="checkbox-label">
                <input type="checkbox" id="bh-chk-contracts" checked />
                <span>MU mercenary contracts</span>
              </label>
              <label class="checkbox-label">
                <input type="checkbox" id="bh-chk-orders" checked />
                <span>Bounties on fights with my MU / Country orders</span>
              </label>
              <label class="checkbox-label">
                <input type="checkbox" id="bh-chk-upcoming" checked />
                <span>Include upcoming bounties</span>
              </label>
              <div class="bh-threshold-row">
                <label class="bh-threshold-field" for="bh-min-perm-input">
                  <span>Min cc / 1M</span>
                  <input id="bh-min-perm-input" type="number" min="0" step="1" value="0" placeholder="0" />
                </label>
                <label class="bh-threshold-field" for="bh-min-pool-input">
                  <span>Min pool (cc)</span>
                  <input id="bh-min-pool-input" type="number" min="0" step="5" value="0" placeholder="0" />
                </label>
              </div>
            </div>
          </div>

          <div class="bh-config-group" id="bh-notify-group">
            <div class="bh-group-head">
              <span class="bh-group-title">Notification Rules</span>
              <span class="bh-group-tag">When to alert</span>
            </div>
            <div class="bh-group-list">
              <label class="checkbox-label bh-notify-master">
                <input type="checkbox" id="bh-chk-notify" checked />
                <span>Send browser alerts &amp; chime</span>
              </label>
              <div class="bh-notify-conditions" id="bh-notify-conditions">
                <label class="checkbox-label">
                  <input type="checkbox" id="bh-chk-buff-only" />
                  <span>Only notify when buff is active</span>
                </label>
                <label class="checkbox-label">
                  <input type="checkbox" id="bh-chk-ready-only" checked />
                  <span>Only notify when I have HP (≥10) or Food (≥1)</span>
                </label>
              </div>
            </div>
          </div>
        </div>

        <div class="bh-meta-footer">
          <span class="mono" id="bh-watch-status">Idle · Click Scan Now or turn Watch On</span>
          <div class="bh-footer-btns">
            <button type="button" class="btn btn-ghost edge-notify-mini-btn" id="btn-bh-test-alert">Test alert</button>
            <button type="button" class="btn btn-ghost edge-notify-mini-btn" id="btn-bh-reset-seen" hidden>Restore cleared</button>
          </div>
        </div>
      </section>

      <div class="ga-empty-state" id="bh-empty-prompt">
        <p>Select a player above to scan for active MU mercenary contracts and bounties on fights with your orders.</p>
      </div>

      <!-- Matched Contracts & Ordered Bounties -->
      <section class="panel" id="bh-matches-panel" hidden aria-labelledby="bh-matches-heading">
        <div class="panel-header">
          <div>
            <h3 class="panel-title" id="bh-matches-heading">Contracts &amp; Ordered Bounties</h3>
          </div>
          <span class="ga-badge" id="bh-matches-count">0 matches</span>
        </div>
        <div class="emp-rec-list" id="bh-matches-list"></div>
      </section>

      <!-- Other Live Bounties (Collapsible, collapsed by default) -->
      <section class="panel emp-collapsible-panel is-collapsed" id="bh-other-panel" hidden aria-labelledby="bh-other-heading">
        <div class="panel-header emp-collapsible-header" id="bh-other-header" role="button" tabindex="0" aria-expanded="false" aria-controls="bh-body-other">
          <div>
            <h3 class="panel-title" id="bh-other-heading">Other Active Bounties</h3>
          </div>
          <div class="emp-header-actions">
            <span class="ga-badge" id="bh-other-count">0 bounties</span>
            <span class="fold-hint" id="bh-fold-other">Show ▾</span>
          </div>
        </div>
        <div class="emp-panel-body" id="bh-body-other" hidden>
          <div class="emp-rec-list" id="bh-other-list"></div>
        </div>
      </section>
`;

export default {
  id: 'bounty',
  name: 'Bounty Hunter',
  shortName: 'Bounty Hunter',
  pageTitle: 'Toolagen — Bounty Hunter',
  category: 'war',
  homeTag: 'Bounty Alerts',
  description: 'Watch for MU mercenary contracts and live bounties on fights with your orders, gated by buff and attack readiness.',
  homeCta: 'Open hunter →',
  usesPlayerBar: true,
  supportsManualOverride: false,
  supportsDemoMode: false,
  supportsNotifications: true,
  suppressDefaultLoadBanner: true,
  nativeAlertKey: 'bounty',
  playerMetaHtml,
  templateHtml,

  create(host) {
    const els = {
      statMu: document.getElementById('bh-stat-mu'),
      statBuff: document.getElementById('bh-stat-buff'),
      statReady: document.getElementById('bh-stat-ready'),
      statMatches: document.getElementById('bh-stat-matches'),
      intervalSelect: document.getElementById('bh-interval-select'),
      watchBtn: document.getElementById('btn-bh-watch'),
      scanBtn: document.getElementById('btn-bh-scan'),
      chkContracts: document.getElementById('bh-chk-contracts'),
      chkOrders: document.getElementById('bh-chk-orders'),
      chkUpcoming: document.getElementById('bh-chk-upcoming'),
      minPerMInput: document.getElementById('bh-min-perm-input'),
      minPoolInput: document.getElementById('bh-min-pool-input'),
      chkBuffOnly: document.getElementById('bh-chk-buff-only'),
      chkReadyOnly: document.getElementById('bh-chk-ready-only'),
      chkNotify: document.getElementById('bh-chk-notify'),
      notifyConditions: document.getElementById('bh-notify-conditions'),
      watchStatus: document.getElementById('bh-watch-status'),
      testAlertBtn: document.getElementById('btn-bh-test-alert'),
      resetSeenBtn: document.getElementById('btn-bh-reset-seen'),
      emptyPrompt: document.getElementById('bh-empty-prompt'),
      matchesPanel: document.getElementById('bh-matches-panel'),
      matchesCount: document.getElementById('bh-matches-count'),
      matchesList: document.getElementById('bh-matches-list'),
      otherPanel: document.getElementById('bh-other-panel'),
      otherHeader: document.getElementById('bh-other-header'),
      otherCount: document.getElementById('bh-other-count'),
      foldOther: document.getElementById('bh-fold-other'),
      bodyOther: document.getElementById('bh-body-other'),
      otherList: document.getElementById('bh-other-list'),
    };

    const bhState = {
      data: null,
      scanning: false,
      loadedUserId: '',
      watching: false,
      watchTimer: null,
      nextScanAtMs: 0,
      notifiedKeys: new Set(),
      notifiedSnaps: {},
      clearedListings: {},
      otherCollapsed: true,
      prefs: {
        contracts: true,
        orders: true,
        upcoming: true,
        minPerM: 0,
        minPool: 0,
        buffOnly: false,
        readyOnly: true,
        notify: true,
        intervalSec: 120,
      },
    };

    function fmtPerM(perK) {
      const perM = (Number(perK) || 0) * 1000;
      return `${host.ui.fmtNum(perM, perM < 10 ? 2 : 1)} cc / 1M`;
    }

    function saveClearedListings() {
      try {
        localStorage.setItem(STORAGE_KEY_CLEARED, JSON.stringify(bhState.clearedListings));
      } catch (_) {}
    }

    function saveNotifiedKeys() {
      try {
        sessionStorage.setItem('toolagen_bounty_notified_v1', JSON.stringify(Array.from(bhState.notifiedKeys).slice(-120)));
      } catch (_) {}
    }

    function loadBountyPrefs() {
      try {
        const raw = JSON.parse(localStorage.getItem(STORAGE_KEY_PREFS) || 'null');
        if (raw && typeof raw === 'object') {
          bhState.prefs = { ...bhState.prefs, ...raw };
          // Auto-migrate legacy minPerK -> minPerM
          if (raw.minPerM == null && Number(raw.minPerK) > 0) {
            bhState.prefs.minPerM = Math.round(Number(raw.minPerK) * 1000 * 100) / 100;
          }
        }
      } catch (_) {}
      try {
        const rawCleared = JSON.parse(localStorage.getItem(STORAGE_KEY_CLEARED) || 'null');
        const cleaned = {};
        if (rawCleared && typeof rawCleared === 'object') {
          for (const [k, snap] of Object.entries(rawCleared)) {
            if (snap && typeof snap === 'object') {
              cleaned[k] = {
                pool: Number(snap.pool) || 0,
                perK: Number(snap.perK) || 0,
                roundNumber: Number(snap.roundNumber) || 0,
                clearedAt: Number(snap.clearedAt) || Date.now(),
              };
            }
          }
        }
        bhState.clearedListings = cleaned;
      } catch (_) {
        bhState.clearedListings = {};
      }
      try {
        const rawNotif = JSON.parse(sessionStorage.getItem('toolagen_bounty_notified_v1') || '[]');
        if (Array.isArray(rawNotif)) {
          bhState.notifiedKeys = new Set(rawNotif.map(String));
        }
      } catch (_) {}
      if (els.chkContracts) els.chkContracts.checked = bhState.prefs.contracts;
      if (els.chkOrders) els.chkOrders.checked = bhState.prefs.orders;
      if (els.chkUpcoming) els.chkUpcoming.checked = bhState.prefs.upcoming;
      if (els.minPerMInput) els.minPerMInput.value = String(Number(bhState.prefs.minPerM) || 0);
      if (els.minPoolInput) els.minPoolInput.value = String(Number(bhState.prefs.minPool) || 0);
      if (els.chkBuffOnly) els.chkBuffOnly.checked = bhState.prefs.buffOnly;
      if (els.chkReadyOnly) els.chkReadyOnly.checked = bhState.prefs.readyOnly;
      if (els.chkNotify) els.chkNotify.checked = bhState.prefs.notify;
      if (els.notifyConditions) {
        els.notifyConditions.classList.toggle('is-muted', !bhState.prefs.notify);
      }
      if (els.intervalSelect) els.intervalSelect.value = String(bhState.prefs.intervalSec || 120);
    }

    function saveBountyPrefs() {
      try {
        localStorage.setItem(STORAGE_KEY_PREFS, JSON.stringify(bhState.prefs));
      } catch (_) {}
    }

    function getAllScannedItems(data) {
      if (!data) return [];
      return [
        ...(Array.isArray(data.muContracts) ? data.muContracts : []),
        ...(Array.isArray(data.orderedBounties) ? data.orderedBounties : []),
        ...(Array.isArray(data.otherBounties) ? data.otherBounties : []),
      ];
    }

    function clearBountyListing(key) {
      if (!key) return;
      const item = getAllScannedItems(bhState.data).find((it) => it && it.key === key);
      bhState.clearedListings[String(key)] = {
        pool: Number(item?.moneyPool ?? item?.payout ?? 0) || 0,
        perK: Number(item?.perK) || 0,
        roundNumber: Number(item?.roundNumber) || 0,
        clearedAt: Date.now(),
      };
      bhState.notifiedKeys.add(String(key));
      saveClearedListings();
      renderBountyHunter();
    }

    // Automatically prune cleared keys if a listing disappeared, refilled, changed rate, or changed round
    // so that if an identical bounty is re-added later it will show up again!
    function reconcileClearedListings(data) {
      const liveByKey = new Map();
      for (const it of getAllScannedItems(data)) {
        if (it && it.key) liveByKey.set(it.key, it);
      }
      let dirty = false;
      for (const [key, snap] of Object.entries(bhState.clearedListings)) {
        const cur = liveByKey.get(key);
        if (!cur) {
          delete bhState.clearedListings[key];
          bhState.notifiedKeys.delete(key);
          dirty = true;
          continue;
        }
        const curPool = Number(cur.moneyPool ?? cur.payout ?? 0) || 0;
        const poolRefilled = curPool > (Number(snap.pool) || 0) + 0.5;
        const rateChanged = Math.abs((Number(cur.perK) || 0) - (Number(snap.perK) || 0)) > 1e-6;
        const roundChanged = (Number(cur.roundNumber) || 0) !== (Number(snap.roundNumber) || 0);
        if (poolRefilled || rateChanged || roundChanged) {
          delete bhState.clearedListings[key];
          bhState.notifiedKeys.delete(key);
          dirty = true;
        }
      }
      for (const [key, snap] of Object.entries(bhState.notifiedSnaps)) {
        const cur = liveByKey.get(key);
        if (!cur) {
          delete bhState.notifiedSnaps[key];
          bhState.notifiedKeys.delete(key);
          continue;
        }
        const curPool = Number(cur.moneyPool ?? cur.payout ?? 0) || 0;
        const poolRefilled = curPool > (Number(snap.pool) || 0) + 0.5;
        const rateChanged = Math.abs((Number(cur.perK) || 0) - (Number(snap.perK) || 0)) > 1e-6;
        const roundChanged = (Number(cur.roundNumber) || 0) !== (Number(snap.roundNumber) || 0);
        if (poolRefilled || rateChanged || roundChanged) {
          delete bhState.notifiedSnaps[key];
          bhState.notifiedKeys.delete(key);
        }
      }
      if (dirty) saveClearedListings();
      saveNotifiedKeys();
    }

    function isPlayerAttackReady(p) {
      if (!p) return false;
      return (Number(p.hpCur) || 0) >= MIN_ATTACK_HP || (Number(p.foodCur) || 0) >= 1;
    }

    function isBountyLive(b, nowMs = Date.now()) {
      return !b?.effectiveAtMs || b.effectiveAtMs <= nowMs;
    }

    function passesBountyThresholds(b) {
      const minPerM = Math.max(0, Number(bhState.prefs.minPerM) || 0);
      const minPool = Math.max(0, Number(bhState.prefs.minPool) || 0);
      if (minPerM > 0 && (Number(b?.perK) || 0) * 1000 < minPerM) return false;
      if (minPool > 0 && (Number(b?.moneyPool) || 0) < minPool) return false;
      return true;
    }

    function getFilteredBountyMatches() {
      const data = bhState.data;
      if (!data) return [];
      const nowMs = Date.now();
      const list = [];
      if (bhState.prefs.contracts) {
        for (const c of data.muContracts) {
          if (c.key && bhState.clearedListings[c.key]) continue;
          list.push(c);
        }
      }
      if (bhState.prefs.orders) {
        for (const b of data.orderedBounties) {
          if (b.key && bhState.clearedListings[b.key]) continue;
          if (!bhState.prefs.upcoming && !isBountyLive(b, nowMs)) continue;
          if (!passesBountyThresholds(b)) continue;
          list.push(b);
        }
      }
      return list;
    }

    function renderBountySummaryChips() {
      const p = host.state.player;
      const data = bhState.data;
      const { isPlayerBuffActive, fmtCountdownLong, fmtNum } = host.ui;
      if (els.statMu) els.statMu.textContent = data?.muName || (p.muId ? `MU ${p.muId.slice(-4)}` : 'No MU');
      if (els.statBuff) {
        const buffActive = isPlayerBuffActive(p);
        els.statBuff.textContent = buffActive
          ? p.buffEndAtMs && p.buffEndAtMs > Date.now()
            ? `Active (${fmtCountdownLong(p.buffEndAtMs - Date.now())})`
            : 'Active'
          : 'Inactive';
      }
      if (els.statReady) {
        const ready = isPlayerAttackReady(p);
        els.statReady.textContent = ready
          ? `Yes (${fmtNum(p.hpCur, 0)} HP · ${fmtNum(p.foodCur, 1)} Food)`
          : `Low (${fmtNum(p.hpCur, 0)} HP · ${fmtNum(p.foodCur, 1)} Food)`;
      }
      if (els.statMatches) {
        els.statMatches.textContent = String(getFilteredBountyMatches().length);
      }
    }

    function renderBountyCard(item) {
      const { escapeHtml, fmtNum, fmtRelativeAge, fmtCountdownLong, fmtHHMM } = host.ui;
      const nowMs = Date.now();
      const sideLabel = item.side === 'attacker' ? 'Attacker' : 'Defender';
      const regionPart = item.regionName ? ` · ${escapeHtml(item.regionName)}` : '';
      const roundPart = ` · Round ${item.roundNumber}`;

      const clearBtnHtml = `<button type="button" class="btn btn-ghost btn-sm bh-clear-listing-btn" data-clear-key="${escapeHtml(item.key)}" title="Clear this listing (shows again if removed/refilled later)">✓ Seen</button>`;

      if (item.kind === 'contract') {
        const dmgScopeLabel = item.carriedOver ? 'MU battle dmg' : 'MU round dmg';
        const progressPart =
          item.currentDamages != null && item.minimumDamage > 0
            ? ` · Progress: ${fmtNum(item.currentDamages, 0)} / ${fmtNum(item.minimumDamage, 0)} dmg`
            : item.roundMuDamages != null && item.minimumDamage > 0
              ? ` · Min dmg: ${fmtNum(item.minimumDamage, 0)} (${dmgScopeLabel}: ${fmtNum(item.roundMuDamages, 0)})`
              : ` · Min dmg: ${fmtNum(item.minimumDamage, 0)}`;
        const badgeHtml =
          item.verifiedActive === false
            ? '<span class="ga-badge is-keyword">Won Recently</span>'
            : '<span class="ga-badge is-embedded">MU Contract · Active</span>';
        const wonAgePart = item.effectiveAtMs ? `Won ${fmtRelativeAge(item.effectiveAtMs)}` : 'Won recently';
        const footerNote =
          item.verifiedActive === false
            ? `${wonAgePart} · Prior hits exist — verify fulfillment in-game`
            : item.carriedOver
              ? 'Active mercenary contract for your MU (carried over across rounds)'
              : 'Active mercenary contract for your MU';
        return `
          <div class="emp-rec-card">
            <div class="emp-rec-top">
              <div>
                <div class="emp-rec-title">${escapeHtml(item.attackerName)} vs ${escapeHtml(item.defenderName)} <span style="font-weight:400; color:var(--text-muted);">${regionPart}${roundPart}</span></div>
                <div class="emp-rec-sub">Fight for <strong>${escapeHtml(item.forCountryName)}</strong> (${sideLabel})${progressPart}</div>
              </div>
              <div class="ga-badges">
                ${badgeHtml}
                <span class="ga-badge mono">${fmtPerM(item.perK)}</span>
                <span class="ga-badge mono">${item.verifiedActive ? 'Pool' : 'Payout'} ${fmtNum(item.payout, 1)} cc</span>
              </div>
            </div>
            <div class="bh-card-actions">
              <span class="emp-rec-sub">${footerNote}</span>
              <div style="display:flex; align-items:center; gap:8px;">
                ${clearBtnHtml}
                <a class="btn btn-primary ga-open-link" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">Open Battle ↗</a>
              </div>
            </div>
          </div>
        `;
      }

      const isLive = !item.effectiveAtMs || item.effectiveAtMs <= nowMs;
      const statusBadge = isLive
        ? '<span class="ga-badge is-embedded">Bounty Live</span>'
        : `<span class="ga-badge is-keyword" data-bh-countdown-ms="${item.effectiveAtMs}">Live in ${fmtCountdownLong(item.effectiveAtMs - nowMs)} (${fmtHHMM(item.effectiveAtMs)})</span>`;
      const orderBadges = [
        item.hasMuOrder ? '<span class="ga-badge is-embedded">MU Order</span>' : '',
        item.hasCountryOrder ? '<span class="ga-badge">Country Order</span>' : '',
      ].join('');

      const remDmg =
        item.perK > 0 && item.moneyPool > 0
          ? (item.moneyPool / item.perK) * 1000
          : 0;
      const dmgCapPart =
        remDmg > 0
          ? ` · ~${remDmg >= 1e6 ? `${(remDmg / 1e6).toFixed(2)}M` : remDmg < 1000 ? `${Math.round(remDmg)}` : `${Math.round(remDmg / 1000)}k`} dmg cap`
          : '';

      return `
        <div class="emp-rec-card">
          <div class="emp-rec-top">
            <div>
              <div class="emp-rec-title">${escapeHtml(item.attackerName)} vs ${escapeHtml(item.defenderName)} <span style="font-weight:400; color:var(--text-muted);">${regionPart}${roundPart}</span></div>
              <div class="emp-rec-sub">Bounty on <strong>${escapeHtml(item.forCountryName)}</strong> (${sideLabel}) · Pool remaining: ${fmtNum(item.moneyPool, 1)} / ${fmtNum(item.moneyPoolTotal, 1)} cc${dmgCapPart}</div>
            </div>
            <div class="ga-badges">
              ${statusBadge}
              ${orderBadges}
              <span class="ga-badge mono">${fmtPerM(item.perK)}</span>
            </div>
          </div>
          <div class="bh-card-actions">
            <span class="emp-rec-sub">${isLive ? 'Bounty active now' : `Goes live at ${fmtHHMM(item.effectiveAtMs)}`}</span>
            <div style="display:flex; align-items:center; gap:8px;">
              ${clearBtnHtml}
              <a class="btn btn-primary ga-open-link" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">Open Battle ↗</a>
            </div>
          </div>
        </div>
      `;
    }

    function renderBountyHunter() {
      renderBountySummaryChips();
      const data = bhState.data;
      const clearedCount = Object.keys(bhState.clearedListings).length;
      if (els.resetSeenBtn) {
        els.resetSeenBtn.hidden = clearedCount === 0 && bhState.notifiedKeys.size === 0;
        els.resetSeenBtn.textContent = clearedCount > 0 ? `Restore cleared (${clearedCount})` : 'Reset alerts';
      }

      if (!data) {
        if (els.emptyPrompt) els.emptyPrompt.hidden = false;
        if (els.matchesPanel) els.matchesPanel.hidden = true;
        if (els.otherPanel) els.otherPanel.hidden = true;
        return;
      }

      if (els.emptyPrompt) els.emptyPrompt.hidden = true;
      const matches = getFilteredBountyMatches();

      if (els.matchesPanel) els.matchesPanel.hidden = false;
      if (els.matchesCount) {
        els.matchesCount.textContent = `${matches.length} ${matches.length === 1 ? 'match' : 'matches'}`;
      }

      if (matches.length === 0) {
        els.matchesList.innerHTML = `<div class="ga-empty-state"><p>No active MU contracts or bounties on your MU/Country ordered fights across ${data.activeBattlesCount} live battles.</p></div>`;
      } else {
        els.matchesList.innerHTML = matches.map(renderBountyCard).join('');
      }

      const others = data.otherBounties.filter(
        (b) =>
          (!b.key || !bhState.clearedListings[b.key]) &&
          (bhState.prefs.upcoming || isBountyLive(b)) &&
          passesBountyThresholds(b)
      );
      if (els.otherPanel) els.otherPanel.hidden = false;
      if (els.otherCount) {
        els.otherCount.textContent = `${others.length} ${others.length === 1 ? 'bounty' : 'bounties'}`;
      }
      if (others.length === 0) {
        els.otherList.innerHTML = '<div class="ga-empty-state"><p>No other live bounties right now.</p></div>';
      } else {
        els.otherList.innerHTML = others.map(renderBountyCard).join('');
      }
    }

    function updateBountyWatchStatusText() {
      if (!els.watchStatus) return;
      const { fmtHHMM, fmtCountdown, isPlayerBuffActive } = host.ui;
      if (!bhState.watching) {
        els.watchStatus.textContent = bhState.data
          ? `Last scan ${fmtHHMM(bhState.data.fetchedAt)} · Watch Off`
          : 'Idle · Click Scan Now or turn Watch On';
        return;
      }
      const rem = Math.max(0, bhState.nextScanAtMs - Date.now());
      const gateNotes = [];
      if (bhState.prefs.buffOnly) gateNotes.push(isPlayerBuffActive(host.state.player) ? 'Buff ✓' : 'Waiting for buff');
      if (bhState.prefs.readyOnly) gateNotes.push(isPlayerAttackReady(host.state.player) ? 'HP/Food ✓' : 'Low HP/Food');
      const gateStr = gateNotes.length ? ` · ${gateNotes.join(', ')}` : '';
      els.watchStatus.textContent = `Watching · Next scan in ${fmtCountdown(rem)}${gateStr}`;
    }

    async function runBountyScan({ refreshPlayer = false, isManual = false } = {}) {
      if (bhState.scanning) return;
      if (host.state.mode !== 'live' || !host.state.player.userId) {
        if (isManual) {
          host.ui.setConnectionCollapsed(false);
          host.ui.showBanner(
            'Select and load a player above first so Bounty Hunter knows your MU, country, buff, and HP/Food.',
            'error'
          );
        }
        return;
      }

      bhState.scanning = true;
      if (els.scanBtn) {
        els.scanBtn.disabled = true;
        els.scanBtn.textContent = 'Scanning…';
      }

      try {
        const apiKey = host.api.getActiveApiKey();
        const data = await scanBountyHunterData(host.state.player, apiKey, { refreshPlayer });
        if (data.player) {
          host.player.updateLivePlayerStats(data.player, data.fetchedAt, { updateSyncLabel: true });
        }
        bhState.data = data;
        bhState.loadedUserId = host.state.player.userId;
        reconcileClearedListings(data);
        host.ui.updateApiCounter();

        // Check notification gates & alert on any newly live MU contract or ordered bounty
        const matches = getFilteredBountyMatches().filter((m) => isBountyLive(m) && m.canNotify !== false);
        const buffOk = !bhState.prefs.buffOnly || host.ui.isPlayerBuffActive(host.state.player);
        const readyOk = !bhState.prefs.readyOnly || isPlayerAttackReady(host.state.player);

        if (bhState.prefs.notify && buffOk && readyOk && matches.length > 0) {
          const freshLive = matches.filter((m) => !bhState.notifiedKeys.has(m.key));
          if (freshLive.length > 0) {
            freshLive.forEach((m) => {
              bhState.notifiedKeys.add(m.key);
              bhState.notifiedSnaps[m.key] = {
                pool: Number(m.moneyPool ?? m.payout ?? 0) || 0,
                perK: Number(m.perK) || 0,
                roundNumber: Number(m.roundNumber) || 0,
              };
            });
            saveNotifiedKeys();
            const first = freshLive[0];
            const { fmtNum } = host.ui;
            const title =
              first.kind === 'contract'
                ? `MU Contract Live — ${first.attackerName} vs ${first.defenderName}`
                : `Bounty Live (${fmtPerM(first.perK)}) — ${first.attackerName} vs ${first.defenderName}`;
            const body =
              freshLive.length > 1
                ? `${freshLive.length} live contracts/bounties match your orders! Click to open Toolagen.`
                : `${first.forCountryName} (${first.side}) · Pool ${fmtNum(first.moneyPool ?? first.payout, 1)} cc.`;
            host.notify.sendToolagenAlert({
              title,
              body,
              playSound: true,
              tag: first.key,
              channel: 'bounty',
              url: first.url || '',
            });
          }
        }

        if (isManual) {
          const total = getFilteredBountyMatches().length;
          host.ui.showBanner(
            `Scanned ${data.activeBattlesCount} active battles for ${host.state.player.username} (${data.muName}) — ${total} ${total === 1 ? 'match' : 'matches'} found.`,
            'ok'
          );
        }

        renderBountyHunter();
        updateBountyWatchStatusText();
        host.ui.renderAll();
      } catch (err) {
        if (err.code === 'RATE_LIMITED' && bhState.watching) {
          setBountyWatching(false);
        }
        if (isManual || host.state.activeView === 'bounty') {
          host.ui.showBanner(err.message || 'Failed to scan battles and bounties.', 'error');
        }
      } finally {
        bhState.scanning = false;
        if (els.scanBtn) {
          els.scanBtn.disabled = false;
          els.scanBtn.textContent = 'Scan Now';
        }
      }
    }

    function setBountyWatching(enabled) {
      if (enabled && (host.state.mode !== 'live' || !host.state.player.userId)) {
        host.ui.setConnectionCollapsed(false);
        host.ui.showBanner(
          'Select and load a player above first before enabling Bounty Watch.',
          'error'
        );
        return;
      }
      bhState.watching = Boolean(enabled);
      if (bhState.watchTimer) {
        clearInterval(bhState.watchTimer);
        bhState.watchTimer = null;
      }
      if (els.watchBtn) {
        els.watchBtn.classList.toggle('is-watching', bhState.watching);
        els.watchBtn.setAttribute('aria-pressed', String(bhState.watching));
        els.watchBtn.textContent = bhState.watching ? 'Watch: On' : 'Watch: Off';
      }
      if (bhState.watching) {
        const intervalMs = Math.max(60, Number(bhState.prefs.intervalSec) || 120) * 1000;
        bhState.nextScanAtMs = Date.now() + intervalMs;
        bhState.watchTimer = setInterval(() => {
          bhState.nextScanAtMs = Date.now() + intervalMs;
          runBountyScan({ refreshPlayer: true, isManual: false });
        }, intervalMs);
        runBountyScan({ refreshPlayer: true, isManual: true });
      }
      updateBountyWatchStatusText();
      host.notify.renderNotificationsDropdown();
    }

    if (els.scanBtn) {
      els.scanBtn.addEventListener('click', () => runBountyScan({ refreshPlayer: true, isManual: true }));
    }
    const onClearClick = (e) => {
      const btn = e.target.closest?.('.bh-clear-listing-btn');
      if (!btn) return;
      clearBountyListing(btn.getAttribute('data-clear-key') || '');
    };
    if (els.matchesList) els.matchesList.addEventListener('click', onClearClick);
    if (els.otherList) els.otherList.addEventListener('click', onClearClick);
    if (els.watchBtn) {
      els.watchBtn.addEventListener('click', async () => {
        if (!bhState.watching) {
          if (bhState.prefs.notify) await host.notify.ensureNotifPermission();
          setBountyWatching(true);
        } else {
          setBountyWatching(false);
        }
      });
    }
    if (els.intervalSelect) {
      els.intervalSelect.addEventListener('change', () => {
        bhState.prefs.intervalSec = Number(els.intervalSelect.value) || 120;
        saveBountyPrefs();
        if (bhState.watching) setBountyWatching(true);
      });
    }

    [
      [els.chkContracts, 'contracts'],
      [els.chkOrders, 'orders'],
      [els.chkUpcoming, 'upcoming'],
      [els.chkBuffOnly, 'buffOnly'],
      [els.chkReadyOnly, 'readyOnly'],
      [els.chkNotify, 'notify'],
    ].forEach(([chk, key]) => {
      if (!chk) return;
      chk.addEventListener('change', async () => {
        bhState.prefs[key] = chk.checked;
        if (key === 'notify' && chk.checked) await host.notify.ensureNotifPermission();
        if (els.notifyConditions) {
          els.notifyConditions.classList.toggle('is-muted', !bhState.prefs.notify);
        }
        saveBountyPrefs();
        renderBountyHunter();
        updateBountyWatchStatusText();
        host.ui.renderAll();
      });
    });

    [
      [els.minPerMInput, 'minPerM'],
      [els.minPoolInput, 'minPool'],
    ].forEach(([inp, key]) => {
      if (!inp) return;
      inp.addEventListener('input', () => {
        const v = Number(inp.value);
        bhState.prefs[key] = Number.isFinite(v) && v >= 0 ? v : 0;
        saveBountyPrefs();
        renderBountyHunter();
        host.ui.renderAll();
      });
    });

    if (els.testAlertBtn) {
      els.testAlertBtn.addEventListener('click', async () => {
        await host.notify.ensureNotifPermission();
        host.notify.sendToolagenAlert({
          title: 'Toolagen — Bounty Hunter Test Alert',
          body: 'Alerts are armed! You will be notified when an MU contract or ordered bounty goes live.',
          playSound: true,
          tag: 'toolagen-bh-test',
          channel: 'bounty',
        });
      });
    }

    if (els.resetSeenBtn) {
      els.resetSeenBtn.addEventListener('click', () => {
        bhState.clearedListings = {};
        bhState.notifiedKeys.clear();
        saveClearedListings();
        saveNotifiedKeys();
        host.native.clearNativeFiredKey('bounty');
        renderBountyHunter();
        host.ui.renderAll();
      });
    }

    if (els.otherHeader) {
      const toggleOther = () => {
        bhState.otherCollapsed = !bhState.otherCollapsed;
        els.otherPanel.classList.toggle('is-collapsed', bhState.otherCollapsed);
        els.bodyOther.hidden = bhState.otherCollapsed;
        els.otherHeader.setAttribute('aria-expanded', String(!bhState.otherCollapsed));
        els.foldOther.textContent = bhState.otherCollapsed ? 'Show ▾' : 'Hide ▴';
      };
      els.otherHeader.addEventListener('click', toggleOther);
      els.otherHeader.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          toggleOther();
        }
      });
    }

    return {
      init() {
        loadBountyPrefs();
        renderBountyHunter();
        updateBountyWatchStatusText();
      },
      onActivate({ skipAutoCarry }) {
        if (skipAutoCarry || bhState.scanning) return;
        const apiKey = host.api.getActiveApiKey();
        if (
          host.state.mode === 'live' &&
          host.state.player.userId &&
          bhState.loadedUserId !== host.state.player.userId
        ) {
          runBountyScan({ refreshPlayer: false, isManual: true });
        } else if (host.state.mode !== 'live' && !bhState.data && apiKey) {
          host.player.handleLoadPlayer(null, { forcedIdentifier: '' });
        } else if (host.state.mode !== 'live' && !bhState.data) {
          host.ui.setConnectionCollapsed(false);
        }
      },
      onRender() {
        renderBountySummaryChips();
      },
      onTick(nowMs) {
        if (bhState.watching) updateBountyWatchStatusText();
        if (bhState.data && host.state.activeView === 'bounty') {
          const spans = document.querySelectorAll('[data-bh-countdown-ms]');
          let needsFullRender = false;
          spans.forEach((sp) => {
            const effMs = Number(sp.dataset.bhCountdownMs);
            if (!effMs) return;
            if (effMs <= nowMs) {
              needsFullRender = true;
            } else {
              sp.textContent = `Live in ${fmtCountdownLong(effMs - nowMs)} (${fmtHHMM(effMs)})`;
            }
          });
          if (needsFullRender) renderBountyHunter();
        }
      },
      onPlayerLoaded({ result, switchedPlayer, isActiveTool }) {
        const nextUserId = result?.player?.userId || '';
        if (nextUserId && bhState.loadedUserId && bhState.loadedUserId !== nextUserId) {
          bhState.data = null;
          bhState.loadedUserId = '';
          bhState.notifiedKeys.clear();
          saveNotifiedKeys();
          renderBountyHunter();
        }
        if (switchedPlayer) {
          host.native.clearNativeFiredKey('bounty');
        }
        if (isActiveTool && nextUserId) {
          runBountyScan({ refreshPlayer: false, isManual: true });
        }
      },
      onApiKeyVerified({ isInitialRestore, isActiveTool }) {
        if (!isInitialRestore && isActiveTool && host.state.mode !== 'live') {
          host.player.handleLoadPlayer(null, { forcedIdentifier: '' });
        }
      },
      mergeNativeFired(nativeFired) {
        if (!Array.isArray(nativeFired?.bountyKeys)) return false;
        let added = 0;
        nativeFired.bountyKeys.forEach((k) => {
          if (k && !bhState.notifiedKeys.has(String(k))) {
            bhState.notifiedKeys.add(String(k));
            added += 1;
          }
        });
        if (added > 0) {
          host.notify.recordFiredNotification({
            title: added === 1 ? 'New Bounty Hunter alert' : `${added} new Bounty Hunter alerts`,
            body: 'An active MU contract or ordered bounty triggered while in background.',
            tag: `native-bounty-${Date.now()}`,
            channel: 'bounty',
          });
          return true;
        }
        return false;
      },
      getNativeAlertConfig() {
        const isLive = host.state.mode === 'live' && Boolean(host.state.player.userId);
        return {
          enabled: Boolean(bhState.prefs.notify && isLive),
          contracts: Boolean(bhState.prefs.contracts),
          orders: Boolean(bhState.prefs.orders),
          upcoming: Boolean(bhState.prefs.upcoming),
          buffOnly: Boolean(bhState.prefs.buffOnly),
          readyOnly: Boolean(bhState.prefs.readyOnly),
          minPerM: Math.max(0, Number(bhState.prefs.minPerM) || 0),
          minPool: Math.max(0, Number(bhState.prefs.minPool) || 0),
          notifiedKeys: Array.from(bhState.notifiedKeys).slice(-60),
        };
      },
      getActiveNotifications(nowMs) {
        const isLive = host.state.mode === 'live' && Boolean(host.state.player.userId);
        const onAndroid = host.native.isAndroidApp();
        const bountyActive = bhState.prefs.notify && (bhState.watching || (onAndroid && isLive));
        if (!bountyActive) return [];

        const targets = [];
        if (bhState.prefs.contracts) targets.push('MU contracts');
        if (bhState.prefs.orders) targets.push('Ordered bounties');
        const gates = [];
        if (bhState.prefs.buffOnly) gates.push('Buffed');
        if (bhState.prefs.readyOnly) gates.push('HP/Food ready');
        const timingStr = bhState.watching
          ? `Next scan in ${host.ui.fmtCountdown(Math.max(0, bhState.nextScanAtMs - nowMs))}`
          : 'Background sync (15m)';

        return [
          {
            id: 'bounty:watch',
            tool: 'bounty',
            toolLabel: 'Bounty Hunter',
            title: targets.length ? targets.join(' & ') : 'Bounty alerts',
            meta: `${timingStr}${gates.length ? ` · ${gates.join(', ')}` : ''}`,
            tone: 'armed',
            onDisable() {
              if (bhState.watching) {
                setBountyWatching(false);
              } else {
                bhState.prefs.notify = false;
                if (els.chkNotify) els.chkNotify.checked = false;
                if (els.notifyConditions) els.notifyConditions.classList.add('is-muted');
                saveBountyPrefs();
                host.ui.renderAll();
              }
            },
          },
        ];
      },
      isBusy() {
        return bhState.scanning;
      },
    };
  },
};
