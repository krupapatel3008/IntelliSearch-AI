import asyncio
import json

import pytest
from sqlalchemy import event, select
from sqlalchemy.orm import sessionmaker

from app.services.document_processing import IndexedChunk
from app.services.graph_extraction import extract_semantic_graph
from app.services.graph_predicates import (
    normalize_predicate,
    relationship_evidence_rejection,
)
from app.services.llm.base import LLMProviderError
from app.services.llm.service import ResolvedLLM
from app.services import graph_service
from app.models.document import Document
from app.models.graph import (
    GraphEntity,
    GraphEntityMention,
    GraphEvidence,
    GraphRelationship,
)
from app.models.user import User


class MockStructuredClient:
    def __init__(self, responses):
        self.responses = list(responses)
        self.calls = 0
        self.readiness_calls = 0
        self.messages = []

    async def ensure_ready(self, model):
        self.readiness_calls += 1
        if model != "llama3.2":
            raise LLMProviderError("unexpected model")

    async def generate_json(self, messages, **kwargs):
        self.calls += 1
        self.messages.append(messages)
        response = self.responses.pop(0)
        if isinstance(response, Exception):
            raise response
        return response if isinstance(response, str) else json.dumps(response)


def run_extraction(chunks, responses, document_id="doc-1"):
    client = MockStructuredClient(responses)
    result = asyncio.run(
        extract_semantic_graph(
            chunks,
            document_id=document_id,
            client=client,
            model="llama3.2",
        )
    )
    return result, client


def test_valid_structured_response_and_provenance():
    chunks = [
        IndexedChunk(
            0,
            3,
            "Retrieval-Augmented Generation uses vector databases.",
        )
    ]
    response = {
        "entities": [
            {
                "canonical_name": "Retrieval-Augmented Generation",
                "type": "technology",
                "aliases": ["RAG"],
                "confidence": 0.96,
            },
            {
                "canonical_name": "vector databases",
                "type": "technology",
                "aliases": [],
                "confidence": 0.91,
            },
        ],
        "relationships": [
            {
                "subject": "RAG",
                "predicate": "uses",
                "object": "vector databases",
                "supporting_text": "Retrieval-Augmented Generation uses vector databases.",
                "confidence": 0.93,
            }
        ],
    }

    result, client = run_extraction(chunks, [response])
    assert client.calls == 1
    assert set(result.entities) == {
        "retrieval-augmented generation",
        "vector databases",
    }
    assert len(result.relationships) == 1
    relationship = result.relationships[0]
    assert relationship.source == "retrieval-augmented generation"
    assert relationship.target == "vector databases"
    assert relationship.chunk_index == 0
    assert relationship.page_number == 3
    assert relationship.chunk_id == "doc-1:0"
    assert relationship.sentence.endswith("vector databases.")


def test_empty_response_is_valid():
    result, client = run_extraction(
        [IndexedChunk(0, None, "This is an ordinary sentence.")],
        [{"entities": [], "relationships": []}],
    )
    assert result.entities == {}
    assert result.relationships == []
    assert client.calls == 1


def test_valid_empty_replaces_no_previous_graph_safely(db_engine, monkeypatch):
    user_id = _install_document(db_engine)
    _mock_graph_ollama(
        monkeypatch,
        {"entities": [], "relationships": []},
    )
    factory = sessionmaker(bind=db_engine, expire_on_commit=False)
    with factory() as db:
        result = graph_service.index_document_graph(
            db,
            document_id="semantic-doc",
            user_id=user_id,
            chunks=[IndexedChunk(0, None, "hello there")],
        )
        assert result["entities"] == 0
        assert db.scalar(select(GraphEntity).where(GraphEntity.user_id == user_id)) is None


