from __future__ import annotations

import logging
from dataclasses import dataclass
from html.parser import HTMLParser
from typing import Any

import httpx2

from app.core.config import Settings, get_settings

logger = logging.getLogger(__name__)

MIN_READABLE_CHARS = 100
READABLE_CONTENT_TYPES = (
    "text/html",
    "application/xhtml+xml",
    "text/plain",
    "text/markdown",
)


class _VisibleTextParser(HTMLParser):
    SKIP_TAGS = frozenset(
        {"script", "style", "noscript", "template", "svg", "head", "iframe"}
    )
    BLOCK_TAGS = frozenset(
        {
            "p",
            "div",
            "br",
            "li",
            "ul",
            "ol",
            "h1",
            "h2",
            "h3",
            "h4",
            "h5",
            "h6",
            "tr",
            "table",
            "section",
            "article",
            "header",
            "footer",
            "main",
            "aside",
            "blockquote",
            "pre",
            "hr",
            "td",
            "th",
        }
    )

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self._skip_depth = 0
        self._parts: list[str] = []

    def handle_starttag(self, tag: str, attrs: Any) -> None:
        lowered = tag.lower()
        if lowered in self.SKIP_TAGS:
            self._skip_depth += 1
            return
        if self._skip_depth == 0 and lowered in self.BLOCK_TAGS:
            self._parts.append("\n")

    def handle_endtag(self, tag: str) -> None:
        lowered = tag.lower()
        if lowered in self.SKIP_TAGS:
            if self._skip_depth > 0:
                self._skip_depth -= 1
            return
        if self._skip_depth == 0 and lowered in self.BLOCK_TAGS:
            self._parts.append("\n")

    def handle_data(self, data: str) -> None:
        if self._skip_depth == 0:
            self._parts.append(data)

    def text(self) -> str:
        return "".join(self._parts)


def html_to_text(html: str) -> str:
    parser = _VisibleTextParser()
    try:
        parser.feed(html)
        parser.close()
    except Exception:
        return ""
    lines = [" ".join(line.split()) for line in parser.text().splitlines()]
    return "\n".join(line for line in lines if line)


@dataclass(frozen=True)
class FetchedWebContent:
    text: str
    extraction_method: str
    note: str | None = None


def _clean_plain_text(raw: str) -> str:
    lines = [" ".join(line.split()) for line in raw.replace("\r\n", "\n").splitlines()]
    return "\n".join(line for line in lines if line)


def _fallback(
    snippet: str, note: str, *, max_chars: int
) -> FetchedWebContent:
    cleaned = snippet[:max_chars].strip()
    if cleaned:
        return FetchedWebContent(
            text=cleaned, extraction_method="web_snippet", note=note
        )
    return FetchedWebContent(
        text="",
        extraction_method="web_snippet",
        note=(
            "No readable page content could be extracted and the search result "
            "snippet was empty."
        ),
    )


def fetch_readable_content(
    url: str,
    fallback_text: str,
    *,
    settings: Settings | None = None,
    transport: httpx2.BaseTransport | None = None,
) -> FetchedWebContent:
    """Fetch readable text for a user-selected web result, falling back to its snippet."""
    settings = settings or get_settings()
    snippet = " ".join((fallback_text or "").split())
    max_chars = settings.web_save_max_chars
    headers = {
        "User-Agent": "IntelliSearchAI/0.1 (local research assistant)",
        "Accept": "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5",
    }
    try:
        with httpx2.Client(
            timeout=httpx2.Timeout(settings.web_fetch_timeout_seconds),
            follow_redirects=True,
            transport=transport,
            headers=headers,
        ) as client:
            with client.stream("GET", url) as response:
                if response.status_code >= 400:
                    return _fallback(
                        snippet,
                        f"The page returned HTTP {response.status_code}; used the search result snippet instead.",
                        max_chars=max_chars,
                    )
                content_type = (
                    response.headers.get("content-type", "")
                    .split(";")[0]
                    .strip()
                    .lower()
                )
                if content_type not in READABLE_CONTENT_TYPES:
                    return _fallback(
                        snippet,
                        f"The page content type ({content_type or 'unknown'}) is not readable text; used the search result snippet instead.",
                        max_chars=max_chars,
                    )
                max_bytes = settings.web_fetch_max_bytes
                collected: list[bytes] = []
                total = 0
                for part in response.iter_bytes():
                    if not part:
                        continue
                    remaining = max_bytes - total
                    if remaining <= 0:
                        break
                    collected.append(part[:remaining])
                    total += min(len(part), remaining)
                    if len(part) > remaining:
                        break
                raw = b"".join(collected)
                charset = getattr(response, "encoding", None) or "utf-8"
    except (httpx2.TimeoutException, httpx2.HTTPError) as exc:
        logger.info("Could not fetch web page %s: %s", url, exc)
        return _fallback(
            snippet,
            "Could not fetch the full page; used the search result snippet instead.",
            max_chars=max_chars,
        )

    try:
        decoded = raw.decode(charset, errors="ignore")
    except LookupError:
        decoded = raw.decode("utf-8", errors="ignore")
    if content_type in ("text/plain", "text/markdown"):
        cleaned = _clean_plain_text(decoded)
    else:
        cleaned = html_to_text(decoded)
    cleaned = cleaned[:max_chars].strip()
    if len(cleaned) >= MIN_READABLE_CHARS:
        return FetchedWebContent(
            text=cleaned, extraction_method="web_page", note=None
        )
    return _fallback(
        snippet,
        "The page did not contain enough readable text; used the search result snippet instead.",
        max_chars=max_chars,
    )
