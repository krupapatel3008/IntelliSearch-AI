from app.core.config import get_settings
from app.services.llm.prompts import INSUFFICIENT_INFO_ANSWER
from app.services.rag_service import RetrievedChunk, build_citations, build_context
from tests.test_chat_api import (
    FakeLLMClient,
    create_conversation,
    get_messages,
    parse_sse,
    use_fake_llm,
)
from tests.test_documents_api import make_pdf_bytes, upload

BIOLOGY_TEXT = (
    b"The mitochondria is the powerhouse of the cell and produces ATP."
)
BIOLOGY_QUESTION = "Tell me about the mitochondria powerhouse of the cell"


def upload_ready(
    client,
    filename: str = "biology.txt",
    content: bytes = BIOLOGY_TEXT,
    content_type: str = "text/plain",
    data: dict | None = None,
) -> str:
    response = upload(
        client,
        filename,
        content,
        content_type,
        data or {"chunk_size": "200", "chunk_overlap": "0"},
    )
    assert response.status_code == 201, response.text
    document_id = response.json()["id"]
    document = client.get(f"/api/documents/{document_id}").json()
    assert document["status"] == "ready", document
    return document_id


def done_message(response) -> dict:
    events = parse_sse(response.text)
    assert events[-1][0] == "done", events
    return events[-1][1]["message"]


def test_context_budget_excludes_graph_chunk_without_its_supporting_text():
    graph_chunk = RetrievedChunk(
        chunk_id="graph-document:0",
        content=("Unrelated introductory text. " * 5) + "Verified supporting sentence.",
        document_id="graph-document",
        filename="graph.txt",
        page=None,
        chunk_index=0,
        similarity=0.0,
        file_type="txt",
        supporting_text="Verified supporting sentence.",
    )

    context, included = build_context([graph_chunk], max_chars=70)

    assert context == ""
    assert included == []


def test_documents_mode_grounds_answer_and_saves_citations(
    client, fake_vector_store, monkeypatch
):
    document_id = upload_ready(client)
    fake = FakeLLMClient(("ATP is produced by the mitochondria [1].",))
    use_fake_llm(monkeypatch, fake)
    conversation_id = create_conversation(client)

    response = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={
            "content": BIOLOGY_QUESTION,
            "provider": "openai",
            "model": "gpt-test",
            "mode": "documents",
            "top_k": 3,
        },
    )
    assert response.status_code == 200, response.text
    events = parse_sse(response.text)
    assert [name for name, _ in events][0] == "user_message"
    assert "token" in [name for name, _ in events]
    done = events[-1][1]["message"]
    assert done["content"] == "ATP is produced by the mitochondria [1]."
    assert len(done["citations"]) == 1
    citation = done["citations"][0]
    assert citation["id"] == 1
    assert citation["title"] == "biology.txt"
    assert citation["source_type"] == "document"
    assert citation["page"] is None
    assert citation["document_id"] == document_id
    assert citation["chunk_index"] is not None
    assert "powerhouse of the cell" in citation["snippet"]

    assert len(fake.calls) == 1
    messages = fake.calls[0]["messages"]
    assert messages[0].role == "system"
    assert "untrusted reference data" in messages[0].content
    assert "[1] biology.txt" in messages[0].content
    assert "powerhouse of the cell" in messages[0].content
    assert messages[-1].content == BIOLOGY_QUESTION

    stored = get_messages(client, conversation_id)
    assert [message["role"] for message in stored] == ["user", "assistant"]
    assert stored[1]["citations"][0]["title"] == "biology.txt"
    assert any(
        record["metadata"]["document_id"] == document_id
        for record in fake_vector_store.chunks.values()
    )


