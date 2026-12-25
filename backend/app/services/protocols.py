from collections.abc import Sequence
from typing import Any, Protocol

from app.services.vector_store import VectorSearchResult


class Embedder(Protocol):
    def embed_texts(self, texts: Sequence[str]) -> list[list[float]]: ...

    def embed_query(self, text: str) -> list[float]: ...


class VectorStore(Protocol):
    def add_chunks(
        self,
        *,
        ids: Sequence[str],
        embeddings: Sequence[Sequence[float]],
        documents: Sequence[str],
        metadatas: Sequence[dict[str, Any]],
    ) -> None: ...

    def query(
        self,
        query_embedding: Sequence[float],
        *,
        top_k: int,
        user_id: int,
        document_ids: Sequence[str] | None = None,
    ) -> list[VectorSearchResult]: ...

    def delete_document(self, document_id: str) -> None: ...

    def get_document_chunks(
        self, *, document_id: str, user_id: int
    ) -> list[VectorSearchResult]: ...

    def get_chunks_by_ids(
        self, chunk_ids: Sequence[str], *, user_id: int
    ) -> list[VectorSearchResult]: ...
