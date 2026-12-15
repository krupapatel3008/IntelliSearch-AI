# IntelliSearch AI — Demo Guide

A practical script for showing the project in a final-year review, portfolio
demo, or viva. Total runtime: about 7–10 minutes, with a 5-minute short version
noted below.

## 1. One-line pitch

> IntelliSearch AI is a local-first research assistant with three grounded answer
> modes: general AI chat, document RAG over your uploaded PDF/TXT/DOCX and
> OCR'd scanned PDF/PNG/JPG files with numbered citations, and Tavily web
> search with cited, clickable sources. It also builds a persistent, interactive
> knowledge graph from the uploaded documents. API keys stay on the server, and
> the app refuses to answer from missing context instead of inventing facts.

## 2. Before the demo (10-minute checklist)

1. **Start local AI (Ollama + Llama 3.2 — default provider):**

   ```bash
   brew install ollama          # once
   ollama serve                 # keep running in its own terminal (localhost:11434)
   ollama pull llama3.2         # once (~2 GB)
   ollama run llama3.2          # optional sanity check; type /bye to exit
   ```

   No cloud API key is needed. In Settings, **Ollama (Local AI)** with model
   `llama3.2` should be selected by default; click **Test Connection** and
   confirm **Connected**, "Ollama server: Running", "Model llama3.2: Installed".
   (Optional cloud providers are only used if you explicitly pick one.)
   **OCR dependency:** install Tesseract once if you will demo scanned PDFs or
   PNG/JPG uploads: `brew install tesseract` (macOS) or
   `sudo apt install tesseract-ocr` (Ubuntu); verify with `tesseract --version`.
   Normal text PDFs/TXT/DOCX do not need Tesseract.
2. **Optional Web mode:** create a free Tavily key at https://app.tavily.com and
   put `TAVILY_API_KEY=tvly-...` in `backend/.env`. Without it, Web mode shows a
   clear "Web search is not configured" error (503) — an honest failure, not a
   fake answer.
3. **Start the backend** (terminal 1):

   ```bash
   cd "/Users/krupapatel/Desktop/AI Assistant/backend"
   source .venv/bin/activate
   uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
   ```

4. **Start the frontend** (terminal 2):

   ```bash
   cd "/Users/krupapatel/Desktop/AI Assistant/frontend"
   npm run dev
   ```

5. **Open** http://localhost:5173 and confirm:
   - The sidebar footer says **Backend online** (green).
   - Settings shows **Ollama (Local AI)** + `llama3.2` and **Ollama status:
     Connected**.
   - http://127.0.0.1:8000/api/health returns `{"status":"ok",...}` and
     http://127.0.0.1:8000/api/health/ollama returns `"status":"connected"`.
6. **Have ready** the synthetic sample file
   [`docs/samples/project-atlas-sample.txt`](samples/project-atlas-sample.txt).
   It is clearly labeled fictional/synthetic and contains facts for citation
   demos.
