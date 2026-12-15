from datetime import datetime

from pydantic import BaseModel


class GraphNodeRead(BaseModel):
    id: str
    name: str
    entity_type: str
    mention_count: int
    document_count: int
    document_ids: list[str]


class GraphEvidenceRead(BaseModel):
    document_id: str
    document_name: str
    file_type: str | None = None
    source_type: str | None = None
    chunk_index: int
    page: int | None = None
    slide: int | None = None
    source_url: str | None = None
    sentence: str


class GraphEdgeRead(BaseModel):
    id: str
    source: str
    target: str
    relation: str
    evidence_count: int
    evidence: list[GraphEvidenceRead]


class GraphDocumentRead(BaseModel):
    id: str
    filename: str


class GraphStatsRead(BaseModel):
    entity_count: int
    relationship_count: int
    document_count: int


class KnowledgeGraphRead(BaseModel):
    nodes: list[GraphNodeRead]
    edges: list[GraphEdgeRead]
    documents: list[GraphDocumentRead]
    stats: GraphStatsRead


class GraphRebuildRequest(BaseModel):
    document_id: str | None = None
    force: bool = False


class GraphRebuildErrorRead(BaseModel):
    document_id: str
    filename: str
    error: str


class GraphRebuildJobRead(BaseModel):
    job_id: str
    status: str
    total: int
    processed: int
    succeeded: int
    skipped: int
    failed: int
    current_document: str | None = None
    force: bool = False
    started_at: datetime | None = None
    finished_at: datetime | None = None
    errors: list[GraphRebuildErrorRead] = []


class GraphDocumentStatusRead(BaseModel):
    id: str
    filename: str
    file_type: str
    source_type: str
    status: str
    chunk_count: int | None = None
    graph_status: str
    graph_error: str | None = None
    graph_processed_at: datetime | None = None


class GraphStatusRead(BaseModel):
    job: GraphRebuildJobRead | None = None
    documents: list[GraphDocumentStatusRead]
