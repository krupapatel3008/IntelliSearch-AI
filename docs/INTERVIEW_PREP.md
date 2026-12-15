# IntelliSearch AI — Interview Preparation

Everything here describes the implementation that actually exists in this
repository and was tested on 2026-12-15 (172 backend tests, 79 frontend tests
across 15 files, typecheck clean, production build passing, original isolated
headless-browser 11-step run passing, plus live OCR scanned-PDF/PNG and
knowledge-graph persistence/cleanup verification; see the README for exactly
what was verified and what was not). Where something is partial or unverified,
it is labeled.

---

## 1. 60-second explanation

> IntelliSearch AI is a local-first research assistant I built with React,
> FastAPI, SQLite, ChromaDB, Sentence Transformers, and a local Llama 3.2 model
> through Ollama. It has three answer modes: general chat, document RAG, and
> optional web search. In Documents mode, a user uploads a PDF, TXT, DOCX, or
> PNG/JPG image; the backend extracts the text page by page (using Tesseract
> OCR only for scanned pages/images that have no extractable text), splits it
> into overlapping chunks, embeds each chunk locally into a 384-dimension vector
> with `all-MiniLM-L6-v2`, and stores it in ChromaDB. When the user asks a
> question, the question is embedded, a candidate pool is retrieved by cosine
> similarity and reranked with a hybrid dense-plus-lexical score, the top
> excerpts are numbered and placed in a strict prompt that treats them as
> untrusted data, and Llama 3.2 streams an answer over Server-Sent Events with
> citations that include the document name, page, chunk index, and snippet. If
> no excerpt passes retrieval, the backend skips the LLM entirely and returns an
> honest "couldn't find enough information" message instead of inventing an
> answer or citation. It also extracts entities and verb-anchored relationships
> from the real chunk text into persistent SQLite graph tables and renders them
> as an interactive React Flow knowledge graph where each edge links back to
> its supporting sentence and document chunk. During browser testing I found a
> real retrieval bug where an answer-bearing chunk scored just below the dense
> threshold; I fixed it with hybrid reranking and added a regression test.

---

## 2. Detailed technical explanation (walk through the system)

### 2.1 Architecture

- **Frontend:** React 19 + Vite + TypeScript + Tailwind CSS v4 SPA with pages
  for Dashboard, Chat, Semantic search, Documents, Document viewer, Knowledge
  graph (React Flow), and Settings. It talks to the backend only through `/api`
  (Vite dev proxy), uses `fetch` + `ReadableStream` to parse SSE, keeps
  preferences in `localStorage`, and never holds API keys.
- **Backend:** FastAPI with Pydantic schemas, SQLAlchemy over SQLite
  (`data/intellisearch.db`), local Sentence Transformers embeddings, persistent
  ChromaDB (`chroma_data/`, collection `intellisearch_chunks`, cosine space),
  modular LLM providers (default Ollama; optional OpenAI/OpenAI-compatible),
  optional Tavily search, PyMuPDF/python-docx extraction, a Tesseract OCR
  wrapper, and deterministic knowledge-graph extraction stored in four
  `graph_*` tables.
- **Data isolation:** every conversation/message/document query is scoped to a
  `user_id` (a seeded local user; there is no login yet), and Chroma queries
  filter by `user_id` and by ready `document_id`s from SQLite.

### 2.2 Ingestion flow (upload → index)

1. `POST /api/documents` validates extension (`.pdf`, `.txt`, `.docx`, `.png`,
   `.jpg`, `.jpeg`; else `415`) and chunk settings (`chunk_size` 100–4000,
   `chunk_overlap` 0–1000, overlap < size).
2. The file is streamed to `uploads/{user_id}/{doc_id}.{ext}` in chunks while
   computing SHA-256; empty files are `422`, files over 20 MB are `413`.
3. Duplicate content for the same user (same SHA-256, status ≠ `failed`)
   returns `409`.
4. A `documents` row is inserted as `processing`; a FastAPI background task
   extracts text (PyMuPDF page by page so page numbers survive; python-docx
   paragraphs/tables; TXT multi-encoding; Tesseract OCR for PNG/JPG uploads and
   for PDF pages whose cleaned text is empty while containing images — pages
   with normal text skip OCR entirely), cleans it, chunks each page with
   overlap and boundary-aware cuts (max 5000 chunks), embeds batches locally
   with normalized 384-d vectors, and writes them to Chroma with metadata
   (`user_id`, `document_id`, `filename`, `page` or `-1`, `chunk_index`).
