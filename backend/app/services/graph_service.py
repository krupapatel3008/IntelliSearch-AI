from __future__ import annotations

import logging
import re
from collections import defaultdict
from dataclasses import dataclass
from typing import Protocol, Sequence

from sqlalchemy import delete, func, or_, select
from sqlalchemy.orm import Session

from app.models.document import Document, PPT_FILE_TYPES, source_type_for_file_type
from app.models.graph import (
    GraphEntity,
    GraphEntityMention,
    GraphEvidence,
    GraphRelationship,
)

logger = logging.getLogger(__name__)

EVIDENCE_MAX_CHARS = 600

TECH_TERMS = frozenset(
    {
        "python",
        "javascript",
        "typescript",
        "react",
        "react flow",
        "next.js",
        "vue",
        "angular",
        "svelte",
        "tailwind",
        "tailwind css",
        "vite",
        "fastapi",
        "flask",
        "django",
        "sqlite",
        "postgresql",
        "postgres",
        "mysql",
        "mongodb",
        "redis",
        "chromadb",
        "chroma",
        "ollama",
        "llama",
        "tesseract",
        "openai",
        "gpt",
        "hugging face",
        "sentence transformers",
        "pytorch",
        "tensorflow",
        "scikit-learn",
        "numpy",
        "pandas",
        "docker",
        "kubernetes",
        "git",
        "github",
        "linux",
        "macos",
        "windows",
        "android",
        "ios",
        "aws",
        "azure",
        "google cloud",
        "tavily",
        "node.js",
        "nodejs",
        "npm",
        "rest",
        "graphql",
        "json",
        "yaml",
        "html",
        "css",
        "sse",
        "rag",
        "ocr",
        "llm",
        "nlp",
        "api",
        "sdk",
        "cli",
        "sql",
        "jwt",
        "oauth",
        "cors",
        "pymupdf",
        "sqlalchemy",
        "pydantic",
        "uvicorn",
        "pytest",
        "vitest",
        "http",
        "https",
        "tcp",
        "dns",
        "gpu",
        "cpu",
        "ai",
        "ml",
        "pdf",
        "pdfs",
        "docx",
        "txt",
        "png",
        "jpg",
        "jpeg",
    }
)

MONTHS = frozenset(
    {
        "january",
        "february",
        "march",
        "april",
        "may",
        "june",
        "july",
        "august",
        "september",
        "october",
        "november",
        "december",
    }
)

WEEKDAYS = frozenset(
    {
        "monday",
        "tuesday",
        "wednesday",
        "thursday",
        "friday",
        "saturday",
        "sunday",
    }
)

LEADING_STOPWORDS = frozenset(
    {
        "the",
        "this",
        "that",
        "these",
        "those",
        "a",
        "an",
        "in",
        "on",
        "at",
        "to",
        "for",
        "from",
        "with",
        "by",
        "of",
        "and",
        "or",
        "but",
        "as",
        "if",
        "when",
        "while",
        "where",
        "which",
        "who",
        "whom",
        "whose",
        "after",
        "before",
        "during",
        "between",
        "into",
        "over",
        "under",
        "about",
        "above",
        "below",
        "such",
        "each",
        "every",
        "some",
        "most",
        "many",
        "much",
        "more",
        "all",
        "any",
        "both",
        "either",
        "neither",
        "one",
        "two",
        "three",
        "four",
        "five",
        "first",
        "second",
        "third",
        "next",
        "last",
        "other",
        "another",
        "however",
        "therefore",
        "thus",
        "then",
        "also",
        "additionally",
        "finally",
        "overall",
        "meanwhile",
        "instead",
        "because",
        "since",
        "although",
        "though",
        "unless",
        "until",
        "we",
        "our",
        "us",
        "i",
        "you",
        "your",
        "they",
        "their",
        "them",
        "he",
        "she",
        "his",
        "her",
        "it",
        "its",
        "there",
        "here",
        "now",
        "today",
        "recently",
        "currently",
        "below",
        "above",
        "example",
        "for example",
    }
)

ACRONYM_STOPWORDS = frozenset(
    {
        "THE",
        "AND",
        "FOR",
        "ARE",
        "BUT",
        "NOT",
        "YOU",
        "ALL",
        "CAN",
        "HAS",
        "WAS",
        "ITS",
        "OUR",
        "OUT",
        "ONE",
        "TWO",
        "WHO",
        "WHY",
        "HOW",
        "USE",
        "NEW",
        "MAY",
        "DAY",
        "GET",
        "SET",
        "ADD",
        "END",
        "PER",
        "VIA",
        "YES",
        "NO",
        "OK",
    }
)

