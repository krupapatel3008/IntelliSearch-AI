from __future__ import annotations

import hashlib
import logging
from pathlib import Path
from uuid import uuid4

from fastapi import UploadFile
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.models.document import Document
from app.services import graph_service
from app.services.document_graph_lock import document_graph_lock
from app.services.vector_store import ChromaVectorStore

logger = logging.getLogger(__name__)

FILE_TYPES: dict[str, str] = {
    ".pdf": "pdf",
    ".txt": "txt",
    ".docx": "docx",
    ".ppt": "ppt",
    ".pptx": "pptx",
    ".png": "png",
    ".jpg": "jpg",
    ".jpeg": "jpeg",
    ".webp": "webp",
}
UPLOAD_READ_CHUNK_BYTES = 1024 * 1024
MIN_CHUNK_SIZE = 100
MAX_CHUNK_SIZE = 4000
MIN_CHUNK_OVERLAP = 0
MAX_CHUNK_OVERLAP = 1000


class DocumentNotFoundError(Exception):
    def __init__(self, document_id: str) -> None:
        self.document_id = document_id
        super().__init__(f"Document {document_id} not found")


class DocumentVectorDeletionError(Exception):
    pass


class UnsupportedFileTypeError(Exception):
    def __init__(self) -> None:
        super().__init__(
            "Unsupported file type. Only PDF, TXT, DOCX, PPT, PPTX, PNG, JPG, "
            "JPEG, and WEBP files are allowed."
        )


class EmptyFileError(Exception):
    def __init__(self) -> None:
        super().__init__("The uploaded file is empty.")


class UploadTooLargeError(Exception):
    def __init__(self, limit_mb: int) -> None:
        self.limit_mb = limit_mb
        super().__init__(f"File is larger than {limit_mb} MB.")


class DuplicateDocumentError(Exception):
    def __init__(self, existing: Document) -> None:
        self.existing = existing
        super().__init__(f'"{existing.filename}" has already been uploaded.')


class InvalidChunkSettingsError(Exception):
    pass


INTERRUPTED_PROCESSING_MESSAGE = (
    "Processing was interrupted when the backend restarted. Please upload the file again."
)


def recover_interrupted_documents(db: Session) -> int:
    stmt = select(Document).where(Document.status == "processing")
    documents = list(db.scalars(stmt))
    for document in documents:
        document.status = "failed"
        document.error_message = INTERRUPTED_PROCESSING_MESSAGE
        document.chunk_count = 0
    if documents:
        db.commit()
        logger.warning(
            "Marked %s interrupted document(s) as failed", len(documents)
        )
    graph_stmt = select(Document).where(Document.graph_status == "processing")
    graph_documents = list(db.scalars(graph_stmt))
    for document in graph_documents:
        document.graph_status = "failed"
        document.graph_error = (
            "Graph processing was interrupted when the backend restarted. "
            "Run the graph rebuild to try again."
        )
    if graph_documents:
        db.commit()
        logger.warning(
            "Marked %s interrupted graph job(s) as failed", len(graph_documents)
        )
    return len(documents)


def sanitize_filename(raw_name: str) -> str:
    name = raw_name.replace("\\", "/").rsplit("/", 1)[-1]
    name = "".join(char for char in name if char.isprintable()).strip()
    name = name.lstrip(".")
    if not name:
        return "untitled"
    if len(name) > 255:
        stem, dot, extension = name.rpartition(".")
        if dot and len(extension) <= 10:
            name = f"{stem[: 255 - len(extension) - 1]}.{extension}"
        else:
            name = name[:255]
    return name


def file_type_for(filename: str) -> str:
    extension = Path(filename).suffix.lower()
    file_type = FILE_TYPES.get(extension)
    if file_type is None:
        raise UnsupportedFileTypeError()
    return file_type


def resolve_chunk_settings(
    chunk_size: int | None, chunk_overlap: int | None, settings: Settings | None = None
) -> tuple[int, int]:
    settings = settings or get_settings()
    size = settings.chunk_size if chunk_size is None else chunk_size
    overlap = settings.chunk_overlap if chunk_overlap is None else chunk_overlap
    if not MIN_CHUNK_SIZE <= size <= MAX_CHUNK_SIZE:
        raise InvalidChunkSettingsError(
            f"Chunk size must be between {MIN_CHUNK_SIZE} and {MAX_CHUNK_SIZE} characters."
        )
    if not MIN_CHUNK_OVERLAP <= overlap <= MAX_CHUNK_OVERLAP:
        raise InvalidChunkSettingsError(
            f"Chunk overlap must be between {MIN_CHUNK_OVERLAP} and {MAX_CHUNK_OVERLAP} characters."
        )
    if overlap >= size:
        raise InvalidChunkSettingsError(
            "Chunk overlap must be smaller than the chunk size."
        )
    return size, overlap


