from __future__ import annotations

import logging
import threading
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Callable
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings, get_settings
from app.database.base import utcnow
from app.models.document import Document, source_type_for_file_type
from app.services import document_service, graph_service
from app.services.document_graph_lock import document_graph_lock
from app.services.document_processing import DocumentProcessingError, IndexedChunk
from app.services.graph_extraction import GraphExtractionCancelled
from app.services.protocols import Embedder, VectorStore

logger = logging.getLogger(__name__)

GRAPH_JOB_STARTUP_GRACE_SECONDS = 30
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
    current_batch: int = 0
    total_batches: int = 0
    current_document_id: str | None = None
    last_activity_at: datetime = field(default_factory=utcnow)
    started_at: datetime = field(default_factory=utcnow)
    finished_at: datetime | None = None
    errors: list[dict[str, str]] = field(default_factory=list)
    target_document_ids: set[str] = field(default_factory=set, repr=False)
    cancel_event: threading.Event = field(default_factory=threading.Event, repr=False)

    def snapshot(self, *, include_internal: bool = False) -> dict[str, Any]:
        with _jobs_lock:
            snapshot = {
                "job_id": self.job_id,
                "document_id": self.document_id,
                "status": self.status,
                "total": self.total,
                "processed": self.processed,
                "succeeded": self.succeeded,
                "skipped": self.skipped,
                "failed": self.failed,
                "current_document": self.current_document,
                "current_batch": self.current_batch,
                "total_batches": self.total_batches,
                "force": self.force,
                "started_at": self.started_at,
                "finished_at": self.finished_at,
                "errors": [dict(item) for item in self.errors],
            }
            if include_internal:
                snapshot["_current_document_id"] = self.current_document_id
                snapshot["_last_activity_at"] = self.last_activity_at
            return snapshot


def get_graph_job(user_id: int) -> dict[str, Any] | None:
    with _jobs_lock:
        job = _jobs.get(user_id)
        if job is None:
            return None
    return job.snapshot(include_internal=True)


def cancel_rebuild_job(
    user_id: int,
    *,
    document_id: str | None = None,
) -> bool:
    """Cancel a running rebuild only for the specified user and target."""
    with _jobs_lock:
        job = _jobs.get(user_id)
        if job is None or job.status != "running":
            return False
        if document_id is not None:
            if job.target_document_ids and document_id not in job.target_document_ids:
                return False
            if (
                not job.target_document_ids
                and job.document_id not in (None, document_id)
            ):
                return False
        job.cancel_event.set()
        job.last_activity_at = utcnow()
        return True


def cancel_rebuild_job_if_no_documents(
    db: Session,
    *,
    user_id: int,
) -> bool:
    remaining = db.scalar(
        select(Document.id)
        .where(Document.user_id == user_id)
        .limit(1)
    )
    if remaining is None:
        return cancel_rebuild_job(user_id)
    return False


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
            target_document_ids={target_id for target_id, _ in targets},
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