ORG_WORDS = frozenset(
    {
        "inc",
        "inc.",
        "corp",
        "corp.",
        "corporation",
        "ltd",
        "ltd.",
        "llc",
        "university",
        "institute",
        "foundation",
        "company",
        "labs",
        "laboratory",
        "group",
        "agency",
        "department",
        "ministry",
        "association",
        "organization",
        "organisation",
        "holdings",
        "technologies",
        "systems",
        "bank",
        "hospital",
        "school",
        "college",
        "committee",
        "council",
        "society",
    }
)

TRAILING_CONNECTORS = frozenset(
    {"of", "the", "and", "for", "de", "la", "da", "van", "von", "&"}
)

CAP_TOKEN = r"[A-Z][A-Za-z0-9]*(?:[’'\-&][A-Za-z0-9]+)*"
CONNECTOR_TOKEN = r"(?:of|de|la|da|van|von|&)"
_CAP_TOKEN_RE = re.compile(CAP_TOKEN)
_ENTITY_SPAN_RE = re.compile(
    rf"(?<![A-Za-z0-9]){CAP_TOKEN}(?:\s+(?:{CONNECTOR_TOKEN}\s+)?{CAP_TOKEN})*"
)
_SENTENCE_SPLIT_RE = re.compile(r"(?<=[.!?])\s+|\n+")
_PARAGRAPH_SPLIT_RE = re.compile(r"\n\s*\n+")
_BULLET_PREFIX_RE = re.compile(r"^(?:[-–—*•]+|\d+[.)])\s*")
_TOKEN_SANITY_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9.'’\-&]*$")
_ANAPHORA_SUBJECT_RE = re.compile(
    r"^\s*(?:(?:this\s+(?:system|approach|method|process)|the\s+system)|"
    r"it|this|that)\b",
    re.IGNORECASE,
)

CONCEPT_ENTITY_PATTERNS: tuple[tuple[re.Pattern[str], str, str], ...] = (
    (
        re.compile(
            r"\b(?:retrieval[\s-]+augmented[\s-]+generation|rag)\b",
            re.IGNORECASE,
        ),
        "RAG",
        "technology",
    ),
    (
        re.compile(
            r"\b(?:vector\s+(?:databases?|stores?|dbs?))\b",
            re.IGNORECASE,
        ),
        "Vector database",
        "technology",
    ),
    (
        re.compile(r"\b(?:vector\s+)?embeddings?\b", re.IGNORECASE),
        "Embeddings",
        "concept",
    ),
    (
        re.compile(r"\b(?:document\s+)?chunk(?:s|ing)?\b", re.IGNORECASE),
        "Document chunking",
        "concept",
    ),
    (
        re.compile(r"\bsemantic\s+search(?:es)?\b", re.IGNORECASE),
        "Semantic search",
        "concept",
    ),
    (
        re.compile(r"\b(?:retrieval|retrievers?)\b", re.IGNORECASE),
        "Retrieval",
        "concept",
    ),
    (
        re.compile(
            r"\b(?:large\s+language\s+models?|language\s+models?|llms?)\b",
            re.IGNORECASE,
        ),
        "LLM",
        "technology",
    ),
)

_AUX = r"(?:(?:is|was|are|were|has been|have been|will be)\s+)?"
RELATION_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(
        rf"\b{_AUX}(?:built|developed|created|written|implemented|powered|designed|"
        r"deployed|hosted)\s+(?:with|using|in|by|on|for)\b",
        re.IGNORECASE,
    ),
    re.compile(
        rf"\b{_AUX}(?:launched|released|founded|established|published|updated|"
        r"deployed|located|based|headquartered)\s+(?:in|on|by|at)\b",
        re.IGNORECASE,
    ),
    re.compile(rf"\b{_AUX}used\s+(?:by|for|to|in|with)\b", re.IGNORECASE),
    re.compile(
        rf"\b{_AUX}(?:part of|composed of|located in|based in|headquartered in|"
        r"integrated with|integrated into|connected to|powered by)\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(?:relies on|depends on|integrates with|connects to|communicates with|"
        r"interacts with|works with|works at|works for|reports to|partners with|"
        r"partnered with|collaborates with|belongs to|consists of|runs on|"
        r"operates on|includes|contains|offers|provides|enables|supports|uses|use|"
        r"utilizes|utilises|leverages|stores|store|stored|saves|persists|extracts|processes|"
        r"generates|indexes|embeds|retrieves|retrieve|retrieved|powers|serves|protects|monitors|"
        r"tracks|owns|founded|leads|manages|maintains|acquired|builds|develops|"
        r"creates|writes|implements|designs|launches|releases|publishes|requires|"
        r"require|needs|need|improves|improve|enhances|boosts|increases|"
        r"relates to|associated with|related to|linked to|combines)\b",
        re.IGNORECASE,
    ),
    re.compile(
        rf"\b{_AUX}(?:stored|used|retrieved|represented|indexed|created|generated)\s+"
        r"(?:in|by|from|for|to|with)\b",
        re.IGNORECASE,
    ),
)


