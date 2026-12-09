from dataclasses import replace
from decimal import Decimal
import importlib.util
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from alembic.migration import MigrationContext
from alembic.operations import Operations
import sqlalchemy as sa
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from control_plane import ledger
from control_plane.app import create_app
from control_plane.casdoor import CasdoorError
from control_plane.config import Settings
from control_plane.db import make_engine
from control_plane.models import AuditEvent, LedgerEvent, Membership, QuotaAccount, Task, Tenant, User


class FakeCasdoorAdmin:
    def __init__(self):
        self.users = {}
        self.calls = []
        self.create_error = None
        self.passwords = {}

    def create_user(self, *, username, display_name, email, password):
        self.calls.append(("create_user", username))
        if self.create_error:
            raise self.create_error
        if username in self.users:
            raise CasdoorError("user already exists")
        if any(user["email"].lower() == email.lower() for user in self.users.values()):
            raise CasdoorError("email already exists")
        self.users[username] = {
            "id": str(uuid4()),
            "owner": "cablesim",
            "name": username,
            "displayName": display_name,
            "email": email,
            "emailVerified": True,
            "isForbidden": False,
        }
        self.passwords[username] = password

    def get_user(self, username):
        self.calls.append(("get_user", username))
        if username not in self.users:
            raise CasdoorError("user not found")
        return dict(self.users[username])

    def set_password(self, username, password):
        self.calls.append(("set_password", username))
        self.passwords[username] = password

    def set_forbidden(self, username, forbidden):
        self.calls.append(("set_forbidden", username, forbidden))
        self.users[username]["isForbidden"] = forbidden

    def delete_user(self, username):
        self.calls.append(("delete_user", username))
        self.users.pop(username, None)


@pytest.fixture
def platform_env(monkeypatch, tmp_path):
    claims = {
        "iss": "https://issuer.test",
        "sub": "platform-admin-subject",
        "aud": "control-plane-test",
        "email": "platform-admin@example.test",
        "email_verified": True,
        "name": "Platform Administrator",
    }
    monkeypatch.setattr("control_plane.app.OIDCVerifier.verify", lambda self, token: dict(claims))
    base = Settings.from_env()
    quotas = dict(base.default_quotas)
    quotas.update({
        "ai_requests": (Decimal("10"), "request"),
        "ai_input_tokens": (Decimal("100"), "token"),
        "ai_output_tokens": (Decimal("50"), "token"),
    })
    settings = replace(
        base,
        database_url=f"sqlite:///{tmp_path / 'platform-users.sqlite'}",
        oidc_issuer="https://issuer.test",
        oidc_audience="control-plane-test",
        oidc_jwks_url="https://issuer.test/jwks",
        casdoor_url="https://identity.test",
        casdoor_client_id="cablesim-control-plane",
        casdoor_client_secret="test-server-secret",
        casdoor_organization="cablesim",
        casdoor_application="cablesim-workbench",
        default_quotas=quotas,
        auto_create_schema=True,
    )
    casdoor = FakeCasdoorAdmin()
    app = create_app(settings, engine=make_engine(settings.database_url), start_worker=False, casdoor_admin=casdoor)
    return app, casdoor, claims, settings


def _headers():
    return {"Authorization": "Bearer test-token"}


def _body(**overrides):
    return {
        "username": "new.user",
        "display_name": "New User",
        "email": "New.User@Example.Test",
        "password": "InitialPass123!",
        **overrides,
    }


def _make_platform_admin(client, app):
    response = client.get("/v1/me", headers=_headers())
    assert response.status_code == 200
    user_id = response.json()["user"]["id"]
    tenant_id = response.json()["selected_organization"]
    with app.state.sessions() as session:
        membership = session.scalar(select(Membership).where(
            Membership.user_id == user_id, Membership.tenant_id == tenant_id
        ))
        membership.role = "platform_admin"
        session.commit()
    return user_id, tenant_id


def _create_user(client, body=None):
    return client.post("/v1/platform/users", headers=_headers(), json=body or _body())


