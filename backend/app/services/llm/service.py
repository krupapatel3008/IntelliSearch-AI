from dataclasses import dataclass

from app.core.config import Settings, get_settings
from app.services.llm.base import (
    LLMClient,
    LLMConfigurationError,
    LLMProviderName,
)
from app.services.llm.ollama_provider import OllamaProvider
from app.services.llm.openai_provider import OpenAICompatibleProvider


@dataclass(frozen=True)
class ResolvedLLM:
    provider: LLMProviderName
    model: str
    client: LLMClient


def _validate_base_url(url: str, label: str) -> str:
    cleaned = url.strip()
    if not cleaned.startswith(("http://", "https://")):
        raise LLMConfigurationError(
            f"{label} is invalid. Set it to a full http:// or https:// URL in backend/.env."
        )
    return cleaned


def resolve_llm(
    provider: LLMProviderName | None,
    model: str | None = None,
    settings: Settings | None = None,
) -> ResolvedLLM:
    settings = settings or get_settings()
    requested_provider: str = provider or settings.llm_provider
    requested_model = (model or "").strip()

    if requested_provider == "openai":
        if not settings.openai_api_key.strip():
            raise LLMConfigurationError(
                "OpenAI API key is not configured. Add OPENAI_API_KEY to "
                "backend/.env and restart the backend, or switch to Ollama in Settings."
            )
        base_url = _validate_base_url(settings.openai_base_url, "OPENAI_BASE_URL")
        return ResolvedLLM(
            provider=requested_provider,
            model=requested_model or settings.openai_model,
            client=OpenAICompatibleProvider(
                base_url=base_url,
                api_key=settings.openai_api_key.strip(),
                timeout=settings.llm_request_timeout,
                temperature=settings.llm_temperature,
            ),
        )

    if requested_provider == "openai-compatible":
        if not settings.openai_compatible_base_url.strip():
            raise LLMConfigurationError(
                "The OpenAI-compatible provider is not configured. Set "
                "OPENAI_COMPATIBLE_BASE_URL in backend/.env and restart the backend."
            )
        base_url = _validate_base_url(
            settings.openai_compatible_base_url, "OPENAI_COMPATIBLE_BASE_URL"
        )
        resolved_model = requested_model or settings.openai_compatible_model.strip()
        if not resolved_model:
            raise LLMConfigurationError(
                "No model is configured for the OpenAI-compatible provider. "
                "Set OPENAI_COMPATIBLE_MODEL in backend/.env or choose a model in Settings."
            )
        return ResolvedLLM(
            provider=requested_provider,
            model=resolved_model,
            client=OpenAICompatibleProvider(
                base_url=base_url,
                api_key=settings.openai_compatible_api_key.strip(),
                timeout=settings.llm_request_timeout,
                temperature=settings.llm_temperature,
            ),
        )

    if requested_provider == "ollama":
        base_url = _validate_base_url(settings.ollama_base_url, "OLLAMA_BASE_URL")
        return ResolvedLLM(
            provider=requested_provider,
            model=requested_model or settings.ollama_model,
            client=OllamaProvider(
                base_url=base_url,
                timeout=settings.llm_request_timeout,
                temperature=settings.llm_temperature,
            ),
        )

    raise LLMConfigurationError(f"Unsupported LLM provider: {requested_provider}")