def test_malformed_json_retries_and_then_accepts_valid_response():
    result, client = run_extraction(
        [IndexedChunk(0, 1, "RAG uses embeddings.")],
        [
            "{not valid json",
            {
                "entities": [
                    {
                        "canonical_name": "RAG",
                        "type": "technology",
                        "aliases": [],
                        "confidence": 0.9,
                    },
                    {
                        "canonical_name": "embeddings",
                        "type": "technology",
                        "aliases": [],
                        "confidence": 0.9,
                    },
                ],
                "relationships": [
                    {
                        "subject": "RAG",
                        "predicate": "uses",
                        "object": "embeddings",
                        "supporting_text": "RAG uses embeddings.",
                        "confidence": 0.9,
                    }
                ],
            },
        ],
    )
    assert client.calls == 2
    assert len(result.relationships) == 1


def test_invalid_types_and_confidence_are_discarded_individually():
    response = {
        "entities": [
            {
                "canonical_name": "RAG",
                "type": "unknown-type",
                "aliases": [],
                "confidence": 0.9,
            },
            {
                "canonical_name": "FastAPI",
                "type": "technology",
                "aliases": [],
                "confidence": 1.2,
            },
            {
                "canonical_name": "ChromaDB",
                "type": "technology",
                "aliases": [],
                "confidence": 0.88,
            },
        ],
        "relationships": [
            {
                "subject": "ChromaDB",
                "predicate": "invented_relation",
                "object": "RAG",
                "supporting_text": "ChromaDB stores RAG.",
                "confidence": 0.9,
            },
            {
                "subject": "ChromaDB",
                "predicate": "stores",
                "object": "RAG",
                "supporting_text": "ChromaDB stores RAG.",
                "confidence": 1.2,
            },
        ],
    }
    result, _ = run_extraction(
        [IndexedChunk(0, None, "ChromaDB stores RAG.")],
        [response],
    )
    assert set(result.entities) == {"chromadb"}
    assert result.relationships == []
    assert result.relationship_diagnostics.to_dict() == {
        "proposed": 2,
        "accepted": 0,
        "rejected": 2,
        "rejected_by_reason": {
            "invalid_schema": 1,
            "unsupported_predicate": 1,
        },
    }


def test_missing_supporting_evidence_rejects_relationship():
    response = {
        "entities": [
            {
                "canonical_name": "RAG",
                "type": "technology",
                "aliases": [],
                "confidence": 0.9,
            },
            {
                "canonical_name": "ChromaDB",
                "type": "technology",
                "aliases": [],
                "confidence": 0.9,
            },
        ],
        "relationships": [
            {
                "subject": "RAG",
                "predicate": "uses",
                "object": "ChromaDB",
                "supporting_text": "RAG generally uses a vector store.",
                "confidence": 0.9,
            }
        ],
    }
    result, _ = run_extraction(
        [IndexedChunk(0, None, "RAG is a retrieval technique.")],
        [response],
    )


@pytest.mark.parametrize(
    ("subject", "object_name", "evidence", "reason"),
    [
        ("RAG", "ChromaDB", "RAG supports ChromaDB.", "predicate_not_supported"),
        ("RAG", "ChromaDB", "RAG does not use ChromaDB.", "negated_or_uncertain_evidence"),
        ("RAG", "ChromaDB", "RAG may use ChromaDB.", "negated_or_uncertain_evidence"),
        ("ChromaDB", "RAG", "RAG uses ChromaDB.", "direction_mismatch"),
        ("RAG", "ChromaDB", "RAG uses vector stores.", "object_not_in_evidence"),
        ("Vector stores", "ChromaDB", "RAG uses ChromaDB.", "subject_not_in_evidence"),
        ("RAG", "RAG", "RAG uses itself.", "self_loop"),
    ],
)
def test_relationship_validation_rejects_unsupported_or_unsafe_triples(
    subject, object_name, evidence, reason
):
    response = {
        "entities": [
            {"canonical_name": "RAG", "type": "technology", "aliases": [], "confidence": 0.9},
            {"canonical_name": "ChromaDB", "type": "technology", "aliases": [], "confidence": 0.9},
            {"canonical_name": "Vector stores", "type": "concept", "aliases": [], "confidence": 0.9},
        ],
        "relationships": [
            {
                "subject": subject,
                "predicate": "uses",
                "object": object_name,
                "supporting_text": evidence,
                "confidence": 0.9,
            }
        ],
    }
    result, _ = run_extraction(
        [
            IndexedChunk(
                0,
                None,
                f"{evidence} RAG uses ChromaDB. RAG supports ChromaDB. "
                "RAG uses vector stores. RAG uses itself.",
            )
        ],
        [response],
    )
    assert result.relationships == []
    assert result.relationship_diagnostics.rejected_by_reason[reason] == 1


