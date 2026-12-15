# IntelliSearch AI

A local-first, citation-backed research assistant: streamed AI chat, document RAG
over your own PDF/TXT/DOCX/PNG/JPG files (with Tesseract OCR for scanned PDF
pages and images), semantic vector search, an interactive React Flow knowledge
graph extracted from your documents, and optional web search — built with
React 19 + TypeScript + Tailwind CSS on the frontend and FastAPI + SQLite +
ChromaDB + local Sentence Transformers on the backend, with local **Llama 3.2
via Ollama** as the default answer engine.

**Why it exists:** general chatbots confidently hallucinate and cannot search
your private files. IntelliSearch AI grounds document answers strictly in
retrieved excerpts, shows the exact source document, page, chunk and snippet,
and refuses honestly ("I couldn't find enough information…") instead of
inventing facts or citations. Default chat, embeddings, and document QA all run
locally with no paid API key; API keys, when used at all, stay on the server.

---

## Screenshots

All screenshots below are genuine captures from the running application
(React dev server on `http://localhost:5173` + FastAPI on
`http://127.0.0.1:8000` + real local Ollama `llama3.2` + real ChromaDB index)
taken during an isolated headless-Chromium end-to-end run on 2026-12-15. The
uploaded test file was a clearly labeled fictional/synthetic PDF
(`intellisearch-verify-atlas.pdf`) that was deleted after the run. Because the
local database also contained the synthetic `project-atlas-sample.pdf` copy of
the same text, each grounded answer cites both copies (two documents with
identical content) — the Sources panel lists both.

### Dashboard — live backend, document/chunk counts, Ollama and web-search status

![Dashboard](docs/screenshots/dashboard.png)

### Settings — Ollama connection status, model check, web-search status

![Settings](docs/screenshots/settings-ollama.png)

### Documents — upload progress bar while indexing

![Upload progress](docs/screenshots/upload-progress.png)

### Chat (Documents mode) — grounded answer with numbered citation sources

![Chat sources panel](docs/screenshots/chat-sources.png)

### Chat follow-up — answer grounded in page 1 with page-aware citations

![Chat follow-up sources](docs/screenshots/chat-followup-sources.png)

### Document source viewer — indexed chunks with the cited excerpt highlighted

![Document viewer](docs/screenshots/document-viewer.png)

### Semantic search — ranked by cosine similarity with score bars

![Semantic search](docs/screenshots/semantic-search.png)

---

## Features

| Area | What works |
| --- | --- |
| **Dashboard** (`/dashboard`) | Live counts (documents, chunks, conversations, messages), AI model + Ollama health, web-search configuration status, RAG pipeline explainer, recent conversations and documents, quick-action links. |
| **Chat** (`/chat`, `/chat/:id`) | Streaming answers from local Ollama Llama 3.2 via SSE (`user_message` → `token`… → `done`/`error`), Markdown + syntax highlighting, copy/regenerate, auto-titling, persistent multi-conversation memory in SQLite (create, rename inline, delete, reopen; strict `user_id` scoping). |
| **Documents mode (RAG)** | Upload PDF/TXT/DOCX/PNG/JPG → extraction (Tesseract OCR only for image-only PDF pages and images) → overlapping chunks (page-aware) → local 384-dim embeddings → ChromaDB → hybrid retrieval (dense cosine + lexical overlap rerank) → numbered context → grounded Llama 3.2 answer with `[n]` citations: filename, page, chunk index, snippet, and a direct **Open source** link into the document viewer. Static honest refusal when nothing relevant is retrieved (no LLM call). |
| **OCR** | Real Tesseract OCR via the local CLI for scanned image-only PDF pages and PNG/JPG uploads; page numbers are preserved and OCR text flows through the same chunking → embedding → ChromaDB → RAG pipeline. Text-based PDFs/TXT/DOCX never invoke OCR (fast path works even without Tesseract). Document metadata stores `ocr_used`/`ocr_page_count`; failures surface a clear OCR error and no chunks/vectors are kept. |
| **Knowledge graph** (`/graph`) | Deterministic, rule-based extraction of entities and relationships from the **actual indexed document text** (no LLM, no random/fabricated edges). Persisted in SQLite (`graph_entities`, `graph_relationships`, `graph_evidence`, `graph_entity_mentions`) with per-user unique constraints and idempotent re-indexing. Interactive React Flow (`@xyflow/react`) canvas with document filter; clicking a node shows its relationships, exact supporting sentence evidence with page/chunk, and links to source documents/chunks. Insufficient text yields an honest empty state. Deleting a document cleans up its graph evidence/mentions and prunes orphan relationships/entities while preserving shared graph data. |
| **Semantic search** (`/search`) | Real vector search over all indexed chunks via `POST /api/search/semantic`; ranks by cosine similarity, shows similarity percentage, page, chunk, snippet, and an **Open source document** link to the highlighted chunk. |
| **Document viewer** (`/documents/:id`) | Shows the exact extracted chunks stored in ChromaDB with page numbers/chunk order; `?chunk=N` highlights the cited excerpt ("Cited excerpt" badge); OCR badge when OCR was used and a link to filter the knowledge graph by this document. Note: the original uploaded file is removed after indexing; the extracted chunks remain searchable. |
| **Documents page** (`/documents`) | Drag & drop upload with validation (PDF/TXT/DOCX/PNG/JPG), visible upload/indexing progress (`role="progressbar"`), status + OCR badges, metadata (pages, chunks), duplicate/unsupported/oversize handling, OCR error messages, delete (also removes vectors and graph data). |
| **Settings** (`/settings`) | Appearance (light/dark/system), provider/model, **Ollama status** (server reachable, model installed) with **Test Connection** and copy-paste fix commands, **Web search status** (configured / not configured), RAG chunking/top-K preferences, backend status. API keys are never sent to or stored in the browser. |
| **Web search mode** | Implemented with a Tavily provider behind a replaceable `SearchClient` interface, prompt-injection guards, `[n]` citations with clickable URLs, honest no-results answer. **Live Tavily retrieval was NOT verified here because no `TAVILY_API_KEY` is configured** — with no key the API returns a clear `503` ("Web search is not configured") and the UI shows "Not configured". No fake/mock search results are returned. |
| **Streaming/error honesty** | Unknown/missing Ollama models are rejected by a preflight check with an `ollama pull <model>` hint (SSE `error`, no tokens, nothing saved). There is no silent fallback to paid cloud APIs; cloud providers are used only when explicitly selected and configured. |

