from fastapi import APIRouter

from app.api.deps import CurrentUser, DbSession, EmbedderDep, VectorStoreDep
from app.schemas.search import (
    SemanticSearchRequest,
    SemanticSearchResponse,
    SemanticSearchResult,
)
from app.services import rag_service

router = APIRouter(prefix="/search", tags=["search"])


@router.post("/semantic", response_model=SemanticSearchResponse)
def semantic_search(
    payload: SemanticSearchRequest,
    db: DbSession,
    user: CurrentUser,
    embedder: EmbedderDep,
    vector_store: VectorStoreDep,
) -> SemanticSearchResponse:
    hits = rag_service.semantic_search(
        db,
        user.id,
        payload.query,
        top_k=payload.top_k,
        embedder=embedder,
        vector_store=vector_store,
        document_ids=payload.document_ids,
    )
    return SemanticSearchResponse(
        query=payload.query,
        top_k=payload.top_k,
        results=[
            SemanticSearchResult(
                chunk_id=hit.chunk_id,
                document_id=hit.document_id,
                filename=hit.filename,
                file_type=hit.file_type,
                page=hit.page,
                chunk_index=hit.chunk_index,
                content=hit.content,
                similarity=hit.similarity,
            )
            for hit in hits
        ],
    )
