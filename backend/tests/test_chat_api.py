import json
from collections.abc import AsyncIterator

from app.services.llm import service as llm_service
from app.services.llm.base import (
    LLMClient,
    LLMConfigurationError,
    LLMMessage,
    LLMProviderError,
)
from app.services.llm.service import ResolvedLLM


class FakeLLMClient(LLMClient):
    def __init__(
        self,
        chunks=("Hello", " world"),
        error: Exception | None = None,
        ready_error: Exception | None = None,
    ):
        self.chunks = list(chunks)
        self.error = error
        self.ready_error = ready_error
        self.calls: list[dict] = []
        self.preflight_models: list[str] = []

    async def ensure_ready(self, model: str) -> None:
        self.preflight_models.append(model)
        if self.ready_error is not None:
            raise self.ready_error

    async def stream_chat(
        self, messages: list[LLMMessage], *, model: str
    ) -> AsyncIterator[str]:
        self.calls.append({"messages": messages, "model": model})
        if self.error is not None:
            raise self.error
        for chunk in self.chunks:
            yield chunk


def use_fake_llm(
    monkeypatch, fake_client: FakeLLMClient, provider: str = "openai"
) -> dict:
    captured: dict = {}

    def fake_resolve_llm(provider_name, model=None, settings=None):
        captured["provider"] = provider_name
        captured["model"] = model
        return ResolvedLLM(
            provider=provider or provider_name,
            model=model or "default-model",
            client=fake_client,
        )

    monkeypatch.setattr(llm_service, "resolve_llm", fake_resolve_llm)
    return captured


def parse_sse(text: str) -> list[tuple[str, dict]]:
    events: list[tuple[str, dict]] = []
    for block in text.split("\n\n"):
        if not block.strip():
            continue
        event = "message"
        data_lines: list[str] = []
        for line in block.splitlines():
            if line.startswith("event:"):
                event = line[6:].strip()
            elif line.startswith("data:"):
                data_lines.append(line[5:].strip())
        if data_lines:
            events.append((event, json.loads("\n".join(data_lines))))
    return events


def create_conversation(client) -> str:
    response = client.post("/api/conversations", json={})
    assert response.status_code == 201, response.text
    return response.json()["id"]


def get_messages(client, conversation_id: str) -> list[dict]:
    response = client.get(f"/api/conversations/{conversation_id}")
    assert response.status_code == 200, response.text
    return response.json()["messages"]


def test_stream_chat_returns_sse_and_persists_messages(client, monkeypatch):
    fake = FakeLLMClient(("Hello", ", ", "world!"))
    captured = use_fake_llm(monkeypatch, fake)
    conversation_id = create_conversation(client)

    response = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={"content": "Hi there", "provider": "openai", "model": "gpt-test"},
    )

    assert response.status_code == 200, response.text
    assert response.headers["content-type"].startswith("text/event-stream")
    assert response.headers["cache-control"] == "no-cache"

    events = parse_sse(response.text)
    names = [name for name, _ in events]
    assert names == ["user_message", "token", "token", "token", "done"]

    user_message = events[0][1]["message"]
    assert user_message["role"] == "user"
    assert user_message["content"] == "Hi there"
    assert events[0][1]["conversation"]["title"] == "Hi there"

    deltas = [payload["delta"] for name, payload in events if name == "token"]
    assert deltas == ["Hello", ", ", "world!"]

    assistant_message = events[-1][1]["message"]
    assert assistant_message["role"] == "assistant"
    assert assistant_message["content"] == "Hello, world!"
    assert assistant_message["id"] != user_message["id"]

    assert captured == {"provider": "openai", "model": "gpt-test"}
    assert len(fake.calls) == 1
    assert fake.calls[0]["model"] == "gpt-test"
    roles = [message.role for message in fake.calls[0]["messages"]]
    assert roles == ["system", "user"]
    assert fake.calls[0]["messages"][-1].content == "Hi there"

    messages = get_messages(client, conversation_id)
    assert [message["role"] for message in messages] == ["user", "assistant"]
    assert messages[1]["content"] == "Hello, world!"

    summary = client.get("/api/conversations").json()[0]
    assert summary["message_count"] == 2
    assert summary["title"] == "Hi there"


