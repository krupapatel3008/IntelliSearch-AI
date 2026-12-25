from __future__ import annotations

import logging
import threading
from collections.abc import Sequence
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any

from app.core.config import get_settings

logger = logging.getLogger(__name__)

COLLECTION_NAME = "intellisearch_chunks"
ADD_BATCH_SIZE = 500


@dataclass(frozen=True)
class VectorSearchResult:
    chunk_id: str
    content: str
    metadata: dict[str, Any]
    distance: float
    similarity: float


class VectorStoreLookupError(Exception):
    """Raised when an exact local chunk lookup fails."""


class ChromaVectorStore:
    """Persistent local ChromaDB collection storing document chunk embeddings."""

    def __init__(
        self,
        directory: Path,
        collection_name: str = COLLECTION_NAME,
    ) -> None:
        self._directory = directory
        self._collection_name = collection_name
        self._client: Any = None
        self._collection: Any = None
        self._lock = threading.Lock()

    def _get_collection(self) -> Any:
        if self._collection is None:
            with self._lock:
                if self._collection is None:
                    import chromadb
                    from chromadb.config import Settings as ChromaSettings

                    self._directory.mkdir(parents=True, exist_ok=True)
                    self._client = chromadb.PersistentClient(
                        path=str(self._directory),
                        settings=ChromaSettings(anonymized_telemetry=False),
                    )
                    self._collection = self._client.get_or_create_collection(
                        name=self._collection_name,
                        metadata={"hnsw:space": "cosine"},
                    )
        return self._collection

    def add_chunks(
        self,
        *,
        ids: Sequence[str],
        embeddings: Sequence[Sequence[float]],
        documents: Sequence[str],
        metadatas: Sequence[dict[str, Any]],
    ) -> None:
        if not ids:
            return
        collection = self._get_collection()
        for start in range(0, len(ids), ADD_BATCH_SIZE):
            end = start + ADD_BATCH_SIZE
            collection.add(
                ids=list(ids[start:end]),
                embeddings=[list(vector) for vector in embeddings[start:end]],
                documents=list(documents[start:end]),
                metadatas=[
                    {key: value for key, value in metadata.items()}
                    for metadata in metadatas[start:end]
                ],
            )

    def query(
        self,
        query_embedding: Sequence[float],
        *,
        top_k: int,
        user_id: int,
        document_ids: Sequence[str] | None = None,
    ) -> list[VectorSearchResult]:
        if document_ids is not None and not document_ids:
            return []
        collection = self._get_collection()
        total = collection.count()
        if total == 0:
            return []

        filters: list[dict[str, Any]] = [{"user_id": user_id}]
        if document_ids is not None:
            filters.append({"document_id": {"$in": list(document_ids)}})
        where = filters[0] if len(filters) == 1 else {"$and": filters}

        result = collection.query(
            query_embeddings=[list(query_embedding)],
            n_results=max(1, min(top_k, total)),
            where=where,
            include=["documents", "metadatas", "distances"],
        )

        ids = (result.get("ids") or [[]])[0]
        documents = (result.get("documents") or [[]])[0]
        metadatas = (result.get("metadatas") or [[]])[0]
        distances = (result.get("distances") or [[]])[0]

        search_results: list[VectorSearchResult] = []
        for index, chunk_id in enumerate(ids):
            distance = float(distances[index]) if index < len(distances) else 1.0
            metadata = metadatas[index] if index < len(metadatas) else {}
            search_results.append(
                VectorSearchResult(
                    chunk_id=chunk_id,
                    content=documents[index] if index < len(documents) else "",
                    metadata=dict(metadata or {}),
                    distance=distance,
                    similarity=1.0 - distance,
                )
            )
        return search_results

    def delete_document(self, document_id: str) -> None:
        collection = self._get_collection()
        if collection.count() == 0:
            return
        collection.delete(where={"document_id": document_id})

    def get_document_chunks(
        self, *, document_id: str, user_id: int
    ) -> list[VectorSearchResult]:
        collection = self._get_collection()
        if collection.count() == 0:
            return []
        where = {"$and": [{"user_id": user_id}, {"document_id": document_id}]}
        result = collection.get(
            where=where, include=["documents", "metadatas"]
        )
        ids = result.get("ids") or []
        documents = result.get("documents") or []
        metadatas = result.get("metadatas") or []
        chunks: list[VectorSearchResult] = []
        for index, chunk_id in enumerate(ids):
            metadata = metadatas[index] if index < len(metadatas) else {}
            chunks.append(
                VectorSearchResult(
                    chunk_id=chunk_id,
                    content=documents[index] if index < len(documents) else "",
                    metadata=dict(metadata or {}),
                    distance=0.0,
                    similarity=0.0,
                )
            )
        chunks.sort(
            key=lambda chunk: int(chunk.metadata.get("chunk_index", 0) or 0)
        )
        return chunks

    def get_chunks_by_ids(
        self, chunk_ids: Sequence[str], *, user_id: int
    ) -> list[VectorSearchResult]:
        unique_ids = list(dict.fromkeys(chunk_ids))
        if not unique_ids:
            return []
        try:
            result = self._get_collection().get(
                ids=unique_ids,
                where={"user_id": user_id},
                include=["documents", "metadatas"],
            )
        except Exception as exc:
            raise VectorStoreLookupError(
                "Could not retrieve source chunks from the local vector store."
            ) from exc

        ids = result.get("ids") or []
        documents = result.get("documents") or []
        metadatas = result.get("metadatas") or []
        chunks: list[VectorSearchResult] = []
        for index, chunk_id in enumerate(ids):
            metadata = metadatas[index] if index < len(metadatas) else {}
            chunks.append(
                VectorSearchResult(
                    chunk_id=chunk_id,
                    content=documents[index] if index < len(documents) else "",
                    metadata=dict(metadata or {}),
                    distance=0.0,
                    similarity=0.0,
                )
            )
        return chunks


@lru_cache
def get_vector_store() -> ChromaVectorStore:
    settings = get_settings()
    return ChromaVectorStore(directory=settings.chroma_dir)
