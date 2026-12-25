from sqlalchemy import delete, select
from sqlalchemy.orm import sessionmaker

from app.core.config import Settings, get_settings
from app.models.document import Document
from app.models.graph import (
    GraphEntity,
    GraphEntityMention,
    GraphEvidence,
    GraphRelationship,
)
from app.services import graph_rag_service
from app.services.vector_store import VectorSearchResult
from tests.test_chat_api import (
    FakeLLMClient,
    create_conversation,
    get_messages,
    parse_sse,
    use_fake_llm,
)
from tests.test_documents_api import upload


def _done_message(response):
    events = parse_sse(response.text)
    assert events[-1][0] == "done", response.text
    return events[-1][1]["message"]


def _upload_sources(client):
    first = upload(
        client,
        "vector-first.txt",
        b"RAG uses ChromaDB.",
        "text/plain",
    )
    second = upload(
        client,
        "graph-second.txt",
        b"RAG uses ChromaDB for local vector retrieval.",
        "text/plain",
    )
    assert first.status_code == 201, first.text
    assert second.status_code == 201, second.text
    return first.json()["id"], second.json()["id"]


def _seed_shared_graph(db_engine, document_ids):
    factory = sessionmaker(bind=db_engine, expire_on_commit=False)
    with factory() as db:
        first_doc = db.get(Document, document_ids[0])
        assert first_doc is not None
        user_id = first_doc.user_id
        rag = db.scalar(
            select(GraphEntity).where(
                GraphEntity.user_id == user_id,
                GraphEntity.normalized_name == "rag",
            )
        )
        if rag is None:
            rag = GraphEntity(
                user_id=user_id,
                name="RAG",
                normalized_name="rag",
                entity_type="technology",
            )
            db.add(rag)
            db.flush()
        chroma = db.scalar(
            select(GraphEntity).where(
                GraphEntity.user_id == user_id,
                GraphEntity.normalized_name == "chromadb",
            )
        )
        if chroma is None:
            chroma = GraphEntity(
                user_id=user_id,
                name="ChromaDB",
                normalized_name="chromadb",
                entity_type="technology",
            )
            db.add(chroma)
            db.flush()

        relationship = db.scalar(
            select(GraphRelationship).where(
                GraphRelationship.user_id == user_id,
                GraphRelationship.source_entity_id == rag.id,
                GraphRelationship.target_entity_id == chroma.id,
                GraphRelationship.relation == "uses",
            )
        )
        if relationship is None:
            relationship = GraphRelationship(
                user_id=user_id,
                source_entity_id=rag.id,
                target_entity_id=chroma.id,
                relation="uses",
            )
            db.add(relationship)
            db.flush()

        for document_id in document_ids:
            mention = db.scalar(
                select(GraphEntityMention).where(
                    GraphEntityMention.entity_id == rag.id,
                    GraphEntityMention.document_id == document_id,
                    GraphEntityMention.chunk_index == 0,
                )
            )
            if mention is None:
                db.add(
                    GraphEntityMention(
                        entity_id=rag.id,
                        document_id=document_id,
                        chunk_index=0,
                    )
                )
            evidence = db.scalar(
                select(GraphEvidence).where(
                    GraphEvidence.relationship_id == relationship.id,
                    GraphEvidence.document_id == document_id,
                    GraphEvidence.chunk_index == 0,
                    GraphEvidence.sentence == "RAG uses ChromaDB.",
                )
            )
            if evidence is None:
                db.add(
                    GraphEvidence(
                        relationship_id=relationship.id,
                        document_id=document_id,
                        chunk_index=0,
                        sentence="RAG uses ChromaDB.",
                        chunk_id=f"{document_id}:0",
                    )
                )
        db.execute(
            delete(GraphEvidence).where(
                GraphEvidence.relationship_id == relationship.id,
                GraphEvidence.document_id == document_ids[0],
            )
        )
        db.commit()


def _limit_vector_search_to_first_doc(fake_vector_store, document_id):
    def query(_query_embedding, *, top_k, user_id, document_ids=None):
        if document_ids is not None and document_id not in document_ids:
            return []
        chunk_id = f"{document_id}:0"
        record = fake_vector_store.chunks[chunk_id]
        return [
            VectorSearchResult(
                chunk_id=chunk_id,
                content=record["document"],
                metadata=dict(record["metadata"]),
                distance=0.05,
                similarity=0.95,
            )
        ]

    fake_vector_store.query = query


def test_graph_rag_is_disabled_by_default():
    assert Settings().graph_rag_enabled is False


