from __future__ import annotations

import hashlib
import logging
from urllib.parse import urlparse

from sqlalchemy.orm import Session, sessionmaker

from app.core.config import get_settings
from app.models.document import Document
from app.services import document_service
from app.services.protocols import Embedder, VectorStore
from app.services.web_search.content import fetch_readable_content

logger = logging.getLogger(__name__)


def normalize_web_url(raw: str) -> str | None:
    url = (raw or "").strip()
    if not url:
        return None
    try:
        parsed = urlparse(url)
    except ValueError:
        return None
    if parsed.scheme.lower() not in ("http", "https") or not parsed.netloc:
        return None
    return url[:2000]


def web_content_hash(url: str) -> str:
    return hashlib.sha256(f"web:{url}".encode("utf-8")).hexdigest()


def _fail_document(
    session_factory: sessionmaker[Session], document_id: str, message: str
) -> None:
    try:
        with session_factory() as db:
            document = db.get(Document, document_id)
            if document is None:
                return
            document.status = "failed"
            document.error_message = message
            document.chunk_count = 0
            document.graph_status = "pending"
            document.graph_error = None
            db.commit()
    except Exception:
        logger.exception("Could not mark saved web source %s as failed", document_id)


def process_web_source(
    *,
    document_id: str,
    user_id: int,
    url: str,
    title: str,
    fallback_content: str,
    session_factory: sessionmaker[Session],
    embedder: Embedder,
    vector_store: VectorStore,
) -> None:
    """Fetch readable page text and run it through the standard indexing pipeline."""
    from app.services.document_processing import process_document

    settings = get_settings()
    try:
        fetched = fetch_readable_content(
            url, fallback_content or "", settings=settings
        )
        if not fetched.text.strip():
            _fail_document(
                session_factory,
                document_id,
                "No readable content could be extracted from this web page or search result.",
            )
            return

        content_path = document_service.original_file_path(
            settings.originals_dir, user_id, document_id, "txt"
        )
        try:
            content_path.parent.mkdir(parents=True, exist_ok=True)
            content_path.write_text(fetched.text, encoding="utf-8")
        except OSError as exc:
            raise RuntimeError("Could not store the saved web content.") from exc

        with session_factory() as db:
            document = db.get(Document, document_id)
            if document is None:
                return
            document.size_bytes = len(fetched.text.encode("utf-8"))
            document.original_path = f"{user_id}/{document_id}.txt"
            document.error_message = None
            db.commit()

        logger.info(
            "Saving web source %s (%s) for document %s",
            url,
            fetched.extraction_method,
            document_id,
        )
        process_document(
            document_id=document_id,
            user_id=user_id,
            file_path=content_path,
            file_type="web",
            filename=title,
            chunk_size=settings.chunk_size,
            chunk_overlap=settings.chunk_overlap,
            session_factory=session_factory,
            embedder=embedder,
            vector_store=vector_store,
            extraction_method_override=fetched.extraction_method,
        )
    except Exception:
        logger.exception("Could not process saved web source %s", url)
        _fail_document(
            session_factory,
            document_id,
            "Processing this saved web source failed. Please try again.",
        )
