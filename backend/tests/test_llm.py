import asyncio
import json
from types import SimpleNamespace

import httpx2
import pytest

from app.core.config import Settings
from app.services.llm.base import (
    LLMConfigurationError,
    LLMMessage,
    LLMProviderError,
)
from app.services.llm.ollama_provider import OllamaHealth, OllamaProvider
from app.services.llm.openai_provider import OpenAICompatibleProvider
from app.services.llm.prompts import SYSTEM_PROMPT, build_chat_messages
from app.services.llm.service import resolve_llm


def make_settings(**overrides) -> Settings:
    defaults = {
        "openai_api_key": "",
        "openai_base_url": "https://api.openai.com/v1",
        "openai_model": "gpt-4o-mini",
        "openai_compatible_api_key": "",
        "openai_compatible_base_url": "",
        "openai_compatible_model": "",
        "ollama_base_url": "http://127.0.0.1:11434",
        "ollama_model": "llama3.2",
        "llm_temperature": 0.7,
        "llm_request_timeout": 60.0,
        "llm_max_history_messages": 20,
    }
    defaults.update(overrides)
    return Settings(**defaults)


def collect(provider, messages, model) -> list[str]:
    async def run() -> list[str]:
        return [chunk async for chunk in provider.stream_chat(messages, model=model)]

    return asyncio.run(run())


def sample_messages() -> list[LLMMessage]:
    return [
        LLMMessage(role="system", content="Be helpful"),
        LLMMessage(role="user", content="Hi"),
    ]


class TestResolveLLM:
    def test_openai_requires_api_key(self):
        with pytest.raises(LLMConfigurationError, match="OPENAI_API_KEY"):
            resolve_llm("openai", None, make_settings())

    def test_openai_resolves_default_and_requested_model(self):
        settings = make_settings(openai_api_key="sk-test")
        resolved = resolve_llm("openai", None, settings)
        assert resolved.provider == "openai"
        assert resolved.model == "gpt-4o-mini"
        assert isinstance(resolved.client, OpenAICompatibleProvider)
        assert resolved.client.base_url == "https://api.openai.com/v1"

        resolved_custom = resolve_llm("openai", "  gpt-4o  ", settings)
        assert resolved_custom.model == "gpt-4o"

    def test_openai_compatible_requires_base_url(self):
        with pytest.raises(LLMConfigurationError, match="OPENAI_COMPATIBLE_BASE_URL"):
            resolve_llm("openai-compatible", "llama-3", make_settings())

    def test_openai_compatible_requires_model(self):
        settings = make_settings(
            openai_compatible_base_url="https://api.groq.com/openai/v1"
        )
        with pytest.raises(LLMConfigurationError, match="OPENAI_COMPATIBLE_MODEL"):
            resolve_llm("openai-compatible", None, settings)

    def test_openai_compatible_uses_configured_defaults(self):
        settings = make_settings(
            openai_compatible_base_url="https://api.groq.com/openai/v1",
            openai_compatible_api_key="gsk-test",
            openai_compatible_model="llama-3.3-70b-versatile",
        )
        resolved = resolve_llm("openai-compatible", None, settings)
        assert resolved.model == "llama-3.3-70b-versatile"
        assert isinstance(resolved.client, OpenAICompatibleProvider)
        assert resolved.client.api_key == "gsk-test"

    def test_rejects_invalid_base_url(self):
        settings = make_settings(
            openai_compatible_base_url="ftp://example.com",
            openai_compatible_model="some-model",
        )
        with pytest.raises(LLMConfigurationError, match="full http"):
            resolve_llm("openai-compatible", None, settings)

    def test_ollama_resolves_local_provider(self):
        resolved = resolve_llm("ollama", None, make_settings())
        assert resolved.provider == "ollama"
        assert resolved.model == "llama3.2"
        assert isinstance(resolved.client, OllamaProvider)

        custom = resolve_llm("ollama", "qwen2.5:7b", make_settings())
        assert custom.model == "qwen2.5:7b"

    def test_unsupported_provider_raises(self):
        with pytest.raises(LLMConfigurationError, match="Unsupported"):
            resolve_llm("mystery", None, make_settings())  # type: ignore[arg-type]

    def test_default_provider_is_local_ollama(self):
        resolved = resolve_llm(None, None, make_settings())
        assert resolved.provider == "ollama"
        assert resolved.model == "llama3.2"
        assert isinstance(resolved.client, OllamaProvider)

    def test_default_provider_uses_ollama_base_url_setting(self):
        settings = make_settings(
            llm_provider="ollama",
            ollama_base_url="http://localhost:11434",
            ollama_model="llama3.2",
        )
        resolved = resolve_llm(None, None, settings)
        assert resolved.provider == "ollama"
        assert resolved.client.base_url == "http://localhost:11434"


