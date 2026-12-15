from abc import ABC, abstractmethod
from collections.abc import AsyncIterator
from dataclasses import dataclass
from typing import Literal

LLMProviderName = Literal["openai", "openai-compatible", "ollama"]


class LLMError(Exception):
    """Base class for errors raised by the LLM layer."""


class LLMConfigurationError(LLMError):
    """The selected provider is missing required server-side configuration."""


class LLMProviderError(LLMError):
    """The upstream LLM provider failed or returned an invalid response."""


@dataclass(frozen=True)
class LLMMessage:
    role: Literal["system", "user", "assistant"]
    content: str


class LLMClient(ABC):
    @abstractmethod
    def stream_chat(
        self, messages: list[LLMMessage], *, model: str
    ) -> AsyncIterator[str]:
        """Yield content deltas for the assistant response."""
        raise NotImplementedError

    async def ensure_ready(self, model: str) -> None:
        """Optional preflight check run before generation starts."""
        return None
