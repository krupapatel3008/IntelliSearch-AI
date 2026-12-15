from __future__ import annotations

import logging
import os
import re
import shutil
import subprocess
import tempfile
from collections.abc import Iterator, Sequence
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any

from sqlalchemy.orm import Session, sessionmaker

from app.core.config import get_settings
from app.database.base import utcnow
from app.models.document import Document, PPT_FILE_TYPES
from app.services import document_service, graph_service, ocr_service
from app.services.protocols import Embedder, VectorStore

logger = logging.getLogger(__name__)

TEXT_EXTENSIONS = (
    ".pdf",
    ".txt",
    ".docx",
    ".ppt",
    ".pptx",
    ".png",
    ".jpg",
    ".jpeg",
    ".webp",
)
IMAGE_FILE_TYPES = ("png", "jpg", "jpeg", "webp")
MAX_CONTROL_CHARS = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
INLINE_WHITESPACE = re.compile(r"[ \t\f\v]+")
MULTI_NEWLINES = re.compile(r"\n{3,}")
FALLBACK_LIBREOFFICE_PATHS = (
    "/Applications/LibreOffice.app/Contents/MacOS/soffice",
    "/opt/homebrew/bin/soffice",
    "/usr/local/bin/soffice",
    "/usr/bin/soffice",
    "/usr/bin/libreoffice",
)


class DocumentProcessingError(Exception):
    """Raised when a document cannot be turned into readable text chunks."""

    def __init__(self, message: str, *, ocr_status: str | None = None) -> None:
        super().__init__(message)
        self.ocr_status = ocr_status


@dataclass(frozen=True)
class ExtractedPage:
    page_number: int | None
    text: str


@dataclass(frozen=True)
class OcrConfig:
    enabled: bool = True
    language: str = "eng"
    dpi: int = 200
    timeout: float = 60.0
    tesseract_cmd: str = "tesseract"


@dataclass(frozen=True)
class ExtractionResult:
    pages: list[ExtractedPage]
    page_count: int | None
    ocr_used: bool = False
    ocr_page_count: int = 0
    ocr_status: str | None = None
    ocr_confidence: float | None = None
    slide_count: int | None = None
    extraction_method: str | None = None


@dataclass(frozen=True)
class IndexedChunk:
    chunk_index: int
    page_number: int | None
    content: str


def clean_text(text: str) -> str:
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = MAX_CONTROL_CHARS.sub("", text)
    lines = [INLINE_WHITESPACE.sub(" ", line).strip() for line in text.split("\n")]
    cleaned = "\n".join(lines)
    cleaned = MULTI_NEWLINES.sub("\n\n", cleaned)
    return cleaned.strip()


def _decode_text_bytes(raw: bytes) -> str:
    if raw.startswith(b"\xff\xfe") or raw.startswith(b"\xfe\xff"):
        try:
            return raw.decode("utf-16")
        except UnicodeDecodeError:
            pass
    for encoding in ("utf-8-sig", "cp1252", "latin-1"):
        try:
            return raw.decode(encoding)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", errors="ignore")


def _mean_confidence(values: Sequence[float]) -> float | None:
    if not values:
        return None
    return round(sum(values) / len(values), 1)


def _extract_pdf(
    file_path: Path, *, ocr: OcrConfig | None = None
) -> ExtractionResult:
    import pymupdf

    try:
        document = pymupdf.open(str(file_path))
    except Exception as exc:
        raise DocumentProcessingError(
            "Could not open this PDF. The file may be corrupted or password protected."
        ) from exc

    try:
        if document.needs_pass:
            raise DocumentProcessingError(
                "This PDF is password protected and cannot be read."
            )
        pages: list[ExtractedPage] = []
        ocr_pages = 0
        confidences: list[float] = []
        for index, page in enumerate(document):
            page_number = index + 1
            text = page.get_text("text")
            needs_ocr = (
                ocr is not None
                and ocr.enabled
                and not clean_text(text)
                and bool(page.get_images(full=True))
            )
            if needs_ocr:
                try:
                    result = ocr_service.ocr_pdf_page_with_confidence(
                        page,
                        language=ocr.language,
                        dpi=ocr.dpi,
                        timeout=ocr.timeout,
                        tesseract_cmd=ocr.tesseract_cmd,
                    )
                except ocr_service.OCRError as exc:
                    raise DocumentProcessingError(
                        f"OCR failed on page {page_number} of this PDF: {exc}",
                        ocr_status="failed",
                    ) from exc
                text = result.text
                if result.confidence is not None:
                    confidences.append(result.confidence)
                ocr_pages += 1
                logger.info(
                    "OCR processed page %s of %s (%s page(s) OCR so far)",
                    page_number,
                    file_path.name,
                    ocr_pages,
                )
            pages.append(ExtractedPage(page_number=page_number, text=text))
        return ExtractionResult(
            pages=pages,
            page_count=document.page_count,
            ocr_used=ocr_pages > 0,
            ocr_page_count=ocr_pages,
            ocr_status="completed" if ocr_pages > 0 else None,
            ocr_confidence=_mean_confidence(confidences),
            extraction_method="pdf_ocr" if ocr_pages > 0 else "pdf_text",
        )
    finally:
        document.close()


