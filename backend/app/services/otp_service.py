from __future__ import annotations

import hashlib
import hmac
import logging
import secrets
from datetime import datetime, timedelta, timezone
from uuid import uuid4

from sqlalchemy import case, delete, func, or_, select, update
from sqlalchemy.dialects.postgresql import insert as postgresql_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.database.base import utcnow
from app.models.auth_session import AuthSession
from app.models.email_otp import EmailOtp, OtpRateLimit
from app.models.pending_signup import PendingSignup
from app.models.user import User
from app.services.auth_service import hash_password
from app.services.email_service import EmailDeliveryError, EmailSender

logger = logging.getLogger(__name__)

OTP_TTL = timedelta(minutes=5)
OTP_COOLDOWN = timedelta(seconds=60)
PENDING_SIGNUP_TTL = timedelta(hours=24)
RESET_TOKEN_TTL = timedelta(minutes=10)
MAX_OTP_ATTEMPTS = 5
REQUEST_WINDOW = timedelta(hours=1)
REQUEST_EMAIL_LIMIT = 5
REQUEST_IP_LIMIT = 20
VERIFY_WINDOW = timedelta(hours=1)
VERIFY_EMAIL_LIMIT = 10
VERIFY_IP_LIMIT = 30
LOGIN_FAILURE_WINDOW = timedelta(hours=1)
LOGIN_USERNAME_LIMIT = 5
LOGIN_IP_LIMIT = 30
GENERIC_REQUEST_MESSAGE = (
    "If the account is eligible, an email with further instructions will be sent."
)


class OtpVerificationError(Exception):
    pass


class SignupConflictError(Exception):
    pass


def _utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _keyed_digest(purpose: str, value: str) -> str:
    key = get_settings().jwt_secret_key.encode("utf-8")
    message = f"intellisearch-email-otp:{purpose}:{value}".encode("utf-8")
    return hmac.new(key, message, hashlib.sha256).hexdigest()


def _consume_rate_limit(
    db: Session,
    *,
    scope: str,
    value: str,
    now: datetime,
    window: timedelta,
    limit: int,
) -> bool:
    key = _keyed_digest(f"rate-limit:{scope}", value)
    window_seconds = int(window.total_seconds())
    bucket = datetime.fromtimestamp(
        int(now.timestamp()) // window_seconds * window_seconds,
        tz=timezone.utc,
    )
    dialect = db.get_bind().dialect.name
    insert_statement = (
        sqlite_insert(OtpRateLimit)
        if dialect == "sqlite"
        else postgresql_insert(OtpRateLimit)
        if dialect == "postgresql"
        else None
    )
    if insert_statement is None:
        raise RuntimeError("OTP rate limits require SQLite or PostgreSQL.")

    statement = insert_statement.values(
        key=key,
        window_started_at=bucket,
        count=1,
    )
    statement = statement.on_conflict_do_update(
        index_elements=[OtpRateLimit.key],
        set_={
            "window_started_at": bucket,
            "count": case(
                (OtpRateLimit.window_started_at == bucket, OtpRateLimit.count + 1),
                else_=1,
            ),
        },
        where=or_(
            OtpRateLimit.window_started_at != bucket,
            OtpRateLimit.count < limit,
        ),
    ).returning(OtpRateLimit.key)
    return db.execute(statement).scalar_one_or_none() is not None


def login_is_rate_limited(
    db: Session, *, username: str, client_ip: str
) -> bool:
    now = utcnow()
    window_seconds = int(LOGIN_FAILURE_WINDOW.total_seconds())
    bucket = datetime.fromtimestamp(
        int(now.timestamp()) // window_seconds * window_seconds,
        tz=timezone.utc,
    )
    limits = (
        ("login-username", username.lower(), LOGIN_USERNAME_LIMIT),
        ("login-ip", client_ip, LOGIN_IP_LIMIT),
    )
    for scope, value, limit in limits:
        key = _keyed_digest(f"rate-limit:{scope}", value)
        rate_limit = db.get(OtpRateLimit, key)
        if (
            rate_limit is not None
            and _utc(rate_limit.window_started_at) == bucket
            and rate_limit.count >= limit
        ):
            return True
    return False


