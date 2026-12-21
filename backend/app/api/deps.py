from secrets import compare_digest
from typing import Annotated

from fastapi import Depends, HTTPException, Request, status
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import get_settings
from app.database.session import get_db, get_session_factory
from app.models.auth_session import AuthSession
from app.models.user import User
from app.services.auth_service import create_csrf_token, get_active_session
from app.services.embedding_service import EmbeddingService, get_embedding_service
from app.services.vector_store import ChromaVectorStore, get_vector_store

DbSession = Annotated[Session, Depends(get_db)]
SessionFactoryDep = Annotated[sessionmaker[Session], Depends(get_session_factory)]
EmbedderDep = Annotated[EmbeddingService, Depends(get_embedding_service)]
VectorStoreDep = Annotated[ChromaVectorStore, Depends(get_vector_store)]


def ensure_trusted_origin(request: Request) -> None:
    origin = request.headers.get("origin")
    if origin is not None and origin not in get_settings().cors_origins:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Request origin is not allowed.",
        )


def get_current_auth_session(request: Request, db: DbSession) -> AuthSession:
    token = request.cookies.get("intellisearch_access_token")
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
        )

    session = get_active_session(db, token)
    if session is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired session.",
        )

    if request.method not in {"GET", "HEAD", "OPTIONS"}:
        ensure_trusted_origin(request)
        csrf_token = request.headers.get("x-csrf-token")
        expected_token = create_csrf_token(session.id)
        if not csrf_token or not compare_digest(csrf_token, expected_token):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="CSRF validation failed.",
            )

    return session


CurrentAuthSession = Annotated[
    AuthSession, Depends(get_current_auth_session)
]


def get_current_user(session: CurrentAuthSession) -> User:
    return session.user


CurrentUser = Annotated[User, Depends(get_current_user)]
