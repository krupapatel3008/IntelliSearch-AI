import ipaddress
import math
import os
from functools import lru_cache
from pathlib import Path
from secrets import token_urlsafe
from typing import Literal
from urllib.parse import urlsplit

from pydantic import Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]
DATA_DIR = BACKEND_DIR / "data"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(
            None
            if os.environ.get("INTELLISEARCH_TESTING") == "1"
            else BACKEND_DIR / ".env"
        ),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "IntelliSearch AI API"
    app_version: str = "0.1.0"
    environment: str = "development"
    host: str = "127.0.0.1"
    port: int = 8000
    log_level: str = "INFO"
    cors_origins: list[str] = [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ]
    database_url: str = f"sqlite:///{DATA_DIR / 'intellisearch.db'}"
    default_username: str = "local"
    jwt_secret_key: str = Field(default_factory=lambda: token_urlsafe(32))
    jwt_access_token_minutes: int = 720
    legacy_data_claim_secret: str | None = None
    smtp_host: str | None = None
    smtp_port: int = 587
    smtp_username: str | None = None
    smtp_password: SecretStr | None = None
    smtp_from_email: str | None = None
    smtp_from_name: str = "IntelliSearch AI"
    smtp_starttls: bool = True
    smtp_use_ssl: bool = False
    smtp_timeout_seconds: float = 15.0

    llm_provider: Literal["openai", "openai-compatible", "ollama"] = "ollama"
    llm_temperature: float = 0.2
    llm_request_timeout: float = 60.0
    llm_max_history_messages: int = 20

    openai_api_key: str = ""
    openai_base_url: str = "https://api.openai.com/v1"
    openai_model: str = "gpt-4o-mini"

    openai_compatible_api_key: str = ""
    openai_compatible_base_url: str = ""
    openai_compatible_model: str = ""

    ollama_base_url: str = "http://localhost:11434"
    ollama_model: str = "llama3.2"

    uploads_dir: Path = BACKEND_DIR / "uploads"
    originals_dir: Path = BACKEND_DIR / "originals"
    chroma_dir: Path = BACKEND_DIR / "chroma_data"
    max_upload_size_mb: int = 20
    max_document_chunks: int = 5000

    embedding_model: str = "all-MiniLM-L6-v2"
    embedding_batch_size: int = 32
    chunk_size: int = 800
    chunk_overlap: int = 120
    rag_top_k: int = 5
    rag_min_similarity: float = 0.25
    rag_max_context_chars: int = 6000
    graph_rag_enabled: bool = False

    ocr_enabled: bool = True
    ocr_language: str = "eng"
    ocr_dpi: int = 200
    ocr_timeout_seconds: float = 60.0
    tesseract_cmd: str = "tesseract"
    libreoffice_cmd: str = "soffice"
    libreoffice_timeout_seconds: float = 120.0

    graph_enabled: bool = True
    graph_max_evidence_per_relationship: int = 20
    # Conservative model-confidence gates. These are routing thresholds, not
    # calibrated probabilities: entities default to 0.60 and relationships to 0.70.
    graph_min_entity_confidence: float = 0.60
    graph_min_relationship_confidence: float = 0.70

    search_provider: str = "tavily"
    tavily_api_key: str = ""
    tavily_base_url: str = "https://api.tavily.com"
    web_search_max_results: int = 5
    web_search_timeout: float = 20.0
    web_max_context_chars: int = 6000
    web_fetch_timeout_seconds: float = 15.0
    web_fetch_max_bytes: int = 1_500_000
    web_save_max_chars: int = 40_000

    @model_validator(mode="after")
    def validate_auth_settings(self) -> "Settings":
        for name in (
            "graph_min_entity_confidence",
            "graph_min_relationship_confidence",
        ):
            value = getattr(self, name)
            if not math.isfinite(value) or not 0.0 <= value <= 1.0:
                raise ValueError(f"{name} must be a finite score between 0.0 and 1.0")
        if self.environment.lower() == "production":
            if (
                "jwt_secret_key" not in self.model_fields_set
                or len(self.jwt_secret_key) < 32
            ):
                raise ValueError(
                    "JWT_SECRET_KEY must be configured with at least 32 characters "
                    "in production"
                )
            if (
                not self.cors_origins
                or not all(self._is_valid_origin(origin) for origin in self.cors_origins)
                or not any(self._is_public_origin(origin) for origin in self.cors_origins)
            ):
                raise ValueError(
                    "CORS_ORIGINS must contain valid origins and include the "
                    "deployed frontend origin in production"
                )
        if self.jwt_access_token_minutes < 1:
            raise ValueError("JWT_ACCESS_TOKEN_MINUTES must be positive")
        if self.legacy_data_claim_secret and len(self.legacy_data_claim_secret) < 32:
            raise ValueError(
                "LEGACY_DATA_CLAIM_SECRET must contain at least 32 characters"
            )
        smtp_password_set = bool(
            self.smtp_password and self.smtp_password.get_secret_value()
        )
        smtp_configured = any(
            (self.smtp_host, self.smtp_username, smtp_password_set, self.smtp_from_email)
        )
        if smtp_configured and (not self.smtp_host or not self.smtp_from_email):
            raise ValueError(
                "SMTP_HOST and SMTP_FROM_EMAIL are required when SMTP is configured"
            )
        if bool(self.smtp_username) != smtp_password_set:
            raise ValueError(
                "SMTP_USERNAME and SMTP_PASSWORD must be configured together"
            )
        if self.smtp_use_ssl and self.smtp_starttls:
            raise ValueError("SMTP_USE_SSL and SMTP_STARTTLS cannot both be enabled")
        if not 1 <= self.smtp_port <= 65535:
            raise ValueError("SMTP_PORT must be between 1 and 65535")
        if self.smtp_timeout_seconds <= 0:
            raise ValueError("SMTP_TIMEOUT_SECONDS must be positive")
        return self

    @staticmethod
    def _is_valid_origin(origin: str) -> bool:
        parsed = urlsplit(origin)
        if (
            parsed.scheme not in {"http", "https"}
            or not parsed.netloc
            or parsed.path
            or parsed.query
            or parsed.fragment
            or parsed.username
            or parsed.password
        ):
            return False
        hostname = parsed.hostname
        if not hostname or "*" in hostname:
            return False
        try:
            parsed.port
        except ValueError:
            return False
        return True

    @staticmethod
    def _is_public_origin(origin: str) -> bool:
        hostname = urlsplit(origin).hostname
        if not hostname or hostname == "localhost" or hostname.endswith(".localhost"):
            return False
        try:
            return not ipaddress.ip_address(hostname).is_loopback
        except ValueError:
            return True


@lru_cache
def get_settings() -> Settings:
    return Settings()
