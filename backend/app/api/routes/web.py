from urllib.parse import urlparse

from fastapi import APIRouter, BackgroundTasks, status
from sqlalchemy.orm import Session, sessionmaker

from app.api.deps import (
    CurrentUser,
    DbSession,
    EmbedderDep,
    SessionFactoryDep,
    VectorStoreDep,
)
from app.database.base import utcnow
from app.models.document import Document
from app.schemas.document import DocumentRead
from app.schemas.web import (
    WebSourceSaveRequest,
    WebSourceSaveResponse,
    WebSourceSaveResult,
)
from app.services import document_service
from app.services.protocols import Embedder, VectorStore
from app.services.web_search.save_service import (
    normalize_web_url,
    process_web_source,
    web_content_hash,
)

router = APIRouter(prefix="/web", tags=["web"])


@router.post(
    "/save",
    response_model=WebSourceSaveResponse,
    status_code=status.HTTP_201_CREATED,
)
def save_web_sources(
    payload: WebSourceSaveRequest,
    background_tasks: BackgroundTasks,
    db: DbSession,
    user: CurrentUser,
    session_factory: SessionFactoryDep,
    embedder: EmbedderDep,
    vector_store: VectorStoreDep,
) -> WebSourceSaveResponse:
    results: list[WebSourceSaveResult] = []
    saved_count = 0
    for candidate in payload.results:
        normalized_url = normalize_web_url(candidate.url)
        if normalized_url is None:
            results.append(
                WebSourceSaveResult(
                    url=candidate.url[:2000],
                    status="failed",
                    message="Only http:// and https:// URLs can be saved.",
                )
            )
            continue

        content_hash = web_content_hash(normalized_url)
        existing = document_service.find_duplicate(db, user.id, content_hash)
        if existing is not None:
            results.append(
                WebSourceSaveResult(
                    url=normalized_url,
                    status="duplicate",
                    document=DocumentRead.model_validate(existing),
                    message=f'"{existing.filename}" is already in your knowledge base.',
                )
            )
            continue

        host = urlparse(normalized_url).netloc or "web-source"
        raw_title = (candidate.title or "").strip() or host
        filename = document_service.sanitize_filename(raw_title)[:255] or "web-source"
        document_id = document_service.generate_document_id()
        document = Document(
            id=document_id,
            user_id=user.id,
            filename=filename,
            file_type="web",
            size_bytes=max(1, len(candidate.content.encode("utf-8"))),
            status="processing",
            content_hash=content_hash,
            source_url=normalized_url,
            published_date=candidate.published_date or None,
            retrieved_at=utcnow(),
        )
        db.add(document)
        db.commit()
        db.refresh(document)

        background_tasks.add_task(
            process_web_source,
            document_id=document.id,
            user_id=user.id,
            url=normalized_url,
            title=filename,
            fallback_content=candidate.content,
            session_factory=session_factory,
            embedder=embedder,
            vector_store=vector_store,
        )
        results.append(
            WebSourceSaveResult(
                url=normalized_url,
                status="saved",
                document=DocumentRead.model_validate(document),
                message="Saved to your knowledge base and queued for indexing.",
            )
        )
        saved_count += 1

    return WebSourceSaveResponse(results=results, saved_count=saved_count)
