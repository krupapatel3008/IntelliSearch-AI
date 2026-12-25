from __future__ import annotations

import json
import math
import re
from dataclasses import dataclass, field
from functools import lru_cache
from typing import Callable, Literal, Sequence

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

from app.services.llm.base import LLMClient, LLMMessage, LLMProviderError
from app.core.config import get_settings
from app.services.graph_predicates import (
    normalize_predicate,
    relationship_evidence_rejection,
)


class GraphExtractionCancelled(Exception):
    """Cooperative cancellation requested before graph persistence."""


def _raise_if_cancelled(cancel_check: Callable[[], bool] | None) -> None:
    if cancel_check is not None and cancel_check():
        raise GraphExtractionCancelled()


ENTITY_TYPES = (
    "person",
    "organization",
    "location",
    "technology",
    "concept",
    "date",
    "event",
    "document",
    "metric",
)
PREDICATES = (
    "defines",
    "is_a",
    "uses",
    "depends_on",
    "enables",
    "causes",
    "prevents",
    "contains",
    "part_of",
    "created_by",
    "produces",
    "supports",
    "compares_with",
    "related_to",
    "improves",
    "stores",
    "retrieves",
    "integrates_with",
    "manages",
    "requires",
    "located_in",
    "implements",
    "measured_by",
    "powers",
    "used_by",
    "used_for",
    "powered_by",
    "stored_in",
    "stored_by",
    "retrieved_from",
    "retrieved_by",
    "produced_by",
    "integrates_into",
)