class TestOpenAICompatibleProvider:
    def test_streams_content_deltas_and_sends_request(self):
        captured: dict = {}

        def handler(request: httpx2.Request) -> httpx2.Response:
            captured["url"] = str(request.url)
            captured["auth"] = request.headers.get("authorization")
            captured["body"] = json.loads(request.content)
            body = "".join(
                [
                    "data: {\"choices\":[{\"delta\":{\"role\":\"assistant\"}}]}\n\n",
                    "data: {\"choices\":[{\"delta\":{\"content\":\"Hello\"}}]}\n\n",
                    "data: {\"choices\":[{\"delta\":{\"content\":\" world\"}}]}\n\n",
                    ": keep-alive\n\n",
                    "data: not-json\n\n",
                    "data: {\"choices\":[]}\n\n",
                    "data: {\"choices\":[{\"delta\":{\"content\":null}}]}\n\n",
                    "data: [DONE]\n\n",
                    "data: {\"choices\":[{\"delta\":{\"content\":\"after done\"}}]}\n\n",
                ]
            )
            return httpx2.Response(
                200,
                headers={"content-type": "text/event-stream"},
                content=body.encode(),
            )

        provider = OpenAICompatibleProvider(
            base_url="https://api.example.com/v1/",
            api_key="sk-secret",
            timeout=30.0,
            temperature=0.3,
            transport=httpx2.MockTransport(handler),
        )
        chunks = collect(provider, sample_messages(), "test-model")

        assert chunks == ["Hello", " world"]
        assert captured["url"] == "https://api.example.com/v1/chat/completions"
        assert captured["auth"] == "Bearer sk-secret"
        assert captured["body"]["model"] == "test-model"
        assert captured["body"]["stream"] is True
        assert captured["body"]["temperature"] == 0.3
        assert captured["body"]["messages"] == [
            {"role": "system", "content": "Be helpful"},
            {"role": "user", "content": "Hi"},
        ]

    def test_omits_authorization_when_no_api_key(self):
        captured: dict = {}

        def handler(request: httpx2.Request) -> httpx2.Response:
            captured["auth"] = request.headers.get("authorization")
            return httpx2.Response(
                200,
                headers={"content-type": "text/event-stream"},
                content=b"data: [DONE]\n\n",
            )

        provider = OpenAICompatibleProvider(
            base_url="http://localhost:1234/v1",
            transport=httpx2.MockTransport(handler),
        )
        collect(provider, sample_messages(), "local-model")
        assert captured["auth"] is None

    def test_formats_upstream_error_and_hides_api_key(self):
        def handler(request: httpx2.Request) -> httpx2.Response:
            return httpx2.Response(
                401,
                json={"error": {"message": "Incorrect API key provided: sk-secret-123"}},
            )

        provider = OpenAICompatibleProvider(
            base_url="https://api.example.com/v1",
            api_key="sk-secret-123",
            transport=httpx2.MockTransport(handler),
        )
        with pytest.raises(LLMProviderError) as excinfo:
            collect(provider, sample_messages(), "test-model")

        message = str(excinfo.value)
        assert "HTTP 401" in message
        assert "Authentication failed" in message
        assert "sk-secret-123" not in message
        assert "***" in message

    def test_maps_connection_errors(self):
        def handler(request: httpx2.Request) -> httpx2.Response:
            raise httpx2.ConnectError("connection refused", request=request)

        provider = OpenAICompatibleProvider(
            base_url="https://api.example.com/v1",
            api_key="sk-test",
            transport=httpx2.MockTransport(handler),
        )
        with pytest.raises(LLMProviderError, match="Could not reach the AI provider"):
            collect(provider, sample_messages(), "test-model")

    def test_maps_timeout_errors(self):
        def handler(request: httpx2.Request) -> httpx2.Response:
            raise httpx2.ReadTimeout("too slow", request=request)

        provider = OpenAICompatibleProvider(
            base_url="https://api.example.com/v1",
            api_key="sk-test",
            transport=httpx2.MockTransport(handler),
        )
        with pytest.raises(LLMProviderError, match="timed out"):
            collect(provider, sample_messages(), "test-model")


