from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.account_proxy import router


def make_client():
    app = FastAPI()
    app.include_router(router)
    return TestClient(app)


def clear_account_env(monkeypatch):
    for name in (
        "CABLESIM_CONTROL_PLANE_URL",
        "CABLESIM_OIDC_ISSUER",
        "CABLESIM_OIDC_CLIENT_ID",
        "CABLESIM_OIDC_AUDIENCE",
        "CABLESIM_OIDC_SCOPE",
        "CABLESIM_OIDC_REDIRECT_URI",
    ):
        monkeypatch.delenv(name, raising=False)


def configure_account_env(monkeypatch):
    monkeypatch.setenv("CABLESIM_CONTROL_PLANE_URL", "https://control.example.com/api")
    monkeypatch.setenv("CABLESIM_OIDC_ISSUER", "https://identity.example.com/")
    monkeypatch.setenv("CABLESIM_OIDC_CLIENT_ID", "cablesim-desktop")
    monkeypatch.setenv("CABLESIM_OIDC_AUDIENCE", "cablesim-control-plane")


def test_account_config_does_not_expose_private_credentials(monkeypatch):
    clear_account_env(monkeypatch)
    configure_account_env(monkeypatch)
    response = make_client().get("/api/account/config")
    assert response.status_code == 200
    payload = response.json()
    assert payload["enabled"] is True
    assert payload["issuer"] == "https://identity.example.com"
    assert payload["client_id"] == "cablesim-desktop"
    assert "api_key" not in payload
    assert "control_plane_url" not in payload


def test_account_proxy_requires_bearer_token(monkeypatch):
    clear_account_env(monkeypatch)
    configure_account_env(monkeypatch)
    response = make_client().get("/api/account/v1/me")
    assert response.status_code == 401


def test_account_proxy_rejects_unlisted_upstream_paths(monkeypatch):
    clear_account_env(monkeypatch)
    configure_account_env(monkeypatch)
    response = make_client().get(
        "/api/account/v1/admin/overview",
        headers={"Authorization": "Bearer preview-token"},
    )
    assert response.status_code == 404


def test_account_proxy_disallows_insecure_remote_control_plane(monkeypatch):
    clear_account_env(monkeypatch)
    monkeypatch.setenv("CABLESIM_CONTROL_PLANE_URL", "http://control.example.com")
    monkeypatch.setenv("CABLESIM_OIDC_ISSUER", "https://identity.example.com")
    monkeypatch.setenv("CABLESIM_OIDC_CLIENT_ID", "cablesim-desktop")
    monkeypatch.setenv("CABLESIM_OIDC_AUDIENCE", "cablesim-control-plane")
    response = make_client().get("/api/account/config")
    assert response.status_code == 200
    assert response.json()["enabled"] is False