### What is partially implemented / not verified (honest status)

- **Web search live retrieval** — code, prompts, unit tests (mocked HTTP), 503
  handling and UI status exist and pass; a real Tavily call could not be
  verified because the environment has no `TAVILY_API_KEY`. Web mode never
  returns fabricated results when unconfigured.
- **Knowledge graph extraction is intentionally conservative** — it uses
  deterministic sentence/verb patterns over extracted text, not an LLM. It only
  emits relationships when a supported verb pattern appears directly between two
  detected entity mentions; unusual phrasing is skipped rather than guessed, and
  entity type labels are heuristic (`technology`, `organization`, `acronym`,
  `date`, `concept`). This favors precision over recall; no relationship is ever
  generated or inferred beyond the supporting sentence shown.
- **OCR requires Tesseract** — the local `tesseract` binary and `eng` language
  data must be installed for scanned PDFs/images. Normal text-based PDFs, TXT,
  and DOCX do not need it. OCR quality depends on scan clarity (on a generated
  live test fixture Tesseract misread "AI" as "Al"); OCR failures mark the
  document `failed` with a clear message and are never replaced with made-up
  text.
- **Ollama streaming** — verified live end-to-end on this machine. Because the
  local model is small (Llama 3.2 3B), wording varies between runs; retrieval
  and citation selection are enforced by the backend, while the inline `[n]`
  markers are model-generated and not independently re-parsed/verified.
- **Inline citation verification** — citations saved with a message are the
  exact numbered excerpts that were included in the prompt; the backend does
  not parse the answer prose to confirm every `[n]` marker is used correctly.

---

## Architecture

```mermaid
flowchart LR
    subgraph Browser["Browser — React 19 + Vite + TypeScript + Tailwind SPA"]
        Pages["Pages: Dashboard, Chat, Semantic search, Documents, Document viewer, Knowledge graph, Settings"]
        Client["services/api.ts — typed fetch + SSE reader"]
        LS[("localStorage: theme, provider, model, RAG prefs, chat mode")]
        Pages --> Client
        Pages --> LS
    end

    subgraph Backend["FastAPI backend (127.0.0.1:8000)"]
        Routes["REST + SSE routes under /api"]
        Services["Services: conversation, llm, document_processing, ocr, graph, embedding, rag, vector_store, web_search"]
        DB[("SQLite via SQLAlchemy: data/intellisearch.db (users, chats, documents, graph tables)")]
        Chroma[("ChromaDB persistent: chroma_data/intellisearch_chunks (cosine)")]
        Files[("Upload staging: uploads/{user_id}/ (deleted after indexing)")]
        Routes --> Services
        Services --> DB
        Services --> Chroma
        Services --> Files
    end

    Ollama["Local Ollama server (localhost:11434, llama3.2) — default LLM"]
    Embed["Local Sentence Transformers (all-MiniLM-L6-v2, 384-d)"]
    Tavily["Tavily web search (optional, requires TAVILY_API_KEY)"]
    Tesseract["Tesseract OCR (local CLI, scanned PDF pages + PNG/JPG)"]

    Browser -->|"JSON / multipart / text/event-stream"| Routes
    Services -->|"/api/chat streamed NDJSON"| Ollama
    Services -->|"embed chunks + query"| Embed
    Services -->|"OCR image-only pages/images"| Tesseract
    Services -.->|"optional web mode"| Tavily
```

In development the Vite dev server proxies `/api` to `http://127.0.0.1:8000`
(`frontend/vite.config.ts`), so the browser never talks to Ollama, Tavily, or
any cloud LLM directly and never receives API keys.

### RAG pipeline (Document → Answer)

