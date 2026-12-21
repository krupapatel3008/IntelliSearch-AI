from secrets import compare_digest

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import (
    CurrentAuthSession,
    CurrentUser,
    DbSession,
    ensure_trusted_origin,
)
from app.core.config import get_settings
from app.database.base import utcnow
from app.models.user import User
from app.schemas.auth import (
    AuthSessionRead,
    AuthUserRead,
    CsrfTokenRead,
    EmailOtpRequest,
    EmailOtpRequestRead,
    EmailOtpVerifyRequest,
    LegacyClaimRequest,
    LoginRequest,
    PasswordResetCompleteRead,
    PasswordResetCompleteRequest,
    PasswordResetOtpVerifyRequest,
    PasswordResetVerificationRead,
    ProfileUpdateRequest,
    RegisterRequest,
)
from app.services.auth_service import (
    create_auth_token,
    create_csrf_token,
    hash_password,
    verify_password,
)
from app.services.email_service import EmailSender, get_email_sender
from app.services.otp_service import (
    GENERIC_REQUEST_MESSAGE,
    OtpVerificationError,
    SignupConflictError,
    complete_password_reset,
    login_is_rate_limited,
    record_login_failure,
    request_email_otp,
    start_email_signup,
    verify_email_otp,
    verify_password_reset_otp,
)

router = APIRouter(prefix="/auth", tags=["authentication"])
ACCESS_COOKIE_NAME = "intellisearch_access_token"


def _set_access_cookie(response: Response, token: str) -> None:
    settings = get_settings()
    secure = settings.environment.lower() == "production"
    response.set_cookie(
        key=ACCESS_COOKIE_NAME,
        value=token,
        max_age=settings.jwt_access_token_minutes * 60,
        httponly=True,
        secure=secure,
        samesite="lax",
        path="/api",
    )


def _clear_access_cookie(response: Response) -> None:
    settings = get_settings()
    secure = settings.environment.lower() == "production"
    response.delete_cookie(
        key=ACCESS_COOKIE_NAME,
        httponly=True,
        secure=secure,
        samesite="lax",
        path="/api",
    )


def _token_response(
    db: Session, user: User, response: Response
) -> AuthSessionRead:
    token, expires_at, session_id = create_auth_token(db, user)
    _set_access_cookie(response, token)
    response.headers["Cache-Control"] = "no-store"
    return AuthSessionRead(
        csrf_token=create_csrf_token(session_id),
        expires_at=expires_at,
        user=AuthUserRead.model_validate(user),
    )


@router.post(
    "/register",
    response_model=EmailOtpRequestRead,
    status_code=status.HTTP_202_ACCEPTED,
)
def register(
    payload: RegisterRequest,
    db: DbSession,
    request: Request,
    response: Response,
    email_sender: EmailSender = Depends(get_email_sender),
) -> EmailOtpRequestRead:
    ensure_trusted_origin(request)
    try:
        start_email_signup(
            db,
            email_sender,
            username=payload.username,
            email=payload.email,
            password_hash=hash_password(payload.password.get_secret_value()),
            client_ip=request.client.host if request.client else "unknown",
        )
    except SignupConflictError:
        pass
    response.headers["Cache-Control"] = "no-store"
    return EmailOtpRequestRead(
        message=GENERIC_REQUEST_MESSAGE,
        cooldown_seconds=60,
        expires_in_seconds=300,
    )


@router.post("/email-otp/request", response_model=EmailOtpRequestRead)
def request_email_code(
    payload: EmailOtpRequest,
    db: DbSession,
    request: Request,
    response: Response,
    email_sender: EmailSender = Depends(get_email_sender),
) -> EmailOtpRequestRead:
    ensure_trusted_origin(request)
    request_email_otp(
        db,
        email_sender,
        email=payload.email,
        purpose=payload.purpose,
        client_ip=request.client.host if request.client else "unknown",
    )
    response.headers["Cache-Control"] = "no-store"
    return EmailOtpRequestRead(
        message=GENERIC_REQUEST_MESSAGE,
        cooldown_seconds=60,
        expires_in_seconds=300,
    )


@router.post("/email-otp/verify", response_model=AuthSessionRead)
def verify_email_code(
    payload: EmailOtpVerifyRequest,
    db: DbSession,
    request: Request,
    response: Response,
) -> AuthSessionRead:
    ensure_trusted_origin(request)
    try:
        user = verify_email_otp(
            db,
            email=payload.email,
            purpose=payload.purpose,
            code=payload.code,
            client_ip=request.client.host if request.client else "unknown",
        )
    except OtpVerificationError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or expired code. Request a new code and try again.",
        ) from exc
    except SignupConflictError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Username or email is already registered.",
        ) from exc
    return _token_response(db, user, response)


