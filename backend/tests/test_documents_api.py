from copy import deepcopy

import pymupdf
from docx import Document as DocxDocument

from app.core.config import get_settings


def upload(
    client,
    filename: str,
    content: bytes,
    content_type: str = "application/octet-stream",
    data: dict | None = None,
):
    return client.post(
        "/api/documents",
        files={"file": (filename, content, content_type)},
        data=data or {},
    )


def make_pdf_bytes(pages: list[str]) -> bytes:
    document = pymupdf.open()
    for text in pages:
        page = document.new_page()
        page.insert_text((72, 72), text)
    data = document.tobytes()
    document.close()
    return data


def make_docx_bytes(paragraphs: list[str]) -> bytes:
    document = DocxDocument()
    for paragraph in paragraphs:
        document.add_paragraph(paragraph)
    buffer = __import__("io").BytesIO()
    document.save(buffer)
    return buffer.getvalue()


def stored_upload_files():
    uploads_dir = get_settings().uploads_dir
    if not uploads_dir.exists():
        return []
    return [path for path in uploads_dir.rglob("*") if path.is_file()]


def test_upload_txt_is_processed_and_indexed(client, fake_vector_store):
    content = b"IntelliSearch AI turns documents into searchable knowledge. " * 10
    response = upload(
        client,
        "notes.txt",
        content,
        "text/plain",
        {"chunk_size": "100", "chunk_overlap": "20"},
    )
    assert response.status_code == 201, response.text
    created = response.json()
    assert created["filename"] == "notes.txt"
    assert created["file_type"] == "txt"
    assert created["size_bytes"] == len(content)

    fetched = client.get(f"/api/documents/{created['id']}")
    assert fetched.status_code == 200
    document = fetched.json()
    assert document["status"] == "ready"
    assert document["page_count"] is None
    assert document["chunk_count"] == len(fake_vector_store.chunks)
    assert document["chunk_count"] >= 3
    for chunk_id, record in fake_vector_store.chunks.items():
        assert chunk_id.startswith(f"{created['id']}:")
        assert record["metadata"]["document_id"] == created["id"]
        assert record["metadata"]["filename"] == "notes.txt"
        assert record["metadata"]["page"] == -1

    listed = client.get("/api/documents").json()
    assert [item["id"] for item in listed] == [created["id"]]
    assert stored_upload_files() == []


def test_upload_pdf_tracks_pages(client, fake_vector_store):
    pdf = make_pdf_bytes(
        ["Solar panels convert sunlight into electricity.", "Wind turbines use wind."]
    )
    response = upload(
        client,
        "energy.pdf",
        pdf,
        "application/pdf",
        {"chunk_size": "200", "chunk_overlap": "0"},
    )
    assert response.status_code == 201, response.text
    document_id = response.json()["id"]
    document = client.get(f"/api/documents/{document_id}").json()
    assert document["status"] == "ready"
    assert document["page_count"] == 2
    pages = {
        record["metadata"]["page"] for record in fake_vector_store.chunks.values()
    }
    assert pages == {1, 2}


def test_upload_docx_is_processed(client, fake_vector_store):
    docx_bytes = make_docx_bytes(
        ["RAG combines retrieval with generation.", "Chunking splits long documents."]
    )
    response = upload(
        client,
        "rag.docx",
        docx_bytes,
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    )
    assert response.status_code == 201, response.text
    document = client.get(f"/api/documents/{response.json()['id']}").json()
    assert document["status"] == "ready"
    assert document["page_count"] is None
    assert document["chunk_count"] >= 1
    combined = " ".join(record["document"] for record in fake_vector_store.chunks.values())
    assert "RAG combines retrieval" in combined


def test_upload_rejects_unsupported_type(client):
    response = upload(client, "malware.exe", b"MZ binary", "application/octet-stream")
    assert response.status_code == 415
    assert "Unsupported file type" in response.json()["detail"]
    assert client.get("/api/documents").json() == []
    assert stored_upload_files() == []