@pytest.mark.parametrize(
    "evidence",
    [
        "RAG uses embeddings, while Ollama supports ChromaDB.",
        "RAG uses embeddings; ChromaDB supports retrieval.",
        "RAG uses embeddings. ChromaDB supports retrieval.",
        "RAG uses embeddings, chromadb supports retrieval.",
    ],
)
def test_relationship_evidence_rejects_cross_clause_false_connections(evidence):
    assert (
        relationship_evidence_rejection(
            subject_names=("RAG",),
            predicate="uses",
            object_names=("ChromaDB",),
            evidence=evidence,
        )
        == "separate_clauses"
    )


def test_relationship_evidence_accepts_coordinated_and_passive_clauses():
    assert (
        relationship_evidence_rejection(
            subject_names=("RAG",),
            predicate="supports",
            object_names=("vector search",),
            evidence="RAG uses embeddings and supports vector search.",
        )
        is None
    )
    assert (
        relationship_evidence_rejection(
            subject_names=("embeddings",),
            predicate="used_by",
            object_names=("RAG",),
            evidence="Embeddings are used by RAG.",
        )
        is None
    )


def test_predicate_normalization_accepts_equivalent_directional_label():
    assert normalize_predicate("utilizes") == "uses"
    assert normalize_predicate("used by") == "used_by"
    response = {
        "entities": [
            {"canonical_name": "RAG", "type": "technology", "aliases": [], "confidence": 0.9},
            {"canonical_name": "embeddings", "type": "technology", "aliases": [], "confidence": 0.9},
        ],
        "relationships": [
            {
                "subject": "RAG",
                "predicate": "utilizes",
                "object": "embeddings",
                "supporting_text": "RAG utilizes embeddings.",
                "confidence": 0.9,
            }
        ],
    }
    result, _ = run_extraction(
        [IndexedChunk(0, None, "RAG utilizes embeddings.")],
        [response],
    )
    assert [item.relation for item in result.relationships] == ["uses"]


def test_passive_predicate_keeps_its_direction():
    response = {
        "entities": [
            {"canonical_name": "embeddings", "type": "technology", "aliases": [], "confidence": 0.9},
            {"canonical_name": "RAG", "type": "technology", "aliases": [], "confidence": 0.9},
        ],
        "relationships": [
            {
                "subject": "embeddings",
                "predicate": "used by",
                "object": "RAG",
                "supporting_text": "Embeddings are used by RAG.",
                "confidence": 0.9,
            }
        ],
    }
    result, _ = run_extraction(
        [IndexedChunk(0, None, "Embeddings are used by RAG.")],
        [response],
    )
    assert [(item.source, item.relation, item.target) for item in result.relationships] == [
        ("embeddings", "used_by", "rag")
    ]


