from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.document import DocumentRead


class WebSourceCandidate(BaseModel):
    title: str = Field(min_length=1, max_length=300)
    url: str = Field(min_length=1, max_length=2000)
    content: str = Field(default="", max_length=10_000)
    published_date: str | None = Field(default=None, max_length=64)


class WebSourceSaveRequest(BaseModel):
    results: list[WebSourceCandidate] = Field(min_length=1, max_length=10)


class WebSourceSaveResult(BaseModel):
    url: str
    status: Literal["saved", "duplicate", "failed"]
    document: DocumentRead | None = None
    message: str | None = None


class WebSourceSaveResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    results: list[WebSourceSaveResult]
    saved_count: int