class ChunkLike(Protocol):
    chunk_index: int
    page_number: int | None
    content: str


@dataclass(frozen=True)
class ExtractedEntity:
    name: str
    normalized_name: str
    entity_type: str


@dataclass(frozen=True)
class ExtractedRelationship:
    source: str
    target: str
    relation: str
    chunk_index: int
    page_number: int | None
    sentence: str


@dataclass(frozen=True)
class GraphExtraction:
    entities: dict[str, ExtractedEntity]
    mentions: dict[str, dict[int, int | None]]
    relationships: list[ExtractedRelationship]


def _strip_possessive(token: str) -> str:
    if len(token) > 2 and token[-2:] in {"'s", "’s"}:
        return token[:-2]
    return token


def _normalize_name(name: str) -> str:
    return re.sub(r"\s+", " ", name).strip(" .,;:()[]{}\"'").casefold()


def _split_sentences(text: str) -> list[str]:
    sentences: list[str] = []
    for part in _SENTENCE_SPLIT_RE.split(text):
        cleaned = _BULLET_PREFIX_RE.sub("", part.strip()).strip()
        if cleaned:
            sentences.append(cleaned)
    return sentences


def _split_paragraphs(text: str) -> list[list[str]]:
    paragraphs: list[list[str]] = []
    for part in _PARAGRAPH_SPLIT_RE.split(text):
        sentences = _split_sentences(part)
        if sentences:
            paragraphs.append(sentences)
    return paragraphs


def _clean_candidate(raw: str) -> tuple[str, str] | None:
    raw_tokens = [token.strip(".,;:()[]{}\"'") for token in raw.split()]
    tokens = [token for token in raw_tokens if token]
    while tokens and _strip_possessive(tokens[-1]).casefold() in TRAILING_CONNECTORS:
        tokens.pop()
    while tokens and _strip_possessive(tokens[0]).casefold() in LEADING_STOPWORDS:
        tokens.pop(0)
    while tokens and _strip_possessive(tokens[-1]).casefold() in TRAILING_CONNECTORS:
        tokens.pop()
    if not tokens:
        return None
    tokens = [_strip_possessive(token) for token in tokens]
    name = " ".join(tokens).strip()
    if not name or len(name) > 80 or len(tokens) > 6:
        return None
    if not all(_TOKEN_SANITY_RE.fullmatch(token) for token in tokens):
        return None
    normalized = _normalize_name(name)
    if not normalized:
        return None
    return name, normalized


GENERIC_ENTITY_PHRASES = frozenset(
    {
        "detailed study notes",
        "characteristics of big data",
        "big data analytics",
        "vs of big",
    }
)

GENERIC_ENTITY_TERMS = frozenset(
    {
        "how",
        "what",
        "use",
        "no",
        "exam",
        "question",
    }
)



GENERIC_ENTITY_PHRASES = frozenset(
    {
        "detailed study notes",
        "study notes",
        "big data analytics",
        "characteristics of big data",
        "table of contents",
        "learning objectives",
        "important questions",
        "short answer questions",
        "long answer questions",
        "multiple choice questions",
        "frequently asked questions",
        "key takeaways",
        "conclusion",
        "introduction",
        "overview",
        "summary",
        "references",
        "bibliography",
        "advantages and disadvantages",
        "question and answer",
    }
)

GENERIC_SINGLE_WORDS = frozenset(
    {
        "how",
        "what",
        "why",
        "when",
        "where",
        "who",
        "which",
        "whom",
        "whose",
        "exam",
        "question",
        "output",
        "input",
        "example",
        "historical",
        "generative",
    }
)


def _is_valid_entity(name: str, normalized: str, mid_caps: set[str]) -> bool:
    tokens = name.split()
    folded = normalized.casefold()

    if folded in GENERIC_ENTITY_PHRASES:
        return False

    if len(tokens) == 1 and folded in GENERIC_SINGLE_WORDS:
        return False

    if len(tokens) > 1:
        return True

    word = tokens[0]
    if len(word) < 2:
        return False

    if folded in LEADING_STOPWORDS:
        return False

    if re.fullmatch(r"[A-Z]{2,6}", word):
        return word not in ACRONYM_STOPWORDS

    if folded in TECH_TERMS:
        return True

    if folded in MONTHS or folded in WEEKDAYS:
        return True

    return folded in mid_caps


def _classify_entity(name: str, normalized: str) -> str:
    tokens = normalized.split()
    if re.fullmatch(r"(?:19|20)\d{2}", normalized):
        return "date"
    if any(token in MONTHS or token in WEEKDAYS for token in tokens):
        return "date"
    if normalized in TECH_TERMS or any(token in TECH_TERMS for token in tokens):
        return "technology"
    if re.fullmatch(r"[A-Z]{2,6}", name):
        return "acronym"
    if any(token.strip(".,") in ORG_WORDS for token in tokens):
        return "organization"
    return "concept"