def _process_document_graph(
    *,
    document_id: str,
    user_id: int,
    job_id: str,
    session_factory: sessionmaker[Session],
    vector_store: VectorStore,
    cancel_check: Callable[[], bool],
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
        previous_graph_status = document.graph_status
        previous_graph_error = document.graph_error
        previous_graph_processed_at = document.graph_processed_at
        if cancel_check():
            raise GraphExtractionCancelled()
        document.graph_status = "processing"
        document.graph_error = None
        db.commit()
        filename = document.filename

    try:
        if cancel_check():
            raise GraphExtractionCancelled()
        chunks = _load_chunks_from_vector_store(
            vector_store, document_id=document_id, user_id=user_id
        )
        if not chunks:
            raise GraphRebuildError(
                "Stored indexed text is unavailable. Graph rebuilding stopped to "
                "preserve the document's existing vectors."
            )
        if cancel_check():
            raise GraphExtractionCancelled()

        with session_factory() as db:
            stats = graph_service.index_document_graph(
                db,
                document_id=document_id,
                user_id=user_id,
                chunks=chunks,
                progress_callback=lambda current, total: _update_batch_progress(
                    user_id, job_id, current, total
                ),
                cancel_check=cancel_check,
            )
            document = db.scalar(
                select(Document).where(
                    Document.id == document_id, Document.user_id == user_id
                )
            )
            if document is not None:
                document.graph_status = "completed"
                document.graph_error = None
                document.graph_processed_at = utcnow()
                db.commit()
    except GraphExtractionCancelled:
        _restore_graph_status(
            session_factory,
            document_id=document_id,
            user_id=user_id,
            graph_status=previous_graph_status,
            graph_error=previous_graph_error,
            graph_processed_at=previous_graph_processed_at,
        )
        raise
    except Exception as exc:
        if cancel_check():
            _restore_graph_status(
                session_factory,
                document_id=document_id,
                user_id=user_id,
                graph_status=previous_graph_status,
                graph_error=previous_graph_error,
                graph_processed_at=previous_graph_processed_at,
            )
            raise GraphExtractionCancelled() from exc
        raise
    logger.info(
        "Rebuilt knowledge graph for document %s (%s): %s",
        document_id,
        filename,
        stats,
    )


def _restore_graph_status(
    session_factory: sessionmaker[Session],
    *,
    document_id: str,
    user_id: int,
    graph_status: str,
    graph_error: str | None,
    graph_processed_at: datetime | None,
) -> None:
    with document_graph_lock(document_id):
        with session_factory() as db:
            document = db.scalar(
                select(Document).where(
                    Document.id == document_id, Document.user_id == user_id
                )
            )
            if document is not None and document.graph_status == "processing":
                document.graph_status = graph_status
                document.graph_error = graph_error
                document.graph_processed_at = graph_processed_at
                db.commit()


def _update_batch_progress(
    user_id: int, job_id: str, current: int, total: int
) -> None:
    with _jobs_lock:
        job = _jobs.get(user_id)
        if job is not None and job.job_id == job_id:
            job.current_batch = current
            job.total_batches = total
            job.last_activity_at = utcnow()


def _job_activity_is_recent(job: dict[str, Any]) -> bool:
    last_activity_at = job.get("_last_activity_at")
    if not isinstance(last_activity_at, datetime):
        return False
    now = utcnow()
    if last_activity_at.tzinfo is None:
        last_activity_at = last_activity_at.replace(tzinfo=now.tzinfo)
    age_seconds = (now - last_activity_at).total_seconds()
    return 0 <= age_seconds <= GRAPH_JOB_STARTUP_GRACE_SECONDS


def _should_report_running_job(
    job: dict[str, Any],
    ready_documents: dict[str, Document],
) -> bool:
    if not ready_documents:
        return False

    target_document_id = job.get("document_id") or job.get("_current_document_id")
    if target_document_id is not None:
        target = ready_documents.get(target_document_id)
        if target is None:
            return False
        if target.graph_status == "processing":
            return True
        return _job_activity_is_recent(job)

    if any(
        document.graph_status == "processing"
        for document in ready_documents.values()
    ):
        return True
    return _job_activity_is_recent(job)


def _mark_graph_failed(
    session_factory: sessionmaker[Session],
    *,
    document_id: str,
    user_id: int,
    message: str,
) -> None:
    try:
        with session_factory() as db:
            document = db.scalar(
                select(Document).where(
                    Document.id == document_id, Document.user_id == user_id
                )
            )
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
            if job.cancel_event.is_set():
                break
            with _jobs_lock:
                job.current_document = filename
                job.current_document_id = document_id
                job.current_batch = 0
                job.total_batches = 0
                job.last_activity_at = utcnow()
            try:
                if job.cancel_event.is_set():
                    raise GraphExtractionCancelled()
                if not settings.graph_enabled:
                    raise GraphRebuildError(
                        "Knowledge graph generation is disabled in the backend configuration."
                    )
                _process_document_graph(
                    document_id=document_id,
                    user_id=user_id,
                    job_id=job.job_id,
                    session_factory=session_factory,
                    vector_store=vector_store,
                    cancel_check=job.cancel_event.is_set,
                )
                with _jobs_lock:
                    job.succeeded += 1
            except GraphExtractionCancelled:
                with _jobs_lock:
                    job.skipped += 1
            except Exception as exc:
                if job.cancel_event.is_set():
                    with _jobs_lock:
                        job.skipped += 1
                else:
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
                    job.current_document = None
                    job.current_document_id = None
                    job.last_activity_at = utcnow()
            if job.cancel_event.is_set():
                break
        with _jobs_lock:
            if job.cancel_event.is_set():
                job.status = "cancelled"
            elif job.failed == 0:
                job.status = "completed"
            elif job.succeeded > 0:
                job.status = "completed_with_errors"
            else:
                job.status = "failed"
            job.current_document = None
            job.current_document_id = None
            job.finished_at = utcnow()
            job.last_activity_at = utcnow()
    except Exception:
        logger.exception("Unexpected graph rebuild job failure for user %s", user_id)
        with _jobs_lock:
            job.status = "failed"
            job.current_document = None
            job.current_document_id = None
            job.finished_at = utcnow()
            job.last_activity_at = utcnow()


def get_graph_status(db: Session, user_id: int) -> dict[str, Any]:
    document_rows = list(
        db.scalars(
            select(Document)
            .where(Document.user_id == user_id)
            .order_by(Document.created_at.desc())
        )
    )
    ready_documents = {
        document.id: document
        for document in document_rows
        if document.status == "ready"
    }
    job = get_graph_job(user_id)
    if not ready_documents:
        job = None
    elif job is not None and job["status"] == "running":
        if not _should_report_running_job(job, ready_documents):
            job = None
    if job is not None:
        job.pop("_current_document_id", None)
        job.pop("_last_activity_at", None)
    return {
        "job": job,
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