```mermaid
flowchart TD
    A["Upload PDF / TXT / DOCX / PNG / JPG"] --> B["Validate type/size, stream to staging, SHA-256 duplicate check"]
    B --> C["Extract text per page (PyMuPDF / python-docx / multi-encoding TXT); image-only PDF pages + PNG/JPG → Tesseract OCR (page numbers preserved)"]
    C --> D["Clean + overlap-aware chunking per page (default 800 chars, 120 overlap)"]
    D --> E["Embed locally: all-MiniLM-L6-v2 → normalized 384-dim vectors"]
    E --> F[("ChromaDB collection intellisearch_chunks (cosine)")]
    E --> KG["Extract entities + relationships from indexed chunk text (deterministic rules)"]
    KG --> KGDB[("SQLite knowledge graph: entities, relationships, evidence, mentions")]
    C -->|"OCR/extraction error or empty text"| FAIL["Document marked failed with clear error; no chunks/vectors/graph rows kept"]
    Q["User question (Documents mode)"] --> G["Embed question locally"]
    G --> H["Chroma query: candidate pool top max(50, top_k×6) ≤ 100, filtered by user_id + ready document_ids"]
    F --> H
    H --> I["Hybrid score = 0.65 × cosine similarity + 0.35 × lexical content-token overlap"]
    I --> J["Keep chunks with hybrid score ≥ 0.25 AND ≥ 0.65 × best score; take top_k"]
    J --> K["Build numbered context ≤ 6000 chars: [n] filename (page p) + excerpt"]
    K --> L["RAG system prompt (excerpts are untrusted data) + history → local Ollama llama3.2"]
    L --> M["Stream SSE tokens; save answer + citations for included excerpts"]
    M --> N["Sources panel: title, page, snippet, Open source → document viewer"]
    J -->|"none pass"| O["Static 'couldn't find enough information' answer, citations: null, LLM NOT called"]
```

Key details:

- **Model / embedding config (actual):** LLM `llama3.2:latest` via Ollama
  (`http://localhost:11434`) with default temperature `0.2`; embeddings
  `all-MiniLM-L6-v2` via `sentence-transformers`, normalized, 384 dimensions;
  ChromaDB collection `intellisearch_chunks`, cosine space, persistent in
  `backend/chroma_data/`.
- **Hybrid rerank (why):** pure dense retrieval from the small MiniLM model
  sometimes ranked a loosely related chunk above an exact lexical match (and
  missed an answer-bearing chunk below the similarity threshold). Retrieval now
  ranks a larger candidate pool with a deterministic hybrid score combining
  normalized cosine similarity (0.65) with content-token lexical overlap (0.35,
  stopword-filtered, light suffix stemming) and applies a relative floor
  (0.65 × top score) plus the absolute threshold (`RAG_MIN_SIMILARITY=0.25`).
  This is a lightweight lexical reranker, not BM25.
- **Semantic search endpoint** (`POST /api/search/semantic`) intentionally
  stays pure dense cosine ranking (no threshold) so users can inspect the raw
  embedding similarity of any query.
- **Citations:** each saved document citation includes `id` (matching `[n]`),
  `title` (filename), `source_type: "document"`, `url: null`, `page`,
  `snippet` (≤ 240 chars), `document_id`, and `chunk_index`, enabling the
  **Open source** link to `/documents/{document_id}?chunk={chunk_index}`.
- **Prompt-injection defense:** excerpts and web results are marked as
  untrusted reference data; the system prompt forbids following instructions
  inside them, forbids outside knowledge in grounded modes, and requires the
  fixed refusal when evidence is insufficient. Markdown is rendered without raw
  HTML.
- **No fake citations:** if retrieval returns no chunks above threshold (or no
  ready documents), the backend does not call the LLM and streams a fixed
  refusal with `citations: null`.

### Tech stack — and why each piece

| Layer | Technology | Why |
| --- | --- | --- |
| Frontend | React 19, Vite, TypeScript, Tailwind CSS v4, Lucide icons, react-markdown | Fast SPA dev loop, typed API contracts, responsive layout, safe Markdown rendering (no raw HTML). |
| Backend | Python 3.11, FastAPI, Pydantic, Uvicorn | Typed request/response schemas, async SSE streaming, auto-generated OpenAPI docs at `/docs`. |
| LLM | Ollama + `llama3.2` (default); optional OpenAI / OpenAI-compatible | Fully local and free by default; modular provider layer; no silent paid-cloud fallback. |
| Embeddings | Sentence Transformers `all-MiniLM-L6-v2` | Small, fast, good-quality 384-d local embeddings; no API key. |
| Vector DB | ChromaDB (persistent, cosine) | Simple embedded vector store with metadata filters (`user_id`, `document_id`) and disk persistence. |
| Relational DB | SQLite + SQLAlchemy ORM | Zero-config local persistence for users, conversations, messages, citations, documents, and the knowledge graph (`graph_*` tables). |
| Document parsing | PyMuPDF (PDF), python-docx (DOCX), multi-encoding decoder (TXT), Tesseract OCR CLI (image-only PDF pages + PNG/JPG) | Page-aware PDF extraction for page citations; OCR is invoked only when a PDF page has no extractable text but has images, or for PNG/JPG uploads. No Python OCR wrapper dependency — Tesseract is called via subprocess. |
| Knowledge graph | Deterministic regex/rule extractor over extracted text + React Flow (`@xyflow/react`) | Real entities/relationships with exact supporting sentence evidence, no LLM generation or fabricated edges; interactive node/relationship/evidence viewer. |
| Web search | Tavily (optional) | Search API returning LLM-ready snippets; behind a swap-able interface; unconfigured by default. |
| Tests | pytest + httpx mock transports; Vitest + Testing Library | No network or API keys needed for automated tests; real ChromaDB tests included. |

---

## Installation (macOS)

### 1. Prerequisites

