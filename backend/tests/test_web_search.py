import json

import httpx2
import pytest

from app.core.config import Settings, get_settings
from app.services import web_search
from app.services.llm.prompts import NO_WEB_RESULTS_ANSWER, build_web_messages
from app.services.web_search import (
    SearchClient,
    SearchConfigurationError,
    SearchProviderError,
    SearchResult,
    TavilyProvider,
    ResolvedSearch,
    build_web_citations,
    build_web_context,
    resolve_search_provider,
)
from tests.test_chat_api import (
    FakeLLMClient,
    create_conversation,
    get_messages,
    parse_sse,
    use_fake_llm,
)

QUESTION = "What changed in the latest Python release?"

RESULT_TWO = SearchResult(
    title="Python 3.14 release notes",
    url="https://docs.python.org/3/whatsnew/3.14.html",
    content="Python 3.14 introduces template strings and improved error messages.",
)
RESULT_ONE = SearchResult(
    title="Release roundup",
    url="https://example.com/python-roundup",
    content="A summary of the newest Python features and performance changes.",
)


class FakeSearchClient(SearchClient):
    def __init__(self, results=None, error: Exception | None = None):
        self.results = list(results or [])
        self.error = error
        self.queries: list[dict] = []

    def search(self, query: str, *, max_results: int) -> list[SearchResult]:
        self.queries.append({"query": query, "max_results": max_results})
        if self.error is not None:
            raise self.error
        return self.results[:max_results]


def use_fake_search(monkeypatch, fake: FakeSearchClient) -> dict:
    captured: dict = {}

    def fake_resolve(settings=None):
        captured["resolved"] = True
        return ResolvedSearch(provider="tavily", client=fake)

    monkeypatch.setattr(web_search, "resolve_search_provider", fake_resolve)
    return captured


def make_settings(**overrides) -> Settings:
    defaults = {
        "search_provider": "tavily",
        "tavily_api_key": "",
        "tavily_base_url": "https://api.tavily.com",
        "web_search_max_results": 5,
        "web_search_timeout": 20.0,
        "web_max_context_chars": 6000,
    }
    defaults.update(overrides)
    return Settings(**defaults)


def done_message(response) -> dict:
    events = parse_sse(response.text)
    assert events[-1][0] == "done", events
    return events[-1][1]["message"]


class TestResolveSearchProvider:
    def test_tavily_requires_api_key(self):
        with pytest.raises(SearchConfigurationError, match="TAVILY_API_KEY"):
            resolve_search_provider(make_settings())

    def test_tavily_resolves_client(self):
        resolved = resolve_search_provider(
            make_settings(
                tavily_api_key="tvly-test",
                tavily_base_url="https://api.tavily.com/",
                web_search_timeout=12.5,
            )
        )
        assert resolved.provider == "tavily"
        assert isinstance(resolved.client, TavilyProvider)
        assert resolved.client.api_key == "tvly-test"
        assert resolved.client.base_url == "https://api.tavily.com"
        assert resolved.client.timeout == 12.5

    def test_rejects_unknown_provider(self):
        with pytest.raises(SearchConfigurationError, match="Unsupported web search"):
            resolve_search_provider(
                make_settings(search_provider="mystery", tavily_api_key="tvly-test")
            )

    def test_rejects_invalid_base_url(self):
        with pytest.raises(SearchConfigurationError, match="TAVILY_BASE_URL"):
            resolve_search_provider(
                make_settings(tavily_api_key="tvly-test", tavily_base_url="ftp://x")
            )