def test_platform_user_creation_lists_defaults_audits_and_reuses_oidc_identity(platform_env):
    app, casdoor, claims, settings = platform_env
    with TestClient(app) as client:
        admin_id, admin_tenant_id = _make_platform_admin(client, app)
        response = _create_user(client, _body(quotas={"ai_requests": "25"}))
        assert response.status_code == 200
        created = response.json()["user"]
        assert created["username"] == "new.user"
        assert created["email"] == "new.user@example.test"
        assert created["role"] == "member"
        assert created["tenant_name"] == "New User 的工作区"
        account_by_resource = {quota["resource"]: quota for quota in created["quota"]}
        for resource, (default_value, unit) in settings.default_quotas.items():
            expected = Decimal("25") if resource == "ai_requests" else default_value
            assert account_by_resource[resource]["unit"] == unit
            assert Decimal(account_by_resource[resource]["granted"]) == ledger.amount(expected)
        assert casdoor.passwords["new.user"] == "InitialPass123!"

        defaults = client.get("/v1/platform/users/defaults", headers=_headers())
        assert defaults.status_code == 200
        assert {quota["resource"] for quota in defaults.json()["quotas"]} == set(settings.default_quotas)
        users = client.get("/v1/platform/users", headers=_headers())
        assert users.status_code == 200
        assert {user["user_id"] for user in users.json()["users"]} == {admin_id, created["user_id"]}

        with app.state.sessions() as session:
            audit = session.scalar(select(AuditEvent).where(
                AuditEvent.action == "platform_user.created",
                AuditEvent.target_id == created["user_id"],
            ))
            assert audit.tenant_id == admin_tenant_id
            assert audit.actor_id == admin_id
            assert "password" not in audit.event_metadata
            tenant_count = session.scalar(select(func.count()).select_from(Tenant))
            provision_grant = session.scalar(select(LedgerEvent).where(
                LedgerEvent.tenant_id == created["tenant_id"],
                LedgerEvent.resource == "ai_requests",
                LedgerEvent.event_type == "grant",
            ))
            assert provision_grant.reason == "管理员创建账号分配"

        claims.update({
            "sub": casdoor.users["new.user"]["id"],
            "email": "new.user@example.test",
            "name": "New User",
        })
        login = client.get("/v1/me", headers=_headers())
        assert login.status_code == 200
        assert login.json()["user"]["id"] == created["user_id"]
        with app.state.sessions() as session:
            assert session.scalar(select(func.count()).select_from(Tenant)) == tenant_count
            membership = session.scalar(select(Membership).where(
                Membership.user_id == created["user_id"], Membership.tenant_id == created["tenant_id"]
            ))
            assert membership.role == "member"


def test_duplicate_username_or_email_returns_409_without_second_casdoor_create(platform_env):
    app, casdoor, _, _ = platform_env
    with TestClient(app) as client:
        _make_platform_admin(client, app)
        assert _create_user(client).status_code == 200
        create_calls = [call for call in casdoor.calls if call[0] == "create_user"]
        assert _create_user(client, _body(username="NEW.USER", email="other@example.test")).status_code == 409
        assert _create_user(client, _body(username="another.user")).status_code == 409
        assert [call for call in casdoor.calls if call[0] == "create_user"] == create_calls


def test_casdoor_creation_failure_does_not_create_local_user(platform_env):
    app, casdoor, _, _ = platform_env
    casdoor.create_error = CasdoorError("Casdoor unavailable")
    with TestClient(app) as client:
        _make_platform_admin(client, app)
        response = _create_user(client)
        assert response.status_code == 502
        assert response.json()["detail"] == "Casdoor user-management request failed"
        with app.state.sessions() as session:
            assert session.scalar(select(User).where(User.username == "new.user")) is None


def test_casdoor_duplicate_error_maps_to_conflict(platform_env):
    app, casdoor, _, _ = platform_env
    casdoor.users["new.user"] = {"id": str(uuid4()), "email": "another@example.test"}
    with TestClient(app) as client:
        _make_platform_admin(client, app)
        response = _create_user(client)
    assert response.status_code == 409


def test_local_commit_failure_compensates_by_deleting_casdoor_user(platform_env, monkeypatch):
    app, casdoor, _, _ = platform_env
    with TestClient(app) as client:
        _make_platform_admin(client, app)
        def fail_commit(session):
            raise RuntimeError("simulated local commit failure")
        monkeypatch.setattr(Session, "commit", fail_commit)
        response = _create_user(client)
        assert response.status_code == 500
        assert ("delete_user", "new.user") in casdoor.calls
        with app.state.sessions() as session:
            assert session.scalar(select(User).where(User.username == "new.user")) is None
            assert session.scalar(select(func.count()).select_from(Tenant)) == 1


