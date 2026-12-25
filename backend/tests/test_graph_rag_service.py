import json

from sqlalchemy.orm import sessionmaker

from app.models.document import Document
from app.models.graph import (
    GraphEntity,
    GraphEntityMention,
    GraphEvidence,
    GraphRelationship,
)
from app.models.user import User
from app.services.graph_rag_service import (
    MAX_GRAPH_CHUNKS,
    retrieve_graph_chunks,
)
from app.services.rag_service import RetrievedChunk
from tests.conftest import FakeVectorStore


def _create_graph_fixture(db_engine):
    factory = sessionmaker(bind=db_engine, expire_on_commit=False)
    vector_store = FakeVectorStore()
    with factory() as db:
        owner = User(username="graph-rag-owner")
        other = User(username="graph-rag-other")
        db.add_all([owner, other])
        db.flush()

        documents = [
            Document(
                id=doc_id,
                user_id=user_id,
                filename=filename,
                file_type=file_type,
                size_bytes=1,
                status=status,
            )
            for doc_id, user_id, filename, file_type, status in [
                ("graph-doc-a", owner.id, "alpha.pdf", "pdf", "ready"),
                ("graph-doc-b", owner.id, "beta.txt", "txt", "ready"),
                ("graph-doc-processing", owner.id, "processing.txt", "txt", "processing"),
                ("graph-doc-other", other.id, "other.txt", "txt", "ready"),
            ]
        ]
        db.add_all(documents)
        db.flush()

        rag = GraphEntity(
            user_id=owner.id,
            name="RAG",
            normalized_name="rag",
            entity_type="technology",
            aliases_json=json.dumps(["Retrieval Augmented Generation"]),
        )
        chroma = GraphEntity(
            user_id=owner.id,
            name="ChromaDB",
            normalized_name="chromadb",
            entity_type="technology",
        )
        vector = GraphEntity(
            user_id=owner.id,
            name="Vector index",
            normalized_name="vector index",
            entity_type="concept",
        )
        unavailable = GraphEntity(
            user_id=owner.id,
            name="Unavailable target",
            normalized_name="unavailable target",
            entity_type="concept",
        )
        other_rag = GraphEntity(
            user_id=other.id,
            name="RAG",
            normalized_name="rag",
            entity_type="technology",
        )
        other_target = GraphEntity(
            user_id=other.id,
            name="Private target",
            normalized_name="private target",
            entity_type="concept",
        )
        db.add_all([rag, chroma, vector, unavailable, other_rag, other_target])
        db.flush()

        relationships = [
            GraphRelationship(
                user_id=owner.id,
                source_entity_id=rag.id,
                target_entity_id=chroma.id,
                relation="uses",
            ),
            GraphRelationship(
                user_id=owner.id,
                source_entity_id=chroma.id,
                target_entity_id=vector.id,
                relation="integrates_with",
            ),
            GraphRelationship(
                user_id=owner.id,
                source_entity_id=rag.id,
                target_entity_id=vector.id,
                relation="supports",
            ),
            GraphRelationship(
                user_id=owner.id,
                source_entity_id=rag.id,
                target_entity_id=unavailable.id,
                relation="causes",
            ),
            GraphRelationship(
                user_id=other.id,
                source_entity_id=other_rag.id,
                target_entity_id=other_target.id,
                relation="uses",
            ),
        ]
        db.add_all(relationships)
        db.flush()

        evidence = [
            GraphEvidence(
                relationship_id=relationships[0].id,
                document_id="graph-doc-a",
                chunk_index=0,
                page=2,
                sentence="RAG uses ChromaDB.",
                chunk_id="graph-doc-a:0",
            ),
            GraphEvidence(
                relationship_id=relationships[1].id,
                document_id="graph-doc-b",
                chunk_index=0,
                sentence="ChromaDB integrates with vector indexes.",
                chunk_id="graph-doc-b:0",
            ),
            GraphEvidence(
                relationship_id=relationships[2].id,
                document_id="graph-doc-b",
                chunk_index=1,
                sentence="RAG supports vector indexes.",
                chunk_id="graph-doc-b:1",
            ),
            GraphEvidence(
                relationship_id=relationships[2].id,
                document_id="graph-doc-processing",
                chunk_index=0,
                sentence="RAG supports a pending vector index.",
                chunk_id="graph-doc-processing:0",
            ),
            GraphEvidence(
                relationship_id=relationships[3].id,
                document_id="graph-doc-a",
                chunk_index=0,
                sentence="RAG causes an unsupported event.",
                chunk_id="graph-doc-b:1",
            ),
            GraphEvidence(
                relationship_id=relationships[4].id,
                document_id="graph-doc-other",
                chunk_index=0,
                sentence="RAG uses a private store.",
                chunk_id="graph-doc-other:0",
            ),
        ]
        db.add_all(evidence)
        db.add(
            GraphEntityMention(
                entity_id=rag.id,
                document_id="graph-doc-a",
                chunk_index=0,
                page=2,
            )
        )
        db.add(
            GraphEntityMention(
                entity_id=rag.id,
                document_id="graph-doc-b",
                chunk_index=1,
            )
        )
        db.commit()

        vector_store.add_chunks(
            ids=[
                "graph-doc-a:0",
                "graph-doc-b:0",
                "graph-doc-b:1",
                "graph-doc-processing:0",
                "graph-doc-other:0",
            ],
            embeddings=[[1.0, 0.0]] * 5,
            documents=[
                "RAG uses ChromaDB.",
                "ChromaDB integrates with vector indexes.",
                "RAG supports vector indexes.",
                "RAG supports a pending vector index.",
                "RAG uses a private store.",
            ],
            metadatas=[
                {"user_id": owner.id, "document_id": "graph-doc-a", "filename": "alpha.pdf", "file_type": "pdf", "page": 2, "chunk_index": 0},
                {"user_id": owner.id, "document_id": "graph-doc-b", "filename": "beta.txt", "file_type": "txt", "page": -1, "chunk_index": 0},
                {"user_id": owner.id, "document_id": "graph-doc-b", "filename": "beta.txt", "file_type": "txt", "page": -1, "chunk_index": 1},
                {"user_id": owner.id, "document_id": "graph-doc-processing", "filename": "processing.txt", "file_type": "txt", "page": -1, "chunk_index": 0},
                {"user_id": other.id, "document_id": "graph-doc-other", "filename": "other.txt", "file_type": "txt", "page": -1, "chunk_index": 0},
            ],
        )
        return owner.id, other.id, vector_store, rag.id


