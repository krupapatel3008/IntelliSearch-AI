# IntelliSearch AI

## Research that connects the dots.

Your AI-powered workspace for documents, intelligent search, conversations, and connected knowledge.

IntelliSearch AI brings a personal document library and AI research tools together. Ask questions across your files, find related ideas with semantic search, and trace answers back to their source material instead of relying on unsupported responses.

## Application Screenshots

### Authentication
| Login | Signup |
|---|---|
| ![Login](docs/screenshots/login.png) | ![Signup](docs/screenshots/signup.png) |

### Main Workspace
| Dashboard | Chat | Semantic Search |
|---|---|---|
| ![Dashboard](docs/screenshots/dashboard.png) | ![Chat](docs/screenshots/chat.png) | ![Semantic Search](docs/screenshots/semantic-search.png) |

### Documents and Knowledge
| Documents | Knowledge Graph |
|---|---|
| ![Documents](docs/screenshots/documents.png) | ![Knowledge Graph](docs/screenshots/knowledge-graph.png) |

### Account
| Profile | Settings |
|---|---|
| ![Profile](docs/screenshots/profile.png) | ![Settings](docs/screenshots/settings.png) |

## Features

- **Secure multi-user authentication:** Email-verified registration, password sign-in, passwordless email-code login, and password reset.
- **Profile and account settings:** Manage account details and workspace preferences.
- **Document management:** Upload, process, browse, and open supported documents.
- **RAG chat with citations:** Ask questions grounded in relevant document passages and inspect source references.
- **Semantic search:** Discover conceptually related passages across indexed documents.
- **Interactive knowledge graph:** Explore a bounded entity-first graph with directional relationship edges and source evidence; source-document nodes are optional.
- **Conversation history:** Return to and manage previous conversations.
- **Optional web search:** Use Tavily to supplement document-based answers with web sources.
- **Responsive interface:** Light and dark themes across desktop and mobile layouts.

## Architecture

```mermaid
flowchart LR
    Browser["React + TypeScript frontend"] -->|"JSON, uploads, streamed responses"| API["FastAPI API"]
    API --> DB[("SQLite")]
    API --> Files["Local document storage"]
    API --> Vectors[("ChromaDB")]
    API --> Embed["Sentence Transformers embeddings"]
    API --> Ollama["Ollama + Llama 3.2<br/>default local LLM"]
    API -. optional .-> CloudLLM["OpenAI-compatible LLM"]
    API -. optional .-> Tavily["Tavily web search"]
    API -. optional .-> SMTP["SMTP email delivery"]
    API -. scanned documents .-> OCR["Tesseract OCR"]
```

In local development, Vite proxies `/api` requests to FastAPI. The backend coordinates authentication, document processing, retrieval, chat, search, and graph operations. SQLite stores application records, ChromaDB stores searchable vectors, and uploaded files are kept in backend storage. The embedding model and default Ollama model run locally; optional integrations make external requests when enabled.

For more detail, see [Architecture](docs/ARCHITECTURE.md), [RAG pipeline](docs/RAG_PIPELINE.md), and [Database](docs/DATABASE.md).

## Technology stack

- **Frontend:** React, TypeScript, Vite, Tailwind CSS, React Router, and React Flow.
- **Backend:** Python, FastAPI, SQLAlchemy, and SQLite.
- **Retrieval and storage:** Sentence Transformers, ChromaDB, and local document storage.
- **AI and integrations:** Ollama with Llama 3.2 by default; optional OpenAI-compatible models, Tavily web search, SMTP email, and Tesseract OCR.

## Run locally

### Prerequisites