REMAINDER_BLOCKERS = frozenset(
    {
        "by",
        "from",
        "to",
        "for",
        "with",
        "in",
        "on",
        "at",
        "of",
        "and",
        "or",
        "but",
        "which",
        "that",
        "who",
        "when",
        "while",
        "because",
        "is",
        "are",
        "was",
        "were",
        "be",
        "been",
        "being",
        "has",
        "have",
        "had",
        "will",
        "would",
        "can",
        "could",
        "should",
    }
)


def _relation_label(connector: str) -> str | None:
    cleaned = re.sub(r"\s+", " ", connector).strip().strip(" ,;:-–—")
    cleaned = re.sub(r"^(?:which|that|who)\s+", "", cleaned, flags=re.IGNORECASE)
    if not cleaned:
        return None
    best: re.Match[str] | None = None
    for pattern in RELATION_PATTERNS:
        match = pattern.match(cleaned)
        if match is None:
            continue
        if best is None or len(match.group(0)) > len(best.group(0)):
            best = match
    if best is None:
        return None
    remainder = cleaned[best.end() :].strip(" ,;:-–—")
    remainder = re.sub(
        r"^(?:the|a|an)\s+", "", remainder, flags=re.IGNORECASE
    ).strip()
    if remainder:
        if re.search(r"\d", remainder):
            return None
        remainder_words = re.findall(r"[A-Za-z][A-Za-z0-9'’\-]*", remainder)
        if len(remainder_words) > 2:
            return None
        if any(word.casefold() in REMAINDER_BLOCKERS for word in remainder_words):
            return None
    label = re.sub(r"\s+", " ", best.group(0).strip().lower())
    label = re.sub(
        r"^(?:is|was|are|were|has been|have been|will be)\s+", "", label
    ).strip()
    label = label.strip(" .,;:")
    if not label or len(label) > 60:
        return None
    return {
        "associated with": "related to",
        "linked to": "related to",
        "relates to": "related to",
        "improve": "improves",
        "enhances": "improves",
        "boosts": "improves",
        "increases": "improves",
        "includes": "contains",
        "comprises": "contains",
        "consists of": "contains",
        "requires": "depends on",
        "require": "depends on",
        "needs": "depends on",
        "need": "depends on",
        "relies on": "depends on",
        "use": "uses",
        "used to": "uses",
        "used for": "uses",
        "utilizes": "uses",
        "utilises": "uses",
        "leverages": "uses",
        "store": "stores",
        "stored in": "stores",
        "retrieve": "retrieves",
        "retrieved from": "retrieves",
    }.get(label, label)


def _anaphora_evidence(
    previous_sentence: str,
    sentence: str,
    antecedent: str,
) -> str:
    current = sentence.strip()
    if len(current) >= EVIDENCE_MAX_CHARS:
        return current[:EVIDENCE_MAX_CHARS]

    remaining = EVIDENCE_MAX_CHARS - len(current) - 1
    previous = previous_sentence.strip()
    match = re.search(re.escape(antecedent), previous, flags=re.IGNORECASE)
    if len(previous) > remaining and match is not None:
        start = min(match.start(), max(0, len(previous) - remaining))
        previous = previous[start : start + remaining]
    else:
        previous = previous[:remaining]
    return f"{previous} {current}".strip()


def _sentence_mentions(
    sentence: str, mid_caps: set[str]
) -> list[dict[str, str | int]]:
    concept_candidates: list[dict[str, str | int]] = []
    for pattern, name, entity_type in CONCEPT_ENTITY_PATTERNS:
        for match in pattern.finditer(sentence):
            concept_candidates.append(
                {
                    "name": name,
                    "normalized": _normalize_name(name),
                    "entity_type": entity_type,
                    "start": match.start(),
                    "end": match.end(),
                }
            )

    mentions: list[dict[str, str | int]] = []
    occupied_spans: list[tuple[int, int]] = []
    for candidate in sorted(
        concept_candidates,
        key=lambda item: (
            int(item["start"]),
            -(int(item["end"]) - int(item["start"])),
        ),
    ):
        start = int(candidate["start"])
        end = int(candidate["end"])
        if any(
            start < other_end and end > other_start
            for other_start, other_end in occupied_spans
        ):
            continue
        occupied_spans.append((start, end))
        mentions.append(candidate)

    for match in _ENTITY_SPAN_RE.finditer(sentence):
        if any(
            match.start() < end and match.end() > start
            for start, end in occupied_spans
        ):
            continue
        raw = match.group(0)
        cleaned = _clean_candidate(raw)
        if cleaned is None:
            continue
        name, normalized = cleaned
        if not _is_valid_entity(name, normalized, mid_caps):
            continue
        start = match.start()
        first_token = name.split()[0]
        offset = raw.find(first_token)
        if offset > 0:
            start = match.start() + offset
        mentions.append(
            {
                "name": name,
                "normalized": normalized,
                "entity_type": _classify_entity(name, normalized),
                "start": start,
                "end": match.end(),
            }
        )
    mentions.sort(key=lambda item: int(item["start"]))
    return mentions


