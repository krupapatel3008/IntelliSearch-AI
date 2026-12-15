import logging

import httpx2

from app.services.web_search.base import (
    SearchClient,
    SearchProviderError,
    SearchResult,
)

logger = logging.getLogger(__name__)

STATUS_HINTS: dict[int, str] = {
    401: "Authentication failed. Check TAVILY_API_KEY in backend/.env.",
    403: "Authentication failed. Check TAVILY_API_KEY in backend/.env.",
    429: "The web search provider rate-limited the request. Please wait and try again.",
    432: "The web search provider rejected the request. Check your Tavily plan and limits.",
    433: "The web search provider rejected the request. Check your Tavily plan and limits.",
}


class TavilyProvider(SearchClient):
    """Web search client for the Tavily search API (https://tavily.com)."""

    def __init__(
        self,
        *,
        api_key: str,
        base_url: str = "https://api.tavily.com",
        timeout: float = 20.0,
        transport: httpx2.BaseTransport | None = None,
    ) -> None:
        self.api_key = api_key
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout
        self.transport = transport

    def search(self, query: str, *, max_results: int) -> list[SearchResult]:
        url = f"{self.base_url}/search"
        payload = {
            "api_key": self.api_key,
            "query": query,
            "max_results": max_results,
            "search_depth": "basic",
            "include_answer": False,
            "include_raw_content": False,
        }
        try:
            with httpx2.Client(
                timeout=httpx2.Timeout(self.timeout), transport=self.transport
            ) as client:
                response = client.post(url, json=payload)
        except httpx2.TimeoutException as exc:
            raise SearchProviderError("The web search timed out. Please try again.") from exc
        except httpx2.HTTPError as exc:
            raise SearchProviderError(
                "Could not reach the web search provider. Check your network "
                "connection or that the service is running."
            ) from exc

        if response.status_code >= 400:
            raise SearchProviderError(self._format_error(response))

        try:
            data = response.json()
        except ValueError as exc:
            raise SearchProviderError(
                "The web search provider returned an invalid response."
            ) from exc

        raw_results = data.get("results") if isinstance(data, dict) else None
        if not isinstance(raw_results, list):
            raise SearchProviderError(
                "The web search provider returned an invalid response."
            )

        results: list[SearchResult] = []
        seen_urls: set[str] = set()
        for item in raw_results:
            if not isinstance(item, dict):
                continue
            url_value = str(item.get("url") or "").strip()
            if not url_value.startswith(("http://", "https://")):
                continue
            if url_value in seen_urls:
                continue
            title = " ".join(str(item.get("title") or "").split()) or url_value
            content = " ".join(str(item.get("content") or "").split())
            published_raw = item.get("published_date")
            published_date = (
                " ".join(str(published_raw).split())[:64]
                if isinstance(published_raw, str) and published_raw.strip()
                else None
            )
            seen_urls.add(url_value)
            results.append(
                SearchResult(
                    title=title[:200],
                    url=url_value[:2000],
                    content=content,
                    published_date=published_date,
                )
            )
            if len(results) >= max_results:
                break
        return results

    def _format_error(self, response: httpx2.Response) -> str:
        detail = self._extract_detail(response)
        hint = STATUS_HINTS.get(response.status_code, "")
        message = (
            f"The web search provider returned an error (HTTP {response.status_code})."
        )
        if hint:
            message = f"{message} {hint}"
        if detail:
            message = f"{message} Details: {detail}"
        if self.api_key:
            message = message.replace(self.api_key, "***")
        return message

    @staticmethod
    def _extract_detail(response: httpx2.Response) -> str:
        try:
            data = response.json()
        except ValueError:
            return ""
        if not isinstance(data, dict):
            return ""
        detail = ""
        for key in ("detail", "error", "message"):
            value = data.get(key)
            if isinstance(value, dict):
                detail = str(value.get("message") or value.get("error") or "")
            elif isinstance(value, str):
                detail = value
            if detail:
                break
        return " ".join(detail.split())[:300]