def test_non_documents_chat_does_not_filter_bracketed_text(client, monkeypatch):
    fake = FakeLLMClient(("[99", "] remains ordinary chat text."))
    use_fake_llm(monkeypatch, fake)
    conversation_id = create_conversation(client)

    response = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={"content": "Discuss this marker", "provider": "openai", "model": "gpt-test"},
    )

    assert response.status_code == 200, response.text
    events = parse_sse(response.text)
    assert events[-1][0] == "done"
    assert events[-1][1]["message"]["content"] == "[99] remains ordinary chat text."


def test_stream_chat_passes_prior_history_to_provider(client, monkeypatch):
    fake = FakeLLMClient(("First answer",))
    use_fake_llm(monkeypatch, fake)
    conversation_id = create_conversation(client)

    first = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={"content": "First question", "provider": "openai", "model": "gpt-test"},
    )
    assert first.status_code == 200

    second = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={"content": "Second question", "provider": "openai", "model": "gpt-test"},
    )
    assert second.status_code == 200

    assert len(fake.calls) == 2
    second_messages = fake.calls[1]["messages"]
    assert [message.role for message in second_messages] == [
        "system",
        "user",
        "assistant",
        "user",
    ]
    assert [message.content for message in second_messages[1:]] == [
        "First question",
        "First answer",
        "Second question",
    ]


def test_stream_chat_missing_conversation_returns_404(client, monkeypatch):
    fake = FakeLLMClient()
    use_fake_llm(monkeypatch, fake)

    response = client.post(
        "/api/conversations/does-not-exist/chat",
        json={"content": "Hello", "provider": "openai", "model": "gpt-test"},
    )

    assert response.status_code == 404
    assert fake.calls == []


def test_stream_chat_unconfigured_provider_returns_503_without_saving(
    client, monkeypatch
):
    def fail_resolve(provider, model=None, settings=None):
        raise LLMConfigurationError(
            "OpenAI API key is not configured. Add OPENAI_API_KEY to backend/.env."
        )

    monkeypatch.setattr(llm_service, "resolve_llm", fail_resolve)
    conversation_id = create_conversation(client)

    response = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={"content": "Hello", "provider": "openai", "model": "gpt-mini"},
    )

    assert response.status_code == 503
    assert "OPENAI_API_KEY" in response.json()["detail"]
    assert get_messages(client, conversation_id) == []


def test_stream_chat_provider_error_emits_error_event(client, monkeypatch):
    fake = FakeLLMClient(error=LLMProviderError("The AI provider returned an error (HTTP 401)."))
    use_fake_llm(monkeypatch, fake)
    conversation_id = create_conversation(client)

    response = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={"content": "Hello", "provider": "openai", "model": "gpt-test"},
    )

    assert response.status_code == 200
    events = parse_sse(response.text)
    assert [name for name, _ in events] == ["user_message", "error"]
    assert "HTTP 401" in events[-1][1]["detail"]

    messages = get_messages(client, conversation_id)
    assert [message["role"] for message in messages] == ["user"]

    healthy = FakeLLMClient(("Recovered answer",))
    use_fake_llm(monkeypatch, healthy)
    retry = client.post(
        f"/api/conversations/{conversation_id}/regenerate",
        json={"provider": "openai", "model": "gpt-test"},
    )
    assert retry.status_code == 200
    retry_events = parse_sse(retry.text)
    assert [name for name, _ in retry_events] == ["token", "done"]
    assert retry_events[-1][1]["message"]["content"] == "Recovered answer"
    assert [m["role"] for m in get_messages(client, conversation_id)] == [
        "user",
        "assistant",
    ]


