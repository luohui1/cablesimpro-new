from dataclasses import replace
from decimal import Decimal
import json

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import select

from control_plane.app import HpcJobRequest, create_app
from control_plane.config import Settings
from control_plane.db import make_engine
from control_plane.models import LedgerEvent, QuotaAccount, Task


@pytest.fixture
def make_ai_app(monkeypatch, tmp_path):
    monkeypatch.setattr("control_plane.app.OIDCVerifier.verify", lambda self, token: {
        "iss": "https://issuer.test",
        "sub": "control-plane-test-user",
        "aud": "control-plane-test",
        "email": "control-plane-test@example.test",
        "email_verified": True,
        "name": "Control Plane Test",
    })

    def make(*, ocr_configured=True):
        base = Settings.from_env()
        database_url = f"sqlite:///{tmp_path / 'control-plane.sqlite'}"
        quotas = dict(base.default_quotas)
        quotas.update({
            "ai_requests": (Decimal("20"), "request"),
            "ai_input_tokens": (Decimal("1000"), "token"),
            "ai_output_tokens": (Decimal("1000"), "token"),
        })
        settings = replace(
            base,
            database_url=database_url,
            oidc_issuer="https://issuer.test",
            oidc_audience="control-plane-test",
            oidc_jwks_url="https://issuer.test/jwks",
            ai_base_url="https://provider.test/v1",
            ai_model="test-model",
            ai_api_key="test-chat-key",
            ai_allowed_models=("test-model",),
            ai_max_input_tokens=128,
            ai_max_output_tokens=128,
            ocr_base_url="https://ocr.test/v1" if ocr_configured else "",
            ocr_model="test-ocr-model" if ocr_configured else "",
            ocr_api_key="test-ocr-key" if ocr_configured else "",
            default_quotas=quotas,
            auto_create_schema=True,
        )
        return create_app(settings, engine=make_engine(database_url), start_worker=False)

    return make


def _auth_headers(key):
    return {"Authorization": "Bearer test-token", "Idempotency-Key": key}


def _task_details(app, key):
    with app.state.sessions() as session:
        task = session.scalar(select(Task).where(Task.idempotency_key == key))
        return {
            "id": task.id,
            "status": task.status,
            "kind": task.kind,
            "error_code": task.error_code,
            "request_metadata": task.request_metadata,
            "result_metadata": task.result_metadata,
        }


def _quota_details(app, resource):
    with app.state.sessions() as session:
        account = session.scalar(select(QuotaAccount).where(QuotaAccount.resource == resource))
        return account.granted, account.reserved, account.consumed


def _ledger_events(app, task_id):
    with app.state.sessions() as session:
        return [
            (event.resource, event.event_type, event.event_metadata)
            for event in session.scalars(select(LedgerEvent).where(LedgerEvent.task_id == task_id)).all()
        ]


def test_health_reports_real_unconfigured_integrations():
    settings = replace(Settings.from_env(), database_url="sqlite://", slurm_profile="", auto_create_schema=True)
    engine = make_engine("sqlite://")
    app = create_app(settings, engine=engine, start_worker=False)
    with TestClient(app) as client:
        assert client.get("/health/live").json() == {"status": "alive"}
        response = client.get("/health/ready")
        assert response.status_code == 200
        body = response.json()
        assert body["database"] == "ready"
        assert body["oidc"] == "not_configured"
        assert body["ai_provider"] == "not_configured"
        assert body["ocr"] == "not_configured"
        assert body["user_admin"] == "not_configured"
        assert body["slurm"] == "not_configured"


def test_protected_routes_reject_anonymous_requests():
    settings = replace(Settings.from_env(), database_url="sqlite://", auto_create_schema=True)
    engine = make_engine("sqlite://")
    app = create_app(settings, engine=engine, start_worker=False)
    with TestClient(app) as client:
        assert client.get("/v1/me").status_code == 401


def test_hpc_request_rejects_client_supplied_shell_execution():
    with pytest.raises(ValidationError):
        HpcJobRequest.model_validate({
            "plugin_id": "cablesim.simulation",
            "capability": "thermal-simulation",
            "cases": [{"case_id": "case-1", "script": "rm -rf /"}],
            "timeout_s": 30,
        })


