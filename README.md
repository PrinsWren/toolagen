# Bornagen's Warera tools (`toolagen`)

A modular, rules-compliant companion web app for **WarEra** (`warera.io`), built one tool at a time.

## Included Tools

### 1. Edging Calculator
Calculates exact **Target Health** and **Target Food (Hunger)** bars before you go inactive so you don't waste hourly regeneration while away.

- **Top-5 Player Autofill:** Type a username to get the top 5 closest WarEra players (click to fill, press **Enter** to pick the current top suggestion, or use `↑`/`↓`).
- **Direct API Token Auto-Load:** Paste your WarEra API token and once verified (`user.getMe`), it automatically fills your username, loads your Health/Food/Armor/Dodge stats, and minimizes the connection panel (you can still unfold it to check any other player).
- **Collapsible Player Connection:** Auto-minimizes into a compact stats bar once loaded; click the bar anytime to unfold and switch players or edit stats manually.
- **Two-Way Time Controls:** Use the **Hours Away** stepper/slider/presets **or** click & drag the **24-hour interactive SVG clock dial** (or pick an exact `HH:MM` return time).
- **Visual Target Health & Food Bars:**
  - Highlights the exact striped portion to **use up / eat now** and the target level.
  - Shows **"You're fine ✓"** whenever your current bar is already below the cap threshold.
  - Shows a **Below-0 Warning** with your **max zero-waste away time** and **exact waste** whenever your inactivity exceeds a full regen cycle (>10 ticks).
- **Combined Food + Combat Sequence:** Accounts for Health restored by Bread, Steak, or Cooked Fish and estimates hits using your Armor & Dodge stats.

## Running Locally or on GitHub Pages

- **GitHub Pages:** Enable GitHub Pages on the `main` branch (`/ (root)`) — zero build step required (`index.html` runs directly).
- **Local static server (recommended for modular files):**
  ```bash
  python3 -m http.server 8000
  ```
  Then open `http://localhost:8000`.
- **Single-file double-click bundle:** Open `warera-edging-local.html` directly in your browser with no server needed.

## WarEra Tool Rules Compliance

- **Official Public API Only:** Read-only `GET` queries to `https://api2.warera.io/trpc/` (`search.searchUsers`, `search.searchAnything`, `user.getUserLite`, `user.getUserById`, `gameConfig.getDates`, `gameConfig.getGameConfig`). No scraping, no DOM injection, no session cookies (`credentials: 'omit'`).
- **Zero Automation:** Pure display & calculation tool — never performs gameplay actions.
- **Token Privacy:** Your `X-API-Key` stays in your browser, is masked by default, and is sent only directly to `api2.warera.io`. Saving the raw token to `localStorage` is opt-in and clearable in one click.
- **Rate-Limit Safe:** Zero background API polling, 5-second manual refresh cooldown, debounced & cached player search, session-cached game config, and automatic HTTP 429 backoff.
