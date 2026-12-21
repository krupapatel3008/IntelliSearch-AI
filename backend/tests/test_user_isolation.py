from fastapi.testclient import TestClient

from tests.test_documents_api import upload
from tests.conftest import register_and_verify


def test_documents_conversations_and_graph_are_isolated_by_user(
    client, fake_email_sender
):
    owner_csrf = client.headers["X-CSRF-Token"]
    content = (
        b"IntelliSearch AI uses FastAPI. "
        b"IntelliSearch AI uses ChromaDB. "
        b"FastAPI supports Python."
    )
    document_response = upload(client, "private.txt", content, "text/plain")
    assert document_response.status_code == 201, document_response.text
    document_id = document_response.json()["id"]

    conversation_response = client.post(
        "/api/conversations", json={"title": "Private conversation"}
    )
    assert conversation_response.status_code == 201
    conversation_id = conversation_response.json()["id"]
    message_response = client.post(
        f"/api/conversations/{conversation_id}/messages",
        json={"content": "Private research notes"},
    )
    assert message_response.status_code == 201

    other_client = TestClient(client.app)
    other_user = register_and_verify(
        other_client,
        fake_email_sender,
        username="another-user",
        email="another@example.com",
    )
    assert other_user.status_code == 200, other_user.text

    assert other_client.get("/api/documents").json() == []
    assert (
        other_client.get(f"/api/documents/{document_id}").status_code
        == 404
    )
    assert other_client.get("/api/conversations").json() == []
    assert (
        other_client.get(f"/api/conversations/{conversation_id}").status_code
        == 404
    )
    assert (
        other_client.post(
            f"/api/conversations/{conversation_id}/messages",
            json={"content": "Unauthorized message"},
        ).status_code
        == 404
    )
    assert other_client.get("/api/graph").json()["nodes"] == []

    owner_graph = client.get("/api/graph", headers={"X-CSRF-Token": owner_csrf})
    assert owner_graph.status_code == 200
    assert owner_graph.json()["nodes"]