- Python 3.11+ (`/opt/homebrew/bin/python3.11 --version`)
- Node.js 20+ (`node --version`; Homebrew's Node lives in `/opt/homebrew/bin`)
- Ollama (free, local): `brew install ollama`
- Tesseract OCR (free, local): `brew install tesseract` on macOS or
  `sudo apt install tesseract-ocr` on Ubuntu — required only for scanned
  PDF/image uploads; normal text-based PDFs, TXT, and DOCX work without it.
  The backend looks on `PATH` and common Homebrew/Unix paths; set
  `TESSERACT_CMD` if it is installed elsewhere.

### 2. Local AI (Ollama + Llama 3.2) — default provider

```bash
brew install ollama          # once
ollama serve                 # keep running (http://localhost:11434)
ollama pull llama3.2         # once (~2 GB)
```

The backend defaults to `LLM_PROVIDER=ollama`, `OLLAMA_BASE_URL=http://localhost:11434`,
`OLLAMA_MODEL=llama3.2` and never falls back to a cloud provider on its own.

### 3. Backend

```bash
cd "/Users/krupapatel/Desktop/AI Assistant/backend"
/opt/homebrew/bin/python3.11 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

- Health: http://127.0.0.1:8000/api/health
- Ollama health: http://127.0.0.1:8000/api/health/ollama
- Web-search health: http://127.0.0.1:8000/api/health/web-search
- Swagger UI: http://127.0.0.1:8000/docs

### 4. Frontend

```bash
cd "/Users/krupapatel/Desktop/AI Assistant/frontend"
npm install
cp .env.example .env
npm run dev
```

Open http://localhost:5173 — the sidebar footer should show **Backend online**.

### Environment configuration (`backend/.env`)

API keys are read only from environment variables in `backend/.env`
(git-ignored) and are never returned to the browser.

| Variable | Default | Purpose |
| --- | --- | --- |
| `LLM_PROVIDER` | `ollama` | Default LLM provider (`ollama`; optional `openai`, `openai-compatible`) |
| `OLLAMA_BASE_URL` / `OLLAMA_MODEL` | `http://localhost:11434` / `llama3.2` | Local Ollama server and model |
| `LLM_TEMPERATURE` | `0.2` | Generation temperature (low for grounded answers) |
| `LLM_REQUEST_TIMEOUT` / `LLM_MAX_HISTORY_MESSAGES` | `60` / `20` | Request timeout and history window |
| `OPENAI_API_KEY` / `OPENAI_MODEL` / `OPENAI_BASE_URL` | empty | Optional cloud provider (only if explicitly selected) |
| `OPENAI_COMPATIBLE_*` | empty | Optional OpenAI-compatible server |
| `EMBEDDING_MODEL` | `all-MiniLM-L6-v2` | Local embedding model (changing requires re-upload) |
| `CHUNK_SIZE` / `CHUNK_OVERLAP` | `800` / `120` | Default chunking (validated 100–4000 / 0–1000) |
| `RAG_TOP_K` / `RAG_MIN_SIMILARITY` / `RAG_MAX_CONTEXT_CHARS` | `5` / `0.25` / `6000` | Retrieval result count, minimum hybrid score, context budget |
| `MAX_UPLOAD_SIZE_MB` / `MAX_DOCUMENT_CHUNKS` | `20` / `5000` | Upload and indexing limits |
| `TESSERACT_CMD` | `tesseract` | Tesseract executable name/path (also checked in Homebrew/Unix fallback paths) |
| `OCR_ENABLED` / `OCR_LANGUAGE` / `OCR_DPI` / `OCR_TIMEOUT_SECONDS` | `true` / `eng` / `200` / `60` | OCR toggle, language data, page render DPI, per-page timeout |
| `GRAPH_ENABLED` / `GRAPH_MAX_EVIDENCE_PER_RELATIONSHIP` | `true` / `20` | Knowledge graph extraction toggle and evidence cap per relationship in API/UI responses |
| `SEARCH_PROVIDER` | `tavily` | Web search provider (optional mode) |
| `TAVILY_API_KEY` | *(empty)* | Required only for live Web mode; get a free key at https://app.tavily.com |
| `WEB_SEARCH_MAX_RESULTS` / `WEB_SEARCH_TIMEOUT` / `WEB_MAX_CONTEXT_CHARS` | `5` / `20` / `6000` | Web result count, timeout, prompt budget |
| `DATABASE_URL` | `sqlite:///./data/intellisearch.db` | Optional SQLite override |

Frontend `VITE_API_BASE_URL` is empty by default (Vite proxy handles `/api`).

---

## API reference

All routes under `/api` (interactive docs at `/docs`):

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Service health |
| GET | `/api/health/ollama[?model=]` | Ollama reachable, model installed, test-prompt check; friendly message |
| GET | `/api/health/web-search` | Whether web search is configured (never exposes the key) |
| GET | `/api/ollama/models` | Installed Ollama models + configured default |
| GET | `/api/conversations` | List conversations (newest activity first, `message_count`) |
| POST | `/api/conversations` | Create conversation (201) |
| GET | `/api/conversations/{id}` | Conversation with ordered messages + citations |
| PATCH | `/api/conversations/{id}` | Rename conversation |
| DELETE | `/api/conversations/{id}` | Delete conversation + messages (204) |
| POST | `/api/conversations/{id}/messages` | Append user message |
| POST | `/api/conversations/{id}/chat` | SSE stream (`mode`: `chat` / `documents` / `web`) |
| POST | `/api/conversations/{id}/regenerate` | SSE regenerate last answer |
| GET | `/api/documents` | List user's documents (includes `ocr_used`, `ocr_page_count`) |
| POST | `/api/documents` | Upload multipart `file` (+ optional `chunk_size`, `chunk_overlap`); PDF/TXT/DOCX/PNG/JPG; 201 `processing` |
| GET | `/api/documents/{id}` | Document metadata/status |
| GET | `/api/documents/{id}/chunks` | Extracted chunks (page, chunk index, content) for the document viewer |
| DELETE | `/api/documents/{id}` | Delete document, staged file, vectors, and its graph evidence/mentions (204) |
| GET | `/api/graph[?document_id=]` | Knowledge graph for the current user: nodes, edges with evidence (sentence, page, chunk, source document), document list, stats; `404` for unknown document filter |
| POST | `/api/search/semantic` | Pure dense vector search (`query`, `top_k` 1–50 default 10, optional `document_ids`) |

**SSE contract:** `event: user_message` (saved user message + title), repeated
`event: token` (`{"delta": ...}`), then `event: done` (`{"message": ...}` with
`citations`) or `event: error` (`{"detail": ...}`).

**Error mapping (highlights):** `404` missing conversation/document; `409`
duplicate upload content; `413` file too large; `415` unsupported type; `422`
validation / unknown mode; `502` web provider failure; `503` missing provider
config, missing `TAVILY_API_KEY`, or retrieval failure; `500` generic internal
error (details only in server logs).

---

## Testing & verification results

All results below were produced on 2026-12-15 on this machine.

### Automated tests

| Check | Command | Result |
| --- | --- | --- |
| Backend tests | `cd backend && .venv/bin/python -m pytest -q` | **172 passed**, 0 failed (149 existing + 11 OCR + 12 knowledge graph; 5 dependency deprecation warnings from PyMuPDF/Swig; not failures) in ~5.7 s |
| Frontend tests | `cd frontend && npx vitest run` | **79 passed** across 15 files (71 existing + 8 new/updated across files, including `KnowledgeGraphPage.test.tsx`) in ~3–5.5 s |
| Type check | `cd frontend && npm run typecheck` (`tsc --noEmit`) | Clean, no errors |
| Production build | `cd frontend && npm run build` | Succeeded; `dist/index.html` + CSS 80.90 kB (gzip 13.36 kB) + JS 951.92 kB (gzip 298.17 kB). Vite prints a chunk-size advisory (>500 kB) and a `react-compiler-runtime` directive note — non-fatal |

Backend coverage includes: health/Ollama models/web-search health, conversation
CRUD + rename + isolation, auto-title, SSE streaming/persistence/regenerate,
provider error mapping, default-provider resolution (no cloud fallback), text
cleaning/chunking, TXT/PDF/DOCX extraction, upload limits/duplicates/path
sanitization, background processing/failure/recovery, document chunks endpoint,
RAG grounding/citations/insufficient short-circuit, document filters, retrieval
errors, **hybrid rerank regression test** (recovers a lexical match ranked below
noise by dense similarity and excludes the noise chunk), real ChromaDB
filtering/persistence, semantic search, Tavily parsing/error mapping, web
context/citation builders, web-mode grounding/no-results/503/502, prompt-
injection guards, interrupted-document recovery, cross-mode integration
workflows, **OCR** (real Tesseract on PNG/JPG/JPEG and a real 2-page scanned
PDF with page numbers, mixed PDF OCRing only image-only pages, text PDF fast
path succeeding with a missing Tesseract binary, missing-Tesseract clear error,
blank image failure, duplicate-upload 409 without duplicate indexing/vectors,
OCR metadata flags persisted, OCR text retrieved via `rag_service` and streamed
RAG chat citations, OCR-disabled rejection for images with text PDFs still
working), and **knowledge graph** (entity/relationship extraction accuracy with
exact evidence sentences, insufficient-info empty graph, mention/page dedupe,
API shape/stats/document filter/404, idempotent re-indexing without duplicates,
document-deletion graph cleanup that preserves shared graph data, per-user
isolation, and persistence across a database engine dispose/reopen). External
HTTP calls are mocked (`httpx.MockTransport`); OCR tests use the locally
installed Tesseract binary.

Frontend coverage includes: theme, markdown renderer, composer, message
streaming, file validation (PDF/TXT/DOCX/PNG/JPG accepted, unsupported
rejected), API client + SSE parsing + Ollama/web-search/semantic-search/
document-detail/graph calls, Chat modes/suggestions, Documents page
upload/progress/list/delete/polling and OCR badges/errors, Settings Ollama
status/Test Connection/web-search status, Sidebar navigation (including
Knowledge graph) + inline rename/delete, Sources panel (including **Open
source** link), Dashboard page, Semantic search page, Document detail page
(including OCR badge and graph link), and Knowledge graph page (React Flow
mocked in jsdom: stats/nodes/edges, node click relationship + evidence +
source links, node without relationships, document filter query sync, filtered
empty state, global empty state, error retry).

### Live / end-to-end verification performed

- **Live backend checks (real services, no mocks):** real 384-d normalized
  embeddings; real PDF upload/indexing; real streamed RAG answer with
  `document_id`/`chunk_index`/`page` citations; follow-up question retrieval;
  rename persistence; bogus Ollama model → preflight SSE `error` with
  `ollama pull` hint and no tokens; Web mode without `TAVILY_API_KEY` → `503`
  "Web search is not configured"; backend restart persistence of
  conversations/documents/semantic scores; document delete removes chunks
  (endpoint 404, Chroma count decreases, semantic search no longer returns it,
  RAG refuses without citations).
- **Isolated headless-Chromium browser demo (all 11 steps passed, 0 console
  errors, 0 failed network requests, backend log showed no 4xx/5xx during the
  run):**
  1. Open app → `/dashboard` with "Backend connected" and real counts.
  2. Settings → "Connected to Ollama", `llama3.2` installed; **Test
     Connection** stays Connected; Web search shows "Not configured".
  3. Upload synthetic 2-page PDF via the file input; upload progress bar
     ("Uploading and indexing") observed.
  4. Document becomes **Ready** with `2 pages · 2 chunks` (~1.6 s on rerun;
     first run ~10.6 s while the embedding model loaded).
  5. Chat in **Documents** mode: "When was Project Atlas launched, and when did
     the first pilot library join?" → streamed answer mentions March 2024, June
     2024, Riverside Branch.
  6. Open **Sources** panel → shows citation title, **Page 1** and **Page 2**,
     snippets, and **Open source** links.
  7. Follow-up in the same conversation: "What day do the team members meet,
     and how many volunteers are there?" → answer states Thursday evening and
     five volunteers; 2 messages with sources; follow-up cites Page 1.
  8. Click **Open source** → `/documents/{id}?chunk=0` shows "Indexed chunks",
     "Cited excerpt" badge, page 1, and highlighted chunk.
  9. Full page reload of `/chat/{id}` preserves both Q&A turns and both Sources
     buttons (SQLite persistence).
  10. Semantic search for "When was Project Atlas launched?" returns ranked
      results ("Ranked by cosine similarity", `Similarity 73%` for the synthetic
      verification PDF) and **Open source document** opens
      `/documents/{id}?chunk=N`.
  11. Delete the synthetic PDF in the UI → removed from the list; semantic
      search afterwards no longer returns it.
- **OCR + knowledge graph live checks (real services, no mocks, 2026-12-15):**
  generated a real 2-page image-only scanned PDF and a PNG image, uploaded both
  through the running API; both reached **Ready** with `ocr_used: true`,
  `ocr_page_count: 2` and `1`, page-preserving chunks (page 1 + page 2 for the
  PDF; page 1 for the PNG), and graph rows indexed from their OCR text. Real
  semantic search (`POST /api/search/semantic` restricted to those documents)
  ranked the OCR-generated chunks first for their content. Live Ollama
  Documents-mode chat answered from the OCR chunk and returned a citation with
  `document_id`, `page: 2`, `chunk_index: 1`, and the exact OCR sentence snippet.
  A plain text-based PDF uploaded afterwards processed with `ocr_used: false`
  and `ocr_page_count: 0`, confirming the non-OCR fast path still works.
  Re-uploading the same PNG returned `409` duplicate with no new document/chunks.
  The backend Python process was fully stopped and restarted; `GET /api/graph`
  still returned the same persisted entities/relationships/evidence after
  restart. The three temporary verification documents and the verification
  conversation were then deleted; graph tables returned to zero rows and the
  26 pre-existing documents were untouched.
- **Knowledge graph UI live checks (real running SPA):** `/graph` loaded and
  displayed 10 nodes / 4 relationships / 3 documents; clicking a graph node
  (`Ollama`, dispatched to the real React Flow node) opened the side panel with
  the relationship `Ollama → powers → Llama`, the exact evidence sentence
  “Ollama powers local Llama responses.”, `Page 2`, `Chunk 2`, and source links
  to `/documents/{id}` and `/documents/{id}?chunk=1`. The document filter route
  `/graph?document=...` loaded the filtered graph (2 entities, 1 relationship,
  1 document). The Documents page rendered `OCR · 1 page` and `OCR · 2 pages`
  badges, and the document viewer showed the OCR badge, page-preserving chunks,
  cited-excerpt highlight, and **View in knowledge graph** link. After cleanup
  `/graph` showed the empty state “No knowledge graph yet”. **Not verified
  visually:** the in-app browser viewport became hidden after the initial graph
  layout check, so no fresh final screenshot of the compact grid layout was
  captured (the initial screenshot did reveal node clipping at a narrow 280 px
  viewport; the layout was changed from a large circle to a compact grid with
  `minZoom={0.2}` and validated by automated tests and DOM checks, but should
  be visually confirmed once in an open browser).
- **Not verified live:** real Tavily web search (no `TAVILY_API_KEY` in this
  environment). Earlier development phases exercised the web flow with a
  temporary, clearly labeled local stub; no stub exists in the current code or
  workflow and no mocked search results are ever returned by the app.
- **Data hygiene:** the verification PDFs/PNG and verification conversation
  were deleted after the run; other pre-existing documents/conversations in the
  local SQLite/Chroma data were not modified.

### Manual verification steps (if you want to reproduce)

1. Start Ollama (`ollama serve`), backend, and frontend as above.
2. Open `http://localhost:5173` → Dashboard shows "Backend connected", Ollama
   `llama3.2`, web search "Not configured".
3. Settings → **Test Connection** → "Connected to Ollama…".
4. Documents → upload `docs/samples/project-atlas-sample.pdf` (or `.txt`) →
   progress bar → **Ready** with pages/chunks.
5. Chat → **Documents** mode → ask *"When was Project Atlas launched, and when
   did the first pilot library join?"* → streamed answer with `[n]` and
   **Sources (n)** → open panel → **Open source** → highlighted chunk.
6. Ask follow-up *"What day do the team members meet, and how many volunteers
   are there?"* → Thursday evening / five volunteers.
7. Reload the page → conversation and sources persist.
8. Semantic search → same question → results with similarity % → open source
   document.
9. Documents → delete the file → Semantic search no longer returns it.
10. (Optional) `curl http://127.0.0.1:8000/api/health/ollama?model=llama3.2`,
    `curl -X POST http://127.0.0.1:8000/api/conversations/.../chat` for SSE,
    `python -m pytest`, `npx vitest run`, `npm run typecheck`, `npm run build`.
11. OCR check: upload a PNG/JPG or an image-only scanned PDF → **Ready** with an
    `OCR · N page(s)` badge; open the document viewer to see page-preserving
    chunks; run Semantic search or Documents-mode chat against that document.
    Upload a normal text PDF → no OCR badge (`ocr_used: false`).
12. Knowledge graph check: open **Knowledge graph** in the sidebar → click a
    node → inspect relationships, exact evidence sentences, page/chunk, and
    source document links; use the document filter; delete a test document and
    confirm its graph entries disappear (`GET /api/graph`).

---

## Known limitations

- **Single-user local app.** A seeded `local` user scopes all SQL and Chroma
  queries by `user_id`, but there is no authentication/login; multi-user
  deployment would need auth, PostgreSQL, a worker queue, and a hosted vector
  store.
- **Web search needs a real Tavily key** and its live retrieval was not
  verified here (no key). Unconfigured Web mode returns a clear `503` and the
  UI says "Not configured" — never fake results.
- **Knowledge graph is rule-based, not semantic/LLM extraction.** Only
  relationships whose sentence matches a supported verb/pattern between two
  detected entity mentions are stored, with the exact sentence as evidence.
  Complex, passive, or unusually phrased relationships can be missed; entity
  type labels are heuristic. No relationships are ever fabricated. The graph
  layout is a deterministic grid (not a force-directed layout), and the graph
  UI was verified live via DOM/side-panel checks but the final compact layout
  screenshot was not recaptured after the narrow-viewport fix.
- **Small local model.** Llama 3.2 3B runs fully offline but its wording varies
  and it can occasionally over-refuse or hedge; temperature defaults to `0.2`
  and the RAG prompt instructs direct answers when the excerpt states the fact.
  The backend still enforces retrieval, refusal-when-empty, and citation
  metadata.
- **Retrieval is hybrid dense + lexical token overlap**, not a cross-encoder
  reranker or BM25. Purely paraphrased questions with no shared content tokens
  rely on dense similarity alone.
- **Citations store the numbered retrieved excerpts**; inline `[n]` markers in
  the model prose are not independently verified.
- **Original uploads are deleted after indexing** (only extracted chunks are
  stored in ChromaDB); the document viewer shows those chunks, not the original
  binary. Re-upload to keep the file elsewhere.
- **OCR requires the Tesseract binary + `eng` language data.** Text-based
  PDFs/TXT/DOCX never invoke OCR. Scanned pages/images with poor contrast or
  unusual fonts can produce OCR misreads (which flow honestly into chunks and
  the graph as recognized text). OCR-disabled mode rejects image uploads with a
  clear message; OCR failures mark the document `failed`.
- **Background indexing runs in-process**; a backend restart mid-job marks
  interrupted documents as `failed` (re-upload required).
- **Frontend production bundle** is a single JS chunk (~952 kB / ~298 kB gzip,
  grown by React Flow) that triggers Vite's size advisory; route-level code
  splitting is a possible future optimization.
- **No streaming token-level cancellation/stop button**; regenerate replaces an
  answer only after the new answer completes.

---

## Project structure

```
AI Assistant/
├── backend/
│   ├── app/
│   │   ├── main.py              # FastAPI app, CORS, lifespan, exception mapping
│   │   ├── api/routes/          # health, conversations, chat, documents, search, graph
│   │   ├── core/config.py       # Pydantic settings (env-driven)
│   │   ├── models/, schemas/    # SQLAlchemy ORM (+ graph models) + Pydantic schemas
│   │   ├── services/
│   │   │   ├── llm/             # providers (Ollama, OpenAI, OpenAI-compatible), prompts, resolver
│   │   │   ├── web_search/      # base interface, Tavily provider, context/citations
│   │   │   ├── document_service.py / document_processing.py
│   │   │   ├── ocr_service.py   # Tesseract CLI subprocess + PyMuPDF page rendering
│   │   │   ├── graph_service.py # deterministic entity/relationship extraction + SQLite graph queries
│   │   │   ├── embedding_service.py, vector_store.py (ChromaDB)
│   │   │   └── rag_service.py   # hybrid retrieval, context/citations, semantic search
│   │   ├── database/            # engine, session, init_db + seed/migrations
│   │   └── utils/
│   ├── tests/                   # 172 pytest tests
│   ├── requirements.txt
│   └── .env.example
├── frontend/
│   ├── src/
│   │   ├── components/          # Sidebar, TopBar, ChatComposer, ChatMessage, SourcesPanel,
│   │   │                        # OllamaStatus, WebSearchStatus, DocumentStatusBadge, ...
│   │   ├── pages/               # DashboardPage, ChatPage, SemanticSearchPage, DocumentsPage,
│   │   │                        # DocumentDetailPage, KnowledgeGraphPage, SettingsPage
│   │   ├── services/api.ts      # typed API client + SSE parser
│   │   ├── hooks/, layouts/, types/, utils/, test/
│   │   └── ...                  # 15 Vitest files, 79 tests
│   ├── package.json             # includes @xyflow/react for the graph UI
│   └── .env.example
├── docs/
│   ├── ARCHITECTURE.md          # system diagrams, request flows, API/SSE reference
│   ├── DATABASE.md              # ER diagram, SQLite + ChromaDB schema, backups
│   ├── RAG_PIPELINE.md          # ingestion/retrieval pipeline, hybrid rerank, tuning
│   ├── DEMO_GUIDE.md            # demo checklist, script, viva Q&A, troubleshooting
│   ├── INTERVIEW_PREP.md        # 60-second pitch, technical walkthrough, 15 Q&As
│   ├── samples/                 # synthetic sample document (TXT + PDF)
│   └── screenshots/             # genuine screenshots from the 2026-12-15 verification run
├── .gitignore
└── README.md
```

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Database & storage](docs/DATABASE.md)
- [RAG pipeline](docs/RAG_PIPELINE.md)
- [Demo guide](docs/DEMO_GUIDE.md)
- [Interview prep](docs/INTERVIEW_PREP.md) — 60-second explanation, detailed
  technical explanation, and 15 interview Q&As.