def test_documents_mode_without_documents_gives_honest_insufficient_answer(
    client, monkeypatch
):
    fake = FakeLLMClient(("should not be used",))
    captured = use_fake_llm(monkeypatch, fake)
    conversation_id = create_conversation(client)

    response = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={
            "content": "What is in my files?",
            "provider": "openai",
            "model": "gpt-test",
            "mode": "documents",
        },
    )
    assert response.status_code == 200, response.text
    events = parse_sse(response.text)
    assert [name for name, _ in events] == ["user_message", "token", "done"]
    done = events[-1][1]["message"]
    assert done["content"] == INSUFFICIENT_INFO_ANSWER
    assert done["citations"] is None
    assert fake.calls == []
    assert captured == {}
    stored = get_messages(client, conversation_id)
    assert stored[-1]["content"] == INSUFFICIENT_INFO_ANSWER


def test_documents_mode_returns_insufficient_when_similarity_too_low(
    client, monkeypatch
):
    upload_ready(
        client,
        "cooking.txt",
        b"Boil pasta in salted water for eight minutes.",
    )
    fake = FakeLLMClient(("should not be used",))
    captured = use_fake_llm(monkeypatch, fake)
    conversation_id = create_conversation(client)

    response = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={
            "content": "quantum chromodynamics gluons quarks",
            "provider": "openai",
            "model": "gpt-test",
            "mode": "documents",
        },
    )
    assert response.status_code == 200, response.text
    done = done_message(response)
    assert done["content"] == INSUFFICIENT_INFO_ANSWER
    assert done["citations"] is None
    assert fake.calls == []
    assert captured == {}


def test_documents_mode_hybrid_rerank_recovers_lexical_match_and_drops_noise(
    client, fake_vector_store, monkeypatch
):
    from app.services.vector_store import VectorSearchResult

    noise_id = upload_ready(
        client,
        "noise.txt",
        b"Sliding windows update counts at fixed intervals.",
    )
    target_id = upload_ready(
        client,
        "team.txt",
        b"The project team has five volunteers and meets every Thursday evening.",
    )
    requested_top_k: list[int] = []

    def fake_query(query_embedding, *, top_k, user_id, document_ids=None):
        requested_top_k.append(top_k)
        return [
            VectorSearchResult(
                chunk_id="noise",
                content="Sliding windows update counts at fixed intervals.",
                metadata={
                    "document_id": noise_id,
                    "filename": "noise.txt",
                    "page": None,
                    "chunk_index": 0,
                },
                distance=0.66,
                similarity=0.34,
            ),
            VectorSearchResult(
                chunk_id="target",
                content=(
                    "The project team has five volunteers and meets every "
                    "Thursday evening."
                ),
                metadata={
                    "document_id": target_id,
                    "filename": "team.txt",
                    "page": 1,
                    "chunk_index": 0,
                },
                distance=0.76,
                similarity=0.24,
            ),
        ]

    monkeypatch.setattr(fake_vector_store, "query", fake_query)
    fake = FakeLLMClient(
        ("The team has five volunteers and meets every Thursday evening [1].",)
    )
    use_fake_llm(monkeypatch, fake)
    conversation_id = create_conversation(client)

    response = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={
            "content": (
                "What day do team members meet, and how many volunteers are there?"
            ),
            "provider": "openai",
            "model": "gpt-test",
            "mode": "documents",
            "top_k": 3,
        },
    )
    assert response.status_code == 200, response.text
    done = done_message(response)
    assert [citation["title"] for citation in done["citations"]] == ["team.txt"]
    assert done["citations"][0]["document_id"] == target_id
    assert requested_top_k == [50]
    system_content = fake.calls[0]["messages"][0].content
    assert "[1] team.txt (page 1)" in system_content
    assert "Sliding windows" not in system_content