def _extract_image(file_path: Path, *, ocr: OcrConfig) -> ExtractionResult:
    if not ocr.enabled:
        raise DocumentProcessingError(
            "OCR is disabled in the backend configuration, so image documents cannot be processed.",
            ocr_status="failed",
        )
    try:
        result = ocr_service.ocr_image_file_with_confidence(
            file_path,
            language=ocr.language,
            timeout=ocr.timeout,
            tesseract_cmd=ocr.tesseract_cmd,
        )
    except ocr_service.OCRError as exc:
        raise DocumentProcessingError(
            f"OCR failed on this image: {exc}", ocr_status="failed"
        ) from exc
    if not clean_text(result.text):
        raise DocumentProcessingError(
            "OCR ran on this image but no readable text could be recognized. "
            "Try a clearer scan or image.",
            ocr_status="no_text",
        )
    return ExtractionResult(
        pages=[ExtractedPage(page_number=1, text=result.text)],
        page_count=1,
        ocr_used=True,
        ocr_page_count=1,
        ocr_status="completed",
        ocr_confidence=result.confidence,
        extraction_method="image_ocr",
    )


def _iter_ppt_picture_blobs(shapes: Any) -> Iterator[tuple[bytes, str]]:
    from pptx.enum.shapes import MSO_SHAPE_TYPE

    for shape in shapes:
        if shape.shape_type == MSO_SHAPE_TYPE.GROUP:
            yield from _iter_ppt_picture_blobs(shape.shapes)
            continue
        if shape.shape_type not in (
            MSO_SHAPE_TYPE.PICTURE,
            MSO_SHAPE_TYPE.LINKED_PICTURE,
        ):
            continue
        try:
            image = shape.image
            blob = image.blob
            extension = (image.ext or "png").lower().lstrip(".")
        except Exception:
            continue
        if blob:
            yield blob, f".{extension}"


def _ppt_slide_parts(slide: Any) -> list[str]:
    parts: list[str] = []
    for shape in slide.shapes:
        try:
            if getattr(shape, "has_table", False) and shape.has_table:
                for row in shape.table.rows:
                    cells = [
                        cell.text.strip()
                        for cell in row.cells
                        if cell.text.strip()
                    ]
                    if cells:
                        parts.append(" | ".join(cells))
                continue
        except Exception:
            pass
        try:
            if getattr(shape, "has_text_frame", False) and shape.has_text_frame:
                text = shape.text_frame.text.strip()
                if text:
                    parts.append(text)
        except Exception:
            continue
    try:
        if slide.has_notes_slide:
            notes_frame = slide.notes_slide.notes_text_frame
            if notes_frame is not None:
                notes = notes_frame.text.strip()
                if notes:
                    parts.append(f"Speaker notes: {notes}")
    except Exception:
        pass
    return parts


