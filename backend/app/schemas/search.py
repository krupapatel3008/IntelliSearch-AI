from pydantic import BaseModel, Field, field_validator


class SemanticSearchRequest(BaseModel):
    query: str = Field(min_length=1, max_length=2000)
    top_k: int = Field(default=10, ge=1, le=50)
    document_ids: list[str] | None = Field(default=None, max_length=50)

    @field_validator("query")
    @classmethod
    def query_must_not_be_blank(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Search query must not be blank")
        return cleaned

    @field_validator("document_ids")
    @classmethod
    def document_ids_must_be_valid(
        cls, value: list[str] | None
    ) -> list[str] | None:
        if value is None:
            return None
        cleaned: list[str] = []
        for item in value:
            item = item.strip()
            if not item:
                continue
            if len(item) > 64:
                raise ValueError("Document id is too long")
            if item not in cleaned:
                cleaned.append(item)
        return cleaned or None


class SemanticSearchResult(BaseModel):
    chunk_id: str
    document_id: str
    filename: str
    file_type: str
    page: int | None = None
    chunk_index: int
    content: str
    similarity: float


class SemanticSearchResponse(BaseModel):
    query: str
    top_k: int
    results: list[SemanticSearchResult]
