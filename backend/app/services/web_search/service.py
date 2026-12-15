from __future__ import annotations

import logging
from collections.abc import Sequence
from dataclasses import dataclass

from app.core.config import Settings, get_settings
from app.services.web_search.base import (
    SearchClient,
    SearchConfigurationError,
    SearchResult,
)
from app.services.web_search.tavily_provider import TavilyProvider

logger = logging.getLogger(__name__)

SNIPPET_MAX_CHARS = 240
RESULT_CONTENT_MAX_CHARS = 1500


@dataclass(frozen=True)
class ResolvedSearch:
    provider: str
    client: SearchClient


def resolve_search_provider(settings: Settings | None = None) -> ResolvedSearch:
    settings = settings or get_settings()
    provider = settings.search_provider.strip().lower()

    if provider == "tavily":
        api_key = settings.tavily_api_key.strip()
        if not api_key:
            raise SearchConfigurationError(
                "Web search is not configured. Add TAVILY_API_KEY to "
                "backend/.env and restart the backend."
            )
        base_url = settings.tavily_base_url.strip()
        if not base_url.startswith(("http://", "https://")):
            raise SearchConfigurationError(
                "TAVILY_BASE_URL is invalid. Set it to a full http:// or "
                "https:// URL in backend/.env."
            )
        return ResolvedSearch(
            provider=provider,
            client=TavilyProvider(
                api_key=api_key,
                base_url=base_url,
                timeout=settings.web_search_timeout,
            ),
        )

    raise SearchConfigurationError(f"Unsupported web search provider: {provider}")


def build_web_context(
    results: Sequence[SearchResult], *, max_chars: int
) -> tuple[str, list[SearchResult]]:
    included: list[SearchResult] = []
    blocks: list[str] = []
    used = 0
    for result in results:
        number = len(included) + 1
        header = f"[{number}] {result.title}\nURL: {result.url}"
        if result.published_date:
            header += f"\nPublished: {result.published_date}"
        remaining = max_chars - used
        if remaining <= len(header) + 20:
            break
        content = result.content.strip()
        if len(content) > RESULT_CONTENT_MAX_CHARS:
            content = content[:RESULT_CONTENT_MAX_CHARS].rstrip() + "…"
        block = f"{header}\n{content}" if content else header
        if len(block) > remaining:
            block = block[:remaining].rstrip()
        blocks.append(block)
        included.append(result)
        used += len(block) + 2
        if used >= max_chars:
            break
    return "\n\n".join(blocks), included


def build_web_citations(results: Sequence[SearchResult]) -> list[dict]:
    citations: list[dict] = []
    for index, result in enumerate(results, start=1):
        snippet = " ".join(result.content.split())
        if len(snippet) > SNIPPET_MAX_CHARS:
            snippet = snippet[:SNIPPET_MAX_CHARS].rstrip() + "…"
        citations.append(
            {
                "id": index,
                "title": result.title,
                "source_type": "web",
                "url": result.url,
                "page": None,
                "snippet": snippet or None,
                "published_date": result.published_date,
            }
        )
    return citations