def _extract_pptx(file_path: Path, *, ocr: OcrConfig | None) -> ExtractionResult:
    from pptx import Presentation

    try:
        presentation = Presentation(str(file_path))
    except Exception as exc:
        raise DocumentProcessingError(
            "Could not open this PowerPoint file. The file may be corrupted or password protected."
        ) from exc

    pages: list[ExtractedPage] = []
    ocr_slides = 0
    confidences: list[float] = []
    for slide_number, slide in enumerate(presentation.slides, start=1):
        parts = _ppt_slide_parts(slide)
        if ocr is not None and ocr.enabled:
            slide_ocr_parts: list[str] = []
            slide_confidence: list[float] = []
            for blob, suffix in _iter_ppt_picture_blobs(slide.shapes):
                try:
                    result = ocr_service.ocr_image_bytes(
                        blob,
                        suffix=suffix if suffix in (".png", ".jpg", ".jpeg", ".webp") else ".png",
                        language=ocr.language,
                        timeout=ocr.timeout,
                        tesseract_cmd=ocr.tesseract_cmd,
                    )
                except ocr_service.OCRError as exc:
                    logger.warning(
                        "Skipped OCR on an image in slide %s of %s: %s",
                        slide_number,
                        file_path.name,
                        exc,
                    )
                    continue
                if result.text.strip():
                    slide_ocr_parts.append(result.text.strip())
                    if result.confidence is not None:
                        slide_confidence.append(result.confidence)
            if slide_ocr_parts:
                parts.extend(slide_ocr_parts)
                ocr_slides += 1
                confidences.extend(slide_confidence)
        text = "\n".join(parts)
        if clean_text(text):
            pages.append(ExtractedPage(page_number=slide_number, text=text))

    slide_count = len(presentation.slides)
    return ExtractionResult(
        pages=pages,
        page_count=slide_count,
        ocr_used=ocr_slides > 0,
        ocr_page_count=ocr_slides,
        ocr_status="completed" if ocr_slides > 0 else None,
        ocr_confidence=_mean_confidence(confidences),
        slide_count=slide_count,
        extraction_method="pptx",
    )


def resolve_libreoffice_command(configured: str | None) -> str | None:
    requested = (configured or "soffice").strip() or "soffice"
    if os.sep in requested or requested.startswith("."):
        if Path(requested).is_file() and os.access(requested, os.X_OK):
            return requested
        return None
    found = shutil.which(requested)
    if found:
        return found
    if requested in ("soffice", "libreoffice"):
        for candidate in FALLBACK_LIBREOFFICE_PATHS:
            if Path(candidate).is_file() and os.access(candidate, os.X_OK):
                return candidate
    return None


def _extract_ppt(
    file_path: Path,
    *,
    ocr: OcrConfig | None,
    libreoffice_cmd: str | None,
    timeout: float,
) -> ExtractionResult:
    command = resolve_libreoffice_command(libreoffice_cmd)
    if command is None:
        raise DocumentProcessingError(
            "Legacy .ppt files require LibreOffice to convert them to .pptx. "
            "Install LibreOffice (soffice) or re-save this file as .pptx and upload it again."
        )
    with tempfile.TemporaryDirectory(prefix="intellisearch-ppt-") as temp_dir:
        try:
            completed = subprocess.run(
                [
                    command,
                    "--headless",
                    "--norestore",
                    "--convert-to",
                    "pptx",
                    "--outdir",
                    temp_dir,
                    str(file_path),
                ],
                capture_output=True,
                text=True,
                timeout=timeout,
                check=False,
            )
        except subprocess.TimeoutExpired as exc:
            raise DocumentProcessingError(
                "Converting this legacy .ppt file with LibreOffice timed out."
            ) from exc
        except OSError as exc:
            raise DocumentProcessingError(
                f"Could not run LibreOffice to convert this .ppt file: {exc}"
            ) from exc
        converted = next(Path(temp_dir).glob("*.pptx"), None)
        if completed.returncode != 0 or converted is None:
            detail = (completed.stderr or "").strip().splitlines()
            suffix = f" ({detail[-1][:200]})" if detail else ""
            raise DocumentProcessingError(
                "LibreOffice could not convert this legacy .ppt file to .pptx"
                f"{suffix}. Try re-saving it as .pptx."
            )
        result = _extract_pptx(converted, ocr=ocr)
        return replace(result, extraction_method="ppt_libreoffice")


def _extract_docx(file_path: Path) -> tuple[list[ExtractedPage], int | None]:
    from docx import Document as DocxDocument

    try:
        document = DocxDocument(str(file_path))
    except Exception as exc:
        raise DocumentProcessingError(
            "Could not open this DOCX file. The file may be corrupted."
        ) from exc

    parts: list[str] = [paragraph.text for paragraph in document.paragraphs]
    for table in document.tables:
        for row in table.rows:
            cells = [cell.text.strip() for cell in row.cells if cell.text.strip()]
            if cells:
                parts.append(" | ".join(cells))
    return [ExtractedPage(page_number=None, text="\n".join(parts))], None