class TestOllamaProvider:
    def test_generate_json_posts_schema_and_returns_content(self):
        captured: dict = {}

        def handler(request: httpx2.Request) -> httpx2.Response:
            captured["body"] = json.loads(request.content)
            return httpx2.Response(
                200,
                json={
                    "model": "llama3.2",
                    "message": {
                        "role": "assistant",
                        "content": '{"entities":[],"relationships":[]}',
                    },
                    "done": True,
                },
            )

        provider = OllamaProvider(
            base_url="http://127.0.0.1:11434",
            transport=httpx2.MockTransport(handler),
        )

        async def run() -> str:
            return await provider.generate_json(
                sample_messages(),
                model="llama3.2",
                format_schema={"type": "object"},
                temperature=0,
                num_predict=500,
            )

        content = asyncio.run(run())
        assert content == '{"entities":[],"relationships":[]}'
        assert captured["body"]["stream"] is False
        assert captured["body"]["format"] == {"type": "object"}
        assert captured["body"]["options"]["temperature"] == 0
        assert captured["body"]["options"]["num_predict"] == 500
        assert captured["body"]["options"]["num_ctx"] == 4096

    def test_generate_json_maps_http_timeout(self):
        def handler(request: httpx2.Request) -> httpx2.Response:
            raise httpx2.ReadTimeout("too slow", request=request)

        provider = OllamaProvider(
            base_url="http://127.0.0.1:11434",
            transport=httpx2.MockTransport(handler),
        )

        async def run() -> str:
            return await provider.generate_json(
                sample_messages(),
                model="llama3.2",
            )

        with pytest.raises(LLMProviderError, match="timed out"):
            asyncio.run(run())

    def test_generate_json_rejects_empty_response_body(self):
        def handler(request: httpx2.Request) -> httpx2.Response:
            return httpx2.Response(200, content=b"")

        provider = OllamaProvider(
            base_url="http://127.0.0.1:11434",
            transport=httpx2.MockTransport(handler),
        )

        async def run() -> str:
            return await provider.generate_json(
                sample_messages(),
                model="llama3.2",
            )

        with pytest.raises(LLMProviderError, match="malformed structured"):
            asyncio.run(run())

    def test_generate_json_rejects_missing_message_content(self):
        def handler(request: httpx2.Request) -> httpx2.Response:
            return httpx2.Response(
                200,
                json={"model": "llama3.2", "done": True},
            )

        provider = OllamaProvider(
            base_url="http://127.0.0.1:11434",
            transport=httpx2.MockTransport(handler),
        )

        async def run() -> str:
            return await provider.generate_json(
                sample_messages(),
                model="llama3.2",
            )

        with pytest.raises(LLMProviderError, match="empty structured"):
            asyncio.run(run())

    def test_generate_json_rejects_invalid_json_http_body(self):
        def handler(request: httpx2.Request) -> httpx2.Response:
            return httpx2.Response(
                200,
                content=b"{not-json",
                headers={"content-type": "application/json"},
            )

        provider = OllamaProvider(
            base_url="http://127.0.0.1:11434",
            transport=httpx2.MockTransport(handler),
        )

        async def run() -> str:
            return await provider.generate_json(
                sample_messages(),
                model="llama3.2",
            )

        with pytest.raises(LLMProviderError, match="malformed structured"):
            asyncio.run(run())

    def test_streams_ndjson_chunks(self):
        captured: dict = {}

        def handler(request: httpx2.Request) -> httpx2.Response:
            captured["url"] = str(request.url)
            captured["body"] = json.loads(request.content)
            lines = [
                {"message": {"role": "assistant", "content": "Hi"}, "done": False},
                {"message": {"role": "assistant", "content": " there"}, "done": False},
                {"message": {"role": "assistant", "content": ""}, "done": True},
            ]
            content = "\n".join(json.dumps(line) for line in lines) + "\n"
            return httpx2.Response(200, content=content.encode())

        provider = OllamaProvider(
            base_url="http://127.0.0.1:11434/",
            timeout=30.0,
            temperature=0.2,
            transport=httpx2.MockTransport(handler),
        )
        chunks = collect(provider, sample_messages(), "llama3.2")

        assert chunks == ["Hi", " there"]
        assert captured["url"] == "http://127.0.0.1:11434/api/chat"
        assert captured["body"]["model"] == "llama3.2"
        assert captured["body"]["stream"] is True
        assert captured["body"]["options"] == {"temperature": 0.2}
        assert captured["body"]["messages"] == [
            {"role": "system", "content": "Be helpful"},
            {"role": "user", "content": "Hi"},
        ]

    def test_reports_missing_model(self):
        def handler(request: httpx2.Request) -> httpx2.Response:
            return httpx2.Response(
                404, json={"error": "model 'llama3.2' not found, try pulling it first"}
            )

        provider = OllamaProvider(
            base_url="http://127.0.0.1:11434",
            transport=httpx2.MockTransport(handler),
        )
        with pytest.raises(LLMProviderError) as excinfo:
            collect(provider, sample_messages(), "llama3.2")

        message = str(excinfo.value)
        assert "HTTP 404" in message
        assert "ollama pull" in message
        assert "not found" in message

    def test_reports_error_line_in_stream(self):
        def handler(request: httpx2.Request) -> httpx2.Response:
            return httpx2.Response(200, content=b'{"error":"runtime exploded"}\n')

        provider = OllamaProvider(
            base_url="http://127.0.0.1:11434",
            transport=httpx2.MockTransport(handler),
        )
        with pytest.raises(LLMProviderError, match="runtime exploded"):
            collect(provider, sample_messages(), "llama3.2")

    def test_maps_connection_errors(self):
        def handler(request: httpx2.Request) -> httpx2.Response:
            raise httpx2.ConnectError("connection refused", request=request)

        provider = OllamaProvider(
            base_url="http://127.0.0.1:11434",
            transport=httpx2.MockTransport(handler),
        )
        with pytest.raises(LLMProviderError) as excinfo:
            collect(provider, sample_messages(), "llama3.2")
        message = str(excinfo.value)
        assert "Could not reach Ollama" in message
        assert "ollama serve" in message
        assert "brew install ollama" in message

    def test_maps_timeout_errors(self):
        def handler(request: httpx2.Request) -> httpx2.Response:
            raise httpx2.ReadTimeout("too slow", request=request)

        provider = OllamaProvider(
            base_url="http://127.0.0.1:11434",
            transport=httpx2.MockTransport(handler),
        )
        with pytest.raises(LLMProviderError, match="timed out"):
            collect(provider, sample_messages(), "llama3.2")

    def test_missing_model_error_mentions_model_pull_command(self):
        def handler(request: httpx2.Request) -> httpx2.Response:
            return httpx2.Response(
                404, json={"error": "model 'llama3.2' not found"}
            )

        provider = OllamaProvider(
            base_url="http://127.0.0.1:11434",
            transport=httpx2.MockTransport(handler),
        )
        with pytest.raises(LLMProviderError) as excinfo:
            collect(provider, sample_messages(), "llama3.2")
        message = str(excinfo.value)
        assert "llama3.2" in message
        assert "ollama pull llama3.2" in message