EntityType = Literal[
    "person",
    "organization",
    "location",
    "technology",
    "concept",
    "date",
    "event",
    "document",
    "metric",
]
Predicate = Literal[
    "defines",
    "is_a",
    "uses",
    "depends_on",
    "enables",
    "causes",
    "prevents",
    "contains",
    "part_of",
    "created_by",
    "produces",
    "supports",
    "compares_with",
    "related_to",
    "improves",
    "stores",
    "retrieves",
    "integrates_with",
    "manages",
    "requires",
    "located_in",
    "implements",
    "measured_by",
    "powers",
    "used_by",
    "used_for",
    "powered_by",
    "stored_in",
    "stored_by",
    "retrieved_from",
    "retrieved_by",
    "produced_by",
    "integrates_into",
]


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ExtractedEntitySchema(StrictModel):
    canonical_name: str = Field(min_length=1, max_length=200)
    type: EntityType
    aliases: list[str] = Field(default_factory=list, max_length=20)
    confidence: float = Field(ge=0.0, le=1.0)

    @field_validator("confidence")
    @classmethod
    def finite_confidence(cls, value: float) -> float:
        if not math.isfinite(value):
            raise ValueError("Confidence must be finite")
        return value

    @field_validator("canonical_name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        cleaned = re.sub(r"\s+", " ", value).strip()
        if not cleaned:
            raise ValueError("Entity name cannot be empty")
        return cleaned


class ExtractedTripleSchema(StrictModel):
    subject: str = Field(min_length=1, max_length=200)
    predicate: Predicate
    object: str = Field(min_length=1, max_length=200)
    supporting_text: str = Field(min_length=1)
    confidence: float = Field(ge=0.0, le=1.0)

    @field_validator("predicate", mode="before")
    @classmethod
    def canonical_predicate(cls, value: object) -> object:
        return normalize_predicate(value) if isinstance(value, str) else value

    @field_validator("confidence")
    @classmethod
    def finite_confidence(cls, value: float) -> float:
        if not math.isfinite(value):
            raise ValueError("Confidence must be finite")
        return value


class StructuredGraphSchema(StrictModel):
    entities: list[ExtractedEntitySchema] = Field(default_factory=list)
    relationships: list[ExtractedTripleSchema] = Field(default_factory=list)


@dataclass(frozen=True)
class SemanticEntity:
    name: str
    normalized_name: str
    entity_type: str
    aliases: tuple[str, ...]
    confidence: float


@dataclass
class RelationshipExtractionDiagnostics:
    proposed: int = 0
    accepted: int = 0
    rejected_by_reason: dict[str, int] = field(default_factory=dict)

    def reject(self, reason: str) -> None:
        self.rejected_by_reason[reason] = self.rejected_by_reason.get(reason, 0) + 1

    def to_dict(self) -> dict[str, object]:
        return {
            "proposed": self.proposed,
            "accepted": self.accepted,
            "rejected": sum(self.rejected_by_reason.values()),
            "rejected_by_reason": dict(sorted(self.rejected_by_reason.items())),
        }


@dataclass(frozen=True)
class SemanticRelationship:
    source: str
    target: str
    relation: str
    chunk_index: int
    page_number: int | None
    sentence: str
    confidence: float
    chunk_id: str


@dataclass
class SemanticExtraction:
    entities: dict[str, SemanticEntity] = field(default_factory=dict)
    mentions: dict[str, dict[int, int | None]] = field(default_factory=dict)
    relationships: list[SemanticRelationship] = field(default_factory=list)
    extraction_method: str = "ollama"
    outcome: str = "legitimately_empty"
    proposed_entities: int = 0
    proposed_relationships: int = 0
    accepted_entities: int = 0
    accepted_relationships: int = 0
    relationship_diagnostics: RelationshipExtractionDiagnostics = field(
        default_factory=RelationshipExtractionDiagnostics
    )


SYSTEM_PROMPT = (
    "You extract conservative knowledge graphs from source documents. "
    "Return only JSON matching the supplied schema. "
    "Extract explicit subject-predicate-object relationships only when the source "
    "text states the relationship. Preserve the meaning and direction of each "
    "predicate, including passive constructions. Use every supported predicate "
    "type from the schema when appropriate; do not collapse distinct meanings. "
    "Do not infer relationships from co-occurrence, topic similarity, or outside "
    "knowledge. Both endpoint names and the predicate cue must occur in the "
    "supporting text. Copy supporting text exactly from one current source chunk. "
    "Adjacent context-only text may clarify names but cannot support a triple. "
    "Do not emit self-relationships. Return empty arrays when evidence is "
    "insufficient."
)


def _normalize(value: str) -> str:
    return re.sub(r"\s+", " ", value).strip().casefold()


@lru_cache(maxsize=1)
def _entity_schema() -> dict:
    return StructuredGraphSchema.model_json_schema()


def _safe_extract_items(raw: object) -> tuple[list[object], list[object]]:
    if not isinstance(raw, dict):
        return [], []
    entities = raw.get("entities")
    relationships = raw.get("relationships")
    return (
        list(entities) if isinstance(entities, list) else [],
        list(relationships) if isinstance(relationships, list) else [],
    )


def _parse_structured_json(content: str) -> tuple[list[object], list[object]]:
    raw = json.loads(content)
    if not isinstance(raw, dict):
        raise ValueError("Structured response must be a JSON object")
    if set(("entities", "relationships")) - set(raw):
        raise ValueError("Structured response is missing entities or relationships")
    if not isinstance(raw["entities"], list) or not isinstance(
        raw["relationships"], list
    ):
        raise ValueError("Structured entities and relationships must be arrays")
    return _safe_extract_items(raw)


def find_supporting_chunk(
    supporting_text: str,
    chunks: Sequence,
) -> object | None:
    needle = supporting_text.strip()
    if not needle:
        return None
    for chunk in chunks:
        if needle in chunk.content:
            return chunk
    return None


async def extract_semantic_graph(
    chunks: Sequence,
    *,
    document_id: str,
    client: LLMClient,
    model: str,
    progress_callback: Callable[[int, int], None] | None = None,
    cancel_check: Callable[[], bool] | None = None,
) -> SemanticExtraction:
    """Extract up to two chunks at a time and merge conservative results."""
    result = SemanticExtraction()
    settings = get_settings()
    min_entity_confidence = settings.graph_min_entity_confidence
    min_relationship_confidence = settings.graph_min_relationship_confidence
    alias_map: dict[str, set[str]] = {}
    canonical_context: list[str] = []
    total_batches = (len(chunks) + 1) // 2
    if progress_callback is not None and total_batches:
        progress_callback(0, total_batches)
    _raise_if_cancelled(cancel_check)
    await client.ensure_ready(model)

    for start in range(0, len(chunks), 2):
        _raise_if_cancelled(cancel_check)
        batch = list(chunks[start : start + 2])
        source_blocks = []
        for chunk in batch:
            location = (
                f"slide {chunk.page_number}"
                if getattr(chunk, "is_slide", False)
                else (
                    f"page {chunk.page_number}"
                    if chunk.page_number is not None
                    else "no page metadata"
                )
            )
            source_blocks.append(
                f"[chunk_index={chunk.chunk_index}; {location}]\n{chunk.content}"
            )

        context = "\n".join(canonical_context[-40:])
        previous_chunk = chunks[start - 1] if start > 0 else None
        adjacent_context = ""
        if previous_chunk is not None:
            adjacent_context = (
                "Adjacent context-only chunk (never use it as relationship evidence):\n"
                f"[chunk_index={previous_chunk.chunk_index}; context_only]\n"
                f"{previous_chunk.content}\n\n"
            )
        user_prompt = (
            "Previously identified canonical entities and aliases:\n"
            f"{context or '(none)'}\n\n"
            f"{adjacent_context}"
            "Current source chunks (the only permitted evidence):\n"
            + "\n\n".join(source_blocks)
        )
        messages = [
            LLMMessage(role="system", content=SYSTEM_PROMPT),
            LLMMessage(role="user", content=user_prompt),
        ]

        raw_entities: list[object] = []
        raw_relationships: list[object] = []
        failed_structured_response = False
        for attempt in range(2):
            _raise_if_cancelled(cancel_check)
            try:
                content = await client.generate_json(
                    messages,
                    model=model,
                    format_schema=_entity_schema(),
                    temperature=0.0,
                    num_predict=1500,
                )
                _raise_if_cancelled(cancel_check)
                entities, relationships = _parse_structured_json(content)
                raw_entities.extend(entities)
                raw_relationships.extend(relationships)
                result.proposed_entities += len(entities)
                result.proposed_relationships += len(relationships)
                break
            except (LLMProviderError, ValueError):
                _raise_if_cancelled(cancel_check)
                if attempt == 0:
                    continue
                failed_structured_response = True
        if failed_structured_response:
            raise LLMProviderError(
                "Ollama did not return valid structured graph data after retry."
            )

        batch_names: set[str] = set()
        for raw_entity in raw_entities:
            try:
                entity_schema = ExtractedEntitySchema.model_validate(raw_entity)
            except ValidationError:
                continue
            if entity_schema.confidence < min_entity_confidence:
                continue
            canonical = re.sub(r"\s+", " ", entity_schema.canonical_name).strip()
            normalized = _normalize(canonical)
            if not normalized:
                continue

            aliases: list[str] = []
            for alias in [canonical, *entity_schema.aliases]:
                cleaned_alias = re.sub(r"\s+", " ", alias).strip()
                if cleaned_alias:
                    aliases.append(cleaned_alias)
                    alias_map.setdefault(_normalize(cleaned_alias), set()).add(
                        normalized
                    )

            existing = result.entities.get(normalized)
            if existing is None:
                result.entities[normalized] = SemanticEntity(
                    name=canonical,
                    normalized_name=normalized,
                    entity_type=entity_schema.type,
                    aliases=tuple(dict.fromkeys(aliases)),
                    confidence=entity_schema.confidence,
                )
                result.accepted_entities += 1
            else:
                merged_aliases = tuple(
                    dict.fromkeys([*existing.aliases, *aliases])
                )
                result.entities[normalized] = SemanticEntity(
                    name=existing.name,
                    normalized_name=normalized,
                    entity_type=existing.entity_type,
                    aliases=merged_aliases,
                    confidence=max(existing.confidence, entity_schema.confidence),
                )
            for chunk in batch:
                if any(
                    alias.casefold() in chunk.content.casefold()
                    for alias in aliases
                ):
                    result.mentions.setdefault(normalized, {}).setdefault(
                        chunk.chunk_index,
                        chunk.page_number,
                    )
            batch_names.add(normalized)

        result.relationship_diagnostics.proposed += len(raw_relationships)
        for raw_relationship in raw_relationships:
            if not isinstance(raw_relationship, dict):
                result.relationship_diagnostics.reject("invalid_schema")
                continue

            raw_predicate = raw_relationship.get("predicate")
            if not isinstance(raw_predicate, str):
                result.relationship_diagnostics.reject("invalid_schema")
                continue
            predicate = normalize_predicate(raw_predicate)
            if predicate not in PREDICATES:
                result.relationship_diagnostics.reject("unsupported_predicate")
                continue
            try:
                triple = ExtractedTripleSchema.model_validate(
                    {**raw_relationship, "predicate": predicate}
                )
            except ValidationError:
                result.relationship_diagnostics.reject("invalid_schema")
                continue
            if triple.confidence < min_relationship_confidence:
                result.relationship_diagnostics.reject("low_confidence")
                continue

            source_name = triple.subject.strip()
            target_name = triple.object.strip()
            source_candidates = set(alias_map.get(_normalize(source_name), set()))
            target_candidates = set(alias_map.get(_normalize(target_name), set()))
            if _normalize(source_name) in result.entities:
                source_candidates.add(_normalize(source_name))
            if _normalize(target_name) in result.entities:
                target_candidates.add(_normalize(target_name))
            if len(source_candidates) > 1:
                result.relationship_diagnostics.reject("ambiguous_subject")
                continue
            if len(target_candidates) > 1:
                result.relationship_diagnostics.reject("ambiguous_object")
                continue
            source_norm = next(iter(source_candidates), None)
            target_norm = next(iter(target_candidates), None)
            if source_norm is None or source_norm not in result.entities:
                result.relationship_diagnostics.reject("unresolved_subject")
                continue
            if target_norm is None or target_norm not in result.entities:
                result.relationship_diagnostics.reject("unresolved_object")
                continue
            if source_norm == target_norm:
                result.relationship_diagnostics.reject("self_loop")
                continue
            supporting_chunk = find_supporting_chunk(triple.supporting_text, batch)
            if supporting_chunk is None:
                result.relationship_diagnostics.reject("evidence_not_in_current_chunks")
                continue

            source_entity = result.entities[source_norm]
            target_entity = result.entities[target_norm]
            evidence_rejection = relationship_evidence_rejection(
                subject_names=(source_entity.name, *source_entity.aliases),
                predicate=triple.predicate,
                object_names=(target_entity.name, *target_entity.aliases),
                evidence=triple.supporting_text,
            )
            if evidence_rejection is not None:
                result.relationship_diagnostics.reject(evidence_rejection)
                continue

            chunk_id = f"{document_id}:{supporting_chunk.chunk_index}"
            relationship = SemanticRelationship(
                source=source_norm,
                target=target_norm,
                relation=triple.predicate,
                chunk_index=supporting_chunk.chunk_index,
                page_number=supporting_chunk.page_number,
                sentence=triple.supporting_text.strip(),
                confidence=triple.confidence,
                chunk_id=chunk_id,
            )
            duplicate = any(
                item.source == relationship.source
                and item.target == relationship.target
                and item.relation == relationship.relation
                and item.chunk_index == relationship.chunk_index
                and item.sentence == relationship.sentence
                for item in result.relationships
            )
            if not duplicate:
                result.relationships.append(relationship)
                result.accepted_relationships += 1
                result.relationship_diagnostics.accepted += 1
            else:
                result.relationship_diagnostics.reject("duplicate")

            for normalized in (source_norm, target_norm):
                if normalized in result.entities:
                    result.mentions.setdefault(normalized, {}).setdefault(
                        supporting_chunk.chunk_index,
                        supporting_chunk.page_number,
                    )

        canonical_context = [
            entity.name
            + (f" (aliases: {', '.join(entity.aliases[1:])})" if len(entity.aliases) > 1 else "")
            for entity in result.entities.values()
        ]
        if progress_callback is not None:
            progress_callback((start // 2) + 1, total_batches)

    if result.accepted_entities and result.accepted_relationships:
        result.outcome = "successful_entities_and_relationships"
    elif result.accepted_entities and result.proposed_relationships == 0:
        result.outcome = "successful_entities_only"
    elif result.proposed_entities or result.proposed_relationships:
        result.outcome = "unusable_output"
    else:
        result.outcome = "legitimately_empty"
    return result