def test_documents_mode_respects_document_ids_filter(client, monkeypatch):
    first_id = upload_ready(
        client,
        "a.txt",
        b"Mitochondria produce ATP energy in cells.",
    )
    upload_ready(
        client,
        "b.txt",
        b"Mitochondria are organelles found inside cells.",
    )
    fake = FakeLLMClient(("Answer [1].",))
    use_fake_llm(monkeypatch, fake)
    conversation_id = create_conversation(client)

    response = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={
            "content": "mitochondria produce energy in cells",
            "provider": "openai",
            "model": "gpt-test",
            "mode": "documents",
            "top_k": 5,
            "document_ids": [first_id],
        },
    )
    assert response.status_code == 200, response.text
    done = done_message(response)
    assert [citation["title"] for citation in done["citations"]] == ["a.txt"]

    fake.calls.clear()
    response_missing = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={
            "content": "mitochondria produce energy in cells",
            "provider": "openai",
            "model": "gpt-test",
            "mode": "documents",
            "document_ids": ["missing-document"],
        },
    )
    assert response_missing.status_code == 200
    assert done_message(response_missing)["content"] == INSUFFICIENT_INFO_ANSWER
    assert fake.calls == []


def test_documents_mode_retrieval_failure_returns_503_without_saving(
    client, fake_vector_store, monkeypatch
):
    upload_ready(client)
    fake = FakeLLMClient(("unused",))
    captured = use_fake_llm(monkeypatch, fake)
    conversation_id = create_conversation(client)
    fake_vector_store.fail_query = True

    response = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={
            "content": BIOLOGY_QUESTION,
            "provider": "openai",
            "model": "gpt-test",
            "mode": "documents",
        },
    )
    assert response.status_code == 503
    assert "Could not search your documents" in response.json()["detail"]
    assert get_messages(client, conversation_id) == []
    assert fake.calls == []
    assert captured == {}


def test_documents_mode_without_llm_config_returns_503_without_saving(
    client, monkeypatch
):
    upload_ready(client)
    monkeypatch.setattr(get_settings(), "openai_api_key", "")
    conversation_id = create_conversation(client)

    response = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={
            "content": BIOLOGY_QUESTION,
            "provider": "openai",
            "model": "gpt-test",
            "mode": "documents",
        },
    )
    assert response.status_code == 503
    assert "OPENAI_API_KEY" in response.json()["detail"]
    assert get_messages(client, conversation_id) == []


def test_documents_mode_regenerate_replaces_answer_and_citations(
    client, monkeypatch
):
    upload_ready(client)
    fake = FakeLLMClient(("First answer [1].",))
    use_fake_llm(monkeypatch, fake)
    conversation_id = create_conversation(client)

    first = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={
            "content": BIOLOGY_QUESTION,
            "provider": "openai",
            "model": "gpt-test",
            "mode": "documents",
        },
    )
    first_done = done_message(first)
    assert first_done["content"] == "First answer [1]."
    assert first_done["citations"][0]["title"] == "biology.txt"

    fake.chunks = ["Second answer [1]."]
    regenerated = client.post(
        f"/api/conversations/{conversation_id}/regenerate",
        json={
            "provider": "openai",
            "model": "gpt-test",
            "mode": "documents",
            "top_k": 3,
        },
    )
    assert regenerated.status_code == 200, regenerated.text
    events = parse_sse(regenerated.text)
    assert [name for name, _ in events] == ["token", "done"]
    done = events[-1][1]["message"]
    assert done["id"] != first_done["id"]
    assert done["content"] == "Second answer [1]."
    assert done["citations"][0]["title"] == "biology.txt"

    assert len(fake.calls) == 2
    assert "powerhouse of the cell" in fake.calls[-1]["messages"][0].content
    assert fake.calls[-1]["messages"][-1].content == BIOLOGY_QUESTION
    stored = get_messages(client, conversation_id)
    assert len(stored) == 2
    assert stored[1]["content"] == "Second answer [1]."
    assert stored[1]["citations"][0]["title"] == "biology.txt"


