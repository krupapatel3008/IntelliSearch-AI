import os

os.environ["INTELLISEARCH_TESTING"] = "1"

import math
import re
import zlib
from collections.abc import Generator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app import models  # noqa: F401
from app.core.config import get_settings
from app.database.base import Base
from app.database.session import get_db, get_session_factory
from app.main import app
from app.models.user import User
from app.services.auth_service import create_auth_token, create_csrf_token
from app.services.embedding_service import get_embedding_service
from app.services.email_service import EmailDeliveryError, get_email_sender
from app.services.vector_store import (
    VectorSearchResult,
    get_vector_store,
)


def _cosine_similarity(left: list[float], right: list[float]) -> float:
    dot = sum(a * b for a, b in zip(left, right))
    norm_left = math.sqrt(sum(a * a for a in left)) or 1.0
    norm_right = math.sqrt(sum(b * b for b in right)) or 1.0
    return dot / (norm_left * norm_right)


class FakeEmbedder:
    """Deterministic hashed bag-of-words embedder (no model download)."""

    def __init__(self, dim: int = 4096) -> None:
        self.dim = dim
        self.embedded_texts: list[str] = []

    def _embed(self, text: str) -> list[float]:
        vector = [0.0] * self.dim
        for word in re.findall(r"[a-z0-9]+", text.lower()):
            vector[zlib.crc32(word.encode()) % self.dim] += 1.0
        norm = math.sqrt(sum(value * value for value in vector)) or 1.0
        return [value / norm for value in vector]

    def embed_texts(self, texts) -> list[list[float]]:
        texts = list(texts)
        self.embedded_texts.extend(texts)
        return [self._embed(text) for text in texts]

    def embed_query(self, text: str) -> list[float]:
        return self._embed(text)


class FakeVectorStore:
    """In-memory vector store implementing the same contract as ChromaVectorStore."""

    def __init__(self) -> None:
        self.chunks: dict[str, dict] = {}
        self.deleted_documents: list[str] = []
        self.fail_query = False
        self.fail_add = False

    def add_chunks(self, *, ids, embeddings, documents, metadatas) -> None:
        if self.fail_add:
            raise RuntimeError("Simulated vector store add failure")
        for index, chunk_id in enumerate(ids):
            self.chunks[chunk_id] = {
                "embedding": list(embeddings[index]),
                "document": documents[index],
                "metadata": dict(metadatas[index]),
            }

    def query(
        self,
        query_embedding,
        *,
        top_k: int,
        user_id: int,
        document_ids=None,
    ) -> list[VectorSearchResult]:
        if self.fail_query:
            raise RuntimeError("Simulated vector store query failure")
        if document_ids is not None and not document_ids:
            return []
        results: list[VectorSearchResult] = []
        for chunk_id, record in self.chunks.items():
            metadata = record["metadata"]
            if metadata.get("user_id") != user_id:
                continue
            if document_ids is not None and metadata.get("document_id") not in document_ids:
                continue
            similarity = _cosine_similarity(query_embedding, record["embedding"])
            results.append(
                VectorSearchResult(
                    chunk_id=chunk_id,
                    content=record["document"],
                    metadata=metadata,
                    distance=1.0 - similarity,
                    similarity=similarity,
                )
            )
        results.sort(key=lambda result: result.similarity, reverse=True)
        return results[:top_k]

    def delete_document(self, document_id: str) -> None:
        self.deleted_documents.append(document_id)
        self.chunks = {
            chunk_id: record
            for chunk_id, record in self.chunks.items()
            if record["metadata"].get("document_id") != document_id
        }

    def get_document_chunks(
        self, *, document_id: str, user_id: int
    ) -> list[VectorSearchResult]:
        results: list[VectorSearchResult] = []
        for chunk_id, record in self.chunks.items():
            metadata = record["metadata"]
            if metadata.get("user_id") != user_id:
                continue
            if metadata.get("document_id") != document_id:
                continue
            results.append(
                VectorSearchResult(
                    chunk_id=chunk_id,
                    content=record["document"],
                    metadata=metadata,
                    distance=0.0,
                    similarity=0.0,
                )
            )
        results.sort(
            key=lambda result: int(result.metadata.get("chunk_index", 0) or 0)
        )
        return results

    def get_chunks_by_ids(
        self, chunk_ids, *, user_id: int
    ) -> list[VectorSearchResult]:
        results = []
        for chunk_id in dict.fromkeys(chunk_ids):
            record = self.chunks.get(chunk_id)
            if record is None or record["metadata"].get("user_id") != user_id:
                continue
            results.append(
                VectorSearchResult(
                    chunk_id=chunk_id,
                    content=record["document"],
                    metadata=dict(record["metadata"]),
                    distance=0.0,
                    similarity=0.0,
                )
            )
        return results


