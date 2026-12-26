# IntelliSearch AI — Architecture

This document describes how the React frontend, FastAPI backend, SQLite database,
ChromaDB vector store, LLM providers, and web search provider fit together.

## 1. System overview

```mermaid
flowchart LR
    subgraph Browser["Browser — React + Vite SPA (http://localhost:5173)"]
        UI["Pages: Dashboard, Chat, Semantic search, Documents, Document viewer, Knowledge graph, Settings"]
        Hooks["Hooks: useConversations, useConversation, useSettings, useTheme, useBackendHealth"]
        Client["services/api.ts: typed fetch client + SSE reader"]
        LS[("localStorage: theme, provider, model, RAG prefs, chat mode")]
        UI --> Hooks
        Hooks --> Client
        Hooks --> LS
    end

    subgraph Backend["FastAPI backend (http://127.0.0.1:8000)"]
        Routes["REST + SSE routes under /api"]
        Services["Services: conversation, llm, document, ocr, embedding, rag, web_search, graph"]
        DB[("SQLite: backend/data/intellisearch.db")]
        Files[("Upload staging: backend/uploads/{user_id}/")]
        Chroma[("ChromaDB: backend/chroma_data/")]
        Routes --> Services
        Services --> DB
        Services --> Files
        Services --> Chroma
    end

    LLM["LLM provider: local Ollama (default), optional OpenAI / OpenAI-compatible"]
    Search["Tavily web search API"]
    Embed["Local Sentence Transformers model (all-MiniLM-L6-v2)"]
    Tesseract["Tesseract OCR CLI (scanned PDF pages, PNG/JPG images)"]

    Client -->|"JSON / multipart"| Routes
    Client -->|"POST /chat, /regenerate (text/event-stream)"| Routes
    Services -->|"chat completions (streamed)"| LLM
    Services -->|"search request"| Search
    Services -->|"embed chunks + queries"| Embed
    Services -->|"render page / OCR image → text"| Tesseract
```

In development the browser calls `/api/...` on the Vite dev server, and Vite
proxies those requests to `http://127.0.0.1:8000` (`frontend/vite.config.ts`).
The frontend never talks to OpenAI, Ollama, or Tavily directly and never holds
API keys.

## 2. Component responsibilities

### Frontend (`frontend/src/`)

| Module | Responsibility |
| --- | --- |
| `pages/DashboardPage.tsx` | Live document/chunk/conversation counts, Ollama status, web-search status, RAG pipeline overview, recent conversations/documents |
| `pages/ChatPage.tsx` | Conversation view, composer, Chat/Documents/Web mode switch, streaming state, Sources panel |
| `pages/SemanticSearchPage.tsx` | Pure dense vector search over indexed chunks with similarity scores, page/chunk metadata, and links to the document viewer |
| `pages/DocumentsPage.tsx` | Upload dropzone (PDF/TXT/DOCX/PNG/JPG), client-side file validation, upload/indexing progress bar, status polling, OCR badge, document list/delete |
| `pages/DocumentDetailPage.tsx` | Document metadata, OCR badge, link to the knowledge graph filtered to the document, and extracted chunks (`/documents/{id}?chunk=N` highlights the cited chunk) |
| `pages/KnowledgeGraphPage.tsx` | Entity-first React Flow graph with labeled directional edges, deterministic radial layout, document/type/search filters, a 40-entity initial view with expansion, and a source-evidence inspector |
| `pages/SettingsPage.tsx` | Theme, LLM provider/model, Ollama connection status + Test Connection, Web search status, RAG chunking and top-K (stored locally), backend status |
| `components/OllamaStatus.tsx` | Calls `/api/health/ollama` and shows Connected/Disconnected, server/model status, and fix commands |
| `components/WebSearchStatus.tsx` | Calls `/api/health/web-search` and shows Configured / Not configured (never exposes keys) |
| `components/SourcesPanel.tsx` | Slide-over listing saved citations; document citations show page/snippet and **Open source** link to the chunk viewer; web citations are clickable links |
| `hooks/useConversations.tsx` | Sidebar list state, create/rename/delete conversations |
| `hooks/useConversation.ts` | Loads one conversation, guards against stale responses when switching chats |
| `services/api.ts` | Typed fetch wrapper, timeouts, SSE parser for streamed answers |
| `components/MarkdownRenderer.tsx` | Markdown + code highlighting; raw HTML is not rendered |
| `hooks/useBackendHealth.ts` | Polls `/api/health` every 30 s for the online/offline indicator |

