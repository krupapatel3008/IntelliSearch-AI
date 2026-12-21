import re

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.database import init_db as database_init
from app.models.conversation import Conversation
from app.models.document import Document
from app.models.graph import (
    GraphEntity,
    GraphEntityMention,
    GraphEvidence,
    GraphRelationship,
)
from app.models.message import Message
from app.models.pending_signup import PendingSignup
from app.models.user import User
from app.services.auth_service import hash_password, verify_password
from tests.conftest import register_and_verify


def test_registration_login_and_password_hashing(
    client, db_engine, caplog, fake_email_sender
):
    client.cookies.clear()
    registration = client.post(
        "/api/auth/register",
        json={
            "username": "Alice_Research",
            "email": "Alice@Example.com",
            "password": "Secure-pass9",
        },
    )
    assert registration.status_code == 202, registration.text
    body = registration.json()
    assert body["cooldown_seconds"] == 60
    assert body["expires_in_seconds"] == 300
    assert "csrf_token" not in body
    assert "access_token" not in body
    assert "user" not in body
    assert client.cookies.get("intellisearch_access_token") is None
    assert "Secure-pass9" not in registration.text
    assert len(fake_email_sender.messages) == 1
    otp_match = re.search(
        r"Your code is ([0-9]{6})",
        fake_email_sender.messages[0][2],
    )
    assert otp_match is not None
    otp_code = otp_match.group(1)
    assert otp_code not in registration.text
    assert otp_code not in caplog.text

    with Session(db_engine) as db:
        user = db.scalar(select(User).where(User.username == "alice_research"))
        pending = db.get(PendingSignup, "alice@example.com")
        assert user is None
        assert pending is not None
        assert pending.username == "alice_research"
        assert pending.password_hash.startswith("$argon2id$")
        assert verify_password("Secure-pass9", pending.password_hash)
        assert not verify_password("wrong-password", pending.password_hash)

    verification = client.post(
        "/api/auth/email-otp/verify",
        json={
            "email": "alice@example.com",
            "purpose": "signup_verification",
            "code": otp_code,
        },
    )
    assert verification.status_code == 200
    assert verification.json()["user"]["email_verified"] is True
    assert "access_token" not in verification.json()
    session_cookie = verification.cookies.get("intellisearch_access_token")
    assert session_cookie
    cookie_header = verification.headers.get("set-cookie", "")
    assert "httponly" in cookie_header.lower()
    assert "samesite=lax" in cookie_header.lower()
    assert "path=/api" in cookie_header.lower()
    assert session_cookie not in verification.text
    assert session_cookie not in caplog.text
    assert verification.json()["csrf_token"] not in caplog.text
    with Session(db_engine) as db:
        user = db.scalar(select(User).where(User.username == "alice_research"))
        assert user is not None
        assert user.email == "alice@example.com"
        assert user.email_verified
        assert verify_password("Secure-pass9", user.password_hash)
        assert db.get(PendingSignup, "alice@example.com") is None

    duplicate = client.post(
        "/api/auth/register",
        json={
            "username": "ALICE_RESEARCH",
            "email": "other@example.com",
            "password": "Other-pass89",
        },
    )
    assert duplicate.status_code == 202
    assert duplicate.json() == body
    duplicate_email = client.post(
        "/api/auth/register",
        json={
            "username": "another-researcher",
            "email": "ALICE@example.com",
            "password": "Other-pass89",
        },
    )
    assert duplicate_email.status_code == 202
    assert duplicate_email.json() == body
    assert len(fake_email_sender.messages) == 1
    invalid_email = client.post(
        "/api/auth/register",
        json={
            "username": "invalid-email-user",
            "email": "not-an-email",
            "password": "Other-pass89",
        },
    )
    assert invalid_email.status_code == 422

    failed_login = client.post(
        "/api/auth/login",
        json={"username": "alice_research", "password": "incorrect-password"},
    )
    assert failed_login.status_code == 401

    successful_login = client.post(
        "/api/auth/login",
        json={"username": "alice_research", "password": "Secure-pass9"},
    )
    assert successful_login.status_code == 200
    assert successful_login.json()["user"]["username"] == "alice_research"