def document_file_path(
    uploads_dir: Path, user_id: int, document_id: str, file_type: str
) -> Path:
    return uploads_dir / str(user_id) / f"{document_id}.{file_type}"


def original_file_path(
    originals_dir: Path, user_id: int, document_id: str, file_type: str
) -> Path:
    return originals_dir / str(user_id) / f"{document_id}.{file_type}"


def stored_original_path(originals_dir: Path, user_id: int, document_id: str, file_type: str) -> str:
    return f"{user_id}/{document_id}.{file_type}"


def resolve_stored_file(
    originals_dir: Path, relative_path: str | None
) -> Path | None:
    if not relative_path:
        return None
    base = originals_dir.resolve()
    candidate = (base / relative_path).resolve()
    if base != candidate and base not in candidate.parents:
        return None
    return candidate if candidate.is_file() else None


def is_path_within(path: Path, directory: Path) -> bool:
    try:
        resolved_dir = directory.resolve()
        resolved_path = path.resolve()
    except OSError:
        return False
    return resolved_path == resolved_dir or resolved_dir in resolved_path.parents


def list_documents(db: Session, user_id: int) -> list[Document]:
    stmt = (
        select(Document)
        .where(Document.user_id == user_id)
        .order_by(Document.created_at.desc())
    )
    return list(db.scalars(stmt))


def get_document(db: Session, user_id: int, document_id: str) -> Document:
    stmt = select(Document).where(
        Document.id == document_id, Document.user_id == user_id
    )
    document = db.scalar(stmt)
    if document is None:
        raise DocumentNotFoundError(document_id)
    return document


def find_duplicate(
    db: Session, user_id: int, content_hash: str
) -> Document | None:
    stmt = (
        select(Document)
        .where(
            Document.user_id == user_id,
            Document.content_hash == content_hash,
            Document.status != "failed",
        )
        .order_by(Document.created_at.desc())
    )
    return db.scalar(stmt)


def save_upload(
    upload: UploadFile, destination: Path, max_bytes: int
) -> tuple[int, str]:
    destination.parent.mkdir(parents=True, exist_ok=True)
    hasher = hashlib.sha256()
    size = 0
    with destination.open("wb") as handle:
        while True:
            chunk = upload.file.read(UPLOAD_READ_CHUNK_BYTES)
            if not chunk:
                break
            size += len(chunk)
            if size > max_bytes:
                raise UploadTooLargeError(max_bytes // (1024 * 1024))
            hasher.update(chunk)
            handle.write(chunk)
    if size == 0:
        raise EmptyFileError()
    return size, hasher.hexdigest()


def delete_document(
    db: Session,
    user_id: int,
    document_id: str,
    vector_store: ChromaVectorStore,
    settings: Settings | None = None,
) -> None:
    from app.services import graph_rebuild_service

    graph_rebuild_service.cancel_rebuild_job(
        user_id,
        document_id=document_id,
    )
    with document_graph_lock(document_id):
        _delete_document_locked(
            db,
            user_id=user_id,
            document_id=document_id,
            vector_store=vector_store,
            settings=settings,
        )
        graph_rebuild_service.cancel_rebuild_job_if_no_documents(
            db,
            user_id=user_id,
        )


def _delete_document_locked(
    db: Session,
    *,
    user_id: int,
    document_id: str,
    vector_store: ChromaVectorStore,
    settings: Settings | None = None,
) -> None:
    settings = settings or get_settings()
    document = get_document(db, user_id, document_id)
    try:
        vector_store.delete_document(document.id)
    except Exception as exc:
        logger.exception("Could not delete vectors for document %s", document.id)
        raise DocumentVectorDeletionError(
            "The document was not deleted because its indexed data could not be removed."
        ) from exc

    try:
        graph_service.delete_document_graph(
            db, document_id=document.id, user_id=user_id, commit=False
        )
    except Exception:
        logger.exception(
            "Could not delete graph data for document %s", document.id
        )
        db.rollback()

    file_path = document_file_path(
        settings.uploads_dir, user_id, document.id, document.file_type
    )
    original = resolve_stored_file(settings.originals_dir, document.original_path)
    db.delete(document)
    db.commit()

    for stored_file in (file_path, original):
        if stored_file is None:
            continue
        try:
            stored_file.unlink(missing_ok=True)
        except OSError:
            logger.warning("Could not remove stored document file %s", stored_file)

    logger.info("Deleted document %s", document_id)


def generate_document_id() -> str:
    return str(uuid4())