### Backend (`backend/app/`)

| Module | Responsibility |
| --- | --- |
| `main.py` | App factory, CORS, logging, lifespan (DB init + interrupted-document recovery), exception → HTTP mapping |
| `api/routes/health.py` | `GET /api/health`, `GET /api/health/ollama` (server reachable, model installed, test prompt), `GET /api/health/web-search`, `GET /api/ollama/models` |
| `api/routes/search.py` | `POST /api/search/semantic` — pure dense cosine vector search |
| `api/routes/conversations.py` | Conversation CRUD + append user message |
| `api/routes/chat.py` | SSE streaming for `/chat` and `/regenerate`, mode dispatch (chat / documents / web), static short-circuit answers |
| `api/routes/documents.py` | Document list/get/upload/delete, `GET /{id}/chunks` for the document viewer; schedules background processing |
| `api/routes/graph.py` | User-scoped graph data, status, and rebuild endpoints |
| `services/conversation_service.py` | Conversation/message persistence, auto-titling, SQL `COUNT` summary query, regeneration bookkeeping |
| `services/llm/` | `base.py` types/errors, `service.py` resolver (defaults to `LLM_PROVIDER=ollama`, no automatic cloud fallback), `openai_provider.py` (optional OpenAI + compatible), `ollama_provider.py` (NDJSON streaming chat, model list via `/api/tags`, connection health check), `prompts.py` |
| `services/document_service.py` | Upload validation, staged file writing, SHA-256 duplicate check, chunk settings, deletion (including graph cleanup), startup recovery |
| `services/document_processing.py` | PDF/TXT/DOCX/PNG/JPG extraction, automatic OCR for empty-text image PDF pages, text cleaning, boundary-aware chunking, embed + index, graph indexing, failure handling |
| `services/ocr_service.py` | Tesseract CLI wrapper (`tesseract image stdout -l <lang> --psm 6`), PDF page rendering to temporary PNG via PyMuPDF (`OCR_DPI`), friendly missing-binary/timeout/execution errors |
| `services/graph_extraction.py` | Validated structured entity/triple extraction through the configured local LLM, evidence checks, rejection diagnostics, and conservative regex fallback |
| `services/graph_service.py` | Entity resolution, evidence/mention persistence, idempotent graph indexing, cleanup/orphan pruning, and graph query API |
| `services/graph_rebuild_service.py` | User-scoped rebuild jobs using stored Chroma chunks; fails safely when indexed text is missing rather than re-embedding or rewriting vectors |
| `services/graph_rag_service.py` | Optional bounded one-hop retrieval that verifies ownership, ready-document state, exact Chroma chunk identity, and evidence text |
| `services/embedding_service.py` | Lazy local Sentence Transformers wrapper (normalized embeddings, batched) |
| `services/vector_store.py` | Persistent ChromaDB collection with user/document filters and cosine similarity; chunk listing for the document viewer |
| `services/rag_service.py` | Retrieve a candidate pool, hybrid dense+lexical rerank with absolute + relative thresholds, build numbered context under a character budget, build document citations, and semantic search (pure dense ranking) |
| `services/web_search/` | `base.py` interface, `tavily_provider.py`, `service.py` resolver + context/citation builders |
| `database/` | SQLAlchemy engine/session, `Base`, `init_db` (create tables and migrate legacy SQLite columns) |
| `models/` | ORM models: `User`, `Conversation`, `Message`, `Document`, `GraphEntity`, `GraphRelationship`, `GraphEvidence`, `GraphEntityMention` |
| `schemas/` | Pydantic request/response models and validation |

## 3. Request flows

### 3.1 Streaming chat (`mode: "chat"`)

```mermaid
sequenceDiagram
    actor User
    participant UI as React ChatPage
    participant API as FastAPI /chat
    participant DB as SQLite
    participant LLM as LLM Provider

    User->>UI: Send message
    UI->>API: POST /api/conversations/{id}/chat (content, provider=ollama, model=llama3.2, mode=chat)
    API->>API: Resolve LLM config (default LLM_PROVIDER=ollama; no cloud fallback)
    API->>DB: Save user message + auto-title first message
    API->>API: Build messages: system prompt + last 20 history messages
    API-->>UI: SSE event: user_message
    API->>LLM: POST http://localhost:11434/api/chat (stream=true)
    loop each delta
        LLM-->>API: token delta
        API-->>UI: SSE event: token
    end
    API->>DB: Save assistant message (trimmed answer)
    API-->>UI: SSE event: done (saved message)
```