def test_platform_user_quota_adjustment_handles_idempotency_and_used_quota(platform_env):
    app, _, _, _ = platform_env
    with TestClient(app) as client:
        admin_id, admin_tenant_id = _make_platform_admin(client, app)
        created = _create_user(client, _body(quotas={"ai_requests": "20"})).json()["user"]
        path = f"/v1/platform/users/{created['user_id']}/quota"

        def set_quota(granted, key):
            return client.put(path, headers={**_headers(), "Idempotency-Key": key},
                              json={"resource": "ai_requests", "granted": str(granted),
                                    "reason": "管理员调整额度"})

        increased = set_quota(30, "quota-up")
        assert increased.status_code == 200
        assert increased.json()["quota"]["granted"] == "30.00000000"
        replay = set_quota(30, "quota-up")
        assert replay.status_code == 200
        assert replay.json()["quota"]["granted"] == "30.00000000"
        conflict = set_quota(40, "quota-up")
        assert conflict.status_code == 409
        decreased = set_quota(25, "quota-down")
        assert decreased.status_code == 200
        no_op = set_quota(25, "quota-no-op")
        assert no_op.status_code == 200
        assert no_op.json()["quota"]["granted"] == "25.00000000"
        assert client.put(path, headers=_headers(), json={
            "resource": "ai_requests", "granted": "25", "reason": "管理员调整额度",
        }).status_code == 422

        with app.state.sessions() as session:
            task = Task(
                tenant_id=created["tenant_id"],
                user_id=created["user_id"],
                kind="ai",
                status="succeeded",
                idempotency_key="quota-usage-task",
            )
            session.add(task)
            session.flush()
            ledger.reserve(
                session, tenant_id=created["tenant_id"], user_id=created["user_id"],
                resource="ai_requests", unit="request", value=Decimal("12"),
                idempotency_key=f"{task.id}:reserve:ai_requests", task_id=task.id,
            )
            ledger.settle(
                session, tenant_id=created["tenant_id"], user_id=created["user_id"],
                resource="ai_requests", unit="request", reserved_value=Decimal("12"),
                actual_value=Decimal("12"), idempotency_key=f"{task.id}:settle:ai_requests",
                task_id=task.id,
            )
            session.commit()
        below_used = set_quota(10, "quota-below-used")
        assert below_used.status_code == 409
        with app.state.sessions() as session:
            account = session.scalar(select(QuotaAccount).where(
                QuotaAccount.tenant_id == created["tenant_id"],
                QuotaAccount.resource == "ai_requests",
            ))
            assert account.granted == Decimal("25.00000000")
            adjust_count = session.scalar(select(func.count()).select_from(LedgerEvent).where(
                LedgerEvent.tenant_id == created["tenant_id"], LedgerEvent.event_type == "adjust",
            ))
            assert adjust_count == 2
            audits = session.scalars(select(AuditEvent).where(
                AuditEvent.action == "platform_user.quota_adjusted",
                AuditEvent.target_id == created["user_id"],
            )).all()
            assert len(audits) == 2
            assert all(event.tenant_id == admin_tenant_id and event.actor_id == admin_id for event in audits)


def test_platform_admin_can_reset_disable_and_enable_user_but_not_self(platform_env):
    app, casdoor, claims, _ = platform_env
    with TestClient(app) as client:
        admin_id, admin_tenant_id = _make_platform_admin(client, app)
        created = _create_user(client).json()["user"]
        user_id, username = created["user_id"], created["username"]
        reset = client.post(f"/v1/platform/users/{user_id}/password", headers=_headers(),
                            json={"password": "NewPassword123!"})
        assert reset.status_code == 200
        assert casdoor.passwords[username] == "NewPassword123!"

        disabled = client.post(f"/v1/platform/users/{user_id}/disable", headers=_headers())
        assert disabled.status_code == 200
        assert casdoor.users[username]["isForbidden"] is True
        with app.state.sessions() as session:
            assert session.get(User, user_id).active is False

        claims.update({
            "sub": casdoor.users[username]["id"],
            "email": created["email"],
            "name": created["display_name"],
        })
        assert client.get("/v1/me", headers=_headers()).status_code == 401
        claims.update({
            "sub": "platform-admin-subject",
            "email": "platform-admin@example.test",
            "name": "Platform Administrator",
        })

        enabled = client.post(f"/v1/platform/users/{user_id}/enable", headers=_headers())
        assert enabled.status_code == 200
        assert casdoor.users[username]["isForbidden"] is False
        assert client.post(f"/v1/platform/users/{admin_id}/disable", headers=_headers()).status_code == 409
        with app.state.sessions() as session:
            events = session.scalars(select(AuditEvent).where(
                AuditEvent.target_id == user_id,
                AuditEvent.action.in_((
                    "platform_user.password_reset", "platform_user.disabled", "platform_user.enabled",
                )),
            )).all()
            actions = {event.action for event in events}
            assert actions == {
                "platform_user.password_reset", "platform_user.disabled", "platform_user.enabled",
            }
            assert all(event.tenant_id == admin_tenant_id and event.actor_id == admin_id for event in events)