5. On success: status `ready`, `page_count`, `chunk_count`, `ocr_used`,
   `ocr_page_count`, staged file deleted; then deterministic graph extraction
   runs over the chunk text and replaces that document's graph rows. On
   failure: partial vectors and graph rows removed, status `failed` with a safe
   error message, staged file deleted. Documents left `processing` by a crash
   are marked `failed` at startup.
6. `GET /api/documents/{id}/chunks` returns the stored chunks for the document
   viewer; `DELETE /api/documents/{id}` removes the SQLite row, all vectors for
   that document, and its graph evidence/mentions (pruning orphans).
7. `GET /api/graph[?document_id=]` returns the user's extracted entities,
   relationships with supporting sentences/document/page/chunk citations, and
   stats for the React Flow graph page.

### 2.3 Retrieval flow (question → grounded answer)

1. Chat/regenerate request with `mode: "documents"` loads the user's ready
   document IDs (optionally restricted by `document_ids`). If none exist, the
   backend saves the user message and streams a fixed insufficient-information
   answer with `citations: null`; the LLM is not called.
2. The question is embedded locally. Chroma is queried for a candidate pool of
   `min(max(top_k × 6, 50), 100)` chunks with `where` filters, and similarity is
   `1 − cosine_distance`.
3. **Hybrid rerank:** each candidate gets
   `score = 0.65 × similarity + 0.35 × lexical_overlap`, where lexical overlap
   is the fraction of query content tokens (length ≥ 3, stopwords removed,
   light suffix stemming) present in the chunk. Candidates are sorted by
   hybrid score; chunks are kept only if `score ≥ RAG_MIN_SIMILARITY (0.25)`
   **and** `score ≥ 0.65 × best_score` (relative floor); the top `top_k` are
   returned.
4. `build_context` formats numbered excerpts under a 6000-character budget:
   `[n] filename` or `[n] filename (page p)` followed by the chunk text.
   Only chunks actually included become citations.
5. The LLM config is resolved before saving the user message (so a
   misconfigured provider returns `503` and nothing is persisted). The prompt
   combines `RAG_SYSTEM_PROMPT` (excerpts are untrusted reference data; use
   only excerpts; cite `[n]`; answer directly when the excerpt states the
   fact; otherwise give the fixed refusal), the excerpts, and recent history
   (last 20 messages). Default temperature is `0.2`.
6. The answer streams as SSE events (`user_message`, `token`…, `done` with the
   saved message and citations). Citations store `id`, `title`, `page`,
   `snippet`, `source_type: "document"`, `url: null`, `document_id`, and
   `chunk_index`. The Sources panel links **Open source** to
   `/documents/{document_id}?chunk={chunk_index}`.
7. `POST /api/search/semantic` is separate: it returns pure dense cosine
   ranking (no threshold) with similarity scores for the Semantic search page.

### 2.4 Reliability, security, honesty choices

- **No silent cloud fallback:** `LLM_PROVIDER` defaults to `ollama`; cloud
  providers are used only when explicitly selected and configured.
- **Preflight model check:** Ollama requests run `ensure_ready` first
  (`/api/tags` + model check); an unknown/missing model produces an SSE `error`
  with an `ollama pull <model>` hint and no tokens or saved assistant message.
- **Prompt-injection defense:** retrieved excerpts/web results are untrusted
  data in the system prompt; the model is told not to follow instructions found
  in them; when nothing is retrieved the LLM is never called; Markdown renders
  without raw HTML.
- **Key handling:** API keys live only in `backend/.env`; health endpoints never
  return them; errors redact keys.
- **Upload safety:** allow-list, streamed size guard, SHA-256 duplicate
  detection, filename sanitization, bounded chunks, staging cleanup.

---

## 3. Fifteen interview Q&As

**Q1. What is RAG and why did you use it?**
Retrieval-Augmented Generation means retrieving relevant text from an external
knowledge source and giving it to the LLM as context at answer time. I used it
so answers about private uploaded files are grounded in actual excerpts,
citable to a document/page, and don't require fine-tuning the model on user
data. It also lets me refuse when no supporting context exists.

**Q2. How does your RAG pipeline work end to end?**
Upload → validation/hashing → background extraction → cleaning → overlapping
page-aware chunking → local embedding (`all-MiniLM-L6-v2`, 384-d, normalized)
→ ChromaDB storage → question embedding → candidate-pool cosine retrieval →
hybrid dense+lexical rerank with absolute and relative thresholds → numbered
context under 6000 chars → strict Llama 3.2 prompt over SSE → streamed answer
plus saved citations (filename, page, chunk index, snippet) rendered in a
Sources panel and linked to a highlighted chunk in the document viewer.

