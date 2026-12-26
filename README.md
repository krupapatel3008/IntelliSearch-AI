# IntelliSearch AI

> Research that connects the dots.

An AI-powered workspace for document research. Upload files, search their
content semantically, ask citation-grounded questions, and explore
source-supported relationships in a knowledge graph.

**Built with:** React 19, TypeScript, FastAPI, SQLite, ChromaDB, Sentence
Transformers, and local Ollama (`llama3.2`) by default.

## Overview

IntelliSearch AI combines document management, semantic search, retrieval-
augmented generation (RAG), and knowledge graph exploration in one workspace.
Local Ollama and embedding models are the defaults; optional hosted providers,
web search, and SMTP can be configured when needed.

## Key Features

- **Document library:** Upload PDF, TXT, DOCX, PPT, PPTX, PNG, JPG, JPEG, and
  WEBP files up to 20 MB each; empty files are rejected. Legacy PPT files are
  converted to PPTX with LibreOffice before extraction.
- **RAG chat:** Ask questions over ready documents and inspect source citations.
- **Semantic search:** Find related passages using vector similarity.
- **Knowledge graph:** Explore a bounded, entity-first graph with directional
  relationships and source evidence. Document nodes can be shown optionally.
- **Graph-enhanced retrieval:** Optionally add bounded, evidence-verified graph
  chunks to Documents-mode retrieval; disabled by default.
- **Authentication and accounts:** Email-verified registration, password and
  email-code sign-in, password reset, profile, and account settings.
- **Conversation history and web search:** Manage previous conversations and
  optionally supplement research with Tavily results.
- **Responsive interface:** Light and dark themes for desktop and mobile.

## Application Screenshots

### Main workspace

<p align="center">
  <img src="docs/screenshots/dashboard.png" width="32%" alt="IntelliSearch AI dashboard with workspace activity">
  <img src="docs/screenshots/chat.png" width="32%" alt="Document research chat with cited sources">
  <img src="docs/screenshots/semantic-search.png" width="32%" alt="Semantic search results across documents">
</p>

<p align="center">
  <img src="docs/screenshots/documents.png" width="48%" alt="Document library and processing status">
  <img src="docs/screenshots/knowledge-graph.png" width="48%" alt="Knowledge graph with entities and relationships">
</p>

### Account screens

<p align="center">
  <img src="docs/screenshots/login.png" width="48%" alt="IntelliSearch AI login screen">
  <img src="docs/screenshots/signup.png" width="48%" alt="IntelliSearch AI signup screen">
</p>

<p align="center">
  <img src="docs/screenshots/profile.png" width="48%" alt="Account profile settings">
  <img src="docs/screenshots/settings.png" width="48%" alt="Workspace settings">
</p>

## Architecture

```mermaid
flowchart LR
    Browser["React + TypeScript frontend"] -->|"JSON, uploads, SSE"| API["FastAPI API"]
    API --> DB[("SQLite")]
    API --> Files["Local document storage"]
    API --> Vectors[("ChromaDB")]
    API --> Embed["Sentence Transformers"]
    API --> Ollama["Ollama + llama3.2 (default)"]
    API -. optional .-> HostedLLM["OpenAI-compatible LLM"]
    API -. optional .-> Tavily["Tavily web search"]
    API -. optional .-> SMTP["SMTP email delivery"]
    API -. OCR .-> Tesseract["Tesseract"]
```

Vite proxies `/api` requests to FastAPI during local development. SQLite stores
application records, ChromaDB stores document vectors, and uploaded originals
and staged files use backend storage. The default LLM and embedding model run
locally; optional integrations can make external requests.

## RAG Pipeline

1. The backend extracts text from supported files. Tesseract handles image
   uploads, eligible scanned PDF pages, and images embedded in PPTX slides.
   Legacy PPT files are converted to PPTX with LibreOffice.
2. Text is split into overlapping chunks and embedded locally with
   `all-MiniLM-L6-v2`; vectors and metadata are stored in ChromaDB.
3. Documents-mode retrieval is scoped to the signed-in user's ready documents.
   It combines vector similarity with lexical overlap, then builds a bounded
   context and server-generated source citations.
4. Knowledge graph extraction uses structured output from local Ollama,
   evidence validation, and a conservative regex fallback. Unsupported
   relationships are rejected.
5. Optional `GRAPH_RAG_ENABLED=true` retrieval adds bounded, one-hop graph
   evidence after verifying its document ownership, chunk identity, and source
   text. It falls back to vector-only retrieval if graph retrieval fails.

See the [RAG pipeline guide](docs/RAG_PIPELINE.md) for details and limitations.

## Technology Stack

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS, React Router, and
  React Flow.
- **Backend:** Python, FastAPI, SQLAlchemy, and SQLite.
- **Search and storage:** Sentence Transformers, ChromaDB, and local file
  storage.
- **AI and integrations:** Ollama (`llama3.2`) by default; optional
  OpenAI-compatible providers, Tavily, SMTP, and Tesseract OCR.

## Installation and Setup

### Requirements

- Python 3.11 or newer (recommended; the dependency manifest does not declare
  a project-wide minimum).
- Node.js `^20.19.0` or `>=22.12.0` and npm.
- Ollama and the `llama3.2` model for local LLM features.
- Tesseract only if OCR is needed for scanned PDFs, image uploads, or images
  embedded in PPTX slides. Legacy PPT conversion requires LibreOffice.

### Configure the backend

From the repository root:

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp -n .env.example .env
```

### Start Ollama

In a separate terminal, install Ollama for your platform, then run:

```bash
ollama serve
ollama pull llama3.2
```

The backend can start without Ollama, but LLM generation requires an available
provider and model.

### Start the backend

In another terminal from the repository root:

```bash
cd backend
source .venv/bin/activate
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