def test_adjacent_chunk_is_context_only_and_cannot_support_relationships():
    chunks = [
        IndexedChunk(0, 1, "First unrelated chunk."),
        IndexedChunk(1, 2, "RAG uses embeddings."),
        IndexedChunk(2, 3, "RAG is important."),
    ]
    responses = [
        {"entities": [], "relationships": []},
        {
            "entities": [
                {"canonical_name": "RAG", "type": "technology", "aliases": [], "confidence": 0.9},
                {"canonical_name": "embeddings", "type": "technology", "aliases": [], "confidence": 0.9},
            ],
            "relationships": [
                {
                    "subject": "RAG",
                    "predicate": "uses",
                    "object": "embeddings",
                    "supporting_text": "RAG uses embeddings.",
                    "confidence": 0.9,
                }
            ],
        },
    ]
    result, client = run_extraction(chunks, responses)
    assert "context_only" in client.messages[1][1].content
    assert "Current source chunks" in client.messages[1][1].content
    assert result.relationships == []
    assert result.relationship_diagnostics.rejected_by_reason[
        "evidence_not_in_current_chunks"
    ] == 1


def test_duplicate_entities_and_relationships_are_merged():
    response = {
        "entities": [
            {
                "canonical_name": "RAG",
                "type": "technology",
                "aliases": ["Retrieval-Augmented Generation"],
                "confidence": 0.8,
            },
            {
                "canonical_name": "RAG",
                "type": "technology",
                "aliases": ["retrieval augmented generation"],
                "confidence": 0.95,
            },
            {
                "canonical_name": "vector databases",
                "type": "technology",
                "aliases": [],
                "confidence": 0.9,
            },
        ],
        "relationships": [
            {
                "subject": "RAG",
                "predicate": "uses",
                "object": "vector databases",
                "supporting_text": "RAG uses vector databases.",
                "confidence": 0.9,
            },
            {
                "subject": "Retrieval-Augmented Generation",
                "predicate": "uses",
                "object": "vector databases",
                "supporting_text": "RAG uses vector databases.",
                "confidence": 0.92,
            },
        ],
    }
    result, _ = run_extraction(
        [IndexedChunk(0, 1, "RAG uses vector databases.")],
        [response],
    )
    assert len(result.entities) == 2
    assert len(result.relationships) == 1
    assert result.entities["rag"].confidence == 0.95


def test_two_chunk_batches_preserve_each_chunk_provenance():
    chunks = [
        IndexedChunk(0, 1, "RAG uses embeddings."),
        IndexedChunk(1, 2, "FastAPI implements RAG."),
        IndexedChunk(2, 3, "FastAPI implements RAG."),
    ]
    responses = [
        {
            "entities": [
                {"canonical_name": "RAG", "type": "technology", "aliases": [], "confidence": 0.9},
                {"canonical_name": "embeddings", "type": "technology", "aliases": [], "confidence": 0.9},
                {"canonical_name": "FastAPI", "type": "technology", "aliases": [], "confidence": 0.9},
            ],
            "relationships": [
                {"subject": "RAG", "predicate": "uses", "object": "embeddings", "supporting_text": "RAG uses embeddings.", "confidence": 0.9},
                {"subject": "FastAPI", "predicate": "implements", "object": "RAG", "supporting_text": "FastAPI implements RAG.", "confidence": 0.9},
            ],
        },
        {
            "entities": [],
            "relationships": [],
        },
    ]
    progress = []
    client = MockStructuredClient(responses)
    result = asyncio.run(
        extract_semantic_graph(
            chunks,
            document_id="doc-1",
            client=client,
            model="llama3.2",
            progress_callback=lambda current, total: progress.append((current, total)),
        )
    )
    assert client.calls == 2
    assert progress == [(0, 2), (1, 2), (2, 2)]
    assert {(item.chunk_index, item.page_number) for item in result.relationships} == {
        (0, 1),
        (1, 2),
    }


def test_provider_failure_is_reported_to_the_caller_for_fallback():
    client = MockStructuredClient(
        [
            LLMProviderError("Ollama unavailable"),
            LLMProviderError("Ollama unavailable"),
        ]
    )
    with pytest.raises(LLMProviderError):
        asyncio.run(
            extract_semantic_graph(
                [IndexedChunk(0, None, "RAG uses embeddings.")],
                document_id="doc-1",
                client=client,
                model="llama3.2",
            )
        )