`/regenerate` uses the same stream but requires the conversation to end with an
assistant message. It calls the LLM with the history up to the last user
message and replaces the old assistant message only after a complete answer is
received. Provider failures during streaming are sent as an SSE `error` event
and nothing is saved for the failed answer.

### 3.2 Document upload and indexing

```mermaid
sequenceDiagram
    actor User
    participant UI as React DocumentsPage
    participant API as FastAPI /documents
    participant Stage as Upload staging
    participant DB as SQLite
    participant BG as Background task
    participant VS as ChromaDB
    participant Originals as Original-file storage

    User->>UI: Choose or drop PDF/TXT/DOCX/PNG/JPG
    UI->>UI: Client-side type + 20 MB check
    UI->>API: POST /api/documents (multipart file, optional chunk settings)
    API->>API: Validate extension, chunk settings
    API->>Stage: Stream file to uploads/{user_id}/{doc_id}.{type}, hash SHA-256
    API->>DB: Duplicate check (same user + hash, status != failed) → 409
    API->>DB: Insert document (status=processing)
    API-->>UI: 201 DocumentRead
    API->>BG: Schedule process_document(...)
    UI->>API: Poll GET /api/documents (status)
    BG->>Stage: Extract text (PyMuPDF / python-docx / decoder / Tesseract for empty-text image PDF pages and PNG/JPG)
    BG->>BG: Clean text, chunk with overlap (max 5000 chunks, page numbers preserved)
    BG->>BG: Embed chunks locally (all-MiniLM-L6-v2)
    BG->>VS: Delete old vectors for doc, add chunks + metadata
    BG->>Originals: Preserve uploaded original for document access
    BG->>DB: Update document (status=ready, page_count, chunk_count, ocr_used, ocr_page_count)
    BG->>DB: Extract validated entities/relationships from chunks → graph tables
    BG->>Stage: Delete staged file
    UI->>API: Next poll → Ready (with OCR badge if OCR was used)
```

If extraction or indexing fails, the background task removes any partial
vectors and graph rows for the document, marks the document `failed` with a
user-safe `error_message`, and deletes the staged file. OCR is only attempted
on PDF pages that have no extractable text and contain images; normal text
PDFs never invoke Tesseract. If the server restarts mid-processing, the
lifespan hook marks leftover `processing` documents as `failed` with a
re-upload message. Staging files are temporary; the original upload is retained
under `backend/originals/` until the document is deleted.

### 3.3 Documents mode (RAG chat)

```mermaid
sequenceDiagram
    actor User
    participant UI as React ChatPage
    participant API as FastAPI /chat
    participant DB as SQLite
    participant EMB as Local embedder
    participant VS as ChromaDB
    participant LLM as LLM Provider

    User->>UI: Ask in Documents mode
    UI->>API: POST /chat (mode=documents, content, top_k, document_ids?)
    API->>DB: Load IDs of user's ready documents (optional subset)
    alt no ready documents
        API->>DB: Save user message
        API-->>UI: SSE token + done: fixed insufficient-information answer, no citations
    else documents exist
        API->>EMB: Embed question
        API->>VS: Query candidate pool (max(50, top_k*6), capped 100) filtered by user_id + allowed document_ids
        API->>API: Hybrid score = 0.65*cosine + 0.35*lexical overlap; keep score >= 0.25 and >= 0.65*top score; build context <= 6000 chars
        alt no chunk passes threshold
            API->>DB: Save user message
            API-->>UI: SSE token + done: fixed insufficient-information answer (LLM not called)
        else grounded chunks found
            API->>API: Resolve LLM (503 before saving if unconfigured)
            API->>DB: Save user message
            API->>API: Build RAG messages: trusted instructions + untrusted excerpts + history
            API->>LLM: Stream chat completion
            LLM-->>API: Streamed delta tokens
            API-->>UI: SSE token events
            API->>DB: Save assistant message with document citations JSON
            API-->>UI: SSE done
            UI->>UI: Show Sources (n) and panel entries
        end
    end
```

See [RAG_PIPELINE.md](RAG_PIPELINE.md) for the full ingestion and retrieval
details.

### 3.4 Web mode