class FakeEmailSender:
    def __init__(self) -> None:
        self.messages: list[tuple[str, str, str]] = []
        self.fail_delivery = False

    def send_email(self, recipient: str, subject: str, body: str) -> None:
        if self.fail_delivery:
            raise EmailDeliveryError("Simulated email delivery failure")
        self.messages.append((recipient, subject, body))


def register_and_verify(client, email_sender, *, username: str, email: str):
    registration = client.post(
        "/api/auth/register",
        json={
            "username": username,
            "email": email,
            "password": "Secure-pass9",
        },
    )
    if registration.status_code != 202:
        return registration
    match = re.search(
        r"Your code is ([0-9]{6})",
        email_sender.messages[-1][2],
    )
    if match is None:
        raise AssertionError("The mock email sender did not receive an OTP.")
    verified = client.post(
        "/api/auth/email-otp/verify",
        json={
            "email": email,
            "purpose": "signup_verification",
            "code": match.group(1),
        },
    )
    if verified.status_code == 200:
        client.headers["X-CSRF-Token"] = verified.json()["csrf_token"]
    return verified


@pytest.fixture()
def db_engine():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    yield engine
    Base.metadata.drop_all(bind=engine)
    engine.dispose()


@pytest.fixture()
def fake_embedder() -> FakeEmbedder:
    return FakeEmbedder()


@pytest.fixture()
def fake_vector_store() -> FakeVectorStore:
    return FakeVectorStore()


@pytest.fixture()
def fake_email_sender() -> FakeEmailSender:
    return FakeEmailSender()


@pytest.fixture()
def client(
    db_engine,
    fake_embedder,
    fake_vector_store,
    fake_email_sender,
    tmp_path,
    monkeypatch,
) -> Generator[TestClient, None, None]:
    TestingSessionLocal = sessionmaker(
        bind=db_engine, autoflush=False, expire_on_commit=False
    )

    def override_get_db() -> Generator[Session, None, None]:
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    settings = get_settings()
    monkeypatch.setattr(settings, "uploads_dir", tmp_path / "uploads")
    monkeypatch.setattr(settings, "originals_dir", tmp_path / "originals")
    monkeypatch.setattr(settings, "chroma_dir", tmp_path / "chroma_data")

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_session_factory] = lambda: TestingSessionLocal
    app.dependency_overrides[get_embedding_service] = lambda: fake_embedder
    app.dependency_overrides[get_vector_store] = lambda: fake_vector_store
    app.dependency_overrides[get_email_sender] = lambda: fake_email_sender
    with TestingSessionLocal() as db:
        user = User(username="test-user")
        db.add(user)
        db.commit()
        db.refresh(user)
        token, _, session_id = create_auth_token(db, user)
    csrf_token = create_csrf_token(session_id)
    test_client = TestClient(app, headers={"X-CSRF-Token": csrf_token})
    test_client.cookies.set(
        "intellisearch_access_token", token, path="/api"
    )
    yield test_client
    app.dependency_overrides.clear()