def record_login_failure(
    db: Session, *, username: str, client_ip: str
) -> None:
    now = utcnow()
    _consume_rate_limit(
        db,
        scope="login-username",
        value=username.lower(),
        now=now,
        window=LOGIN_FAILURE_WINDOW,
        limit=LOGIN_USERNAME_LIMIT,
    )
    _consume_rate_limit(
        db,
        scope="login-ip",
        value=client_ip,
        now=now,
        window=LOGIN_FAILURE_WINDOW,
        limit=LOGIN_IP_LIMIT,
    )
    db.commit()


def _get_user_by_email(db: Session, email: str) -> User | None:
    return db.scalar(select(User).where(func.lower(User.email) == email))


def _request_rate_limits_allow(
    db: Session,
    *,
    email: str,
    purpose: str,
    client_ip: str,
    now: datetime,
) -> bool:
    email_allowed = _consume_rate_limit(
        db,
        scope="request-email",
        value=f"{purpose}:{email}",
        now=now,
        window=REQUEST_WINDOW,
        limit=REQUEST_EMAIL_LIMIT,
    )
    ip_allowed = _consume_rate_limit(
        db,
        scope="request-ip",
        value=client_ip,
        now=now,
        window=REQUEST_WINDOW,
        limit=REQUEST_IP_LIMIT,
    )
    return email_allowed and ip_allowed


def _prune_expired_records(db: Session, now: datetime) -> None:
    db.execute(
        delete(OtpRateLimit).where(
            OtpRateLimit.window_started_at < now - timedelta(days=1)
        ).execution_options(synchronize_session=False)
    )
    db.execute(
        delete(EmailOtp).where(
            EmailOtp.expires_at < now - timedelta(days=1)
        ).execution_options(synchronize_session=False)
    )
    expired_signups = select(PendingSignup.email).where(
        PendingSignup.created_at < now - PENDING_SIGNUP_TTL
    )
    db.execute(
        delete(EmailOtp).where(
            EmailOtp.purpose == "signup_verification",
            EmailOtp.email.in_(expired_signups),
        ).execution_options(synchronize_session=False)
    )
    db.execute(
        delete(PendingSignup).where(
            PendingSignup.created_at < now - PENDING_SIGNUP_TTL
        ).execution_options(synchronize_session=False)
    )


def _signup_conflicts_with_user(
    db: Session, *, username: str, email: str
) -> bool:
    return (
        db.scalar(
            select(User.id).where(
                or_(
                    func.lower(User.username) == username,
                    func.lower(User.email) == email,
                )
            )
        )
        is not None
    )


def start_email_signup(
    db: Session,
    email_sender: EmailSender,
    *,
    username: str,
    email: str,
    password_hash: str,
    client_ip: str,
) -> None:
    now = utcnow()
    _prune_expired_records(db, now)
    if not _request_rate_limits_allow(
        db,
        email=email,
        purpose="signup_verification",
        client_ip=client_ip,
        now=now,
    ):
        db.commit()
        return
    if _signup_conflicts_with_user(db, username=username, email=email):
        db.commit()
        raise SignupConflictError

    pending = db.get(PendingSignup, email)
    pending_username = db.scalar(
        select(PendingSignup.email).where(PendingSignup.username == username)
    )
    if pending is None and pending_username is None:
        db.add(
            PendingSignup(
                email=email,
                username=username,
                password_hash=password_hash,
                created_at=now,
            )
        )
        try:
            db.commit()
        except IntegrityError as exc:
            db.rollback()
            pending = db.get(PendingSignup, email)
            pending_username = db.scalar(
                select(PendingSignup.email).where(
                    PendingSignup.username == username
                )
            )
            if _signup_conflicts_with_user(db, username=username, email=email):
                raise SignupConflictError from None
            if pending_username is not None:
                raise SignupConflictError from None
            if pending is None:
                raise exc
            if pending.username != username:
                raise SignupConflictError from None
    elif pending is None or pending.username != username:
        db.commit()
        raise SignupConflictError
    else:
        db.commit()

    request_email_otp(
        db,
        email_sender,
        email=email,
        purpose="signup_verification",
        client_ip=client_ip,
        rate_limit_checked=True,
    )