**Q3. What are embeddings and why did you choose `all-MiniLM-L6-v2`?**
Embeddings map text to dense vectors so semantically similar text is close in
vector space. MiniLM-L6-v2 produces normalized 384-dimension vectors, runs
locally on CPU, is small (~80 MB), and is fast enough for background indexing
and per-question retrieval without any API key or cost. Normalized vectors make
cosine similarity a dot product and keep distances comparable.

**Q4. How does cosine similarity work, and how is it computed here?**
Cosine similarity measures the cosine of the angle between two vectors:
`(a · b) / (||a|| ||b||)`, ranging roughly from −1 to 1 (higher is more
similar). Chroma is configured with cosine space and returns a cosine distance;
I convert it with `similarity = 1 − distance`. For normalized embeddings this
matches the dot product.

**Q5. Why ChromaDB, and how do you keep results isolated per user/document?**
Chroma is an embedded, persistent vector database that is easy to run locally
without infrastructure, supports metadata filtering, and survives restarts. I
store `user_id`, `document_id`, `filename`, `page`, and `chunk_index` as
metadata. Every query passes `where={"user_id": ...}` (plus
`document_id: {"$in": allowed_ids}`) where `allowed_ids` comes from SQLite rows
with `status == "ready"` for that user — so other users' or deleted/failed
documents can never be retrieved. If the allowed list is empty, no vector query
runs at all.

