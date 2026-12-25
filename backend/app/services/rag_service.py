from __future__ import annotations

import logging
import re
from collections.abc import Sequence
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.models.document import Document
from app.services.protocols import Embedder, VectorStore
from app.services.vector_store import VectorSearchResult

logger = logging.getLogger(__name__)

SNIPPET_MAX_CHARS = 240
EMBEDDING_WEIGHT = 0.65
LEXICAL_WEIGHT = 0.35
RELATIVE_SCORE_CUTOFF = 0.65
CANDIDATE_POOL_MIN = 50
CANDIDATE_POOL_MULTIPLIER = 6
CANDIDATE_POOL_MAX = 100
_TOKEN_RE = re.compile(r"[a-z0-9]+")
_STEM_SUFFIXES = ("ing", "ed", "es", "s")
_STOPWORDS = frozenset(
    """
    a about after an and are as at be been before being between both but by can
    could did do does doing during each explain few find for from give had has
    have having he her here hers herself him himself his how i if in into is it
    its itself just many me more most my myself no nor not now of off on once
    only or other our ours ourselves out over own please same she should show
    so some such tell than that the their theirs them themselves then there
    these they this those through to too under until up very was we were what
    when where which while who whom why will with would you your yours yourself
    yourselves
    """.split()
)


def _stem(token: str) -> str:
    for suffix in _STEM_SUFFIXES:
        if len(token) > len(suffix) + 2 and token.endswith(suffix):
            return token[: -len(suffix)]
    return token


def _content_tokens(text: str) -> set[str]:
    return {
        _stem(token)
        for token in _TOKEN_RE.findall(text.lower())
        if len(token) >= 3 and token not in _STOPWORDS
    }


def _lexical_overlap(query_tokens: set[str], content: str) -> float:
    if not query_tokens:
        return 0.0
    content_tokens = _content_tokens(content)
    if not content_tokens:
        return 0.0
    matches = sum(1 for token in query_tokens if token in content_tokens)
    return matches / len(query_tokens)


def _hybrid_score(result: VectorSearchResult, query_tokens: set[str]) -> float:
    lexical = _lexical_overlap(query_tokens, result.content)
    return EMBEDDING_WEIGHT * result.similarity + LEXICAL_WEIGHT * lexical


class RAGError(Exception):
    """Raised when document retrieval cannot be completed."""


PPT_FILE_TYPES = ("ppt", "pptx")
IMAGE_FILE_TYPES = ("png", "jpg", "jpeg", "webp")


@dataclass(frozen=True)
class RetrievedChunk:
    chunk_id: str
    content: str
    document_id: str
    filename: str
    page: int | None
    chunk_index: int
    similarity: float
    file_type: str = ""
    slide: int | None = None
    source_url: str | None = None
    supporting_text: str | None = None


def to_retrieved_chunk(
    result: VectorSearchResult,
    document_info: tuple[str, str, str | None] | None = None,
) -> RetrievedChunk:
    metadata = result.metadata
    raw_page = metadata.get("page")
    page = int(raw_page) if isinstance(raw_page, (int, float)) and raw_page >= 1 else None
    document_id = str(metadata.get("document_id", ""))
    filename = str(metadata.get("filename", "Document"))
    file_type = str(metadata.get("file_type", "") or "")
    source_url: str | None = None
    if document_info is not None:
        filename, file_type, source_url = document_info
    if file_type == "web":
        source_url = source_url or str(metadata.get("source_url", "") or "") or None
    slide = page if file_type.lower() in PPT_FILE_TYPES and page is not None else None
    return RetrievedChunk(
        chunk_id=result.chunk_id,
        content=result.content,
        document_id=document_id,
        filename=filename,
        page=page,
        chunk_index=int(metadata.get("chunk_index", 0) or 0),
        similarity=result.similarity,
        file_type=file_type,
        slide=slide,
        source_url=source_url,
    )


def retrieve_chunks(
    db: Session,
    user_id: int,
    query: str,
    *,
    top_k: int,
    embedder: Embedder,
    vector_store: VectorStore,
    document_ids: Sequence[str] | None = None,
    min_similarity: float | None = None,
    settings: Settings | None = None,
) -> list[RetrievedChunk]:
    settings = settings or get_settings()
    stmt = select(Document.id, Document.filename, Document.file_type, Document.source_url).where(
        Document.user_id == user_id, Document.status == "ready"
    )
    if document_ids:
        stmt = stmt.where(Document.id.in_(list(document_ids)))
    document_rows = db.execute(stmt).all()
    allowed_ids = [str(row.id) for row in document_rows]
    if not allowed_ids:
        return []
    document_info = {
        str(row.id): (str(row.filename), str(row.file_type), row.source_url)
        for row in document_rows
    }

    candidate_k = min(
        max(top_k * CANDIDATE_POOL_MULTIPLIER, CANDIDATE_POOL_MIN),
        CANDIDATE_POOL_MAX,
    )
    try:
        query_embedding = embedder.embed_query(query)
        results = vector_store.query(
            query_embedding,
            top_k=candidate_k,
            user_id=user_id,
            document_ids=allowed_ids,
        )
    except Exception as exc:
        logger.exception("Document retrieval failed for user %s", user_id)
        raise RAGError(
            "Could not search your documents right now. Please try again."
        ) from exc

    threshold = (
        settings.rag_min_similarity if min_similarity is None else min_similarity
    )
    query_tokens = _content_tokens(query)
    ranked = sorted(
        (
            (_hybrid_score(result, query_tokens), result)
            for result in results
            if result.content.strip()
        ),
        key=lambda item: item[0],
        reverse=True,
    )
    if not ranked:
        return []
    relative_floor = ranked[0][0] * RELATIVE_SCORE_CUTOFF
    chunks: list[RetrievedChunk] = []
    for score, result in ranked:
        if score < threshold or score < relative_floor:
            continue
        metadata_document_id = str(result.metadata.get("document_id", ""))
        chunks.append(
            to_retrieved_chunk(result, document_info.get(metadata_document_id))
        )
    return chunks[:top_k]