class TestOllamaManagement:
    def test_list_models_parses_tags(self):
        captured: dict = {}

        def handler(request: httpx2.Request) -> httpx2.Response:
            captured["url"] = str(request.url)
            captured["method"] = request.method
            return httpx2.Response(
                200,
                json={
                    "models": [
                        {"name": "llama3.2:latest"},
                        {"model": "qwen2.5:7b"},
                        {"name": "llama3.2:latest"},
                        {},
                    ]
                },
            )

        provider = OllamaProvider(
            base_url="http://127.0.0.1:11434/",
            transport=httpx2.MockTransport(handler),
        )
        models = asyncio.run(provider.list_models())
        assert models == ["llama3.2:latest", "qwen2.5:7b"]
        assert captured["url"] == "http://127.0.0.1:11434/api/tags"
        assert captured["method"] == "GET"

    def test_list_models_maps_connection_error(self):
        def handler(request: httpx2.Request) -> httpx2.Response:
            raise httpx2.ConnectError("connection refused", request=request)

        provider = OllamaProvider(
            base_url="http://127.0.0.1:11434",
            transport=httpx2.MockTransport(handler),
        )
        with pytest.raises(LLMProviderError, match="Could not reach Ollama"):
            asyncio.run(provider.list_models())

    def test_list_models_maps_timeout(self):
        def handler(request: httpx2.Request) -> httpx2.Response:
            raise httpx2.ReadTimeout("too slow", request=request)

        provider = OllamaProvider(
            base_url="http://127.0.0.1:11434",
            transport=httpx2.MockTransport(handler),
        )
        with pytest.raises(LLMProviderError, match="did not respond in time"):
            asyncio.run(provider.list_models())

    def test_health_connected_after_successful_test_prompt(self):
        calls: list[tuple[str, dict | None]] = []

        def handler(request: httpx2.Request) -> httpx2.Response:
            body = json.loads(request.content) if request.content else None
            calls.append((str(request.url), body))
            if str(request.url).endswith("/api/tags"):
                return httpx2.Response(
                    200, json={"models": [{"name": "llama3.2:latest"}]}
                )
            return httpx2.Response(
                200,
                json={
                    "model": "llama3.2",
                    "message": {"role": "assistant", "content": "OK"},
                    "done": True,
                },
            )

        provider = OllamaProvider(
            base_url="http://127.0.0.1:11434",
            transport=httpx2.MockTransport(handler),
        )
        health = asyncio.run(provider.check_health("llama3.2"))

        assert health == OllamaHealth(
            status="connected",
            reachable=True,
            model_available=True,
            can_generate=True,
            model="llama3.2",
            message="Connected to Ollama. Model 'llama3.2' is installed and ready for local answers.",
            available_models=["llama3.2:latest"],
        )
        assert calls[0][0] == "http://127.0.0.1:11434/api/tags"
        assert calls[1][0] == "http://127.0.0.1:11434/api/chat"
        chat_body = calls[1][1]
        assert chat_body is not None
        assert chat_body["model"] == "llama3.2"
        assert chat_body["stream"] is False
        assert chat_body["options"]["num_predict"] == 4

    def test_health_reports_missing_model(self):
        def handler(request: httpx2.Request) -> httpx2.Response:
            return httpx2.Response(
                200, json={"models": [{"name": "qwen2.5:7b"}]}
            )

        provider = OllamaProvider(
            base_url="http://127.0.0.1:11434",
            transport=httpx2.MockTransport(handler),
        )
        health = asyncio.run(provider.check_health("llama3.2"))

        assert health.status == "model_missing"
        assert health.reachable is True
        assert health.model_available is False
        assert health.can_generate is False
        assert "ollama pull llama3.2" in health.message
        assert health.available_models == ["qwen2.5:7b"]

    def test_health_reports_unreachable_server(self):
        def handler(request: httpx2.Request) -> httpx2.Response:
            raise httpx2.ConnectError("connection refused", request=request)

        provider = OllamaProvider(
            base_url="http://127.0.0.1:11434",
            transport=httpx2.MockTransport(handler),
        )
        health = asyncio.run(provider.check_health("llama3.2"))

        assert health.status == "server_unreachable"
        assert health.reachable is False
        assert health.model_available is False
        assert "ollama serve" in health.message

    def test_health_reports_test_prompt_failure(self):
        def handler(request: httpx2.Request) -> httpx2.Response:
            if str(request.url).endswith("/api/tags"):
                return httpx2.Response(
                    200, json={"models": [{"name": "llama3.2:latest"}]}
                )
            return httpx2.Response(500, json={"error": "generation failed"})

        provider = OllamaProvider(
            base_url="http://127.0.0.1:11434",
            transport=httpx2.MockTransport(handler),
        )
        health = asyncio.run(provider.check_health("llama3.2"))

        assert health.status == "error"
        assert health.reachable is True
        assert health.model_available is True
        assert health.can_generate is False
        assert "test request failed" in health.message
        assert "HTTP 500" in health.message

    def test_health_reports_test_prompt_timeout(self):
        def handler(request: httpx2.Request) -> httpx2.Response:
            if str(request.url).endswith("/api/tags"):
                return httpx2.Response(
                    200, json={"models": [{"name": "llama3.2:latest"}]}
                )
            raise httpx2.ReadTimeout("too slow", request=request)

        provider = OllamaProvider(
            base_url="http://127.0.0.1:11434",
            transport=httpx2.MockTransport(handler),
        )
        health = asyncio.run(provider.check_health("llama3.2"))

        assert health.status == "error"
        assert health.model_available is True
        assert health.can_generate is False
        assert "did not answer a test prompt in time" in health.message

    def test_ensure_ready_accepts_installed_model(self):
        def handler(request: httpx2.Request) -> httpx2.Response:
            return httpx2.Response(
                200, json={"models": [{"name": "llama3.2:latest"}]}
            )

        provider = OllamaProvider(
            base_url="http://127.0.0.1:11434",
            transport=httpx2.MockTransport(handler),
        )
        asyncio.run(provider.ensure_ready("llama3.2"))

    def test_ensure_ready_rejects_missing_model_with_pull_hint(self):
        def handler(request: httpx2.Request) -> httpx2.Response:
            return httpx2.Response(200, json={"models": [{"name": "qwen2.5:7b"}]})

        provider = OllamaProvider(
            base_url="http://127.0.0.1:11434",
            transport=httpx2.MockTransport(handler),
        )
        with pytest.raises(LLMProviderError) as excinfo:
            asyncio.run(provider.ensure_ready("llama3.2"))
        message = str(excinfo.value)
        assert "not installed" in message
        assert "ollama pull llama3.2" in message

    def test_ensure_ready_reports_unreachable_server(self):
        def handler(request: httpx2.Request) -> httpx2.Response:
            raise httpx2.ConnectError("connection refused", request=request)

        provider = OllamaProvider(
            base_url="http://127.0.0.1:11434",
            transport=httpx2.MockTransport(handler),
        )
        with pytest.raises(LLMProviderError, match="Could not reach Ollama"):
            asyncio.run(provider.ensure_ready("llama3.2"))


