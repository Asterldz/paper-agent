# Paper Agent

[![Checks](https://github.com/Asterldz/paper-agent/actions/workflows/check.yml/badge.svg)](https://github.com/Asterldz/paper-agent/actions/workflows/check.yml)

[简体中文](README.md) · **English** · [Non-Commercial License](LICENSE)

A local-first AI research assistant for deep paper reading, conversational online literature research, source-linked Wiki note building, and host-guarded Skill self-evolution.

Built with **TypeScript, React, LangGraph, LangChain, Zod, PDF.js, IndexedDB, and Electron** — runnable as a standalone desktop app or local browser app with your own OpenAI-compatible model endpoint.

---

## System architecture

### 1. Bounded LangGraph reading & online-research loop

Selection translation uses a low-latency streaming fast path; complex Q&A, reference verification, and multi-paper online research enter the bounded tool-calling graph:

```mermaid
flowchart LR
    Q[User Question / Online Research] --> P["LangGraph Plan<br/>(Bounded Rounds / Tools / Timeout)"]
    P --> T["11 Zod-Validated Tools<br/>(BM25+RRF / Academic APIs / Wiki)"]
    T --> |"Retrieve / Inspect More"| P
    P --> A["Evidence-Grounded Stream"]
    A --> V["Citation Validation<br/>(Identity / Page / Paragraph Anchor)"]
    V --> R["Source-Linked Answer + Execution Trace"]
```

### 2. Host-guarded dual-skill evolution loop

```mermaid
flowchart LR
    F[Explicit User Feedback] --> C["4-Way Routing<br/>(Preference / Strategy / Engineering / One-off)"]
    C --> |"Defect / One-off / Injection"| X["Blocked · Policy Unchanged"]
    C --> |"Explicit Preference / Model Proposal"| G["Host Guard<br/>(5 Whitelisted Enum Slots · Single-Slot Patch)"]
    G --> L["parentRevision Optimistic Lock<br/>+ Versioned Cache + Rollback"]
```

---

## Technical highlights

| Component | Implementation & Guardrails |
| --- | --- |
| **Bounded Tool Loop (11 Tools)** | LangGraph `StateGraph` + LangChain `bindTools` + Zod `.strict()` schemas covering current PDF, local library, references, external academic sources (Crossref / Europe PMC / arXiv), and Wiki notes; bounded planning rounds (4 / 6), tool calls (8 / 12), and wall-time ceilings (150s / 180s). |
| **Hybrid RAG Engine** | `services/agent/paperRetrieval.ts` combines length-normalized **Okapi BM25** (`k1=1.5, b=0.75`, bilingual CJK+English tokenization + phrase boost) with optional OpenAI-compatible **dense embeddings** via **Reciprocal Rank Fusion (RRF, `k=60`)**, degrading seamlessly to BM25 offline or on endpoint failure. |
| **Conversational Online Research** | Works with or without an open PDF: parallel Crossref/Europe PMC/arXiv search, DOI/version deduplication, budget-capped reading (1–4 papers), citation-anchored comparison tables, coverage-gap reporting, domain allowlist + redirect/size guards, and per-process arXiv rate limiting with 24h caching. |
| **Source-Verified Wiki** | IndexedDB-backed paper, concept, and topic-comparison notes with bidirectional links, version rollback, Markdown export, draft review isolation, and raw-source re-verification before citation reuse. |
| **Controlled Skill Evolution** | Host code enforces 5 immutable-boundary enum slots (`answerStyle`, `referenceDepth`, `termDetail`, `citationStrictness`, `comparisonLayout`) with single-slot atomic patches; blocks engineering defects, one-off instructions, and prompt-injection/privilege-escalation attempts; prevents concurrent overwrite via `parentRevision` optimistic locking and isolates response caches per policy revision. |
| **Offline Regression Gate** | Executable deterministic gate `npm run eval:evolution` implementing `feedback-baseline.md` across 6 dimensions (**14/14 checks**: routing, privilege guard, prompt-injection immunity, optimistic locking, cache/rollback isolation, and hybrid BM25+RRF retrieval), enforced in CI. |

---

## Automated verification (enforced in CI)

| Command | Coverage |
| --- | --- |
| `npm run typecheck` / `npm run lint` | Strict TypeScript checking and ESLint static analysis |
| `npm run test:agent` | **64** unit & integration tests (tool loop, citation validation, online research, SSRF/redirect guards, Wiki locking, Hybrid BM25+RRF, and skill evolution) |
| `npm run eval:evolution -- --markdown` | **14/14 (100%)** deterministic skill-evolution safety & hybrid retrieval gate |
| `npm run test:desktop` / `npm run test:pet` | Electron runtime and assistant animation tests |
| `npm run desktop:build` | Production desktop/web bundle verification |

---

## Quick start

Requires **Node.js 22.13+ and npm**. No model, API key, or free quota is bundled; configure an OpenAI-compatible model supporting Tool Calling in Settings.

### Electron desktop app

```bash
npm ci
npm run desktop:dev
```

Package a standalone app (`release/`):

```bash
npm run desktop:pack  # Unpacked local build
npm run desktop:dist  # Platform distributable
```

### Local browser server (skip Electron download)

```bash
ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci
npm run local:build
npm run local:start
```

Opens [http://127.0.0.1:43187](http://127.0.0.1:43187) automatically (`$env:ELECTRON_SKIP_BINARY_DOWNLOAD = "1"` on Windows PowerShell).

---

## Development & tests

```bash
npm run dev
npm run typecheck
npm run lint
npm run test:agent
npm run eval:evolution -- --markdown
npm run test:desktop
npm run test:pet
npm run desktop:build
```

| Directory | Purpose |
| --- | --- |
| `services/agent/` | LangGraph workflows, 11 tools, Hybrid BM25+RRF retrieval, skill policy & evolution gate |
| `services/llm/`, `services/pdf/`, `services/storage/` | Streaming LLM adapters, PDF parsing, IndexedDB & versioned caching |
| `components/`, `hooks/`, `stores/` | Reader, assistant, Wiki UI, and Zustand state/policy stores |
| `agent-skills/` | Reading and feedback-evolution skill specs & baseline fixtures |
| `desktop/`, `scripts/`, `tests/` | Electron shell, evaluation CLI, and automated test suites |

Design docs: [agent architecture](docs/agent-project.md) · [online research](docs/online-literature-research.md) · [skill evolution](docs/agent-evolution-design.md) · [knowledge wiki](docs/llm-wiki.md) · [desktop app](docs/desktop-app.md).

## Scope & license

- Data is stored locally in IndexedDB; API keys are stored in the local browser/Electron profile (not an OS keychain).
- PDF parsing requires a text layer (no general OCR). External reading supports open Europe PMC XML and arXiv PDFs without bypassing paywalls. Automated tests validate software mechanisms and safety guardrails rather than real-model answer accuracy.
- Security reporting: [SECURITY.md](SECURITY.md). Project code, documentation, and author-owned cat assets use the [Paper Agent Non-Commercial License](LICENSE) (source-available; commercial use requires prior written permission).