def request_email_otp(
    db: Session,
    email_sender: EmailSender,
    *,
    email: str,
    purpose: str,
    client_ip: str,
    rate_limit_checked: bool = False,
) -> bool:
    now = utcnow()
    rate_limits_allow = rate_limit_checked or _request_rate_limits_allow(
        db,
        email=email,
        purpose=purpose,
        client_ip=client_ip,
        now=now,
    )
    _prune_expired_records(db, now)
    user = None
    if purpose == "signup_verification":
        pending_signup = db.get(PendingSignup, email)
        eligible = pending_signup is not None and (
            now - _utc(pending_signup.created_at) < PENDING_SIGNUP_TTL
        )
    else:
        user = _get_user_by_email(db, email)
        eligible = user is not None and not (
            purpose == "verify_email" and user.email_verified
        )

    latest = db.scalar(
        select(EmailOtp.created_at)
        .where(EmailOtp.email == email, EmailOtp.purpose == purpose)
        .order_by(EmailOtp.created_at.desc())
        .limit(1)
    )
    cooldown_elapsed = latest is None or (
        now - _utc(latest) >= OTP_COOLDOWN
    )
    if not (rate_limits_allow and eligible and cooldown_elapsed):
        db.commit()
        return False

    code = f"{secrets.randbelow(1_000_000):06d}"
    otp = EmailOtp(
        id=str(uuid4()),
        user_id=user.id if user is not None else None,
        email=email,
        purpose=purpose,
        otp_hash=_keyed_digest(f"otp:{purpose}", f"{email}:{code}"),
        created_at=now,
        expires_at=now + OTP_TTL,
    )
    db.execute(
        update(EmailOtp)
        .where(
            EmailOtp.email == email,
            EmailOtp.purpose == purpose,
        )
        .values(
            consumed_at=func.coalesce(EmailOtp.consumed_at, now),
            reset_token_consumed_at=func.coalesce(
                EmailOtp.reset_token_consumed_at, now
            ),
        )
        .execution_options(synchronize_session=False)
    )
    db.add(otp)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        logger.warning("Concurrent email OTP issuance was rejected.")
        return False

    try:
        email_sender.send_email(
            email,
            "Your IntelliSearch verification code",
            (
                f"Your code is {code}. It expires in 5 minutes. "
                "If you did not request this code, you can ignore this message."
            ),
        )
    except EmailDeliveryError:
        db.execute(
            update(EmailOtp)
            .where(EmailOtp.id == otp.id, EmailOtp.consumed_at.is_(None))
            .values(consumed_at=utcnow())
        )
        db.commit()
        logger.warning("Email OTP delivery failed.")
        return False
    return True


def _verify_otp_record(
    db: Session,
    *,
    email: str,
    purpose: str,
    code: str,
    client_ip: str,
) -> EmailOtp:
    now = utcnow()
    email_allowed = _consume_rate_limit(
        db,
        scope="verify-email",
        value=f"{purpose}:{email}",
        now=now,
        window=VERIFY_WINDOW,
        limit=VERIFY_EMAIL_LIMIT,
    )
    ip_allowed = _consume_rate_limit(
        db,
        scope="verify-ip",
        value=client_ip,
        now=now,
        window=VERIFY_WINDOW,
        limit=VERIFY_IP_LIMIT,
    )
    _prune_expired_records(db, now)
    if not (email_allowed and ip_allowed):
        db.commit()
        raise OtpVerificationError

    otp = db.scalar(
        select(EmailOtp)
        .where(
            EmailOtp.email == email,
            EmailOtp.purpose == purpose,
            EmailOtp.consumed_at.is_(None),
            EmailOtp.expires_at > now,
            EmailOtp.attempts < MAX_OTP_ATTEMPTS,
        )
        .order_by(EmailOtp.created_at.desc())
        .limit(1)
    )
    if otp is None:
        db.commit()
        raise OtpVerificationError

    expected_hash = _keyed_digest(f"otp:{purpose}", f"{email}:{code}")
    if not hmac.compare_digest(otp.otp_hash, expected_hash):
        db.execute(
            update(EmailOtp)
            .where(
                EmailOtp.id == otp.id,
                EmailOtp.consumed_at.is_(None),
                EmailOtp.expires_at > now,
                EmailOtp.attempts < MAX_OTP_ATTEMPTS,
            )
            .values(attempts=EmailOtp.attempts + 1)
            .execution_options(synchronize_session=False)
        )
        db.commit()
        raise OtpVerificationError

    result = db.execute(
        update(EmailOtp)
        .where(
            EmailOtp.id == otp.id,
            EmailOtp.consumed_at.is_(None),
            EmailOtp.expires_at > now,
            EmailOtp.attempts < MAX_OTP_ATTEMPTS,
        )
        .values(consumed_at=now)
        .execution_options(synchronize_session=False)
    )
    if result.rowcount != 1:
        db.commit()
        raise OtpVerificationError
    return otp


