from datetime import datetime, timezone

from fastapi import APIRouter, Query

from app.core.config import get_settings
from app.schemas.health import (
    HealthResponse,
    OllamaHealthResponse,
    OllamaModelsResponse,
    WebSearchHealthResponse,
)
from app.services.llm.base import LLMConfigurationError
from app.services.llm.ollama_provider import OllamaProvider
from app.services.llm.service import resolve_llm

router = APIRouter(tags=["health"])


@router.get("/health", response_model=HealthResponse)
async def health_check() -> HealthResponse:
    settings = get_settings()
    return HealthResponse(
        status="ok",
        service=settings.app_name,
        version=settings.app_version,
        environment=settings.environment,
        timestamp=datetime.now(timezone.utc),
    )


@router.get("/health/ollama", response_model=OllamaHealthResponse)
async def ollama_health_check(
    model: str | None = Query(default=None, max_length=120),
) -> OllamaHealthResponse:
    settings = get_settings()
    target_model = (model or "").strip() or settings.ollama_model
    try:
        resolved = resolve_llm("ollama", target_model, settings)
    except LLMConfigurationError as exc:
        return OllamaHealthResponse(
            status="error",
            model=target_model,
            reachable=False,
            model_available=False,
            can_generate=False,
            message=str(exc),
        )

    if not isinstance(resolved.client, OllamaProvider):
        return OllamaHealthResponse(
            status="error",
            model=target_model,
            reachable=False,
            model_available=False,
            can_generate=False,
            message="The Ollama provider is not available.",
        )

    result = await resolved.client.check_health(resolved.model)
    return OllamaHealthResponse(
        status=result.status,
        model=result.model or resolved.model,
        reachable=result.reachable,
        model_available=result.model_available,
        can_generate=result.can_generate,
        available_models=result.available_models,
        message=result.message,
    )


@router.get("/ollama/models", response_model=OllamaModelsResponse)
async def ollama_models() -> OllamaModelsResponse:
    settings = get_settings()
    resolved = resolve_llm("ollama", None, settings)
    if not isinstance(resolved.client, OllamaProvider):
        raise LLMConfigurationError("The Ollama provider is not available.")
    models = await resolved.client.list_models()
    return OllamaModelsResponse(models=models, default_model=resolved.model)


@router.get("/health/web-search", response_model=WebSearchHealthResponse)
async def web_search_health() -> WebSearchHealthResponse:
    settings = get_settings()
    provider = settings.search_provider.strip().lower() or "tavily"
    if provider != "tavily":
        return WebSearchHealthResponse(
            provider=provider,
            configured=False,
            message=f"Unsupported web search provider: {provider}.",
        )
    if not settings.tavily_api_key.strip():
        return WebSearchHealthResponse(
            provider="tavily",
            configured=False,
            message=(
                "Web search is not configured. Add TAVILY_API_KEY to "
                "backend/.env and restart the backend."
            ),
        )
    return WebSearchHealthResponse(
        provider="tavily",
        configured=True,
        message="Web search is configured with Tavily and ready for Web mode.",
    )
