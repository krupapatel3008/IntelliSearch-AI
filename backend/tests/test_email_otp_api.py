import re
from datetime import timedelta
from email.utils import parseaddr

import pytest
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.database.base import utcnow
from app.models.auth_session import AuthSession
from app.models.email_otp import EmailOtp
from app.models.pending_signup import PendingSignup
from app.models.user import User
from app.services.auth_service import create_auth_token, hash_password, verify_password
from app.services.email_service import SmtpEmailSender


def _code_from_message(fake_email_sender, index: int = -1) -> str:
    body = fake_email_sender.messages[index][2]
    match = re.search(r"Your code is ([0-9]{6})", body)
    assert match is not None
    return match.group(1)


def _register(
    client,
    *,
    username: str,
    email: str,
    password: str = "Secure-pass9",
) -> object:
    return client.post(
        "/api/auth/register",
        json={
            "username": username,
            "email": email,
            "password": password,
        },
    )


def _request_code(client, email: str, purpose: str) -> object:
    return client.post(
        "/api/auth/email-otp/request",
        json={"email": email, "purpose": purpose},
    )


def _verify_code(client, email: str, purpose: str, code: str):
    return client.post(
        "/api/auth/email-otp/verify",
        json={"email": email, "purpose": purpose, "code": code},
    )


def test_smtp_configuration_requires_sender_and_keeps_password_secret():
    with pytest.raises(ValidationError):
        Settings(smtp_host="smtp.example.test")

    settings = Settings(
        smtp_host="smtp.example.test",
        smtp_from_email="no-reply@example.test",
        smtp_username="test-user",
        smtp_password="test-only-smtp-password",
    )
    assert settings.smtp_password is not None
    assert "test-only-smtp-password" not in repr(settings)
    assert settings.smtp_from_name == "IntelliSearch AI"