@router.post(
    "/email-otp/password-reset/verify",
    response_model=PasswordResetVerificationRead,
)
def verify_password_reset_code(
    payload: PasswordResetOtpVerifyRequest,
    db: DbSession,
    request: Request,
    response: Response,
) -> PasswordResetVerificationRead:
    ensure_trusted_origin(request)
    try:
        reset_token, expires_at = verify_password_reset_otp(
            db,
            email=payload.email,
            code=payload.code,
            client_ip=request.client.host if request.client else "unknown",
        )
    except OtpVerificationError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or expired code. Request a new code and try again.",
        ) from exc
    response.headers["Cache-Control"] = "no-store"
    return PasswordResetVerificationRead(
        reset_token=reset_token,
        expires_at=expires_at,
    )


@router.post(
    "/email-otp/password-reset/complete",
    response_model=PasswordResetCompleteRead,
)
def reset_password(
    payload: PasswordResetCompleteRequest,
    db: DbSession,
    request: Request,
    response: Response,
) -> PasswordResetCompleteRead:
    ensure_trusted_origin(request)
    try:
        complete_password_reset(
            db,
            email=payload.email,
            reset_token=payload.reset_token,
            new_password=payload.password.get_secret_value(),
        )
    except OtpVerificationError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or expired password reset request.",
        ) from exc
    response.headers["Cache-Control"] = "no-store"
    return PasswordResetCompleteRead(
        message="Your password has been updated. Please sign in."
    )


@router.post("/login", response_model=AuthSessionRead)
def login(
    payload: LoginRequest, db: DbSession, request: Request, response: Response
) -> AuthSessionRead:
    ensure_trusted_origin(request)
    client_ip = request.client.host if request.client else "unknown"
    if login_is_rate_limited(
        db, username=payload.username, client_ip=client_ip
    ):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many sign-in attempts. Try again later.",
            headers={"Retry-After": "3600"},
        )
    user = db.scalar(select(User).where(User.username == payload.username))
    password = payload.password.get_secret_value()
    password_hash = user.password_hash if user is not None else None
    valid_password = verify_password(password, password_hash)
    if user is None or not valid_password:
        record_login_failure(
            db, username=payload.username, client_ip=client_ip
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid username or password.",
        )
    if user.email is not None and not user.email_verified:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Verify your email address before signing in.",
        )
    return _token_response(db, user, response)


@router.post("/claim-legacy", response_model=AuthSessionRead)
def claim_legacy_data(
    payload: LegacyClaimRequest,
    db: DbSession,
    request: Request,
    response: Response,
) -> AuthSessionRead:
    ensure_trusted_origin(request)
    settings = get_settings()
    claim_secret = settings.legacy_data_claim_secret
    if not claim_secret:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Legacy account claiming is not enabled.",
        )
    if not compare_digest(
        payload.claim_secret.get_secret_value(), claim_secret
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Legacy account claim could not be verified.",
        )

    user = db.scalar(
        select(User).where(User.username == settings.default_username)
    )
    if user is None or user.password_hash is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="The legacy account is unavailable or has already been claimed.",
        )
    try:
        result = db.execute(
            update(User)
            .where(User.id == user.id, User.password_hash.is_(None))
            .values(
                username=payload.username,
                email=payload.email,
                email_verified=False,
                password_hash=hash_password(payload.password.get_secret_value()),
            )
        )
        if result.rowcount != 1:
            db.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="The legacy account is unavailable or has already been claimed.",
            )
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Username or email is already registered.",
        ) from exc
    user = db.get(User, user.id)
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="The legacy account is unavailable.",
        )
    db.refresh(user)
    return _token_response(db, user, response)


@router.get("/me", response_model=AuthUserRead)
def get_me(user: CurrentUser, response: Response) -> AuthUserRead:
    response.headers["Cache-Control"] = "no-store"
    return AuthUserRead.model_validate(user)


@router.get("/csrf", response_model=CsrfTokenRead)
def get_csrf_token(session: CurrentAuthSession, response: Response) -> CsrfTokenRead:
    response.headers["Cache-Control"] = "no-store"
    return CsrfTokenRead(csrf_token=create_csrf_token(session.id))


@router.patch("/me", response_model=AuthUserRead)
def update_me(
    payload: ProfileUpdateRequest, user: CurrentUser, db: DbSession
) -> AuthUserRead:
    username_exists = db.scalar(
        select(User.id).where(
            User.username == payload.username,
            User.id != user.id,
        )
    )
    if username_exists is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="That username is already in use.",
        )

    if payload.email is not None:
        email_exists = db.scalar(
            select(User.id).where(
                func.lower(User.email) == payload.email,
                User.id != user.id,
            )
        )
        if email_exists is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="That email address is already in use.",
            )

    email_changed = user.email != payload.email
    user.username = payload.username
    user.email = payload.email
    if email_changed:
        user.email_verified = False

    try:
        db.commit()
        db.refresh(user)
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="That username or email address is already in use.",
        ) from exc

    return AuthUserRead.model_validate(user)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(
    session: CurrentAuthSession, db: DbSession, response: Response
) -> Response:
    session.revoked_at = utcnow()
    db.commit()
    _clear_access_cookie(response)
    response.headers["Cache-Control"] = "no-store"
    response.status_code = status.HTTP_204_NO_CONTENT
    return response