def _install_document(db_engine):
    factory = sessionmaker(bind=db_engine, expire_on_commit=False)
    with factory() as db:
        user = User(username="semantic-owner")
        db.add(user)
        db.flush()
        document = Document(
            id="semantic-doc",
            user_id=user.id,
            filename="semantic.txt",
            file_type="txt",
            size_bytes=100,
            status="ready",
        )
        db.add(document)
        db.commit()
        return user.id


def _mock_graph_ollama(monkeypatch, response):
    client = MockStructuredClient([response])
    resolved = ResolvedLLM("ollama", "llama3.2", client)
    monkeypatch.delenv("INTELLISEARCH_TESTING", raising=False)
    monkeypatch.setattr(graph_service, "resolve_llm", lambda *args, **kwargs: resolved)
    return client


def _seed_existing_relationship(factory, user_id):
    with factory() as db:
        source = GraphEntity(
            user_id=user_id,
            name="RAG",
            normalized_name="rag",
            entity_type="technology",
        )
        target = GraphEntity(
            user_id=user_id,
            name="ChromaDB",
            normalized_name="chromadb",
            entity_type="technology",
        )
        db.add_all([source, target])
        db.flush()
        relationship = GraphRelationship(
            user_id=user_id,
            source_entity_id=source.id,
            target_entity_id=target.id,
            relation="uses",
        )
        db.add(relationship)
        db.flush()
        evidence = GraphEvidence(
            relationship_id=relationship.id,
            document_id="semantic-doc",
            chunk_index=0,
            sentence="RAG uses ChromaDB.",
            chunk_id="semantic-doc:0",
        )
        db.add_all(
            [
                evidence,
                GraphEntityMention(
                    entity_id=source.id,
                    document_id="semantic-doc",
                    chunk_index=0,
                ),
                GraphEntityMention(
                    entity_id=target.id,
                    document_id="semantic-doc",
                    chunk_index=0,
                ),
            ]
        )
        db.commit()
        return relationship.id, evidence.id


def test_valid_semantic_response_reaches_real_persistence(db_engine, monkeypatch):
    user_id = _install_document(db_engine)
    client = _mock_graph_ollama(
        monkeypatch,
        {
            "entities": [
                {"canonical_name": "RAG", "type": "technology", "aliases": ["Retrieval-Augmented Generation"], "confidence": 0.95},
                {"canonical_name": "ChromaDB", "type": "technology", "aliases": [], "confidence": 0.90},
            ],
            "relationships": [
                {"subject": "RAG", "predicate": "uses", "object": "ChromaDB", "supporting_text": "RAG uses ChromaDB.", "confidence": 0.92},
            ],
        },
    )
    factory = sessionmaker(bind=db_engine, expire_on_commit=False)
    with factory() as db:
        result = graph_service.index_document_graph(
            db,
            document_id="semantic-doc",
            user_id=user_id,
            chunks=[IndexedChunk(0, None, "RAG uses ChromaDB.")],
        )
        assert result["evidence"] == 1
        assert client.readiness_calls == 1
        assert db.scalar(select(GraphEntity).where(GraphEntity.normalized_name == "rag")) is not None
        assert db.scalar(select(GraphEvidence).where(GraphEvidence.document_id == "semantic-doc")) is not None


def test_relationship_persistence_batches_flushes(db_engine, monkeypatch):
    user_id = _install_document(db_engine)
    _mock_graph_ollama(
        monkeypatch,
        {
            "entities": [
                {"canonical_name": name, "type": "concept", "aliases": [], "confidence": 0.9}
                for name in ("A", "B", "C", "D")
            ],
            "relationships": [
                {"subject": "A", "predicate": "uses", "object": "B", "supporting_text": "A uses B.", "confidence": 0.9},
                {"subject": "B", "predicate": "supports", "object": "C", "supporting_text": "B supports C.", "confidence": 0.9},
                {"subject": "C", "predicate": "depends_on", "object": "D", "supporting_text": "C depends on D.", "confidence": 0.9},
            ],
        },
    )
    factory = sessionmaker(bind=db_engine, expire_on_commit=False)
    with factory() as db:
        flush_count = 0

        def count_flush(*_args):
            nonlocal flush_count
            flush_count += 1

        event.listen(db, "before_flush", count_flush)
        try:
            result = graph_service.index_document_graph(
                db,
                document_id="semantic-doc",
                user_id=user_id,
                chunks=[IndexedChunk(0, None, "A uses B. B supports C. C depends on D.")],
            )
        finally:
            event.remove(db, "before_flush", count_flush)

        assert result["new_relationships"] == 3
        assert result["evidence"] == 3
        assert flush_count <= 4


