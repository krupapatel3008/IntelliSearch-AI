from __future__ import annotations

import logging
import threading
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings, get_settings
from app.database.base import utcnow
from app.models.document import Document, PPT_FILE_TYPES, source_type_for_file_type
from app.services import document_service, graph_service, ocr_service
from app.services.document_processing import (
    DocumentProcessingError,
    IndexedChunk,
    OcrConfig,
    chunk_pages,
    extract_document,
)
from app.services.protocols import Embedder, VectorStore

logger = logging.getLogger(__name__)

_jobs: dict[int, "RebuildJob"] = {}
_jobs_lock = threading.Lock()


class GraphRebuildError(Exception):
    """The rebuild request cannot be completed for the given document."""


class GraphRebuildConflictError(Exception):
    """A graph rebuild is already running for this user."""


@dataclass
class RebuildJob:
    job_id: str
    user_id: int
    document_id: str | None
    force: bool
    status: str = "running"
    total: int = 0
    processed: int = 0
    succeeded: int = 0
    skipped: int = 0
    failed: int = 0
    current_document: str | None = None
    started_at: datetime = field(default_factory=utcnow)
    finished_at: datetime | None = None
    errors: list[dict[str, str]] = field(default_factory=list)

    def snapshot(self) -> dict[str, Any]:
        with _jobs_lock:
            return {
                "job_id": self.job_id,
                "status": self.status,
                "total": self.total,
                "processed": self.processed,
                "succeeded": self.succeeded,
                "skipped": self.skipped,
                "failed": self.failed,
                "current_document": self.current_document,
                "force": self.force,
                "started_at": self.started_at,
                "finished_at": self.finished_at,
                "errors": [dict(item) for item in self.errors],
            }


def get_graph_job(user_id: int) -> dict[str, Any] | None:
    with _jobs_lock:
        job = _jobs.get(user_id)
        if job is None:
            return None
    return job.snapshot()


def prepare_rebuild(
    db: Session,
    *,
    user_id: int,
    document_id: str | None,
    force: bool,
) -> tuple[RebuildJob, list[tuple[str, str]]]:
    with _jobs_lock:
        running = _jobs.get(user_id)
        if running is not None and running.status == "running":
            raise GraphRebuildConflictError(
                "A knowledge graph rebuild is already running. Wait for it to finish."
            )

        stmt = select(Document).where(
            Document.user_id == user_id, Document.status == "ready"
        )
        if document_id is not None:
            stmt = stmt.where(Document.id == document_id)
        documents = list(db.scalars(stmt.order_by(Document.created_at)))

        if document_id is not None:
            owned = db.scalar(
                select(Document).where(
                    Document.id == document_id, Document.user_id == user_id
                )
            )
            if owned is None:
                raise document_service.DocumentNotFoundError(document_id)
            if owned.status != "ready":
                raise GraphRebuildError(
                    "Only successfully processed documents can be used to rebuild "
                    "the knowledge graph."
                )

        targets: list[tuple[str, str]] = []
        skipped = 0
        for document in documents:
            if not force and document.graph_status == "completed":
                skipped += 1
                continue
            targets.append((document.id, document.filename))

        job = RebuildJob(
            job_id=str(uuid4()),
            user_id=user_id,
            document_id=document_id,
            force=force,
            total=len(targets),
            skipped=skipped,
        )
        if not targets:
            job.status = "completed"
            job.finished_at = utcnow()
        _jobs[user_id] = job
        return job, targets


def _load_chunks_from_vector_store(
    vector_store: VectorStore, *, document_id: str, user_id: int
) -> list[IndexedChunk]:
    stored = vector_store.get_document_chunks(
        document_id=document_id, user_id=user_id
    )
    chunks: list[IndexedChunk] = []
    for result in stored:
        content = result.content.strip()
        if not content:
            continue
        metadata = result.metadata
        raw_page = metadata.get("page")
        page_number = (
            int(raw_page)
            if isinstance(raw_page, (int, float)) and raw_page >= 1
            else None
        )
        chunk_index = int(metadata.get("chunk_index", 0) or 0)
        chunks.append(
            IndexedChunk(
                chunk_index=chunk_index,
                page_number=page_number,
                content=content,
            )
        )
    chunks.sort(key=lambda chunk: chunk.chunk_index)
    return chunks


