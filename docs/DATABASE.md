# IntelliSearch AI — Database & Storage Schema

IntelliSearch AI uses two local stores:

1. **SQLite** (`backend/data/intellisearch.db` by default) for users,
   conversations, messages, citations, document metadata, and the extracted
   knowledge graph.
2. **ChromaDB** (`backend/chroma_data/`) for document chunk embeddings.

Uploads are staged temporarily under `backend/uploads/{user_id}/`; the staged
copy is deleted after processing, while the original is retained under
`backend/originals/` until the document is deleted. API keys live in
`backend/.env`, never in the database.

## 1. Entity-relationship diagram

```mermaid
erDiagram
    USERS ||--o{ CONVERSATIONS : owns
    USERS ||--o{ DOCUMENTS : owns
    USERS ||--o{ AUTH_SESSIONS : owns
    USERS ||--o{ GRAPH_ENTITIES : owns
    USERS ||--o{ GRAPH_RELATIONSHIPS : owns
    CONVERSATIONS ||--o{ MESSAGES : contains
    GRAPH_ENTITIES ||--o{ GRAPH_RELATIONSHIPS : source
    GRAPH_ENTITIES ||--o{ GRAPH_RELATIONSHIPS : target
    GRAPH_RELATIONSHIPS ||--o{ GRAPH_EVIDENCE : supported_by
    DOCUMENTS ||--o{ GRAPH_EVIDENCE : cites
    GRAPH_ENTITIES ||--o{ GRAPH_ENTITY_MENTIONS : mentioned_in
    DOCUMENTS ||--o{ GRAPH_ENTITY_MENTIONS : contains

    USERS {
        integer id PK
        varchar username UK "unique, indexed"
        varchar email UK "nullable, unique, indexed"
        varchar password_hash "nullable"
        boolean email_verified
        datetime created_at
    }

    AUTH_SESSIONS {
        varchar id PK
        integer user_id FK "users.id, indexed, ON DELETE CASCADE"
        datetime expires_at
        datetime revoked_at
    }

    CONVERSATIONS {
        varchar id PK "UUID string(36)"
        integer user_id FK "users.id, indexed, ON DELETE CASCADE"
        varchar title "max 200, default 'New chat'"
        datetime created_at
        datetime updated_at
    }

    MESSAGES {
        varchar id PK "UUID string(36)"
        varchar conversation_id FK "conversations.id, indexed, ON DELETE CASCADE"
        varchar role "user or assistant"
        text content
        json citations "nullable: list of Citation"
        datetime created_at
    }

    DOCUMENTS {
        varchar id PK "UUID string(36)"
        integer user_id FK "users.id, indexed, ON DELETE CASCADE"
        varchar filename "sanitized original name"
        varchar file_type "supported file extension"
        integer size_bytes
        varchar status "processing, ready, or failed"
        integer page_count "nullable (PDF or single-page image)"
        integer chunk_count "nullable"
        varchar content_hash "nullable, SHA-256, indexed"
        text error_message "nullable, user-safe message"
        boolean ocr_used "default false, true when OCR ran"
        integer ocr_page_count "default 0"
        datetime created_at
    }

    GRAPH_ENTITIES {
        varchar id PK "UUID string(36)"
        integer user_id FK "users.id, indexed, ON DELETE CASCADE"
        varchar name "display form"
        varchar normalized_name "unique per user"
        varchar entity_type "person, organization, location, technology, concept, date, event, document, or metric"
        text aliases_json "nullable JSON aliases"
        float confidence "nullable extraction confidence"
        varchar extraction_method "nullable"
        datetime created_at
    }

    GRAPH_RELATIONSHIPS {
        varchar id PK "UUID string(36)"
        integer user_id FK "users.id, indexed, ON DELETE CASCADE"
        varchar source_entity_id FK "graph_entities.id, indexed, ON DELETE CASCADE"
        varchar target_entity_id FK "graph_entities.id, indexed, ON DELETE CASCADE"
        varchar relation "normalized directional predicate"
        float confidence "nullable extraction confidence"
        varchar extraction_method "nullable"
        datetime created_at
    }

    GRAPH_EVIDENCE {
        varchar id PK "UUID string(36)"
        varchar relationship_id FK "graph_relationships.id, indexed, ON DELETE CASCADE"
        varchar document_id FK "documents.id, indexed, ON DELETE CASCADE"
        integer chunk_index
        integer page "nullable"
        text sentence "supporting sentence, max 600 chars"
        varchar chunk_id "nullable exact vector ID"
        float confidence "nullable extraction confidence"
        varchar extraction_method "nullable"
    }

    GRAPH_ENTITY_MENTIONS {
        varchar id PK "UUID string(36)"
        varchar entity_id FK "graph_entities.id, indexed, ON DELETE CASCADE"
        varchar document_id FK "documents.id, indexed, ON DELETE CASCADE"
        integer chunk_index
        integer page "nullable"
    }
```

