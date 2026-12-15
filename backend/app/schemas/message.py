from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class Citation(BaseModel):
    id: int
    title: str
    source_type: Literal["web", "document"]
    url: str | None = None
    page: int | None = None
    snippet: str | None = None
    document_id: str | None = None
    chunk_index: int | None = None
    file_type: str | None = None
    slide: int | None = None
    source_url: str | None = None
    published_date: str | None = None


class MessageCreate(BaseModel):
    content: str = Field(min_length=1, max_length=20_000)

    @field_validator("content")
    @classmethod
    def content_must_not_be_blank(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Message content must not be blank")
        return cleaned


class MessageRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    conversation_id: str
    role: Literal["user", "assistant"]
    content: str
    citations: list[Citation] | None = None
    created_at: datetime