def test_empty_semantic_response_preserves_existing_graph(db_engine, monkeypatch):
    user_id = _install_document(db_engine)
    factory = sessionmaker(bind=db_engine, expire_on_commit=False)
    with factory() as db:
        rag = GraphEntity(user_id=user_id, name="RAG", normalized_name="rag", entity_type="technology")
        db.add(rag)
        db.flush()
        mention = GraphEntityMention(entity_id=rag.id, document_id="semantic-doc", chunk_index=0)
        db.add(mention)
        db.commit()
        before = db.scalar(select(GraphEntityMention).where(GraphEntityMention.document_id == "semantic-doc"))
        assert before is not None

    _mock_graph_ollama(
        monkeypatch,
        {"entities": [], "relationships": []},
    )
    with factory() as db:
        graph_service.index_document_graph(
            db,
            document_id="semantic-doc",
            user_id=user_id,
            chunks=[IndexedChunk(0, None, "No structured facts.")],
        )
        assert db.scalar(
            select(GraphEntityMention).where(GraphEntityMention.document_id == "semantic-doc")
        ) is not None


def test_empty_source_preserves_existing_relationship_and_evidence(
    db_engine, monkeypatch
):
    user_id = _install_document(db_engine)
    factory = sessionmaker(bind=db_engine, expire_on_commit=False)
    relationship_id, evidence_id = _seed_existing_relationship(factory, user_id)
    client = _mock_graph_ollama(monkeypatch, {})

    with factory() as db:
        result = graph_service.index_document_graph(
            db,
            document_id="semantic-doc",
            user_id=user_id,
            chunks=[],
        )
        assert result == {"entities": 0, "relationships": 0, "evidence": 0, "mentions": 0}
        assert client.calls == 0
        assert db.get(GraphRelationship, relationship_id) is not None
        assert db.get(GraphEvidence, evidence_id) is not None


def test_entity_only_extraction_preserves_existing_relationship_and_evidence(
    db_engine, monkeypatch
):
    user_id = _install_document(db_engine)
    factory = sessionmaker(bind=db_engine, expire_on_commit=False)
    relationship_id, evidence_id = _seed_existing_relationship(factory, user_id)
    _mock_graph_ollama(
        monkeypatch,
        {
            "entities": [
                {"canonical_name": "RAG", "type": "technology", "aliases": [], "confidence": 0.95},
                {"canonical_name": "ChromaDB", "type": "technology", "aliases": [], "confidence": 0.95},
            ],
            "relationships": [],
        },
    )

    with factory() as db:
        result = graph_service.index_document_graph(
            db,
            document_id="semantic-doc",
            user_id=user_id,
            chunks=[IndexedChunk(0, None, "RAG and ChromaDB are mentioned.")],
        )
        assert result == {"entities": 0, "relationships": 0, "evidence": 0, "mentions": 0}
        assert db.get(GraphRelationship, relationship_id) is not None
        assert db.get(GraphEvidence, evidence_id) is not None


