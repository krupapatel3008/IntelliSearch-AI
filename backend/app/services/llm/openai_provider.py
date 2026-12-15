import json
import logging
from collections.abc import AsyncIterator

import httpx2

from app.services.llm.base import LLMClient, LLMMessage, LLMProviderError

logger = logging.getLogger(__name__)

STATUS_HINTS: dict[int, str] = {
    401: "Authentication failed. Check the API key configured in backend/.env.",
    403: "Authentication failed. Check the API key configured in backend/.env.",
    404: "Model or endpoint not found. Check the model name and base URL.",
    429: "The AI provider rate-limited the request. Please wait and try again.",
}


class OpenAICompatibleProvider(LLMClient):
    """Streams chat completions from any OpenAI-compatible /chat/completions API."""

    def __init__(
        self,
        *,
        base_url: str,
        api_key: str = "",
        timeout: float = 60.0,
        temperature: float = 0.7,
        transport: httpx2.AsyncBaseTransport | None = None,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.timeout = timeout
        self.temperature = temperature
        self.transport = transport

    async def stream_chat(
        self, messages: list[LLMMessage], *, model: str
    ) -> AsyncIterator[str]:
        url = f"{self.base_url}/chat/completions"
        headers = {"Accept": "text/event-stream", "Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        payload = {
            "model": model,
            "messages": [
                {"role": message.role, "content": message.content}
                for message in messages
            ],
            "stream": True,
            "temperature": self.temperature,
        }

        try:
            async with httpx2.AsyncClient(
                timeout=httpx2.Timeout(self.timeout), transport=self.transport
            ) as client:
                async with client.stream(
                    "POST", url, headers=headers, json=payload
                ) as response:
                    if response.status_code >= 400:
                        body = await response.aread()
                        raise LLMProviderError(
                            self._format_error(response.status_code, body)
                        )
                    async for line in response.aiter_lines():
                        cleaned = line.strip()
                        if not cleaned or not cleaned.startswith("data:"):
                            continue
                        data = cleaned[5:].strip()
                        if data == "[DONE]":
                            break
                        content = self._parse_chunk(data)
                        if content:
                            yield content
        except LLMProviderError:
            raise
        except httpx2.TimeoutException as exc:
            raise LLMProviderError(
                "The AI provider timed out. Please try again."
            ) from exc
        except httpx2.TransportError as exc:
            raise LLMProviderError(
                "Could not reach the AI provider. Check your network connection "
                "or that the service is running."
            ) from exc

    @staticmethod
    def _parse_chunk(data: str) -> str | None:
        try:
            event = json.loads(data)
        except json.JSONDecodeError:
            logger.debug("Skipping malformed SSE line from LLM provider")
            return None
        if not isinstance(event, dict):
            return None
        choices = event.get("choices")
        if not isinstance(choices, list) or not choices:
            return None
        first = choices[0]
        if not isinstance(first, dict):
            return None
        delta = first.get("delta")
        if not isinstance(delta, dict):
            return None
        content = delta.get("content")
        return content if isinstance(content, str) and content else None

    def _format_error(self, status_code: int, body: bytes) -> str:
        detail = self._extract_detail(body)
        hint = STATUS_HINTS.get(status_code, "")
        message = f"The AI provider returned an error (HTTP {status_code})."
        if hint:
            message = f"{message} {hint}"
        if detail:
            message = f"{message} Details: {detail}"
        if self.api_key:
            message = message.replace(self.api_key, "***")
        return message

    @staticmethod
    def _extract_detail(body: bytes) -> str:
        try:
            data = json.loads(body.decode("utf-8", errors="replace"))
        except json.JSONDecodeError:
            return ""
        if not isinstance(data, dict):
            return ""
        error = data.get("error")
        detail = ""
        if isinstance(error, dict):
            detail = str(error.get("message") or error.get("code") or "")
        elif isinstance(error, str):
            detail = error
        elif "detail" in data:
            detail = str(data["detail"])
        elif "message" in data:
            detail = str(data["message"])
        return " ".join(detail.split())[:300]