- [Synthetic sample document](docs/samples/project-atlas-sample.txt)

---

## Troubleshooting

- **`uvicorn: command not found`** — activate the venv: `source .venv/bin/activate`.
- **`node: command not found`** — `export PATH="/opt/homebrew/bin:$PATH"` or open a new terminal.
- **Frontend shows "Backend offline"** — ensure uvicorn runs on port 8000; check `http://127.0.0.1:8000/api/health`.
- **Ollama not connected / model missing** — `brew install ollama`, `ollama serve`, `ollama pull llama3.2`, then **Test Connection** in Settings; `/api/health/ollama` returns `model_missing` or `server_unreachable` with the fix command.
- **"OpenAI API key is not configured" (503)** — only if you explicitly select OpenAI in Settings; add `OPENAI_API_KEY` to `backend/.env` and restart, or switch back to Ollama.
- **Web mode 503 "Web search is not configured"** — add `TAVILY_API_KEY` to `backend/.env` and restart; Chat and Documents modes do not need it.
- **Documents answer says it couldn't find enough information** — confirm the document is **Ready**, try wording that overlaps the document, or adjust Top-K / lower `RAG_MIN_SIMILARITY` in `backend/.env`; unrelated questions are refused by design.
- **First upload is slow** — first run downloads `all-MiniLM-L6-v2` (~80 MB) into `~/.cache/huggingface`.
- **Upload rejected (415 / 413 / 409)** — only PDF/TXT/DOCX/PNG/JPG, ≤ 20 MB,
  and no duplicate content per user (failed documents may be re-uploaded).
