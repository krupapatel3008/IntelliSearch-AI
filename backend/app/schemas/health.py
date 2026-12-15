from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field


class HealthResponse(BaseModel):
    status: str
    service: str
    version: str
    environment: str
    timestamp: datetime


class OllamaHealthResponse(BaseModel):
    status: Literal["connected", "model_missing", "server_unreachable", "error"]
    provider: Literal["ollama"] = "ollama"
    model: str
    reachable: bool
    model_available: bool
    can_generate: bool
    available_models: list[str] = Field(default_factory=list)
    message: str


class OllamaModelsResponse(BaseModel):
    models: list[str]
    default_model: str


class WebSearchHealthResponse(BaseModel):
    provider: str
    configured: bool
    message: str