def extract_graph(chunks: Sequence[ChunkLike]) -> GraphExtraction:
    """Extract explicit, evidence-backed relationships from chunk text."""
    chunk_paragraphs: list[tuple[int, int | None, list[list[str]]]] = []
    mid_sentence_caps: set[str] = set()

    for chunk in chunks:
        paragraphs = _split_paragraphs(chunk.content)
        chunk_paragraphs.append((chunk.chunk_index, chunk.page_number, paragraphs))
        for paragraph in paragraphs:
            for sentence in paragraph:
                for match in _CAP_TOKEN_RE.finditer(sentence):
                    if match.start() > 0:
                        token = _strip_possessive(match.group(0))
                        mid_sentence_caps.add(token.casefold())

    entities: dict[str, ExtractedEntity] = {}
    mentions: dict[str, dict[int, int | None]] = {}
    relationships: dict[tuple[str, str, str, int, str], ExtractedRelationship] = {}

    for chunk_index, page_number, paragraphs in chunk_paragraphs:
        previous_sentence: str | None = None
        previous_entity: str | None = None
        for paragraph in paragraphs:
            for sentence in paragraph:
                sentence_mentions = _sentence_mentions(sentence, mid_sentence_caps)
                for mention in sentence_mentions:
                    normalized = str(mention["normalized"])
                    name = str(mention["name"])
                    if normalized not in entities:
                        entities[normalized] = ExtractedEntity(
                            name=name,
                            normalized_name=normalized,
                            entity_type=str(mention["entity_type"]),
                        )
                    per_chunk = mentions.setdefault(normalized, {})
                    if chunk_index not in per_chunk:
                        per_chunk[chunk_index] = page_number

                anaphora_match = _ANAPHORA_SUBJECT_RE.match(sentence)
                relation_mentions = sentence_mentions
                context_sentence = sentence
                if (
                    anaphora_match is not None
                    and previous_entity is not None
                    and sentence_mentions
                ):
                    relation_mentions = [
                        {
                            "name": entities[previous_entity].name,
                            "normalized": previous_entity,
                            "entity_type": entities[previous_entity].entity_type,
                            "start": 0,
                            "end": anaphora_match.end(),
                        },
                        *sentence_mentions,
                    ]
                    if previous_sentence is not None:
                        context_sentence = _anaphora_evidence(
                            previous_sentence,
                            sentence,
                            entities[previous_entity].name,
                        )
                evidence_sentence = context_sentence[:EVIDENCE_MAX_CHARS].strip()
                active_source: str | None = None
                active_relation: str | None = None

                for left, right in zip(
                    relation_mentions, relation_mentions[1:]
                ):
                    left_norm = str(left["normalized"])
                    right_norm = str(right["normalized"])

                    if left_norm == right_norm:
                        active_source = None
                        active_relation = None
                        continue

                    connector = sentence[int(left["end"]) : int(right["start"])]
                    relation = _relation_label(connector)

                    if relation is not None:
                        active_source = left_norm
                        active_relation = relation
                    elif active_source is not None and active_relation is not None:
                        is_list_connector = bool(
                            re.fullmatch(
                                r"\s*(?:,\s*|\s+(?:and|or)\s+|,\s*(?:and|or)\s*)",
                                connector,
                                flags=re.IGNORECASE,
                            )
                        )
                        if is_list_connector and left_norm != active_source:
                            relation = active_relation
                        else:
                            active_source = None
                            active_relation = None

                    if relation is None:
                        continue

                    source_norm = active_source or left_norm
                    key = (
                        source_norm,
                        right_norm,
                        relation,
                        chunk_index,
                        evidence_sentence,
                    )
                    if key in relationships:
                        continue

                    relationships[key] = ExtractedRelationship(
                        source=source_norm,
                        target=right_norm,
                        relation=relation,
                        chunk_index=chunk_index,
                        page_number=page_number,
                        sentence=evidence_sentence,
                    )

                resolved_entities = {
                    str(mention["normalized"]) for mention in sentence_mentions
                }
                if anaphora_match is not None and previous_entity is not None:
                    resolved_entities.add(previous_entity)
                previous_entity = (
                    next(iter(resolved_entities))
                    if len(resolved_entities) == 1
                    else None
                )
                previous_sentence = sentence

    return GraphExtraction(
        entities=entities,
        mentions=mentions,
        relationships=list(relationships.values()),
    )


