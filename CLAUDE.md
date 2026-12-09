# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

An Electron + React + TypeScript desktop app (electron-vite build, electron-builder packaging) implementing Karpathy's "LLM Wiki" technique: the user drops documents in, an LLM writes/updates markdown topic pages, and chat answers are grounded in those pages with citations. `docs/ARCHITECTURE.md` has the full layout, design decisions marked as guesses, and the roadmap — read it before larger changes.

## Commands

Requires Node.js 22+.

```bash
npm install            # postinstall downloads the Electron binary (native deps use Node-API; nothing is rebuilt for Electron)
npm run dev            # hot-reload dev app
npm test               # vitest run (tests/**/*.test.ts)
npx vitest run tests/store.test.ts        # single file
npx vitest run -t "front matter"          # single test by name
npm run typecheck      # runs both tsconfig.node.json (main/preload/shared/tests) and tsconfig.web.json (renderer)
npm run build          # typecheck + electron-vite build into out/
npm run dist:linux     # or dist:mac / dist:win; installers go to dist/
```

There is no linter configured; `noUnusedLocals` and `strict` in the tsconfigs act as the lint gate. CI (`.github/workflows/build.yml`) runs typecheck + test, then builds unsigned installers on macOS, Windows and Linux.

## Architecture

Three processes, with shared code imported via the `@shared` alias (configured in `electron.vite.config.ts`, both tsconfigs, and `vitest.config.ts` — keep all four in sync if adding aliases):

- **`src/main/`** — all filesystem, network and secret access. `index.ts` registers every IPC handler (`settings:*`, `provider:*`, `kb:*`, `chat:*`, `ingest:*`), watches the knowledge-base folder and emits `kb:changed`, and serves images/PDFs to the renderer through a privileged `kb-file://` protocol. Streaming chat/ingest runs are tracked in a `running` map of `AbortController`s keyed by request id (`'ingest'` for the single ingest job).
- **`src/preload/index.ts`** — exposes `window.api` (context isolation on, no Node in the page).
- **`src/renderer/src/`** — React UI. Chat history lives in renderer `localStorage`, one history per wiki (`lib/sessions.ts`), not on disk in the knowledge base.

**Adding a renderer→main capability** means touching four places: the `Api` interface in `src/shared/api.ts`, the implementation in `src/preload/index.ts`, its type in `src/preload/index.d.ts`, and an `ipcMain.handle` in `src/main/index.ts`. Message shapes go in `src/shared/types.ts`.

**Providers:** three adapters exist in `src/main/providers/` — Anthropic Messages, OpenAI-compatible chat completions (SSE parsing in `sse.ts`), and Ask Sage (`asksage.ts`, request/response, `x-access-tokens`). Presets are JSON files in `config/oss/presets/`, merged with any private overlay by `scripts/flavor.ts` at build time and injected as `__FLAVOR_BUNDLE__`; each maps onto an adapter via `kind`. Provider calls take `providerFetch` in `src/main/index.ts` so policy can route them through `net.fetch`. Adapters take an injectable `fetchImpl` so tests can stub the network. API keys are stored separately from settings JSON, encrypted with Electron `safeStorage` (`src/main/settings.ts`), with a plaintext fallback on Linux without a keyring.

**Knowledge base on disk** (`src/main/wiki/store.ts`): existing wikis are opened as they are. `detectLayout(root)` works out where things live: pages at the top level or in `wiki/`, the raw folder (`raw/`, `sources/`, ...), the wiki's own `index.md` and `log.md`, and any of `SCHEMA.md` / `CLAUDE.md` / `AGENTS.md` as conventions (all are read and sent with every request via `readSchema`). Opening a wiki never writes to it; `inspectFolder` classifies a folder as `empty` / `wiki` / `other`, and `createNewWiki` (empty folder, or after the user agrees) scaffolds the top-level layout from `DEFAULT_SCHEMA` / `DEFAULT_FOLDERS` in `src/shared/prompts.ts`: `SCHEMA.md`, `index.md`, `log.md`, `raw/`, `entities/`, `concepts/`, `comparisons/`, `queries/`. Pages use YAML-ish front matter (`title`, `summary`, `sources`) and `[[wikilinks]]`. An `index.md` the app didn't write (no `MANAGED_INDEX_MARKER`) is never rebuilt; `log.md` is appended by the app. The model never writes index or log files. All renderer-supplied relative paths must go through `safeResolve(root, rel)` to block traversal outside the KB root.

**Ingest** (`src/main/wiki/ingest.ts`): copy source into `raw/` → `extract.ts` pulls text (md/txt/code/csv/json/html, PDF via pdf-parse, docx via mammoth) → model replies with `=== PAGE ===` blocks (plus index lines) parsed by `parsePages(out, layout)` → pages written → `applyIndexEntries` files each new page under its heading in the wiki's index (anything left out goes under "Added by AI Knowledge Base"; app-managed indexes are rebuilt instead) → log appended. Changes to the output format must be made in both `INGEST_SYSTEM_PROMPT` and `parsePages`.

**Chat retrieval:** `buildWikiContext` splits pages into heading sections (`pageSections`), scores them by keyword with rare terms weighted up (`searchSections`, no embeddings), and fills a character budget with the best sections (at most four per page), then the index in whatever room is left. It returns `SourceRef`s and `pagesSearched`, so chat can warn when a wiki has no pages. Ingest still uses whole pages (`searchPages`), since it rewrites them. Pages are every markdown file outside the sources folder, except `build/`, `dist/`, `out/`, `_archive/` and anything in the wiki's `.akbignore`. The model cites page paths as markdown links, which the renderer turns into links that open in the document pane.

**Terminal** (`src/main/terminal.ts`, `src/renderer/src/components/TerminalPane.tsx`): xterm.js in the renderer, node-pty shells in main, started in the open wiki's folder; `terminal:write`/`terminal:resize`/`terminal:kill` are fire-and-forget `ipcRenderer.send`, output arrives as `terminal:data`/`terminal:exit`. Policy `disableTerminal` turns it off. node-pty must stay in `asarUnpack`, and packaging uses `npmRebuild: false`.

App data (settings, encrypted keys) lives in a lowercase `ai-knowledge-base` folder; `src/main/userData.ts` sets this before app `ready` and migrates the legacy `AI Knowledge Base` folder.

## Public repo hygiene

This repo is public and must stay organization-neutral. Private builds are an overlay folder (`<flavor>-overlay/` or `FLAVOR_DIR`) with the same shape as `config/oss/` plus its own `electron-builder.yml`; build with `npm run build:flavor -- <flavor>`. See "Build flavors and private overlays" in `docs/ARCHITECTURE.md`. Never put private hostnames in `src/` or `config/oss/`. Never commit handoff documents or private build details (e.g. untracked `*-updates.md` handoff notes in the working tree); `.gitignore` already excludes `handoff/`, `*.private.md`, `*-overlay/`, `*.nasa.*` and `docs/nasa/`.
