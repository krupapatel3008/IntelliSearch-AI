from sqlalchemy import func, select
from sqlalchemy.orm import sessionmaker

from app import models  # noqa: F401
from app.models.document import Document
from app.models.message import Message
from app.models.user import User
from app.services import document_service, web_search
from app.services.document_service import INTERRUPTED_PROCESSING_MESSAGE
from app.services.llm.prompts import INSUFFICIENT_INFO_ANSWER
from app.services.web_search import ResolvedSearch, SearchClient, SearchResult
from tests.test_chat_api import (
    FakeLLMClient,
    create_conversation,
    get_messages,
    parse_sse,
    use_fake_llm,
)
from tests.test_documents_api import upload
from tests.test_rag import BIOLOGY_QUESTION, BIOLOGY_TEXT


class StubSearchClient(SearchClient):
    def __init__(self, results: list[SearchResult] | None = None) -> None:
        self.results = list(
            results
            or [
                SearchResult(
                    title="Example result",
                    url="https://example.com/biology",
                    content="Recent biology research summary.",
                )
            ]
        )
        self.queries: list[dict] = []

    def search(self, query: str, *, max_results: int) -> list[SearchResult]:
        self.queries.append({"query": query, "max_results": max_results})
        return self.results[:max_results]


def use_stub_search(monkeypatch, stub: StubSearchClient) -> None:
    monkeypatch.setattr(
        web_search,
        "resolve_search_provider",
        lambda settings=None: ResolvedSearch(provider="tavily", client=stub),
    )


def done_message(response) -> dict:
    events = parse_sse(response.text)
    assert events[-1][0] == "done", events
    return events[-1][1]["message"]


def test_full_research_workflow_across_chat_documents_and_web(
    client, fake_vector_store, db_engine, monkeypatch
):
    fake_llm = FakeLLMClient(("General answer.",))
    use_fake_llm(monkeypatch, fake_llm)
    stub_search = StubSearchClient()
    use_stub_search(monkeypatch, stub_search)

    conversation_id = create_conversation(client)

    chat = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={"content": "Hello there", "provider": "openai", "model": "gpt-test"},
    )
    assert chat.status_code == 200, chat.text
    assert done_message(chat)["content"] == "General answer."
    detail = client.get(f"/api/conversations/{conversation_id}").json()
    assert detail["title"] == "Hello there"
    assert [message["role"] for message in detail["messages"]] == [
        "user",
        "assistant",
    ]

    upload_response = upload(
        client,
        "biology.txt",
        BIOLOGY_TEXT,
        "text/plain",
        {"chunk_size": "200", "chunk_overlap": "0"},
    )
    assert upload_response.status_code == 201, upload_response.text
    document_id = upload_response.json()["id"]
    assert client.get(f"/api/documents/{document_id}").json()["status"] == "ready"
    assert fake_vector_store.chunks

    fake_llm.chunks = ["Mitochondria produce ATP [1]."]
    documents_response = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={
            "content": BIOLOGY_QUESTION,
            "provider": "openai",
            "model": "gpt-test",
            "mode": "documents",
        },
    )
    assert documents_response.status_code == 200, documents_response.text
    documents_done = done_message(documents_response)
    assert documents_done["content"] == "Mitochondria produce ATP [1]."
    assert documents_done["citations"][0]["source_type"] == "document"
    assert documents_done["citations"][0]["title"] == "biology.txt"
    assert "powerhouse of the cell" in fake_llm.calls[-1]["messages"][0].content
    assert fake_llm.calls[-1]["messages"][-1].content == BIOLOGY_QUESTION

    fake_llm.chunks = ["New finding [1]."]
    web_response = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={
            "content": "latest biology research",
            "provider": "openai",
            "model": "gpt-test",
            "mode": "web",
        },
    )
    assert web_response.status_code == 200, web_response.text
    web_done = done_message(web_response)
    assert web_done["content"] == "New finding [1]."
    assert web_done["citations"][0]["source_type"] == "web"
    assert web_done["citations"][0]["url"] == "https://example.com/biology"
    assert stub_search.queries == [
        {"query": "latest biology research", "max_results": 5}
    ]
    assert "[1] Example result" in fake_llm.calls[-1]["messages"][0].content

    fake_llm.chunks = ["Regenerated finding [1]."]
    regenerate_response = client.post(
        f"/api/conversations/{conversation_id}/regenerate",
        json={"provider": "openai", "model": "gpt-test", "mode": "web"},
    )
    assert regenerate_response.status_code == 200, regenerate_response.text
    regenerated_done = done_message(regenerate_response)
    assert regenerated_done["content"] == "Regenerated finding [1]."
    assert regenerated_done["citations"][0]["source_type"] == "web"
    assert len(stub_search.queries) == 2
    messages = get_messages(client, conversation_id)
    assert [message["role"] for message in messages] == [
        "user",
        "assistant",
        "user",
        "assistant",
        "user",
        "assistant",
    ]

    summaries = client.get("/api/conversations").json()
    assert len(summaries) == 1
    assert summaries[0]["title"] == "Hello there"
    assert summaries[0]["message_count"] == 6

    llm_calls_before = len(fake_llm.calls)
    assert client.delete(f"/api/documents/{document_id}").status_code == 204
    assert document_id in fake_vector_store.deleted_documents
    fallback = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={
            "content": BIOLOGY_QUESTION,
            "provider": "openai",
            "model": "gpt-test",
            "mode": "documents",
        },
    )
    assert fallback.status_code == 200, fallback.text
    fallback_done = done_message(fallback)
    assert fallback_done["content"] == INSUFFICIENT_INFO_ANSWER
    assert fallback_done["citations"] is None
    assert len(fake_llm.calls) == llm_calls_before
    assert client.get("/api/conversations").json()[0]["message_count"] == 8

    assert client.delete(f"/api/conversations/{conversation_id}").status_code == 204
    assert client.get(f"/api/conversations/{conversation_id}").status_code == 404
    assert client.get("/api/conversations").json() == []
    with sessionmaker(bind=db_engine)() as db:
        assert db.scalar(select(func.count()).select_from(Message)) == 0


def test_recover_interrupted_documents_marks_processing_as_failed(db_engine):
    TestingSessionLocal = sessionmaker(
        bind=db_engine, autoflush=False, expire_on_commit=False
    )
    with TestingSessionLocal() as db:
        user = User(username="local")
        db.add(user)
        db.commit()
        db.refresh(user)
        interrupted = Document(
            user_id=user.id,
            filename="interrupted.txt",
            file_type="txt",
            size_bytes=10,
            status="processing",
        )
        ready = Document(
            user_id=user.id,
            filename="ready.txt",
            file_type="txt",
            size_bytes=10,
            status="ready",
            chunk_count=2,
        )
        db.add_all([interrupted, ready])
        db.commit()

        assert document_service.recover_interrupted_documents(db) == 1
        db.expire_all()
        recovered = db.get(Document, interrupted.id)
        assert recovered.status == "failed"
        assert recovered.error_message == INTERRUPTED_PROCESSING_MESSAGE
        assert recovered.chunk_count == 0
        assert db.get(Document, ready.id).status == "ready"
        assert document_service.recover_interrupted_documents(db) == 0
