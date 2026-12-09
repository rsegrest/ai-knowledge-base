# Architecture

Electron + React + TypeScript, built with electron-vite and packaged with electron-builder.

## Repository layout

```
src/
  shared/              code used by every process
    types.ts           settings, chat and ingest message shapes
    api.ts             the renderer <-> main bridge interface
    presets.ts         known AI providers, loaded at build time from config/<flavor>/presets/*.json
    policy.ts          which presets a managed-settings policy allows
    contacts.ts        contact link templates (Teams, Jabber, mail, Slack...), CSV/vCard import
    models.ts          local model suggestions: origin filter, hardware profile matching
    prompts.ts         the built-in llm-wiki "skill": schema, chat and ingest prompts
  main/                Node side: files, network, secrets
    index.ts           window, IPC handlers, kb-file:// protocol for images and PDFs
    settings.ts        settings JSON + API keys encrypted with Electron safeStorage
    terminal.ts        built-in terminal: node-pty shells, one per terminal pane
    providers/         adapters: Anthropic Messages, OpenAI-compatible chat completions, Ask Sage
    policy.ts          reads the system-wide managed-settings.json
    usage/             SQLite usage ledger (metadata only) and UsageStatsProvider implementations
    hardware.ts        RAM / GPU / VRAM detection for model suggestions
    contacts.ts        contacts stored in the user-data folder
    certificates.ts    client-certificate (smartcard) picker support
    wiki/
      store.ts         folder layout, front matter, index.md/log.md, page search
      extract.ts       text from md/txt/code/html/pdf/docx
      ingest.ts        copy to raw/, ask the model for pages, write them, rebuild index
  preload/index.ts     exposes window.api (context isolation on, no Node in the page)
  renderer/src/        React UI
    App.tsx            layout: sidebar (chats, files) | chat | documents, drag-and-drop
    components/        Chat, DocumentPane, FileTree, Settings, IngestPanel, Markdown
config/oss/            public build flavor: presets, contact channels, model catalog, policy defaults
scripts/flavor.ts      merges config/oss with a private overlay at build time
scripts/dist-flavor.mjs  builds and packages a flavor with its own electron-builder.yml
tests/                 vitest unit tests (store, ingest parsing, providers, Ask Sage, usage, flavors)
electron-builder.yml   Mac dmg/zip, Windows NSIS + portable, Linux AppImage + deb
.github/workflows/     typecheck, test, and build installers on all three OSes
```

## How the llm-wiki technique maps to the code

| LLM Wiki idea | Here |
| --- | --- |
| Raw sources are immutable | `raw/` (or `sources/`), copied on ingest; the viewer opens them read-only; the model can't write there |
| The model owns the wiki | Pages written by `ingest.ts` from the model's `=== PAGE ===` blocks, in the wiki's own folders |
| Schema file | `SCHEMA.md`, `CLAUDE.md` and/or `AGENTS.md`, sent with every request; `detectLayout` finds them |
| index.md | The wiki's own index. The AI files each new page's line under the right heading and the app inserts it; an app-made index is rebuilt |
| log.md | Appended after each ingest as `## [YYYY-MM-DD] ingest \| file` |
| Query | `buildWikiContext` sends the best-matching sections of pages, then the index; the model answers and cites paths |

Answers cite page and `raw/...` paths; the renderer turns those, `[[wikilinks]]` and `^[raw/...]` citations into links that open the file in the document pane.

## Decisions that are guesses (please confirm or change)