class TestTavilyProvider:
    def test_posts_query_and_parses_results(self):
        captured: dict = {}

        def handler(request: httpx2.Request) -> httpx2.Response:
            captured["url"] = str(request.url)
            captured["method"] = request.method
            captured["payload"] = json.loads(request.content)
            return httpx2.Response(
                200,
                json={
                    "results": [
                        {
                            "title": "  First   result ",
                            "url": "https://example.com/a",
                            "content": "Line one\n\nLine two",
                        },
                        {
                            "title": "",
                            "url": "https://example.com/b",
                            "content": "No title given",
                        },
                        {
                            "title": "Bad url",
                            "url": "javascript:alert(1)",
                            "content": "Should be skipped",
                        },
                        {
                            "title": "Duplicate",
                            "url": "https://example.com/a",
                            "content": "Duplicate url",
                        },
                        "not a dict",
                    ]
                },
            )

        provider = TavilyProvider(
            api_key="tvly-secret",
            transport=httpx2.MockTransport(handler),
        )
        results = provider.search("python release", max_results=5)

        assert captured["method"] == "POST"
        assert captured["url"] == "https://api.tavily.com/search"
        assert captured["payload"]["api_key"] == "tvly-secret"
        assert captured["payload"]["query"] == "python release"
        assert captured["payload"]["max_results"] == 5
        assert captured["payload"]["search_depth"] == "basic"
        assert captured["payload"]["include_answer"] is False

        assert [result.url for result in results] == [
            "https://example.com/a",
            "https://example.com/b",
        ]
        assert results[0].title == "First result"
        assert results[0].content == "Line one Line two"
        assert results[1].title == "https://example.com/b"

    def test_respects_max_results(self):
        def handler(request: httpx2.Request) -> httpx2.Response:
            return httpx2.Response(
                200,
                json={
                    "results": [
                        {
                            "title": f"Result {index}",
                            "url": f"https://example.com/{index}",
                            "content": "text",
                        }
                        for index in range(10)
                    ]
                },
            )

        provider = TavilyProvider(
            api_key="tvly-secret", transport=httpx2.MockTransport(handler)
        )
        assert len(provider.search("query", max_results=3)) == 3

    def test_http_error_mentions_status_and_redacts_key(self):
        def handler(request: httpx2.Request) -> httpx2.Response:
            return httpx2.Response(
                401,
                json={"detail": "Invalid key tvly-secret supplied"},
            )

        provider = TavilyProvider(
            api_key="tvly-secret", transport=httpx2.MockTransport(handler)
        )
        with pytest.raises(SearchProviderError) as error:
            provider.search("query", max_results=5)
        message = str(error.value)
        assert "HTTP 401" in message
        assert "TAVILY_API_KEY" in message
        assert "tvly-secret" not in message
        assert "***" in message

    def test_rate_limit_hint(self):
        handler = httpx2.MockTransport(
            lambda request: httpx2.Response(429, json={"detail": "Slow down"})
        )
        provider = TavilyProvider(api_key="tvly-secret", transport=handler)
        with pytest.raises(SearchProviderError, match="rate-limited"):
            provider.search("query", max_results=5)

    def test_timeout_is_reported_clearly(self):
        def handler(request: httpx2.Request) -> httpx2.Response:
            raise httpx2.ReadTimeout("timed out", request=request)

        provider = TavilyProvider(
            api_key="tvly-secret", transport=httpx2.MockTransport(handler)
        )
        with pytest.raises(SearchProviderError, match="timed out"):
            provider.search("query", max_results=5)

    def test_connection_error_is_reported_clearly(self):
        def handler(request: httpx2.Request) -> httpx2.Response:
            raise httpx2.ConnectError("refused", request=request)

        provider = TavilyProvider(
            api_key="tvly-secret", transport=httpx2.MockTransport(handler)
        )
        with pytest.raises(SearchProviderError, match="Could not reach"):
            provider.search("query", max_results=5)

    @pytest.mark.parametrize(
        "response",
        [
            httpx2.Response(200, content=b"not json"),
            httpx2.Response(200, json={"unexpected": True}),
            httpx2.Response(200, json={"results": "nope"}),
        ],
    )
    def test_invalid_response_is_reported(self, response):
        provider = TavilyProvider(
            api_key="tvly-secret",
            transport=httpx2.MockTransport(lambda request: response),
        )
        with pytest.raises(SearchProviderError, match="invalid response"):
            provider.search("query", max_results=5)


def test_build_web_context_numbers_results_and_respects_budget():
    context, included = build_web_context([RESULT_ONE, RESULT_TWO], max_chars=600)
    assert len(included) == 2
    assert context.startswith("[1] Release roundup\nURL: https://example.com/python-roundup")
    assert "[2] Python 3.14 release notes" in context
    assert "URL: https://docs.python.org/3/whatsnew/3.14.html" in context

    budget_context, budget_included = build_web_context(
        [RESULT_ONE, RESULT_TWO], max_chars=160
    )
    assert len(budget_included) == 1
    assert len(budget_context) <= 160
    assert "Python 3.14 release notes" not in budget_context


def test_build_web_citations_truncates_snippets_and_omits_empty_content():
    long_result = SearchResult(
        title="Long page",
        url="https://example.com/long",
        content="word " * 80,
    )
    empty_result = SearchResult(
        title="Empty page",
        url="https://example.com/empty",
        content="   ",
    )
    citations = build_web_citations([long_result, empty_result])
    assert len(citations) == 2
    first = citations[0]
    assert first["id"] == 1
    assert first["title"] == "Long page"
    assert first["source_type"] == "web"
    assert first["url"] == "https://example.com/long"
    assert first["page"] is None
    assert first["snippet"].startswith("word word")
    assert first["snippet"].endswith("…")
    assert len(first["snippet"]) <= 241
    assert "  " not in first["snippet"]
    assert citations[1]["id"] == 2
    assert citations[1]["url"] == "https://example.com/empty"
    assert citations[1]["snippet"] is None


