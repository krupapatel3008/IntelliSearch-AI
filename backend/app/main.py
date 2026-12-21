import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.routes import auth, chat, conversations, documents, graph, health, search, web
from app.core.config import get_settings
from app.database.init_db import init_db
from app.database.session import SessionLocal
from app.services import document_service
from app.services.conversation_service import (
    ConversationNotFoundError,
    NothingToRegenerateError,
)
from app.services.document_service import (
    DocumentNotFoundError,
    DuplicateDocumentError,
    EmptyFileError,
    InvalidChunkSettingsError,
    UnsupportedFileTypeError,
    UploadTooLargeError,
)
from app.services.llm.base import LLMConfigurationError, LLMProviderError
from app.services.rag_service import RAGError
from app.services.web_search.base import (
    SearchConfigurationError,
    SearchProviderError,
)

logger = logging.getLogger(__name__)


def configure_logging(level: str) -> None:
    logging.basicConfig(
        level=level.upper(),
        format="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
    )


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    with SessionLocal() as db:
        document_service.recover_interrupted_documents(db)
    logger.info("Database initialized")
    yield


def create_app() -> FastAPI:
    settings = get_settings()
    configure_logging(settings.log_level)

    app = FastAPI(
        title=settings.app_name,
        version=settings.app_version,
        description="Backend API for IntelliSearch AI: chat, document RAG, and web search.",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.exception_handler(RequestValidationError)
    async def request_validation_handler(
        _: Request, exc: RequestValidationError
    ) -> JSONResponse:
        errors = [
            {key: error[key] for key in ("type", "loc", "msg") if key in error}
            for error in exc.errors()
        ]
        return JSONResponse(status_code=422, content={"detail": errors})

    @app.exception_handler(ConversationNotFoundError)
    async def conversation_not_found_handler(
        _: Request, __: ConversationNotFoundError
    ) -> JSONResponse:
        return JSONResponse(
            status_code=404, content={"detail": "Conversation not found"}
        )

    @app.exception_handler(NothingToRegenerateError)
    async def nothing_to_regenerate_handler(
        _: Request, __: NothingToRegenerateError
    ) -> JSONResponse:
        return JSONResponse(
            status_code=400,
            content={"detail": "There is no message to regenerate"},
        )

    @app.exception_handler(DocumentNotFoundError)
    async def document_not_found_handler(
        _: Request, __: DocumentNotFoundError
    ) -> JSONResponse:
        return JSONResponse(status_code=404, content={"detail": "Document not found"})

    @app.exception_handler(UnsupportedFileTypeError)
    async def unsupported_file_handler(
        _: Request, exc: UnsupportedFileTypeError
    ) -> JSONResponse:
        return JSONResponse(status_code=415, content={"detail": str(exc)})

    @app.exception_handler(EmptyFileError)
    async def empty_file_handler(_: Request, exc: EmptyFileError) -> JSONResponse:
        return JSONResponse(status_code=422, content={"detail": str(exc)})

    @app.exception_handler(UploadTooLargeError)
    async def upload_too_large_handler(
        _: Request, exc: UploadTooLargeError
    ) -> JSONResponse:
        return JSONResponse(status_code=413, content={"detail": str(exc)})

    @app.exception_handler(DuplicateDocumentError)
    async def duplicate_document_handler(
        _: Request, exc: DuplicateDocumentError
    ) -> JSONResponse:
        return JSONResponse(status_code=409, content={"detail": str(exc)})

    @app.exception_handler(InvalidChunkSettingsError)
    async def invalid_chunk_settings_handler(
        _: Request, exc: InvalidChunkSettingsError
    ) -> JSONResponse:
        return JSONResponse(status_code=422, content={"detail": str(exc)})

    @app.exception_handler(RAGError)
    async def rag_error_handler(_: Request, exc: RAGError) -> JSONResponse:
        logger.warning("RAG error: %s", exc)
        return JSONResponse(status_code=503, content={"detail": str(exc)})

    @app.exception_handler(LLMConfigurationError)
    async def llm_configuration_handler(
        _: Request, exc: LLMConfigurationError
    ) -> JSONResponse:
        logger.info("LLM configuration error: %s", exc)
        return JSONResponse(status_code=503, content={"detail": str(exc)})

    @app.exception_handler(SearchConfigurationError)
    async def search_configuration_handler(
        _: Request, exc: SearchConfigurationError
    ) -> JSONResponse:
        logger.info("Web search configuration error: %s", exc)
        return JSONResponse(status_code=503, content={"detail": str(exc)})

    @app.exception_handler(SearchProviderError)
    async def search_provider_handler(
        _: Request, exc: SearchProviderError
    ) -> JSONResponse:
        logger.warning("Web search provider error: %s", exc)
        return JSONResponse(status_code=502, content={"detail": str(exc)})

    @app.exception_handler(LLMProviderError)
    async def llm_provider_handler(_: Request, exc: LLMProviderError) -> JSONResponse:
        logger.warning("LLM provider error: %s", exc)
        return JSONResponse(status_code=502, content={"detail": str(exc)})

    @app.exception_handler(Exception)
    async def unhandled_exception_handler(
        request: Request, exc: Exception
    ) -> JSONResponse:
        logger.exception(
            "Unhandled error on %s %s", request.method, request.url.path, exc_info=exc
        )
        return JSONResponse(
            status_code=500, content={"detail": "Internal server error"}
        )

    @app.get("/", tags=["root"])
    async def root() -> dict[str, str]:
        return {
            "message": f"{settings.app_name} is running",
            "docs": "/docs",
            "health": "/api/health",
        }

    app.include_router(health.router, prefix="/api")
    app.include_router(auth.router, prefix="/api")
    app.include_router(conversations.router, prefix="/api")
    app.include_router(chat.router, prefix="/api")
    app.include_router(documents.router, prefix="/api")
    app.include_router(graph.router, prefix="/api")
    app.include_router(search.router, prefix="/api")
    app.include_router(web.router, prefix="/api")

    return app


app = create_app()