ChromaDB chunks are linked to `documents.id` through metadata
(`document_id`), not a SQL foreign key.

## 2. SQLite tables

### `users`

| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | INTEGER | PRIMARY KEY | Auto-increment |
| `username` | VARCHAR(64) | NOT NULL, UNIQUE | Account name |
| `email` | VARCHAR(254) | NULL, UNIQUE | Verified email address when configured |
| `password_hash` | VARCHAR(255) | NULL | Argon2 password hash; null for passwordless accounts |
| `email_verified` | BOOLEAN | NOT NULL DEFAULT false | Email verification state |
| `created_at` | DATETIME | NOT NULL | UTC timestamp |

Index: unique index `ix_users_username` on `username`.

### `conversations`

| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | VARCHAR(36) | PRIMARY KEY | UUID generated in Python |
| `user_id` | INTEGER | NOT NULL, FK → `users.id` ON DELETE CASCADE | Owner scope for every query |
| `title` | VARCHAR(200) | NOT NULL | Default `"New chat"`; first user message auto-titles it (up to 48 chars) |
| `created_at` | DATETIME | NOT NULL | Creation time |
| `updated_at` | DATETIME | NOT NULL | Updated on new messages/regeneration; sidebar sorts by this |

Index: `ix_conversations_user_id` on `user_id`.

### `messages`

| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | VARCHAR(36) | PRIMARY KEY | UUID generated in Python |
| `conversation_id` | VARCHAR(36) | NOT NULL, FK → `conversations.id` ON DELETE CASCADE | Indexed |
| `role` | VARCHAR(16) | NOT NULL | `"user"` or `"assistant"` |
| `content` | TEXT | NOT NULL | Plain/Markdown answer text |
| `citations` | JSON | NULL | `null` for ungrounded chat, or a list of citation objects |
| `created_at` | DATETIME | NOT NULL | Messages are ordered by this in a conversation |

Index: `ix_messages_conversation_id` on `conversation_id`.

### `documents`

| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | VARCHAR(36) | PRIMARY KEY | UUID; also used in chunk IDs and staged filename |
| `user_id` | INTEGER | NOT NULL, FK → `users.id` ON DELETE CASCADE | Owner scope |
| `filename` | VARCHAR(255) | NOT NULL | Sanitized: path stripped, printable chars, no leading dot |
| `file_type` | VARCHAR(16) | NOT NULL | Normalized supported extension (including PDF, text, Office, image, and web formats) |
| `size_bytes` | INTEGER | NOT NULL | Measured while streaming upload to disk |
| `status` | VARCHAR(20) | NOT NULL | `processing` on upload → `ready` or `failed` (ORM default `"uploaded"` is never persisted by the upload route) |
| `page_count` | INTEGER | NULL | Set for PDFs; `1` for PNG/JPG images; `null` for TXT/DOCX |
| `chunk_count` | INTEGER | NULL | Number of indexed chunks when ready; `0` on failure |
| `content_hash` | VARCHAR(64) | NULL | SHA-256 hex of file bytes, indexed for duplicate detection |
| `error_message` | TEXT | NULL | User-safe failure reason (corrupt PDF, OCR failure, no text, interrupted, …) |
| `ocr_used` | BOOLEAN | NOT NULL DEFAULT false | True when OCR ran on at least one page (empty-text image PDF page or image document) |
| `ocr_page_count` | INTEGER | NOT NULL DEFAULT 0 | Number of pages processed with OCR |
| `original_path` | VARCHAR(512) | NULL | Safe relative path to the retained original under `backend/originals/` |
| `graph_status` | VARCHAR(20) | NOT NULL DEFAULT pending | Graph indexing state |
| `graph_error` | TEXT | NULL | User-safe graph error |
| `graph_processed_at` | DATETIME | NULL | Last successful graph extraction |
| `created_at` | DATETIME | NOT NULL | Documents listed newest first |