def delete_document_graph(
    db: Session,
    *,
    document_id: str,
    user_id: int,
    commit: bool = True,
) -> dict[str, int]:
    """Remove a document's graph evidence/mentions and prune orphans."""
    evidence_relationship_ids = set(
        db.scalars(
            select(GraphEvidence.relationship_id)
            .join(GraphRelationship, GraphRelationship.id == GraphEvidence.relationship_id)
            .where(
                GraphEvidence.document_id == document_id,
                GraphRelationship.user_id == user_id,
            )
        )
    )
    mention_entity_ids = set(
        db.scalars(
            select(GraphEntityMention.entity_id)
            .join(GraphEntity, GraphEntity.id == GraphEntityMention.entity_id)
            .where(
                GraphEntityMention.document_id == document_id,
                GraphEntity.user_id == user_id,
            )
        )
    )

    db.execute(delete(GraphEvidence).where(GraphEvidence.document_id == document_id))
    db.execute(
        delete(GraphEntityMention).where(GraphEntityMention.document_id == document_id)
    )

    removed_relationships = 0
    for relationship_id in evidence_relationship_ids:
        remaining = db.scalar(
            select(func.count())
            .select_from(GraphEvidence)
            .where(GraphEvidence.relationship_id == relationship_id)
        )
        if remaining:
            continue
        result = db.execute(
            delete(GraphRelationship).where(GraphRelationship.id == relationship_id)
        )
        removed_relationships += result.rowcount or 0

    removed_entities = 0
    for entity_id in mention_entity_ids:
        remaining_mentions = db.scalar(
            select(func.count())
            .select_from(GraphEntityMention)
            .where(GraphEntityMention.entity_id == entity_id)
        )
        if remaining_mentions:
            continue
        remaining_relationships = db.scalar(
            select(func.count())
            .select_from(GraphRelationship)
            .where(
                or_(
                    GraphRelationship.source_entity_id == entity_id,
                    GraphRelationship.target_entity_id == entity_id,
                )
            )
        )
        if remaining_relationships:
            continue
        result = db.execute(delete(GraphEntity).where(GraphEntity.id == entity_id))
        removed_entities += result.rowcount or 0

    if commit:
        db.commit()
    else:
        db.flush()
    return {
        "relationships_removed": removed_relationships,
        "entities_removed": removed_entities,
    }


def index_document_graph(
    db: Session,
    *,
    document_id: str,
    user_id: int,
    chunks: Sequence[ChunkLike],
) -> dict[str, int]:
    """Replace a document's graph contribution with fresh extraction results."""
    delete_document_graph(
        db, document_id=document_id, user_id=user_id, commit=False
    )
    extraction = extract_graph(chunks)
    if not extraction.entities:
        db.commit()
        return {
            "entities": 0,
            "new_entities": 0,
            "relationships": 0,
            "new_relationships": 0,
            "evidence": 0,
            "mentions": 0,
        }

    existing_entities = {
        entity.normalized_name: entity
        for entity in db.scalars(
            select(GraphEntity).where(GraphEntity.user_id == user_id)
        )
    }
    entity_map: dict[str, GraphEntity] = {}
    created_entities = 0
    for normalized, extracted in extraction.entities.items():
        entity = existing_entities.get(normalized)
        if entity is None:
            entity = GraphEntity(
                user_id=user_id,
                name=extracted.name,
                normalized_name=normalized,
                entity_type=extracted.entity_type,
            )
            db.add(entity)
            existing_entities[normalized] = entity
            created_entities += 1
        entity_map[normalized] = entity
    db.flush()

    mentions_added = 0
    for normalized, chunk_pages in extraction.mentions.items():
        entity = entity_map[normalized]
        for chunk_index, page_number in chunk_pages.items():
            db.add(
                GraphEntityMention(
                    entity_id=entity.id,
                    document_id=document_id,
                    chunk_index=chunk_index,
                    page=page_number,
                )
            )
            mentions_added += 1

    existing_relationships = {
        (
            relationship.source_entity_id,
            relationship.target_entity_id,
            relationship.relation,
        ): relationship
        for relationship in db.scalars(
            select(GraphRelationship).where(GraphRelationship.user_id == user_id)
        )
    }
    created_relationships = 0
    evidence_added = 0
    relationship_map: dict[tuple[str, str, str], GraphRelationship] = {}
    seen_evidence: set[tuple[str, str, int, str]] = set()
    for item in extraction.relationships:
        source_entity = entity_map[item.source]
        target_entity = entity_map[item.target]
        key = (source_entity.id, target_entity.id, item.relation)
        relationship = existing_relationships.get(key)
        if relationship is None:
            relationship = GraphRelationship(
                user_id=user_id,
                source_entity_id=source_entity.id,
                target_entity_id=target_entity.id,
                relation=item.relation,
            )
            db.add(relationship)
            db.flush()
            existing_relationships[key] = relationship
            created_relationships += 1
        relationship_map[key] = relationship
        evidence_key = (
            relationship.id,
            document_id,
            item.chunk_index,
            item.sentence,
        )
        if evidence_key in seen_evidence:
            continue
        seen_evidence.add(evidence_key)
        db.add(
            GraphEvidence(
                relationship_id=relationship.id,
                document_id=document_id,
                chunk_index=item.chunk_index,
                page=item.page_number,
                sentence=item.sentence,
            )
        )
        evidence_added += 1

    db.commit()
    return {
        "entities": len(entity_map),
        "new_entities": created_entities,
        "relationships": len(relationship_map),
        "new_relationships": created_relationships,
        "evidence": evidence_added,
        "mentions": mentions_added,
    }


