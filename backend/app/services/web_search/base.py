from abc import ABC, abstractmethod
from dataclasses import dataclass


class SearchError(Exception):
    """Base class for errors raised by the web search layer."""


class SearchConfigurationError(SearchError):
    """The web search provider is missing required server-side configuration."""


class SearchProviderError(SearchError):
    """The upstream search provider failed or returned an invalid response."""


@dataclass(frozen=True)
class SearchResult:
    title: str
    url: str
    content: str
    published_date: str | None = None


class SearchClient(ABC):
    @abstractmethod
    def search(self, query: str, *, max_results: int) -> list[SearchResult]:
        """Return web results for the query."""
        raise NotImplementedError
