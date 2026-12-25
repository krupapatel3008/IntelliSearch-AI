from __future__ import annotations

from copy import deepcopy
from datetime import timedelta
from threading import Event, Thread

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, func, select
from sqlalchemy.orm import sessionmaker

from app.core.config import get_settings
from app.database.base import Base, utcnow
from app.database.session import get_db, get_session_factory
from app.main import app
from app.models.document import Document
from app.models.graph import (
    GraphEntity,
    GraphEntityMention,
    GraphEvidence,
    GraphRelationship,
)
from app.models.user import User
from app.services import document_service, graph_rebuild_service, graph_service
from app.services.document_processing import IndexedChunk
from app.services.email_service import get_email_sender
from app.services.embedding_service import get_embedding_service
from app.services.graph_service import extract_graph
from app.services.vector_store import get_vector_store
from tests.conftest import (
    FakeEmbedder,
    FakeVectorStore,
    register_and_verify,
)
from tests.test_documents_api import upload


def test_extract_graph_entities_relationships_and_exact_evidence():
    chunks = [
        IndexedChunk(
            0,
            1,
            "IntelliSearch AI uses FastAPI and ChromaDB. "
            "Ollama powers local Llama responses. "
            "Project Atlas was launched in 2025 by Civic Labs.",
        )
    ]
    result = extract_graph(chunks)
    entities = {entity.name: entity for entity in result.entities.values()}
    assert {
        "IntelliSearch AI",
        "FastAPI",
        "ChromaDB",
        "Ollama",
        "Llama",
        "Project Atlas",
        "Civic Labs",
    } <= set(entities)
    assert entities["IntelliSearch AI"].entity_type == "technology"
    assert entities["ChromaDB"].entity_type == "technology"
    assert entities["Civic Labs"].entity_type == "organization"
    assert entities["Project Atlas"].entity_type == "concept"

    edges = {
        (relationship.source, relationship.target, relationship.relation)
        for relationship in result.relationships
    }
    assert edges == {
        ("intellisearch ai", "fastapi", "uses"),
        ("intellisearch ai", "chromadb", "uses"),
        ("ollama", "llama", "powers"),
    }
    uses = next(
        relationship
        for relationship in result.relationships
        if relationship.source == "intellisearch ai"
    )
    assert uses.sentence == "IntelliSearch AI uses FastAPI and ChromaDB."
    assert uses.chunk_index == 0
    assert uses.page_number == 1

def test_extract_graph_handles_multiple_objects_in_relationship_list():
    result = extract_graph(
        [
            IndexedChunk(
                0,
                1,
                "IntelliSearch AI uses FastAPI, ChromaDB, and Ollama.",
            )
        ]
    )

    edges = {
        (relationship.source, relationship.target, relationship.relation)
        for relationship in result.relationships
    }

    assert edges == {
        ("intellisearch ai", "fastapi", "uses"),
        ("intellisearch ai", "chromadb", "uses"),
        ("intellisearch ai", "ollama", "uses"),
    }

    assert all(
        relationship.sentence
        == "IntelliSearch AI uses FastAPI, ChromaDB, and Ollama."
        for relationship in result.relationships
    )
    assert all(relationship.chunk_index == 0 for relationship in result.relationships)
    assert all(relationship.page_number == 1 for relationship in result.relationships)


def test_extract_graph_filters_generic_headings_but_preserves_concepts():
    result = extract_graph(
        [
            IndexedChunk(
                0,
                1,
                "The course covers Big Data, Privacy, Security, GANs, and VAEs. "
                "Detailed Study Notes include BIG DATA ANALYTICS. "
                "Students ask How, What, and Question.",
            )
        ]
    )

    names = {entity.name.casefold() for entity in result.entities.values()}

    assert {
        "big data",
        "privacy",
        "security",
        "gans",
        "vaes",
    } <= names

    assert "detailed study notes" not in names
    assert "big data analytics" not in names
    assert "how" not in names
    assert "what" not in names
    assert "question" not in names

def test_extract_graph_does_not_fabricate_unclear_relationships():
    result = extract_graph(
        [
            IndexedChunk(
                0,
                2,
                "Project Atlas was launched in 2025 by Civic Labs.",
            )
        ]
    )
    names = {entity.name for entity in result.entities.values()}
    assert {"Project Atlas", "Civic Labs"} <= names


def test_extract_graph_preserves_passive_relationship_direction():
    result = extract_graph(
        [IndexedChunk(0, 1, "FastAPI is used by RAG.")]
    )

    assert [
        (relationship.source, relationship.relation, relationship.target)
        for relationship in result.relationships
    ] == [("fastapi", "used_by", "rag")]


def test_extract_graph_normalizes_equivalent_predicate_labels():
    result = extract_graph(
        [IndexedChunk(0, 1, "RAG utilizes embeddings.")]
    )

    assert [
        (relationship.source, relationship.relation, relationship.target)
        for relationship in result.relationships
    ] == [("rag", "uses", "embeddings")]


def test_extract_graph_connects_rag_concepts_only_with_evidence():
    result = extract_graph(
        [
            IndexedChunk(
                0,
                1,
                "RAG uses embeddings, vector databases, document chunking, "
                "retrieval, and semantic search. "
                "Vector databases store embeddings. "
                "The vector database is central to this pipeline.\n\n"
                "It enables semantic search. "
                "LLMs and semantic search are mentioned together.",
            )
        ]
    )

    names = {entity.name for entity in result.entities.values()}
    assert {
        "RAG",
        "Embeddings",
        "Vector database",
        "Document chunking",
        "Retrieval",
        "Semantic search",
        "LLM",
    } <= names

    edges = {
        (
            result.entities[relationship.source].name,
            result.entities[relationship.target].name,
            relationship.relation,
        ): relationship
        for relationship in result.relationships
    }
    assert ("RAG", "Embeddings", "uses") in edges
    assert ("RAG", "Vector database", "uses") in edges
    assert ("Vector database", "Embeddings", "stores") in edges
    assert ("Vector database", "Semantic search", "enables") in edges
    assert ("LLM", "Semantic search", "related to") not in edges

    cross_sentence = edges[("Vector database", "Semantic search", "enables")]
    assert (
        "The vector database is central to this pipeline."
        in cross_sentence.sentence
    )
    assert "It enables semantic search." in cross_sentence.sentence
    assert cross_sentence.chunk_index == 0
    assert cross_sentence.page_number == 1