def test_ocr_settings_require_all_provider_values(monkeypatch):
    monkeypatch.setenv("CABLESIM_OCR_BASE_URL", "https://ocr.test/v1///")
    monkeypatch.setenv("CABLESIM_OCR_MODEL", "ocr-model")
    monkeypatch.setenv("CABLESIM_OCR_API_KEY", "ocr-key")
    settings = Settings.from_env()
    assert settings.ocr_base_url == "https://ocr.test/v1"
    assert settings.ocr_configured
    monkeypatch.delenv("CABLESIM_OCR_API_KEY")
    assert not Settings.from_env().ocr_configured


def test_stream_chat_settles_provider_usage_and_relays_sse(make_ai_app):
    app = make_ai_app()
    requests = []
    provider_body = (
        'data: {"model":"test-model","choices":[{"delta":{"content":"hello"}}]}\n\n'
        'data: {"model":"test-model","choices":[],"usage":{"prompt_tokens":12,"completion_tokens":4}}\n\n'
        "data: [DONE]\n\n"
    )

    def handle(request):
        requests.append(request)
        return httpx.Response(200, headers={"content-type": "text/event-stream", "x-request-id": "request-1"},
                             text=provider_body)

    app.state.provider.transport = httpx.MockTransport(handle)
    with TestClient(app) as client:
        response = client.post(
            "/v1/ai/chat/completions",
            headers=_auth_headers("stream-usage"),
            json={"messages": [{"role": "user", "content": "hello"}], "max_tokens": 20, "stream": True},
        )

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")
    assert response.text == provider_body
    assert len(requests) == 1
    upstream = json.loads(requests[0].content)
    assert upstream["stream"] is True
    assert upstream["stream_options"] == {"include_usage": True}
    assert requests[0].headers["authorization"] == "Bearer test-chat-key"
    task = _task_details(app, "stream-usage")
    assert task["status"] == "succeeded"
    assert task["result_metadata"] == {
        "usage": {"usage_known": True, "input_tokens": 12, "output_tokens": 4},
        "model": "test-model",
        "provider_request_id": "request-1",
    }
    assert "provider_response" not in task["result_metadata"]
    assert _quota_details(app, "ai_requests")[1:] == (Decimal("0E-8"), Decimal("1.00000000"))
    assert _quota_details(app, "ai_input_tokens")[1:] == (Decimal("0E-8"), Decimal("12.00000000"))
    assert _quota_details(app, "ai_output_tokens")[1:] == (Decimal("0E-8"), Decimal("4.00000000"))


def test_stream_chat_without_usage_settles_reserved_quota(make_ai_app):
    app = make_ai_app()
    app.state.provider.transport = httpx.MockTransport(lambda request: httpx.Response(
        200, headers={"content-type": "text/event-stream"},
        text='data: {"choices":[{"delta":{"content":"answer"}}]}\n\ndata: [DONE]\n\n',
    ))
    with TestClient(app) as client:
        response = client.post(
            "/v1/ai/chat/completions",
            headers=_auth_headers("stream-unknown-usage"),
            json={"messages": [{"role": "user", "content": "hello"}], "max_tokens": 20, "stream": True},
        )
    assert response.status_code == 200
    task = _task_details(app, "stream-unknown-usage")
    assert task["status"] == "succeeded_usage_unknown"
    assert task["result_metadata"]["usage"] == {"usage_known": False}
    assert _quota_details(app, "ai_requests")[1:] == (Decimal("0E-8"), Decimal("1.00000000"))
    assert _quota_details(app, "ai_input_tokens")[1:] == (Decimal("0E-8"), Decimal("128.00000000"))
    assert _quota_details(app, "ai_output_tokens")[1:] == (Decimal("0E-8"), Decimal("20.00000000"))
    assert all(event[2].get("usage_unknown") is True for event in _ledger_events(app, task["id"])
               if event[1] == "settle")


