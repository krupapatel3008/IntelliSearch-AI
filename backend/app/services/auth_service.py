import hmac
from datetime import datetime, timedelta
from hashlib import sha256
from secrets import token_urlsafe
from uuid import uuid4

import jwt
from pwdlib import PasswordHash
from pwdlib.exceptions import HashVerificationError, UnknownHashError
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.database.base import utcnow
from app.models.auth_session import AuthSession
from app.models.user import User

password_hasher = PasswordHash.recommended()
DUMMY_PASSWORD_HASH = password_hasher.hash(token_urlsafe(32))


def hash_password(password: str) -> str:
    return password_hasher.hash(password)


def verify_password(password: str, password_hash: str | None) -> bool:
    if password_hash is None:
        password_hash = DUMMY_PASSWORD_HASH
    try:
        return password_hasher.verify(password, password_hash)
    except (HashVerificationError, UnknownHashError):
        return False


def create_auth_token(
    db: Session, user: User, settings: Settings | None = None
) -> tuple[str, datetime, str]:
    settings = settings or get_settings()
    now = utcnow()
    expires_at = now + timedelta(minutes=settings.jwt_access_token_minutes)
    session_id = str(uuid4())
    db.execute(delete(AuthSession).where(AuthSession.expires_at <= now))
    db.add(
        AuthSession(
            id=session_id,
            user_id=user.id,
            expires_at=expires_at,
        )
    )
    db.commit()
    token = jwt.encode(
        {
            "sub": str(user.id),
            "jti": session_id,
            "iat": now,
            "exp": expires_at,
        },
        settings.jwt_secret_key,
        algorithm="HS256",
    )
    return token, expires_at, session_id


def create_csrf_token(
    session_id: str, settings: Settings | None = None
) -> str:
    settings = settings or get_settings()
    message = f"intellisearch-csrf-v1:{session_id}".encode()
    return hmac.new(
        settings.jwt_secret_key.encode(),
        message,
        sha256,
    ).hexdigest()


def get_active_session(
    db: Session, token: str, settings: Settings | None = None
) -> AuthSession | None:
    settings = settings or get_settings()
    try:
        claims = jwt.decode(
            token,
            settings.jwt_secret_key,
            algorithms=["HS256"],
            options={"require": ["sub", "jti", "iat", "exp"]},
        )
        user_id = int(claims["sub"])
        session_id = claims["jti"]
    except (jwt.InvalidTokenError, KeyError, TypeError, ValueError):
        return None

    if not isinstance(session_id, str):
        return None
    return db.scalar(
        select(AuthSession).where(
            AuthSession.id == session_id,
            AuthSession.user_id == user_id,
            AuthSession.revoked_at.is_(None),
            AuthSession.expires_at > utcnow(),
        )
    )