7. **Sanity-check tests (optional but convincing):**
   - Backend: `cd backend && source .venv/bin/activate && python -m pytest`
     → **172 passed**
   - Frontend: `cd frontend && npm test` → **79 passed across 15 files**
     (`npm run test` is `vitest run`); `npm run typecheck` and `npm run build`
     (build succeeds with Vite's chunk-size advisory).

## 3. Demo script (7 minutes)

| Time | Step | What to do | What to point out |
| --- | --- | --- | --- |
| 0:00 | Overview | Show the Dashboard (live counts, Ollama + web-search status), then the Chat / Semantic search / Documents / Settings sidebar and the Chat/Documents/Web mode toggle. Open Settings. | Real backend data on the dashboard, three answer modes, persisted theme/mode/provider prefs, API keys live only in `backend/.env`, backend status indicator. |
| 0:45 | General chat | In **Chat** mode ask: *"Explain retrieval-augmented generation in three sentences."* | Tokens stream in live; Markdown renders; Copy and Regenerate work; sidebar auto-titles the conversation; no citations shown because it is ungrounded chat. |
| 1:45 | Upload document | Go to **Documents** and upload `project-atlas-sample.txt`. Then try uploading the same file again, and try an unsupported file (e.g. `.gif`). (Optional: also upload a scanned/image-only PDF or a PNG/JPG screenshot to show OCR.) | Status moves Processing → Ready with size/type/chunk metadata; OCR-processed documents show an `OCR · N page(s)` badge. Duplicate shows a 409 message. Unsupported type is rejected client-side (and 415 server-side). |
| 2:45 | Grounded document Q&A | Return to Chat, switch mode to **Documents**, ask: *"When was Project Atlas launched and when did the first pilot library join?"* Then follow up with *"What day do the team members meet, and how many volunteers are there?"* Open **Sources**, click **Open source** to inspect the highlighted source chunk. Then ask the unrelated question: *"What is the capital of France?"* | Answers stream from local Llama 3.2 with `[n]` citations and page numbers (PDF); **Sources (n)** lists title, page, snippet, and **Open source** opens the document viewer with the cited excerpt highlighted. Retrieval uses hybrid dense + lexical reranking. The unrelated question returns the fixed "I couldn't find enough information in your documents…" answer with no sources and **does not call the LLM** — honest refusal instead of hallucination. |
| 4:00 | Web search (if key configured) | Switch mode to **Web**, ask: *"What changed in Python 3.14?"* | Numbered `[1]`, `[2]` citations; **Sources (n)** lists clickable links opening in new tabs; Regenerate runs a fresh search and closes the old Sources panel. (No key? Show the clear 503 message and skip to 5:00.) |
| 5:00 | Semantic search | Open **Semantic search**, search *"When was Project Atlas launched?"*, show ranked excerpts with similarity percentages, then click **Open source document**. | Real vector search (`POST /api/search/semantic`) ranked by cosine similarity over the Chroma index, not keyword filtering. |
| 5:30 | Knowledge graph | Open **Knowledge graph** (sidebar). Show the entity graph, use the document filter (e.g. `project-atlas-sample.txt`), click a node such as **Project Atlas**, and point to its source documents, relationships, supporting sentence, and citation link. | Interactive React Flow canvas; entities/edges were deterministically extracted from the actual chunk text (no LLM/fabricated data), persisted in SQLite across restarts, and each edge shows the exact supporting sentence + page/chunk citation. Empty documents show an honest empty state. Deleting a document removes its graph data. |
| 6:00 | Persistence & cleanup | Reload the page; reopen the conversation. Open Sources again. Delete the document on Documents, then clear/delete the conversation. | Messages, citations, Chroma index, and graph data survive a reload/restart. Deleting a document removes its vectors and graph data; semantic search and the graph no longer show it; deleting a conversation cascades messages and returns to the empty chat state. |
| 6:45 | Under the hood | Show `http://127.0.0.1:8000/docs` (Swagger) and run the test suites. | Full REST + SSE API documented (`/api/graph` included); 172 backend + 79 frontend automated tests pass without network or API keys. |

### 5-minute short version

Skip the duplicate/unsupported-file checks and Web no-results discussion. Do:
Settings → one Chat question → upload sample → one grounded question → one
unrelated question (refusal) → one Web question (if configured) → reload →
show `/docs` and test counts.

## 4. Sample queries

| Mode | Query | Expected behavior |
| --- | --- | --- |
| Chat | "Explain retrieval-augmented generation in three sentences." | Streamed general answer, no citations |
| Chat | "Write a small FastAPI endpoint that streams text." | Markdown code block with syntax highlighting |
| Documents | "When was Project Atlas launched and what are its two goals?" | Grounded answer citing `[1]`, Sources panel with the chunk snippet and page (PDF) |
| Documents | "What day do the team members meet, and how many volunteers are there?" | Grounded follow-up: Thursday evening, five volunteers (hybrid retrieval) |
| Documents | "Where does Project Atlas store its catalog?" | Grounded answer: local SQLite database, citation `[1]` |
| Documents | "What is the capital of France?" | Fixed insufficient-information answer, no citations, LLM not called |
| Web | "What changed in Python 3.14?" | Cited summary `[1]`, `[2]` with clickable sources (requires Tavily + LLM) |
| Any grounded | Regenerate on any answer | New answer replaces the old one; for Web mode a fresh search runs |

Exact wording of generated answers depends on the selected model; citations,
source panels, and refusal behavior are enforced by the backend.

## 5. Questions you may be asked

**How are citations generated and stored?**
The backend numbers the retrieved chunks (or web results) `[1]`, `[2]`, … in the
prompt, asks the model to cite those numbers, and saves the included sources as
JSON `citations` on the assistant message in SQLite. The Sources panel renders
that saved JSON. Limitation to mention honestly: the backend stores the numbered
retrieved set; it does not independently parse and verify every inline marker in
the prose.

**How do you prevent prompt injection from documents or web pages?**
Retrieved text is treated as untrusted reference data in the system prompt; the
model is explicitly told not to follow instructions found inside excerpts or
search results, to use only the provided context in grounded modes, and to
refuse when context is insufficient. When nothing is retrieved, the backend
never calls the LLM and streams a fixed refusal. Markdown is rendered without
raw HTML.

**Why didn't the document question call the LLM?**
If no ready documents exist, no chunk clears the hybrid thresholds (absolute
`RAG_MIN_SIMILARITY=0.25` and relative 0.65 × best score), or Web search
returns no usable results, the backend short-circuits with a fixed answer saved
with `citations: null`. This avoids fabricated answers and saves tokens.

**How does retrieval work?**
The question is embedded locally (`all-MiniLM-L6-v2`, 384-d); Chroma is queried
for a candidate pool of `min(max(top_k × 6, 50), 100)` chunks filtered by
`user_id` and the user's ready document IDs; candidates are reranked with
`0.65 × cosine similarity + 0.35 × lexical content-token overlap`; chunks must
beat both 0.25 and 65% of the top score, then the top `top_k` become numbered
excerpts under a 6000-char budget. I added the lexical component after a live
demo showed an answer-bearing chunk scoring 0.24 (below threshold) while noise
ranked higher; a regression test covers it. Semantic search is separate and
returns pure dense cosine ranking with scores.

**How is duplicate upload detected?**
The backend computes SHA-256 while streaming the upload to staging and rejects
the same content for the same user (`409`) unless the prior attempt `failed`.

**How does streaming work?**
`POST /api/conversations/{id}/chat` returns `text/event-stream` with events:
`user_message` (saved user message + title), repeated `token` (`delta`), then
`done` (saved assistant message) or `error`. The frontend reads it with `fetch`
+ `ReadableStream` and updates the assistant bubble token by token.

**Can you use it without paid APIs?**
Yes. Answer generation runs locally on Ollama + Llama 3.2 by default (no cloud
LLM key), and embeddings run locally with Sentence Transformers. Only Web mode
needs a Tavily key for retrieval (the summary is still generated by local
Llama 3.2). OpenAI is optional and never called by default.

**What about scalability / multi-user?**
It is designed as a single-user local app: SQLite, local Chroma, in-process
background tasks, and a seeded `local` user. Production evolution: auth and
per-user isolation (already scoped in queries), PostgreSQL, a worker queue for
indexing, and a hosted vector store.

**What did you test?**
172 backend pytest tests (API, streaming, providers, Ollama health/model/error
handling, extraction/chunking, original 149 tests intact plus 11 OCR tests and
12 knowledge graph tests covering Tesseract OCR of scanned PDF pages/PNG/JPG,
OCR → chunk → embed → Chroma → RAG retrieval and citations, OCR errors/fallback,
plain PDF fast path, rule-based entity/relationship extraction, deduplication,
persistence, document filtering, insufficient-information empty graphs,
re-indexing and deletion cleanup) and 79 frontend Vitest tests across 15 files
(UI, API/SSE parsing, Ollama client calls, validation, settings + connection +
web-search status, dashboard, semantic search, document viewer, sidebar
rename/delete, sources panel, OCR badges/errors, knowledge graph page with
React Flow node selection, filtering, empty and error states). TypeScript
typecheck is clean and the production build succeeds. Live verification on
2026-12-15 used real local Ollama Llama 3.2 + local embeddings + ChromaDB +
SQLite + Tesseract + React Flow, including real scanned-image-only PDF and PNG
uploads (`ocr_used: true`), OCR text answered with page/chunk citations through
Ollama RAG, a plain-text PDF confirming OCR is skipped, duplicate upload 409,
knowledge graph persistence across a true backend restart, deletion cleanup,
and DOM-verified UI checks of `/graph` node click/evidence/filter and OCR
badges. A fresh visual screenshot of the final compact graph layout was not
captured because the in-app browser surface became hidden during verification;
automated React Flow tests + DOM checks passed. Real Tavily web retrieval was
NOT verified because no `TAVILY_API_KEY` is configured; Web mode returns a
clear 503 and Settings shows "Not configured" (earlier phases used a clearly
labeled temporary local stub for the Tavily flow, now removed).

## 6. Troubleshooting during a demo

| Symptom | Fix |
| --- | --- |
| Sidebar says "Backend offline" | Start uvicorn on port 8000 and refresh; check `/api/health` |
| "OpenAI API key is not configured" (503) | Only if you switched to OpenAI in Settings; add a key to `backend/.env` + restart, or switch back to default Ollama (Local AI) |
| Ollama "Disconnected" / "Could not reach Ollama" | Run `ollama serve` (install first with `brew install ollama`) and click **Test Connection** in Settings |
| Ollama "model_missing" / "not installed" | Run `ollama pull llama3.2` (or the model name shown in Settings), then **Test Connection** |
| Web mode 503 | Add a free `TAVILY_API_KEY` to `backend/.env` and restart; Chat/Documents do not need it |
| Documents answer says it couldn't find enough information | Confirm document is **Ready**, ask using wording overlapping the document, or increase Top-K / lower `RAG_MIN_SIMILARITY`; the local 3B model may occasionally hedge even with correct excerpts |
| First upload is slow | First embedding model download (~80 MB) into `~/.cache/huggingface`; later uploads are fast |
| Document shows `failed` | Open card for `error_message` (corrupt PDF, password, no text, OCR failure, interrupted restart); delete and re-upload |
| OCR error on scanned PDF/PNG/JPG | Confirm `tesseract --version` works; install with `brew install tesseract` / `sudo apt install tesseract-ocr`, then retry (or set `TESSERACT_CMD`). Normal text PDFs never need OCR |
| Knowledge graph is empty | Extraction is deterministic rule-based over capitalized entities + verb patterns; a document with insufficient prose may produce no entities/edges (honest empty state). Graph indexing failure is logged and does not fail the ready document |

More troubleshooting is in the main [README](../README.md#troubleshooting).

## 7. Reset demo data

Delete test data from the UI (Documents page and sidebar delete buttons), or
reset everything from a terminal after stopping the backend:

```bash
cd "/Users/krupapatel/Desktop/AI Assistant/backend"
rm -f data/intellisearch.db
rm -rf chroma_data
rm -rf uploads/*
```

Restart the backend; the database, default local user, and empty vector
collection are recreated automatically. Frontend preferences live in browser
`localStorage` under `intellisearch-settings-v1` and can be cleared in DevTools.

## 8. Evidence checklist for your report / portfolio

Genuine screenshots from the 2026-12-15 isolated headless-Chromium run are in
[`docs/screenshots/`](screenshots/): dashboard, settings Ollama status, upload
progress, chat sources panel, follow-up sources, document viewer with cited
chunk highlighted, and semantic search results. They were captured against the
live backend/ChromaDB/Ollama with a synthetic verification PDF that was deleted
afterwards; the local DB also held the synthetic sample copy, so citations show
both copies of the same text. Capture your own updated screenshots from the
running app when demoing:

1. Dashboard with live counts and Backend online indicator
2. Settings showing Ollama (Local AI), `llama3.2`, **Connected**, and Web
   search **Not configured** (unless a Tavily key is configured)
3. Upload progress bar, then Documents page showing the file **Ready**
4. Documents-mode answer with **Sources** panel open showing page + snippet
5. Document viewer with the **Cited excerpt** highlighted (plus OCR badge and
   **View in knowledge graph** link for OCR-processed documents)
6. Semantic search results with similarity scores
7. Documents page showing an `OCR · N page(s)` badge after uploading a scanned
   PDF/image, and a **Knowledge graph** page with a node selected showing
   relationships, supporting sentence, and source-document citation link
8. Terminal output of `python -m pytest` and `npm test`
9. Swagger UI at `http://127.0.0.1:8000/docs` (including `GET /api/graph`)

Architecture, database, and RAG diagrams are Mermaid in
[ARCHITECTURE.md](ARCHITECTURE.md), [DATABASE.md](DATABASE.md), and
[RAG_PIPELINE.md](RAG_PIPELINE.md) — they render on GitHub/VS Code and can be
pasted into https://mermaid.live for PNG/SVG export.
