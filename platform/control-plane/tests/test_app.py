from dataclasses import replace

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from control_plane.app import HpcJobRequest, create_app
from control_plane.config import Settings
from control_plane.db import make_engine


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