def build_context(
    chunks: Sequence[RetrievedChunk], *, max_chars: int
) -> tuple[str, list[RetrievedChunk]]:
    included: list[RetrievedChunk] = []
    blocks: list[str] = []
    used = 0
    for chunk in chunks:
        number = len(included) + 1
        file_type = chunk.file_type.lower()
        header = f"[{number}] {chunk.filename}"
        if file_type == "web":
            header += " (web source)"
            if chunk.source_url:
                header += f"\nURL: {chunk.source_url}"
        elif file_type in PPT_FILE_TYPES and chunk.page is not None:
            header += f" (slide {chunk.page})"
        elif file_type in IMAGE_FILE_TYPES:
            header += " (image OCR text)"
            if chunk.page is not None:
                header += f" (page {chunk.page})"
        elif chunk.page is not None:
            header += f" (page {chunk.page})"
        remaining = max_chars - used
        if remaining <= len(header) + 20:
            break
        block = f"{header}\n{chunk.content.strip()}"
        if len(block) > remaining:
            block = block[:remaining].rstrip()
            if chunk.supporting_text and (
                " ".join(chunk.supporting_text.split())
                not in " ".join(block.split())
            ):
                continue
        blocks.append(block)
        included.append(chunk)
        used += len(block) + 2
        if used >= max_chars:
            break
    return "\n\n".join(blocks), included


def merge_retrieved_chunks(
    vector_chunks: Sequence[RetrievedChunk],
    graph_chunks: Sequence[RetrievedChunk],
) -> list[RetrievedChunk]:
    """Keep vector ranking, then append bounded, deduplicated graph evidence."""
    merged: list[RetrievedChunk] = []
    seen: set[tuple[str, str]] = set()
    for chunk in (*vector_chunks, *graph_chunks):
        key = (chunk.document_id, chunk.chunk_id)
        if key in seen:
            continue
        seen.add(key)
        merged.append(chunk)
    return merged


def build_citations(chunks: Sequence[RetrievedChunk]) -> list[dict]:
    citations: list[dict] = []
    for index, chunk in enumerate(chunks, start=1):
        snippet = " ".join(chunk.content.split())
        if len(snippet) > SNIPPET_MAX_CHARS:
            snippet = snippet[:SNIPPET_MAX_CHARS].rstrip() + "…"
        file_type = chunk.file_type.lower()
        is_web_source = file_type == "web"
        citations.append(
            {
                "id": index,
                "title": chunk.filename,
                "source_type": "web" if is_web_source else "document",
                "url": chunk.source_url if is_web_source else None,
                "page": chunk.page,
                "snippet": snippet,
                "document_id": chunk.document_id,
                "chunk_index": chunk.chunk_index,
                "file_type": chunk.file_type or None,
                "slide": chunk.slide,
                "source_url": chunk.source_url,
            }
        )
    return citations


@dataclass(frozen=True)
class SemanticSearchHit:
    chunk_id: str
    document_id: str
    filename: str
    file_type: str
    page: int | None
    chunk_index: int
    content: str
    similarity: float


def _parse_page(value: object) -> int | None:
    if isinstance(value, (int, float)) and value >= 1:
        return int(value)
    return None


def semantic_search(
    db: Session,
    user_id: int,
    query: str,
    *,
    top_k: int,
    embedder: Embedder,
    vector_store: VectorStore,
    document_ids: Sequence[str] | None = None,
) -> list[SemanticSearchHit]:
    """Return the most similar chunks ranked by cosine similarity."""
    stmt = select(Document.id, Document.filename, Document.file_type).where(
        Document.user_id == user_id, Document.status == "ready"
    )
    if document_ids:
        stmt = stmt.where(Document.id.in_(list(document_ids)))
    rows = db.execute(stmt).all()
    if not rows:
        return []

    documents = {
        str(row.id): (str(row.filename), str(row.file_type)) for row in rows
    }
    try:
        query_embedding = embedder.embed_query(query)
        results = vector_store.query(
            query_embedding,
            top_k=top_k,
            user_id=user_id,
            document_ids=list(documents),
        )
    except Exception as exc:
        logger.exception("Semantic search failed for user %s", user_id)
        raise RAGError(
            "Could not search your documents right now. Please try again."
        ) from exc

    hits: list[SemanticSearchHit] = []
    for result in results:
        metadata = result.metadata
        document_id = str(metadata.get("document_id", ""))
        if document_id not in documents:
            continue
        content = result.content.strip()
        if not content:
            continue
        filename, file_type = documents[document_id]
        hits.append(
            SemanticSearchHit(
                chunk_id=result.chunk_id,
                document_id=document_id,
                filename=filename,
                file_type=file_type,
                page=_parse_page(metadata.get("page")),
                chunk_index=int(metadata.get("chunk_index", 0) or 0),
                content=content,
                similarity=round(float(result.similarity), 4),
            )
        )
    hits.sort(key=lambda hit: hit.similarity, reverse=True)
    return hits[:top_k]
