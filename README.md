# Toolagen

WarEra companion tools by Bornagen — lightweight, zero-build, read-only web utilities for [WarEra](https://warera.io).

- **Live (Stable `main`):** https://toolagen.warera.tools/
- **Dev Preview (`dev`):** https://toolagen.warera.tools/dev/
- **Share Logo (`512×512` WebP, ~26 KB):** [`assets/toolagen-logo.webp`](./assets/toolagen-logo.webp)

---

## Tools

### War Tools

#### Edging Calculator (`#edging`)
Plan Health and Food spend before going AFK so hourly regeneration ticks don't overflow your bars.

- **Time & tick controls:** Stepper, slider, quick presets, or interactive 24-hour SVG clock dial, plus live **Next tick** and **Full in** countdowns.
- **Visual target bars & combined plan:** Exact Health and Food spend targets, overflow warnings, and combined food-to-combat hit estimates using your Armor and Dodge stats.
- **Notifications:** Optional browser alerts + sound chime for:
  - **Full / next tick overflows**
  - **While buffed: last fill tick**
  - **After Away Time (`X ticks`)**
- **Manual mode:** Override any stat locally without making API calls.

#### Bounty Hunter (`#bounty`)
Monitor live WarEra battles for opportunities tied to your Military Unit and Country.

- **Scan Targets (`What to show`):** Active MU mercenary contracts, bounties on fights with your MU or Country orders, optional upcoming bounties, and a collapsible list of other active bounties.
- **Notification Rules (`When to alert`):** Manual **Scan Now** or polite **Watch** mode (`2m` / `5m` / `10m`) with browser alerts & chime, gated by optional **Only notify when buff is active** and **Only notify when I have HP (≥10) or Food (≥1)** toggles.

#### MU Helper (`#muhelper`)
Scan your Military Unit's help requests and get pinged whenever there are active requests you haven't helped yet.

- **Request Filters (`Who to show & ping`):** Filter to unhelped requests, **Requester is buffed**, and **Requester is not debuffed** (with live Buffed/Debuffed badges and help progress on every card).
- **Notification Rules (`When to alert`):** Manual **Scan Now** or polite **Watch** mode (`2m` / `5m` / `10m`) with optional **Only notify when I am buffed** and **Only notify when I am not debuffed** gates. Requires your Private API key.

### Eco Tools

#### Giveaway Finder (`#giveaways`)
Scan recent WarEra articles for embedded giveaways (`data-giveaway-id`) and optional keyword mentions.

- **Filters:** Article age (`6h` to `7d`), category, language, positive score, and instant client-side search.
- **Local tracking:** Mark giveaways as joined in `localStorage` and hide already-joined entries.

#### Employee Manager (`#employees`)
Optimize universal Hammer assignments and multi-day company placements using WarEra v0.28+ placement physics.

- **Hammer Priority (`Best → Worst`):** Reads equipped hammers and exact rolled `%` bonuses automatically via your Player API key, combines them with locally saved spare inventory hammers (6 rarity steppers + exact `%` rolls), and models `Handy` (`+40%`) and `Improviser` (`+25%` bare — warns on `<25%` net losses).
- **Company Moves & Swaps:** Multi-step optimizer across `7d`–`90d` horizons modeling all 53 traits, managers, taxes, home-country bonus, specialization ramp, `Creature of Habit`, and `Veteran` — showing Day 1 impact, Break-even day, and Net gain over the horizon.
- **Collapsible Sections:** Collapse **Hammer Priority**, **Company Moves & Swaps**, or **Companies & Roster** independently (saved locally).

---

## Site-Wide Features

- **Global Player Selector:** Selecting a player in Edging Calculator, Bounty Hunter, MU Helper, or Employee Manager carries that player seamlessly across all player-based tools, with top-5 autofill and a horizontal **Pinned (max 3) / Recent (max 3)** quick-switch bar.
- **Active Notifications Dropdown:** Click the bell icon in the top bar to see every active/armed alert across Edging Calculator, Bounty Hunter, and MU Helper with live countdowns, jump links, and one-click disable.
- **Topbar Filter:** Filter visible top-bar tools by category (**War** / **Eco**) or individually.
- **Custom Theme:** Click the paintbrush icon to pick any Base and Accent color (or presets). Both the UI and the Toolagen globe logo/favicon update live and persist in `localStorage`.
- **Feedback Menu:** Click the mail icon to submit a **Suggestion** or **Bug** directly as a pre-filled GitHub Issue.
- **Rules-Compliant & Local-Only:** Read-only `GET` queries to `https://api2.warera.io/trpc/` only (`credentials: 'omit'`). Optional personal `X-API-Key` stays in your browser and is sent only to `api2.warera.io`.

---

## Project Structure

```text
toolagen/
├── index.html                  # Main app entry point (defaults to Home overview)
├── README.md                   # Documentation
├── CHANGELOG.md                # Release history
├── assets/
│   ├── toolagen-logo.svg       # Standalone vector logo
│   └── toolagen-logo.webp      # External share image (512×512, ≤256 KB)
├── css/
│   └── styles.css              # Theme variables & component styles
├── js/
│   ├── app.js                  # Main UI controller & shared services
│   ├── native-bridge.js        # Optional Android bridge (no-op on web)
│   ├── warera-api.js           # Read-only WarEra tRPC API client
│   ├── edging.js               # Edging math & regen tick calculator
│   ├── clock.js                # 24-hour interactive SVG return clock
│   └── employees.js            # WarEra v0.28+ employee & hammer optimizer
├── android/                    # Native Android app wrapper (WebView + AlarmManager + WorkManager)
├── scripts/
│   └── build-offline.py        # Builds dist/toolagen-offline.html & verifies DOM/ESM
├── dist/
│   └── toolagen-offline.html   # Standalone single-file offline bundle
└── .github/workflows/
    ├── pages.yml               # GitHub Pages deploy for main (/) and dev (/dev/)
    └── android-apk.yml         # Builds downloadable Android APK artifact & release asset
```

## Running Locally

No build step or external dependencies required:

```bash
python3 -m http.server 8000
```

Open http://localhost:8000, or rebuild the standalone offline bundle anytime with:

```bash
python3 scripts/build-offline.py
```

## Android App

Toolagen includes a lightweight native Android shell in [`android/`](./android) (~3 MB APK) that bundles the exact same web UI and adds true background notifications without any backend server:

- **Native Notification Channels:** Separate high-priority channels for **Edging & Regen Alerts**, **Bounty & MU Contract Alerts**, and **MU Helper Alerts**, with runtime Android 13+ permission prompts.
- **Exact OS Scheduling (`AlarmManager`) + Background Sync (`WorkManager`):** Schedules Edging overflow, buffed last-fill-tick, and away-tick alerts directly with Android (surviving app close & phone reboot), and runs a 15-minute background `WorkManager` check for new buffs, refilled bars, MU contracts, live ordered bounties, and unhelped MU help requests.
- **Automated APK Builds:** Pushing to `dev`/`main` builds a downloadable `toolagen-android-apk` artifact via GitHub Actions; publishing a GitHub Release automatically attaches the APK to the release.

Build locally with JDK 21 and Android SDK 35:

```bash
cd android && ./gradlew assembleDebug
```

## Versioning & Branching

- **`main`** — Production release branch deployed to https://toolagen.warera.tools/.
- **`dev`** — Integration & testing branch deployed to https://toolagen.warera.tools/dev/.