def test_documents_mode_regenerate_without_evidence_replaces_with_insufficient(
    client, monkeypatch
):
    fake = FakeLLMClient(("Chat answer.",))
    use_fake_llm(monkeypatch, fake)
    conversation_id = create_conversation(client)

    chat_response = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={
            "content": "Explain quantum chromodynamics",
            "provider": "openai",
            "model": "gpt-test",
        },
    )
    assert done_message(chat_response)["content"] == "Chat answer."
    upload_ready(
        client,
        "cooking.txt",
        b"Boil pasta in salted water for eight minutes.",
    )

    regenerated = client.post(
        f"/api/conversations/{conversation_id}/regenerate",
        json={
            "provider": "openai",
            "model": "gpt-test",
            "mode": "documents",
        },
    )
    assert regenerated.status_code == 200, regenerated.text
    done = done_message(regenerated)
    assert done["content"] == INSUFFICIENT_INFO_ANSWER
    assert done["citations"] is None
    assert len(fake.calls) == 1
    stored = get_messages(client, conversation_id)
    assert len(stored) == 2
    assert stored[1]["content"] == INSUFFICIENT_INFO_ANSWER


def test_chat_mode_does_not_use_documents(client, monkeypatch):
    upload_ready(client)
    fake = FakeLLMClient(("Plain chat answer.",))
    use_fake_llm(monkeypatch, fake)
    conversation_id = create_conversation(client)

    response = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={
            "content": BIOLOGY_QUESTION,
            "provider": "openai",
            "model": "gpt-test",
        },
    )
    assert response.status_code == 200, response.text
    done = done_message(response)
    assert done["content"] == "Plain chat answer."
    assert done["citations"] is None
    system = fake.calls[0]["messages"][0]
    assert "Document excerpts" not in system.content


def test_documents_mode_reports_pdf_page_numbers(client, monkeypatch):
    pdf = make_pdf_bytes(
        [
            "Solar panels convert sunlight into electricity.",
            "Wind turbines generate power from moving air.",
        ]
    )
    response = upload(
        client,
        "energy.pdf",
        pdf,
        "application/pdf",
        {"chunk_size": "200", "chunk_overlap": "0"},
    )
    assert response.status_code == 201, response.text
    document = client.get(f"/api/documents/{response.json()['id']}").json()
    assert document["status"] == "ready"

    fake = FakeLLMClient(("Solar panels convert sunlight [1].",))
    use_fake_llm(monkeypatch, fake)
    conversation_id = create_conversation(client)
    answer = client.post(
        f"/api/conversations/{conversation_id}/chat",
        json={
            "content": "solar panels convert sunlight into electricity",
            "provider": "openai",
            "model": "gpt-test",
            "mode": "documents",
            "top_k": 2,
        },
    )
    assert answer.status_code == 200, answer.text
    done = done_message(answer)
    citation = next(
        item for item in done["citations"] if item["page"] == 1
    )
    assert citation["title"] == "energy.pdf"
    system_content = fake.calls[0]["messages"][0].content
    assert "[1] energy.pdf (page 1)" in system_content


def test_build_context_respects_budget_and_citations_match_included_chunks():
    def make_chunk(index: int, content: str, page: int | None = None):
        return RetrievedChunk(
            chunk_id=f"c{index}",
            content=content,
            document_id="doc",
            filename=f"doc{index}.txt",
            page=page,
            chunk_index=0,
            similarity=0.9,
        )

    chunks = [
        make_chunk(1, "A" * 80),
        make_chunk(2, "B" * 80),
        make_chunk(3, "C" * 80),
    ]
    context, included = build_context(chunks, max_chars=120)
    assert len(included) == 1
    assert context.startswith("[1] doc1.txt")
    assert "doc2.txt" not in context

    long_chunks = [make_chunk(1, "word " * 100, page=3)]
    context, included = build_context(long_chunks, max_chars=60)
    assert len(included) == 1
    assert len(context) <= 60
    citations = build_citations(included)
    assert len(citations) == 1
    citation = citations[0]
    assert citation["id"] == 1
    assert citation["title"] == "doc1.txt"
    assert citation["source_type"] == "document"
    assert citation["url"] is None
    assert citation["page"] == 3
    assert citation["document_id"] == "doc"
    assert citation["chunk_index"] == 0
    assert citation["snippet"].startswith("word word")
    assert citation["snippet"].endswith("…")
    assert len(citation["snippet"]) <= 241
    assert "  " not in citation["snippet"]