def test_rag_concept_relationships_persist_and_return_with_evidence(client):
    content = (
        b"RAG uses embeddings, vector databases, document chunking, "
        b"retrieval, and semantic search. "
        b"Vector databases store embeddings. "
        b"The vector database is central to this pipeline.\n\n"
        b"It enables semantic search. "
        b"LLMs and semantic search are mentioned together."
    )
    response = upload(client, "rag-notes.txt", content, "text/plain")
    assert response.status_code == 201, response.text
    document_id = response.json()["id"]

    graph_response = client.get(
        "/api/graph",
        params={"document_id": document_id},
    )
    assert graph_response.status_code == 200, graph_response.text
    body = graph_response.json()
    node_name_by_id = {node["id"]: node["name"] for node in body["nodes"]}
    edges = {
        (
            node_name_by_id[edge["source"]],
            node_name_by_id[edge["target"]],
            edge["relation"],
        ): edge
        for edge in body["edges"]
    }

    for relation in (
        ("RAG", "Embeddings", "uses"),
        ("Vector database", "Embeddings", "stores"),
        ("Vector database", "Semantic search", "enables"),
    ):
        assert relation in edges
        evidence = edges[relation]["evidence"][0]
        assert evidence["document_id"] == document_id
        assert evidence["document_name"] == "rag-notes.txt"
        assert evidence["sentence"]

    evidence = edges[("Vector database", "Semantic search", "enables")][
        "evidence"
    ][0]
    assert (
        "The vector database is central to this pipeline."
        in evidence["sentence"]
    )
    assert "It enables semantic search." in evidence["sentence"]
    assert body["stats"]["relationship_count"] == len(body["edges"])


def test_graph_api_limits_materialized_evidence_without_dropping_relationships(
    client, monkeypatch
):
    settings = get_settings()
    monkeypatch.setattr(settings, "graph_max_evidence_per_relationship", 1)

    document_ids = []
    for index in range(3):
        response = upload(
            client,
            f"evidence-{index}.txt",
            b"RAG uses embeddings." + (b" " * index),
            "text/plain",
        )
        assert response.status_code == 201, response.text
        document_ids.append(response.json()["id"])

    response = client.get("/api/graph")
    assert response.status_code == 200, response.text
    body = response.json()

    assert body["stats"]["relationship_count"] == 1
    assert len(body["edges"]) == 1
    assert body["edges"][0]["evidence_count"] == 3
    assert len(body["edges"][0]["evidence"]) == 1
    assert body["stats"]["document_count"] == 3
    assert {node["name"] for node in body["nodes"]} == {"RAG", "Embeddings"}


def test_extract_graph_handles_insufficient_information():
    no_entities = extract_graph(
        [IndexedChunk(0, None, "hello there, just a simple lowercase note.")]
    )
    assert no_entities.entities == {}
    assert no_entities.relationships == []

    single_entity = extract_graph(
        [IndexedChunk(0, None, "ChromaDB is useful for vector storage.")]
    )
    assert set(entity.name for entity in single_entity.entities.values()) == {
        "ChromaDB"
    }
    assert single_entity.relationships == []


def test_extract_graph_deduplicates_entities_and_tracks_pages():
    result = extract_graph(
        [
            IndexedChunk(0, 1, "FastAPI uses Pydantic."),
            IndexedChunk(1, 2, "FastAPI uses ChromaDB."),
        ]
    )
    assert list(result.entities).count("fastapi") == 1
    assert result.mentions["fastapi"] == {0: 1, 1: 2}
    edges = {
        (relationship.source, relationship.target, relationship.relation)
        for relationship in result.relationships
    }
    assert edges == {
        ("fastapi", "pydantic", "uses"),
        ("fastapi", "chromadb", "uses"),
    }


def test_graph_api_returns_nodes_edges_evidence_and_stats(client):
    content = (
        b"IntelliSearch AI uses FastAPI. "
        b"IntelliSearch AI uses ChromaDB. "
        b"FastAPI supports Python."
    )
    response = upload(
        client,
        "knowledge.txt",
        content,
        "text/plain",
        {"chunk_size": "200", "chunk_overlap": "0"},
    )
    assert response.status_code == 201, response.text
    document_id = response.json()["id"]
    assert client.get(f"/api/documents/{document_id}").json()["status"] == "ready"

    graph = client.get("/api/graph")
    assert graph.status_code == 200, graph.text
    body = graph.json()
    assert body["stats"] == {
        "entity_count": 4,
        "relationship_count": 3,
        "document_count": 1,
    }
    nodes = {node["name"]: node for node in body["nodes"]}
    assert set(nodes) == {"IntelliSearch AI", "FastAPI", "ChromaDB", "Python"}
    assert nodes["IntelliSearch AI"]["entity_type"] == "technology"
    assert all(node["document_ids"] == [document_id] for node in body["nodes"])
    assert all(node["document_count"] == 1 for node in body["nodes"])
    assert all(node["mention_count"] >= 1 for node in body["nodes"])

    node_id_by_name = {name: node["id"] for name, node in nodes.items()}
    edges = {
        (edge["source"], edge["target"], edge["relation"]): edge
        for edge in body["edges"]
    }
    assert set(edges) == {
        (
            node_id_by_name["IntelliSearch AI"],
            node_id_by_name["FastAPI"],
            "uses",
        ),
        (
            node_id_by_name["IntelliSearch AI"],
            node_id_by_name["ChromaDB"],
            "uses",
        ),
        (node_id_by_name["FastAPI"], node_id_by_name["Python"], "supports"),
    }
    for edge in edges.values():
        assert edge["evidence_count"] == 1
        evidence = edge["evidence"][0]
        assert evidence["document_id"] == document_id
        assert evidence["document_name"] == "knowledge.txt"
        assert evidence["page"] is None
        assert isinstance(evidence["chunk_index"], int)
        assert evidence["sentence"].endswith(".")

    assert body["documents"] == [
        {"id": document_id, "filename": "knowledge.txt"}
    ]


