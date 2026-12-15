from typing import Annotated

from fastapi import Depends
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import get_settings
from app.database.session import get_db, get_session_factory
from app.models.user import User
from app.services.embedding_service import EmbeddingService, get_embedding_service
from app.services.vector_store import ChromaVectorStore, get_vector_store

DbSession = Annotated[Session, Depends(get_db)]
SessionFactoryDep = Annotated[sessionmaker[Session], Depends(get_session_factory)]
EmbedderDep = Annotated[EmbeddingService, Depends(get_embedding_service)]
VectorStoreDep = Annotated[ChromaVectorStore, Depends(get_vector_store)]


def get_current_user(db: DbSession) -> User:
    username = get_settings().default_username
    user = db.scalar(select(User).where(User.username == username))
    if user is not None:
        return user

    user = User(username=username)
    db.add(user)
    try:
        db.commit()
        db.refresh(user)
    except IntegrityError:
        db.rollback()
        existing = db.scalar(select(User).where(User.username == username))
        if existing is None:
            raise
        user = existing
    return user


CurrentUser = Annotated[User, Depends(get_current_user)]
