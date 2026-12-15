from datetime import datetime

from pydantic import BaseModel, ConfigDict


class DocumentRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    filename: str
    file_type: str
    source_type: str = "document"
    size_bytes: int
    status: str
    page_count: int | None = None
    slide_count: int | None = None
    chunk_count: int | None = None
    ocr_used: bool = False
    ocr_page_count: int = 0
    ocr_status: str | None = None
    ocr_confidence: float | None = None
    extraction_method: str | None = None
    has_original: bool = False
    source_url: str | None = None
    published_date: str | None = None
    retrieved_at: datetime | None = None
    graph_status: str = "pending"
    graph_error: str | None = None
    graph_processed_at: datetime | None = None
    error_message: str | None = None
    created_at: datetime


class DocumentChunkRead(BaseModel):
    chunk_index: int
    page: int | None = None
    content: str


class DocumentDetailRead(BaseModel):
    document: DocumentRead
    chunks: list[DocumentChunkRead]
    total_chunks: int