The API is available at `http://127.0.0.1:8000`; interactive API
documentation is at `http://127.0.0.1:8000/docs`.

### Start the frontend

In another terminal from the repository root:

```bash
cd frontend
npm ci
npm run dev
```

Open the URL printed by Vite, typically `http://localhost:5173`. The
development proxy forwards `/api` requests to the backend.

## Environment Configuration

Copy `backend/.env.example` to `backend/.env`. The template contains active
development values and commented examples for optional settings. Values in
`backend/.env` override application defaults.

Its active LLM entries are `LLM_PROVIDER=ollama`,
`OLLAMA_BASE_URL=http://localhost:11434`, and `OLLAMA_MODEL=llama3.2`. The
template documents graph settings as comments (`# GRAPH_ENABLED=true`,
`# GRAPH_RAG_ENABLED=false`); application defaults match these values. Graph
extraction is enabled by default, while graph-enhanced RAG is disabled by
default.

| Purpose | Relevant settings |
| --- | --- |
| Optional hosted LLM | Uncomment and configure the relevant `OPENAI_*` or `OPENAI_COMPATIBLE_*` settings and select the provider. |
| Email verification and recovery | SMTP settings are optional; configure `SMTP_HOST`, `SMTP_FROM_EMAIL`, and, when required, matching `SMTP_USERNAME` and `SMTP_PASSWORD`. |
| Web search | Configure `TAVILY_API_KEY` to use Tavily. |
| Production sessions | Set a persistent `JWT_SECRET_KEY` of at least 32 characters; the template's development key behavior is not suitable for production. |
| Upload limit | `MAX_UPLOAD_SIZE_MB` is an optional override; the default is 20 MB per file. |
| OCR | Install Tesseract; `OCR_ENABLED` and `TESSERACT_CMD` are optional settings. |
| Graph | `GRAPH_ENABLED` and `GRAPH_RAG_ENABLED` are optional settings; their defaults are `true` and `false`, respectively. |
| Storage overrides | `DATABASE_URL`, `UPLOADS_DIR`, and `CHROMA_DIR` are optional settings. |

`VITE_API_BASE_URL` is a frontend build-time override, not a setting in the
backend template; it is unnecessary with the default Vite development proxy.
Development generates a temporary session-signing key. Production also
requires valid `CORS_ORIGINS`. SMTP is optional for starting the app, but email
features require working SMTP configuration. Keep credentials in
`backend/.env`, not in frontend variables, the README, or source control.

## Testing and Verification

Run backend tests:

```bash
cd backend
source .venv/bin/activate
python -m pytest -q
```

Run frontend tests, type checking, and the production build:

```bash
cd frontend
npm test
npm run typecheck
npm run build
```

Previously completed verification (not rerun for this README update): **70
focused backend tests passed; the full backend suite passed 288 tests.** The
focused Knowledge Graph page suite passed 20 tests; TypeScript checks and the
production build passed. Backend tests used isolated fixtures; no real user
documents, graph rebuilds, reindexing, or Chroma data were modified.

## Project Structure

```text
backend/
  app/                 FastAPI routes, models, schemas, and services
  tests/               Backend tests
frontend/
  src/                 React pages, components, hooks, and API client
docs/                  Architecture, database, and implementation guides
```

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [RAG pipeline](docs/RAG_PIPELINE.md)
- [Database](docs/DATABASE.md)
- [Demo guide](docs/DEMO_GUIDE.md)

## Security and Privacy

- Passwords are hashed with Argon2id; sessions use HttpOnly cookies and CSRF
  protection.
- Passwords must be at least 12 characters and include an uppercase letter,
  a number, and a special character.
- Database records and vector searches are scoped to the authenticated user.
- Ollama and embeddings run locally by default. Optional hosted LLMs and web
  search send requests to their configured providers; SMTP handles email.
- Database, uploads, original files, and vector data are stored under backend
  directories by default. Protect local data and configure backups for your
  deployment.
- `.gitignore` excludes environment files, local databases, uploads, vector
  data, and backups. Do not commit credentials or private user data.

## Troubleshooting

- **Frontend cannot reach the API:** Run the backend on port `8000` and the
  Vite frontend; its development server proxies `/api` to `127.0.0.1:8000`.
- **Ollama is unavailable or the model is missing:** Start `ollama serve`, pull
  the configured model (default `llama3.2`), and check `/api/health/ollama`.
- **Email codes do not arrive:** Verify the SMTP host, port, sender, credentials,
  and TLS/SSL settings in `backend/.env`.
- **OCR does not run:** Install Tesseract and verify `OCR_ENABLED` and
  `TESSERACT_CMD` in the backend environment.
- **First embedding use is slow:** The local Sentence Transformers model is
  loaded on demand and may need to download if it is not cached.

## Known Limitations

- Knowledge graph extraction is conservative. Unsupported or ambiguous
  relationships are rejected; model quality and fallback vocabulary limit
  recall.
- Graph-enhanced retrieval is optional and bounded to one hop, not general
  multi-hop graph reasoning.
- Background document processing runs in-process. A restart during processing
  marks interrupted documents failed; they must be uploaded again.
- OCR requires Tesseract and depends on scan quality.
- Email delivery depends on valid SMTP configuration and has not been
  independently verified. Production deployment and protected end-to-end
  workflows have not been independently validated here.

## Future Improvements

- Add an authorized, non-production end-to-end environment for protected
  workspace flows.
- Expand knowledge graph extraction and evaluation across document types and
  domain vocabularies.
- Add production deployment, monitoring, and backup-recovery guidance.
