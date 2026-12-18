# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

SideTimeTable is a Chrome extension (Manifest V3) providing a side panel interface for managing daily events with Google Calendar integration. ES6 class-based architecture with webpack+babel build system.

For detailed architecture reference: @.claude/skills/architecture/SKILL.md

## Commands

**Build commands:**
```bash
npm install           # Install dependencies (required once)
npm run build         # Production build (output to dist/)
npm run dev           # Development mode with file watching
npm run package       # Create release zip file (builds + packages)
npm run screenshots   # Regenerate landing page / web store screenshots (docs/img/, requires Playwright — see scripts/screenshots/README.md)
npm run announce-card # Render the release announcement card images (see scripts/announce-card/README.md — requires Playwright; normally run by the release announcement workflow)
npm run build:icons   # Regenerate the vendored Font Awesome stylesheet (src/vendor/fontawesome/) — run after adding or changing an fa-* icon (a Jest test guards against forgetting)
npm run build:landing # Regenerate static English landing pages (docs/en/) + sitemap.xml — run after changing landing page copy or scripts/landing-en-data.js (requires Playwright; a Jest test guards against forgetting)
npm run build:lp-demo # Rebuild the landing page's hands-on side panel demo (docs/demo/: demo build + scripts/lp-demo/chrome-shim.js in place of chrome.*) — run when the side panel's look has changed enough to be worth showing; it does not have to match each release
```

**Quality checks (must run after any code change):**
```bash
npm test              # Run all tests (Jest)
npm run lint          # Run ESLint
npm run build         # Verify production build succeeds
npm run test:e2e      # UI tests in a real Chromium (Playwright Test, tests/e2e/ — see tests/e2e/README.md); run after changing the side panel's UI
```

> **IMPORTANT:** After modifying any source file in `src/`, always run `npm test` and `npm run lint` to catch regressions before committing. If tests fail, fix the issue before proceeding.

## Architecture Summary

- **Background Service Worker** (`src/background.js`): Google Calendar API, OAuth2 via Chrome Identity API, message-based communication
- **Side Panel** (`src/side_panel/`): Main UI with `SidePanelUIController`, `EventLayoutManager`, component-based architecture
- **Options Page** (`src/options/`): Settings management with component-based architecture
- **Utilities** (`src/lib/`): Shared functions, time utils, storage helpers, i18n, alarm manager

## Chrome Extension Gotchas

- MV3 service workers do not support ES6 `import`/`export` → webpack bundles all modules to `dist/`
- Entry points: `background.js`, `side_panel.js`, `options.js` → output as `*.bundle.js`
- Demo mode: `?demo=true` URL parameter or `localStorage.sideTimeTableDemo=true`
- OAuth2: configured in `manifest.json` (`oauth2.client_id`), uses Chrome Identity API
- Scopes: `https://www.googleapis.com/auth/calendar.events` (read/write events) and `https://www.googleapis.com/auth/calendar.calendarlist.readonly`
- `manifest.dev.json` / `manifest.prod.json` provide environment-specific configurations

## Code Style

- ES modules (`import`/`export`), not CommonJS (`require`)
- Component base class pattern: `createElement()`, `destroy()` lifecycle
- CSS variable naming: `--side-calendar-*` (theme details in @.claude/rules/theme-support.md)
- **No debug logs in production code** — clean console output
- i18n: `_locales/en/` and `_locales/ja/` with 400+ localized strings, `__MSG_key__` placeholders
- Time formats: written in the extension's language with the 12h/24h setting (`timeFormat`; the default is 12h only for a US-English Chrome) — `formatClockTime()` / `formatTimeRange()` in `time-utils.js`, prefs from `lib/i18n/display-prefs.js`. Time inputs use `lib/ui/time-field.js`, never `<input type="time">` (Chrome draws that in its own language, not the extension's)
- Date formats: in the extension's language as the header writes them (`formatHeaderDate()`: "10月31日(土)" / "Sat, Oct 31", with the year only when it is not this year). Date inputs use `lib/ui/date-field.js` (a field, or `createDateCalendar()` for a month picker), never `<input type="date">` or `showPicker()`

## Event System

- **24h coordinate system**: `top = minutes_since_midnight + 30px` (30px offset for top extension zone)
- **Local events**: Chrome storage with date-scoped keys (`localEvents_YYYY-MM-DD`)
- **EventLayoutManager**: overlap detection → lane assignment → width calculation
- **Recurring events**: separate storage with daily/weekly/monthly/weekdays patterns and exception handling
- **Adaptive padding**: basic (6px), compact (5px), micro (4px) based on lane density

## TODO管理

今すぐ対応しない課題（スコープ外のリファクタリング、テスト環境不足で書けないテスト等）を見つけた場合は、`TODO.md` に追記すること。カテゴリ（テスト、リファクタリング等）ごとにチェックリスト形式で記載する。

## Development Workflow

1. Run `npm run dev` for development (webpack watch mode)
2. Load extension: `chrome://extensions/` → Developer mode → Load unpacked (project root)
3. Reload extension in Chrome to see changes
4. Run `npm test && npm run lint` before committing
5. Use Developer Tools for debugging (F12 on side panel)