def verify_email_otp(
    db: Session,
    *,
    email: str,
    purpose: str,
    code: str,
    client_ip: str,
) -> User:
    otp = _verify_otp_record(
        db,
        email=email,
        purpose=purpose,
        code=code,
        client_ip=client_ip,
    )
    if purpose == "signup_verification":
        pending = db.get(PendingSignup, email)
        if pending is None or (
            utcnow() - _utc(pending.created_at) >= PENDING_SIGNUP_TTL
        ):
            db.commit()
            raise OtpVerificationError

        username = pending.username
        if _signup_conflicts_with_user(db, username=username, email=email):
            db.execute(
                delete(EmailOtp).where(
                    EmailOtp.email == email,
                    EmailOtp.purpose == "signup_verification",
                )
            )
            db.delete(pending)
            db.commit()
            raise SignupConflictError

        user = User(
            username=pending.username,
            email=email,
            email_verified=True,
            password_hash=pending.password_hash,
        )
        db.add(user)
        db.delete(pending)
        try:
            db.flush()
            otp.user_id = user.id
            db.commit()
        except IntegrityError as exc:
            db.rollback()
            if not _signup_conflicts_with_user(
                db, username=username, email=email
            ):
                raise
            pending = db.get(PendingSignup, email)
            if pending is not None:
                db.delete(pending)
            db.execute(
                delete(EmailOtp).where(
                    EmailOtp.email == email,
                    EmailOtp.purpose == "signup_verification",
                )
            )
            db.commit()
            raise SignupConflictError from exc
        return user

    user = db.get(User, otp.user_id)
    if user is None or (user.email or "").lower() != email:
        db.commit()
        raise OtpVerificationError
    user.email_verified = True
    db.commit()
    return user


def verify_password_reset_otp(
    db: Session,
    *,
    email: str,
    code: str,
    client_ip: str,
) -> tuple[str, datetime]:
    otp = _verify_otp_record(
        db,
        email=email,
        purpose="password_reset",
        code=code,
        client_ip=client_ip,
    )
    user = db.get(User, otp.user_id)
    if user is None or (user.email or "").lower() != email:
        db.commit()
        raise OtpVerificationError

    reset_token = secrets.token_urlsafe(32)
    expires_at = utcnow() + RESET_TOKEN_TTL
    otp.reset_token_hash = _keyed_digest("password-reset", reset_token)
    otp.reset_token_expires_at = expires_at
    otp.reset_token_consumed_at = None
    user.email_verified = True
    db.commit()
    return reset_token, expires_at


def complete_password_reset(
    db: Session,
    *,
    email: str,
    reset_token: str,
    new_password: str,
) -> None:
    now = utcnow()
    token_hash = _keyed_digest("password-reset", reset_token)
    otp = db.scalar(
        select(EmailOtp).where(
            EmailOtp.email == email,
            EmailOtp.purpose == "password_reset",
            EmailOtp.reset_token_hash == token_hash,
            EmailOtp.reset_token_expires_at > now,
            EmailOtp.reset_token_consumed_at.is_(None),
        )
    )
    if otp is None:
        raise OtpVerificationError

    result = db.execute(
        update(EmailOtp)
        .where(
            EmailOtp.id == otp.id,
            EmailOtp.reset_token_hash == token_hash,
            EmailOtp.reset_token_expires_at > now,
            EmailOtp.reset_token_consumed_at.is_(None),
        )
        .values(reset_token_consumed_at=now)
        .execution_options(synchronize_session=False)
    )
    if result.rowcount != 1:
        db.commit()
        raise OtpVerificationError

    user = db.get(User, otp.user_id)
    if user is None or (user.email or "").lower() != email:
        db.commit()
        raise OtpVerificationError
    user.password_hash = hash_password(new_password)
    db.execute(
        update(AuthSession)
        .where(
            AuthSession.user_id == user.id,
            AuthSession.revoked_at.is_(None),
        )
        .values(revoked_at=now)
    )
    db.commit()