def test_build_web_messages_includes_untrusted_guard_and_results():
    class Stored:
        def __init__(self, role: str, content: str) -> None:
            self.role = role
            self.content = content

    messages = build_web_messages(
        [Stored("user", QUESTION)],
        context="[1] Example\nURL: https://example.com\nContent",
        max_history=20,
    )
    assert messages[0].role == "system"
    assert "untrusted reference data" in messages[0].content
    assert "never invent URLs" in messages[0].content
    assert "Web search results:" in messages[0].content
    assert "[1] Example" in messages[0].content
    assert messages[-1].content == QUESTION


def test_web_mode_answers_with_citations_and_saves_them(client, monkeypatch):
    fake_search = FakeSearchClient([RESULT_ONE, RESULT_TWO])
    use_fake_search(monkeypatch, fake_search)
    fake_llm = FakeLLMClient(("Python 3.14 adds template strings [2].",))
    use_fake_llm(monkeypatch, fake_llm)
    conversation_id = create_conversation(client)

    response = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={
            "content": QUESTION,
            "provider": "openai",
            "model": "gpt-test",
            "mode": "web",
        },
    )
    assert response.status_code == 200, response.text
    events = parse_sse(response.text)
    assert [name for name, _ in events][0] == "user_message"
    assert "token" in [name for name, _ in events]
    done = events[-1][1]["message"]
    assert done["content"] == "Python 3.14 adds template strings [2]."
    assert [citation["id"] for citation in done["citations"]] == [1, 2]
    first = done["citations"][0]
    assert first["title"] == RESULT_ONE.title
    assert first["source_type"] == "web"
    assert first["url"] == RESULT_ONE.url
    assert first["page"] is None
    assert "Python" in first["snippet"]

    assert fake_search.queries == [{"query": QUESTION, "max_results": 5}]
    assert len(fake_llm.calls) == 1
    system = fake_llm.calls[0]["messages"][0]
    assert "untrusted reference data" in system.content
    assert "[1] Release roundup" in system.content
    assert "URL: https://example.com/python-roundup" in system.content
    assert "URL: https://docs.python.org/3/whatsnew/3.14.html" in system.content
    assert fake_llm.calls[0]["messages"][-1].content == QUESTION

    stored = get_messages(client, conversation_id)
    assert [message["role"] for message in stored] == ["user", "assistant"]
    assert stored[1]["citations"] == done["citations"]


def test_web_mode_without_search_config_returns_503_without_saving(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "search_provider", "tavily")
    monkeypatch.setattr(get_settings(), "tavily_api_key", "")
    fake_llm = FakeLLMClient(("unused",))
    captured = use_fake_llm(monkeypatch, fake_llm)
    conversation_id = create_conversation(client)

    response = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={
            "content": QUESTION,
            "provider": "openai",
            "model": "gpt-test",
            "mode": "web",
        },
    )
    assert response.status_code == 503
    assert "TAVILY_API_KEY" in response.json()["detail"]
    assert get_messages(client, conversation_id) == []
    assert fake_llm.calls == []
    assert captured == {}


def test_web_mode_search_failure_returns_502_without_saving(client, monkeypatch):
    fake_search = FakeSearchClient(
        error=SearchProviderError("The web search timed out. Please try again.")
    )
    use_fake_search(monkeypatch, fake_search)
    fake_llm = FakeLLMClient(("unused",))
    captured = use_fake_llm(monkeypatch, fake_llm)
    conversation_id = create_conversation(client)

    response = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={
            "content": QUESTION,
            "provider": "openai",
            "model": "gpt-test",
            "mode": "web",
        },
    )
    assert response.status_code == 502
    assert "timed out" in response.json()["detail"]
    assert get_messages(client, conversation_id) == []
    assert fake_llm.calls == []
    assert captured == {}


def test_web_mode_without_results_gives_honest_answer(client, monkeypatch):
    fake_search = FakeSearchClient([])
    use_fake_search(monkeypatch, fake_search)
    fake_llm = FakeLLMClient(("should not be used",))
    captured = use_fake_llm(monkeypatch, fake_llm)
    conversation_id = create_conversation(client)

    response = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={
            "content": QUESTION,
            "provider": "openai",
            "model": "gpt-test",
            "mode": "web",
        },
    )
    assert response.status_code == 200, response.text
    events = parse_sse(response.text)
    assert [name for name, _ in events] == ["user_message", "token", "done"]
    done = events[-1][1]["message"]
    assert done["content"] == NO_WEB_RESULTS_ANSWER
    assert done["citations"] is None
    assert fake_llm.calls == []
    assert captured == {}
    stored = get_messages(client, conversation_id)
    assert stored[-1]["content"] == NO_WEB_RESULTS_ANSWER
    assert stored[-1]["citations"] is None


