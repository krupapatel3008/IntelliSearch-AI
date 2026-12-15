from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.main import app
from app.services.llm.base import LLMProviderError
from app.services.llm.ollama_provider import OllamaHealth, OllamaProvider

client = TestClient(app)


def test_root_returns_service_info():
    response = client.get("/")

    assert response.status_code == 200
    body = response.json()
    assert "running" in body["message"]
    assert body["health"] == "/api/health"


def test_health_returns_ok():
    response = client.get("/api/health")

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["service"] == "IntelliSearch AI API"
    assert body["version"] == "0.1.0"
    assert body["environment"] == "development"
    assert "timestamp" in body


def test_ollama_health_returns_connected_status(monkeypatch):
    seen_models: list[str | None] = []

    async def fake_check_health(self, model=None):
        seen_models.append(model)
        return OllamaHealth(
            status="connected",
            reachable=True,
            model_available=True,
            can_generate=True,
            model=model or "llama3.2",
            message="Connected to Ollama. Model 'llama3.2' is installed and ready for local answers.",
            available_models=["llama3.2:latest"],
        )

    monkeypatch.setattr(OllamaProvider, "check_health", fake_check_health)
    response = client.get("/api/health/ollama")

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "connected"
    assert body["provider"] == "ollama"
    assert body["model"] == "llama3.2"
    assert body["reachable"] is True
    assert body["model_available"] is True
    assert body["can_generate"] is True
    assert body["available_models"] == ["llama3.2:latest"]
    assert "Connected to Ollama" in body["message"]
    assert "base_url" not in body
    assert seen_models == [get_settings().ollama_model]


def test_ollama_health_checks_requested_model(monkeypatch):
    seen_models: list[str | None] = []

    async def fake_check_health(self, model=None):
        seen_models.append(model)
        return OllamaHealth(
            status="model_missing",
            reachable=True,
            model_available=False,
            can_generate=False,
            model=model or "llama3.2",
            message="Run `ollama pull qwen2.5` in a terminal, then test again.",
            available_models=["llama3.2:latest"],
        )

    monkeypatch.setattr(OllamaProvider, "check_health", fake_check_health)
    response = client.get("/api/health/ollama", params={"model": "qwen2.5"})

    assert response.status_code == 200
    body = response.json()
    assert seen_models == ["qwen2.5"]
    assert body["status"] == "model_missing"
    assert body["model"] == "qwen2.5"
    assert body["model_available"] is False
    assert "ollama pull qwen2.5" in body["message"]


def test_ollama_health_reports_invalid_configuration(monkeypatch):
    settings = get_settings()
    original = settings.ollama_base_url
    monkeypatch.setattr(settings, "ollama_base_url", "ftp://example.com")
    try:
        response = client.get("/api/health/ollama")
    finally:
        monkeypatch.setattr(settings, "ollama_base_url", original)

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "error"
    assert body["reachable"] is False
    assert "OLLAMA_BASE_URL" in body["message"]


def test_ollama_models_lists_installed_models(monkeypatch):
    async def fake_list_models(self):
        return ["llama3.2:latest", "qwen2.5:7b"]

    monkeypatch.setattr(OllamaProvider, "list_models", fake_list_models)
    response = client.get("/api/ollama/models")

    assert response.status_code == 200
    body = response.json()
    assert body["models"] == ["llama3.2:latest", "qwen2.5:7b"]
    assert body["default_model"] == get_settings().ollama_model


def test_ollama_models_returns_502_when_server_unreachable(monkeypatch):
    async def fake_list_models(self):
        raise LLMProviderError(
            "Could not reach Ollama at http://localhost:11434. Make sure Ollama is "
            "installed (brew install ollama) and running (ollama serve), then try again."
        )

    monkeypatch.setattr(OllamaProvider, "list_models", fake_list_models)
    response = client.get("/api/ollama/models")

    assert response.status_code == 502
    assert "Could not reach Ollama" in response.json()["detail"]


def test_web_search_health_reports_missing_key(monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "tavily_api_key", "")
    monkeypatch.setattr(settings, "search_provider", "tavily")

    response = client.get("/api/health/web-search")

    assert response.status_code == 200
    body = response.json()
    assert body["provider"] == "tavily"
    assert body["configured"] is False
    assert "TAVILY_API_KEY" in body["message"]


def test_web_search_health_reports_configured_without_leaking_key(monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "tavily_api_key", "tvly-secret-key")
    monkeypatch.setattr(settings, "search_provider", "tavily")

    response = client.get("/api/health/web-search")

    assert response.status_code == 200
    body = response.json()
    assert body["configured"] is True
    assert "tvly-secret-key" not in response.text


def test_web_search_health_reports_unsupported_provider(monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "search_provider", "mystery")

    response = client.get("/api/health/web-search")

    assert response.status_code == 200
    body = response.json()
    assert body["provider"] == "mystery"
    assert body["configured"] is False
    assert "Unsupported" in body["message"]