def test_stream_chat_empty_response_emits_error(client, monkeypatch):
    fake = FakeLLMClient(chunks=())
    use_fake_llm(monkeypatch, fake)
    conversation_id = create_conversation(client)

    response = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={"content": "Hello", "provider": "openai", "model": "gpt-test"},
    )

    events = parse_sse(response.text)
    assert [name for name, _ in events] == ["user_message", "error"]
    assert "empty response" in events[-1][1]["detail"]
    assert [m["role"] for m in get_messages(client, conversation_id)] == ["user"]


def test_stream_chat_unexpected_error_is_sanitized(client, monkeypatch):
    fake = FakeLLMClient(error=RuntimeError("secret internal detail"))
    use_fake_llm(monkeypatch, fake)
    conversation_id = create_conversation(client)

    response = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={"content": "Hello", "provider": "openai", "model": "gpt-test"},
    )

    events = parse_sse(response.text)
    assert [name for name, _ in events] == ["user_message", "error"]
    detail = events[-1][1]["detail"]
    assert "secret internal detail" not in detail
    assert "failed unexpectedly" in detail
    assert [m["role"] for m in get_messages(client, conversation_id)] == ["user"]


def test_regenerate_replaces_last_assistant_message(client, monkeypatch):
    original = FakeLLMClient(("Old ", "answer"))
    use_fake_llm(monkeypatch, original)
    conversation_id = create_conversation(client)

    client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={"content": "Explain RAG", "provider": "openai", "model": "gpt-test"},
    )
    first_messages = get_messages(client, conversation_id)
    old_assistant_id = first_messages[-1]["id"]
    assert first_messages[-1]["content"] == "Old answer"

    replacement = FakeLLMClient(("New ", "answer"))
    use_fake_llm(monkeypatch, replacement)
    response = client.post(
        f"/api/conversations/{conversation_id}/regenerate",
        json={"provider": "openai", "model": "gpt-test"},
    )

    assert response.status_code == 200, response.text
    events = parse_sse(response.text)
    assert [name for name, _ in events] == ["token", "token", "done"]
    new_assistant = events[-1][1]["message"]
    assert new_assistant["content"] == "New answer"
    assert new_assistant["id"] != old_assistant_id

    history_roles = [m.role for m in replacement.calls[0]["messages"]]
    assert history_roles == ["system", "user"]

    messages = get_messages(client, conversation_id)
    assert len(messages) == 2
    assert messages[0]["role"] == "user"
    assert messages[1]["role"] == "assistant"
    assert messages[1]["content"] == "New answer"
    assert messages[1]["id"] != old_assistant_id


def test_regenerate_keeps_old_answer_when_provider_fails(client, monkeypatch):
    use_fake_llm(monkeypatch, FakeLLMClient(("Original answer",)))
    conversation_id = create_conversation(client)
    client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={"content": "Hello", "provider": "openai", "model": "gpt-test"},
    )
    before = get_messages(client, conversation_id)

    failing = FakeLLMClient(error=LLMProviderError("The AI provider timed out."))
    use_fake_llm(monkeypatch, failing)
    response = client.post(
        f"/api/conversations/{conversation_id}/regenerate",
        json={"provider": "openai", "model": "gpt-test"},
    )

    events = parse_sse(response.text)
    assert [name for name, _ in events] == ["error"]
    after = get_messages(client, conversation_id)
    assert after == before


def test_regenerate_requires_a_conversation_with_messages(client, monkeypatch):
    fake = FakeLLMClient()
    use_fake_llm(monkeypatch, fake)
    conversation_id = create_conversation(client)

    response = client.post(
        f"/api/conversations/{conversation_id}/regenerate",
        json={"provider": "openai", "model": "gpt-test"},
    )
    assert response.status_code == 400
    assert response.json()["detail"] == "There is no message to regenerate"

    missing = client.post(
        "/api/conversations/does-not-exist/regenerate",
        json={"provider": "openai", "model": "gpt-test"},
    )
    assert missing.status_code == 404
    assert fake.calls == []


