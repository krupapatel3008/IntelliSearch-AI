from app.services.vector_store import VectorSearchResult
from tests.test_documents_api import make_pdf_bytes, upload


def upload_ready(
    client,
    filename: str,
    content: bytes,
    content_type: str = "text/plain",
    data: dict | None = None,
) -> str:
    response = upload(
        client,
        filename,
        content,
        content_type,
        data or {"chunk_size": "200", "chunk_overlap": "0"},
    )
    assert response.status_code == 201, response.text
    document_id = response.json()["id"]
    document = client.get(f"/api/documents/{document_id}").json()
    assert document["status"] == "ready", document
    return document_id


def test_semantic_search_ranks_chunks_with_similarity_and_metadata(client):
    energy_id = upload_ready(
        client,
        "energy.txt",
        b"Solar panels convert sunlight into electricity. Wind turbines use wind.",
    )
    cooking_id = upload_ready(
        client,
        "cooking.txt",
        b"Boil pasta in salted water. Add tomato sauce and basil.",
    )

    response = client.post(
        "/api/search/semantic",
        json={"query": "solar panels convert sunlight", "top_k": 2},
    )

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["query"] == "solar panels convert sunlight"
    assert body["top_k"] == 2
    results = body["results"]
    assert 1 <= len(results) <= 2
    top = results[0]
    assert top["document_id"] == energy_id
    assert top["filename"] == "energy.txt"
    assert top["file_type"] == "txt"
    assert top["page"] is None
    assert top["chunk_index"] == 0
    assert "Solar panels" in top["content"]
    assert 0.0 < top["similarity"] <= 1.0
    assert [item["similarity"] for item in results] == sorted(
        (item["similarity"] for item in results), reverse=True
    )
    if len(results) == 2:
        assert results[0]["similarity"] > results[1]["similarity"]
        assert results[1]["document_id"] == cooking_id
    ranked = client.post(
        "/api/search/semantic",
        json={"query": "solar panels convert sunlight", "top_k": 1},
    ).json()
    assert [item["document_id"] for item in ranked["results"]] == [energy_id]


def test_semantic_search_returns_pdf_page_number(client):
    pdf = make_pdf_bytes(
        ["Solar panels convert sunlight into electricity.", "Wind turbines use wind."]
    )
    document_id = upload_ready(
        client,
        "energy.pdf",
        pdf,
        "application/pdf",
        {"chunk_size": "200", "chunk_overlap": "0"},
    )

    body = client.post(
        "/api/search/semantic",
        json={"query": "wind turbines use wind", "top_k": 2},
    ).json()

    top = body["results"][0]
    assert top["document_id"] == document_id
    assert top["filename"] == "energy.pdf"
    assert top["page"] == 2
    assert "Wind turbines" in top["content"]


def test_semantic_search_respects_document_filter_and_top_k(client):
    first_id = upload_ready(
        client,
        "solar.txt",
        b"Solar panels convert sunlight into electricity.",
    )
    upload_ready(
        client,
        "solar-copy.txt",
        b"Solar rooftops use photovoltaic panels to make electricity.",
    )

    filtered = client.post(
        "/api/search/semantic",
        json={
            "query": "solar panels electricity",
            "top_k": 10,
            "document_ids": [first_id],
        },
    ).json()
    assert {item["document_id"] for item in filtered["results"]} == {first_id}

    limited = client.post(
        "/api/search/semantic",
        json={"query": "solar panels electricity", "top_k": 1},
    ).json()
    assert len(limited["results"]) == 1


def test_semantic_search_validates_input(client):
    assert (
        client.post("/api/search/semantic", json={"query": "   "}).status_code == 422
    )
    assert (
        client.post("/api/search/semantic", json={"query": "x" * 2001}).status_code
        == 422
    )
    assert (
        client.post(
            "/api/search/semantic", json={"query": "hi", "top_k": 0}
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/search/semantic", json={"query": "hi", "top_k": 51}
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/search/semantic",
            json={"query": "hi", "document_ids": ["x" * 65]},
        ).status_code
        == 422
    )

    trimmed = client.post("/api/search/semantic", json={"query": "  solar  "})
    assert trimmed.status_code == 200
    assert trimmed.json()["query"] == "solar"
    assert trimmed.json()["results"] == []


def test_semantic_search_ignores_stale_chunks_and_failed_documents(
    client, fake_vector_store
):
    failed = upload(client, "blank.txt", b"   \n  ", "text/plain")
    assert failed.status_code == 201
    assert failed.json()["id"]

    fake_vector_store.add_chunks(
        ids=["stale:0"],
        embeddings=[[1.0] + [0.0] * 4095],
        documents=["orphaned solar chunk"],
        metadatas=[
            {
                "user_id": 1,
                "document_id": "missing-doc",
                "filename": "ghost.txt",
                "chunk_index": 0,
                "page": -1,
            }
        ],
    )

    body = client.post(
        "/api/search/semantic", json={"query": "solar", "top_k": 5}
    ).json()
    assert body["results"] == []


def test_semantic_search_maps_store_failure_to_503_without_internals(
    client, fake_vector_store
):
    upload_ready(client, "notes.txt", b"Some searchable content about planets.")

    fake_vector_store.fail_query = True
    response = client.post(
        "/api/search/semantic", json={"query": "planets", "top_k": 5}
    )

    assert response.status_code == 503
    assert "Simulated vector store" not in response.text
    assert "Could not search your documents" in response.json()["detail"]


def test_semantic_search_excludes_deleted_document(client, fake_vector_store):
    document_id = upload_ready(
        client, "notes.txt", b"Unique searchable content about volcanoes."
    )
    before = client.post(
        "/api/search/semantic", json={"query": "volcanoes", "top_k": 5}
    ).json()
    assert before["results"]

    assert client.delete(f"/api/documents/{document_id}").status_code == 204

    after = client.post(
        "/api/search/semantic", json={"query": "volcanoes", "top_k": 5}
    ).json()
    assert after["results"] == []
    assert fake_vector_store.chunks == {}