def test_graph_api_filters_by_document_and_handles_missing_document(client):
    first = upload(
        client,
        "backend.txt",
        b"FastAPI uses Pydantic. FastAPI uses ChromaDB.",
        "text/plain",
    )
    second = upload(
        client,
        "search.txt",
        b"Ollama uses ChromaDB.",
        "text/plain",
    )
    assert first.status_code == 201 and second.status_code == 201
    first_id = first.json()["id"]
    second_id = second.json()["id"]

    full = client.get("/api/graph").json()
    assert full["stats"] == {
        "entity_count": 4,
        "relationship_count": 3,
        "document_count": 2,
    }
    shared = next(
        node for node in full["nodes"] if node["name"] == "ChromaDB"
    )
    assert shared["document_count"] == 2
    assert set(shared["document_ids"]) == {first_id, second_id}
    assert {document["filename"] for document in full["documents"]} == {
        "backend.txt",
        "search.txt",
    }

    first_graph = client.get(
        "/api/graph", params={"document_id": first_id}
    ).json()
    assert first_graph["stats"] == {
        "entity_count": 3,
        "relationship_count": 2,
        "document_count": 1,
    }
    assert {node["name"] for node in first_graph["nodes"]} == {
        "FastAPI",
        "Pydantic",
        "ChromaDB",
    }
    assert all(
        evidence["document_id"] == first_id
        for edge in first_graph["edges"]
        for evidence in edge["evidence"]
    )

    second_graph = client.get(
        "/api/graph", params={"document_id": second_id}
    ).json()
    assert second_graph["stats"] == {
        "entity_count": 2,
        "relationship_count": 1,
        "document_count": 1,
    }
    assert {node["name"] for node in second_graph["nodes"]} == {
        "Ollama",
        "ChromaDB",
    }
    assert second_graph["edges"][0]["relation"] == "uses"

    missing = client.get("/api/graph", params={"document_id": "missing-id"})
    assert missing.status_code == 404


def test_zero_documents_suppresses_stale_running_job(db_engine):
    session_factory = sessionmaker(bind=db_engine)
    job = graph_rebuild_service.RebuildJob(
        job_id="stale-job",
        user_id=999,
        document_id=None,
        force=True,
        status="running",
        total=1,
    )
    graph_rebuild_service._jobs[999] = job
    try:
        with session_factory() as db:
            status = graph_rebuild_service.get_graph_status(db, 999)
        assert status["documents"] == []
        assert status["job"] is None
        assert graph_rebuild_service._jobs.get(999) is job
    finally:
        graph_rebuild_service._jobs.pop(999, None)


def test_status_hides_stale_job_for_completed_document_without_cancelling(
    client, db_engine
):
    response = upload(client, "completed.txt", b"RAG uses embeddings.", "text/plain")
    assert response.status_code == 201
    document_id = response.json()["id"]
    factory = sessionmaker(bind=db_engine)
    with factory() as db:
        document = db.get(Document, document_id)
        assert document is not None
        document.graph_status = "completed"
        db.commit()

    stale_at = utcnow() - timedelta(
        seconds=graph_rebuild_service.GRAPH_JOB_STARTUP_GRACE_SECONDS + 1
    )
    job = graph_rebuild_service.RebuildJob(
        job_id="stale-completed-document-job",
        user_id=1,
        document_id=document_id,
        force=True,
        current_document="completed.txt",
        current_document_id=document_id,
        last_activity_at=stale_at,
    )
    graph_rebuild_service._jobs[1] = job
    try:
        with factory() as db:
            status = graph_rebuild_service.get_graph_status(db, 1)
        assert status["job"] is None
        assert status["documents"][0]["graph_status"] == "completed"
        assert graph_rebuild_service._jobs.get(1) is job
        assert job.status == "running"
        api_status = client.get("/api/graph/status")
        assert api_status.status_code == 200, api_status.text
        assert api_status.json()["job"] is None
        assert graph_rebuild_service._jobs.get(1) is job

        job.current_document = None
        job.current_document_id = None
        job.last_activity_at = utcnow()
        with factory() as db:
            queued_status = graph_rebuild_service.get_graph_status(db, 1)
        assert queued_status["job"]["job_id"] == job.job_id
    finally:
        graph_rebuild_service._jobs.pop(1, None)


def test_status_preserves_running_job_for_processing_document(client, db_engine):
    response = upload(client, "processing.txt", b"RAG uses embeddings.", "text/plain")
    assert response.status_code == 201
    document_id = response.json()["id"]
    factory = sessionmaker(bind=db_engine)
    with factory() as db:
        document = db.get(Document, document_id)
        assert document is not None
        document.graph_status = "processing"
        db.commit()

    stale_at = utcnow() - timedelta(
        seconds=graph_rebuild_service.GRAPH_JOB_STARTUP_GRACE_SECONDS + 1
    )
    job = graph_rebuild_service.RebuildJob(
        job_id="active-processing-document-job",
        user_id=1,
        document_id=document_id,
        force=True,
        current_document="processing.txt",
        current_document_id=document_id,
        last_activity_at=stale_at,
    )
    graph_rebuild_service._jobs[1] = job
    try:
        with factory() as db:
            status = graph_rebuild_service.get_graph_status(db, 1)
        assert status["job"]["job_id"] == job.job_id
        assert status["documents"][0]["graph_status"] == "processing"
        assert "_last_activity_at" not in status["job"]
        assert "_current_document_id" not in status["job"]
        assert graph_rebuild_service._jobs.get(1) is job
        api_status = client.get("/api/graph/status")
        assert api_status.status_code == 200, api_status.text
        assert api_status.json()["job"]["job_id"] == job.job_id
        assert graph_rebuild_service._jobs.get(1) is job
    finally:
        graph_rebuild_service._jobs.pop(1, None)