def test_login_rate_limit_blocks_repeated_bad_passwords(client, db_engine):
    with Session(db_engine) as db:
        db.add(
            User(
                username="rate-limited-user",
                password_hash=hash_password("Secure-pass9"),
            )
        )
        db.commit()

    for _ in range(5):
        response = client.post(
            "/api/auth/login",
            json={"username": "rate-limited-user", "password": "wrong-password"},
        )
        assert response.status_code == 401

    blocked = client.post(
        "/api/auth/login",
        json={"username": "rate-limited-user", "password": "wrong-password"},
    )
    assert blocked.status_code == 429
    assert blocked.headers["Retry-After"] == "3600"
    assert "wrong-password" not in blocked.text


def test_production_requires_configured_frontend_origin():
    with pytest.raises(ValueError, match="CORS_ORIGINS"):
        Settings(
            environment="production",
            jwt_secret_key="test-production-key-with-more-than-32-characters",
        )
    with pytest.raises(ValueError, match="CORS_ORIGINS"):
        Settings(
            environment="production",
            jwt_secret_key="test-production-key-with-more-than-32-characters",
            cors_origins=["https://app.example.test", "*"],
        )

    settings = Settings(
        environment="production",
        jwt_secret_key="test-production-key-with-more-than-32-characters",
        cors_origins=["https://app.example.test"],
    )
    assert settings.environment == "production"


def test_existing_user_with_null_email_can_still_log_in(client, db_engine):
    from app.services.auth_service import hash_password

    with Session(db_engine) as db:
        db.add(
            User(
                username="existing-account",
                password_hash=hash_password("Secure-pass9"),
            )
        )
        db.commit()

    response = client.post(
        "/api/auth/login",
        json={"username": "existing-account", "password": "Secure-pass9"},
    )

    assert response.status_code == 200
    assert response.json()["user"]["email"] is None
    assert response.json()["user"]["email_verified"] is False


def test_unverified_email_account_cannot_log_in(client, db_engine):
    from app.services.auth_service import hash_password

    with Session(db_engine) as db:
        db.add(
            User(
                username="unverified-account",
                email="unverified@example.com",
                email_verified=False,
                password_hash=hash_password("Secure-pass9"),
            )
        )
        db.commit()

    response = client.post(
        "/api/auth/login",
        json={"username": "unverified-account", "password": "Secure-pass9"},
    )

    assert response.status_code == 403
    assert response.json()["detail"] == "Verify your email address before signing in."


def test_protected_routes_require_a_valid_token_and_logout_revokes_it(
    client, fake_email_sender
):
    client.cookies.clear()
    unauthenticated = client.get(
        "/api/auth/me", headers={"Authorization": "Bearer invalid"}
    )
    assert unauthenticated.status_code == 401

    registration = register_and_verify(
        client,
        fake_email_sender,
        username="session-user",
        email="session@example.com",
    )
    assert registration.status_code == 200
    assert client.get("/api/auth/me").status_code == 200
    assert client.post("/api/auth/logout").status_code == 204
    assert client.get("/api/auth/me").status_code == 401


def test_expired_jwt_is_rejected(client):
    from datetime import timedelta
    from uuid import uuid4

    import jwt

    from app.database.base import utcnow

    issued_at = utcnow() - timedelta(hours=1)
    settings = get_settings()
    token = jwt.encode(
        {
            "sub": "1",
            "jti": str(uuid4()),
            "iat": issued_at,
            "exp": utcnow() - timedelta(seconds=1),
        },
        settings.jwt_secret_key,
        algorithm="HS256",
    )

    client.cookies.set("intellisearch_access_token", token, path="/api")
    response = client.get("/api/auth/me")
    assert response.status_code == 401


def test_invalid_token_does_not_create_a_default_user(client, db_engine):
    client.cookies.clear()
    response = client.get(
        "/api/documents", headers={"Authorization": "Bearer invalid"}
    )
    assert response.status_code == 401
    with Session(db_engine) as db:
        assert [user.username for user in db.scalars(select(User))] == ["test-user"]


