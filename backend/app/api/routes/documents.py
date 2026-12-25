import logging
import mimetypes

from fastapi import (
    APIRouter,
    BackgroundTasks,
    File,
    Form,
    HTTPException,
    Query,
    Response,
    UploadFile,
    status,
)
from fastapi.responses import FileResponse

from app.api.deps import (
    CurrentUser,
    DbSession,
    EmbedderDep,
    SessionFactoryDep,
    VectorStoreDep,
)
from app.core.config import get_settings
from app.models.document import Document
from app.schemas.document import DocumentChunkRead, DocumentDetailRead, DocumentRead
from app.services import document_service
from app.services.document_processing import process_document
from app.services.document_service import (
    DuplicateDocumentError,
    UploadTooLargeError,
    document_file_path,
)
from app.services.rag_service import RAGError

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/documents", tags=["documents"])


@router.get("", response_model=list[DocumentRead])
def list_documents(db: DbSession, user: CurrentUser) -> list[DocumentRead]:
    documents = document_service.list_documents(db, user.id)
    return [DocumentRead.model_validate(document) for document in documents]


@router.post("", response_model=DocumentRead, status_code=status.HTTP_201_CREATED)
def upload_document(
    background_tasks: BackgroundTasks,
    db: DbSession,
    user: CurrentUser,
    session_factory: SessionFactoryDep,
    embedder: EmbedderDep,
    vector_store: VectorStoreDep,
    file: UploadFile = File(...),
    chunk_size: int | None = Form(default=None),
    chunk_overlap: int | None = Form(default=None),
) -> DocumentRead:
    settings = get_settings()
    original_name = document_service.sanitize_filename(file.filename or "")
    file_type = document_service.file_type_for(original_name)
    size, overlap = document_service.resolve_chunk_settings(
        chunk_size, chunk_overlap, settings
    )

    document_id = document_service.generate_document_id()
    destination = document_file_path(
        settings.uploads_dir, user.id, document_id, file_type
    )
    try:
        try:
            size_bytes, content_hash = document_service.save_upload(
                file,
                destination,
                settings.max_upload_size_mb * 1024 * 1024,
            )
        finally:
            file.file.close()

        existing = document_service.find_duplicate(db, user.id, content_hash)
        if existing is not None:
            raise DuplicateDocumentError(existing)

        document = Document(
            id=document_id,
            user_id=user.id,
            filename=original_name,
            file_type=file_type,
            size_bytes=size_bytes,
            status="processing",
            content_hash=content_hash,
        )
        db.add(document)
        db.commit()
        db.refresh(document)
    except Exception:
        destination.unlink(missing_ok=True)
        raise

    background_tasks.add_task(
        process_document,
        document_id=document.id,
        user_id=user.id,
        file_path=destination,
        file_type=file_type,
        filename=original_name,
        chunk_size=size,
        chunk_overlap=overlap,
        session_factory=session_factory,
        embedder=embedder,
        vector_store=vector_store,
    )
    return DocumentRead.model_validate(document)


@router.get("/{document_id}", response_model=DocumentRead)
def get_document(
    document_id: str, db: DbSession, user: CurrentUser
) -> DocumentRead:
    document = document_service.get_document(db, user.id, document_id)
    return DocumentRead.model_validate(document)


@router.get("/{document_id}/chunks", response_model=DocumentDetailRead)
def get_document_chunks(
    document_id: str,
    db: DbSession,
    user: CurrentUser,
    vector_store: VectorStoreDep,
    limit: int = Query(default=500, ge=1, le=2000),
    offset: int = Query(default=0, ge=0),
) -> DocumentDetailRead:
    document = document_service.get_document(db, user.id, document_id)
    try:
        stored = vector_store.get_document_chunks(
            document_id=document.id, user_id=user.id
        )
    except Exception as exc:
        logger.exception("Could not load chunks for document %s", document.id)
        raise RAGError(
            "Could not load this document's indexed text right now. Please try again."
        ) from exc

    chunks: list[DocumentChunkRead] = []
    for result in stored:
        content = result.content.strip()
        if not content:
            continue
        metadata = result.metadata
        raw_page = metadata.get("page")
        page = (
            int(raw_page)
            if isinstance(raw_page, (int, float)) and raw_page >= 1
            else None
        )
        chunks.append(
            DocumentChunkRead(
                chunk_index=int(metadata.get("chunk_index", 0) or 0),
                page=page,
                content=content,
            )
        )
    chunks.sort(key=lambda chunk: chunk.chunk_index)
    return DocumentDetailRead(
        document=DocumentRead.model_validate(document),
        chunks=chunks[offset : offset + limit],
        total_chunks=len(chunks),
    )


@router.get("/{document_id}/file")
def get_document_original_file(
    document_id: str, db: DbSession, user: CurrentUser
) -> FileResponse:
    document = document_service.get_document(db, user.id, document_id)
    stored = document_service.resolve_stored_file(
        get_settings().originals_dir, document.original_path
    )
    if stored is None:
        raise HTTPException(
            status_code=404,
            detail="The original file is not stored for this document.",
        )
    media_type = mimetypes.guess_type(document.filename)[0]
    if not media_type:
        media_type = mimetypes.guess_type(f"file.{document.file_type}")[0]
    return FileResponse(
        stored,
        media_type=media_type or "application/octet-stream",
        headers={"X-Content-Type-Options": "nosniff"},
    )


@router.delete("/{document_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_document(
    document_id: str,
    db: DbSession,
    user: CurrentUser,
    vector_store: VectorStoreDep,
) -> Response:
    try:
        document_service.delete_document(db, user.id, document_id, vector_store)
    except document_service.DocumentVectorDeletionError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc
    return Response(status_code=status.HTTP_204_NO_CONTENT)
