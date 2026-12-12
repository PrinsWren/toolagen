# Changelog

All notable changes to **Toolagen** are documented here.

## v1.0.0 — Full Release

### Tools
- **Edging Calculator (War):** Visual Health & Food spend targets, interactive 24-hour return clock, combined food-to-combat plan, manual override mode, and one-shot browser + chime notifications (`Full / next tick overflows`, `While buffed: last fill tick`, and `After Away Time X ticks`).
- **Bounty Hunter (War):** Scans active MU mercenary contracts and bounties on fights with your MU or Country orders, with manual scan, Watch mode (`2m` / `5m` / `10m`), separate **Scan Targets** vs **Notification Rules**, and buff / attack-readiness alert gates.
- **Giveaway Finder (Eco):** Scans recent WarEra articles for embedded giveaways and optional keyword mentions, with age, category, language, score, search filters, and local joined tracking.
- **Employee Manager (Eco):** WarEra v0.28+ universal Hammer priority list (`Best → Worst`) combining auto-detected equipped hammers with locally saved spare inventory hammers, multi-day (`7d`–`90d`) company move & swap optimizer across all 53 traits, and independently collapsible panels.

### Platform & UX
- **Global Player Selector:** Unified player search, top-5 autofill, horizontal Pinned (max 3) / Recent (max 3) bar, and automatic player carry-over across all player tools.
- **Navigation & Categories:** Home overview as default landing page, direct `#tool` URL hash links, War (sword) / Eco (coin) category icons, and top-bar tool filter menu.
- **Theming & Branding:** Custom Base + Accent color picker, tactical gray WarEra globe logo with theme-reactive accent wrench and black arrow, live favicon sync, and `512×512` WebP share asset (`assets/toolagen-logo.webp`).
- **Feedback:** Top-bar mail menu opening pre-filled Bug/Suggestion GitHub Issues.
- **Clean Structure:** Organized `assets/`, `css/`, `js/`, `scripts/`, and `dist/` layout with `scripts/build-offline.py` verification.