def get_knowledge_graph(
    db: Session,
    user_id: int,
    *,
    document_id: str | None = None,
    source_type: str | None = None,
    query: str | None = None,
    max_evidence: int = 20,
) -> dict[str, object]:
    max_evidence = max(1, max_evidence)

    doc_rows = db.execute(
        select(
            Document.id,
            Document.filename,
            Document.file_type,
            Document.source_url,
        ).where(Document.user_id == user_id)
    ).all()
    document_meta: dict[str, dict[str, object]] = {
        row.id: {
            "filename": row.filename,
            "file_type": row.file_type,
            "source_type": source_type_for_file_type(row.file_type),
            "source_url": row.source_url,
        }
        for row in doc_rows
    }

    normalized_source = (source_type or "").strip().lower() or None
    if normalized_source == "all":
        normalized_source = None
    source_doc_ids: set[str] | None = None
    if normalized_source is not None:
        source_doc_ids = {
            doc_id
            for doc_id, meta in document_meta.items()
            if meta["source_type"] == normalized_source
        }

    all_mention_doc_ids = set(
        db.scalars(
            select(GraphEntityMention.document_id)
            .join(GraphEntity, GraphEntity.id == GraphEntityMention.entity_id)
            .where(GraphEntity.user_id == user_id)
        )
    )
    all_evidence_doc_ids = set(
        db.scalars(
            select(GraphEvidence.document_id)
            .join(
                GraphRelationship,
                GraphRelationship.id == GraphEvidence.relationship_id,
            )
            .where(GraphRelationship.user_id == user_id)
        )
    )
    graph_document_ids = (all_mention_doc_ids | all_evidence_doc_ids) & set(
        document_meta
    )
    if source_doc_ids is not None:
        graph_document_ids &= source_doc_ids
    documents = [
        {"id": doc_id, "filename": str(document_meta[doc_id]["filename"])}
        for doc_id in sorted(
            graph_document_ids,
            key=lambda d: str(document_meta[d]["filename"]).casefold(),
        )
    ]

    restricted_doc_ids: set[str] | None = None
    if document_id is not None:
        if document_id in document_meta and (
            source_doc_ids is None or document_id in source_doc_ids
        ):
            restricted_doc_ids = {document_id}
        else:
            restricted_doc_ids = set()
    elif source_doc_ids is not None:
        restricted_doc_ids = source_doc_ids

    mention_rows = []
    if restricted_doc_ids is None or restricted_doc_ids:
        mention_stmt = (
            select(
                GraphEntityMention.entity_id,
                GraphEntityMention.document_id,
            )
            .join(GraphEntity, GraphEntity.id == GraphEntityMention.entity_id)
            .where(GraphEntity.user_id == user_id)
        )
        if restricted_doc_ids is not None:
            mention_stmt = mention_stmt.where(
                GraphEntityMention.document_id.in_(restricted_doc_ids)
            )
        mention_rows = db.execute(mention_stmt).all()

    mention_counts: dict[str, int] = defaultdict(int)
    entity_docs: dict[str, set[str]] = defaultdict(set)
    for row in mention_rows:
        if row.document_id not in document_meta:
            continue
        mention_counts[row.entity_id] += 1
        entity_docs[row.entity_id].add(row.document_id)

    entities: list[GraphEntity] = []
    if mention_counts:
        entity_stmt = select(GraphEntity).where(
            GraphEntity.user_id == user_id,
            GraphEntity.id.in_(set(mention_counts)),
        )
        entities = list(db.scalars(entity_stmt))
    needle = (query or "").strip().casefold()
    if needle:
        entities = [
            entity
            for entity in entities
            if needle in entity.name.casefold()
            or needle in entity.normalized_name.casefold()
        ]

    nodes: list[dict[str, object]] = []
    for entity in sorted(entities, key=lambda item: item.name.casefold()):
        count = mention_counts.get(entity.id, 0)
        if count == 0:
            continue
        docs_for_entity = sorted(
            doc_id
            for doc_id in entity_docs.get(entity.id, set())
            if doc_id in document_meta
        )
        nodes.append(
            {
                "id": entity.id,
                "name": entity.name,
                "entity_type": entity.entity_type,
                "mention_count": count,
                "document_count": len(docs_for_entity),
                "document_ids": docs_for_entity,
            }
        )
    node_ids = {str(node["id"]) for node in nodes}

    evidence_filters = [GraphRelationship.user_id == user_id]
    if restricted_doc_ids is not None:
        evidence_filters.append(GraphEvidence.document_id.in_(restricted_doc_ids))
    if node_ids and len(node_ids) <= 5_000:
        evidence_filters.extend(
            [
                GraphRelationship.source_entity_id.in_(node_ids),
                GraphRelationship.target_entity_id.in_(node_ids),
            ]
        )

    evidence_document_ids = set()
    has_evidence_scope = bool(node_ids) and (
        restricted_doc_ids is None or bool(restricted_doc_ids)
    )
    if has_evidence_scope:
        evidence_document_ids = set(
            db.scalars(
                select(GraphEvidence.document_id)
                .join(
                    GraphRelationship,
                    GraphRelationship.id == GraphEvidence.relationship_id,
                )
                .where(*evidence_filters)
                .distinct()
            )
        )

    evidence_rows = []
    if has_evidence_scope:
        ranked_evidence = (
            select(
                GraphEvidence.id.label("evidence_id"),
                func.count(GraphEvidence.id)
                .over(partition_by=GraphEvidence.relationship_id)
                .label("evidence_count"),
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
            .where(*evidence_filters)
            .subquery()
        )
        evidence_rows = db.execute(
            select(GraphEvidence, GraphRelationship, ranked_evidence.c.evidence_count)
            .join(
                ranked_evidence,
                ranked_evidence.c.evidence_id == GraphEvidence.id,
            )
            .join(
                GraphRelationship,
                GraphRelationship.id == GraphEvidence.relationship_id,
            )
            .where(ranked_evidence.c.evidence_rank <= max_evidence)
            .order_by(
                GraphEvidence.document_id,
                GraphEvidence.chunk_index,
                GraphEvidence.id,
            )
        ).all()

    evidence_by_relationship: dict[str, list[GraphEvidence]] = defaultdict(list)
    relationship_by_id: dict[str, GraphRelationship] = {}
    evidence_count_by_relationship: dict[str, int] = {}
    for evidence, relationship, evidence_count in evidence_rows:
        relationship_by_id[relationship.id] = relationship
        evidence_by_relationship[relationship.id].append(evidence)
        evidence_count_by_relationship[relationship.id] = int(evidence_count)

    visible_doc_ids: set[str] = set()
    for node in nodes:
        visible_doc_ids.update(str(doc_id) for doc_id in node["document_ids"])

    edges: list[dict[str, object]] = []
    for relationship_id in sorted(evidence_by_relationship):
        relationship = relationship_by_id[relationship_id]
        if (
            relationship.source_entity_id not in node_ids
            or relationship.target_entity_id not in node_ids
        ):
            continue
        evidence_items = evidence_by_relationship[relationship_id]
        evidence_payload = []
        for item in evidence_items[:max_evidence]:
            meta = document_meta.get(item.document_id, {})
            file_type = str(meta.get("file_type") or "")
            source = str(meta.get("source_type") or "document")
            is_slide = file_type in PPT_FILE_TYPES
            evidence_payload.append(
                {
                    "document_id": item.document_id,
                    "document_name": str(
                        meta.get("filename") or "Unknown document"
                    ),
                    "file_type": file_type,
                    "source_type": source,
                    "chunk_index": item.chunk_index,
                    "page": item.page,
                    "slide": item.page if is_slide else None,
                    "source_url": meta.get("source_url"),
                    "sentence": item.sentence,
                }
            )
        edges.append(
            {
                "id": relationship.id,
                "source": relationship.source_entity_id,
                "target": relationship.target_entity_id,
                "relation": relationship.relation,
                "evidence_count": evidence_count_by_relationship[relationship_id],
                "evidence": evidence_payload,
            }
        )

    edges.sort(key=lambda edge: (str(edge["relation"]), str(edge["id"])))
    visible_doc_ids.update(evidence_document_ids)
    visible_doc_ids = {
        doc_id for doc_id in visible_doc_ids if doc_id in document_meta
    }

    return {
        "nodes": nodes,
        "edges": edges,
        "documents": documents,
        "stats": {
            "entity_count": len(nodes),
            "relationship_count": len(edges),
            "document_count": len(visible_doc_ids),
        },
    }