def test_upload_rejects_empty_file(client):
    response = upload(client, "empty.txt", b"", "text/plain")
    assert response.status_code == 422
    assert "empty" in response.json()["detail"].lower()
    assert client.get("/api/documents").json() == []
    assert stored_upload_files() == []


def test_upload_rejects_oversized_file(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "max_upload_size_mb", 0)
    response = upload(client, "big.txt", b"some content", "text/plain")
    assert response.status_code == 413
    assert "larger than" in response.json()["detail"]
    assert client.get("/api/documents").json() == []
    assert stored_upload_files() == []


def test_duplicate_upload_is_rejected(client):
    content = b"Duplicate detection uses a SHA-256 content hash."
    first = upload(client, "notes.txt", content, "text/plain")
    assert first.status_code == 201
    second = upload(client, "renamed.txt", content, "text/plain")
    assert second.status_code == 409
    assert "notes.txt" in second.json()["detail"]
    assert len(client.get("/api/documents").json()) == 1


def test_invalid_chunk_settings_are_rejected(client):
    bad_overlap = upload(
        client,
        "notes.txt",
        b"some text",
        "text/plain",
        {"chunk_size": "200", "chunk_overlap": "200"},
    )
    assert bad_overlap.status_code == 422
    assert "smaller than the chunk size" in bad_overlap.json()["detail"]

    too_small = upload(
        client, "notes.txt", b"some text", "text/plain", {"chunk_size": "20"}
    )
    assert too_small.status_code == 422
    assert client.get("/api/documents").json() == []


def test_unreadable_text_marks_document_failed(client, fake_vector_store):
    response = upload(client, "blank.txt", b"   \n\t \x00\x01  ", "text/plain")
    assert response.status_code == 201
    document = client.get(f"/api/documents/{response.json()['id']}").json()
    assert document["status"] == "failed"
    assert "No readable text" in document["error_message"]
    assert document["chunk_count"] == 0
    assert fake_vector_store.chunks == {}
    assert stored_upload_files() == []


def test_corrupt_pdf_marks_document_failed(client):
    response = upload(client, "broken.pdf", b"not a real pdf", "application/pdf")
    assert response.status_code == 201
    document = client.get(f"/api/documents/{response.json()['id']}").json()
    assert document["status"] == "failed"
    assert "PDF" in document["error_message"]


def test_failed_upload_can_be_retried(client):
    blank = b"   \n  "
    first = upload(client, "blank.txt", blank, "text/plain")
    assert first.status_code == 201
    assert client.get(f"/api/documents/{first.json()['id']}").json()["status"] == "failed"
    second = upload(client, "blank.txt", blank, "text/plain")
    assert second.status_code == 201
    assert len(client.get("/api/documents").json()) == 2


def test_delete_document_removes_vectors_and_row(client, fake_vector_store):
    response = upload(client, "notes.txt", b"Deletable content here.", "text/plain")
    document_id = response.json()["id"]
    assert fake_vector_store.chunks

    deleted = client.delete(f"/api/documents/{document_id}")
    assert deleted.status_code == 204
    assert document_id in fake_vector_store.deleted_documents
    assert fake_vector_store.chunks == {}
    assert client.get(f"/api/documents/{document_id}").status_code == 404
    assert client.get("/api/documents").json() == []


def test_delete_failure_preserves_document_graph_vectors_and_original(
    client,
    fake_vector_store,
    monkeypatch,
):
    response = upload(
        client,
        "preserved.txt",
        b"RAG uses embeddings.",
        "text/plain",
    )
    assert response.status_code == 201
    document_id = response.json()["id"]
    vectors_before = deepcopy(fake_vector_store.chunks)
    graph_before = client.get(
        "/api/graph", params={"document_id": document_id}
    ).json()
    original_before = client.get(f"/api/documents/{document_id}/file")
    assert original_before.status_code == 200

    def fail_vector_deletion(_document_id: str) -> None:
        raise RuntimeError("simulated vector store failure")

    monkeypatch.setattr(
        fake_vector_store,
        "delete_document",
        fail_vector_deletion,
    )
    deleted = client.delete(f"/api/documents/{document_id}")

    assert deleted.status_code == 503
    assert client.get(f"/api/documents/{document_id}").status_code == 200
    assert fake_vector_store.chunks == vectors_before
    assert (
        client.get("/api/graph", params={"document_id": document_id}).json()
        == graph_before
    )
    original_after = client.get(f"/api/documents/{document_id}/file")
    assert original_after.status_code == 200
    assert original_after.content == original_before.content