```mermaid
sequenceDiagram
    actor User
    participant UI as React ChatPage
    participant API as FastAPI /chat
    participant Search as Tavily API
    participant LLM as LLM Provider

    User->>UI: Ask in Web mode
    UI->>API: POST /chat (mode=web, content)
    API->>API: Resolve search provider (503 before saving if TAVILY_API_KEY missing)
    API->>Search: Search(query, max_results 1–10)
    Search-->>API: Results (title, url, content)
    API->>API: Drop non-http(s) URLs, de-duplicate, build context <= 6000 chars
    alt no usable results
        API-->>UI: SSE fixed no-web-results answer (LLM not called), no citations
    else results available
        API->>API: Resolve LLM, save user message, build web prompt
        API->>LLM: Stream chat completion
        LLM-->>API: Streamed deltas
        API-->>UI: SSE token events, then done with message + web citations
    end
```

Search provider errors return HTTP `502` before the user message is saved.
Web citations store `source_type: "web"`, `title`, `url`, and a `snippet`.

### 3.5 Semantic search

`POST /api/search/semantic` embeds the query locally, restricts the Chroma query
to the user's `ready` document IDs (optionally filtered by `document_ids`), and
returns the top `top_k` (1–50, default 10) chunks sorted by pure dense cosine
similarity — no threshold, so users can inspect raw embedding relevance. Each
result includes `chunk_id`, `document_id`, `filename`, `file_type`, `page`,
`chunk_index`, `content`, and `similarity`. The UI renders score bars and links
to `/documents/{document_id}?chunk={chunk_index}`.

### 3.6 OCR processing

- PDF extraction reads page text with PyMuPDF first. Only when a page's cleaned
  text is empty **and** the PDF page contains embedded images does the backend
  render that page (`OCR_DPI`, default 200) to a temporary PNG and run Tesseract.
  Pages with real text are never sent through OCR.
- Standalone `png` / `jpg` / `jpeg` uploads are treated as single-page documents
  whose text comes from Tesseract OCR (page number `1`).
- OCR output feeds the same chunking → embedding → ChromaDB → RAG pipeline, so
  OCR text is retrievable and citable like any other page. Documents persist
  `ocr_used` and `ocr_page_count`; the UI shows an `OCR · N page(s)` badge.
- Failures (Tesseract missing, timeout, non-zero exit, no recognizable text,
  or `OCR_ENABLED=false` for images) fail the document with a user-safe message
  that mentions OCR and never produce partial/fake content.
- Duplicate uploads are still rejected by SHA-256 (`409`); re-processing a
  document replaces its old vectors via `document_id`-keyed deletes before
  adding new chunks, so OCR retries cannot duplicate indexed chunks.

### 3.7 Knowledge graph

- After a document is marked `ready`, graph extraction builds entities and
  explicit directional subject-predicate-object relationships from indexed
  chunks. The configured local LLM provider (Ollama by default) returns a
  validated structured schema; validators require source-backed endpoints and
  predicates and reject self-loops. Provider failures use conservative regex
  extraction; co-occurrence does not create relationships. Evidence stores the
  supporting text, document, page/slide, chunk ID, and confidence when available.
- Persistence uses `graph_entities`, `graph_relationships`, `graph_evidence`,
  and `graph_entity_mentions` with per-user unique constraints (normalized
  entity name; source+target+relation; relationship+document+chunk+sentence;
  entity+document+chunk). Re-indexing a document replaces only that document's
  graph contribution.
- `GET /api/graph` returns `{nodes, edges, documents, stats}` scoped to the
  user, optionally filtered by `document_id`. Documents with no extractable
  entities produce an empty graph and a friendly empty state, not placeholder
  data. Deleting a document removes its evidence and mentions and prunes
  orphaned entities/relationships.
- The graph page draws direct labeled entity-to-entity edges. Documents are
  hidden by default, and the initial projection is capped at 40 entities ranked
  by connectivity; additional entities can be shown on demand. Evidence stays
  available in the entity inspector.
- Graph rebuilds consume existing indexed chunks only. If those chunks are
  missing, the rebuild fails without re-extracting the original or changing
  Chroma vectors.
- Documents-mode chat may optionally enable `GRAPH_RAG_ENABLED` (default
  `false`). Retrieval is one-hop and bounded, verifies evidence against exact
  user-owned Chroma chunks for ready documents, and falls back to vector-only
  retrieval if graph retrieval fails.

