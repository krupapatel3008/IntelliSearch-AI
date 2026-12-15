from typing import Literal

from fastapi import APIRouter, BackgroundTasks, HTTPException, Query, status

from app.api.deps import (
    CurrentUser,
    DbSession,
    EmbedderDep,
    SessionFactoryDep,
    VectorStoreDep,
)
from app.core.config import get_settings
from app.schemas.graph import (
    GraphRebuildJobRead,
    GraphRebuildRequest,
    GraphStatusRead,
    KnowledgeGraphRead,
)
from app.services import document_service, graph_rebuild_service, graph_service
from app.services.graph_rebuild_service import (
    GraphRebuildConflictError,
    GraphRebuildError,
)

router = APIRouter(prefix="/graph", tags=["graph"])

SourceTypeFilter = Literal["all", "pdf", "ppt", "image", "web", "document"]


@router.get("", response_model=KnowledgeGraphRead)
def get_knowledge_graph(
    db: DbSession,
    user: CurrentUser,
    document_id: str | None = Query(default=None),
    source_type: SourceTypeFilter | None = Query(default=None),
    q: str | None = Query(default=None, max_length=120),
) -> KnowledgeGraphRead:
    if document_id is not None:
        document_service.get_document(db, user.id, document_id)
    data = graph_service.get_knowledge_graph(
        db,
        user.id,
        document_id=document_id,
        source_type=source_type,
        query=q,
        max_evidence=get_settings().graph_max_evidence_per_relationship,
    )
    return KnowledgeGraphRead.model_validate(data)


@router.get("/status", response_model=GraphStatusRead)
def get_graph_processing_status(
    db: DbSession, user: CurrentUser
) -> GraphStatusRead:
    return GraphStatusRead.model_validate(
        graph_rebuild_service.get_graph_status(db, user.id)
    )


@router.post(
    "/rebuild",
    response_model=GraphRebuildJobRead,
    status_code=status.HTTP_202_ACCEPTED,
)
def rebuild_knowledge_graph(
    payload: GraphRebuildRequest,
    background_tasks: BackgroundTasks,
    db: DbSession,
    user: CurrentUser,
    session_factory: SessionFactoryDep,
    embedder: EmbedderDep,
    vector_store: VectorStoreDep,
) -> GraphRebuildJobRead:
    try:
        job, targets = graph_rebuild_service.prepare_rebuild(
            db,
            user_id=user.id,
            document_id=payload.document_id,
            force=payload.force,
        )
    except GraphRebuildConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except GraphRebuildError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    if targets:
        background_tasks.add_task(
            graph_rebuild_service.run_rebuild_job,
            job,
            targets,
            user_id=user.id,
            session_factory=session_factory,
            embedder=embedder,
            vector_store=vector_store,
        )
    return GraphRebuildJobRead.model_validate(job.snapshot())
