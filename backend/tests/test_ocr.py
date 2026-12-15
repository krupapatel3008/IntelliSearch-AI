from __future__ import annotations

import pymupdf
import pytest
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from app.core.config import get_settings
from app.models.user import User
from app.services import rag_service
from app.services.document_processing import (
    DocumentProcessingError,
    OcrConfig,
    extract_document,
)
from tests.test_chat_api import (
    FakeLLMClient,
    create_conversation,
    parse_sse,
    use_fake_llm,
)
from tests.test_documents_api import (
    make_pdf_bytes,
    stored_upload_files,
    upload,
)

OCR_LINES = [
    "Tesseract reads scanned documents and invoices.",
    "Solar panels convert sunlight into electricity.",
    "IntelliSearch indexes recognized text for retrieval.",
]


def render_image_bytes(
    text_lines: list[str], *, fmt: str = "png", fontsize: int = 22
) -> bytes:
    document = pymupdf.open()
    height = max(300, 120 + len(text_lines) * fontsize * 2)
    page = document.new_page(width=612, height=height)
    for index, line in enumerate(text_lines):
        page.insert_text(
            (50, 80 + index * fontsize * 2), line, fontsize=fontsize
        )
    pixmap = page.get_pixmap(dpi=200, alpha=False)
    data = (
        pixmap.tobytes("jpg", jpg_quality=92)
        if fmt == "jpg"
        else pixmap.tobytes("png")
    )
    document.close()
    return data


def make_scanned_pdf_bytes(
    image_pages: list[bytes], *, leading_text_pages: list[str] | None = None
) -> bytes:
    document = pymupdf.open()
    for text in leading_text_pages or []:
        page = document.new_page()
        page.insert_text((72, 72), text)
    for image_bytes in image_pages:
        image = pymupdf.open(stream=image_bytes, filetype="png")
        rect = image[0].rect
        page = document.new_page(width=rect.width, height=rect.height)
        page.insert_image(page.rect, stream=image_bytes)
        image.close()
    data = document.tobytes()
    document.close()
    return data


def make_blank_png_bytes() -> bytes:
    document = pymupdf.open()
    page = document.new_page(width=400, height=200)
    pixmap = page.get_pixmap(dpi=100, alpha=False)
    data = pixmap.tobytes("png")
    document.close()
    return data


def test_extract_png_and_jpg_images_with_tesseract_ocr(tmp_path):
    for filename, fmt, file_type in (
        ("scan.png", "png", "png"),
        ("scan.jpg", "jpg", "jpg"),
        ("scan.jpeg", "jpg", "jpeg"),
    ):
        path = tmp_path / filename
        path.write_bytes(render_image_bytes(OCR_LINES, fmt=fmt))
        result = extract_document(
            path, file_type, ocr=OcrConfig(language="eng", dpi=200, timeout=30)
        )
        assert result.ocr_used is True
        assert result.ocr_page_count == 1
        assert result.page_count == 1
        assert [page.page_number for page in result.pages] == [1]
        text = result.pages[0].text
        assert "Tesseract reads scanned documents and invoices." in text
        assert "Solar panels convert sunlight into electricity." in text


def test_extract_scanned_pdf_uses_ocr_and_preserves_page_numbers(tmp_path):
    pdf_bytes = make_scanned_pdf_bytes(
        [
            render_image_bytes([OCR_LINES[0]]),
            render_image_bytes([OCR_LINES[1]]),
        ]
    )
    path = tmp_path / "scanned.pdf"
    path.write_bytes(pdf_bytes)
    result = extract_document(path, "pdf", ocr=OcrConfig(timeout=30))
    assert result.page_count == 2
    assert result.ocr_used is True
    assert result.ocr_page_count == 2
    assert [page.page_number for page in result.pages] == [1, 2]
    assert "scanned documents" in result.pages[0].text.lower()
    assert "sunlight" in result.pages[1].text.lower()


def test_mixed_pdf_only_ocrs_image_only_pages(tmp_path):
    pdf_bytes = make_scanned_pdf_bytes(
        [render_image_bytes([OCR_LINES[1]])],
        leading_text_pages=["Digital text page stays on the normal extraction path."],
    )
    path = tmp_path / "mixed.pdf"
    path.write_bytes(pdf_bytes)
    result = extract_document(path, "pdf", ocr=OcrConfig(timeout=30))
    assert result.page_count == 2
    assert result.ocr_used is True
    assert result.ocr_page_count == 1
    assert [page.page_number for page in result.pages] == [1, 2]
    assert "normal extraction path" in result.pages[0].text
    assert "sunlight" in result.pages[1].text.lower()