def test_missing_document_returns_404(client):
    assert client.get("/api/documents/does-not-exist").status_code == 404
    assert client.delete("/api/documents/does-not-exist").status_code == 404


def test_upload_sanitizes_filenames(client):
    response = upload(client, "../../evil.txt", b"Path traversal attempt.", "text/plain")
    assert response.status_code == 201
    assert response.json()["filename"] == "evil.txt"
    assert stored_upload_files() == []


def test_document_chunks_endpoint_returns_ordered_indexed_text(
    client, fake_vector_store
):
    content = (
        b"Solar panels convert sunlight into electricity. "
        b"Wind turbines generate power from moving air. "
        b"Batteries store energy for later use. "
    ) * 4
    response = upload(
        client,
        "energy.txt",
        content,
        "text/plain",
        {"chunk_size": "100", "chunk_overlap": "20"},
    )
    assert response.status_code == 201, response.text
    document_id = response.json()["id"]

    detail = client.get(f"/api/documents/{document_id}/chunks")
    assert detail.status_code == 200, detail.text
    body = detail.json()
    assert body["document"]["id"] == document_id
    assert body["document"]["status"] == "ready"
    assert body["total_chunks"] == body["document"]["chunk_count"]
    assert body["total_chunks"] >= 3
    indexes = [chunk["chunk_index"] for chunk in body["chunks"]]
    assert indexes == sorted(indexes)
    assert all(chunk["page"] is None for chunk in body["chunks"])
    assert any("Solar panels" in chunk["content"] for chunk in body["chunks"])


def test_document_chunks_endpoint_keeps_pdf_pages_and_paginates(client):
    pdf = make_pdf_bytes(
        ["Solar panels convert sunlight into electricity.", "Wind turbines use wind."]
    )
    response = upload(
        client,
        "energy.pdf",
        pdf,
        "application/pdf",
        {"chunk_size": "200", "chunk_overlap": "0"},
    )
    document_id = response.json()["id"]

    detail = client.get(f"/api/documents/{document_id}/chunks").json()
    assert detail["total_chunks"] == 2
    assert [chunk["page"] for chunk in detail["chunks"]] == [1, 2]

    page = client.get(
        f"/api/documents/{document_id}/chunks", params={"limit": 1, "offset": 1}
    ).json()
    assert len(page["chunks"]) == 1
    assert page["total_chunks"] == 2
    assert page["chunks"][0]["page"] == 2
    assert page["chunks"][0]["chunk_index"] == 1


def test_document_chunks_endpoint_404_and_failed_document(client):
    assert client.get("/api/documents/does-not-exist/chunks").status_code == 404

    failed = upload(client, "blank.txt", b"   \n ", "text/plain")
    document_id = failed.json()["id"]
    body = client.get(f"/api/documents/{document_id}/chunks").json()
    assert body["document"]["status"] == "failed"
    assert body["chunks"] == []
    assert body["total_chunks"] == 0


def test_document_chunks_endpoint_maps_vector_store_failure_to_503(
    client, fake_vector_store, monkeypatch
):
    response = upload(client, "notes.txt", b"Some readable notes here.", "text/plain")
    document_id = response.json()["id"]

    def fail(*args, **kwargs):
        raise RuntimeError("chroma exploded with internals")

    monkeypatch.setattr(fake_vector_store, "get_document_chunks", fail)
    failed = client.get(f"/api/documents/{document_id}/chunks")
    assert failed.status_code == 503
    assert "chroma exploded" not in failed.text
