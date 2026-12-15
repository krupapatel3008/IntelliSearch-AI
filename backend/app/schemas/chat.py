import re
from typing import Literal

from pydantic import BaseModel, Field, field_validator

from app.schemas.message import MessageCreate

MODEL_NAME_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:/-]*$")


class LLMSelection(BaseModel):
    provider: Literal["openai", "openai-compatible", "ollama"] | None = None
    model: str | None = Field(default=None, max_length=120)
    mode: Literal["chat", "documents", "web"] = "chat"
    top_k: int | None = Field(default=None, ge=1, le=20)
    document_ids: list[str] | None = Field(default=None, max_length=50)

    @field_validator("model")
    @classmethod
    def model_must_be_valid(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            return None
        if not MODEL_NAME_PATTERN.fullmatch(cleaned):
            raise ValueError("Model name contains unsupported characters")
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


class ChatRequest(MessageCreate, LLMSelection):
    pass


class RegenerateRequest(LLMSelection):
    pass
