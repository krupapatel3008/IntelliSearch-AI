from __future__ import annotations

import json
import logging
import re
from collections.abc import Sequence
from dataclasses import dataclass, replace

from sqlalchemy import and_, func, or_, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.models.document import Document
from app.models.graph import GraphEntity, GraphEntityMention, GraphEvidence, GraphRelationship
from app.services.protocols import VectorStore
from app.services.rag_service import RetrievedChunk, to_retrieved_chunk
from app.services.vector_store import VectorSearchResult, VectorStoreLookupError

logger = logging.getLogger(__name__)

MAX_QUERY_TOKENS = 32
MAX_SEED_ENTITIES = 5
MAX_VECTOR_SEED_CHUNKS = 10
MAX_GRAPH_RELATIONSHIPS = 12
MAX_EVIDENCE_PER_RELATIONSHIP = 2
MAX_GRAPH_CHUNKS = 6


class GraphRAGError(Exception):
    """Raised when bounded graph evidence retrieval cannot complete."""


@dataclass(frozen=True)
class _EvidenceCandidate:
    relationship_id: str
    priority: int
    evidence: GraphEvidence
    document_info: tuple[str, str, str | None]


def _query_phrases(query: str) -> list[str]:
    tokens = [
        token.strip(".,!?;:()[]{}\"'").casefold()
        for token in query.split()[:MAX_QUERY_TOKENS]
    ]
    tokens = [token for token in tokens if token]
    phrases = {
        " ".join(tokens[start : start + width])
        for start in range(len(tokens))
        for width in range(1, min(6, len(tokens) - start) + 1)
    }
    return sorted(phrases)


def _aliases(entity: GraphEntity) -> tuple[str, ...]:
    if not entity.aliases_json:
        return ()
    try:
        raw = json.loads(entity.aliases_json)
    except (json.JSONDecodeError, TypeError):
        return ()
    if not isinstance(raw, list):
        return ()
    return tuple(alias.casefold() for alias in raw if isinstance(alias, str))


def _query_mentions_entity(query: str, entity: GraphEntity) -> bool:
    candidates = (entity.normalized_name.casefold(), *_aliases(entity))
    folded_query = query.casefold()
    for candidate in candidates:
        if not candidate:
            continue
        pattern = rf"(?<!\w){re.escape(candidate)}(?!\w)"
        if re.search(pattern, folded_query):
            return True
    return False


def _normalized_text(value: str) -> str:
    return re.sub(r"\s+", " ", value).strip()


def _evidence_is_in_chunk(evidence: str, content: str) -> bool:
    normalized_evidence = _normalized_text(evidence)
    return bool(normalized_evidence) and normalized_evidence in _normalized_text(content)


def _ready_document_stmt(user_id: int, document_ids: Sequence[str] | None):
    stmt = select(
        Document.id,
        Document.filename,
        Document.file_type,
        Document.source_url,
    ).where(Document.user_id == user_id, Document.status == "ready")
    if document_ids is not None:
        stmt = stmt.where(Document.id.in_(document_ids))
    return stmt


