# AI Knowledge Base

A desktop app that turns a folder of documents into a wiki an AI keeps up to date, then answers your questions from it with links back to the original files. It's a point-and-click version of Andrej Karpathy's [LLM Wiki](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f) technique, built for people who have never used an AI tool before.

Runs on macOS, Windows and Linux (including WSL2). Works with online AI services or with models running privately on your own computer.

## What it does

- **Drop in documents.** Drag files or whole folders into the window (or use **+ Files** / **+ Folder**). Originals are copied into `raw/` and never changed. The AI reads each one and writes or updates topic pages in `wiki/`. Reads Markdown, text, code, CSV, JSON, HTML, PDF and Word (.docx).
- **Ask questions.** The chat looks in your wiki first, cites the pages and original files it used, and clearly says when your knowledge base doesn't cover something.
- **Browse and edit.** A file browser, tabbed document viewer (Markdown, images, PDF) and a Markdown editor, in panes you can resize or hide.
- **Keep several wikis.** Switch between them from the top of the sidebar. Each wiki has its own chat history, and the app always shows which wiki new documents will go into.
- **Pick any AI provider.** Presets for Anthropic, OpenAI, Google Gemini, xAI Grok, OpenRouter, Ollama Cloud and Ask Sage, plus Ollama, LM Studio and llama.cpp on your own computer, or any OpenAI-compatible server. Fetches the model list for you, and only offers the local programs that are running. API keys are encrypted with your operating system's keychain.
- **See what you use.** A Usage panel counts tokens by provider and model each month (counts only, never your text), with a daily chart and CSV export. The chat header shows where your questions are sent.
- **Models for your computer.** Suggests local models that fit your RAM and graphics card, with their licenses.
- **Contacts.** Keep contacts on your computer and open a Teams chat or call, Jabber, email or Slack with one click. Import from CSV or vCard.
- **Organization builds.** Organizations can ship their own presets, branding and locked settings without changing this code; see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#build-flavors-and-private-overlays).

## Your knowledge base on disk

It's just a folder you choose, so you can back it up, sync it or put it in git.

```
My Knowledge Base/
  AGENTS.md        how the AI should organise this wiki (you can edit it)
  raw/             your original files, exactly as added
  wiki/
    index.md       list of every page, rebuilt automatically
    log.md         what was added and when
    *.md           topic pages written by the AI
```

## Install

Download the installer for your system from the Releases page:

| System | File |
| --- | --- |
| macOS | `.dmg` (Apple silicon or Intel) |
| Windows | `Setup .exe` (installer) or `Portable .exe` (no install) |
| Linux / WSL2 | `.AppImage` (any distro) or `.deb` (Debian, Ubuntu) |

Builds are not code-signed yet, so macOS and Windows will warn on first launch.

## Develop

Requires Node.js 22 or newer.

```bash
npm install
npm run dev        # run with hot reload
npm test           # unit tests
npm run typecheck
npm run dist:linux # or dist:mac / dist:win; output goes to dist/
```

macOS installers must be built on a Mac and Windows installers are most reliable on Windows; the GitHub Actions workflow in `.github/workflows/build.yml` builds all three.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how the code is organised and what's planned.

## License

MIT