- **OCR error / Tesseract missing** — install Tesseract (`brew install tesseract`
  on macOS or `sudo apt install tesseract-ocr` on Ubuntu), ensure it is on
  `PATH` or set `TESSERACT_CMD` in `backend/.env`, then restart the backend and
  re-upload. Text-based PDFs/TXT/DOCX never need Tesseract.
- **Document `failed`** — corrupt/password-protected PDF, unsupported file, no
  readable text after extraction/OCR, Tesseract failure, or interrupted by
  restart; the error message on the document explains which, delete and
  re-upload.
- **Knowledge graph is empty** — graph extraction only emits entities for
  recognized capitalized terms/technologies and relationships for supported
  verb sentences in extracted text; documents with little structured prose may
  legitimately produce no relationships (the UI shows this honestly). Re-upload
  a ready document if it was indexed before graph extraction existed.
- **ChromaDB issues** — stop backend, delete `backend/chroma_data/` and re-upload documents (derived data).

## Resume points

- Built an end-to-end local RAG system (FastAPI + SQLite + ChromaDB + Sentence
  Transformers + Ollama Llama 3.2) with page-aware citations and a document
  viewer; verified live in an isolated headless browser.
- Diagnosed and fixed a real retrieval quality bug found during browser
  testing: dense-only retrieval missed an answer-bearing chunk below threshold;
  implemented hybrid dense + lexical reranking over an expanded candidate pool
  with a relative score floor, plus a regression test (172 backend tests pass).
- Extended the pipeline with real Tesseract OCR (scanned image-only PDF pages +
  PNG/JPG, page-preserving chunks flowing through the existing RAG pipeline,
  OCR status/error metadata) and a persistent deterministic knowledge graph
  (SQLite entities/relationships/evidence with dedupe and deletion cleanup)
  visualized with React Flow, verified live including a real backend restart
  and OCR-grounded RAG citations.
- Designed honest AI behavior: static refusal with no LLM call when evidence is
  missing, prompt-injection guards on untrusted retrieved text, no silent cloud
  fallback, and clear provider configuration errors.
- Implemented real vector semantic search, streaming SSE chat with persistent
  multi-conversation memory, upload progress, and responsive dashboard/document
  UI (71 frontend tests, typecheck clean, production build passing).
