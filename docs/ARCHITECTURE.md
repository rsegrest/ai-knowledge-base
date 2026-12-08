# Architecture

Electron + React + TypeScript, built with electron-vite and packaged with electron-builder.

## Repository layout

```
src/
  shared/              code used by every process
    types.ts           settings, chat and ingest message shapes
    api.ts             the renderer <-> main bridge interface
    presets.ts         known AI providers (edit here to add one)
    prompts.ts         the built-in llm-wiki "skill": schema, chat and ingest prompts
  main/                Node side: files, network, secrets
    index.ts           window, IPC handlers, kb-file:// protocol for images and PDFs
    settings.ts        settings JSON + API keys encrypted with Electron safeStorage
    providers/         two adapters: Anthropic Messages, OpenAI-compatible chat completions
    wiki/
      store.ts         folder layout, front matter, index.md/log.md, page search
      extract.ts       text from md/txt/code/html/pdf/docx
      ingest.ts        copy to raw/, ask the model for pages, write them, rebuild index
  preload/index.ts     exposes window.api (context isolation on, no Node in the page)
  renderer/src/        React UI
    App.tsx            layout: sidebar (chats, files) | chat | documents, drag-and-drop
    components/        Chat, DocumentPane, FileTree, Settings, IngestPanel, Markdown
tests/                 vitest unit tests (store, ingest parsing, provider streaming)
electron-builder.yml   Mac dmg/zip, Windows NSIS + portable, Linux AppImage + deb
.github/workflows/     typecheck, test, and build installers on all three OSes
```

## How the llm-wiki technique maps to the code

| LLM Wiki idea | Here |
| --- | --- |
| Raw sources are immutable | `raw/`, copied on ingest; the viewer opens them read-only |
| The model owns the wiki | `wiki/*.md`, written by `ingest.ts` from the model's `=== PAGE ===` blocks |
| Schema file | `AGENTS.md`, created from `DEFAULT_SCHEMA`, sent with every request, user-editable |
| index.md | Rebuilt by the app from page front matter, not by the model, so it never drifts |
| log.md | Appended by the app after each ingest |
| Query | `buildWikiContext` picks pages by term score, the model answers and cites paths |

Answers cite `wiki/...` and `raw/...` paths as markdown links; the renderer turns those into links that open the file in the document pane.

## Decisions that are guesses (please confirm or change)

- **App name** "AI Knowledge Base", from the repo name. App id `io.github.rsegrest.aiknowledgebase`.
- **License** MIT.
- **Schema file name** `AGENTS.md` (vendor-neutral) rather than `CLAUDE.md`.
- **Two adapters cover all presets.** Gemini, Grok, OpenRouter, Ollama, LM Studio and llama.cpp all expose OpenAI-compatible endpoints. Native Gemini/Ollama APIs can be added later if needed.
- **Keyword search, not embeddings,** for picking wiki pages. Fine for hundreds of pages; see roadmap.
- **App data folder** is `ai-knowledge-base` (lowercase, no spaces) under `~/.config`, `~/Library/Application Support` or `%APPDATA%`. It holds settings, encrypted keys and chats; an older `AI Knowledge Base` folder is moved there on first launch.
- **Chats are stored in the renderer's localStorage, one history per wiki**, not in the knowledge base folder, so they stay private to the machine.
- **Linux without a keyring** (some WSL2 setups) stores API keys unencrypted in the user's profile folder rather than refusing to save them.
- **No code signing** yet for macOS or Windows.

## Keeping private builds separate

Nothing organisation-specific lives in this repo. A private build should only need to:

1. add entries to `PROVIDER_PRESETS` in `src/shared/presets.ts` (and remove ones that aren't allowed),
2. add a token-usage fetcher next to the provider adapters,
3. change `electron-builder.yml` (app id, name, signing).

`.gitignore` excludes `handoff/` and `*.private.md` so a handoff document can't be committed here by accident.

## Roadmap (not in this version)

- Web search fallback between "wiki" and "general knowledge", preferring credible sources
- Wiki "lint" pass: find contradictions, orphan pages, stale claims
- Embeddings / vector index (e.g. LanceDB or sqlite-vec) for large knowledge bases
- Voice input and output, local (whisper.cpp, Piper) or online
- Hardware profile and local model suggestions
- Report and communication wizard (email, slides, report; PDF/Word/PowerPoint export), tracked and regenerated when sources change
- Skills manager, user memory/profile of common tasks
- WYSIWYG markdown editing, in-app Office viewing
- Contacts, org charts (React Flow), Teams/Jabber/Outlook/Slack links
- OCR for scanned PDFs, more file types (pptx, xlsx)