def test_cookie_auth_requires_csrf_for_mutations(client):
    csrf_token = client.headers["X-CSRF-Token"]
    client.headers["X-CSRF-Token"] = ""

    assert (
        client.get("/api/auth/me").status_code
        == 200
    )
    assert client.get("/api/auth/csrf").json()["csrf_token"] == csrf_token
    assert (
        client.post(
            "/api/conversations",
            json={},
        ).status_code == 403
    )
    client.headers["X-CSRF-Token"] = "stale-session-token"
    assert client.post("/api/conversations", json={}).status_code == 403
    rejected_origin = client.post(
        "/api/conversations",
        json={},
        headers={
            "X-CSRF-Token": csrf_token,
            "Origin": "https://untrusted.example",
        },
    )
    assert rejected_origin.status_code == 403

    client.headers["X-CSRF-Token"] = csrf_token
    created = client.post("/api/conversations", json={})
    assert created.status_code == 201, created.text


def test_profile_update_normalizes_values_and_resets_email_verification(
    client, db_engine
):
    with Session(db_engine) as db:
        user = db.scalar(select(User).where(User.username == "test-user"))
        assert user is not None
        user.email = "old@example.com"
        user.email_verified = True
        db.commit()
        user_id = user.id

    username_update = client.patch(
        "/api/auth/me",
        json={"username": "Research.User", "email": "OLD@example.com"},
    )
    assert username_update.status_code == 200, username_update.text
    assert username_update.json()["id"] == user_id
    assert username_update.json()["username"] == "research.user"
    assert username_update.json()["email"] == "old@example.com"
    assert username_update.json()["email_verified"] is True

    email_update = client.patch(
        "/api/auth/me",
        json={"username": "research.user", "email": "New@Example.com"},
    )
    assert email_update.status_code == 200, email_update.text
    assert email_update.json()["id"] == user_id
    assert email_update.json()["email"] == "new@example.com"
    assert email_update.json()["email_verified"] is False

    attempted_id_change = client.patch(
        "/api/auth/me",
        json={
            "id": user_id + 100,
            "username": "research.user",
            "email": "new@example.com",
        },
    )
    assert attempted_id_change.status_code == 422
    with Session(db_engine) as db:
        updated_user = db.get(User, user_id)
        assert updated_user is not None
        assert updated_user.id == user_id


def test_profile_update_rejects_duplicate_username_and_email(client, db_engine):
    with Session(db_engine) as db:
        db.add(
            User(
                username="reserved-profile",
                email="reserved@example.com",
            )
        )
        db.commit()

    duplicate_username = client.patch(
        "/api/auth/me",
        json={"username": "RESERVED-PROFILE", "email": None},
    )
    assert duplicate_username.status_code == 409
    assert duplicate_username.json()["detail"] == "That username is already in use."

    duplicate_email = client.patch(
        "/api/auth/me",
        json={"username": "test-user", "email": "RESERVED@example.com"},
    )
    assert duplicate_email.status_code == 409
    assert duplicate_email.json()["detail"] == "That email address is already in use."
    with Session(db_engine) as db:
        user = db.scalar(select(User).where(User.username == "test-user"))
        assert user is not None
        assert user.username == "test-user"
        assert user.email is None


def test_invalid_profile_update_does_not_change_account(client, db_engine):
    response = client.patch(
        "/api/auth/me",
        json={"username": "!invalid", "email": "not-an-email"},
    )

    assert response.status_code == 422
    assert "!invalid" not in response.text
    assert "not-an-email" not in response.text
    with Session(db_engine) as db:
        user = db.scalar(select(User).where(User.username == "test-user"))
        assert user is not None
        assert user.username == "test-user"
        assert user.email is None