def test_web_mode_without_llm_config_returns_503_without_saving(client, monkeypatch):
    fake_search = FakeSearchClient([RESULT_ONE])
    use_fake_search(monkeypatch, fake_search)
    monkeypatch.setattr(get_settings(), "openai_api_key", "")
    conversation_id = create_conversation(client)

    response = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={
            "content": QUESTION,
            "provider": "openai",
            "model": "gpt-test",
            "mode": "web",
        },
    )
    assert response.status_code == 503
    assert "OPENAI_API_KEY" in response.json()["detail"]
    assert get_messages(client, conversation_id) == []
    assert len(fake_search.queries) == 1


def test_web_mode_regenerate_searches_again_and_replaces_citations(client, monkeypatch):
    fake_search = FakeSearchClient([RESULT_ONE])
    use_fake_search(monkeypatch, fake_search)
    fake_llm = FakeLLMClient(("First web answer [1].",))
    use_fake_llm(monkeypatch, fake_llm)
    conversation_id = create_conversation(client)

    first = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={
            "content": QUESTION,
            "provider": "openai",
            "model": "gpt-test",
            "mode": "web",
        },
    )
    first_done = done_message(first)
    assert first_done["citations"][0]["title"] == RESULT_ONE.title

    fake_search.results = [RESULT_TWO]
    fake_llm.chunks = ["Second web answer [1]."]
    regenerated = client.post(
        f"/api/conversations/{conversation_id}/regenerate",
        json={"provider": "openai", "model": "gpt-test", "mode": "web"},
    )
    assert regenerated.status_code == 200, regenerated.text
    events = parse_sse(regenerated.text)
    assert [name for name, _ in events] == ["token", "done"]
    done = events[-1][1]["message"]
    assert done["id"] != first_done["id"]
    assert done["content"] == "Second web answer [1]."
    assert [citation["title"] for citation in done["citations"]] == [
        RESULT_TWO.title
    ]
    assert [call["query"] for call in fake_search.queries] == [QUESTION, QUESTION]
    assert RESULT_TWO.url in fake_llm.calls[-1]["messages"][0].content
    stored = get_messages(client, conversation_id)
    assert len(stored) == 2
    assert stored[1]["content"] == "Second web answer [1]."
    assert stored[1]["citations"][0]["title"] == RESULT_TWO.title


def test_web_mode_regenerate_without_results_replaces_with_static_answer(
    client, monkeypatch
):
    fake_search = FakeSearchClient([RESULT_ONE])
    use_fake_search(monkeypatch, fake_search)
    fake_llm = FakeLLMClient(("Web answer [1].",))
    use_fake_llm(monkeypatch, fake_llm)
    conversation_id = create_conversation(client)

    client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={
            "content": QUESTION,
            "provider": "openai",
            "model": "gpt-test",
            "mode": "web",
        },
    )

    fake_search.results = []
    regenerated = client.post(
        f"/api/conversations/{conversation_id}/regenerate",
        json={"provider": "openai", "model": "gpt-test", "mode": "web"},
    )
    assert regenerated.status_code == 200, regenerated.text
    done = done_message(regenerated)
    assert done["content"] == NO_WEB_RESULTS_ANSWER
    assert done["citations"] is None
    assert len(fake_llm.calls) == 1
    stored = get_messages(client, conversation_id)
    assert len(stored) == 2
    assert stored[1]["content"] == NO_WEB_RESULTS_ANSWER
    assert stored[1]["citations"] is None


def test_chat_and_documents_modes_do_not_search_the_web(client, monkeypatch):
    fake_search = FakeSearchClient([RESULT_ONE])
    use_fake_search(monkeypatch, fake_search)
    fake_llm = FakeLLMClient(("Plain answer.",))
    use_fake_llm(monkeypatch, fake_llm)
    conversation_id = create_conversation(client)

    chat_response = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={
            "content": QUESTION,
            "provider": "openai",
            "model": "gpt-test",
        },
    )
    assert chat_response.status_code == 200
    assert done_message(chat_response)["citations"] is None
    assert "Web search results" not in fake_llm.calls[0]["messages"][0].content

    documents_response = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={
            "content": QUESTION,
            "provider": "openai",
            "model": "gpt-test",
            "mode": "documents",
        },
    )
    assert documents_response.status_code == 200
    assert fake_search.queries == []
    assert len(fake_llm.calls) == 1


def test_unknown_mode_is_rejected(client, monkeypatch):
    fake_search = FakeSearchClient([RESULT_ONE])
    use_fake_search(monkeypatch, fake_search)
    fake_llm = FakeLLMClient(("unused",))
    use_fake_llm(monkeypatch, fake_llm)
    conversation_id = create_conversation(client)

    response = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={
            "content": QUESTION,
            "provider": "openai",
            "model": "gpt-test",
            "mode": "telepathy",
        },
    )
    assert response.status_code == 422
    assert fake_search.queries == []
    assert fake_llm.calls == []
    assert get_messages(client, conversation_id) == []