def test_non_platform_admin_is_forbidden(platform_env):
    app, _, _, _ = platform_env
    with TestClient(app) as client:
        _make_platform_admin(client, app)
        with app.state.sessions() as session:
            membership = session.scalar(select(Membership).where(Membership.role == "platform_admin"))
            membership.role = "org_admin"
            session.commit()
        assert client.get("/v1/platform/users", headers=_headers()).status_code == 403
        assert _create_user(client).status_code == 403


def test_user_management_readiness_and_endpoints_require_casdoor_config(platform_env, tmp_path):
    _, casdoor, claims, settings = platform_env
    settings = replace(
        settings,
        database_url=f"sqlite:///{tmp_path / 'unconfigured-users.sqlite'}",
        casdoor_url="",
        casdoor_client_id="",
        casdoor_client_secret="",
    )
    app = create_app(settings, engine=make_engine(settings.database_url), start_worker=False, casdoor_admin=casdoor)
    with TestClient(app) as client:
        _make_platform_admin(client, app)
        assert client.get("/health/ready").json()["user_admin"] == "not_configured"
        assert client.get("/v1/admin/overview", headers=_headers()).json()["integrations"]["user_admin"] == "not_configured"
        assert client.get("/v1/platform/users", headers=_headers()).status_code == 503


def test_casdoor_settings_trim_url_and_use_platform_defaults(monkeypatch):
    monkeypatch.setenv("CABLESIM_CASDOOR_URL", "https://identity.test///")
    monkeypatch.setenv("CABLESIM_CASDOOR_CLIENT_ID", "server-app")
    monkeypatch.setenv("CABLESIM_CASDOOR_CLIENT_SECRET", "server-secret")
    monkeypatch.delenv("CABLESIM_CASDOOR_ORGANIZATION", raising=False)
    monkeypatch.delenv("CABLESIM_CASDOOR_APPLICATION", raising=False)
    settings = Settings.from_env()
    assert settings.casdoor_url == "https://identity.test"
    assert settings.user_admin_configured
    assert settings.casdoor_organization == "cablesim"
    assert settings.casdoor_application == "cablesim-workbench"


def test_username_migration_adds_nullable_column_and_is_safe_to_reapply(tmp_path):
    database_url = f"sqlite:///{tmp_path / 'legacy-users.sqlite'}"
    engine = make_engine(database_url)
    with engine.begin() as connection:
        connection.exec_driver_sql(
            "CREATE TABLE users (id VARCHAR(36) PRIMARY KEY, issuer VARCHAR(512) NOT NULL, "
            "subject VARCHAR(512) NOT NULL, email VARCHAR(320) NOT NULL, display_name VARCHAR(160) NOT NULL, "
            "active BOOLEAN NOT NULL, created_at DATETIME NOT NULL)"
        )
    path = Path(__file__).parents[1] / "migrations" / "versions" / "0002_platform_users.py"
    spec = importlib.util.spec_from_file_location("platform_users_migration", path)
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)

    for _ in range(2):
        with engine.begin() as connection:
            context = MigrationContext.configure(connection)
            with Operations.context(context):
                migration.upgrade()

    columns = {column["name"]: column for column in sa.inspect(engine).get_columns("users")}
    indexes = {index["name"]: index for index in sa.inspect(engine).get_indexes("users")}
    assert columns["username"]["nullable"] is True
    assert bool(indexes["uq_users_username"]["unique"]) is True
    engine.dispose()