def _build_vector_metadata(
    *,
    user_id: int,
    document_id: str,
    filename: str,
    file_type: str,
    chunks: list[IndexedChunk],
) -> list[dict[str, Any]]:
    is_slide_document = file_type.lower() in PPT_FILE_TYPES
    return [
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
    ]


def _reindex_from_original(
    *,
    document_id: str,
    user_id: int,
    filename: str,
    file_type: str,
    original_path: str | None,
    session_factory: sessionmaker[Session],
    embedder: Embedder,
    vector_store: VectorStore,
    settings: Settings,
) -> list[IndexedChunk]:
    original = document_service.resolve_stored_file(
        settings.originals_dir, original_path
    )
    if original is None:
        raise GraphRebuildError(
            "No indexed text was found for this document and its original file is "
            "not available. Re-upload the document to rebuild its graph."
        )
    ocr = OcrConfig(
        enabled=settings.ocr_enabled,
        language=settings.ocr_language,
        dpi=settings.ocr_dpi,
        timeout=settings.ocr_timeout_seconds,
        tesseract_cmd=settings.tesseract_cmd,
    )
    extraction = extract_document(
        original,
        file_type,
        ocr=ocr,
        libreoffice_cmd=settings.libreoffice_cmd,
        libreoffice_timeout=settings.libreoffice_timeout_seconds,
    )
    chunks = chunk_pages(
        extraction.pages,
        chunk_size=settings.chunk_size,
        chunk_overlap=settings.chunk_overlap,
        max_chunks=settings.max_document_chunks,
    )
    if not chunks:
        raise GraphRebuildError(
            "No readable text could be extracted from this document."
        )
    embeddings = embedder.embed_texts([chunk.content for chunk in chunks])
    if len(embeddings) != len(chunks):
        raise GraphRebuildError("Could not re-index this document's text.")
    vector_store.delete_document(document_id)
    vector_store.add_chunks(
        ids=[f"{document_id}:{chunk.chunk_index}" for chunk in chunks],
        embeddings=embeddings,
        documents=[chunk.content for chunk in chunks],
        metadatas=_build_vector_metadata(
            user_id=user_id,
            document_id=document_id,
            filename=filename,
            file_type=file_type,
            chunks=chunks,
        ),
    )
    with session_factory() as db:
        document = db.get(Document, document_id)
        if document is not None:
            document.page_count = extraction.page_count
            document.slide_count = extraction.slide_count
            document.chunk_count = len(chunks)
            document.ocr_used = extraction.ocr_used
            document.ocr_page_count = extraction.ocr_page_count
            document.ocr_status = extraction.ocr_status
            document.ocr_confidence = extraction.ocr_confidence
            document.extraction_method = extraction.extraction_method
            db.commit()
    return chunks


def _process_document_graph(
    *,
    document_id: str,
    user_id: int,
    session_factory: sessionmaker[Session],
    embedder: Embedder,
    vector_store: VectorStore,
    settings: Settings,
) -> None:
    with session_factory() as db:
        document = db.scalar(
            select(Document).where(
                Document.id == document_id, Document.user_id == user_id
            )
        )
        if document is None:
            raise GraphRebuildError("Document not found.")
        if document.status != "ready":
            raise GraphRebuildError(
                "Only successfully processed documents can be used to rebuild "
                "the knowledge graph."
            )
        document.graph_status = "processing"
        document.graph_error = None
        db.commit()
        filename = document.filename
        file_type = document.file_type
        original_path = document.original_path

    chunks = _load_chunks_from_vector_store(
        vector_store, document_id=document_id, user_id=user_id
    )
    if not chunks:
        logger.info(
            "No stored chunks for document %s; re-extracting from original",
            document_id,
        )
        chunks = _reindex_from_original(
            document_id=document_id,
            user_id=user_id,
            filename=filename,
            file_type=file_type,
            original_path=original_path,
            session_factory=session_factory,
            embedder=embedder,
            vector_store=vector_store,
            settings=settings,
        )

    with session_factory() as db:
        stats = graph_service.index_document_graph(
            db,
            document_id=document_id,
            user_id=user_id,
            chunks=chunks,
        )
        document = db.get(Document, document_id)
        if document is not None:
            document.graph_status = "completed"
            document.graph_error = None
            document.graph_processed_at = utcnow()
            db.commit()
    logger.info(
        "Rebuilt knowledge graph for document %s (%s): %s",
        document_id,
        filename,
        stats,
    )