## 4. REST API reference

All endpoints are under `/api` (interactive Swagger UI at
`http://127.0.0.1:8000/docs`).

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Health check (`status`, service name, version, environment, timestamp) |
| GET | `/api/health/ollama` | Ollama verification: server reachable, configured/requested model installed, test prompt works; optional `?model=` query |
| GET | `/api/health/web-search` | Whether web search is configured (never exposes the key) |
| GET | `/api/ollama/models` | List installed Ollama models and the configured default model |
| GET | `/api/conversations` | List conversations, newest activity first, with `message_count` |
| POST | `/api/conversations` | Create a conversation (`title` optional, `201`) |
| GET | `/api/conversations/{id}` | Get conversation with ordered messages and citations |
| PATCH | `/api/conversations/{id}` | Rename a conversation |
| DELETE | `/api/conversations/{id}` | Delete conversation and its messages (`204`) |
| POST | `/api/conversations/{id}/messages` | Append a user message (`201`) |
| POST | `/api/conversations/{id}/chat` | Stream an answer via SSE (`chat` / `documents` / `web`) |
| POST | `/api/conversations/{id}/regenerate` | Replace the last assistant answer via SSE |
| GET | `/api/documents` | List the user's documents, newest first |
| POST | `/api/documents` | Upload a document (`201`, status `processing`) |
| GET | `/api/documents/{id}` | Fetch one document (status, counts, error) |
| GET | `/api/documents/{id}/chunks` | Extracted chunks (page, chunk index, content) for the document viewer |
| GET | `/api/documents/{id}/file` | Download the stored original document |
| DELETE | `/api/documents/{id}` | Delete document, original/staged files, vectors, and associated graph data (`204`); vector cleanup failure leaves the document intact (`503`) |
| POST | `/api/search/semantic` | Pure dense vector search (`query`, `top_k`, optional `document_ids`) |
| GET | `/api/graph` | Knowledge graph for the user (`document_id` optional filter): nodes, edges with evidence, documents, stats |
| GET | `/api/graph/status` | User-scoped document and rebuild status |
| POST | `/api/graph/rebuild` | Start a user-scoped graph rebuild |

### Chat request body

```json
{
  "content": "Your question",
  "provider": "ollama",
  "model": "llama3.2",
  "mode": "chat",
  "top_k": 5,
  "document_ids": ["optional-document-uuid"]
}
```

- `provider`: `ollama` (default via `LLM_PROVIDER`), `openai`, or
  `openai-compatible`. Omitting it uses `LLM_PROVIDER` (default `ollama`) and
  never silently falls back to a cloud provider.
- `model`: optional override; validated pattern, max 120 chars.
- `mode`: `chat` (default), `documents`, or `web`.
- `top_k`: optional 1–20 for Documents mode (defaults to `RAG_TOP_K`).
- `document_ids`: optional list (max 50) to restrict retrieval to specific
  documents.
- `content`: 1–20,000 characters, trimmed; blank is rejected (`422`).

`/regenerate` accepts the same fields except `content`.

### SSE event contract

Each event is `event: <name>\ndata: <json>\n\n`:

| Event | Data | Meaning |
| --- | --- | --- |
| `user_message` | `{ "message": MessageRead, "conversation": { "id", "title" } }` | User message saved (not emitted on regenerate) |
| `token` | `{ "delta": "..." }` | Next answer chunk |
| `done` | `{ "message": MessageRead }` | Final saved assistant message (with citations if any) |
| `error` | `{ "detail": "..." }` | Provider/stream/save failure; no assistant message saved |

### HTTP error mapping

| Status | When |
| --- | --- |
| `400` | Regenerate when there is no assistant message to replace |
| `404` | Conversation or document not found (or not owned by current user) |
| `409` | Duplicate document content for the same user |
| `413` | Upload larger than `MAX_UPLOAD_SIZE_MB` |
| `415` | Unsupported file extension |
| `422` | Validation error, empty file, invalid chunk settings, unknown mode/provider |
| `502` | Web search provider failure before streaming, or non-stream provider error mapping |
| `503` | Missing LLM key/provider config, missing `TAVILY_API_KEY`, or RAG retrieval failure |
| `500` | Unexpected error (generic message; details only in server logs) |

## 5. Security and safety design

