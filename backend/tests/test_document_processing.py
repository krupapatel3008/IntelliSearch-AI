import io
from pathlib import Path

import pytest

from app.services.document_processing import (
    DocumentProcessingError,
    ExtractedPage,
    chunk_pages,
    chunk_text,
    clean_text,
    extract_pages,
)
from app.services.document_service import (
    InvalidChunkSettingsError,
    UnsupportedFileTypeError,
    file_type_for,
    resolve_chunk_settings,
    sanitize_filename,
)


def test_clean_text_normalizes_whitespace_and_control_chars():
    raw = "  Hello\t\tworld  \r\n\r\n\r\n\r\nSecond\x00 line\x07  "
    assert clean_text(raw) == "Hello world\n\nSecond line"


def test_chunk_text_splits_with_overlap_and_prefers_boundaries():
    text = "word " * 60
    chunks = chunk_text(text, chunk_size=100, chunk_overlap=20)
    assert len(chunks) > 1
    for chunk in chunks:
        assert len(chunk) <= 100
    assert chunks[0].startswith("word")
    assert any(chunks[0][-10:].strip() in chunk for chunk in chunks[1:])


def test_chunk_text_empty_and_invalid_settings():
    assert chunk_text("   \n  ", chunk_size=100, chunk_overlap=10) == []
    with pytest.raises(ValueError):
        chunk_text("hello", chunk_size=100, chunk_overlap=100)
    with pytest.raises(ValueError):
        chunk_text("hello", chunk_size=0, chunk_overlap=0)


def test_chunk_pages_preserves_page_numbers_and_enforces_limit():
    pages = [
        ExtractedPage(page_number=1, text="First page content."),
        ExtractedPage(page_number=2, text="Second page content."),
    ]
    chunks = chunk_pages(pages, chunk_size=100, chunk_overlap=0, max_chunks=10)
    assert [(chunk.page_number, chunk.content) for chunk in chunks] == [
        (1, "First page content."),
        (2, "Second page content."),
    ]
    with pytest.raises(DocumentProcessingError):
        chunk_pages(pages, chunk_size=100, chunk_overlap=0, max_chunks=1)


def test_extract_txt_handles_utf8_and_legacy_encodings(tmp_path: Path):
    utf8 = tmp_path / "utf8.txt"
    utf8.write_text("Café notes", encoding="utf-8")
    pages, page_count = extract_pages(utf8, "txt")
    assert pages == [ExtractedPage(page_number=None, text="Café notes")]
    assert page_count is None

    cp1252 = tmp_path / "legacy.txt"
    cp1252.write_bytes("Smart quote – test".encode("cp1252"))
    pages, _ = extract_pages(cp1252, "txt")
    assert "test" in pages[0].text


def test_extract_pdf_and_docx(tmp_path: Path):
    import pymupdf
    from docx import Document as DocxDocument

    pdf_path = tmp_path / "sample.pdf"
    document = pymupdf.open()
    for text in ("First page text", "Second page text"):
        page = document.new_page()
        page.insert_text((72, 72), text)
    document.save(str(pdf_path))
    document.close()
    pages, page_count = extract_pages(pdf_path, "pdf")
    assert page_count == 2
    assert [page.page_number for page in pages] == [1, 2]
    assert "First page text" in pages[0].text

    docx_path = tmp_path / "sample.docx"
    docx_doc = DocxDocument()
    docx_doc.add_paragraph("Docx paragraph text")
    docx_doc.save(str(docx_path))
    pages, page_count = extract_pages(docx_path, "docx")
    assert page_count is None
    assert pages[0].page_number is None
    assert "Docx paragraph text" in pages[0].text


def test_extract_pages_rejects_corrupt_pdf(tmp_path: Path):
    bad_pdf = tmp_path / "bad.pdf"
    bad_pdf.write_bytes(b"not a pdf")
    with pytest.raises(DocumentProcessingError):
        extract_pages(bad_pdf, "pdf")


def test_extract_docx_includes_tables(tmp_path: Path):
    from docx import Document as DocxDocument

    docx_path = tmp_path / "table.docx"
    docx_doc = DocxDocument()
    table = docx_doc.add_table(rows=1, cols=2)
    table.cell(0, 0).text = "Metric"
    table.cell(0, 1).text = "Value"
    docx_doc.save(str(docx_path))
    pages, _ = extract_pages(docx_path, "docx")
    assert "Metric | Value" in pages[0].text


def test_sanitize_filename_blocks_path_traversal():
    assert sanitize_filename("../../etc/passwd.txt") == "passwd.txt"
    assert sanitize_filename("C:\\Users\\me\\report.pdf") == "report.pdf"
    assert sanitize_filename("   ") == "untitled"
    assert sanitize_filename("...") == "untitled"
    long_name = "a" * 300 + ".txt"
    assert len(sanitize_filename(long_name)) == 255


def test_file_type_for_validates_extension():
    assert file_type_for("notes.TXT") == "txt"
    assert file_type_for("paper.pdf") == "pdf"
    assert file_type_for("plan.docx") == "docx"
    with pytest.raises(UnsupportedFileTypeError):
        file_type_for("script.exe")
    with pytest.raises(UnsupportedFileTypeError):
        file_type_for("noextension")


def test_resolve_chunk_settings():
    size, overlap = resolve_chunk_settings(500, 50)
    assert (size, overlap) == (500, 50)
    with pytest.raises(InvalidChunkSettingsError):
        resolve_chunk_settings(50, 10)
    with pytest.raises(InvalidChunkSettingsError):
        resolve_chunk_settings(4001, 10)
    with pytest.raises(InvalidChunkSettingsError):
        resolve_chunk_settings(500, 500)
    with pytest.raises(InvalidChunkSettingsError):
        resolve_chunk_settings(500, -1)
    with pytest.raises(InvalidChunkSettingsError):
        resolve_chunk_settings(500, 1001)


def test_embedding_service_handles_empty_input_without_loading_model():
    from app.services.embedding_service import EmbeddingService

    service = EmbeddingService(model_name="not-loaded-for-empty-input")
    assert service.embed_texts([]) == []
    assert service._model is None
