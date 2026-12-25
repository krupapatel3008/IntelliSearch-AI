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

    async def generate_json(
        self,
        messages: list[LLMMessage],
        *,
        model: str,
        format_schema: dict | None = None,
        temperature: float = 0.0,
        num_predict: int = 1500,
    ) -> str:
        """Generate a bounded, non-streaming JSON response."""
        raise LLMProviderError(
            "This LLM provider does not support structured generation."
        )