def test_chat_request_validation(client, monkeypatch):
    fake = FakeLLMClient()
    use_fake_llm(monkeypatch, fake)
    conversation_id = create_conversation(client)
    url = f"/api/conversations/{conversation_id}/chat"

    assert client.post(url, json={"content": "   "}).status_code == 422
    assert (
        client.post(url, json={"content": "Hi", "provider": "mystery"}).status_code
        == 422
    )
    assert (
        client.post(
            url, json={"content": "Hi", "provider": "openai", "model": "bad model!"}
        ).status_code
        == 422
    )
    assert (
        client.post(
            url, json={"content": "Hi", "provider": "openai", "model": "x" * 121}
        ).status_code
        == 422
    )
    assert (
        client.post(
            f"/api/conversations/{conversation_id}/regenerate",
            json={"provider": "mystery"},
        ).status_code
        == 422
    )
    assert fake.calls == []
    assert get_messages(client, conversation_id) == []


def test_chat_normalizes_blank_model_to_default(client, monkeypatch):
    fake = FakeLLMClient(("Ok",))
    captured = use_fake_llm(monkeypatch, fake)
    conversation_id = create_conversation(client)

    response = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={"content": "Hi", "provider": "ollama", "model": "   "},
    )
    assert response.status_code == 200, response.text
    assert captured == {"provider": "ollama", "model": None}
    assert fake.calls[0]["model"] == "default-model"


def test_stream_chat_preflight_failure_emits_pull_hint_without_streaming(
    client, monkeypatch
):
    fake = FakeLLMClient(
        ready_error=LLMProviderError(
            "Ollama is running, but the model 'llama3.2' is not installed. "
            "Run 'ollama pull llama3.2' in a terminal, then try again."
        )
    )
    use_fake_llm(monkeypatch, fake, provider="ollama")
    conversation_id = create_conversation(client)

    response = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={"content": "Hello", "provider": "ollama", "model": "llama3.2"},
    )

    assert response.status_code == 200
    events = parse_sse(response.text)
    assert [name for name, _ in events] == ["user_message", "error"]
    assert "ollama pull llama3.2" in events[-1][1]["detail"]
    assert fake.preflight_models == ["llama3.2"]
    assert fake.calls == []
    assert [m["role"] for m in get_messages(client, conversation_id)] == ["user"]


def test_stream_chat_runs_preflight_before_streaming(client, monkeypatch):
    fake = FakeLLMClient(("Hi",))
    use_fake_llm(monkeypatch, fake, provider="ollama")
    conversation_id = create_conversation(client)

    response = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={"content": "Hello", "provider": "ollama", "model": "llama3.2"},
    )

    assert response.status_code == 200
    assert fake.preflight_models == ["llama3.2"]
    assert len(fake.calls) == 1


def test_conversations_are_isolated(client, monkeypatch):
    fake = FakeLLMClient(("Answer",))
    use_fake_llm(monkeypatch, fake)
    first_id = create_conversation(client)
    second_id = create_conversation(client)

    first = client.post(
        f"/api/conversations/{first_id}/chat",
        json={"content": "Secret topic from first chat", "provider": "openai", "model": "gpt-test"},
    )
    assert first.status_code == 200
    second = client.post(
        f"/api/conversations/{second_id}/chat",
        json={"content": "Fresh topic in second chat", "provider": "openai", "model": "gpt-test"},
    )
    assert second.status_code == 200

    second_prompt = [m.content for m in fake.calls[1]["messages"]]
    assert second_prompt[-1] == "Fresh topic in second chat"
    assert "Secret topic from first chat" not in second_prompt
    assert [m["content"] for m in get_messages(client, first_id)] == [
        "Secret topic from first chat",
        "Answer",
    ]
    assert [m["content"] for m in get_messages(client, second_id)] == [
        "Fresh topic in second chat",
        "Answer",
    ]