Indexes: `ix_documents_user_id` on `user_id`,
`ix_documents_content_hash` on `content_hash`.

### Knowledge graph tables

Graph rows are derived from the indexed chunk text of **ready** documents.
They are scoped per user and re-built for a document on each successful
processing run; deleting/failing a document removes its evidence and mentions
and prunes relationships/entities that no longer have support or mentions.

### `graph_entities`

| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | VARCHAR(36) | PRIMARY KEY | UUID |
| `user_id` | INTEGER | NOT NULL, FK → `users.id` ON DELETE CASCADE | Indexed owner scope |
| `name` | VARCHAR(200) | NOT NULL | Display form as extracted |
| `normalized_name` | VARCHAR(200) | NOT NULL | Whitespace-collapsed, casefolded name |
| `entity_type` | VARCHAR(32) | NOT NULL | Typed category such as `person`, `organization`, `technology`, `concept`, or `event` |
| `aliases_json` | TEXT | NULL | Extracted aliases used for resolution/search |
| `confidence` | FLOAT | NULL | Extraction confidence when available |
| `extraction_method` | VARCHAR(32) | NULL | Extraction provider/fallback |
| `created_at` | DATETIME | NOT NULL | UTC timestamp |

Constraint: `uq_graph_entities_user_normalized_name` unique
(`user_id`, `normalized_name`) — prevents duplicate nodes per user.

### `graph_relationships`

| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | VARCHAR(36) | PRIMARY KEY | UUID |
| `user_id` | INTEGER | NOT NULL, FK → `users.id` ON DELETE CASCADE | Indexed |
| `source_entity_id` | VARCHAR(36) | NOT NULL, FK → `graph_entities.id` ON DELETE CASCADE | Indexed |
| `target_entity_id` | VARCHAR(36) | NOT NULL, FK → `graph_entities.id` ON DELETE CASCADE | Indexed |
| `relation` | VARCHAR(120) | NOT NULL | Normalized directional predicate (e.g. `uses`, `depends_on`, `stored_in`) |
| `confidence` | FLOAT | NULL | Extraction confidence when available |
| `extraction_method` | VARCHAR(32) | NULL | Extraction provider/fallback |
| `created_at` | DATETIME | NOT NULL | UTC timestamp |

Constraint: `uq_graph_relationships_unique_edge` unique
(`user_id`, `source_entity_id`, `target_entity_id`, `relation`) — one edge
per entity pair + relation per user; extra documents add evidence rather than
duplicate edges.

### `graph_evidence`

| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | VARCHAR(36) | PRIMARY KEY | UUID |
| `relationship_id` | VARCHAR(36) | NOT NULL, FK → `graph_relationships.id` ON DELETE CASCADE | Indexed |
| `document_id` | VARCHAR(36) | NOT NULL, FK → `documents.id` ON DELETE CASCADE | Indexed source document |
| `chunk_index` | INTEGER | NOT NULL | 0-based chunk containing the sentence |
| `page` | INTEGER | NULL | 1-based page when available (PDF/image); `null` for TXT/DOCX |
| `sentence` | TEXT | NOT NULL | Exact supporting sentence, capped at 600 chars |
| `chunk_id` | VARCHAR(128) | NULL | Exact Chroma chunk identifier when recorded |
| `confidence` | FLOAT | NULL | Extraction confidence when available |
| `extraction_method` | VARCHAR(32) | NULL | Extraction provider/fallback |

Constraint: `uq_graph_evidence_unique_support` unique
(`relationship_id`, `document_id`, `chunk_index`, `sentence`) — prevents
duplicate evidence rows.

