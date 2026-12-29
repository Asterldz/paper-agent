# Paper Agent

[![Checks](https://github.com/Asterldz/paper-agent/actions/workflows/check.yml/badge.svg)](https://github.com/Asterldz/paper-agent/actions/workflows/check.yml)

[简体中文](README.md) · **English**

A local-first AI paper reader: translate while reading, follow references, and turn findings into source-linked knowledge notes.

Built with **TypeScript, React, LangGraph, LangChain, Zod, PDF.js, and Electron**. Run in an independent desktop window or your browser, using a model provider you configure.

> Under active development. Local packaging and startup have been checked on macOS arm64; Windows and Linux installers have not been verified on actual machines. No model, API key, or free model quota is included.

## Features

- **Reading and translation:** PDF viewing, selection translation, explanations, summaries, terminology, independent zoom, and an adjustable split layout.
- **Conversational assistant:** a draggable animated cat opens a resizable conversation window for the current paper or multiple imported papers.
- **Reference tracing:** find local references, then use external search/read tools when needed, distinguishing full text, abstracts, and metadata with source locations.
- **Online research:** search topics without opening a PDF, filter publication years, synthesize insights, render multi-paper comparisons, inspect candidate/read records, and export Markdown.
- **Literature management:** local library, user-defined folders, reading history, and restoration inside the app rather than unrestricted filesystem moves.
- **Knowledge notes:** draft paper, concept, or comparison pages; review before saving, search, recheck sources, retain revisions, and export Markdown.
- **Controlled preference adaptation:** a reading skill handles core tasks; an evolution skill proposes bounded policy adjustments with review, version checks, and rollback.
- **Caching and conversion:** translation/explanation caches and term memory; extract PDF text to TXT or Markdown.

## How it works

Selection translation uses a separate streaming fast path. Complex questions enter the assistant's tool-calling workflow.

```text
User question
   ↓
LangGraph planning ←────────────────┐
   ↓                               │
Choose tool → Validate → Execute ───┘ Retrieve more if needed
   ↓
Evidence-based answer → Source-location checks → Answer and execution trace
```

LangGraph manages control flow and stopping conditions, LangChain adapts tool calls, and Zod validates arguments across 11 tools covering the current PDF, local library, references, external academic sources (Crossref, Europe PMC, arXiv), and Wiki notes. Ordinary Q&A allows up to 4 planning rounds, 8 tool calls, and 150 seconds; online research allows up to 6 rounds, 12 tool calls, and 180 seconds.

### Retrieval and policy boundaries

- **Local retrieval (`services/agent/paperRetrieval.ts`):** uses length-normalized Okapi BM25 (`k1=1.5, b=0.75`) with bilingual CJK/English tokenization by default. When an OpenAI-compatible embedding endpoint is provided, it fuses BM25 and dense cosine rankings via RRF (`k=60`) and falls back to BM25 if embeddings are unavailable.
- **Reading policies (`services/agent/skillPolicy.ts`, `evolutionRules.ts`):** host code exposes 5 whitelisted enum slots (`answerStyle`, `referenceDepth`, `termDetail`, `citationStrictness`, `comparisonLayout`). Model proposals may change at most one slot and remain pending review; engineering defects, one-off instructions, and privilege-escalation prompts are blocked by host rules. Updates check `parentRevision` to avoid stale overwrites, isolate response caches by revision, and support rollback.
- **Citation validation:** verifies evidence IDs and source locations, not the truth of every natural-language claim. Check important conclusions against the original paper.

## Quick start

Requires **Node.js 22.13 or newer and npm**.

### Electron desktop window

```bash
npm ci
npm run desktop:dev
```

Package the app with its local server (`release/`):

```bash
npm run desktop:pack  # Unpacked app for local testing
npm run desktop:dist  # Distribution package for the current platform
```

### Local browser server

Skip Electron's binary download when running in a browser:

```bash
ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci
npm run local:build
npm run local:start
```

On Windows PowerShell, set `$env:ELECTRON_SKIP_BINARY_DOWNLOAD = "1"`. The launcher opens [http://127.0.0.1:43187](http://127.0.0.1:43187) (also via `启动本地阅读器.command` / `.cmd`). Configure an OpenAI-compatible model supporting **Tool Calling** in Settings before starting.

## Data, privacy, and limits

- Papers, notes, history, and caches live in local IndexedDB; settings and model credentials live in the browser/Electron profile (**not encrypted in an OS keychain**).
- PDF parsing requires a text layer (no general OCR). External reading supports open Europe PMC articles and arXiv PDFs without bypassing paywalls; arXiv metadata uses per-process spacing and a daily cache.
- Unattended continuous evolution, cross-device sync, and model training are not implemented. Automated tests validate software mechanisms and guardrails rather than real-paper answer accuracy.

## Development and tests

```bash
npm run dev
npm run typecheck
npm run lint
npm run test:agent                  # 64 agent and hybrid retrieval tests
npm run eval:evolution -- --markdown # 14 routing, guardrail, and retrieval regression checks
npm run test:desktop
npm run test:pet
npm run desktop:build
```

| Directory | Purpose |
| --- | --- |
| `components/`, `hooks/`, `stores/` | Reader, assistant, knowledge UI, and state stores |
| `services/agent/` | LangGraph flows, tools, BM25/RRF retrieval, skill policies, and eval checks |
| `services/llm/`, `services/pdf/`, `services/storage/` | Model calls, PDF parsing, and local persistence |
| `agent-skills/` | Reading and feedback-evolution instructions |
| `desktop/`, `scripts/`, `tests/` | Electron shell, eval CLI, and tests |

Further reading: [agent architecture](docs/agent-project.md), [online research](docs/online-literature-research.md), [skill evolution](docs/agent-evolution-design.md), [knowledge wiki](docs/llm-wiki.md), [desktop app](docs/desktop-app.md), and [open-source readiness](docs/open-source-readiness.md).

## License

See [SECURITY.md](SECURITY.md) for security reporting. Project code, documentation, and project-owned cat assets use the [Paper Agent Non-Commercial License](LICENSE): non-commercial learning, teaching, and research use is permitted; **commercial use requires prior written permission**. Third-party dependencies retain their own licenses.