def _retrieve_verified_graph_chunks(
    db: Session,
    *,
    user_id: int,
    query: str,
    vector_chunks: Sequence[RetrievedChunk],
    vector_store: VectorStore,
    document_ids: Sequence[str] | None,
) -> list[RetrievedChunk]:
    if document_ids is not None and not document_ids:
        return []

    ready_rows = db.execute(_ready_document_stmt(user_id, document_ids)).all()
    document_info = {
        str(row.id): (str(row.filename), str(row.file_type), row.source_url)
        for row in ready_rows
    }
    if not document_info:
        return []

    direct_entities: list[GraphEntity] = []
    phrases = _query_phrases(query)
    if phrases:
        direct_entities = list(
            db.scalars(
                select(GraphEntity)
                .join(
                    GraphEntityMention,
                    GraphEntityMention.entity_id == GraphEntity.id,
                )
                .join(Document, Document.id == GraphEntityMention.document_id)
                .where(
                    GraphEntity.user_id == user_id,
                    GraphEntity.normalized_name.in_(phrases),
                    Document.user_id == user_id,
                    Document.status == "ready",
                    *(
                        [Document.id.in_(document_ids)]
                        if document_ids is not None
                        else []
                    ),
                )
                .distinct()
                .limit(MAX_SEED_ENTITIES * 2)
            )
        )

    vector_pairs = [
        (chunk.document_id, chunk.chunk_index)
        for chunk in vector_chunks[:MAX_VECTOR_SEED_CHUNKS]
        if chunk.document_id in document_info and chunk.chunk_index >= 0
    ]
    vector_entities: list[GraphEntity] = []
    if vector_pairs:
        mention_scope = or_(
            *(
                and_(
                    GraphEntityMention.document_id == doc_id,
                    GraphEntityMention.chunk_index == chunk_index,
                )
                for doc_id, chunk_index in dict.fromkeys(vector_pairs)
            )
        )
        vector_entities = list(
            db.scalars(
                select(GraphEntity)
                .join(
                    GraphEntityMention,
                    GraphEntityMention.entity_id == GraphEntity.id,
                )
                .join(Document, Document.id == GraphEntityMention.document_id)
                .where(
                    GraphEntity.user_id == user_id,
                    Document.user_id == user_id,
                    Document.status == "ready",
                    mention_scope,
                    *(
                        [Document.id.in_(document_ids)]
                        if document_ids is not None
                        else []
                    ),
                )
                .distinct()
                .limit(MAX_SEED_ENTITIES * 8)
            )
        )

    direct_ids: list[str] = []
    vector_ids: list[str] = []
    seed_by_id: dict[str, GraphEntity] = {}
    for entity in direct_entities:
        direct_ids.append(entity.id)
        seed_by_id[entity.id] = entity
    for entity in vector_entities:
        seed_by_id.setdefault(entity.id, entity)
        if _query_mentions_entity(query, entity):
            direct_ids.append(entity.id)
        else:
            vector_ids.append(entity.id)

    seed_ids = list(dict.fromkeys([*direct_ids, *vector_ids]))[:MAX_SEED_ENTITIES]
    if not seed_ids:
        return []
    direct_seed_ids = set(direct_ids)
    target_entity = GraphEntity.__table__.alias("target_entity")

    edge_rows = db.execute(
        select(
            GraphRelationship.id,
            GraphRelationship.source_entity_id,
            GraphRelationship.target_entity_id,
        )
        .join(
            GraphEntity,
            GraphEntity.id == GraphRelationship.source_entity_id,
        )
        .join(
            target_entity,
            target_entity.c.id == GraphRelationship.target_entity_id,
        )
        .join(GraphEvidence, GraphEvidence.relationship_id == GraphRelationship.id)
        .join(Document, Document.id == GraphEvidence.document_id)
        .where(
            GraphRelationship.user_id == user_id,
            GraphEntity.user_id == user_id,
            target_entity.c.user_id == user_id,
            Document.user_id == user_id,
            Document.status == "ready",
            or_(
                GraphRelationship.source_entity_id.in_(seed_ids),
                GraphRelationship.target_entity_id.in_(seed_ids),
            ),
            *(
                [Document.id.in_(document_ids)]
                if document_ids is not None
                else []
            ),
        )
        .distinct()
        .order_by(GraphRelationship.id)
        .limit(MAX_GRAPH_RELATIONSHIPS)
    ).all()
    if not edge_rows:
        return []

    edge_priority = {
        str(row.id): (
            0
            if row.source_entity_id in direct_seed_ids
            or row.target_entity_id in direct_seed_ids
            else 1
        )
        for row in edge_rows
    }
    relationship_ids = list(edge_priority)

    ranked_evidence = (
        select(
            GraphEvidence.id.label("evidence_id"),
            func.row_number()
            .over(
                partition_by=GraphEvidence.relationship_id,
                order_by=(
                    GraphEvidence.document_id,
                    GraphEvidence.chunk_index,
                    GraphEvidence.id,
                ),
            )
            .label("evidence_rank"),
        )
        .join(
            GraphRelationship,
            GraphRelationship.id == GraphEvidence.relationship_id,
        )
        .join(Document, Document.id == GraphEvidence.document_id)
        .where(
            GraphEvidence.relationship_id.in_(relationship_ids),
            GraphRelationship.user_id == user_id,
            Document.user_id == user_id,
            Document.status == "ready",
            *(
                [Document.id.in_(document_ids)]
                if document_ids is not None
                else []
            ),
        )
        .subquery()
    )
    evidence_rows = db.execute(
        select(
            GraphEvidence,
            Document.id,
            Document.filename,
            Document.file_type,
            Document.source_url,
        )
        .join(ranked_evidence, ranked_evidence.c.evidence_id == GraphEvidence.id)
        .join(Document, Document.id == GraphEvidence.document_id)
        .where(ranked_evidence.c.evidence_rank <= MAX_EVIDENCE_PER_RELATIONSHIP)
        .order_by(
            GraphEvidence.relationship_id,
            ranked_evidence.c.evidence_rank,
        )
    ).all()

    candidates: list[_EvidenceCandidate] = []
    for evidence, doc_id, filename, file_type, source_url in evidence_rows:
        if evidence.chunk_index < 0 or not evidence.sentence.strip():
            continue
        candidates.append(
            _EvidenceCandidate(
                relationship_id=evidence.relationship_id,
                priority=edge_priority.get(evidence.relationship_id, 2),
                evidence=evidence,
                document_info=(str(filename), str(file_type), source_url),
            )
        )
    candidates.sort(
        key=lambda candidate: (
            candidate.priority,
            candidate.relationship_id,
            candidate.evidence.chunk_index,
            candidate.evidence.id,
        )
    )
    candidates = candidates[: MAX_GRAPH_CHUNKS * MAX_EVIDENCE_PER_RELATIONSHIP]
    if not candidates:
        return []

    requested_ids: list[str] = []
    candidate_chunk_ids: dict[str, list[_EvidenceCandidate]] = {}
    for candidate in candidates:
        evidence = candidate.evidence
        document_id = evidence.document_id
        if document_id not in document_info:
            continue
        expected_chunk_id = evidence.chunk_id or f"{document_id}:{evidence.chunk_index}"
        candidate_chunk_ids.setdefault(expected_chunk_id, []).append(candidate)
        requested_ids.append(expected_chunk_id)
    if not requested_ids:
        return []

    stored_chunks = vector_store.get_chunks_by_ids(
        list(dict.fromkeys(requested_ids)),
        user_id=user_id,
    )
    stored_by_id = {chunk.chunk_id: chunk for chunk in stored_chunks}

    verified: list[RetrievedChunk] = []
    seen: set[tuple[str, int]] = set()
    for chunk_id, chunk_candidates in candidate_chunk_ids.items():
        stored = stored_by_id.get(chunk_id)
        if stored is None:
            continue
        metadata = stored.metadata
        stored_doc_id = str(metadata.get("document_id", ""))
        stored_user_id = metadata.get("user_id")
        raw_chunk_index = metadata.get("chunk_index")
        try:
            stored_chunk_index = int(raw_chunk_index)
        except (TypeError, ValueError):
            continue
        if stored_user_id != user_id:
            continue
        if stored_doc_id not in document_info:
            continue
        for candidate in chunk_candidates:
            evidence = candidate.evidence
            if (
                evidence.document_id != stored_doc_id
                or evidence.chunk_index != stored_chunk_index
                or not _evidence_is_in_chunk(evidence.sentence, stored.content)
            ):
                continue
            key = (stored_doc_id, stored_chunk_index)
            if key in seen:
                break
            seen.add(key)
            verified.append(
                replace(
                    to_retrieved_chunk(stored, candidate.document_info),
                    supporting_text=evidence.sentence,
                )
            )
            break
        if len(verified) >= MAX_GRAPH_CHUNKS:
            break
    return verified


def retrieve_graph_chunks(
    db: Session,
    *,
    user_id: int,
    query: str,
    vector_chunks: Sequence[RetrievedChunk],
    vector_store: VectorStore,
    document_ids: Sequence[str] | None = None,
) -> list[RetrievedChunk]:
    """Return bounded one-hop graph candidates backed by exact owned chunks."""
    try:
        return _retrieve_verified_graph_chunks(
            db,
            user_id=user_id,
            query=query,
            vector_chunks=vector_chunks,
            vector_store=vector_store,
            document_ids=document_ids,
        )
    except SQLAlchemyError as exc:
        logger.exception("Graph-enhanced retrieval failed for user %s", user_id)
        raise GraphRAGError("Could not retrieve graph evidence.") from exc
    except VectorStoreLookupError as exc:
        logger.warning(
            "Graph evidence chunk lookup failed for user %s: %s",
            user_id,
            exc,
        )
        raise GraphRAGError("Could not retrieve graph evidence.") from exc