class TestBuildChatMessages:
    def test_prepends_system_prompt(self):
        history = [SimpleNamespace(role="user", content="Hello")]
        messages = build_chat_messages(history, max_history=20)
        assert messages[0] == LLMMessage(role="system", content=SYSTEM_PROMPT)
        assert messages[1] == LLMMessage(role="user", content="Hello")

    def test_truncates_history_and_starts_with_user(self):
        history = [
            SimpleNamespace(role="user", content="u1"),
            SimpleNamespace(role="assistant", content="a1"),
            SimpleNamespace(role="user", content="u2"),
            SimpleNamespace(role="assistant", content="a2"),
        ]
        messages = build_chat_messages(history, max_history=3)
        assert [m.role for m in messages] == ["system", "user", "assistant"]
        assert [m.content for m in messages[1:]] == ["u2", "a2"]

        only_assistant = build_chat_messages(history, max_history=1)
        assert [m.role for m in only_assistant] == ["system"]

    def test_skips_blank_and_unknown_roles(self):
        history = [
            SimpleNamespace(role="user", content="   "),
            SimpleNamespace(role="tool", content="ignore me"),
            SimpleNamespace(role="user", content=" real question "),
        ]
        messages = build_chat_messages(history, max_history=20)
        assert [m.role for m in messages] == ["system", "user"]
        assert messages[1].content == "real question"
