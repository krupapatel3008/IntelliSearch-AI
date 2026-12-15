from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]
DATA_DIR = BACKEND_DIR / "data"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=BACKEND_DIR / ".env",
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

    ocr_enabled: bool = True
    ocr_language: str = "eng"
    ocr_dpi: int = 200
    ocr_timeout_seconds: float = 60.0
    tesseract_cmd: str = "tesseract"
    libreoffice_cmd: str = "soffice"
    libreoffice_timeout_seconds: float = 120.0

    graph_enabled: bool = True
    graph_max_evidence_per_relationship: int = 20

    search_provider: str = "tavily"
    tavily_api_key: str = ""
    tavily_base_url: str = "https://api.tavily.com"
    web_search_max_results: int = 5
    web_search_timeout: float = 20.0
    web_max_context_chars: int = 6000
    web_fetch_timeout_seconds: float = 15.0
    web_fetch_max_bytes: int = 1_500_000
    web_save_max_chars: int = 40_000


@lru_cache
def get_settings() -> Settings:
    return Settings()