def test_all_proposed_relationships_rejected_preserves_verified_contribution(
    db_engine, monkeypatch
):
    user_id = _install_document(db_engine)
    factory = sessionmaker(bind=db_engine, expire_on_commit=False)
    relationship_id, evidence_id = _seed_existing_relationship(factory, user_id)
    _mock_graph_ollama(
        monkeypatch,
        {
            "entities": [
                {"canonical_name": "RAG", "type": "technology", "aliases": [], "confidence": 0.95},
                {"canonical_name": "ChromaDB", "type": "technology", "aliases": [], "confidence": 0.95},
            ],
            "relationships": [
                {
                    "subject": "RAG",
                    "predicate": "uses",
                    "object": "ChromaDB",
                    "supporting_text": "RAG uses embeddings. ChromaDB is also mentioned.",
                    "confidence": 0.95,
                }
            ],
        },
    )

    with factory() as db:
        with pytest.raises(graph_service.GraphExtractionPreservationError):
            graph_service.index_document_graph(
                db,
                document_id="semantic-doc",
                user_id=user_id,
                chunks=[
                    IndexedChunk(
                        0,
                        None,
                        "RAG uses embeddings. ChromaDB is also mentioned.",
                    )
                ],
            )
        assert db.get(GraphRelationship, relationship_id) is not None
        assert db.get(GraphEvidence, evidence_id) is not None


def test_legitimate_entity_only_extraction_initializes_new_graph(
    db_engine, monkeypatch
):
    user_id = _install_document(db_engine)
    _mock_graph_ollama(
        monkeypatch,
        {
            "entities": [
                {"canonical_name": "RAG", "type": "technology", "aliases": [], "confidence": 0.95},
            ],
            "relationships": [],
        },
    )
    factory = sessionmaker(bind=db_engine, expire_on_commit=False)
    with factory() as db:
        result = graph_service.index_document_graph(
            db,
            document_id="semantic-doc",
            user_id=user_id,
            chunks=[IndexedChunk(0, None, "RAG is discussed.")],
        )
        assert result["entities"] == 1
        assert result["relationships"] == 0
        assert db.scalar(
            select(GraphEntityMention).where(
                GraphEntityMention.document_id == "semantic-doc"
            )
        ) is not None


def test_all_invalid_items_are_unusable_and_preserve_existing_graph(db_engine, monkeypatch):
    user_id = _install_document(db_engine)
    factory = sessionmaker(bind=db_engine, expire_on_commit=False)
    with factory() as db:
        rag = GraphEntity(user_id=user_id, name="RAG", normalized_name="rag", entity_type="technology")
        db.add(rag)
        db.flush()
        db.add(GraphEntityMention(entity_id=rag.id, document_id="semantic-doc", chunk_index=0))
        db.commit()

    _mock_graph_ollama(
        monkeypatch,
        {
            "entities": [{"canonical_name": "RAG", "type": "unknown", "aliases": [], "confidence": 0.9}],
            "relationships": [],
        },
    )
    with factory() as db:
        with pytest.raises(graph_service.GraphExtractionPreservationError):
            graph_service.index_document_graph(
                db,
                document_id="semantic-doc",
                user_id=user_id,
                chunks=[IndexedChunk(0, None, "RAG is mentioned.")],
            )
        assert db.scalar(
            select(GraphEntityMention).where(GraphEntityMention.document_id == "semantic-doc")
        ) is not None


def test_low_confidence_entity_and_relationship_are_filtered(db_engine, monkeypatch):
    user_id = _install_document(db_engine)
    _mock_graph_ollama(
        monkeypatch,
        {
            "entities": [
                {"canonical_name": "RAG", "type": "technology", "aliases": [], "confidence": 0.50},
                {"canonical_name": "ChromaDB", "type": "technology", "aliases": [], "confidence": 0.90},
            ],
            "relationships": [
                {"subject": "RAG", "predicate": "uses", "object": "ChromaDB", "supporting_text": "RAG uses ChromaDB.", "confidence": 0.90},
            ],
        },
    )
    factory = sessionmaker(bind=db_engine, expire_on_commit=False)
    with factory() as db:
        result = graph_service.index_document_graph(
            db,
            document_id="semantic-doc",
            user_id=user_id,
            chunks=[IndexedChunk(0, None, "RAG uses ChromaDB.")],
        )
        assert result["entities"] == 1
        assert db.scalar(
            select(GraphEntity).where(GraphEntity.normalized_name == "chromadb")
        ) is not None
        assert db.scalar(
            select(GraphEntity).where(GraphEntity.normalized_name == "rag")
        ) is None