def test_status_hides_missing_document_job_without_cancelling(client, db_engine):
    response = upload(client, "remaining.txt", b"RAG uses embeddings.", "text/plain")
    assert response.status_code == 201
    factory = sessionmaker(bind=db_engine)
    stale_at = utcnow() - timedelta(
        seconds=graph_rebuild_service.GRAPH_JOB_STARTUP_GRACE_SECONDS + 1
    )
    job = graph_rebuild_service.RebuildJob(
        job_id="deleted-target-job",
        user_id=1,
        document_id="deleted-document-id",
        force=True,
        current_document="deleted.txt",
        current_document_id="deleted-document-id",
        last_activity_at=stale_at,
    )
    graph_rebuild_service._jobs[1] = job
    try:
        with factory() as db:
            status = graph_rebuild_service.get_graph_status(db, 1)
        assert status["job"] is None
        assert status["documents"][0]["id"] == response.json()["id"]
        assert graph_rebuild_service._jobs.get(1) is job
    finally:
        graph_rebuild_service._jobs.pop(1, None)


def test_status_preserves_active_bulk_job_and_hides_stale_bulk_job(
    client, db_engine
):
    response = upload(client, "bulk.txt", b"RAG uses embeddings.", "text/plain")
    assert response.status_code == 201
    document_id = response.json()["id"]
    factory = sessionmaker(bind=db_engine)
    stale_at = utcnow() - timedelta(
        seconds=graph_rebuild_service.GRAPH_JOB_STARTUP_GRACE_SECONDS + 1
    )
    job = graph_rebuild_service.RebuildJob(
        job_id="bulk-job",
        user_id=1,
        document_id=None,
        force=True,
        current_document="bulk.txt",
        current_document_id=document_id,
        last_activity_at=stale_at,
    )
    graph_rebuild_service._jobs[1] = job
    try:
        with factory() as db:
            document = db.get(Document, document_id)
            assert document is not None
            document.graph_status = "completed"
            db.commit()
        with factory() as db:
            stale_status = graph_rebuild_service.get_graph_status(db, 1)
        assert stale_status["job"] is None
        assert graph_rebuild_service._jobs.get(1) is job

        with factory() as db:
            document = db.get(Document, document_id)
            assert document is not None
            document.graph_status = "processing"
            db.commit()
        with factory() as db:
            active_status = graph_rebuild_service.get_graph_status(db, 1)
        assert active_status["job"]["job_id"] == job.job_id
        assert graph_rebuild_service._jobs.get(1) is job
    finally:
        graph_rebuild_service._jobs.pop(1, None)


def test_graph_status_does_not_expose_another_users_job(client, db_engine):
    response = upload(client, "owned.txt", b"RAG uses embeddings.", "text/plain")
    assert response.status_code == 201
    document_id = response.json()["id"]
    factory = sessionmaker(bind=db_engine)
    job = graph_rebuild_service.RebuildJob(
        job_id="other-user-job",
        user_id=999,
        document_id=document_id,
        force=True,
    )
    graph_rebuild_service._jobs[999] = job
    try:
        with factory() as db:
            status = graph_rebuild_service.get_graph_status(db, 1)
        assert status["job"] is None
        assert graph_rebuild_service._jobs.get(999) is job
    finally:
        graph_rebuild_service._jobs.pop(999, None)


def test_delete_document_cancels_only_matching_running_job(client, db_engine):
    response = upload(client, "delete-me.txt", b"RAG uses embeddings.", "text/plain")
    assert response.status_code == 201
    document_id = response.json()["id"]

    first_job = graph_rebuild_service.RebuildJob(
        job_id="first-job",
        user_id=1,
        document_id=document_id,
        force=True,
    )
    graph_rebuild_service._jobs[1] = first_job
    other_job = graph_rebuild_service.RebuildJob(
        job_id="other-job",
        user_id=2,
        document_id="other-document",
        force=True,
    )
    graph_rebuild_service._jobs[2] = other_job
    try:
        assert client.delete(f"/api/documents/{document_id}").status_code == 204
        assert graph_rebuild_service._jobs.get(1) is first_job
        assert first_job.cancel_event.is_set()
        assert graph_rebuild_service._jobs.get(2) is other_job
    finally:
        graph_rebuild_service._jobs.pop(1, None)
        graph_rebuild_service._jobs.pop(2, None)


def test_delete_all_documents_cancels_running_all_document_job(client, db_engine):
    response = upload(client, "only.txt", b"RAG uses embeddings.", "text/plain")
    assert response.status_code == 201
    document_id = response.json()["id"]
    job = graph_rebuild_service.RebuildJob(
        job_id="all-documents-job",
        user_id=1,
        document_id=None,
        force=True,
    )
    graph_rebuild_service._jobs[1] = job
    try:
        assert client.delete(f"/api/documents/{document_id}").status_code == 204
        assert graph_rebuild_service._jobs.get(1) is job
        assert job.cancel_event.is_set()
        session_factory = sessionmaker(bind=db_engine)
        with session_factory() as db:
            status = graph_rebuild_service.get_graph_status(db, 1)
        assert status["documents"] == []
        assert status["job"] is None
    finally:
        graph_rebuild_service._jobs.pop(1, None)


def test_document_deletion_cleans_up_associated_graph_data(
    client, db_engine, fake_vector_store
):
    first = upload(
        client,
        "backend.txt",
        b"FastAPI uses Pydantic. FastAPI uses ChromaDB.",
        "text/plain",
    )
    second = upload(
        client,
        "search.txt",
        b"Ollama uses ChromaDB.",
        "text/plain",
    )
    first_id = first.json()["id"]
    second_id = second.json()["id"]
    assert client.get("/api/graph").json()["stats"]["entity_count"] == 4

    assert client.delete(f"/api/documents/{first_id}").status_code == 204
    remaining = client.get("/api/graph").json()
    assert remaining["stats"] == {
        "entity_count": 2,
        "relationship_count": 1,
        "document_count": 1,
    }
    assert {node["name"] for node in remaining["nodes"]} == {
        "Ollama",
        "ChromaDB",
    }
    assert [document["filename"] for document in remaining["documents"]] == [
        "search.txt"
    ]

    assert client.delete(f"/api/documents/{second_id}").status_code == 204
    empty = client.get("/api/graph").json()
    assert empty == {
        "nodes": [],
        "edges": [],
        "documents": [],
        "stats": {
            "entity_count": 0,
            "relationship_count": 0,
            "document_count": 0,
        },
    }

    SessionLocal = sessionmaker(bind=db_engine)
    with SessionLocal() as db:
        for model in (
            GraphEvidence,
            GraphEntityMention,
            GraphRelationship,
            GraphEntity,
        ):
            assert db.scalar(select(func.count()).select_from(model)) == 0


