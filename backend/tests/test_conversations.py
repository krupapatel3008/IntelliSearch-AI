from sqlalchemy import text

from app.schemas.conversation import ConversationRead


def create_conversation(client, title: str | None = None) -> dict:
    payload = {} if title is None else {"title": title}
    response = client.post("/api/conversations", json=payload)
    assert response.status_code == 201, response.text
    return response.json()


def add_message(client, conversation_id: str, content: str) -> dict:
    response = client.post(
        f"/api/conversations/{conversation_id}/messages",
        json={"content": content},
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_create_conversation_with_default_title(client):
    conversation = create_conversation(client)

    assert conversation["title"] == "New chat"
    assert conversation["messages"] == []
    assert conversation["id"]
    assert conversation["created_at"]
    assert conversation["updated_at"]


def test_create_conversation_with_custom_title_is_trimmed(client):
    conversation = create_conversation(client, title="  My research  ")
    assert conversation["title"] == "My research"

    blank = create_conversation(client, title="   ")
    assert blank["title"] == "New chat"


def test_list_conversations_orders_by_recent_activity(client):
    first = create_conversation(client)
    second = create_conversation(client)

    add_message(client, first["id"], "Hello from first")

    response = client.get("/api/conversations")
    assert response.status_code == 200
    items = response.json()
    assert [item["id"] for item in items] == [first["id"], second["id"]]
    assert items[0]["message_count"] == 1
    assert items[1]["message_count"] == 0


def test_add_message_auto_titles_conversation_once(client):
    conversation = create_conversation(client)

    message = add_message(
        client, conversation["id"], "  Explain RAG in one sentence  "
    )
    assert message["role"] == "user"
    assert message["content"] == "Explain RAG in one sentence"
    assert message["conversation_id"] == conversation["id"]
    assert message["citations"] is None

    detail = client.get(f"/api/conversations/{conversation['id']}").json()
    assert detail["title"] == "Explain RAG in one sentence"
    assert len(detail["messages"]) == 1

    add_message(client, conversation["id"], "A follow-up question")
    detail = client.get(f"/api/conversations/{conversation['id']}").json()
    assert detail["title"] == "Explain RAG in one sentence"
    assert len(detail["messages"]) == 2
    assert detail["messages"][1]["content"] == "A follow-up question"


def test_auto_title_truncates_long_prompts(client):
    conversation = create_conversation(client)
    long_content = "a" * 100

    add_message(client, conversation["id"], long_content)

    detail = client.get(f"/api/conversations/{conversation['id']}").json()
    assert detail["title"].endswith("…")
    assert len(detail["title"]) == 49


def test_message_content_validation(client):
    conversation = create_conversation(client)
    url = f"/api/conversations/{conversation['id']}/messages"

    assert client.post(url, json={"content": "   "}).status_code == 422
    assert client.post(url, json={}).status_code == 422
    assert client.post(url, json={"content": "x" * 20_001}).status_code == 422


def test_conversation_responses_validate_against_schema(client):
    conversation = create_conversation(client)
    add_message(client, conversation["id"], "Hello")

    detail = client.get(f"/api/conversations/{conversation['id']}").json()
    parsed = ConversationRead.model_validate(detail)
    assert parsed.title == "Hello"


def test_rename_conversation(client):
    conversation = create_conversation(client)
    url = f"/api/conversations/{conversation['id']}"

    response = client.patch(url, json={"title": "Renamed thread"})
    assert response.status_code == 200
    assert response.json()["title"] == "Renamed thread"

    assert client.patch(url, json={"title": "   "}).status_code == 422
    assert client.patch(url, json={"title": ""}).status_code == 422


def test_missing_conversation_returns_404(client):
    assert client.get("/api/conversations/does-not-exist").status_code == 404
    assert (
        client.patch(
            "/api/conversations/does-not-exist", json={"title": "x"}
        ).status_code
        == 404
    )
    assert client.delete("/api/conversations/does-not-exist").status_code == 404
    assert (
        client.post(
            "/api/conversations/does-not-exist/messages",
            json={"content": "hello"},
        ).status_code
        == 404
    )


def test_delete_conversation_cascades_messages(client, db_engine):
    conversation = create_conversation(client)
    add_message(client, conversation["id"], "First")
    add_message(client, conversation["id"], "Second")

    response = client.delete(f"/api/conversations/{conversation['id']}")
    assert response.status_code == 204

    assert client.get(f"/api/conversations/{conversation['id']}").status_code == 404
    assert client.get("/api/conversations").json() == []

    with db_engine.connect() as connection:
        message_count = connection.execute(
            text("SELECT COUNT(*) FROM messages")
        ).scalar_one()
    assert message_count == 0


def test_default_user_is_created_once(client, db_engine):
    create_conversation(client)
    create_conversation(client)

    with db_engine.connect() as connection:
        user_count = connection.execute(
            text("SELECT COUNT(*) FROM users")
        ).scalar_one()
    assert user_count == 1