def test_legacy_account_claim_keeps_user_id_and_owned_data(
    client, db_engine, monkeypatch, caplog
):
    claim_secret = "a-secure-one-time-legacy-claim-secret"
    monkeypatch.setattr(
        get_settings(), "legacy_data_claim_secret", claim_secret
    )
    with Session(db_engine) as db:
        legacy_user = User(username="local")
        db.add(legacy_user)
        db.commit()
        db.refresh(legacy_user)
        legacy_user_id = legacy_user.id
        document = Document(
            user_id=legacy_user_id,
            filename="legacy.pdf",
            file_type="pdf",
            size_bytes=123,
            original_path="originals/legacy.pdf",
        )
        conversation = Conversation(
            user_id=legacy_user_id,
            title="Legacy research",
        )
        source = GraphEntity(
            user_id=legacy_user_id,
            name="Research",
            normalized_name="research",
        )
        target = GraphEntity(
            user_id=legacy_user_id,
            name="Evidence",
            normalized_name="evidence",
        )
        db.add_all([document, conversation, source, target])
        db.flush()
        relationship = GraphRelationship(
            user_id=legacy_user_id,
            source_entity_id=source.id,
            target_entity_id=target.id,
            relation="supports",
        )
        message = Message(
            conversation_id=conversation.id,
            role="user",
            content="Legacy message",
        )
        db.add_all([relationship, message])
        db.flush()
        evidence = GraphEvidence(
            relationship_id=relationship.id,
            document_id=document.id,
            chunk_index=0,
            sentence="Legacy evidence sentence.",
        )
        mention = GraphEntityMention(
            entity_id=source.id,
            document_id=document.id,
            chunk_index=0,
        )
        db.add_all([evidence, mention])
        db.commit()
        owned_ids = {
            "document": document.id,
            "conversation": conversation.id,
            "message": message.id,
            "source": source.id,
            "target": target.id,
            "relationship": relationship.id,
            "evidence": evidence.id,
            "mention": mention.id,
        }

    invalid_password = client.post(
        "/api/auth/claim-legacy",
        json={
            "username": "legacy-owner",
            "password": "weak",
            "claim_secret": claim_secret,
        },
    )
    assert invalid_password.status_code == 422
    assert claim_secret not in invalid_password.text
    with Session(db_engine) as db:
        legacy_user = db.get(User, legacy_user_id)
        assert legacy_user is not None
        assert (
            legacy_user.username,
            legacy_user.email,
            legacy_user.password_hash,
        ) == ("local", None, None)

        short_claim_secret = "test-only-short-claim-secret"
        invalid_secret = client.post(
            "/api/auth/claim-legacy",
            json={
                "username": "legacy-owner",
                "email": "legacy@example.com",
                "password": "Secure-pass9",
                "claim_secret": short_claim_secret,
            },
        )
        assert invalid_secret.status_code == 422
        assert short_claim_secret not in invalid_secret.text
        assert short_claim_secret not in caplog.text

    rejected = client.post(
        "/api/auth/claim-legacy",
        json={
            "username": "legacy-owner",
            "email": "legacy@example.com",
            "password": "Secure-pass9",
            "claim_secret": "wrong-secret-that-is-long-enough",
        },
    )
    assert rejected.status_code == 403
    assert "wrong-secret-that-is-long-enough" not in rejected.text
    assert "wrong-secret-that-is-long-enough" not in caplog.text
    with Session(db_engine) as db:
        legacy_user = db.get(User, legacy_user_id)
        assert legacy_user is not None
        assert (
            legacy_user.username,
            legacy_user.email,
            legacy_user.password_hash,
        ) == ("local", None, None)

    claimed = client.post(
        "/api/auth/claim-legacy",
        json={
            "username": "legacy-owner",
            "email": "legacy@example.com",
            "password": "Secure-pass9",
            "claim_secret": claim_secret,
        },
    )
    assert claimed.status_code == 200, claimed.text
    assert claimed.json()["user"]["id"] == legacy_user_id
    assert claimed.json()["user"]["username"] == "legacy-owner"
    assert claimed.json()["user"]["email"] == "legacy@example.com"
    assert claimed.json()["user"]["email_verified"] is False
    assert "access_token" not in claimed.json()
    assert claimed.json()["csrf_token"]
    assert claimed.cookies.get("intellisearch_access_token")
    assert claim_secret not in claimed.text
    assert claim_secret not in caplog.text
    assert (
        client.get("/api/auth/csrf").json()["csrf_token"]
        == claimed.json()["csrf_token"]
    )

    with Session(db_engine) as db:
        claimed_user = db.get(User, legacy_user_id)
        document = db.get(Document, owned_ids["document"])
        conversation = db.get(Conversation, owned_ids["conversation"])
        message = db.get(Message, owned_ids["message"])
        source = db.get(GraphEntity, owned_ids["source"])
        target = db.get(GraphEntity, owned_ids["target"])
        relationship = db.get(GraphRelationship, owned_ids["relationship"])
        evidence = db.get(GraphEvidence, owned_ids["evidence"])
        mention = db.get(GraphEntityMention, owned_ids["mention"])
        assert claimed_user is not None
        assert document is not None
        assert conversation is not None
        assert message is not None
        assert source is not None
        assert target is not None
        assert relationship is not None
        assert evidence is not None
        assert mention is not None
        assert document.user_id == legacy_user_id
        assert document.original_path == "originals/legacy.pdf"
        assert conversation.user_id == legacy_user_id
        assert message.conversation_id == conversation.id
        assert source.user_id == target.user_id == legacy_user_id
        assert relationship.user_id == legacy_user_id
        assert relationship.source_entity_id == source.id
        assert relationship.target_entity_id == target.id
        assert evidence.relationship_id == relationship.id
        assert evidence.document_id == document.id
        assert mention.entity_id == source.id
        assert mention.document_id == document.id

    repeated = client.post(
        "/api/auth/claim-legacy",
        json={
            "username": "another-owner",
            "email": "another@example.com",
            "password": "Secure-pass9",
            "claim_secret": claim_secret,
        },
    )
    assert repeated.status_code == 409
    with Session(db_engine) as db:
        legacy_user = db.get(User, legacy_user_id)
        assert legacy_user is not None
        assert legacy_user.username == "legacy-owner"
        assert legacy_user.email == "legacy@example.com"
        assert verify_password("Secure-pass9", legacy_user.password_hash)


