import json
import logging
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from typing import Literal

import httpx2

from app.services.llm.base import LLMClient, LLMMessage, LLMProviderError

logger = logging.getLogger(__name__)

HEALTH_CHECK_TIMEOUT_SECONDS = 20.0
OllamaHealthStatus = Literal[
    "connected", "model_missing", "server_unreachable", "error"
]


@dataclass(frozen=True)
class OllamaHealth:
    status: OllamaHealthStatus
    reachable: bool
    model_available: bool
    can_generate: bool
    model: str
    message: str
    available_models: list[str] = field(default_factory=list)


class OllamaProvider(LLMClient):
    """Streams chat responses from a local Ollama server's /api/chat endpoint."""

    def __init__(
        self,
        *,
        base_url: str,
        timeout: float = 60.0,
        temperature: float = 0.7,
        transport: httpx2.AsyncBaseTransport | None = None,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout
        self.temperature = temperature
        self.transport = transport

    async def list_models(self) -> list[str]:
        url = f"{self.base_url}/api/tags"
        try:
            async with httpx2.AsyncClient(
                timeout=httpx2.Timeout(self.timeout), transport=self.transport
            ) as client:
                response = await client.get(url)
        except httpx2.TimeoutException as exc:
            raise LLMProviderError(
                f"Ollama at {self.base_url} did not respond in time. Make sure the "
                "Ollama server is running (ollama serve)."
            ) from exc
        except httpx2.TransportError as exc:
            raise LLMProviderError(self._connection_error_message()) from exc

        if response.status_code >= 400:
            raise LLMProviderError(
                self._format_error(response.status_code, response.content)
            )
        try:
            data = response.json()
        except ValueError as exc:
            raise LLMProviderError(
                "Ollama returned an unexpected response to the model list request."
            ) from exc

        raw_models = data.get("models") if isinstance(data, dict) else None
        if not isinstance(raw_models, list):
            return []
        names: list[str] = []
        for item in raw_models:
            if not isinstance(item, dict):
                continue
            name = item.get("name") or item.get("model")
            if isinstance(name, str) and name and name not in names:
                names.append(name)
        return names

    async def ensure_ready(self, model: str) -> None:
        available = await self.list_models()
        if not self._model_available(model, available):
            raise LLMProviderError(self._model_missing_message(model))

    @staticmethod
    def _model_missing_message(model: str) -> str:
        return (
            f"Ollama is running, but the model '{model}' is not installed. "
            f"Run 'ollama pull {model}' in a terminal, then try again."
        )

    async def check_health(self, model: str | None = None) -> OllamaHealth:
        target = (model or "").strip()
        try:
            available = await self.list_models()
        except LLMProviderError as exc:
            message = str(exc)
            unreachable = (
                "Could not reach Ollama" in message
                or "did not respond in time" in message
            )
            return OllamaHealth(
                status="server_unreachable" if unreachable else "error",
                reachable=False,
                model_available=False,
                can_generate=False,
                model=target,
                message=message,
            )

        if not target:
            return OllamaHealth(
                status="error",
                reachable=True,
                model_available=False,
                can_generate=False,
                model=target,
                message=(
                    "No Ollama model is configured. Set OLLAMA_MODEL in backend/.env "
                    "or enter a model name in Settings."
                ),
                available_models=available,
            )

        if not self._model_available(target, available):
            return OllamaHealth(
                status="model_missing",
                reachable=True,
                model_available=False,
                can_generate=False,
                model=target,
                message=(
                    f"Ollama is running, but the model '{target}' is not installed. "
                    f"Run 'ollama pull {target}' in a terminal, then test again."
                ),
                available_models=available,
            )

        try:
            await self._send_test_prompt(target)
        except LLMProviderError as exc:
            return OllamaHealth(
                status="error",
                reachable=True,
                model_available=True,
                can_generate=False,
                model=target,
                message=(
                    "Ollama is running and the model is installed, but a test "
                    f"request failed. {exc}"
                ),
                available_models=available,
            )

        return OllamaHealth(
            status="connected",
            reachable=True,
            model_available=True,
            can_generate=True,
            model=target,
            message=(
                f"Connected to Ollama. Model '{target}' is installed and ready "
                "for local answers."
            ),
            available_models=available,
        )

    async def _send_test_prompt(self, model: str) -> None:
        url = f"{self.base_url}/api/chat"
        payload = {
            "model": model,
            "messages": [{"role": "user", "content": "Reply with OK."}],
            "stream": False,
            "options": {"temperature": 0, "num_predict": 4},
        }
        timeout = min(self.timeout, HEALTH_CHECK_TIMEOUT_SECONDS)
        try:
            async with httpx2.AsyncClient(
                timeout=httpx2.Timeout(timeout), transport=self.transport
            ) as client:
                response = await client.post(url, json=payload)
        except httpx2.TimeoutException as exc:
            raise LLMProviderError(
                "Ollama did not answer a test prompt in time. The model may still "
                "be loading; please try again."
            ) from exc
        except httpx2.TransportError as exc:
            raise LLMProviderError(self._connection_error_message()) from exc

        if response.status_code >= 400:
            raise LLMProviderError(
                self._format_error(response.status_code, response.content, model)
            )
        try:
            data = response.json()
        except ValueError as exc:
            raise LLMProviderError(
                "Ollama returned an unexpected response to a test prompt."
            ) from exc
        if isinstance(data, dict) and data.get("error"):
            raise LLMProviderError(
                f"Ollama returned an error: {self._clean(data['error'])}"
            )
        message = data.get("message") if isinstance(data, dict) else None
        content = message.get("content") if isinstance(message, dict) else None
        if not isinstance(content, str):
            raise LLMProviderError(
                "Ollama replied without any message content. Check the selected "
                "model and try again."
            )

    @staticmethod
    def _model_available(requested: str, available: list[str]) -> bool:
        def normalize(name: str) -> str:
            return name if ":" in name else f"{name}:latest"

        wanted = normalize(requested)
        return any(normalize(name) == wanted for name in available)

    async def stream_chat(
        self, messages: list[LLMMessage], *, model: str
    ) -> AsyncIterator[str]:
        url = f"{self.base_url}/api/chat"
        payload = {
            "model": model,
            "messages": [
                {"role": message.role, "content": message.content}
                for message in messages
            ],
            "stream": True,
            "options": {"temperature": self.temperature},
        }

        try:
            async with httpx2.AsyncClient(
                timeout=httpx2.Timeout(self.timeout), transport=self.transport
            ) as client:
                async with client.stream("POST", url, json=payload) as response:
                    if response.status_code >= 400:
                        body = await response.aread()
                        raise LLMProviderError(
                            self._format_error(response.status_code, body, model)
                        )
                    async for line in response.aiter_lines():
                        cleaned = line.strip()
                        if not cleaned:
                            continue
                        try:
                            event = json.loads(cleaned)
                        except json.JSONDecodeError:
                            logger.debug("Skipping malformed line from Ollama")
                            continue
                        if not isinstance(event, dict):
                            continue
                        if event.get("error"):
                            raise LLMProviderError(
                                f"Ollama returned an error: {self._clean(event['error'])}"
                            )
                        message = event.get("message")
                        if isinstance(message, dict):
                            content = message.get("content")
                            if isinstance(content, str) and content:
                                yield content
                        if event.get("done"):
                            break
        except LLMProviderError:
            raise
        except httpx2.TimeoutException as exc:
            raise LLMProviderError(
                "Ollama timed out while generating an answer. The model may still "
                "be loading or the prompt may be too long; please try again."
            ) from exc
        except httpx2.TransportError as exc:
            raise LLMProviderError(self._connection_error_message()) from exc

    async def generate_json(
        self,
        messages: list[LLMMessage],
        *,
        model: str,
        format_schema: dict | None = None,
        temperature: float = 0.0,
        num_predict: int = 1500,
    ) -> str:
        """Generate one bounded JSON response without streaming."""
        url = f"{self.base_url}/api/chat"
        payload: dict = {
            "model": model,
            "messages": [
                {"role": message.role, "content": message.content}
                for message in messages
            ],
            "stream": False,
            "options": {
                "temperature": temperature,
                "num_predict": num_predict,
                "num_ctx": 4096,
            },
        }
        if format_schema is not None:
            payload["format"] = format_schema

        try:
            async with httpx2.AsyncClient(
                timeout=httpx2.Timeout(self.timeout), transport=self.transport
            ) as client:
                response = await client.post(url, json=payload)
        except httpx2.TimeoutException as exc:
            raise LLMProviderError(
                "Ollama timed out while generating structured graph data."
            ) from exc
        except httpx2.TransportError as exc:
            raise LLMProviderError(self._connection_error_message()) from exc

        if response.status_code >= 400:
            raise LLMProviderError(
                self._format_error(response.status_code, response.content, model)
            )
        try:
            data = response.json()
        except ValueError as exc:
            raise LLMProviderError(
                "Ollama returned malformed structured graph output."
            ) from exc
        if isinstance(data, dict) and data.get("error"):
            raise LLMProviderError(
                f"Ollama returned an error: {self._clean(data['error'])}"
            )
        message = data.get("message") if isinstance(data, dict) else None
        content = message.get("content") if isinstance(message, dict) else None
        if not isinstance(content, str) or not content.strip():
            raise LLMProviderError(
                "Ollama returned an empty structured graph response."
            )
        return content

    def _connection_error_message(self) -> str:
        return (
            f"Could not reach Ollama at {self.base_url}. Make sure Ollama is "
            "installed (brew install ollama) and running (ollama serve), then "
            "try again."
        )

    @staticmethod
    def _extract_error(body: bytes) -> str:
        try:
            data = json.loads(body.decode("utf-8", errors="replace"))
        except json.JSONDecodeError:
            return ""
        if isinstance(data, dict) and data.get("error"):
            return str(data["error"])
        return ""

    def _format_error(
        self, status_code: int, body: bytes, model: str | None = None
    ) -> str:
        detail = self._clean(self._extract_error(body))
        if status_code == 404:
            if model:
                hint = (
                    f"Ollama could not find the model '{model}' or endpoint. "
                    f"Pull the model first with: ollama pull {model}. If it is "
                    "already installed, make sure Ollama is running (ollama serve)."
                )
            else:
                hint = (
                    "Ollama could not find the model or endpoint. Make sure Ollama "
                    "is running and pull the model first (for example: ollama pull llama3.2)."
                )
        else:
            hint = "Check that Ollama is running and the selected model is installed."
        message = f"Ollama returned an error (HTTP {status_code}). {hint}"
        if detail:
            message = f"{message} Details: {detail}"
        return message

    @staticmethod
    def _clean(value: object) -> str:
        return " ".join(str(value).split())[:300]