def test_stream_chat_upstream_500_releases_reservations_before_error_event(make_ai_app):
    app = make_ai_app()
    app.state.provider.transport = httpx.MockTransport(lambda request: httpx.Response(500, json={"error": "unavailable"}))
    with TestClient(app) as client:
        response = client.post(
            "/v1/ai/chat/completions",
            headers=_auth_headers("stream-upstream-500"),
            json={"messages": [{"role": "user", "content": "hello"}], "max_tokens": 20, "stream": True},
        )
    assert response.status_code == 200
    assert response.text == 'data: {"error":{"status":500,"message":"AI provider returned HTTP 500"}}\n\n'
    task = _task_details(app, "stream-upstream-500")
    assert task["status"] == "failed"
    assert task["error_code"] == "AI_PROVIDER_ERROR"
    assert all(_quota_details(app, resource)[1:] == (Decimal("0E-8"), Decimal("0E-8"))
               for resource in ("ai_requests", "ai_input_tokens", "ai_output_tokens"))
    assert sum(event[1] == "release" for event in _ledger_events(app, task["id"])) == 3


def test_stream_chat_midstream_network_error_requires_reconciliation(make_ai_app):
    class BrokenStream(httpx.AsyncByteStream):
        async def __aiter__(self):
            yield b'data: {"choices":[{"delta":{"content":"partial"}}]}\n\n'
            raise httpx.ReadError("connection lost")

        async def aclose(self):
            return None

    app = make_ai_app()
    app.state.provider.transport = httpx.MockTransport(lambda request: httpx.Response(
        200, headers={"content-type": "text/event-stream"}, stream=BrokenStream(),
    ))
    with TestClient(app) as client:
        response = client.post(
            "/v1/ai/chat/completions",
            headers=_auth_headers("stream-midstream-error"),
            json={"messages": [{"role": "user", "content": "hello"}], "max_tokens": 20, "stream": True},
        )
    assert response.status_code == 200
    assert 'data: {"choices":[{"delta":{"content":"partial"}}]}\n\n' in response.text
    assert '"error":{"status":503,"message":"AI provider stream failed; usage may require reconciliation"}' in response.text
    task = _task_details(app, "stream-midstream-error")
    assert task["status"] == "reconciliation_required"
    assert task["error_code"] == "AI_USAGE_UNKNOWN"
    assert all(_quota_details(app, resource)[1] > 0
               for resource in ("ai_requests", "ai_input_tokens", "ai_output_tokens"))
    assert not any(event[1] in ("release", "settle") for event in _ledger_events(app, task["id"]))


def test_completed_stream_replay_returns_conflict(make_ai_app):
    app = make_ai_app()
    calls = []

    def handle(request):
        calls.append(request)
        return httpx.Response(
            200, headers={"content-type": "text/event-stream"},
            text='data: {"choices":[],"usage":{"prompt_tokens":1,"completion_tokens":1}}\n\ndata: [DONE]\n\n',
        )

    app.state.provider.transport = httpx.MockTransport(handle)
    body = {"messages": [{"role": "user", "content": "hello"}], "max_tokens": 20, "stream": True}
    with TestClient(app) as client:
        first = client.post("/v1/ai/chat/completions", headers=_auth_headers("stream-replay"), json=body)
        replay = client.post("/v1/ai/chat/completions", headers=_auth_headers("stream-replay"), json=body)
    assert first.status_code == 200
    assert replay.status_code == 409
    assert replay.json()["detail"] == "stream responses cannot be replayed; start a new request"
    assert len(calls) == 1