def test_graph_and_document_are_isolated_per_user(client, db_engine):
    response = upload(
        client,
        "shared.txt",
        b"FastAPI uses Pydantic. IntelliSearch AI uses ChromaDB.",
        "text/plain",
    )
    assert response.status_code == 201
    SessionLocal = sessionmaker(bind=db_engine)
    with SessionLocal() as db:
        document = db.get(Document, response.json()["id"])
        assert document is not None
        other_user = User(username="other-user")
        db.add(other_user)
        db.commit()
        other_document = Document(
            id="other-document",
            user_id=other_user.id,
            filename="other.pdf",
            file_type="pdf",
            size_bytes=10,
            status="ready",
        )
        db.add(other_document)
        db.commit()
        other_id = other_user.id

    # Other user's document filter must not expose this user's document.
    assert (
        client.get("/api/graph", params={"document_id": "other-document"}).status_code
        == 404
    )
    graph = client.get("/api/graph").json()
    assert graph["stats"]["document_count"] == 1
    assert {document["filename"] for document in graph["documents"]} == {
        "shared.txt"
    }
    SessionLocal = sessionmaker(bind=db_engine)
    with SessionLocal() as db:
        assert other_id is not None
        # Graph data belongs only to the uploading user.
        user_ids = set(db.scalars(select(GraphEntity.user_id)))
        assert len(user_ids) == 1


def test_graph_persists_across_database_restart(
    tmp_path, monkeypatch, fake_email_sender
):
    db_path = tmp_path / "persist.db"
    engine = create_engine(
        f"sqlite:///{db_path}",
        connect_args={"check_same_thread": False},
    )
    Base.metadata.create_all(bind=engine)
    first_session_factory = sessionmaker(
        bind=engine, autoflush=False, expire_on_commit=False
    )
    settings = get_settings()
    monkeypatch.setattr(settings, "uploads_dir", tmp_path / "uploads")
    monkeypatch.setattr(settings, "originals_dir", tmp_path / "originals")
    monkeypatch.setattr(settings, "chroma_dir", tmp_path / "chroma")
    embedder = FakeEmbedder()
    vector_store = FakeVectorStore()

    def first_get_db():
        db = first_session_factory()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = first_get_db
    app.dependency_overrides[get_session_factory] = lambda: first_session_factory
    app.dependency_overrides[get_embedding_service] = lambda: embedder
    app.dependency_overrides[get_vector_store] = lambda: vector_store
    app.dependency_overrides[get_email_sender] = lambda: fake_email_sender
    try:
        first_client = TestClient(app)
        registration = register_and_verify(
            first_client,
            fake_email_sender,
            username="graph-owner",
            email="graph-owner@example.com",
        )
        assert registration.status_code == 200, registration.text
        token = registration.cookies.get("intellisearch_access_token")
        assert token
        csrf_token = registration.json()["csrf_token"]
        first_client.headers.update({"X-CSRF-Token": csrf_token})
        response = upload(
            first_client,
            "knowledge.txt",
            b"IntelliSearch AI uses FastAPI. IntelliSearch AI uses ChromaDB.",
            "text/plain",
        )
        assert response.status_code == 201, response.text
        document_id = response.json()["id"]
        first_graph = first_client.get("/api/graph").json()
        assert first_graph["stats"]["entity_count"] == 3
        assert first_graph["stats"]["relationship_count"] == 2
    finally:
        app.dependency_overrides.clear()
        engine.dispose()

    restarted_engine = create_engine(
        f"sqlite:///{db_path}",
        connect_args={"check_same_thread": False},
    )
    restarted_session_factory = sessionmaker(
        bind=restarted_engine, autoflush=False, expire_on_commit=False
    )

    def restarted_get_db():
        db = restarted_session_factory()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = restarted_get_db
    app.dependency_overrides[get_session_factory] = (
        lambda: restarted_session_factory
    )
    app.dependency_overrides[get_embedding_service] = lambda: embedder
    app.dependency_overrides[get_vector_store] = lambda: vector_store
    try:
        restarted_client = TestClient(
            app,
            cookies={"intellisearch_access_token": token},
            headers={"X-CSRF-Token": csrf_token},
        )
        response = restarted_client.get(
            "/api/graph", params={"document_id": document_id}
        )
        assert response.status_code == 200, response.text
        body = response.json()
        assert body["stats"] == {
            "entity_count": 3,
            "relationship_count": 2,
            "document_count": 1,
        }
        assert {node["name"] for node in body["nodes"]} == {
            "IntelliSearch AI",
            "FastAPI",
            "ChromaDB",
        }
        assert len(body["edges"]) == 2
        assert all(
            edge["relation"] == "uses" and edge["evidence_count"] == 1
            for edge in body["edges"]
        )
    finally:
        app.dependency_overrides.clear()
        restarted_engine.dispose()