def _extract_txt(file_path: Path) -> tuple[list[ExtractedPage], int | None]:
    try:
        raw = file_path.read_bytes()
    except OSError as exc:
        raise DocumentProcessingError("Could not read this file.") from exc
    return [ExtractedPage(page_number=None, text=_decode_text_bytes(raw))], None


def _extract_web(file_path: Path) -> ExtractionResult:
    try:
        raw = file_path.read_bytes()
    except OSError as exc:
        raise DocumentProcessingError("Could not read this saved web source.") from exc
    return ExtractionResult(
        pages=[ExtractedPage(page_number=None, text=_decode_text_bytes(raw))],
        page_count=None,
        extraction_method="web",
    )


def extract_document(
    file_path: Path,
    file_type: str,
    *,
    ocr: OcrConfig | None = None,
    libreoffice_cmd: str | None = None,
    libreoffice_timeout: float | None = None,
) -> ExtractionResult:
    normalized = file_type.lower().lstrip(".")
    if normalized == "pdf":
        return _extract_pdf(file_path, ocr=ocr)
    if normalized in IMAGE_FILE_TYPES:
        return _extract_image(file_path, ocr=ocr or OcrConfig())
    if normalized == "pptx":
        return _extract_pptx(file_path, ocr=ocr)
    if normalized == "ppt":
        settings = get_settings()
        return _extract_ppt(
            file_path,
            ocr=ocr,
            libreoffice_cmd=libreoffice_cmd or settings.libreoffice_cmd,
            timeout=(
                libreoffice_timeout
                if libreoffice_timeout is not None
                else settings.libreoffice_timeout_seconds
            ),
        )
    if normalized == "docx":
        pages, page_count = _extract_docx(file_path)
        return ExtractionResult(
            pages=pages, page_count=page_count, extraction_method="docx"
        )
    if normalized == "txt":
        pages, page_count = _extract_txt(file_path)
        return ExtractionResult(
            pages=pages, page_count=page_count, extraction_method="txt"
        )
    if normalized == "web":
        return _extract_web(file_path)
    raise DocumentProcessingError("Unsupported file type.")


def extract_pages(
    file_path: Path, file_type: str
) -> tuple[list[ExtractedPage], int | None]:
    result = extract_document(file_path, file_type)
    return result.pages, result.page_count