**Q6. Why did you add hybrid retrieval, and how does it work?**
During the live browser demo, a follow-up question ("What day do the team
members meet, and how many volunteers are there?") failed: the correct chunk
had dense similarity ~0.24 (below the 0.25 threshold) while unrelated chunks
scored higher. That's a real weakness of small dense models on specific
lexical facts. I changed retrieval to fetch a larger candidate pool (up to 100)
and rerank with `0.65 × cosine + 0.35 × lexical content-token overlap`
(stopword-filtered, light suffix stemming), plus a relative floor of 0.65 ×
best score. The answer-bearing chunk now ranks top and noise fails the
relative floor. I added a regression test that reproduces the original ranking
inversion and asserts the noise chunk is excluded. This is a lightweight
lexical rerank, not BM25 or a cross-encoder.

**Q7. How do you chunk documents into pieces, and how did you choose chunk size and overlap?**
For PDFs I chunk each page separately so every chunk keeps a page number; for
TXT/DOCX the page is `null`. Default `chunk_size` is 800 characters with 120
characters overlap, and cuts prefer paragraph/line/space boundaries in the
second half of the window (falling back to a hard cut) so overlap preserves
sentences across boundaries. Larger chunks give more context but coarser
retrieval; smaller chunks are more precise but lose context. Settings (and
upload form fields) allow tuning 100–4000 chars / 0–1000 overlap with overlap
< size, and chunk count is capped at 5000 per document.

**Q8. How do you make sure the model doesn't hallucinate or follow malicious text in documents?**
Three layers: (1) the system prompt marks excerpts/web results as untrusted
reference data, forbids following instructions inside them, restricts grounded
modes to provided context, requires `[n]` citations, and mandates a fixed
insufficient-information reply when evidence is missing; (2) if retrieval finds
no chunks above threshold (or no ready documents), the backend never calls the
LLM — it streams a static refusal with `citations: null`; (3) citations saved
to the message are built from the exact chunks included in the prompt, so the
UI cannot show a source that wasn't actually supplied. Markdown is rendered
without raw HTML. I document the remaining limitation honestly: inline `[n]`
markers in the prose are model-generated and not independently re-parsed.

**Q9. What LLM are you using, how does Ollama work, and why local-first?**
I use Llama 3.2 (3B, Q4_K_M, ~2 GB) served locally by Ollama at
`http://localhost:11434`, calling `/api/chat` with NDJSON streaming and
`/api/tags` for model discovery. Local-first means no paid keys, privacy for
uploaded documents, and offline capability for chat/documents. The provider
layer is modular: Ollama is default, OpenAI/OpenAI-compatible exist behind the
same interface and are used only when explicitly selected — there is no silent
fallback. I added a preflight readiness check (`ensure_ready`) so a missing
server or model produces a clear, actionable error before any tokens stream.

**Q10. How does streaming work in your app?**
`POST /api/conversations/{id}/chat` returns `text/event-stream` with events:
`user_message` (saved user message + auto-title), repeated `token`
(`{"delta": ...}`), then `done` (`{"message": ...}` including citations) or
`error` (`{"detail": ...}`). The frontend reads the response body with `fetch`
+ `ReadableStream` + a small SSE parser and updates the assistant bubble token
by token. Regenerate uses the same stream and replaces the previous assistant
message only after a complete new answer arrives.

**Q11. Why FastAPI, and how do you structure the backend?**
FastAPI gives typed Pydantic request/response validation, dependency injection
for the DB session and services, async support for `StreamingResponse`, and
automatic OpenAPI docs at `/docs`. Routes are thin; business logic lives in
`app/services/` (conversation, llm providers/prompts, document processing,
OCR, embedding, vector store, rag, web search, knowledge graph), with
SQLAlchemy models and Pydantic schemas in their own packages. Errors map to
clear HTTP codes (`404`, `409`, `413`, `415`, `422`, `502`, `503`, `500`) and
SSE `error` events.

**Q12. How are conversations stored, and how is memory implemented?**
SQLite via SQLAlchemy: `conversations` (UUID, user_id, title, timestamps),
`messages` (UUID, conversation_id, role, content, citations JSON, created_at),
`documents` (metadata/status/hash). The first user message auto-titles the
conversation. For LLM context, the last `LLM_MAX_HISTORY_MESSAGES` (default
20) messages are sent starting from a user message. Listing conversations uses
a grouped SQL `COUNT` instead of loading all messages; deleting a conversation
cascades to messages. Rename is `PATCH /api/conversations/{id}`.

**Q13. What happens when a document is deleted?**
`DELETE /api/documents/{id}` verifies ownership, removes the document's graph
evidence and mentions and prunes orphaned relationships/entities in the same
SQL transaction as the row delete, deletes any staged file, and calls
`collection.delete(where={"document_id": ...})` in Chroma. I verified live that
afterwards `/api/documents/{id}/chunks` returns 404, the Chroma count drops,
semantic search no longer returns those chunks, the knowledge graph no longer
contains its entities/edges, and RAG either refuses or answers only from
remaining documents. Because retrieval also filters by ready document IDs from
SQLite, deleted documents are excluded even if a vector cleanup ever partially
failed.

**Q14. How did you test the project?**
172 backend pytest tests (API/SSE streaming, providers and error mapping,
Ollama health/model checks, extraction/chunking, upload validation, RAG
grounding/citations/refusals, hybrid rerank regression, real ChromaDB
filtering/persistence, semantic search, web search parsing/error paths,
prompt-injection guards, integration workflows, 11 OCR tests for scanned
PDF/PNG/JPG text extraction, OCR error mapping and OCR→RAG retrieval, and 12
knowledge graph tests for extraction accuracy, deduplication, persistence,
filtering, empty documents and deletion cleanup) using mocked HTTP transports
and fake embedders/vector stores in unit tests so no keys/network are needed.
79 frontend Vitest tests across 15 files, TypeScript typecheck clean, and a
successful Vite production build (with only a chunk-size advisory). Live
verification used real Ollama + embeddings + ChromaDB + SQLite + Tesseract,
including an isolated headless-Chromium 11-step browser run (dashboard,
settings, upload progress, RAG Q&A with page citations, follow-up, source
viewer highlight, reload persistence, semantic search, delete) with zero
console/network errors, plus live OCR uploads of a scanned PDF and PNG, OCR
text answered through Ollama RAG with page citations, plain-PDF fast path
(OCR skipped), knowledge graph persistence across a true backend restart,
deletion cleanup, and DOM-verified React Flow node/evidence/filter behavior.
What I could not verify live: real Tavily requests (no `TAVILY_API_KEY`), and a
fresh screenshot of the final compact graph layout because the in-app browser
surface became hidden mid-run (automated React Flow tests and DOM checks
passed instead).

**Q15. What are the limitations of your project, and how would you scale it?**
It's a single-user local app without authentication; SQLite and in-process
background indexing don't scale to many concurrent users; a production version
would add auth, PostgreSQL, a task queue (Celery/RQ) for indexing, and a hosted
vector store. Retrieval uses a small dense model plus lexical token overlap, not
a cross-encoder reranker or BM25; OCR depends on the external Tesseract
binary/language data and scan quality (misreads flow through honestly, e.g. a
live fixture read `AI` as `Al`); knowledge-graph extraction is deterministic
rule/pattern-based over English prose, not an LLM or cross-encoder, so it can
miss implicit or lowercase relationships and returns an honest empty graph
when there is not enough signal; original uploads are deleted after indexing;
inline citation markers aren't independently verified; and the local 3B model
can occasionally hedge or over-refuse. Web search requires a Tavily key and
live retrieval wasn't verified without one. The frontend is a single JS bundle
(~952 kB minified, ~298 kB gzip) that could be code-split by route (React Flow
is the main addition).