- Python 3.11 or newer (recommended; the dependency manifest does not declare a project-wide minimum)
- Node.js `^20.19.0` or `>=22.12.0` and npm
- [Ollama](https://ollama.com/) and the `llama3.2` model for local AI chat
- Tesseract OCR only if you need OCR for scanned PDFs or image uploads

### 1. Configure the backend

From the repository root:

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp -n .env.example .env
```

`backend/.env.example` contains placeholders and safe defaults. Add real values only to the untracked `backend/.env` file when enabling optional services; never put secrets in frontend variables or source control. See [Environment configuration](#environment-configuration).

### 2. Start Ollama

In a separate terminal, install Ollama for your platform, then run:

```bash
ollama serve
ollama pull llama3.2
```

Ollama is the default LLM provider. The backend can start without it, but AI generation requires an available provider and model.

### 3. Start the backend

In a terminal from the repository root:

```bash
cd backend
source .venv/bin/activate
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

The API is at `http://127.0.0.1:8000`; interactive API documentation is at `http://127.0.0.1:8000/docs`.

### 4. Start the frontend

In another terminal from the repository root:

```bash
cd frontend
npm ci
npm run dev
```

Open the local URL printed by Vite, typically `http://localhost:5173`. The development proxy forwards `/api` to the backend.

## Environment configuration

Copy `backend/.env.example` to `backend/.env`; configure only the integrations you plan to use.

| Purpose | Configuration |
|---|---|
| Email verification, email-code login, and password reset | SMTP host, port, username, password, and sender address. `SMTP_FROM_NAME` defaults to `IntelliSearch AI`. |
| Web search | `TAVILY_API_KEY` enables Tavily web search. |
| Alternative LLM | Ollama is the default. Optional OpenAI or OpenAI-compatible providers use their respective provider, model, base URL, and API-key settings. |
| Session signing | Development creates a temporary signing key. Production requires a persistent `JWT_SECRET_KEY` of at least 32 characters and valid public `CORS_ORIGINS`. |
| Frontend API origin | `VITE_API_BASE_URL` is only needed when the frontend is served from a different origin; it is not needed for the default Vite proxy. |
| OCR | Install Tesseract and configure its executable only if OCR is required. |
| Optional graph-enhanced Documents-mode retrieval | Set `GRAPH_RAG_ENABLED=true` to enable bounded, evidence-verified graph chunks; it is disabled by default and falls back to vector-only retrieval on graph errors. |

SMTP is optional for starting the application, but email-based verification and recovery require working SMTP configuration. Keep all credentials in the backend environment file; no secret values belong in this README.

## Tests and verification

Run the backend tests with the backend virtual environment active:

```bash
cd backend
source .venv/bin/activate
python -m pytest -q
```

Run frontend tests, TypeScript checks, and the production build:

```bash
cd frontend
npm test
npm run typecheck
npm run build
```

Latest available verification: **70 focused backend tests passed; the full
backend suite passed 288 tests.** The focused Knowledge Graph page suite passed
20 tests; frontend TypeScript checks and the production build passed. Tests
used isolated fixtures; no real user documents, graph rebuilds, reindexing, or
Chroma data were used or modified.

## Security and privacy

- Passwords are hashed with Argon2id. Sessions use HttpOnly cookies and CSRF protection.
- Passwords must be at least 12 characters and include an uppercase letter, a number, and a special character.
- User-owned records and vector searches are scoped by user identity.
- Local Ollama and local embeddings are the default, so document content does not need to be sent to a hosted LLM for the default setup.
- Optional hosted LLMs and web search make requests to their providers. Email verification and recovery use the configured SMTP provider.
- Database, uploaded-file, and vector-store locations default to backend storage directories. Protect these files and configure backups appropriate to your environment.
- `.gitignore` excludes environment files, local databases, uploads, vector data, and backups. Never commit credentials or private user data.

## Project structure

```text
backend/
  app/                 FastAPI routes, models, schemas, and services
  tests/               Backend tests
frontend/
  src/                 React pages, components, hooks, and API client
docs/                  Architecture and implementation notes
```

## Troubleshooting

- **Frontend cannot reach the API:** Start the backend on port `8000`; the Vite development server proxies `/api` to `127.0.0.1:8000`.
- **Ollama is unavailable or the model is missing:** Start `ollama serve`, pull `llama3.2`, and check `GET /api/health/ollama`.
- **Email codes do not arrive:** Confirm SMTP settings in `backend/.env` and check the backend logs. For Gmail, use an app password. Email delivery depends on valid SMTP configuration and has not been independently verified.
- **Scanned documents have no extracted text:** Install Tesseract and confirm it is available to the backend process.
- **Initial embedding setup is slow:** The local Sentence Transformers model may need to download the first time it is used.

## Possible next steps

- Add an authorized, non-production end-to-end integration environment for protected workspace flows.
- Expand knowledge graph extraction and evaluation for more document types and domain vocabularies.
- Add operational guidance for production deployment, monitoring, and backup recovery.