def chunk_text(text: str, *, chunk_size: int, chunk_overlap: int) -> list[str]:
    if chunk_size <= 0:
        raise ValueError("chunk_size must be positive")
    if chunk_overlap < 0 or chunk_overlap >= chunk_size:
        raise ValueError("chunk_overlap must be smaller than chunk_size")

    normalized = clean_text(text)
    if not normalized:
        return []

    chunks: list[str] = []
    length = len(normalized)
    start = 0
    while start < length:
        end = min(start + chunk_size, length)
        if end < length:
            boundary_start = start + max(chunk_size // 2, 1)
            for separator in ("\n\n", "\n", " "):
                boundary = normalized.rfind(separator, boundary_start, end)
                if boundary > start:
                    end = boundary
                    break
        piece = normalized[start:end].strip()
        if piece:
            chunks.append(piece)
        if end >= length:
            break
        start = max(end - chunk_overlap, start + 1)
    return chunks


def chunk_pages(
    pages: Sequence[ExtractedPage],
    *,
    chunk_size: int,
    chunk_overlap: int,
    max_chunks: int,
) -> list[IndexedChunk]:
    chunks: list[IndexedChunk] = []
    for page in pages:
        for piece in chunk_text(
            page.text, chunk_size=chunk_size, chunk_overlap=chunk_overlap
        ):
            if len(chunks) >= max_chunks:
                raise DocumentProcessingError(
                    "This document is too large to index. Please upload a smaller file."
                )
            chunks.append(
                IndexedChunk(
                    chunk_index=len(chunks),
                    page_number=page.page_number,
                    content=piece,
                )
            )
    return chunks


def _mark_failed(
    session_factory: sessionmaker[Session],
    document_id: str,
    message: str,
    *,
    ocr_status: str | None = None,
) -> None:
    try:
        with session_factory() as db:
            document = db.get(Document, document_id)
            if document is None:
                return
            document.status = "failed"
            document.error_message = message
            document.chunk_count = 0
            document.ocr_used = False
            document.ocr_page_count = 0
            document.ocr_status = ocr_status
            document.ocr_confidence = None
            document.graph_status = "pending"
            document.graph_error = None
            document.graph_processed_at = None
            db.commit()
    except Exception:
        logger.exception("Could not mark document %s as failed", document_id)


def _ocr_config_from_settings(settings) -> OcrConfig:
    return OcrConfig(
        enabled=settings.ocr_enabled,
        language=settings.ocr_language,
        dpi=settings.ocr_dpi,
        timeout=settings.ocr_timeout_seconds,
        tesseract_cmd=settings.tesseract_cmd,
    )


def _set_graph_status(
    session_factory: sessionmaker[Session],
    document_id: str,
    *,
    status: str,
    error: str | None = None,
    processed: bool = False,
) -> None:
    try:
        with session_factory() as db:
            document = db.get(Document, document_id)
            if document is None:
                return
            document.graph_status = status
            document.graph_error = error
            if processed:
                document.graph_processed_at = utcnow()
            db.commit()
    except Exception:
        logger.exception("Could not update graph status for document %s", document_id)


def _index_graph_safely(
    session_factory: sessionmaker[Session],
    *,
    document_id: str,
    user_id: int,
    chunks: Sequence[IndexedChunk],
) -> None:
    if not get_settings().graph_enabled:
        return
    last_error = "Knowledge graph processing failed."
    for attempt in (1, 2):
        try:
            _set_graph_status(session_factory, document_id, status="processing")
            with session_factory() as db:
                if db.get(Document, document_id) is None:
                    return
                stats = graph_service.index_document_graph(
                    db,
                    document_id=document_id,
                    user_id=user_id,
                    chunks=chunks,
                )
            _set_graph_status(
                session_factory, document_id, status="completed", processed=True
            )
            logger.info(
                "Indexed knowledge graph for document %s: %s", document_id, stats
            )
            return
        except Exception as exc:
            last_error = "Knowledge graph processing failed for this document."
            logger.exception(
                "Could not index knowledge graph for document %s (attempt %s)",
                document_id,
                attempt,
            )
            if attempt == 2:
                _set_graph_status(
                    session_factory,
                    document_id,
                    status="failed",
                    error=f"{last_error} Try rebuilding the graph.",
                )


def _cleanup_graph_safely(
    session_factory: sessionmaker[Session], *, document_id: str, user_id: int
) -> None:
    try:
        with session_factory() as db:
            graph_service.delete_document_graph(
                db, document_id=document_id, user_id=user_id
            )
    except Exception:
        logger.exception(
            "Could not clean up knowledge graph for document %s", document_id
        )


def process_document(
    *,
    document_id: str,
    user_id: int,
    file_path: Path,
    file_type: str,
    filename: str,
    chunk_size: int,
    chunk_overlap: int,
    session_factory: sessionmaker[Session],
    embedder: Embedder,
    vector_store: VectorStore,
    extraction_method_override: str | None = None,
) -> None:
    """Extract, chunk, embed, and index an uploaded document (background task)."""
    settings = get_settings()
    stored_in_originals = document_service.is_path_within(
        file_path, settings.originals_dir
    )
    try:
        with session_factory() as db:
            if db.get(Document, document_id) is None:
                return

        extraction = extract_document(
            file_path,
            file_type,
            ocr=_ocr_config_from_settings(settings),
            libreoffice_cmd=settings.libreoffice_cmd,
            libreoffice_timeout=settings.libreoffice_timeout_seconds,
        )
        pages, page_count = extraction.pages, extraction.page_count
        chunks = chunk_pages(
            pages,
            chunk_size=chunk_size,
            chunk_overlap=chunk_overlap,
            max_chunks=settings.max_document_chunks,
        )
        if not chunks:
            if extraction.ocr_used:
                raise DocumentProcessingError(
                    "OCR ran on the scanned page(s), but no readable text could be "
                    "recognized. Try a clearer scan or image.",
                    ocr_status="no_text",
                )
            raise DocumentProcessingError(
                "No readable text could be extracted from this file."
            )

        embeddings = embedder.embed_texts([chunk.content for chunk in chunks])
        if len(embeddings) != len(chunks):
            raise DocumentProcessingError("Could not index this document correctly.")

        vector_store.delete_document(document_id)
        is_slide_document = file_type.lower() in PPT_FILE_TYPES
        vector_store.add_chunks(
            ids=[f"{document_id}:{chunk.chunk_index}" for chunk in chunks],
            embeddings=embeddings,
            documents=[chunk.content for chunk in chunks],
            metadatas=[
                {
                    "user_id": user_id,
                    "document_id": document_id,
                    "filename": filename,
                    "file_type": file_type,
                    "page": chunk.page_number if chunk.page_number is not None else -1,
                    "slide": (
                        chunk.page_number
                        if is_slide_document and chunk.page_number is not None
                        else -1
                    ),
                    "chunk_index": chunk.chunk_index,
                }
                for chunk in chunks
            ],
        )

        if stored_in_originals:
            try:
                original_value = (
                    file_path.resolve()
                    .relative_to(settings.originals_dir.resolve())
                    .as_posix()
                )
            except ValueError:
                original_value = None
        else:
            original_destination = document_service.original_file_path(
                settings.originals_dir, user_id, document_id, file_type
            )
            try:
                original_destination.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(file_path, original_destination)
            except OSError as exc:
                raise DocumentProcessingError(
                    "Could not store the original uploaded file for this document."
                ) from exc
            original_value = document_service.stored_original_path(
                settings.originals_dir, user_id, document_id, file_type
            )

        document_missing = False
        with session_factory() as db:
            document = db.get(Document, document_id)
            if document is None:
                document_missing = True
            else:
                document.status = "ready"
                document.page_count = page_count
                document.slide_count = extraction.slide_count
                document.chunk_count = len(chunks)
                document.ocr_used = extraction.ocr_used
                document.ocr_page_count = extraction.ocr_page_count
                document.ocr_status = extraction.ocr_status
                document.ocr_confidence = extraction.ocr_confidence
                document.extraction_method = (
                    extraction_method_override or extraction.extraction_method
                )
                document.original_path = original_value
                document.error_message = None
                document.graph_status = "pending"
                document.graph_error = None
                document.graph_processed_at = None
                db.commit()
        if document_missing:
            vector_store.delete_document(document_id)
            _cleanup_graph_safely(
                session_factory, document_id=document_id, user_id=user_id
            )
            if not stored_in_originals:
                try:
                    document_service.original_file_path(
                        settings.originals_dir, user_id, document_id, file_type
                    ).unlink(missing_ok=True)
                except OSError:
                    pass
            return
        logger.info(
            "Processed document %s into %s chunks (method=%s, ocr=%s, ocr_pages=%s)",
            document_id,
            len(chunks),
            extraction.extraction_method,
            extraction.ocr_used,
            extraction.ocr_page_count,
        )
        _index_graph_safely(
            session_factory,
            document_id=document_id,
            user_id=user_id,
            chunks=chunks,
        )
    except DocumentProcessingError as exc:
        logger.warning("Document %s failed: %s", document_id, exc)
        try:
            vector_store.delete_document(document_id)
        except Exception:
            logger.exception("Could not clean up vectors for %s", document_id)
        _cleanup_graph_safely(
            session_factory, document_id=document_id, user_id=user_id
        )
        _mark_failed(
            session_factory,
            document_id,
            str(exc),
            ocr_status=exc.ocr_status,
        )
    except Exception:
        logger.exception("Unexpected error processing document %s", document_id)
        try:
            vector_store.delete_document(document_id)
        except Exception:
            logger.exception("Could not clean up vectors for %s", document_id)
        _cleanup_graph_safely(
            session_factory, document_id=document_id, user_id=user_id
        )
        _mark_failed(
            session_factory,
            document_id,
            "Document processing failed. Make sure the file is valid and try again.",
        )
    finally:
        if not stored_in_originals:
            try:
                file_path.unlink(missing_ok=True)
            except OSError:
                logger.warning("Could not remove stored upload %s", file_path)