def test_reindexing_document_graph_does_not_create_duplicates(
    client, db_engine
):
    response = upload(
        client,
        "knowledge.txt",
        b"IntelliSearch AI uses FastAPI. FastAPI uses ChromaDB.",
        "text/plain",
    )
    assert response.status_code == 201
    document_id = response.json()["id"]
    before = client.get("/api/graph").json()

    SessionLocal = sessionmaker(bind=db_engine)
    with SessionLocal() as db:
        document = db.get(Document, document_id)
        assert document is not None
        graph_service.index_document_graph(
            db,
            document_id=document_id,
            user_id=document.user_id,
            chunks=[
                IndexedChunk(0, None, "IntelliSearch AI uses FastAPI."),
                IndexedChunk(1, None, "FastAPI uses ChromaDB."),
            ],
        )
        assert db.scalar(select(func.count()).select_from(GraphEntity)) == 3
        assert (
            db.scalar(select(func.count()).select_from(GraphRelationship)) == 2
        )
        assert db.scalar(select(func.count()).select_from(GraphEvidence)) == 2

    after = client.get("/api/graph").json()
    assert after["stats"] == before["stats"]


def test_document_graph_cleanup_uses_bounded_queries_and_preserves_shared_evidence(
    client, db_engine
):
    target = upload(client, "cleanup-target.txt", b"Plain target note.", "text/plain")
    other = upload(client, "cleanup-other.txt", b"Plain other note.", "text/plain")
    assert target.status_code == 201
    assert other.status_code == 201
    target_id = target.json()["id"]
    other_id = other.json()["id"]
    session_factory = sessionmaker(bind=db_engine)

    with session_factory() as db:
        target_document = db.get(Document, target_id)
        assert target_document is not None
        user_id = target_document.user_id
        entities = [
            GraphEntity(
                user_id=user_id,
                name=f"Entity {index}",
                normalized_name=f"entity-{index}",
                entity_type="concept",
            )
            for index in range(8)
        ]
        db.add_all(entities)
        db.flush()
        relationships = [
            GraphRelationship(
                user_id=user_id,
                source_entity_id=entities[index].id,
                target_entity_id=entities[index + 1].id,
                relation="supports",
            )
            for index in range(7)
        ]
        db.add_all(relationships)
        db.flush()
        db.add_all(
            [
                GraphEvidence(
                    relationship_id=relationship.id,
                    document_id=target_id,
                    chunk_index=index,
                    sentence=f"Target evidence {index}.",
                )
                for index, relationship in enumerate(relationships)
            ]
        )
        db.add(
            GraphEvidence(
                relationship_id=relationships[0].id,
                document_id=other_id,
                chunk_index=0,
                sentence="Other document evidence.",
            )
        )
        db.add_all(
            [
                GraphEntityMention(
                    entity_id=entity.id,
                    document_id=target_id,
                    chunk_index=index,
                )
                for index, entity in enumerate(entities)
            ]
        )
        db.add_all(
            [
                GraphEntityMention(
                    entity_id=entities[index].id,
                    document_id=other_id,
                    chunk_index=0,
                )
                for index in (0, 1)
            ]
        )
        db.commit()

        select_count = 0

        def count_select(_connection, _cursor, statement, _parameters, _context, _many):
            nonlocal select_count
            if statement.lstrip().upper().startswith("SELECT"):
                select_count += 1

        event.listen(db_engine, "before_cursor_execute", count_select)
        try:
            result = graph_service.delete_document_graph(
                db,
                document_id=target_id,
                user_id=user_id,
                commit=False,
            )
        finally:
            event.remove(db_engine, "before_cursor_execute", count_select)

        assert result == {"relationships_removed": 6, "entities_removed": 6}
        assert select_count <= 5
        assert db.scalar(
            select(GraphEvidence).where(GraphEvidence.document_id == target_id)
        ) is None
        assert db.scalar(
            select(GraphEvidence).where(GraphEvidence.document_id == other_id)
        ) is not None


def _run_document_graph_rebuild(
    *,
    db_engine,
    document_id: str,
    fake_embedder,
    fake_vector_store,
    monkeypatch,
    force: bool = True,
):
    session_factory = sessionmaker(
        bind=db_engine, autoflush=False, expire_on_commit=False
    )
    with session_factory() as db:
        document = db.get(Document, document_id)
        assert document is not None
        job, targets = graph_rebuild_service.prepare_rebuild(
            db,
            user_id=document.user_id,
            document_id=document_id,
            force=force,
        )
        assert targets == [(document_id, document.filename)]

    settings = get_settings()
    monkeypatch.setattr(settings, "graph_enabled", True)
    graph_rebuild_service.run_rebuild_job(
        job,
        targets,
        user_id=job.user_id,
        session_factory=session_factory,
        embedder=fake_embedder,
        vector_store=fake_vector_store,
        settings=settings,
    )
    return job


def _start_blocked_graph_rebuild(
    *,
    document_ids: list[str],
    db_engine,
    fake_embedder,
    fake_vector_store,
    monkeypatch,
    single_document: bool,
):
    session_factory = sessionmaker(
        bind=db_engine, autoflush=False, expire_on_commit=False
    )
    with session_factory() as db:
        document = db.get(Document, document_ids[0])
        assert document is not None
        user_id = document.user_id
        job, targets = graph_rebuild_service.prepare_rebuild(
            db,
            user_id=user_id,
            document_id=document_ids[0] if single_document else None,
            force=True,
        )

    extraction_started = Event()
    finish_extraction = Event()

    def blocked_extraction(chunks, **_kwargs):
        extraction_started.set()
        assert finish_extraction.wait(timeout=5)
        return graph_service.extract_graph(chunks)

    monkeypatch.setattr(
        graph_service, "extract_graph_semantic_or_regex", blocked_extraction
    )
    settings = get_settings()
    monkeypatch.setattr(settings, "graph_enabled", True)
    worker = Thread(
        target=graph_rebuild_service.run_rebuild_job,
        kwargs={
            "job": job,
            "targets": targets,
            "user_id": user_id,
            "session_factory": session_factory,
            "embedder": fake_embedder,
            "vector_store": fake_vector_store,
            "settings": settings,
        },
    )
    worker.start()
    assert extraction_started.wait(timeout=5)
    return job, user_id, worker, finish_extraction, session_factory