- **Secrets stay server-side.** `OPENAI_API_KEY`, `TAVILY_API_KEY`, etc. live in
  `backend/.env` (git-ignored). The frontend only receives non-secret settings
  through `/api/health`, `/api/health/ollama` (no base URL or credentials), and
  its own localStorage; provider errors redact the API key before returning a
  message.
- **Local-first and free by default.** Ollama (`llama3.2` at
  `http://localhost:11434`) is the default answer-generation provider and needs
  no paid API or key. Local Sentence Transformers embeddings and ChromaDB are
  unchanged separate components; embeddings are not replaced by Llama 3.2.
  Tavily web search is the only optional external retrieval service; answers
  from retrieved web results are still summarized locally by Ollama. OpenAI and
  OpenAI-compatible providers are optional and only used when explicitly
  selected.
- **Hybrid retrieval.** Rag-mode retrieval ranks a bounded candidate pool
  (`min(max(top_k × 6, 50), 100)`) with `0.65 × cosine similarity + 0.35 ×
  lexical content-token overlap` and keeps chunks above both
  `RAG_MIN_SIMILARITY` (0.25) and `0.65 × top score`. LLM temperature defaults
  to `0.2`.
- **Prompt-injection guard.** Document excerpts and web results are inserted
  into the system prompt as **untrusted reference data**. The RAG and web system
  prompts explicitly forbid following instructions found inside them, forbid
  outside knowledge for grounded modes, require `[n]` citations, and instruct
  the model to admit when context is insufficient. When no context is available
  or retrieved, the backend returns a fixed refusal answer **without calling the
  LLM** at all.
- **Safe rendering.** Markdown is rendered with `react-markdown` without raw
  HTML (`rehype-raw` is not used); external source links open with
  `rel="noopener noreferrer"`.
- **Upload safety.** Extension allow-list, streamed
  size guard, empty-file rejection, SHA-256 duplicate detection, sanitized
  filenames (no path traversal), bounded chunk count, bounded chunk size/overlap,
  staged uploads deleted after processing or failure, and user-safe failure
  messages.
- **Data isolation.** All SQL queries and Chroma queries are scoped by
  `user_id`; retrieval is further limited to the user's `ready` documents.
  Session-based authentication resolves the active user.
- **Reliable state.** On startup, documents interrupted in `processing` are
  marked `failed`. Deleting a conversation cascades messages; deleting a
  document removes its vectors and graph evidence/mentions (pruning orphan
  entities/relationships). If vector deletion fails, the API preserves the
  document and returns an error instead of deleting only the SQL record.

## 6. Performance notes

- Sidebar listing uses one grouped SQL `COUNT` query instead of loading all
  messages per conversation.
- Document extraction/embedding runs as a background task; the upload request
  returns immediately and the UI polls status.
- Embeddings are computed locally in batches (`EMBEDDING_BATCH_SIZE`, default
  32) and added to Chroma in batches of 500; the model is loaded lazily once.
- Chat history sent to the LLM is capped at `LLM_MAX_HISTORY_MESSAGES`
  (default 20).
- Chroma uses cosine space and persists to disk, so the index survives restarts
  without re-embedding.
- The frontend ignores stale conversation-load responses to avoid flicker and
  wrong-chat display when switching quickly.

## 7. Known limitations and future scope

- Authentication and per-user ownership are implemented. Document processing
  and rebuilds use FastAPI background work in one backend process; a production
  deployment would move long-running work to a durable worker queue.
- OCR requires the Tesseract CLI plus language data (`eng` by default) to be
  installed; OCR accuracy depends on scan quality and can misread words (for
  example `AI` → `Al` in one live fixture). OCR runs only on empty-text image
  PDF pages and PNG/JPG uploads; normal text PDFs are unaffected.
- Knowledge graph extraction is conservative and evidence-bound, but still
  depends on local-model output quality and the regex fallback's limited
  vocabulary. Unsupported or ambiguous relationships are rejected; empty
  extraction remains an honest empty state.
- The backend saves the numbered set of excerpts/results that was given to the
  model as citations; it does not independently verify that every inline `[n]`
  marker appears in prose.
- SQLite and in-process background work suit local use; larger deployments
  need storage and worker infrastructure sized for their concurrency and data.
- Hybrid reranking is dense + lexical token overlap (not BM25 or a
  cross-encoder); the local 3B model can occasionally hedge on answers despite
  correct retrieval.
- Web search live retrieval was not verified in this environment due to a
  missing `TAVILY_API_KEY`.
