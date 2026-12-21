/**
 * Toolagen — MU Helper Tool Module
 */

import { scanMuHelpRequests } from './api.js?v=1.0.28-dev';

const STORAGE_KEY_PREFS = 'toolagen_muhelper_prefs_v1';

const playerMetaHtml = `
            <span class="meta-chip">MU <strong id="muh-stat-mu">—</strong></span>
            <span class="meta-chip">Buff <strong id="muh-stat-buff">Inactive</strong></span>
            <span class="meta-chip">Debuff <strong id="muh-stat-debuff">None</strong></span>
            <span class="meta-chip">Unhelped <strong class="mono" id="muh-stat-unhelped">0</strong></span>
`;

const templateHtml = `
      <section class="panel" aria-labelledby="muh-heading">
        <div class="panel-header">
          <div>
            <h2 class="panel-title" id="muh-heading">MU Helper</h2>
          </div>
          <div class="bh-actions-bar">
            <select id="muh-interval-select" class="ga-select bh-interval-select" aria-label="MU Helper watch interval">
              <option value="120" selected>Every 2 min</option>
              <option value="300">Every 5 min</option>
              <option value="600">Every 10 min</option>
            </select>
            <button type="button" class="btn btn-ghost" id="btn-muh-watch" aria-pressed="false">Watch: Off</button>
            <button type="button" class="btn btn-primary" id="btn-muh-scan">Scan Now</button>
          </div>
        </div>

        <div class="bh-config-split">
          <div class="bh-config-group">
            <div class="bh-group-head">
              <span class="bh-group-title">Request Filters</span>
              <span class="bh-group-tag">Who to show &amp; ping</span>
            </div>
            <div class="bh-group-list">
              <label class="checkbox-label">
                <input type="checkbox" id="muh-chk-unhelped-only" checked />
                <span>Only requests I haven't helped yet</span>
              </label>
              <label class="checkbox-label">
                <input type="checkbox" id="muh-chk-req-buffed" />
                <span>Requester is buffed</span>
              </label>
              <label class="checkbox-label">
                <input type="checkbox" id="muh-chk-req-not-debuffed" />
                <span>Requester is not debuffed</span>
              </label>
            </div>
          </div>

          <div class="bh-config-group" id="muh-notify-group">
            <div class="bh-group-head">
              <span class="bh-group-title">Notification Rules</span>
              <span class="bh-group-tag">When to alert</span>
            </div>
            <div class="bh-group-list">
              <label class="checkbox-label bh-notify-master">
                <input type="checkbox" id="muh-chk-notify" checked />
                <span>Send browser alerts &amp; chime</span>
              </label>
              <div class="bh-notify-conditions" id="muh-notify-conditions">
                <label class="checkbox-label">
                  <input type="checkbox" id="muh-chk-self-buffed" />
                  <span>Only notify when I am buffed</span>
                </label>
                <label class="checkbox-label">
                  <input type="checkbox" id="muh-chk-self-not-debuffed" />
                  <span>Only notify when I am not debuffed</span>
                </label>
              </div>
            </div>
          </div>
        </div>

        <div class="bh-meta-footer">
          <span class="mono" id="muh-watch-status">Idle · Click Scan Now or turn Watch On</span>
          <div class="bh-footer-btns">
            <button type="button" class="btn btn-ghost edge-notify-mini-btn" id="btn-muh-test-alert">Test alert</button>
            <button type="button" class="btn btn-ghost edge-notify-mini-btn" id="btn-muh-reset-seen" hidden>Reset seen</button>
          </div>
        </div>
      </section>

      <div class="ga-empty-state" id="muh-empty-prompt">
        <p>Select a player above and add your Private API key (top-right API menu) to scan your MU's help requests.</p>
      </div>

      <section class="panel" id="muh-requests-panel" hidden aria-labelledby="muh-requests-heading">
        <div class="panel-header">
          <div>
            <h3 class="panel-title" id="muh-requests-heading">MU Help Requests</h3>
          </div>
          <div class="emp-header-actions">
            <span class="ga-badge" id="muh-requests-count">0 requests</span>
            <a class="btn btn-ghost edge-notify-mini-btn ga-open-link" id="muh-open-mu-link" href="https://app.warera.io/" target="_blank" rel="noopener noreferrer" hidden>Open MU ↗</a>
          </div>
        </div>
        <div class="emp-rec-list" id="muh-requests-list"></div>
      </section>
`;