- **App name** "AI Knowledge Base", from the repo name. App id `io.github.rsegrest.aiknowledgebase`.
- **License** MIT.
- **Existing wikis are opened as they are.** The layout is detected (pages at the top level or in `wiki/`; `SCHEMA.md`, `CLAUDE.md` and `AGENTS.md` all read as conventions; the wiki's own `index.md` and `log.md`). Nothing is created in a non-empty folder without asking. An index the app did not create is never rebuilt: the AI writes an index line for each new or changed page under the heading where it belongs, and the app inserts or replaces just those lines (anything it leaves out goes under "Added by AI Knowledge Base" at the end).
- **New wikis use the common top-level layout**: `SCHEMA.md`, `index.md`, `log.md`, `raw/`, `entities/`, `concepts/`, `comparisons/`, `queries/`, with `[[wikilinks]]`.
- **Three adapters cover all presets.** Gemini, Grok, OpenRouter, Ollama, LM Studio and llama.cpp all expose OpenAI-compatible endpoints. Ask Sage has its own API (`/server/query`, `x-access-tokens`), so it gets its own adapter; it answers in one piece rather than streaming.
- **Usage ledger in SQLite** (`node:sqlite`, built into Electron's Node), metadata only. Token counts the provider reports are stored as `reported`; otherwise the app estimates at about four characters per token and marks the row `estimated`.
- **Renderer is sandboxed.** The preload is built as CommonJS (`out/preload/index.cjs`) because sandboxed preloads can't be ES modules.
- **Keyword search over page sections, not embeddings.** Pages are split at headings, and long tables are split with their header row repeated, so one long page can't use up the context budget. Rare terms count more than common ones. Fine for hundreds of pages; see roadmap.
- **What counts as a page.** Every markdown file outside the sources folder, except the index, log, conventions files, `build/`, `dist/`, `out/` and `_archive/` folders at any depth, and anything listed in a `.akbignore` file in the wiki's root (one name or path per line; a bare name matches at any depth, `!name` re-includes a default). Skipped folders still show in the file tree.
- **Opening a folder.** An empty folder becomes a new wiki. A folder with a conventions file, an `index.md` or a `wiki/` folder opens as it is. A folder with markdown but none of those (a notes folder, a code repo with a README) asks first. An untouched copy of the first version's default `AGENTS.md` next to the wiki's own schema is ignored.
- **App data folder** is `ai-knowledge-base` (lowercase, no spaces) under `~/.config`, `~/Library/Application Support` or `%APPDATA%`. It holds settings, encrypted keys and chats; an older `AI Knowledge Base` folder is moved there on first launch.
- **Chats are stored in the renderer's localStorage, one history per wiki**, not in the knowledge base folder, so they stay private to the machine.
- **Linux without a keyring** (some WSL2 setups) stores API keys unencrypted in the user's profile folder rather than refusing to save them.
- **No code signing** yet for macOS or Windows.

## Build flavors and private overlays

Nothing organization-specific lives in this repo. The public build (`BUILD_FLAVOR=oss`, the default) reads `config/oss/`. A private build is an overlay folder of the same shape, applied at build time by `scripts/flavor.ts`, so no private hostnames or names are ever committed here:

```
<flavor>-overlay/            (or any folder, via FLAVOR_DIR=/path)
  flavor.json                productName, about text, first-run notice, rules-of-behavior link, links shown in Settings
  presets/*.json             provider presets; the same id replaces a public one; "replacePresets": true in flavor.json drops them all
  contacts.json              which contact channels appear, Teams host and tenant, Slack team id, Jabber schemes
  models.json                local model catalog overrides: exclude_origin, approved list, or a whole new models list
  managed-settings.json      build-time policy defaults (see below)
  electron-builder.yml       app id, product name, signing, output folder
```

Build it with `npm run build:flavor -- <flavor>` or package it with `npm run dist:flavor -- <flavor> --win` (or `--mac`, `--linux`). The bundle is injected as `__FLAVOR_BUNDLE__` (see `src/shared/env.d.ts`); the main process exposes it to the renderer through `appInfo()`.

Preset fields beyond the basics: `needsEmail` (Ask Sage email + key login), `usageSource` (`asksage-monthly` or `litellm-key`, for provider-side usage numbers), `dataNotice` (what the chat header says about where prompts go), `publicCloud` (hidden by `hidePublicCloud`) and `excludeModels` (a regular expression of model ids to leave out of the picker).

### Managed settings (policy)

`ManagedSettings` in `src/shared/types.ts` lists every key. The build's `managed-settings.json` sets defaults; IT can lock values with a read-only system-wide file that overrides them key by key:

| OS | Path |
| --- | --- |
| Windows | `%ProgramData%\ai-knowledge-base\managed-settings.json` |
| macOS | `/Library/Application Support/ai-knowledge-base/managed-settings.json` |
| Linux | `/etc/ai-knowledge-base/managed-settings.json` |

Development builds also read `AKB_MANAGED_SETTINGS=/path/to/file.json`; packaged builds ignore it. A file that can't be parsed is ignored (the build defaults stay in force), so a typo can't unlock anything.

`enforceAllowedProviders` blocks requests in the main process, not only in the UI, so a provider set up before the policy arrived can't be used either. `useSystemNetwork` sends provider requests through Chromium's network stack (`net.fetch`), which uses the OS certificate store, the system proxy and smartcard client certificates.

### Usage statistics

Every chat, ingest, connection test and measurement request writes one row to `usage.sqlite` in the user-data folder: time, provider, model, input and output tokens, `reported` or `estimated`, kind, chat session id, latency and success. No prompt or answer text. The Usage panel shows this month by provider and model, a daily chart and a CSV export. Providers with a `usageSource` also show their own numbers (Ask Sage's monthly count; LiteLLM-style gateways' `/user/daily/activity`), cached for 15 minutes. "Measure" sends one fixed, one-line prompt to the active model, at most once a day per model.

### Terminal

The `>_` button (or Ctrl+\`) opens a terminal under the chat, running the user's own shell in the open wiki's folder (a login shell on macOS and Linux so `PATH` matches their Terminal app; PowerShell on Windows). It uses xterm.js in the renderer and node-pty in the main process; keystrokes go over `terminal:write`, output comes back as `terminal:data`. Hiding the pane keeps the shell running; switching wikis doesn't kill it, and the pane offers "Restart in <wiki>". Shells are killed when the page reloads, the window closes or the app quits. node-pty is loaded lazily, so a broken native build only disables the terminal. Set `disableTerminal: true` in managed settings to remove it.

node-pty and @napi-rs/canvas use Node-API, so nothing needs rebuilding for Electron: `electron-builder.yml` sets `npmRebuild: false` and unpacks `node_modules/node-pty/**` from the asar (its `.node` file and macOS `spawn-helper` must be real files). **A flavor's own `electron-builder.yml` needs the same two settings.** node-pty ships prebuilt binaries for macOS and Windows; on Linux `npm install` compiles it, which needs `python3`, `make` and a C++ compiler.

### Smartcards and client certificates

When a site asks for a client certificate, the app shows a picker (subject, issuer, expiry, key usage, authentication certificates first) instead of Electron's default of silently taking the first one, and can remember the choice per host. The PIN prompt comes from the operating system; the app never sees it. Settings › Privacy clears web sign-in cookies and remembered choices. On Linux and WSL2, PIV cards need OpenSC registered in the NSS database (`modutil -dbdir sql:$HOME/.pki/nssdb -add OpenSC -libfile /usr/lib/x86_64-linux-gnu/opensc-pkcs11.so`), and WSL2 needs the reader passed through with `usbipd`.

`.gitignore` excludes `handoff/`, `*.private.md`, `*-overlay/`, `*.nasa.*` and `docs/nasa/` so private material can't be committed here by accident.

## Roadmap (not in this version)

- Web search fallback between "wiki" and "general knowledge", preferring credible sources
- Wiki "lint" pass: find contradictions, orphan pages, stale claims
- Embeddings / vector index (e.g. LanceDB or sqlite-vec) for large knowledge bases
- Voice input and output, local (whisper.cpp, Piper) or online
- Report and communication wizard (email, slides, report; PDF/Word/PowerPoint export), tracked and regenerated when sources change
- Skills manager, user memory/profile of common tasks
- WYSIWYG markdown editing, in-app Office viewing
- Org charts (React Flow); directory sync for contacts (needs an approved Entra or LDAP registration)
- Sign-in with MSAL (system browser or WAM broker) for Microsoft 365 / Graph
- Auto-detect which contact apps are installed and hide the rest
- OCR for scanned PDFs, more file types (pptx, xlsx)
