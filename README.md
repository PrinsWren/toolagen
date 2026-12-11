# Toolagen

WarEra companion tools by Bornagen — lightweight, zero-build, read-only web utilities for [WarEra](https://warera.io).

- **Live (Stable `main`):** https://prinswren.github.io/toolagen/
- **Dev Preview (`dev`):** https://prinswren.github.io/toolagen/dev/
- **Current Release:** `v1.0.0`

## Tools

### Edging Calculator
Plan Health and Food spend before going AFK so hourly regeneration ticks don't overflow your bars.

- **Player lookup & history:** Search by username, 24-char User ID, or profile URL, with top-5 autofill and a horizontal **Pinned (max 3) / Recent (max 3)** quick-switch bar.
- **Time & tick controls:** Stepper, slider, presets, or interactive 24-hour SVG clock dial, plus live **Next tick** and **Full in** countdown timers.
- **Visual target bars & combined plan:** Shows exact Health and Food spend targets, overflow warnings, and combined food-to-combat hit estimates using your Armor and Dodge stats.
- **Manual mode:** Override any stat locally without making API calls.

### Giveaway Finder
Scan recent WarEra articles for embedded giveaways (`data-giveaway-id`) and optional text mentions.

- **Filters:** Article age (`6h` to `7d`), category, language, positive score, and instant client-side search.
- **Local tracking:** Mark giveaways as joined in `localStorage` and hide already-joined entries.

## Site-Wide Features

- **Public & Player API:** Runs out of the box on WarEra's public API; optionally add a personal `X-API-Key` in the top-right API menu for 200 req/min site-wide. Keys stay in your browser and are sent only to `api2.warera.io`.
- **Custom Theme:** Click the paintbrush icon in the top bar to pick any Base and Accent color (or preset swatches), saved locally in your browser.
- **Rules-Compliant:** Read-only `GET` queries to `https://api2.warera.io/trpc/` only (`credentials: 'omit'`). No automation, no scraping, no background polling.

## Running Locally

No build step or dependencies required:

```bash
python3 -m http.server 8000
```

Open http://localhost:8000 (or open `warera-edging-local.html` directly as a standalone single-file bundle).

## Versioning & Branching

Toolagen follows semantic versioning (`vMAJOR.MINOR.PATCH`):

- **`main`** — Production release branch, deployed to https://prinswren.github.io/toolagen/ and tagged per release (starting at `v1.0.0`).
- **`dev`** — Integration & testing branch, automatically deployed to https://prinswren.github.io/toolagen/dev/ via GitHub Actions so changes can be tested live before merging into `main`.

> **GitHub Pages setup:** In repository **Settings → Pages**, set **Source** to **GitHub Actions** so `.github/workflows/pages.yml` publishes both `main` (`/`) and `dev` (`/dev/`).