### `graph_entity_mentions`

| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | VARCHAR(36) | PRIMARY KEY | UUID |
| `entity_id` | VARCHAR(36) | NOT NULL, FK → `graph_entities.id` ON DELETE CASCADE | Indexed |
| `document_id` | VARCHAR(36) | NOT NULL, FK → `documents.id` ON DELETE CASCADE | Indexed |
| `chunk_index` | INTEGER | NOT NULL | 0-based chunk index where the entity appears |
| `page` | INTEGER | NULL | Page number when available |

Constraint: `uq_graph_entity_mentions_unique_mention` unique
(`entity_id`, `document_id`, `chunk_index`). Drives mention counts, document
filters, and orphan pruning.

### Citation JSON shape

Each element of `messages.citations` matches the `Citation` Pydantic schema:

```json
{
  "id": 1,
  "title": "biology.txt",
  "source_type": "document",
  "url": null,
  "page": 2,
  "snippet": "First 240 characters of the cited chunk…",
  "document_id": "2f0c…",
  "chunk_index": 3
}
```

```json
{
  "id": 1,
  "title": "Example result title",
  "source_type": "web",
  "url": "https://example.com/article",
  "page": null,
  "snippet": "First 240 characters of the search result content…"
}
```

- `id` matches the `[n]` numbering used in the prompt/answer (1-based).
- Document citations have `source_type: "document"`, `url: null`, a `page`
  number for PDFs (`null` for TXT/DOCX), plus `document_id` and `chunk_index`
  (used by the Sources panel's **Open source** link to
  `/documents/{document_id}?chunk={chunk_index}`).
- Web citations have `source_type: "web"`, a non-null `http(s)` `url`,
  `page: null`, and `snippet` up to 240 characters.
- `citations` is `null` when the answer was ungrounded (Chat mode) or was a
  fixed insufficient-information / no-results answer.

## 3. ChromaDB vector store

- **Location**: `backend/chroma_data/` (override with `CHROMA_DIR` in
  `backend/.env`). Persistent client with telemetry disabled.
- **Collection**: `intellisearch_chunks`, cosine space
  (`hnsw:space: cosine`).
- **Vectors**: 384-dimensional normalized embeddings from the local model
  `all-MiniLM-L6-v2` (override with `EMBEDDING_MODEL`).
- **Chunk document ID format**: `"{document_id}:{chunk_index}"`.
- **Stored document text**: the chunk content itself.
- **Metadata per chunk**:

  | Key | Type | Meaning |
  | --- | --- | --- |
  | `user_id` | int | Owner; always used as a query filter |
  | `document_id` | string | Links chunk to `documents.id` |
  | `filename` | string | Display name used in context headers and citations |
  | `page` | int | 1-based page for PDFs/images; `-1` for TXT/DOCX (mapped to `null` in retrieval) |
  | `chunk_index` | int | 0-based position within the document |

- **Queries** always filter by `user_id` and by the allowed ready document IDs
  (optionally narrowed by `document_ids`). RAG mode fetches a bounded candidate
  pool (`min(max(top_k × 6, 50), 100)`) and reranks with the hybrid score;
  semantic search returns pure dense cosine ranking for `top_k` (1–50). Only `ready` document IDs from SQLite are allowed,
  so deleted or failed documents never contribute context.
- **Deletes**: document deletion requires successful vector cleanup before
  removing graph/SQLite records; staged and retained original files are removed
  afterward.

## 4. Startup, lifecycle, and consistency

```mermaid
flowchart TD
    A["Backend startup (lifespan)"] --> B["init_db(): Base.metadata.create_all"]
    B --> C["_migrate_sqlite_schema(): add legacy auth, document, and graph columns"]
    C --> D["recover_interrupted_documents(): mark stuck 'processing' docs as failed"]
    D --> E["App ready"]
```

- **Upload commit order**: the file is streamed and hashed → duplicate check →
  `documents` row inserted as `processing` → response `201` → background task
  extracts (with OCR where needed), chunks, embeds, replaces old vectors for
  that document ID, adds new vectors, marks `ready` with OCR flags, then
  replaces that document's knowledge graph rows (or deletes vectors + graph
  rows and marks `failed`).
