from pathlib import Path

from app.services.vector_store import ChromaVectorStore


def make_record(document_id: str, user_id: int, filename: str) -> dict:
    return {
        "user_id": user_id,
        "document_id": document_id,
        "filename": filename,
        "page": -1,
        "chunk_index": 0,
    }


def test_chroma_store_filters_by_user_and_document(tmp_path: Path):
    store = ChromaVectorStore(directory=tmp_path / "chroma")
    assert store.query([1.0, 0.0, 0.0], top_k=5, user_id=1) == []
    assert store.query([1.0, 0.0, 0.0], top_k=5, user_id=1, document_ids=[]) == []

    store.add_chunks(
        ids=["d1:0", "d2:0", "other:0"],
        embeddings=[
            [1.0, 0.0, 0.0],
            [0.9, 0.1, 0.0],
            [1.0, 0.0, 0.0],
        ],
        documents=["alpha doc", "beta doc", "other user doc"],
        metadatas=[
            make_record("d1", 1, "a.txt"),
            make_record("d2", 1, "b.txt"),
            make_record("o1", 2, "o.txt"),
        ],
    )

    results = store.query([1.0, 0.0, 0.0], top_k=5, user_id=1)
    assert [result.chunk_id for result in results] == ["d1:0", "d2:0"]
    assert results[0].similarity > 0.99
    assert results[0].metadata["filename"] == "a.txt"

    filtered = store.query(
        [1.0, 0.0, 0.0], top_k=5, user_id=1, document_ids=["d2"]
    )
    assert [result.chunk_id for result in filtered] == ["d2:0"]

    assert store.query([1.0, 0.0, 0.0], top_k=5, user_id=999) == []
    assert store.query([1.0, 0.0, 0.0], top_k=5, user_id=2)[0].chunk_id == "other:0"

    store.delete_document("d1")
    remaining = store.query([1.0, 0.0, 0.0], top_k=5, user_id=1)
    assert [result.chunk_id for result in remaining] == ["d2:0"]


def test_chroma_store_persists_and_deletes_across_instances(tmp_path: Path):
    directory = tmp_path / "chroma"
    store = ChromaVectorStore(directory=directory)
    store.add_chunks(
        ids=["doc:0"],
        embeddings=[[0.1, 0.9, 0.0]],
        documents=["persisted text"],
        metadatas=[make_record("doc", 1, "persisted.txt")],
    )

    reopened = ChromaVectorStore(directory=directory)
    results = reopened.query([0.1, 0.9, 0.0], top_k=1, user_id=1)
    assert len(results) == 1
    assert results[0].content == "persisted text"
    assert results[0].similarity > 0.99

    reopened.delete_document("doc")
    assert reopened.query([0.1, 0.9, 0.0], top_k=1, user_id=1) == []
    assert store.query([0.1, 0.9, 0.0], top_k=1, user_id=1) == []