@pytest.mark.parametrize("single_document", [True, False], ids=["single", "bulk"])
def test_active_rebuild_cancellation_keeps_job_guard_until_worker_exits(
    client,
    db_engine,
    fake_embedder,
    fake_vector_store,
    monkeypatch,
    single_document,
):
    uploaded_ids = []
    for filename in ("cancel-one.txt", "cancel-two.txt"):
        response = upload(
            client,
            filename,
            f"RAG uses ChromaDB. {filename}".encode(),
            "text/plain",
        )
        assert response.status_code == 201, response.text
        uploaded_ids.append(response.json()["id"])

    if single_document:
        uploaded_ids = uploaded_ids[:1]
    baseline_factory = sessionmaker(bind=db_engine, expire_on_commit=False)
    with baseline_factory() as db:
        evidence_before = {
            document_id: set(
                db.scalars(
                    select(GraphEvidence.id).where(
                        GraphEvidence.document_id == document_id
                    )
                )
            )
            for document_id in uploaded_ids
        }
        graph_status_before = {
            document_id: db.get(Document, document_id).graph_status
            for document_id in uploaded_ids
        }
    job, user_id, worker, finish_extraction, session_factory = (
        _start_blocked_graph_rebuild(
            document_ids=uploaded_ids,
            db_engine=db_engine,
            fake_embedder=fake_embedder,
            fake_vector_store=fake_vector_store,
            monkeypatch=monkeypatch,
            single_document=single_document,
        )
    )
    try:
        active_document_id = job.current_document_id
        assert active_document_id in uploaded_ids
        assert graph_rebuild_service.cancel_rebuild_job(
            user_id, document_id=active_document_id
        )
        assert job.cancel_event.is_set()
        assert graph_rebuild_service._jobs[user_id] is job
        with session_factory() as db:
            with pytest.raises(graph_rebuild_service.GraphRebuildConflictError):
                graph_rebuild_service.prepare_rebuild(
                    db,
                    user_id=user_id,
                    document_id=active_document_id,
                    force=True,
                )
    finally:
        finish_extraction.set()
        worker.join(timeout=5)

    assert not worker.is_alive()
    assert job.status == "cancelled"
    assert job.failed == 0
    assert job.succeeded == 0
    assert job.skipped == 1
    with session_factory() as db:
        assert {
            document_id: set(
                db.scalars(
                    select(GraphEvidence.id).where(
                        GraphEvidence.document_id == document_id
                    )
                )
            )
            for document_id in uploaded_ids
        } == evidence_before
        assert all(
            db.get(Document, document_id).graph_status
            == graph_status_before[document_id]
            for document_id in uploaded_ids
        )
        restarted, _ = graph_rebuild_service.prepare_rebuild(
            db,
            user_id=user_id,
            document_id=uploaded_ids[0] if single_document else None,
            force=True,
        )
        assert restarted is not job
    graph_rebuild_service._jobs.pop(user_id, None)


@pytest.mark.parametrize("single_document", [True, False], ids=["single", "bulk"])
def test_document_deletion_racing_active_rebuild_cannot_recreate_graph(
    client,
    db_engine,
    fake_embedder,
    fake_vector_store,
    monkeypatch,
    single_document,
):
    uploaded_ids = []
    for filename in ("delete-race-one.txt", "delete-race-two.txt"):
        response = upload(
            client,
            filename,
            f"RAG uses ChromaDB. {filename}".encode(),
            "text/plain",
        )
        assert response.status_code == 201, response.text
        uploaded_ids.append(response.json()["id"])
    if single_document:
        uploaded_ids = uploaded_ids[:1]

    job, user_id, worker, finish_extraction, session_factory = (
        _start_blocked_graph_rebuild(
            document_ids=uploaded_ids,
            db_engine=db_engine,
            fake_embedder=fake_embedder,
            fake_vector_store=fake_vector_store,
            monkeypatch=monkeypatch,
            single_document=single_document,
        )
    )
    deleted_document_id = job.current_document_id
    assert deleted_document_id in uploaded_ids
    deletion_done = Event()
    deletion_errors: list[Exception] = []

    def delete_target() -> None:
        try:
            with session_factory() as db:
                document_service.delete_document(
                    db,
                    user_id,
                    deleted_document_id,
                    fake_vector_store,
                )
        except Exception as exc:
            deletion_errors.append(exc)
        finally:
            deletion_done.set()

    deletion_worker = Thread(target=delete_target)
    deletion_worker.start()
    try:
        assert job.cancel_event.wait(timeout=5)
        assert not deletion_done.is_set()
        assert graph_rebuild_service._jobs[user_id] is job
        with session_factory() as db:
            with pytest.raises(graph_rebuild_service.GraphRebuildConflictError):
                graph_rebuild_service.prepare_rebuild(
                    db,
                    user_id=user_id,
                    document_id=None if not single_document else deleted_document_id,
                    force=True,
                )
    finally:
        finish_extraction.set()
        worker.join(timeout=5)
        deletion_worker.join(timeout=5)

    assert not worker.is_alive()
    assert not deletion_worker.is_alive()
    assert deletion_done.is_set()
    assert deletion_errors == []
    assert job.status == "cancelled"
    with session_factory() as db:
        assert db.get(Document, deleted_document_id) is None
        assert db.scalar(
            select(GraphEvidence).where(
                GraphEvidence.document_id == deleted_document_id
            )
        ) is None
        assert db.scalar(
            select(GraphEntityMention).where(
                GraphEntityMention.document_id == deleted_document_id
            )
        ) is None
    graph_rebuild_service._jobs.pop(user_id, None)


def test_failed_graph_rebuild_preserves_existing_document_contribution(
    client,
    db_engine,
    fake_embedder,
    fake_vector_store,
    monkeypatch,
):
    response = upload(
        client,
        "retry-safe.txt",
        b"RAG uses embeddings.",
        "text/plain",
    )
    assert response.status_code == 201, response.text
    document_id = response.json()["id"]
    before = client.get(
        "/api/graph", params={"document_id": document_id}
    ).json()

    def fail_chunk_load(vector_store, *, document_id, user_id):
        raise graph_rebuild_service.GraphRebuildError(
            "Synthetic rebuild failure."
        )

    monkeypatch.setattr(
        graph_rebuild_service,
        "_load_chunks_from_vector_store",
        fail_chunk_load,
    )
    job = _run_document_graph_rebuild(
        db_engine=db_engine,
        document_id=document_id,
        fake_embedder=fake_embedder,
        fake_vector_store=fake_vector_store,
        monkeypatch=monkeypatch,
    )

    after = client.get(
        "/api/graph", params={"document_id": document_id}
    ).json()
    assert after == before
    assert job.status == "failed"
    assert job.failed == 1
    assert job.errors[0]["error"] == "Synthetic rebuild failure."
    status = client.get("/api/graph/status").json()
    document_status = next(
        item for item in status["documents"] if item["id"] == document_id
    )
    assert document_status["graph_status"] == "failed"
    assert document_status["graph_error"] == "Synthetic rebuild failure."


