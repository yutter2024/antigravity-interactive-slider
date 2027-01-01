# Antigravity Interactive Slider

[![Version](https://img.shields.io/badge/version-0.8.0-blue.svg)](https://github.com/yutter2024/antigravity-interactive-slider/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![CI](https://github.com/yutter2024/antigravity-interactive-slider/actions/workflows/ci.yml/badge.svg)](https://github.com/yutter2024/antigravity-interactive-slider/actions/workflows/ci.yml)

[中文](README.md) | **English**

### Native MCP App plugin for Google Antigravity (SEP-1865 + Skill)

Runs 100% offline with zero external CDNs and live light/dark theme sync. Render interactive, persistent dashboards with version history, rollback, reactive sliders, and safe embedded images directly inline or in the sidebar.

![Antigravity Interactive Slider demo board: monthly budget and study dashboard (sample data)](assets/demo-preview.png)

> *Rendered live from `dist/app.html` using sample data (dark theme; also syncs automatically with the host light theme). Sliders, presets, charts, streaks, and checklists are all interactive and persisted locally.*

## Key Features (v0.8.0)

- **Zero External Dependencies, Instant Launch**: Prebuilt single-file self-contained HTML UI (`dist/app.html`) and single-file Node MCP server (`dist/server.mjs`) with no external CDNs — end users don't even need `npm install`.
- **Live Light/Dark Theme Sync**: Automatically tracks host `styles.variables` and `theme`, including SVG chart palettes.
- **27 Interactive Blocks**:
  - **Data**: `kpis`, `chart` (`line` / `bar` / `hbar` / `area` / `stacked` / `pie` / `donut` / `scatter` / `waterfall` / `histogram`), `table` (sorting / search / pagination / totals / row selection sent back to chat / CSV export), `heatmap`, `progress` (bar / ring), `streak`, `list`
  - **Planning**: `timeline`, `checklist` (done / blocked / add items with persistence), `upnext`, `calendar`
  - **Explanations**: `flow` + `steps` (two-way node highlighting), `layers`, `flip` (3D flashcards with persisted mastery progress)
  - **Interactive**: `calculator` (safe formula engine without `eval`, sliders + linked charts), `form` (persisted drafts + submit back to chat), `actions`, `tiles`
  - **Layout & Text**: `callout`, `source`, `text`, `section` (collapsible), `columns`, `row`, `grid`, `tabs`
- **Board-Level Reactive Controls & Snapshot Diff (v0.4.0)**: Pass `controls` and `presets` at the top level of `genui_show`, and bind any KPI, chart (including `refLines` target dashed lines), table cell, progress bar, or callout with `"=expression"` (including comparisons and `if(cond, a, b)`) to recompute across the whole board at 60 fps. Save custom slider snapshots and expand an inline **A/B comparison table** directly in the controls dock.
- **JSON Import/Export, Starter Templates & Hardened Actions (v0.8.0)**:
  - Export modal now toggles between **Markdown** and **JSON** (with `schema` and full interactive state); the library adds **Import JSON** (accepts wrapped exports or raw `{ title, blocks }`, strips UTF-8 BOM, enforces 2 MB raw / 920 KB pre-save caps, blocks local file image paths, recursively strips prototype keys, and creates a new board ID in one atomic write).
  - Empty library includes 3 offline starter templates (**Monthly Budget Calculator**, **Vocab Flashcards & Streak**, **Project Tracker**) for one-click onboarding.
  - Board deletion uses iframe-safe **two-click inline confirmation** (3 s auto-revert, WCAG AA dark-mode contrast); `openBoard`, `openLibrary`, `deleteBoard`, `restoreBtn`, and `Attach as Context` check `isError` / missing payloads and preserve error details without clearing the list; `writeAtomic` adds a random suffix and cleans up `.tmp` on failure.
- **State Integrity & Usability Polish (v0.7.0)**:
  - Debounced saves are isolated per `board_id` and flushed before switching boards, versions, library view, or page unload, preventing cross-board state writes; deleting a board cancels its pending timer.
  - Version restore now handles server errors and exceptions with toast feedback; `saveState` skips rewriting `_index.json` on micro-interactions.
  - Flashcards (`flip`) add an unmastered-only filter, completion state, iframe-safe two-click reset (persisted via `null` keys), and `Space` / `←` / `→` shortcuts (ignoring text inputs).
  - Version selector options display truncated `version_note` and local timestamp with full details on hover.
- **Hardened Exports & Stability (v0.6.0)**:
  - `tableToCsv` neutralizes spreadsheet formula injection (`=`/`+`/`-`/`@`/tab-prefixed cells while preserving plain signed numbers like `-200`); Markdown/CSV exports evaluate reactive expressions and `callout.rules` live.
  - `media.mjs` disk cache enforces **LRU eviction** (200 files / 20 MB cap); `calculator` linked charts carry currency units automatically; `pie` / `donut` legends with > 8 slices fold overflow into an interactive "remaining N items" row; CI runs `npm run package` to verify release ZIP integrity.
- **Polish & Touch Usability (v0.4.0)**: Currency symbols prefix automatically on charts (`¥960` / `-¥200`); `checklist` includes touch-friendly block (`!`) and delete (`×` on user-added items) controls; pure-Node cross-platform release packager via `npm run package`.
- **Faster Rendering & Inline-First Chat Delivery (v0.5.0)**:
  - `genui_show` renders directly inside the conversation flow (`scrollable: false`) instead of pushing boards into the plugin sidebar (`genui_boards` is strictly for opening the library on request).
  - Lightweight `_index.json` board index, compact JSON storage, leaner `structuredContent`, `mtime`-cached `app.html`, minified `server.mjs`, cached chart palettes, CSS `contain: layout style`, and async image decoding cut render and payload latency dramatically.
- **Automatic Batch Image Compression & Caching (v0.5.0)**:
  - `media.mjs` accepts local allowlisted images up to **8 MB** (PNG/JPG/WebP/GIF) and automatically batch-resizes and compresses them to compact WebP via a single Python Pillow invocation (avatars ≤ 32 KB, thumbnails ≤ 64 KB, portraits ≤ 120 KB), backed by SHA-256 memory + disk caching. Falls back gracefully to raw bytes (≤ 512 KB) when Pillow is absent.
  - Supported via the `image` field on `callout`, `timeline`, `list`, and `text`; broken images degrade gracefully to a placeholder.
- **Version History & Frontend/Backend Mismatch Detection**: Interactive state and up to 20 historical snapshots are written atomically to `${PLUGIN_DATA}/boards/`. If the host caches an older UI bundle against a newer server version, a banner automatically prompts you to reload the plugin.
- **Anti-Truncation Chart Layout (v0.3.0)**: `hbar` dynamically adjusts left padding based on label width with graceful ellipsis; `pie` / `donut` right-hand legends avoid colliding with value columns.
- **Dual Entrypoints**: Inline chat cards (`genui_show`) plus a right aux pane / left global library (`Interactive Slider`).

## Requirements

- **Google Antigravity** (with MCP App / Plugins support)
- **Node.js ≥ 20** (used to launch the MCP server)

## Installation

### Option 1: Download the Release ZIP (Recommended for most users)

1. Go to [Releases](https://github.com/yutter2024/antigravity-interactive-slider/releases/latest) and download `antigravity-interactive-slider-v0.8.0.zip`.
2. Extract it into your Antigravity plugins directory:
   - **Windows**: `%USERPROFILE%\.gemini\config\plugins\antigravity-interactive-slider`
   - **macOS / Linux**: `~/.gemini/config/plugins/antigravity-interactive-slider`
   (Make sure `plugin.json`, `mcp_config.json`, `dist/`, `assets/`, and `skills/` sit directly inside that folder.)
3. Open **Plugins Manager** in Antigravity and enable **`Antigravity Interactive Slider`** (after upgrading, **toggle it off and back on** or reload the window).

### Option 2: Git Clone Quick Install (No build needed)

Prebuilt `dist/` artifacts are already included in the repository:

```bash
git clone https://github.com/yutter2024/antigravity-interactive-slider.git
cd antigravity-interactive-slider
node scripts/install-plugin.mjs
```

### Option 3: Build & Test from Source

```bash
git clone https://github.com/yutter2024/antigravity-interactive-slider.git
cd antigravity-interactive-slider
npm install
npm run build
npm test
npm run package
npm run install-plugin
```

During development, you can set `AGY_GENUI_APP_HTML` to point at `dist/app.html` so the server reads updated UI assets without restarting. Because the Antigravity host may cache `ui://antigravity-interactive-slider/app.html`, toggle the plugin off/on in **Plugins Manager** or reload the window after reinstalling.

## Security Design

- **Strict Default CSP**: Zero external scripts, styles, fonts, or CDN requests.
- **XSS Prevention**: UI uses safe DOM APIs and SVG `createElementNS` exclusively — never `innerHTML`.
- **Safe Formula Engine**: `calculator` and reactive expressions run through a custom recursive-descent evaluator with no `eval` or `new Function`.
- **Link & Path Validation**: Only `http:`, `https:`, and `mailto:` links are allowed; `board_id` is strictly sanitized against path traversal.
- **Image Sandbox**: `safeImageSrc` and `media.mjs` block `http://`, `javascript:`, and `.svg`; local paths are resolved via `realpath` against allowlisted directories, verified by magic bytes, and capped at 512 KB per image.

## License

[MIT License](LICENSE)