def test_graph_retrieval_is_one_hop_and_returns_verified_cross_document_chunks(
    db_engine,
):
    owner_id, _, vector_store, _ = _create_graph_fixture(db_engine)
    factory = sessionmaker(bind=db_engine, expire_on_commit=False)

    with factory() as db:
        chunks = retrieve_graph_chunks(
            db,
            user_id=owner_id,
            query="RAG",
            vector_chunks=[],
            vector_store=vector_store,
        )

    assert {chunk.chunk_id for chunk in chunks} == {
        "graph-doc-a:0",
        "graph-doc-b:1",
    }
    assert all(chunk.chunk_id != "graph-doc-b:0" for chunk in chunks)
    assert all(chunk.chunk_id != "graph-doc-processing:0" for chunk in chunks)
    assert all(chunk.chunk_id != "graph-doc-other:0" for chunk in chunks)
    assert all(chunk.content != "RAG causes an unsupported event." for chunk in chunks)
    pdf_chunk = next(chunk for chunk in chunks if chunk.document_id == "graph-doc-a")
    assert pdf_chunk.page == 2


def test_graph_retrieval_resolves_query_alias_from_vector_chunk_mentions(db_engine):
    owner_id, _, vector_store, _ = _create_graph_fixture(db_engine)
    factory = sessionmaker(bind=db_engine, expire_on_commit=False)
    vector_chunk = RetrievedChunk(
        chunk_id="graph-doc-a:0",
        content="RAG uses ChromaDB.",
        document_id="graph-doc-a",
        filename="alpha.pdf",
        page=2,
        chunk_index=0,
        similarity=0.8,
        file_type="pdf",
        slide=None,
    )

    with factory() as db:
        chunks = retrieve_graph_chunks(
            db,
            user_id=owner_id,
            query="How does Retrieval Augmented Generation use storage?",
            vector_chunks=[vector_chunk],
            vector_store=vector_store,
        )

    assert "graph-doc-a:0" in {chunk.chunk_id for chunk in chunks}


def test_graph_retrieval_respects_document_filter_and_requires_source_evidence(
    db_engine,
):
    owner_id, _, vector_store, _ = _create_graph_fixture(db_engine)
    factory = sessionmaker(bind=db_engine, expire_on_commit=False)

    with factory() as db:
        selected = retrieve_graph_chunks(
            db,
            user_id=owner_id,
            query="RAG",
            vector_chunks=[],
            vector_store=vector_store,
            document_ids=["graph-doc-b"],
        )
        unauthorized = retrieve_graph_chunks(
            db,
            user_id=owner_id,
            query="RAG",
            vector_chunks=[],
            vector_store=vector_store,
            document_ids=["graph-doc-other"],
        )

    assert {chunk.chunk_id for chunk in selected} == {"graph-doc-b:1"}
    assert unauthorized == []


def test_graph_retrieval_enforces_candidate_and_chunk_caps(db_engine):
    owner_id, _, vector_store, rag_id = _create_graph_fixture(db_engine)
    factory = sessionmaker(bind=db_engine, expire_on_commit=False)

    with factory() as db:
        rag = db.get(GraphEntity, rag_id)
        assert rag is not None
        for index in range(20):
            entity = GraphEntity(
                user_id=owner_id,
                name=f"Target {index}",
                normalized_name=f"target {index}",
                entity_type="concept",
            )
            db.add(entity)
            db.flush()
            relationship = GraphRelationship(
                user_id=owner_id,
                source_entity_id=rag.id,
                target_entity_id=entity.id,
                relation="supports",
            )
            db.add(relationship)
            db.flush()
            document_id = "graph-doc-a" if index % 2 == 0 else "graph-doc-b"
            chunk_index = 20 + index
            chunk_id = f"{document_id}:{chunk_index}"
            sentence = f"RAG supports target {index}."
            db.add(
                GraphEvidence(
                    relationship_id=relationship.id,
                    document_id=document_id,
                    chunk_index=chunk_index,
                    sentence=sentence,
                    chunk_id=chunk_id,
                )
            )
            vector_store.add_chunks(
                ids=[chunk_id],
                embeddings=[[1.0, 0.0]],
                documents=[sentence],
                metadatas=[
                    {
                        "user_id": owner_id,
                        "document_id": document_id,
                        "filename": f"{document_id}.txt",
                        "file_type": "txt",
                        "page": -1,
                        "chunk_index": chunk_index,
                    }
                ],
            )
        db.commit()

        chunks = retrieve_graph_chunks(
            db,
            user_id=owner_id,
            query="RAG",
            vector_chunks=[],
            vector_store=vector_store,
        )

    assert len(chunks) <= MAX_GRAPH_CHUNKS
    assert len({chunk.chunk_id for chunk in chunks}) == len(chunks)