def test_text_pdf_does_not_invoke_ocr_or_require_tesseract(tmp_path):
    path = tmp_path / "text.pdf"
    path.write_bytes(
        make_pdf_bytes(["Normal text PDFs keep the fast extraction path."])
    )
    result = extract_document(
        path, "pdf", ocr=OcrConfig(tesseract_cmd="/nonexistent/tesseract")
    )
    assert result.ocr_used is False
    assert result.ocr_page_count == 0
    assert result.page_count == 1
    assert "fast extraction path" in result.pages[0].text


def test_missing_tesseract_produces_clear_ocr_error(tmp_path):
    path = tmp_path / "scanned.pdf"
    path.write_bytes(make_scanned_pdf_bytes([render_image_bytes([OCR_LINES[0]])]))
    with pytest.raises(DocumentProcessingError) as exc_info:
        extract_document(
            path, "pdf", ocr=OcrConfig(tesseract_cmd="/nonexistent/tesseract")
        )
    message = str(exc_info.value)
    assert "OCR failed on page 1" in message
    assert "Tesseract" in message


def test_upload_scanned_pdf_reports_missing_tesseract_error(
    client, fake_vector_store, monkeypatch
):
    monkeypatch.setattr(
        get_settings(), "tesseract_cmd", "/nonexistent/tesseract"
    )
    pdf_bytes = make_scanned_pdf_bytes([render_image_bytes([OCR_LINES[0]])])
    response = upload(client, "scanned.pdf", pdf_bytes, "application/pdf")
    assert response.status_code == 201, response.text
    document = client.get(f"/api/documents/{response.json()['id']}").json()
    assert document["status"] == "failed"
    assert document["error_message"] is not None
    assert "OCR" in document["error_message"]
    assert "Tesseract" in document["error_message"]
    assert document["chunk_count"] == 0
    assert document["ocr_used"] is False
    assert fake_vector_store.chunks == {}
    assert stored_upload_files() == []


def test_upload_png_is_indexed_with_ocr_metadata_and_duplicate_is_rejected(
    client, fake_vector_store
):
    image_bytes = render_image_bytes(OCR_LINES)
    response = upload(
        client,
        "scan.png",
        image_bytes,
        "image/png",
        {"chunk_size": "200", "chunk_overlap": "0"},
    )
    assert response.status_code == 201, response.text
    created = response.json()
    assert created["file_type"] == "png"
    document_id = created["id"]

    document = client.get(f"/api/documents/{document_id}").json()
    assert document["status"] == "ready"
    assert document["page_count"] == 1
    assert document["ocr_used"] is True
    assert document["ocr_page_count"] == 1
    assert document["chunk_count"] >= 1

    detail = client.get(f"/api/documents/{document_id}/chunks").json()
    assert detail["total_chunks"] == document["chunk_count"]
    combined = " ".join(chunk["content"] for chunk in detail["chunks"])
    assert "Tesseract reads scanned documents and invoices." in combined
    assert "Solar panels convert sunlight into electricity." in combined
    assert all(chunk["page"] == 1 for chunk in detail["chunks"])

    for record in fake_vector_store.chunks.values():
        assert record["metadata"]["page"] == 1
        assert record["metadata"]["document_id"] == document_id

    graph_before = client.get("/api/graph").json()

    duplicate = upload(client, "scan-copy.png", image_bytes, "image/png")
    assert duplicate.status_code == 409
    assert len(client.get("/api/documents").json()) == 1
    assert len(fake_vector_store.chunks) == document["chunk_count"]
    assert client.get("/api/graph").json()["stats"] == graph_before["stats"]
    assert stored_upload_files() == []


