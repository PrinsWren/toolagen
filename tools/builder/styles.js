/**
 * Toolagen — Skill Builder Scoped Styles (WRN-06 Field Unit Native)
 *
 * Strictly scoped under `.bld-*` and mapped onto existing Toolagen semantic
 * CSS tokens so Light (Ceramic Stone-Clay) and Dark (Anodized Graphite) themes
 * render natively without editing `css/styles.css`.
 */

export const BUILDER_SCOPED_CSS = `
.bld-root {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.bld-panel-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 10px;
}

.bld-eyebrow {
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--text-muted);
}

.bld-head-left,
.bld-head-right {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
}

/* === 1. Hero Current Overview (6 KPI Cards) === */
.bld-kpi-grid {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 8px;
}

@media (max-width: 1080px) {
  .bld-kpi-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}

@media (max-width: 560px) {
  .bld-kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}

.bld-kpi-card {
  position: relative;
  overflow: hidden;
  padding: 10px 11px;
  border-radius: var(--radius-md);
  background: var(--fu-well, var(--surface-inset));
  border: 1px solid var(--fu-well-border, var(--border));
  box-shadow: inset 0 1px 4px var(--fu-well-inset, rgba(0, 0, 0, 0.08));
  min-width: 0;
}

.bld-kpi-bar {
  position: absolute;
  top: 0; left: 0; right: 0;
  height: 3px;
}

.bld-kpi-label {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.bld-kpi-val-row {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 5px;
  margin-top: 3px;
}

.bld-kpi-val {
  font-family: var(--font-mono);
  font-size: 18px;
  font-weight: 700;
  line-height: 1.15;
  color: var(--text);
  font-variant-numeric: tabular-nums;
}

.bld-kpi-val.is-pos { color: var(--safe-text, var(--safe)); }
.bld-kpi-val.is-neg { color: var(--health-text, var(--health)); }

.bld-kpi-sub {
  font-size: 11px;
  color: var(--text-dim);
  margin-top: 3px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.bld-delta-pill {
  font-family: var(--font-mono);
  font-size: 10.5px;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 4px;
  white-space: nowrap;
}

.bld-delta-pill.is-pos {
  background: var(--safe-dim);
  color: var(--safe-text, var(--safe));
  border: 1px solid var(--safe-border);
}

.bld-delta-pill.is-neg {
  background: var(--health-dim);
  color: var(--health-text, var(--health));
  border: 1px solid var(--health-border);
}

.bld-delta-pill.is-warn {
  background: var(--warn-dim);
  color: var(--warn-text, var(--warn));
  border: 1px solid var(--warn-border);
}

.bld-delta-pill.is-pri {
  background: var(--accent-dim);
  color: var(--accent-text, var(--accent));
  border: 1px solid var(--accent-border);
}

.bld-delta-pill.is-info {
  background: rgba(59, 130, 246, 0.14);
  color: #3b82f6;
  border: 1px solid rgba(59, 130, 246, 0.36);
}

/* Effective combat strip + cashflow bar */
.bld-combat-strip {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 14px;
  margin-top: 10px;
  padding-top: 9px;
  border-top: 1px solid var(--border);
  font-family: var(--font-mono);
  font-size: 11.5px;
  color: var(--text-muted);
}

.bld-combat-stats {
  display: flex;
  flex-wrap: wrap;
  gap: 5px 12px;
}

.bld-combat-stats strong { color: var(--text); }
.bld-combat-stats .is-over { color: var(--safe-text, var(--safe)); }

.bld-cashbar {
  display: flex;
  height: 6px;
  width: 100%;
  border-radius: 999px;
  overflow: hidden;
  background: var(--bar-track-bg, var(--border));
  margin-top: 6px;
}

.bld-cashbar-eco { background: #3b82f6; height: 100%; transition: width 0.15s ease; }
.bld-cashbar-fight { background: var(--safe); height: 100%; transition: width 0.15s ease; }

/* === 2. Quick Target & Minimum Pill Bar === */
.bld-quick-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
  padding: 10px 14px;
}

@media (max-width: 560px) {
  .bld-quick-bar {
    gap: 6px 10px;
    padding: 9px 11px;
  }
}

.bld-pill-group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
}

.bld-group-label {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-muted);
  margin-right: 2px;
}

.bld-pill {
  font-family: var(--font-mono);
  font-size: 11.5px;
  font-weight: 600;
  padding: 4px 9px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--fu-key-border, var(--border));
  background: var(--fu-key, var(--surface-elevated));
  color: var(--text);
  box-shadow: 0 1px 0 var(--fu-key-lip, var(--border-strong));
  cursor: pointer;
  transition: border-color 0.12s ease, background 0.12s ease, color 0.12s ease;
}

.bld-pill:hover { border-color: var(--accent); }
.bld-pill.is-sm { font-size: 10.5px; padding: 2px 6px; }

.bld-pill.is-active {
  background: var(--accent);
  color: var(--on-accent);
  border-color: var(--accent);
}

.bld-pill.is-warn-on {
  background: var(--warn-dim);
  color: var(--warn-text, var(--warn));
  border-color: var(--warn-border);
}

/* === 3. Press-and-Go Preset Deck === */
.bld-solver-deck {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.bld-preset-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 8px;
}

@media (max-width: 980px) {
  .bld-preset-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}

@media (max-width: 560px) {
  .bld-preset-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}

.bld-solver-btn {
  position: relative;
  overflow: hidden;
  text-align: left;
  padding: 10px 12px 10px 13px;
  border-radius: var(--radius-md);
  border: 1px solid var(--fu-key-border, var(--border));
  background: var(--fu-key, var(--surface));
  color: var(--text);
  box-shadow: 0 2px 0 var(--fu-key-lip, var(--border-strong));
  cursor: pointer;
  transition: border-color 0.14s ease, transform 0.08s ease, box-shadow 0.14s ease, background 0.14s ease;
}

.bld-solver-btn::before {
  content: '';
  position: absolute;
  top: 0; left: 0; bottom: 0;
  width: 3px;
  background: var(--preset-tone, var(--accent));
  opacity: 0.72;
  transition: opacity 0.14s ease;
}

.bld-solver-btn:hover {
  border-color: var(--preset-tone, var(--accent));
  transform: translateY(-1px);
}

.bld-solver-btn:hover::before,
.bld-solver-btn.is-active::before {
  opacity: 1;
}

.bld-solver-btn:active { transform: translateY(1px); }

.bld-solver-btn.is-active {
  border-color: var(--preset-tone, var(--accent));
  background: color-mix(in srgb, var(--preset-tone, var(--accent)) 9%, var(--fu-key, var(--surface)));
  box-shadow: 0 0 0 1px var(--preset-tone, var(--accent)), 0 2px 0 var(--fu-key-lip, var(--border-strong));
}

.bld-solver-btn-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.bld-solver-title { font-size: 13px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

.bld-solver-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  flex-shrink: 0;
}

.bld-solver-caret {
  font-size: 11px;
  color: var(--text-muted);
  flex-shrink: 0;
}

.bld-solver-sub {
  font-family: var(--font-mono);
  font-size: 10.5px;
  color: var(--text-muted);
  margin-top: 3px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.bld-util-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 10px;
}

.bld-solver-utils {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-left: auto;
}

/* Compact Applied Preset Status Strip */
.bld-applied-strip {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  padding: 8px 12px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-strong);
  background: var(--surface);
  font-size: 12px;
}

.bld-applied-strip.is-war { border-color: var(--accent-border); background: color-mix(in srgb, var(--accent) 6%, var(--surface)); }
.bld-applied-strip.is-eco { border-color: var(--safe-border); background: color-mix(in srgb, var(--safe) 6%, var(--surface)); }
.bld-applied-strip.is-sust { border-color: rgba(6, 182, 212, 0.42); background: color-mix(in srgb, #06b6d4 7%, var(--surface)); }
.bld-applied-strip.is-gear { border-color: rgba(59, 130, 246, 0.42); background: color-mix(in srgb, #3b82f6 7%, var(--surface)); }

.bld-applied-left {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 7px 10px;
  min-width: 0;
}

.bld-applied-meta {
  font-family: var(--font-mono);
  font-size: 11.5px;
  color: var(--text);
}

.bld-applied-note {
  font-size: 11px;
  color: var(--text-muted);
}

/* Reworked Next Levels Dropdown */
.bld-next-dropdown {
  padding: 12px 14px;
  border-radius: var(--radius-md);
  border: 1px solid var(--warn-border);
  background: var(--surface);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.16);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.bld-next-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--border);
}

.bld-next-title-wrap {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.bld-next-title {
  font-size: 13.5px;
  font-weight: 700;
  color: var(--text);
}

.bld-next-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.bld-seg {
  display: inline-flex;
  padding: 2px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-strong);
  background: var(--surface-inset);
  gap: 2px;
}

.bld-seg-btn {
  border: 0;
  background: transparent;
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 700;
  padding: 3px 9px;
  border-radius: 3px;
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease;
}

.bld-seg-btn:hover { color: var(--text); }
.bld-seg-btn.is-active.is-war { background: var(--accent); color: var(--on-accent); }
.bld-seg-btn.is-active.is-sust { background: #0891b2; color: #fff; }
.bld-seg-btn.is-active.is-eco { background: var(--safe); color: #fff; }

.bld-next-select {
  padding: 4px 8px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-strong);
  background: var(--surface-inset);
  color: var(--text);
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.bld-next-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.bld-next-row {
  display: grid;
  grid-template-columns: 108px minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px 12px;
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border);
  background: var(--fu-well, var(--surface-inset));
}

@media (max-width: 680px) {
  .bld-next-row { grid-template-columns: 1fr; gap: 6px; }
}

.bld-next-lvl-col {
  display: flex;
  align-items: center;
  gap: 6px;
  font-family: var(--font-mono);
}

.bld-next-lvl-badge {
  font-size: 11.5px;
  font-weight: 800;
  color: var(--text);
  min-width: 44px;
}

.bld-next-res {
  font-size: 10px;
  font-weight: 700;
  padding: 1px 5px;
  border-radius: 3px;
  background: var(--surface);
  border: 1px solid var(--border);
  color: var(--text-muted);
}

.bld-next-res.is-mast {
  background: rgba(245, 158, 11, 0.14);
  border-color: rgba(245, 158, 11, 0.4);
  color: #f59e0b;
}

.bld-next-picks {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
}

.bld-pick-chip {
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 600;
  padding: 2px 7px;
  border-radius: 4px;
  background: var(--accent-dim);
  border: 1px solid var(--accent-border);
  color: var(--text);
}

.bld-pick-chip.is-mast {
  background: rgba(245, 158, 11, 0.14);
  border-color: rgba(245, 158, 11, 0.45);
  color: #f59e0b;
}

.bld-pick-chip.is-hold {
  background: var(--warn-dim);
  border-color: var(--warn-border);
  color: var(--warn-text, var(--warn));
}

.bld-next-right {
  display: flex;
  align-items: center;
  gap: 8px;
  font-family: var(--font-mono);
  font-size: 11px;
  white-space: nowrap;
}

.bld-next-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 7px;
  border-top: 1px solid var(--border);
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--text-muted);
}

/* Inline Save / Saved / Share Drawer */
.bld-inline-drawer {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-strong);
  background: var(--surface);
  font-size: 12px;
}

.bld-inline-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.bld-text-input {
  flex: 1 1 200px;
  min-width: 140px;
  padding: 5px 8px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-strong);
  background: var(--surface-inset);
  color: var(--text);
  font-family: var(--font-mono);
  font-size: 12px;
}

.bld-saved-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 8px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-strong);
  background: var(--fu-well, var(--surface-inset));
  font-size: 11.5px;
}

.bld-saved-chip button {
  border: 0;
  background: transparent;
  padding: 0;
  color: inherit;
  cursor: pointer;
  font-weight: 600;
}

/* Verdict Strip */
.bld-verdict {
  padding: 12px 14px;
  border-radius: var(--radius-md);
  border: 1px solid var(--accent-border);
  background: var(--surface);
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.bld-verdict-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.bld-verdict-title-wrap {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.bld-verdict-title {
  font-size: 14px;
  font-weight: 700;
  color: var(--text);
}

.bld-verdict-body {
  margin: 0;
  font-size: 12.5px;
  color: var(--text-muted);
  line-height: 1.45;
}

.bld-verdict-chips {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}

@media (max-width: 680px) {
  .bld-verdict-chips { grid-template-columns: 1fr; }
}

.bld-vchip {
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border);
  background: var(--fu-well, var(--surface-inset));
  font-family: var(--font-mono);
  font-size: 11.5px;
}

.bld-vchip.is-hi {
  border-color: var(--warn-border);
  background: var(--warn-dim);
}

.bld-vchip-lbl {
  font-size: 10.5px;
  color: var(--text-muted);
  font-weight: 600;
}

.bld-vchip-val {
  color: var(--text);
  font-weight: 700;
  margin-top: 2px;
}

/* Frontier trade-off strip */
.bld-frontier-strip {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
}

@media (max-width: 680px) {
  .bld-frontier-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}

.bld-frontier-btn {
  text-align: left;
  padding: 7px 9px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border);
  background: var(--surface-inset);
  color: var(--text);
  cursor: pointer;
  font-family: var(--font-mono);
  font-size: 11px;
  transition: border-color 0.12s ease;
}

.bld-frontier-btn:hover { border-color: var(--accent); }
.bld-frontier-btn.is-active {
  border-color: var(--accent);
  background: var(--accent-dim);
}

.bld-frontier-lbl { font-weight: 700; font-family: var(--font-sans); font-size: 11.5px; }
.bld-frontier-vals { color: var(--text-muted); margin-top: 2px; }

.bld-math-box {
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border);
  background: var(--surface-inset);
  font-family: var(--font-mono);
  font-size: 11.5px;
  color: var(--text);
  line-height: 1.55;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.bld-math-title {
  font-family: var(--font-sans);
  font-weight: 700;
  font-size: 12px;
  margin-bottom: 2px;
}

/* === 4. Collapsible Settings & Locks Drawer === */
.bld-details {
  padding: 0;
  overflow: hidden;
}

.bld-details-summary {
  list-style: none;
  cursor: pointer;
  padding: 11px 14px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 13px;
  font-weight: 700;
  user-select: none;
}

.bld-details-summary::-webkit-details-marker { display: none; }
.bld-details-summary:hover { background: var(--hover-bg); }

.bld-summary-meta {
  font-family: var(--font-mono);
  font-size: 11.5px;
  font-weight: 500;
  color: var(--text-muted);
}

.bld-settings-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px;
  padding: 14px;
  border-top: 1px solid var(--border);
  font-size: 12px;
}

@media (max-width: 980px) {
  .bld-settings-grid { grid-template-columns: 1fr; }
}

.bld-settings-col {
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.bld-col-title {
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--text-muted);
}

.bld-setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.bld-setting-hint {
  font-size: 11px;
  color: var(--text-dim);
  margin-top: -5px;
}

.bld-setting-input {
  width: 82px;
  padding: 4px 7px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-strong);
  background: var(--surface-inset);
  color: var(--text);
  font-family: var(--font-mono);
  font-size: 12px;
  text-align: right;
}

.bld-range {
  width: 100%;
  accent-color: var(--accent);
  cursor: pointer;
}

.bld-chk-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.bld-chk-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
}

.bld-chk-val {
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--safe-text, var(--safe));
}

.bld-chk-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.bld-lock-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.bld-lock-chip {
  font-family: var(--font-mono);
  font-size: 11px;
  padding: 3px 6px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border);
  background: var(--surface-inset);
  color: var(--text-muted);
  cursor: pointer;
}

.bld-lock-chip.is-locked {
  background: var(--warn-dim);
  color: var(--warn-text, var(--warn));
  border-color: var(--warn-border);
  font-weight: 700;
}

/* === 5. Main Workspace: Tactical Operator Paperdoll + Interactive Skill Pips === */
.bld-workspace {
  display: grid;
  grid-template-columns: minmax(0, 5.2fr) minmax(0, 6.8fr);
  gap: 12px;
  align-items: start;
}

@media (max-width: 1020px) {
  .bld-workspace { grid-template-columns: 1fr; }
}

.bld-paperdoll-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 156px minmax(0, 1fr);
  gap: 8px;
  align-items: center;
}

@media (max-width: 580px) {
  .bld-paperdoll-grid { grid-template-columns: 1fr 1fr; }
  .bld-paperdoll-center {
    grid-column: 1 / -1;
    order: -1;
    padding-bottom: 6px;
  }
}

.bld-slot-col {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.bld-slot-card {
  padding: 7px 8px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border);
  border-left-width: 3px;
  background: var(--fu-well, var(--surface-inset));
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  transition: border-color 0.12s ease, box-shadow 0.12s ease;
}

.bld-slot-card:hover {
  border-color: var(--accent);
}

.bld-slot-card.is-common { border-left-color: #9ca3af; }
.bld-slot-card.is-uncommon { border-left-color: #22c55e; }
.bld-slot-card.is-rare { border-left-color: #3b82f6; }
.bld-slot-card.is-epic { border-left-color: #a855f7; }
.bld-slot-card.is-legendary { border-left-color: #f59e0b; }
.bld-slot-card.is-mythic { border-left-color: #ef4444; }

.bld-slot-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  font-size: 10.5px;
  color: var(--text-muted);
}

.bld-slot-name-wrap {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  font-weight: 600;
}

.bld-slot-lock {
  border: 0;
  background: transparent;
  padding: 0;
  cursor: pointer;
  font-size: 12px;
  line-height: 1;
  opacity: 0.72;
}

.bld-slot-lock:hover,
.bld-slot-lock.is-locked { opacity: 1; }

.bld-slot-select {
  width: 100%;
  padding: 2px 4px;
  border-radius: 3px;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text);
  font-size: 11.5px;
  font-weight: 600;
}

.bld-slot-meta {
  display: flex;
  justify-content: space-between;
  gap: 4px;
  font-family: var(--font-mono);
  font-size: 10.5px;
  color: var(--text-dim);
}

.bld-slot-diff {
  font-family: var(--font-mono);
  font-size: 10px;
  font-weight: 700;
  color: var(--accent-text, var(--accent));
}

.bld-rolled-tag {
  font-family: var(--font-mono);
  font-size: 9.5px;
  padding: 0 3px;
  border-radius: 2px;
  background: var(--safe-dim);
  color: var(--safe-text, var(--safe));
}

/* Tactical Operator SVG Stage */
.bld-paperdoll-center {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 8px 4px;
  border-radius: var(--radius-md);
  background: radial-gradient(circle at 50% 42%, var(--accent-dim), transparent 68%);
  border: 1px solid var(--border);
}

.bld-doll-svg {
  width: 100%;
  max-width: 162px;
  height: auto;
  display: block;
}

.bld-doll-part {
  cursor: pointer;
  transition: opacity 0.14s ease, filter 0.14s ease;
}

.bld-doll-part:hover,
.bld-doll-part.is-hovered {
  filter: drop-shadow(0 0 6px var(--accent)) brightness(1.12);
}

.bld-wear-readout {
  font-family: var(--font-mono);
  font-size: 10.5px;
  text-align: center;
  line-height: 1.4;
}

.bld-wear-readout .is-cost { color: var(--health-text, var(--health)); }
.bld-wear-readout .is-refund { color: var(--safe-text, var(--safe)); }

/* Skill Pips Board */
.bld-skills-split {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

@media (max-width: 600px) {
  .bld-skills-split { grid-template-columns: 1fr; }
}

.bld-skill-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.bld-skill-row {
  padding: 6px 8px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border);
  background: var(--fu-well, var(--surface-inset));
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.bld-skill-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 12px;
}

.bld-skill-left {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}

.bld-skill-name {
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.bld-skill-lvl {
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--text-muted);
}

.bld-skill-right {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
  font-family: var(--font-mono);
  font-size: 10.5px;
  color: var(--text-muted);
}

.bld-skill-cost {
  font-size: 10px;
  color: var(--text-dim);
  min-width: 24px;
  text-align: right;
  margin-right: 1px;
}

.bld-step-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 21px;
  height: 21px;
  padding: 0;
  border-radius: 4px;
  border: 1px solid var(--border-strong);
  background: var(--surface);
  color: var(--text);
  font-family: var(--font-mono);
  font-size: 13px;
  font-weight: 700;
  line-height: 1;
  cursor: pointer;
  transition: border-color 0.1s ease, background 0.1s ease, color 0.1s ease;
}

.bld-step-btn:hover:not(:disabled) {
  border-color: var(--accent);
  background: var(--accent-dim);
}

.bld-step-btn.is-plus:hover:not(:disabled) {
  border-color: var(--accent);
  color: var(--accent-text, var(--accent));
}

.bld-step-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.bld-mast-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 21px;
  padding: 0 5px;
  border-radius: 4px;
  border: 1px solid rgba(245, 158, 11, 0.5);
  background: rgba(245, 158, 11, 0.18);
  color: #f59e0b;
  font-family: var(--font-mono);
  font-size: 10.5px;
  font-weight: 800;
  line-height: 1;
  cursor: pointer;
  transition: background 0.1s ease, border-color 0.1s ease;
}

.bld-mast-badge:hover {
  background: rgba(245, 158, 11, 0.28);
  border-color: #f59e0b;
}

.bld-mast-plus {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 21px;
  padding: 0 5px;
  border-radius: 4px;
  border: 1px solid rgba(245, 158, 11, 0.45);
  background: rgba(245, 158, 11, 0.11);
  color: #f59e0b;
  font-family: var(--font-mono);
  font-size: 10.5px;
  font-weight: 800;
  line-height: 1;
  cursor: pointer;
  transition: background 0.1s ease, border-color 0.1s ease;
}

.bld-mast-plus:hover:not(:disabled) {
  background: rgba(245, 158, 11, 0.24);
  border-color: #f59e0b;
}

.bld-mast-plus:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.bld-pips {
  display: grid;
  grid-template-columns: repeat(10, minmax(0, 1fr));
  gap: 3px;
}

.bld-pip {
  height: 10px;
  border-radius: 2px;
  border: 1px solid var(--border-strong);
  background: var(--bar-track-bg, var(--border));
  padding: 0;
  cursor: pointer;
  transition: transform 0.08s ease;
}

.bld-pip:hover { transform: scaleY(1.25); }
.bld-pip.is-on { background: var(--accent); border-color: var(--accent); }
.bld-pip.is-eco { background: var(--safe); border-color: var(--safe); }

.bld-pip.is-rec,
.bld-pip.is-ghost-add {
  background: var(--safe-dim);
  border-color: var(--safe);
  box-shadow: 0 0 0 1px var(--safe);
  animation: bldPipPulse 1.5s ease-in-out infinite;
}

.bld-pip.is-rec {
  background: var(--warn-dim);
  border-color: var(--warn);
  box-shadow: 0 0 0 1px var(--warn);
}

.bld-pip.is-ghost-rem {
  background: var(--health-dim);
  border-color: var(--health);
}

@keyframes bldPipPulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.48; }
}

.bld-skill-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-family: var(--font-mono);
  font-size: 10px;
  color: var(--text-dim);
}

.bld-heat-track {
  flex: 1;
  height: 3px;
  border-radius: 999px;
  background: var(--bar-track-bg, var(--border));
  overflow: hidden;
}

.bld-heat-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--accent);
}

/* === 6. Daily Ledger Footer === */
.bld-ledger-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  padding: 12px 14px;
  border-top: 1px solid var(--border);
  font-family: var(--font-mono);
  font-size: 11.5px;
}

@media (max-width: 640px) {
  .bld-ledger-grid { grid-template-columns: 1fr; }
}

.bld-ledger-col {
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border);
  background: var(--fu-well, var(--surface-inset));
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.bld-ledger-head {
  display: flex;
  justify-content: space-between;
  font-family: var(--font-sans);
  font-weight: 700;
  font-size: 12px;
  padding-bottom: 5px;
  border-bottom: 1px solid var(--border);
}

.bld-ledger-head.is-cost { color: var(--health-text, var(--health)); }
.bld-ledger-head.is-inc { color: var(--safe-text, var(--safe)); }

.bld-ledger-row {
  display: flex;
  justify-content: space-between;
  gap: 8px;
}

.bld-ledger-row span:first-child { color: var(--text-muted); }
`;