def test_smtp_sender_formats_default_display_name_without_real_delivery(
    monkeypatch,
):
    settings = Settings(
        smtp_host="smtp.example.test",
        smtp_from_email="sender@example.test",
        smtp_username="sender@example.test",
        smtp_password="test-only-smtp-password",
    )
    sent_messages = []

    class FakeSmtp:
        def __init__(self, *_args, **_kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def starttls(self, **_kwargs):
            pass

        def login(self, *_args):
            pass

        def send_message(self, message):
            sent_messages.append(message)
            return {}

    monkeypatch.setattr("app.services.email_service.smtplib.SMTP", FakeSmtp)
    monkeypatch.setattr(
        "app.services.email_service.ssl.create_default_context", lambda: None
    )

    SmtpEmailSender(settings).send_email(
        "recipient@example.test",
        "Test subject",
        "Test body",
    )

    assert len(sent_messages) == 1
    assert parseaddr(sent_messages[0]["From"]) == (
        "IntelliSearch AI",
        "sender@example.test",
    )


def test_signup_retry_does_not_replace_pending_password_or_duplicate_accounts(
    client, db_engine, fake_email_sender
):
    first = _register(
        client,
        username="retry-signup",
        email="retry@example.com",
    )
    assert first.status_code == 202
    first_code = _code_from_message(fake_email_sender)

    retry = _register(
        client,
        username="retry-signup",
        email="retry@example.com",
        password="Different-pass99",
    )
    assert retry.status_code == 202
    assert len(fake_email_sender.messages) == 1

    duplicate_email = _register(
        client,
        username="another-retry",
        email="retry@example.com",
    )
    duplicate_username = _register(
        client,
        username="retry-signup",
        email="another@example.com",
    )
    assert duplicate_email.status_code == 202
    assert duplicate_username.status_code == 202
    assert duplicate_email.json() == first.json()
    assert duplicate_username.json() == first.json()
    assert len(fake_email_sender.messages) == 1

    with Session(db_engine) as db:
        assert db.scalar(select(User).where(User.email == "retry@example.com")) is None
        pending = db.get(PendingSignup, "retry@example.com")
        assert pending is not None
        assert verify_password("Secure-pass9", pending.password_hash)
        assert not verify_password("Different-pass99", pending.password_hash)

    verified = _verify_code(
        client,
        "retry@example.com",
        "signup_verification",
        first_code,
    )
    assert verified.status_code == 200
    with Session(db_engine) as db:
        assert len(
            db.scalars(select(User).where(User.email == "retry@example.com")).all()
        ) == 1


def test_expired_pending_signup_is_removed_and_cannot_verify(
    client, db_engine, fake_email_sender
):
    _register(client, username="stale-signup", email="stale@example.com")
    code = _code_from_message(fake_email_sender)
    with Session(db_engine) as db:
        pending = db.get(PendingSignup, "stale@example.com")
        assert pending is not None
        pending.created_at = utcnow() - timedelta(hours=25)
        db.commit()

    response = _verify_code(
        client,
        "stale@example.com",
        "signup_verification",
        code,
    )
    assert response.status_code == 400
    with Session(db_engine) as db:
        assert db.get(PendingSignup, "stale@example.com") is None
        assert db.scalar(select(User).where(User.email == "stale@example.com")) is None


def test_signup_requires_email_verification_before_creating_session(
    client, db_engine, fake_email_sender
):
    client.cookies.clear()
    response = _register(
        client,
        username="otp-signup",
        email="Otp.Signup@Example.com",
    )

    assert response.status_code == 202
    assert response.json()["cooldown_seconds"] == 60
    assert response.json()["expires_in_seconds"] == 300
    assert "otp-signup" not in response.text
    assert client.cookies.get("intellisearch_access_token") is None
    assert len(fake_email_sender.messages) == 1
    code = _code_from_message(fake_email_sender)
    assert code not in response.text

    with Session(db_engine) as db:
        user = db.scalar(select(User).where(User.email == "otp.signup@example.com"))
        pending = db.get(PendingSignup, "otp.signup@example.com")
        otp = db.scalar(select(EmailOtp).where(EmailOtp.email == "otp.signup@example.com"))
        assert user is None
        assert pending is not None
        assert pending.username == "otp-signup"
        assert pending.password_hash.startswith("$argon2id$")
        assert otp is not None and otp.user_id is None and otp.otp_hash != code
        assert code not in otp.otp_hash

    verified = _verify_code(
        client,
        "otp.signup@example.com",
        "signup_verification",
        code,
    )
    assert verified.status_code == 200, verified.text
    assert verified.json()["user"]["email_verified"] is True
    assert verified.cookies.get("intellisearch_access_token")
    assert verified.json()["csrf_token"]
    with Session(db_engine) as db:
        user = db.scalar(select(User).where(User.email == "otp.signup@example.com"))
        assert user is not None and user.email_verified
        assert db.get(PendingSignup, "otp.signup@example.com") is None

    replayed = _verify_code(
        client,
        "otp.signup@example.com",
        "signup_verification",
        code,
    )
    assert replayed.status_code == 400
    assert replayed.json()["detail"] == (
        "Invalid or expired code. Request a new code and try again."
    )


def test_otp_request_is_generic_and_resend_obeys_cooldown(
    client, fake_email_sender
):
    _register(client, username="cooldown-user", email="cooldown@example.com")
    first = _request_code(client, "cooldown@example.com", "signup_verification")
    second = _request_code(client, "cooldown@example.com", "signup_verification")
    unknown = _request_code(client, "missing@example.com", "signup_verification")

    assert first.status_code == second.status_code == unknown.status_code == 200
    assert first.json() == second.json() == unknown.json()
    assert len(fake_email_sender.messages) == 1


def test_expired_code_is_rejected(client, db_engine, fake_email_sender):
    _register(client, username="expired-user", email="expired@example.com")
    code = _code_from_message(fake_email_sender)
    with Session(db_engine) as db:
        otp = db.scalar(select(EmailOtp).where(EmailOtp.email == "expired@example.com"))
        assert otp is not None
        otp.expires_at = utcnow() - timedelta(seconds=1)
        db.commit()

    response = _verify_code(
        client, "expired@example.com", "signup_verification", code
    )
    assert response.status_code == 400


def test_five_failed_attempts_exhaust_the_code(client, fake_email_sender):
    _register(client, username="attempt-user", email="attempt@example.com")
    code = _code_from_message(fake_email_sender)

    for _ in range(5):
        response = _verify_code(
            client,
            "attempt@example.com",
            "signup_verification",
            "000000" if code != "000000" else "000001",
        )
        assert response.status_code == 400

    assert _verify_code(
        client, "attempt@example.com", "signup_verification", code
    ).status_code == 400


def test_resending_invalidates_previous_code(
    client, db_engine, fake_email_sender, monkeypatch
):
    generated_codes = iter([111111, 222222])
    monkeypatch.setattr(
        "app.services.otp_service.secrets.randbelow",
        lambda _: next(generated_codes),
    )
    _register(client, username="resend-user", email="resend@example.com")
    old_code = _code_from_message(fake_email_sender)

    with Session(db_engine) as db:
        otp = db.scalar(select(EmailOtp).where(EmailOtp.email == "resend@example.com"))
        assert otp is not None
        otp.created_at = utcnow() - timedelta(seconds=61)
        db.commit()

    assert (
        _request_code(
            client, "resend@example.com", "signup_verification"
        ).status_code
        == 200
    )
    new_code = _code_from_message(fake_email_sender)
    assert new_code != old_code
    assert _verify_code(
        client, "resend@example.com", "signup_verification", old_code
    ).status_code == 400
    assert _verify_code(
        client, "resend@example.com", "signup_verification", new_code
    ).status_code == 200


def test_email_failure_is_generic_and_invalidates_otp(
    client, db_engine, fake_email_sender, caplog, monkeypatch
):
    monkeypatch.setattr(
        "app.services.otp_service.secrets.randbelow",
        lambda _: 123456,
    )
    fake_email_sender.fail_delivery = True
    response = _register(
        client,
        username="delivery-user",
        email="delivery@example.com",
    )
    assert response.status_code == 202
    assert "delivery failed" not in response.text.lower()

    with Session(db_engine) as db:
        otp = db.scalar(select(EmailOtp).where(EmailOtp.email == "delivery@example.com"))
        assert otp is not None
        assert otp.consumed_at is not None
        assert "123456" not in caplog.text


def test_request_rate_limit_is_enforced_even_after_cooldown(
    client, db_engine, fake_email_sender
):
    _register(client, username="rate-limit-user", email="limit@example.com")
    for _ in range(4):
        with Session(db_engine) as db:
            otp = db.scalar(
                select(EmailOtp)
                .where(EmailOtp.email == "limit@example.com")
                .order_by(EmailOtp.created_at.desc())
                .limit(1)
            )
            assert otp is not None
            otp.created_at = utcnow() - timedelta(seconds=61)
            db.commit()
        assert (
            _request_code(
                client, "limit@example.com", "signup_verification"
            ).status_code
            == 200
        )

    assert len(fake_email_sender.messages) == 5
    with Session(db_engine) as db:
        otp = db.scalar(
            select(EmailOtp)
            .where(EmailOtp.email == "limit@example.com")
            .order_by(EmailOtp.created_at.desc())
            .limit(1)
        )
        assert otp is not None
        otp.created_at = utcnow() - timedelta(seconds=61)
        db.commit()
    blocked = _request_code(client, "limit@example.com", "signup_verification")
    assert blocked.status_code == 200
    assert len(fake_email_sender.messages) == 5


def test_request_rate_limit_applies_by_client_ip(client, fake_email_sender):
    for index in range(20):
        response = _request_code(
            client,
            f"unknown-{index}@example.com",
            "passwordless_login",
        )
        assert response.status_code == 200

    blocked = _request_code(client, "unknown-21@example.com", "passwordless_login")
    assert blocked.status_code == 200
    assert len(fake_email_sender.messages) == 0


def test_verification_rate_limit_applies_by_client_ip(
    client, db_engine, fake_email_sender
):
    _register(client, username="verify-ip-user", email="verify-ip@example.com")
    code = _code_from_message(fake_email_sender)
    for index in range(30):
        response = _verify_code(
            client,
            f"unknown-{index}@example.com",
            "passwordless_login",
            "123456",
        )
        assert response.status_code == 400

    blocked = _verify_code(
        client,
        "verify-ip@example.com",
        "signup_verification",
        code,
    )
    assert blocked.status_code == 400
    with Session(db_engine) as db:
        user = db.scalar(select(User).where(User.email == "verify-ip@example.com"))
        assert user is None


def test_passwordless_login_creates_cookie_session(
    client, db_engine, fake_email_sender
):
    with Session(db_engine) as db:
        user = User(
            username="passwordless-user",
            email="passwordless@example.com",
            email_verified=True,
            password_hash=hash_password("Secure-pass9"),
        )
        db.add(user)
        db.commit()

    request = _request_code(
        client, "passwordless@example.com", "passwordless_login"
    )
    code = _code_from_message(fake_email_sender)
    assert request.status_code == 200
    verified = _verify_code(
        client,
        "passwordless@example.com",
        "passwordless_login",
        code,
    )
    assert verified.status_code == 200
    assert verified.json()["user"]["username"] == "passwordless-user"
    assert verified.cookies.get("intellisearch_access_token")
    assert "access_token" not in verified.json()


def test_existing_claimed_account_can_verify_its_email(
    client, db_engine, fake_email_sender
):
    with Session(db_engine) as db:
        user = User(
            username="claimed-account",
            email="claimed@example.com",
            email_verified=False,
            password_hash=hash_password("Secure-pass9"),
        )
        db.add(user)
        db.commit()
        db.refresh(user)
        user_id = user.id

    _request_code(client, "claimed@example.com", "verify_email")
    code = _code_from_message(fake_email_sender)
    verified = _verify_code(
        client,
        "claimed@example.com",
        "verify_email",
        code,
    )
    assert verified.status_code == 200
    assert verified.json()["user"]["id"] == user_id
    assert verified.json()["user"]["username"] == "claimed-account"

    with Session(db_engine) as db:
        user = db.get(User, user_id)
        assert user is not None
        assert user.email_verified is True
        assert user.password_hash is not None


def test_password_reset_is_single_use_and_revokes_sessions(
    client, db_engine, fake_email_sender
):
    with Session(db_engine) as db:
        user = User(
            username="reset-user",
            email="reset@example.com",
            email_verified=False,
            password_hash=hash_password("Secure-pass9"),
        )
        db.add(user)
        db.commit()
        db.refresh(user)
        user_id = user.id
        create_auth_token(db, user)

    request = _request_code(client, "reset@example.com", "password_reset")
    assert request.status_code == 200
    code = _code_from_message(fake_email_sender)
    verification = client.post(
        "/api/auth/email-otp/password-reset/verify",
        json={"email": "reset@example.com", "code": code},
    )
    assert verification.status_code == 200
    reset_token = verification.json()["reset_token"]

    rejected_password = client.post(
        "/api/auth/email-otp/password-reset/complete",
        json={
            "email": "reset@example.com",
            "reset_token": reset_token,
            "password": "AB1!X",
        },
    )
    assert rejected_password.status_code == 422

    completed = client.post(
        "/api/auth/email-otp/password-reset/complete",
        json={
            "email": "reset@example.com",
            "reset_token": reset_token,
            "password": "ABCDEFGH1!XY",
        },
    )
    assert completed.status_code == 200
    assert "reset_token" not in completed.text

    replay = client.post(
        "/api/auth/email-otp/password-reset/complete",
        json={
            "email": "reset@example.com",
            "reset_token": reset_token,
            "password": "Different-pass9",
        },
    )
    assert replay.status_code == 400

    with Session(db_engine) as db:
        user = db.get(User, user_id)
        assert user is not None
        assert verify_password("ABCDEFGH1!XY", user.password_hash)
        sessions = db.scalars(
            select(AuthSession).where(AuthSession.user_id == user_id)
        ).all()
        assert sessions
        assert all(session.revoked_at is not None for session in sessions)
        otp = db.scalar(
            select(EmailOtp).where(
                EmailOtp.email == "reset@example.com",
                EmailOtp.purpose == "password_reset",
            )
        )
        assert otp is not None
        assert otp.reset_token_hash != reset_token
        assert reset_token not in otp.reset_token_hash


def test_password_reset_grant_expires(client, db_engine, fake_email_sender):
    with Session(db_engine) as db:
        db.add(
            User(
                username="expired-reset",
                email="expired-reset@example.com",
                password_hash=hash_password("Secure-pass9"),
            )
        )
        db.commit()

    _request_code(client, "expired-reset@example.com", "password_reset")
    code = _code_from_message(fake_email_sender)
    verified = client.post(
        "/api/auth/email-otp/password-reset/verify",
        json={"email": "expired-reset@example.com", "code": code},
    )
    assert verified.status_code == 200
    reset_token = verified.json()["reset_token"]
    with Session(db_engine) as db:
        otp = db.scalar(
            select(EmailOtp).where(EmailOtp.email == "expired-reset@example.com")
        )
        assert otp is not None
        otp.reset_token_expires_at = utcnow() - timedelta(seconds=1)
        db.commit()

    expired = client.post(
        "/api/auth/email-otp/password-reset/complete",
        json={
            "email": "expired-reset@example.com",
            "reset_token": reset_token,
            "password": "Updated-pass9",
        },
    )
    assert expired.status_code == 400


@pytest.mark.parametrize(
    "purpose",
    [
        "signup_verification",
        "verify_email",
        "passwordless_login",
        "password_reset",
    ],
)
def test_otp_request_rejects_malformed_email(client, purpose):
    response = _request_code(client, "not-an-email", purpose)
    assert response.status_code == 422