def test_upload_scanned_pdf_indexes_pages_and_ocr_flags(client, fake_vector_store):
    pdf_bytes = make_scanned_pdf_bytes(
        [
            render_image_bytes([OCR_LINES[0]]),
            render_image_bytes([OCR_LINES[1]]),
        ]
    )
    response = upload(
        client,
        "scanned.pdf",
        pdf_bytes,
        "application/pdf",
        {"chunk_size": "200", "chunk_overlap": "0"},
    )
    assert response.status_code == 201, response.text
    document_id = response.json()["id"]

    document = client.get(f"/api/documents/{document_id}").json()
    assert document["status"] == "ready"
    assert document["page_count"] == 2
    assert document["ocr_used"] is True
    assert document["ocr_page_count"] == 2

    detail = client.get(f"/api/documents/{document_id}/chunks").json()
    assert [chunk["page"] for chunk in detail["chunks"]] == [1, 2]
    assert "scanned documents" in detail["chunks"][0]["content"].lower()
    assert "sunlight" in detail["chunks"][1]["content"].lower()
    pages = {
        record["metadata"]["page"]
        for record in fake_vector_store.chunks.values()
    }
    assert pages == {1, 2}
    assert stored_upload_files() == []


def test_upload_text_document_reports_no_ocr(client):
    response = upload(
        client,
        "notes.txt",
        b"IntelliSearch AI uses FastAPI.",
        "text/plain",
    )
    assert response.status_code == 201
    document = client.get(f"/api/documents/{response.json()['id']}").json()
    assert document["status"] == "ready"
    assert document["ocr_used"] is False
    assert document["ocr_page_count"] == 0


def test_ocr_text_is_retrievable_through_rag(
    client, db_engine, fake_embedder, fake_vector_store, monkeypatch
):
    image_bytes = render_image_bytes(OCR_LINES)
    response = upload(
        client,
        "scan.png",
        image_bytes,
        "image/png",
        {"chunk_size": "300", "chunk_overlap": "0"},
    )
    assert response.status_code == 201, response.text
    document_id = response.json()["id"]
    assert client.get(f"/api/documents/{document_id}").json()["status"] == "ready"

    SessionLocal = sessionmaker(bind=db_engine)
    with SessionLocal() as db:
        user = db.scalar(select(User))
        assert user is not None
        retrieved = rag_service.retrieve_chunks(
            db,
            user.id,
            "Tesseract scanned documents invoices",
            top_k=3,
            embedder=fake_embedder,
            vector_store=fake_vector_store,
        )
    assert retrieved, "OCR-generated text should be retrievable via RAG"
    assert any(
        "Tesseract reads scanned documents and invoices." in chunk.content
        for chunk in retrieved
    )
    assert all(chunk.document_id == document_id for chunk in retrieved)
    assert all(chunk.page == 1 for chunk in retrieved)

    fake_llm = FakeLLMClient(("Tesseract reads scanned documents and invoices [1].",))
    use_fake_llm(monkeypatch, fake_llm)
    conversation_id = create_conversation(client)
    chat = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={
            "content": "What does Tesseract read?",
            "provider": "openai",
            "model": "gpt-test",
            "mode": "documents",
            "top_k": 3,
        },
    )
    assert chat.status_code == 200, chat.text
    events = parse_sse(chat.text)
    assert events[-1][0] == "done"
    done = events[-1][1]["message"]
    assert done["citations"]
    assert done["citations"][0]["document_id"] == document_id
    assert done["citations"][0]["page"] == 1


def test_ocr_disabled_rejects_images_but_text_pdf_still_works(
    client, monkeypatch
):
    monkeypatch.setattr(get_settings(), "ocr_enabled", False)
    image_response = upload(
        client, "scan.png", render_image_bytes(OCR_LINES), "image/png"
    )
    assert image_response.status_code == 201
    failed = client.get(f"/api/documents/{image_response.json()['id']}").json()
    assert failed["status"] == "failed"
    assert "OCR is disabled" in failed["error_message"]

    pdf_response = upload(
        client,
        "text.pdf",
        make_pdf_bytes(["Plain digital text works with OCR disabled."]),
        "application/pdf",
    )
    assert pdf_response.status_code == 201
    ready = client.get(f"/api/documents/{pdf_response.json()['id']}").json()
    assert ready["status"] == "ready"
    assert ready["ocr_used"] is False
    assert ready["ocr_page_count"] == 0


def test_blank_image_fails_with_clear_ocr_message(client, fake_vector_store):
    response = upload(
        client, "blank.png", make_blank_png_bytes(), "image/png"
    )
    assert response.status_code == 201
    document = client.get(f"/api/documents/{response.json()['id']}").json()
    assert document["status"] == "failed"
    assert "OCR" in document["error_message"]
    assert document["chunk_count"] == 0
    assert fake_vector_store.chunks == {}
    assert stored_upload_files() == []