def test_missing_stored_chunks_fail_without_reindexing_or_changing_vectors(
    client,
    db_engine,
    fake_embedder,
    fake_vector_store,
    monkeypatch,
):
    response = upload(
        client,
        "missing-stored-chunks.txt",
        b"RAG uses embeddings.",
        "text/plain",
    )
    assert response.status_code == 201, response.text
    document_id = response.json()["id"]
    vectors_before = deepcopy(fake_vector_store.chunks)
    deleted_documents_before = list(fake_vector_store.deleted_documents)
    embedded_texts_before = list(fake_embedder.embedded_texts)
    graph_before = client.get(
        "/api/graph", params={"document_id": document_id}
    ).json()

    monkeypatch.setattr(
        graph_rebuild_service,
        "_load_chunks_from_vector_store",
        lambda *_args, **_kwargs: [],
    )
    job = _run_document_graph_rebuild(
        db_engine=db_engine,
        document_id=document_id,
        fake_embedder=fake_embedder,
        fake_vector_store=fake_vector_store,
        monkeypatch=monkeypatch,
    )

    assert job.status == "failed"
    assert job.failed == 1
    assert "preserve the document's existing vectors" in job.errors[0]["error"]
    assert fake_vector_store.chunks == vectors_before
    assert fake_vector_store.deleted_documents == deleted_documents_before
    assert fake_embedder.embedded_texts == embedded_texts_before
    assert client.get(
        "/api/graph", params={"document_id": document_id}
    ).json() == graph_before


def test_successful_graph_rebuild_replaces_only_target_document_and_is_idempotent(
    client,
    db_engine,
    fake_embedder,
    fake_vector_store,
    monkeypatch,
):
    target_response = upload(
        client,
        "target.txt",
        b"RAG uses embeddings.",
        "text/plain",
    )
    other_response = upload(
        client,
        "other.txt",
        b"RAG uses embeddings. RAG uses vector databases.",
        "text/plain",
    )
    assert target_response.status_code == 201, target_response.text
    assert other_response.status_code == 201, other_response.text
    target_id = target_response.json()["id"]
    other_id = other_response.json()["id"]
    other_graph_before = client.get(
        "/api/graph", params={"document_id": other_id}
    ).json()

    fake_vector_store.chunks[f"{target_id}:0"]["document"] = (
        "RAG enables retrieval."
    )
    first_job = _run_document_graph_rebuild(
        db_engine=db_engine,
        document_id=target_id,
        fake_embedder=fake_embedder,
        fake_vector_store=fake_vector_store,
        monkeypatch=monkeypatch,
    )
    assert first_job.status == "completed"
    assert first_job.succeeded == 1

    target_graph = client.get(
        "/api/graph", params={"document_id": target_id}
    ).json()
    assert {
        (edge["relation"], edge["evidence"][0]["sentence"])
        for edge in target_graph["edges"]
    } == {("enables", "RAG enables retrieval.")}
    assert client.get(
        "/api/graph", params={"document_id": other_id}
    ).json() == other_graph_before

    global_graph = client.get("/api/graph").json()
    shared_edge = next(
        edge
        for edge in global_graph["edges"]
        if edge["relation"] == "uses"
        and any(item["document_id"] == other_id for item in edge["evidence"])
    )
    assert {item["document_id"] for item in shared_edge["evidence"]} == {
        other_id
    }

    def semantic_signature(graph):
        names_by_id = {node["id"]: node["name"] for node in graph["nodes"]}
        nodes = sorted(
            (
                node["name"],
                node["entity_type"],
                node["mention_count"],
                node["document_count"],
                tuple(sorted(node["document_ids"])),
            )
            for node in graph["nodes"]
        )
        edges = sorted(
            (
                names_by_id[edge["source"]],
                names_by_id[edge["target"]],
                edge["relation"],
                tuple(
                    sorted(
                        (
                            item["document_id"],
                            item["chunk_index"],
                            item["sentence"],
                        )
                        for item in edge["evidence"]
                    )
                ),
            )
            for edge in graph["edges"]
        )
        return graph["stats"], nodes, edges

    signature_before_retry = semantic_signature(global_graph)
    second_job = _run_document_graph_rebuild(
        db_engine=db_engine,
        document_id=target_id,
        fake_embedder=fake_embedder,
        fake_vector_store=fake_vector_store,
        monkeypatch=monkeypatch,
    )
    assert second_job.status == "completed"
    assert (
        semantic_signature(client.get("/api/graph").json())
        == signature_before_retry
    )


def test_document_with_insufficient_information_yields_empty_graph(client):
    response = upload(
        client,
        "simple.txt",
        b"hello there, this is a plain note without structured facts.",
        "text/plain",
    )
    assert response.status_code == 201
    document_id = response.json()["id"]
    document = client.get(f"/api/documents/{document_id}").json()
    assert document["status"] == "ready"
    assert document["chunk_count"] >= 1

    filtered = client.get("/api/graph", params={"document_id": document_id})
    assert filtered.status_code == 200
    assert filtered.json() == {
        "nodes": [],
        "edges": [],
        "documents": [],
        "stats": {
            "entity_count": 0,
            "relationship_count": 0,
            "document_count": 0,
        },
    }
    overall = client.get("/api/graph")
    assert overall.status_code == 200
    assert overall.json()["stats"]["entity_count"] == 0