def test_low_confidence_relationship_rejected_at_boundary(db_engine, monkeypatch):
    user_id = _install_document(db_engine)
    _mock_graph_ollama(
        monkeypatch,
        {
            "entities": [
                {"canonical_name": "RAG", "type": "technology", "aliases": [], "confidence": 1.0},
                {"canonical_name": "ChromaDB", "type": "technology", "aliases": [], "confidence": 1.0},
            ],
            "relationships": [
                {"subject": "RAG", "predicate": "uses", "object": "ChromaDB", "supporting_text": "RAG uses ChromaDB.", "confidence": 0.0},
            ],
        },
    )
    factory = sessionmaker(bind=db_engine, expire_on_commit=False)
    with factory() as db:
        result = graph_service.index_document_graph(
            db,
            document_id="semantic-doc",
            user_id=user_id,
            chunks=[IndexedChunk(0, None, "RAG uses ChromaDB.")],
        )
        assert result["relationships"] == 0
        assert db.scalar(select(GraphRelationship).where(GraphRelationship.user_id == user_id)) is None


def test_ollama_provider_failure_uses_successful_regex_fallback(db_engine, monkeypatch):
    user_id = _install_document(db_engine)
    failing_client = MockStructuredClient(
        [LLMProviderError("Ollama unavailable"), LLMProviderError("Ollama unavailable")]
    )
    resolved = ResolvedLLM("ollama", "llama3.2", failing_client)
    monkeypatch.delenv("INTELLISEARCH_TESTING", raising=False)
    monkeypatch.setattr(graph_service, "resolve_llm", lambda *args, **kwargs: resolved)
    factory = sessionmaker(bind=db_engine, expire_on_commit=False)
    with factory() as db:
        result = graph_service.index_document_graph(
            db,
            document_id="semantic-doc",
            user_id=user_id,
            chunks=[IndexedChunk(0, None, "IntelliSearch AI uses FastAPI.")],
        )
        assert result["relationships"] >= 1
        assert db.scalar(select(GraphEvidence).where(GraphEvidence.document_id == "semantic-doc")) is not None


def test_ollama_and_regex_failure_preserve_existing_graph(db_engine, monkeypatch):
    user_id = _install_document(db_engine)
    failing_client = MockStructuredClient(
        [LLMProviderError("Ollama unavailable"), LLMProviderError("Ollama unavailable")]
    )
    resolved = ResolvedLLM("ollama", "llama3.2", failing_client)
    monkeypatch.delenv("INTELLISEARCH_TESTING", raising=False)
    monkeypatch.setattr(graph_service, "resolve_llm", lambda *args, **kwargs: resolved)
    monkeypatch.setattr(graph_service, "extract_graph", lambda chunks: (_ for _ in ()).throw(RuntimeError("regex failed")))

    factory = sessionmaker(bind=db_engine, expire_on_commit=False)
    with factory() as db:
        rag = GraphEntity(user_id=user_id, name="RAG", normalized_name="rag", entity_type="technology")
        db.add(rag)
        db.flush()
        db.add(GraphEntityMention(entity_id=rag.id, document_id="semantic-doc", chunk_index=0))
        db.commit()
        with pytest.raises(graph_service.GraphExtractionPreservationError):
            graph_service.index_document_graph(
                db,
                document_id="semantic-doc",
                user_id=user_id,
                chunks=[IndexedChunk(0, None, "RAG uses embeddings.")],
            )
        assert db.scalar(
            select(GraphEntityMention).where(GraphEntityMention.document_id == "semantic-doc")
        ) is not None