def test_legacy_claim_is_disabled_without_configured_secret(client, monkeypatch):
    monkeypatch.setattr(
        get_settings(), "legacy_data_claim_secret", None
    )
    response = client.post(
        "/api/auth/claim-legacy",
        json={
            "username": "legacy-owner",
            "email": "legacy@example.com",
            "password": "Secure-pass9",
            "claim_secret": "test-only-legacy-secret-not-used-0001",
        },
    )

    assert response.status_code == 404
    assert response.json()["detail"] == "Legacy account claiming is not enabled."
    assert "test-only-legacy-secret-not-used-0001" not in response.text


def test_registration_enforces_password_complexity_without_restricting_login(
    client, fake_email_sender
):
    invalid_passwords = (
        "Ab1!",
        "abcdef1!",
        "Abcdef!!",
        "Abcdef12",
        "Abcdefg1!xy",
    )
    for index, password in enumerate(invalid_passwords):
        response = client.post(
            "/api/auth/register",
            json={
                "username": f"weak-user-{index}",
                "email": f"weak-user-{index}@example.com",
                "password": password,
            },
        )
        assert response.status_code == 422

    sensitive_password = "weaksecret!11"
    invalid_response = client.post(
        "/api/auth/register",
        json={
            "username": "password-error-user",
            "email": "password-error@example.com",
            "password": sensitive_password,
        },
    )
    assert invalid_response.status_code == 422
    assert sensitive_password not in invalid_response.text

    registration = client.post(
        "/api/auth/register",
        json={
            "username": "short-login-password",
            "email": "short-login@example.com",
            "password": "ABCDEFGH1!XY",
        },
    )
    assert registration.status_code == 202
    code = re.search(r"Your code is ([0-9]{6})", fake_email_sender.messages[-1][2])
    assert code is not None
    verification = client.post(
        "/api/auth/email-otp/verify",
        json={
            "email": "short-login@example.com",
            "purpose": "signup_verification",
            "code": code.group(1),
        },
    )
    assert verification.status_code == 200
    login = client.post(
        "/api/auth/login",
        json={"username": "short-login-password", "password": "x"},
    )
    assert login.status_code == 401
    valid_login = client.post(
        "/api/auth/login",
        json={
            "username": "short-login-password",
            "password": "ABCDEFGH1!XY",
        },
    )
    assert valid_login.status_code == 200