def test_ocr_success_records_pages_and_settles_one_request(make_ai_app):
    app = make_ai_app()
    received = []
    provider_response = {"pages": [{"index": 0}], "usage_info": {"pages_processed": 1}}

    def handle(request):
        received.append(request)
        return httpx.Response(200, json=provider_response)

    app.state.ocr_provider.transport = httpx.MockTransport(handle)
    body = {"document": {"type": "document_url", "document_url": "https://documents.test/input.pdf"},
            "pages": [0], "include_image_base64": False}
    with TestClient(app) as client:
        response = client.post("/v1/ai/ocr", headers=_auth_headers("ocr-success"), json=body)
        ready = client.get("/health/ready")
        overview = client.get("/v1/admin/overview", headers={"Authorization": "Bearer test-token"})
    assert response.status_code == 200
    assert response.json() == provider_response
    assert ready.json()["ocr"] == "configured"
    assert overview.json()["integrations"]["ocr"] == "configured"
    assert len(received) == 1
    assert received[0].url.path == "/v1/ocr"
    assert received[0].headers["authorization"] == "Bearer test-ocr-key"
    assert json.loads(received[0].content) == {"model": "test-ocr-model", **body}
    task = _task_details(app, "ocr-success")
    assert task["kind"] == "ocr"
    assert task["status"] == "succeeded"
    assert task["result_metadata"]["pages_processed"] == 1
    assert _quota_details(app, "ai_requests")[1:] == (Decimal("0E-8"), Decimal("1.00000000"))
    assert _ledger_events(app, task["id"]) == [
        ("ai_requests", "reserve", {}),
        ("ai_requests", "settle", {"reserved": "1.00000000", "usage_unknown": False}),
    ]


def test_ocr_not_configured_returns_503(make_ai_app):
    app = make_ai_app(ocr_configured=False)
    body = {"document": {"type": "image_url", "image_url": "https://documents.test/image.png"}}
    with TestClient(app) as client:
        response = client.post("/v1/ai/ocr", headers=_auth_headers("ocr-unconfigured"), json=body)
        overview = client.get("/v1/admin/overview", headers={"Authorization": "Bearer test-token"})
    assert response.status_code == 503
    assert overview.json()["integrations"]["ocr"] == "not_configured"
    with app.state.sessions() as session:
        assert session.scalar(select(Task).where(Task.idempotency_key == "ocr-unconfigured")) is None


def test_ocr_provider_400_releases_reservation_and_fails_task(make_ai_app):
    app = make_ai_app()
    app.state.ocr_provider.transport = httpx.MockTransport(lambda request: httpx.Response(
        400, json={"error": {"message": "invalid document"}},
    ))
    body = {"document": {"type": "document_url", "document_url": "https://documents.test/input.pdf"}}
    with TestClient(app) as client:
        response = client.post("/v1/ai/ocr", headers=_auth_headers("ocr-provider-400"), json=body)
    assert response.status_code == 400
    task = _task_details(app, "ocr-provider-400")
    assert task["kind"] == "ocr"
    assert task["status"] == "failed"
    assert task["error_code"] == "OCR_PROVIDER_ERROR"
    assert _quota_details(app, "ai_requests")[1:] == (Decimal("0E-8"), Decimal("0E-8"))
    assert _ledger_events(app, task["id"]) == [("ai_requests", "reserve", {}), ("ai_requests", "release", {})]


def test_ocr_usage_can_be_resolved_from_the_task_center(make_ai_app):
    app = make_ai_app()
    app.state.ocr_provider.transport = httpx.MockTransport(lambda request: httpx.Response(500))
    body = {"document": {"type": "document_url", "document_url": "https://documents.test/input.pdf"}}
    with TestClient(app) as client:
        failed = client.post("/v1/ai/ocr", headers=_auth_headers("ocr-reconcile"), json=body)
    task = _task_details(app, "ocr-reconcile")
    with TestClient(app) as client:
        resolved = client.post(
            f"/v1/tasks/{task['id']}/resolve-ai-usage",
            headers={"Authorization": "Bearer test-token"},
            json={"decision": "charge_reserved"},
        )
    assert failed.status_code == 502
    assert task["status"] == "reconciliation_required"
    assert resolved.status_code == 200
    assert resolved.json()["status"] == "succeeded_usage_unknown"
    assert _quota_details(app, "ai_requests")[1:] == (Decimal("0E-8"), Decimal("1.00000000"))
    assert _quota_details(app, "ai_input_tokens")[1:] == (Decimal("0E-8"), Decimal("0E-8"))
    assert _quota_details(app, "ai_output_tokens")[1:] == (Decimal("0E-8"), Decimal("0E-8"))