def test_documents_chat_and_regeneration_use_verified_graph_sources(
    client, db_engine, fake_vector_store, monkeypatch
):
    document_ids = _upload_sources(client)
    _seed_shared_graph(db_engine, document_ids)
    _limit_vector_search_to_first_doc(fake_vector_store, document_ids[0])
    monkeypatch.setattr(get_settings(), "graph_rag_enabled", False)
    vector_only_llm = FakeLLMClient(("Vector-only answer [1].",))
    use_fake_llm(monkeypatch, vector_only_llm, provider="ollama")
    vector_only_conversation_id = create_conversation(client)
    vector_only_response = client.post(
        f"/api/conversations/{vector_only_conversation_id}/chat",
        json={
            "content": "How does RAG use a vector store?",
            "provider": "ollama",
            "model": "llama3.2",
            "mode": "documents",
            "top_k": 1,
        },
    )
    assert vector_only_response.status_code == 200, vector_only_response.text
    vector_only_message = _done_message(vector_only_response)
    assert [
        citation["document_id"] for citation in vector_only_message["citations"]
    ] == [document_ids[0]]
    assert len(vector_only_llm.calls) == 1

    monkeypatch.setattr(get_settings(), "graph_rag_enabled", True)
    retrieved_graph_chunks = []
    original_graph_retrieval = graph_rag_service.retrieve_graph_chunks

    def capture_graph_chunks(*args, **kwargs):
        chunks = original_graph_retrieval(*args, **kwargs)
        retrieved_graph_chunks.extend(chunks)
        return chunks

    monkeypatch.setattr(
        graph_rag_service, "retrieve_graph_chunks", capture_graph_chunks
    )
    fake = FakeLLMClient(
        (
            "RAG uses ChromaDB [",
            "1] and the second document confirms it [2]. This marker is not a source [",
            "99]. This incomplete marker is invalid [123",
        )
    )
    use_fake_llm(monkeypatch, fake, provider="ollama")
    conversation_id = create_conversation(client)

    response = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={
            "content": "How does RAG use a vector store?",
            "provider": "ollama",
            "model": "llama3.2",
            "mode": "documents",
            "top_k": 1,
        },
    )

    assert response.status_code == 200, response.text
    message = _done_message(response)
    assert "[99]" not in message["content"]
    assert "[123" not in message["content"]
    assert [chunk.document_id for chunk in retrieved_graph_chunks] == [document_ids[1]]
    assert [citation["document_id"] for citation in message["citations"]] == list(
        document_ids
    )
    assert [citation["id"] for citation in message["citations"]] == [1, 2]
    assert len({citation["chunk_index"] for citation in message["citations"]}) == 1
    assert len(fake.calls) == 1
    prompt = fake.calls[0]["messages"][0].content
    assert "[1] vector-first.txt" in prompt
    assert "[2] graph-second.txt" in prompt
    assert "RAG uses ChromaDB for local vector retrieval." in prompt
    assert all(document_id not in prompt for document_id in document_ids)

    fake.chunks = ["Regenerated from both excerpts [1] [2]."]
    regenerated = client.post(
        f"/api/conversations/{conversation_id}/regenerate",
        json={
            "provider": "ollama",
            "model": "llama3.2",
            "mode": "documents",
            "top_k": 1,
        },
    )
    assert regenerated.status_code == 200, regenerated.text
    replacement = _done_message(regenerated)
    assert replacement["content"] == "Regenerated from both excerpts [1] [2]."
    assert [citation["document_id"] for citation in replacement["citations"]] == list(
        document_ids
    )
    assert len(fake.calls) == 2
    assert get_messages(client, conversation_id)[-1]["citations"] == replacement["citations"]


def test_graph_rag_disabled_uses_vector_context_without_graph_lookup(
    client, monkeypatch, fake_vector_store
):
    first_id, _ = _upload_sources(client)
    _limit_vector_search_to_first_doc(fake_vector_store, first_id)
    monkeypatch.setattr(get_settings(), "graph_rag_enabled", False)
    monkeypatch.setattr(
        graph_rag_service,
        "retrieve_graph_chunks",
        lambda **_kwargs: (_ for _ in ()).throw(AssertionError("graph lookup called")),
    )
    fake = FakeLLMClient(("Vector-only answer [1].",))
    use_fake_llm(monkeypatch, fake, provider="ollama")
    conversation_id = create_conversation(client)

    response = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={
            "content": "What does RAG use?",
            "provider": "ollama",
            "model": "llama3.2",
            "mode": "documents",
        },
    )

    assert response.status_code == 200, response.text
    message = _done_message(response)
    assert [citation["document_id"] for citation in message["citations"]] == [first_id]
    assert len(fake.calls) == 1


def test_graph_retrieval_failure_falls_back_to_vector_rag(
    client, monkeypatch, fake_vector_store
):
    first_id, _ = _upload_sources(client)
    _limit_vector_search_to_first_doc(fake_vector_store, first_id)
    monkeypatch.setattr(get_settings(), "graph_rag_enabled", True)

    def fail_graph_lookup(*_args, **_kwargs):
        raise graph_rag_service.GraphRAGError("synthetic graph query failure")

    monkeypatch.setattr(
        graph_rag_service,
        "retrieve_graph_chunks",
        fail_graph_lookup,
    )
    fake = FakeLLMClient(("Vector fallback answer [1].",))
    use_fake_llm(monkeypatch, fake, provider="ollama")
    conversation_id = create_conversation(client)

    response = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={
            "content": "What does RAG use?",
            "provider": "ollama",
            "model": "llama3.2",
            "mode": "documents",
        },
    )

    assert response.status_code == 200, response.text
    message = _done_message(response)
    assert [citation["document_id"] for citation in message["citations"]] == [first_id]
    assert len(fake.calls) == 1