def test_existing_sqlite_user_and_data_survive_auth_column_migration(
    tmp_path, monkeypatch
):
    from sqlalchemy import create_engine, inspect, text

    engine = create_engine(f"sqlite:///{tmp_path / 'legacy.db'}")
    with engine.begin() as connection:
        connection.execute(
            text(
                "CREATE TABLE users (id INTEGER PRIMARY KEY, "
                "username VARCHAR(64) NOT NULL UNIQUE, created_at DATETIME NOT NULL)"
            )
        )
        connection.execute(
            text(
                "INSERT INTO users (id, username, created_at) "
                "VALUES (7, 'local', '2026-01-01 00:00:00')"
            )
        )
        connection.execute(text("CREATE TABLE documents (id VARCHAR(36) PRIMARY KEY)"))
        connection.execute(
            text("INSERT INTO documents (id) VALUES ('preserved-document')")
        )
    monkeypatch.setattr(database_init, "engine", engine)

    database_init._migrate_sqlite_schema()

    with engine.connect() as connection:
        columns = {
            column["name"] for column in inspect(engine).get_columns("users")
        }
        assert "password_hash" in columns
        assert "email" in columns
        assert "email_verified" in columns
        user = connection.execute(
            text(
                "SELECT id, username, password_hash, email, email_verified "
                "FROM users WHERE id = 7"
            )
        ).one()
        document_id = connection.execute(
            text("SELECT id FROM documents")
        ).scalar_one()
    assert user == (7, "local", None, None, 0)
    assert document_id == "preserved-document"
    engine.dispose()


def test_existing_email_otp_rows_survive_nullable_user_id_migration(
    tmp_path, monkeypatch
):
    from sqlalchemy import create_engine, inspect, text

    engine = create_engine(f"sqlite:///{tmp_path / 'legacy-otp.db'}")
    with engine.begin() as connection:
        connection.execute(
            text(
                "CREATE TABLE users (id INTEGER PRIMARY KEY, "
                "username VARCHAR(64) NOT NULL UNIQUE, created_at DATETIME NOT NULL)"
            )
        )
        connection.execute(
            text(
                "INSERT INTO users (id, username, created_at) "
                "VALUES (9, 'existing-otp-user', '2026-01-01 00:00:00')"
            )
        )
        connection.execute(
            text(
                "CREATE TABLE email_otps ("
                "id VARCHAR(36) PRIMARY KEY, "
                "user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, "
                "email VARCHAR(254) NOT NULL, purpose VARCHAR(32) NOT NULL, "
                "otp_hash VARCHAR(64) NOT NULL, created_at DATETIME NOT NULL, "
                "expires_at DATETIME NOT NULL, attempts INTEGER NOT NULL, "
                "consumed_at DATETIME, reset_token_hash VARCHAR(64), "
                "reset_token_expires_at DATETIME, "
                "reset_token_consumed_at DATETIME)"
            )
        )
        connection.execute(
            text(
                "CREATE INDEX ix_email_otps_user_id ON email_otps (user_id)"
            )
        )
        connection.execute(
            text(
                "CREATE INDEX ix_email_otps_email_purpose_created "
                "ON email_otps (email, purpose, created_at)"
            )
        )
        connection.execute(
            text(
                "CREATE UNIQUE INDEX uq_email_otps_active_email_purpose "
                "ON email_otps (email, purpose) WHERE consumed_at IS NULL"
            )
        )
        connection.execute(
            text(
                "INSERT INTO email_otps "
                "(id, user_id, email, purpose, otp_hash, created_at, expires_at, "
                "attempts) VALUES ('old-otp', 9, 'old@example.com', "
                "'passwordless_login', :hash, '2026-01-01 00:00:00', "
                "'2026-01-01 00:05:00', 0)"
            ),
            {"hash": "a" * 64},
        )
    monkeypatch.setattr(database_init, "engine", engine)

    database_init._migrate_sqlite_schema()

    with engine.begin() as connection:
        user_id_nullable = next(
            column["nullable"]
            for column in inspect(engine).get_columns("email_otps")
            if column["name"] == "user_id"
        )
        preserved = connection.execute(
            text(
                "SELECT user_id, email, purpose FROM email_otps WHERE id = 'old-otp'"
            )
        ).one()
        connection.execute(
            text(
                "INSERT INTO email_otps "
                "(id, user_id, email, purpose, otp_hash, created_at, expires_at, "
                "attempts) VALUES ('signup-otp', NULL, 'new@example.com', "
                "'signup_verification', :hash, '2026-01-01 00:00:00', "
                "'2026-01-01 00:05:00', 0)"
            ),
            {"hash": "b" * 64},
        )

    assert user_id_nullable is True
    assert preserved == (9, "old@example.com", "passwordless_login")
    engine.dispose()