- **Delete order**: Chroma vectors are deleted first. If vector cleanup fails,
  the API returns `503` and preserves the SQLite row, graph contribution, and
  original file. After successful vector cleanup, graph data and the document
  row are committed, then staged/original files are removed. The stores are not
  transactionally atomic, so a SQL failure after vector deletion may require
  recovery from the retained original.
- **Conversation delete**: ORM cascade + SQLite `ON DELETE CASCADE` remove all
  messages; `PRAGMA foreign_keys=ON` is enabled on every SQLite connection.
- **Summary counts**: `GET /api/conversations` computes `message_count` with a
  single `OUTER JOIN` + `GROUP BY` `COUNT(Message.id)` query.
- **Schema migration**: `init_db` creates tables from SQLAlchemy metadata and
  includes SQLite additions for legacy authentication/document columns and
  graph extraction metadata (`aliases_json`, confidence, extraction method,
  and evidence chunk ID). These are startup migrations; back up the database
  before running a newer application against an existing database.

## 5. Backup, reset, and manual inspection

- **Backup**: stop the backend, then copy `backend/data/intellisearch.db`,
  `backend/chroma_data/`, and `backend/originals/` together. These contain
  related user data and should be restored as a consistent set.
- **Reset all data**: destructive and irreversible without a backup. Do not
  delete storage paths in a project that contains data you need. A full reset
  removes SQLite records, vectors, staged files, and retained originals.
- **Rebuild vectors**: do not delete `backend/chroma_data/` as a routine repair.
  Graph rebuilds no longer re-embed or rewrite vectors when stored chunks are
  missing. Restore a matching backup or use a deliberate re-index workflow
  after preserving the original files.
- **Inspect SQLite**:

  ```bash
  cd "/Users/krupapatel/Desktop/AI Assistant/backend"
  sqlite3 data/intellisearch.db "select id, title, updated_at from conversations;"
  sqlite3 data/intellisearch.db "select filename, status, chunk_count, ocr_used, ocr_page_count from documents;"
  sqlite3 data/intellisearch.db "select count(*) from graph_entities; select count(*) from graph_relationships;"
  ```

## 6. Environment variables affecting storage

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | `sqlite:///backend/data/intellisearch.db` | SQLAlchemy database URL |
| `UPLOADS_DIR` | `backend/uploads` | Temporary upload staging |
| `CHROMA_DIR` | `backend/chroma_data` | Persistent ChromaDB directory |
| `MAX_UPLOAD_SIZE_MB` | `20` | Upload size limit |
| `MAX_DOCUMENT_CHUNKS` | `5000` | Per-document chunk cap |
| `EMBEDDING_MODEL` | `all-MiniLM-L6-v2` | Local embedding model |
| `EMBEDDING_BATCH_SIZE` | `32` | Embedding batch size |
| `CHUNK_SIZE` | `800` | Default chunk size (characters) |
| `CHUNK_OVERLAP` | `120` | Default chunk overlap (characters) |
| `RAG_TOP_K` | `5` | Default chunks retrieved |
| `RAG_MIN_SIMILARITY` | `0.25` | Minimum cosine similarity |
| `RAG_MAX_CONTEXT_CHARS` | `6000` | Prompt context budget |
| `OCR_ENABLED` | `true` | Enable Tesseract OCR for empty-text image PDF pages and PNG/JPG uploads |
| `OCR_LANGUAGE` | `eng` | Tesseract language code(s) |
| `OCR_DPI` | `200` | Rasterization DPI for OCR of PDF pages |
| `OCR_TIMEOUT_SECONDS` | `60` | Per-page/image Tesseract timeout |
| `TESSERACT_CMD` | `tesseract` | Tesseract executable name/path (falls back to common install paths) |
| `GRAPH_ENABLED` | `true` | Extract/store knowledge graph rows during document processing |
| `GRAPH_RAG_ENABLED` | `false` | Enable bounded graph-enhanced retrieval in Documents-mode chat |
| `GRAPH_MAX_EVIDENCE_PER_RELATIONSHIP` | `20` | Evidence entries returned per edge by `GET /api/graph` |