def _mark_graph_failed(
    session_factory: sessionmaker[Session],
    *,
    document_id: str,
    user_id: int,
    message: str,
) -> None:
    try:
        with session_factory() as db:
            try:
                graph_service.delete_document_graph(
                    db, document_id=document_id, user_id=user_id, commit=False
                )
            except Exception:
                logger.exception(
                    "Could not remove stale graph data for document %s", document_id
                )
                db.rollback()
            document = db.get(Document, document_id)
            if document is None:
                return
            document.graph_status = "failed"
            document.graph_error = message[:1000]
            document.graph_processed_at = None
            db.commit()
    except Exception:
        logger.exception("Could not mark graph rebuild failed for %s", document_id)


def _friendly_error(exc: Exception) -> str:
    if isinstance(exc, (GraphRebuildError, DocumentProcessingError)):
        return str(exc)
    return (
        "Graph rebuild failed for this document. Check that the document is "
        "readable and try again."
    )


def run_rebuild_job(
    job: RebuildJob,
    targets: list[tuple[str, str]],
    *,
    user_id: int,
    session_factory: sessionmaker[Session],
    embedder: Embedder,
    vector_store: VectorStore,
    settings: Settings | None = None,
) -> None:
    settings = settings or get_settings()
    try:
        for document_id, filename in targets:
            with _jobs_lock:
                job.current_document = filename
            try:
                if not settings.graph_enabled:
                    raise GraphRebuildError(
                        "Knowledge graph generation is disabled in the backend configuration."
                    )
                _process_document_graph(
                    document_id=document_id,
                    user_id=user_id,
                    session_factory=session_factory,
                    embedder=embedder,
                    vector_store=vector_store,
                    settings=settings,
                )
                with _jobs_lock:
                    job.succeeded += 1
            except Exception as exc:
                message = _friendly_error(exc)
                if not isinstance(exc, (GraphRebuildError, DocumentProcessingError)):
                    logger.exception(
                        "Unexpected error rebuilding graph for document %s",
                        document_id,
                    )
                _mark_graph_failed(
                    session_factory,
                    document_id=document_id,
                    user_id=user_id,
                    message=message,
                )
                with _jobs_lock:
                    job.failed += 1
                    job.errors.append(
                        {
                            "document_id": document_id,
                            "filename": filename,
                            "error": message,
                        }
                    )
            finally:
                with _jobs_lock:
                    job.processed += 1
        with _jobs_lock:
            if job.failed == 0:
                job.status = "completed"
            elif job.succeeded > 0:
                job.status = "completed_with_errors"
            else:
                job.status = "failed"
            job.current_document = None
            job.finished_at = utcnow()
    except Exception:
        logger.exception("Unexpected graph rebuild job failure for user %s", user_id)
        with _jobs_lock:
            job.status = "failed"
            job.current_document = None
            job.finished_at = utcnow()


def get_graph_status(db: Session, user_id: int) -> dict[str, Any]:
    document_rows = list(
        db.scalars(
            select(Document)
            .where(Document.user_id == user_id)
            .order_by(Document.created_at.desc())
        )
    )
    return {
        "job": get_graph_job(user_id),
        "documents": [
            {
                "id": document.id,
                "filename": document.filename,
                "file_type": document.file_type,
                "source_type": source_type_for_file_type(document.file_type),
                "status": document.status,
                "chunk_count": document.chunk_count,
                "graph_status": document.graph_status,
                "graph_error": document.graph_error,
                "graph_processed_at": document.graph_processed_at,
            }
            for document in document_rows
        ],
    }