export default {
  id: 'muhelper',
  name: 'MU Helper',
  shortName: 'MU Helper',
  pageTitle: 'Toolagen — MU Helper',
  category: 'war',
  homeTag: 'MU Help Alerts',
  description: "Scan your MU's help requests and ping when teammates need help, with buffed and not-debuffed filters.",
  homeCta: 'Open helper →',
  usesPlayerBar: true,
  supportsManualOverride: false,
  supportsDemoMode: false,
  supportsNotifications: true,
  suppressDefaultLoadBanner: true,
  nativeAlertKey: 'muHelper',
  playerMetaHtml,
  templateHtml,

  create(host) {
    const els = {
      statMu: document.getElementById('muh-stat-mu'),
      statBuff: document.getElementById('muh-stat-buff'),
      statDebuff: document.getElementById('muh-stat-debuff'),
      statUnhelped: document.getElementById('muh-stat-unhelped'),
      intervalSelect: document.getElementById('muh-interval-select'),
      watchBtn: document.getElementById('btn-muh-watch'),
      scanBtn: document.getElementById('btn-muh-scan'),
      chkUnhelpedOnly: document.getElementById('muh-chk-unhelped-only'),
      chkReqBuffed: document.getElementById('muh-chk-req-buffed'),
      chkReqNotDebuffed: document.getElementById('muh-chk-req-not-debuffed'),
      chkSelfBuffed: document.getElementById('muh-chk-self-buffed'),
      chkSelfNotDebuffed: document.getElementById('muh-chk-self-not-debuffed'),
      chkNotify: document.getElementById('muh-chk-notify'),
      notifyConditions: document.getElementById('muh-notify-conditions'),
      watchStatus: document.getElementById('muh-watch-status'),
      testAlertBtn: document.getElementById('btn-muh-test-alert'),
      resetSeenBtn: document.getElementById('btn-muh-reset-seen'),
      emptyPrompt: document.getElementById('muh-empty-prompt'),
      requestsPanel: document.getElementById('muh-requests-panel'),
      requestsCount: document.getElementById('muh-requests-count'),
      openMuLink: document.getElementById('muh-open-mu-link'),
      requestsList: document.getElementById('muh-requests-list'),
    };

    const muhState = {
      data: null,
      scanning: false,
      loadedUserId: '',
      watching: false,
      watchTimer: null,
      nextScanAtMs: 0,
      notifiedKeys: new Set(),
      prefs: {
        unhelpedOnly: true,
        reqBuffOnly: false,
        reqNotDebuffed: false,
        selfBuffOnly: false,
        selfNotDebuffed: false,
        notify: true,
        intervalSec: 120,
      },
    };

    function loadMuHelperPrefs() {
      try {
        const raw = JSON.parse(localStorage.getItem(STORAGE_KEY_PREFS) || 'null');
        if (raw && typeof raw === 'object') {
          muhState.prefs = { ...muhState.prefs, ...raw };
        }
      } catch (_) {}
      if (els.chkUnhelpedOnly) els.chkUnhelpedOnly.checked = muhState.prefs.unhelpedOnly;
      if (els.chkReqBuffed) els.chkReqBuffed.checked = muhState.prefs.reqBuffOnly;
      if (els.chkReqNotDebuffed) els.chkReqNotDebuffed.checked = muhState.prefs.reqNotDebuffed;
      if (els.chkSelfBuffed) els.chkSelfBuffed.checked = muhState.prefs.selfBuffOnly;
      if (els.chkSelfNotDebuffed) els.chkSelfNotDebuffed.checked = muhState.prefs.selfNotDebuffed;
      if (els.chkNotify) els.chkNotify.checked = muhState.prefs.notify;
      if (els.notifyConditions) {
        els.notifyConditions.classList.toggle('is-muted', !muhState.prefs.notify);
      }
      if (els.intervalSelect) els.intervalSelect.value = String(muhState.prefs.intervalSec || 120);
    }

    function saveMuHelperPrefs() {
      try {
        localStorage.setItem(STORAGE_KEY_PREFS, JSON.stringify(muhState.prefs));
      } catch (_) {}
    }

    function isMuHelpRequesterBuffed(req, nowMs = Date.now()) {
      if (!req || !req.requesterHasBuff) return false;
      if (req.requesterBuffEndAtMs && req.requesterBuffEndAtMs <= nowMs) return false;
      return true;
    }

    function isMuHelpRequesterDebuffed(req, nowMs = Date.now()) {
      if (!req || !req.requesterHasDebuff) return false;
      if (req.requesterDebuffEndAtMs && req.requesterDebuffEndAtMs <= nowMs) return false;
      return true;
    }

    function getFilteredMuHelpRequests({ onlyUnhelped = muhState.prefs.unhelpedOnly } = {}) {
      const data = muhState.data;
      if (!data || !Array.isArray(data.requests)) return [];
      const nowMs = Date.now();
      return data.requests.filter((req) => {
        const expired = Boolean(req.isExpired || (req.expiresAtMs && req.expiresAtMs <= nowMs));
        const canHelpNow = req.canHelp && !expired;
        if (onlyUnhelped && !canHelpNow) return false;
        if (muhState.prefs.reqBuffOnly && !isMuHelpRequesterBuffed(req, nowMs)) return false;
        if (muhState.prefs.reqNotDebuffed && isMuHelpRequesterDebuffed(req, nowMs)) return false;
        return true;
      });
    }

    function renderMuHelperSummaryChips() {
      const p = host.state.player;
      const data = muhState.data;
      const nowMs = Date.now();
      const { isPlayerBuffActive, isPlayerDebuffActive, fmtCountdownLong } = host.ui;

      if (els.statMu) {
        els.statMu.textContent = data?.muName || (p.muId ? `MU ${p.muId.slice(-4)}` : 'No MU');
      }
      if (els.statBuff) {
        const buffActive = isPlayerBuffActive(p, nowMs);
        els.statBuff.textContent = buffActive
          ? p.buffEndAtMs && p.buffEndAtMs > nowMs
            ? `Active (${fmtCountdownLong(p.buffEndAtMs - nowMs)})`
            : 'Active'
          : 'Inactive';
      }
      if (els.statDebuff) {
        const debuffActive = isPlayerDebuffActive(p, nowMs);
        els.statDebuff.textContent = debuffActive
          ? p.debuffEndAtMs && p.debuffEndAtMs > nowMs
            ? `Active (${fmtCountdownLong(p.debuffEndAtMs - nowMs)})`
            : 'Active'
          : 'None';
      }
      if (els.statUnhelped) {
        const count = getFilteredMuHelpRequests({ onlyUnhelped: true }).length;
        els.statUnhelped.textContent = String(count);
      }
    }

    function renderMuHelpCard(req) {
      const { escapeHtml, fmtCountdownLong, fmtRelativeAge } = host.ui;
      const nowMs = Date.now();
      const expired = Boolean(req.isExpired || (req.expiresAtMs && req.expiresAtMs <= nowMs));
      const canHelpNow = req.canHelp && !expired;
      const buffed = isMuHelpRequesterBuffed(req, nowMs);
      const debuffed = isMuHelpRequesterDebuffed(req, nowMs);

      let statusBadge = '<span class="ga-badge">Active</span>';
      if (canHelpNow) {
        statusBadge = '<span class="ga-badge is-embedded">Needs your help</span>';
      } else if (req.isOwnRequest) {
        statusBadge = '<span class="ga-badge">Your request</span>';
      } else if (req.alreadyHelped) {
        statusBadge = '<span class="ga-badge is-embedded">Helped ✓</span>';
      } else if (req.isCompleted) {
        statusBadge = '<span class="ga-badge">Completed</span>';
      } else if (expired) {
        statusBadge = '<span class="ga-badge is-keyword">Expired</span>';
      }

      const buffBadge = buffed
        ? `<span class="ga-badge is-embedded">Buffed${req.requesterBuffEndAtMs && req.requesterBuffEndAtMs > nowMs ? ` · ${fmtCountdownLong(req.requesterBuffEndAtMs - nowMs)}` : ''}</span>`
        : '';
      const debuffBadge = debuffed
        ? `<span class="ga-badge is-danger">Debuffed${req.requesterDebuffEndAtMs && req.requesterDebuffEndAtMs > nowMs ? ` · ${fmtCountdownLong(req.requesterDebuffEndAtMs - nowMs)}` : ''}</span>`
        : '';

      const askFor = Math.max(1, req.askFor || 1);
      const received = Math.min(askFor, req.received || req.helpedCount || 0);
      const pct = Math.max(0, Math.min(100, (received / askFor) * 100));
      const lvlPart = req.requesterLevel ? ` · Lvl ${req.requesterLevel}` : '';
      const agePart = req.createdAtMs ? `Asked ${fmtRelativeAge(req.createdAtMs)}` : 'Active request';
      const leftPart =
        !expired && !req.isCompleted && req.expiresAtMs && req.expiresAtMs > nowMs
          ? ` · ${fmtCountdownLong(req.expiresAtMs - nowMs)} left`
          : '';

      return `
        <div class="emp-rec-card">
          <div class="emp-rec-top">
            <div>
              <div class="emp-rec-title">${escapeHtml(req.requesterName)}<span style="font-weight:400; color:var(--text-muted);">${lvlPart}</span></div>
              <div class="emp-rec-sub">${agePart}${leftPart}</div>
            </div>
            <div class="ga-badges">
              ${statusBadge}
              ${buffBadge}
              ${debuffBadge}
            </div>
          </div>
          <div class="muh-progress-row">
            <div class="muh-progress-track">
              <div class="muh-progress-fill" style="width:${pct}%"></div>
            </div>
            <span class="muh-progress-text mono">${received} / ${req.askFor || 0} helped</span>
          </div>
          <div class="bh-card-actions">
            <span class="emp-rec-sub">${canHelpNow ? 'Helps give +2 HP to teammate & +1 HP to you' : 'No action needed'}</span>
            <a class="btn ${canHelpNow ? 'btn-primary' : 'btn-ghost'} ga-open-link" href="${escapeHtml(req.url)}" target="_blank" rel="noopener noreferrer">Open MU ↗</a>
          </div>
        </div>
      `;
    }

    function renderMuHelper() {
      renderMuHelperSummaryChips();
      const data = muhState.data;
      if (els.resetSeenBtn) {
        els.resetSeenBtn.hidden = muhState.notifiedKeys.size === 0;
      }

      if (!data) {
        if (els.emptyPrompt) els.emptyPrompt.hidden = false;
        if (els.requestsPanel) els.requestsPanel.hidden = true;
        return;
      }

      if (els.emptyPrompt) els.emptyPrompt.hidden = true;
      if (els.requestsPanel) els.requestsPanel.hidden = false;

      if (els.openMuLink) {
        if (data.muId) {
          els.openMuLink.href = data.muUrl || `https://app.warera.io/mu/${data.muId}`;
          els.openMuLink.hidden = false;
        } else {
          els.openMuLink.hidden = true;
        }
      }

      const filtered = getFilteredMuHelpRequests();
      const unhelpedCount = getFilteredMuHelpRequests({ onlyUnhelped: true }).length;
      if (els.requestsCount) {
        els.requestsCount.textContent = muhState.prefs.unhelpedOnly
          ? `${unhelpedCount} need help`
          : `${filtered.length} ${filtered.length === 1 ? 'request' : 'requests'} · ${unhelpedCount} need help`;
      }

      if (!data.muId) {
        els.requestsList.innerHTML =
          '<div class="ga-empty-state"><p>This player is not currently in a Military Unit (MU).</p></div>';
        return;
      }

      if (filtered.length === 0) {
        const hasFilter = muhState.prefs.reqBuffOnly || muhState.prefs.reqNotDebuffed;
        const totalUnhelpedRaw = data.requests.filter((r) => r.canHelp && (!r.expiresAtMs || r.expiresAtMs > Date.now())).length;
        els.requestsList.innerHTML = `<div class="ga-empty-state"><p>${
          hasFilter && totalUnhelpedRaw > 0
            ? `No unhelped requests match your current requester filters (${totalUnhelpedRaw} other unhelped ${totalUnhelpedRaw === 1 ? 'request' : 'requests'} in ${host.ui.escapeHtml(data.muName)}).`
            : `No unhelped MU help requests in ${host.ui.escapeHtml(data.muName)} right now.`
        }</p></div>`;
        return;
      }

      els.requestsList.innerHTML = filtered.map(renderMuHelpCard).join('');
    }

    function updateMuHelperWatchStatusText() {
      if (!els.watchStatus) return;
      const { fmtHHMM, fmtCountdown, isPlayerBuffActive, isPlayerDebuffActive } = host.ui;
      if (!muhState.watching) {
        els.watchStatus.textContent = muhState.data
          ? `Last scan ${fmtHHMM(muhState.data.fetchedAt)} · Watch Off`
          : 'Idle · Click Scan Now or turn Watch On';
        return;
      }
      const rem = Math.max(0, muhState.nextScanAtMs - Date.now());
      const gateNotes = [];
      if (muhState.prefs.reqBuffOnly) gateNotes.push('Req buffed');
      if (muhState.prefs.reqNotDebuffed) gateNotes.push('Req not debuffed');
      if (muhState.prefs.selfBuffOnly) gateNotes.push(isPlayerBuffActive(host.state.player) ? 'Buff ✓' : 'Waiting for buff');
      if (muhState.prefs.selfNotDebuffed) gateNotes.push(!isPlayerDebuffActive(host.state.player) ? 'No debuff ✓' : 'Debuffed');
      const gateStr = gateNotes.length ? ` · ${gateNotes.join(', ')}` : '';
      els.watchStatus.textContent = `Watching · Next scan in ${fmtCountdown(rem)}${gateStr}`;
    }

    async function runMuHelperScan({ refreshPlayer = false, isManual = false } = {}) {
      if (muhState.scanning) return;
      if (host.state.mode !== 'live' || !host.state.player.userId) {
        if (isManual) {
          host.ui.setConnectionCollapsed(false);
          host.ui.showBanner(
            'Select and load a player above first so MU Helper knows your MU and buff/debuff status.',
            'error'
          );
        }
        return;
      }
      const apiKey = host.api.getActiveApiKey();
      if (!apiKey) {
        if (isManual || host.state.activeView === 'muhelper') {
          host.ui.showBanner(
            'MU Helper requires your WarEra Private API key (open the top-right API menu) because WarEra authenticates MU help requests.',
            'error'
          );
        }
        return;
      }

      muhState.scanning = true;
      if (els.scanBtn) {
        els.scanBtn.disabled = true;
        els.scanBtn.textContent = 'Scanning…';
      }

      try {
        const data = await scanMuHelpRequests(host.state.player, apiKey, { refreshPlayer });
        if (data.player) {
          host.player.updateLivePlayerStats(data.player, data.fetchedAt);
        }
        muhState.data = data;
        muhState.loadedUserId = host.state.player.userId;
        host.ui.updateApiCounter();

        // Notify on any newly discovered unhelped requests matching filters + self gates
        const matchingUnhelped = getFilteredMuHelpRequests({ onlyUnhelped: true });
        const nowMs = Date.now();
        const selfBuffOk = !muhState.prefs.selfBuffOnly || host.ui.isPlayerBuffActive(host.state.player, nowMs);
        const selfNotDebuffedOk = !muhState.prefs.selfNotDebuffed || !host.ui.isPlayerDebuffActive(host.state.player, nowMs);

        if (muhState.prefs.notify && selfBuffOk && selfNotDebuffedOk && matchingUnhelped.length > 0) {
          const fresh = matchingUnhelped.filter((r) => !muhState.notifiedKeys.has(r.key));
          if (fresh.length > 0) {
            fresh.forEach((r) => muhState.notifiedKeys.add(r.key));
            const first = fresh[0];
            const title =
              fresh.length === 1
                ? `MU Help Needed — ${first.requesterName}`
                : `${fresh.length} MU Help Requests Waiting`;
            const body =
              fresh.length === 1
                ? `${first.requesterName} asked for help in ${data.muName} (${first.received}/${first.askFor}). Open MU to help (+1 HP)!`
                : `${fresh.map((r) => r.requesterName).slice(0, 3).join(', ')}${fresh.length > 3 ? ` +${fresh.length - 3} more` : ''} in ${data.muName}.`;
            host.notify.sendToolagenAlert({
              title,
              body,
              playSound: true,
              tag: first.key,
              channel: 'muhelper',
              url: data.muUrl || '',
            });
          }
        }

        if (isManual) {
          host.ui.showBanner(
            `Scanned ${data.muName} — ${matchingUnhelped.length} unhelped ${matchingUnhelped.length === 1 ? 'request' : 'requests'} matching your filters.`,
            'ok'
          );
        }

        renderMuHelper();
        updateMuHelperWatchStatusText();
        host.ui.renderAll();
      } catch (err) {
        if ((err.code === 'RATE_LIMITED' || err.code === 'AUTH_ERROR' || err.code === 'API_KEY_REQUIRED') && muhState.watching) {
          setMuHelperWatching(false);
        }
        if (isManual || host.state.activeView === 'muhelper') {
          host.ui.showBanner(err.message || 'Failed to scan MU help requests.', 'error');
        }
      } finally {
        muhState.scanning = false;
        if (els.scanBtn) {
          els.scanBtn.disabled = false;
          els.scanBtn.textContent = 'Scan Now';
        }
      }
    }

    function setMuHelperWatching(enabled) {
      muhState.watching = Boolean(enabled);
      if (muhState.watchTimer) {
        clearInterval(muhState.watchTimer);
        muhState.watchTimer = null;
      }
      if (els.watchBtn) {
        els.watchBtn.classList.toggle('is-watching', muhState.watching);
        els.watchBtn.setAttribute('aria-pressed', String(muhState.watching));
        els.watchBtn.textContent = muhState.watching ? 'Watch: On' : 'Watch: Off';
      }
      if (muhState.watching) {
        const intervalMs = Math.max(60, Number(muhState.prefs.intervalSec) || 120) * 1000;
        muhState.nextScanAtMs = Date.now() + intervalMs;
        muhState.watchTimer = setInterval(() => {
          muhState.nextScanAtMs = Date.now() + intervalMs;
          runMuHelperScan({ refreshPlayer: true, isManual: false });
        }, intervalMs);
        runMuHelperScan({ refreshPlayer: true, isManual: true });
      }
      updateMuHelperWatchStatusText();
      host.notify.renderNotificationsDropdown();
    }

    if (els.scanBtn) {
      els.scanBtn.addEventListener('click', () => runMuHelperScan({ refreshPlayer: true, isManual: true }));
    }
    if (els.watchBtn) {
      els.watchBtn.addEventListener('click', async () => {
        if (!muhState.watching) {
          if (muhState.prefs.notify) await host.notify.ensureNotifPermission();
          setMuHelperWatching(true);
        } else {
          setMuHelperWatching(false);
        }
      });
    }
    if (els.intervalSelect) {
      els.intervalSelect.addEventListener('change', () => {
        muhState.prefs.intervalSec = Number(els.intervalSelect.value) || 120;
        saveMuHelperPrefs();
        if (muhState.watching) setMuHelperWatching(true);
      });
    }

    [
      [els.chkUnhelpedOnly, 'unhelpedOnly'],
      [els.chkReqBuffed, 'reqBuffOnly'],
      [els.chkReqNotDebuffed, 'reqNotDebuffed'],
      [els.chkSelfBuffed, 'selfBuffOnly'],
      [els.chkSelfNotDebuffed, 'selfNotDebuffed'],
      [els.chkNotify, 'notify'],
    ].forEach(([chk, key]) => {
      if (!chk) return;
      chk.addEventListener('change', async () => {
        muhState.prefs[key] = chk.checked;
        if (key === 'notify' && chk.checked) await host.notify.ensureNotifPermission();
        if (els.notifyConditions) {
          els.notifyConditions.classList.toggle('is-muted', !muhState.prefs.notify);
        }
        saveMuHelperPrefs();
        renderMuHelper();
        updateMuHelperWatchStatusText();
        host.ui.renderAll();
      });
    });

    if (els.testAlertBtn) {
      els.testAlertBtn.addEventListener('click', async () => {
        await host.notify.ensureNotifPermission();
        host.notify.sendToolagenAlert({
          title: 'Toolagen — MU Helper Test Alert',
          body: 'Alerts are armed! You will be notified when an MU teammate posts a help request matching your filters.',
          playSound: true,
          tag: 'toolagen-muh-test',
          channel: 'muhelper',
        });
      });
    }

    if (els.resetSeenBtn) {
      els.resetSeenBtn.addEventListener('click', () => {
        muhState.notifiedKeys.clear();
        host.native.clearNativeFiredKey('muhelper');
        renderMuHelper();
        host.ui.renderAll();
      });
    }

    return {
      init() {
        loadMuHelperPrefs();
        renderMuHelper();
        updateMuHelperWatchStatusText();
      },
      onActivate({ skipAutoCarry }) {
        if (skipAutoCarry || muhState.scanning) return;
        const apiKey = host.api.getActiveApiKey();
        if (
          host.state.mode === 'live' &&
          host.state.player.userId &&
          apiKey &&
          muhState.loadedUserId !== host.state.player.userId
        ) {
          runMuHelperScan({ refreshPlayer: false, isManual: true });
        } else if (host.state.mode !== 'live' && !muhState.data && apiKey) {
          host.player.handleLoadPlayer(null, { forcedIdentifier: '' });
        } else if (host.state.mode !== 'live' && !muhState.data) {
          host.ui.setConnectionCollapsed(false);
        }
      },
      onRender() {
        renderMuHelperSummaryChips();
      },
      onTick() {
        if (muhState.watching) updateMuHelperWatchStatusText();
      },
      onPlayerLoaded({ result, switchedPlayer, isActiveTool }) {
        const nextUserId = result?.player?.userId || '';
        if (nextUserId && muhState.loadedUserId && muhState.loadedUserId !== nextUserId) {
          muhState.data = null;
          muhState.loadedUserId = '';
          muhState.notifiedKeys.clear();
          renderMuHelper();
        }
        if (switchedPlayer) {
          host.native.clearNativeFiredKey('muhelper');
        }
        if (isActiveTool && nextUserId) {
          runMuHelperScan({ refreshPlayer: false, isManual: true });
        }
      },
      onApiKeyVerified({ isInitialRestore, isActiveTool }) {
        if (!isInitialRestore && isActiveTool) {
          if (host.state.mode === 'live' && host.state.player.userId) {
            runMuHelperScan({ refreshPlayer: false, isManual: true });
          } else {
            host.player.handleLoadPlayer(null, { forcedIdentifier: '' });
          }
        }
      },
      mergeNativeFired(nativeFired) {
        if (!Array.isArray(nativeFired?.muHelpKeys)) return false;
        let added = 0;
        nativeFired.muHelpKeys.forEach((k) => {
          if (k && !muhState.notifiedKeys.has(String(k))) {
            muhState.notifiedKeys.add(String(k));
            added += 1;
          }
        });
        if (added > 0) {
          host.notify.recordFiredNotification({
            title: added === 1 ? 'New MU Help request' : `${added} new MU Help requests`,
            body: 'A teammate posted a matching MU help request while in background.',
            tag: `native-muh-${Date.now()}`,
            channel: 'muhelper',
          });
          return true;
        }
        return false;
      },
      getNativeAlertConfig() {
        const isLive = host.state.mode === 'live' && Boolean(host.state.player.userId);
        return {
          enabled: Boolean(muhState.prefs.notify && isLive && Boolean(host.api.getActiveApiKey())),
          reqBuffOnly: Boolean(muhState.prefs.reqBuffOnly),
          reqNotDebuffed: Boolean(muhState.prefs.reqNotDebuffed),
          selfBuffOnly: Boolean(muhState.prefs.selfBuffOnly),
          selfNotDebuffed: Boolean(muhState.prefs.selfNotDebuffed),
          notifiedKeys: Array.from(muhState.notifiedKeys).slice(-60),
        };
      },
      getActiveNotifications(nowMs) {
        const isLive = host.state.mode === 'live' && Boolean(host.state.player.userId);
        const onAndroid = host.native.isAndroidApp();
        const muHelperActive =
          muhState.prefs.notify && (muhState.watching || (onAndroid && isLive && Boolean(host.api.getActiveApiKey())));
        if (!muHelperActive) return [];

        const filters = [];
        if (muhState.prefs.reqBuffOnly) filters.push('Req buffed');
        if (muhState.prefs.reqNotDebuffed) filters.push('Req not debuffed');
        if (muhState.prefs.selfBuffOnly) filters.push('I am buffed');
        if (muhState.prefs.selfNotDebuffed) filters.push('I am not debuffed');
        const timingStr = muhState.watching
          ? `Next scan in ${host.ui.fmtCountdown(Math.max(0, muhState.nextScanAtMs - nowMs))}`
          : 'Background sync (15m)';
        const unhelpedCount = muhState.data ? getFilteredMuHelpRequests({ onlyUnhelped: true }).length : null;
        const countStr = unhelpedCount != null ? ` · ${unhelpedCount} waiting` : '';

        return [
          {
            id: 'muhelper:watch',
            tool: 'muhelper',
            toolLabel: 'MU Helper',
            title: muhState.data?.muName ? `${muhState.data.muName} help requests` : 'MU help requests',
            meta: `${timingStr}${countStr}${filters.length ? ` · ${filters.join(', ')}` : ''}`,
            tone: unhelpedCount && unhelpedCount > 0 ? 'fired' : 'armed',
            onDisable() {
              if (muhState.watching) {
                setMuHelperWatching(false);
              } else {
                muhState.prefs.notify = false;
                if (els.chkNotify) els.chkNotify.checked = false;
                if (els.notifyConditions) els.notifyConditions.classList.add('is-muted');
                saveMuHelperPrefs();
                host.ui.renderAll();
              }
            },
          },
        ];
      },
      isBusy() {
        return muhState.scanning;
      },
    };
  },
};
