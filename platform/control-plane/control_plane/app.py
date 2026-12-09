from __future__ import annotations

from datetime import timedelta
from decimal import Decimal
from hashlib import sha256
from pathlib import Path
from secrets import token_urlsafe
from threading import Event, Thread
import json
import re

from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import func, select, update, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from . import ledger
from .config import Settings
from .db import make_engine, make_session_factory
from .identity import AuthenticationError, OIDCVerifier, accept_invitation, provision_user
from .models import AuditEvent, Base, Invitation, LedgerEvent, Membership, QuotaAccount, Task, Tenant, User, now_utc, new_id
from .providers import OpenAICompatibleProvider, ProviderError, ProviderNotConfigured
from .scheduler import SlurmAdapter


class Context:
    def __init__(self, user, tenant, membership):
        self.user, self.tenant, self.membership = user, tenant, membership


class InvitationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: str = Field(min_length=3, max_length=320)
    role: str = "member"


class AcceptInvitationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    token: str = Field(min_length=20, max_length=200)


class AdjustmentRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    resource: str = Field(min_length=1, max_length=64)
    unit: str = Field(min_length=1, max_length=32)
    delta: Decimal
    reason: str = Field(min_length=5, max_length=500)


class RoleRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    role: str


class ResolveUsageRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    decision: str

    @model_validator(mode="after")
    def validate_decision(self):
        if self.decision not in ("charge_reserved", "release_reserved"):
            raise ValueError("decision must be charge_reserved or release_reserved")
        return self


class ChatMessage(BaseModel):
    model_config = ConfigDict(extra="forbid")
    role: str
    content: str = Field(min_length=1, max_length=32768)

    @model_validator(mode="after")
    def validate_role(self):
        if self.role not in ("user", "assistant"):
            raise ValueError("only user and assistant messages are accepted")
        return self


class ChatRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    model: str | None = None
    messages: list[ChatMessage] = Field(min_length=1, max_length=40)
    max_tokens: int = Field(default=1024, ge=1, le=32768)


class HpcJobRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    plugin_id: str = Field(pattern=r"^[a-z][a-z0-9.-]{1,127}$")
    capability: str = Field(pattern=r"^[a-z][a-z0-9-]{0,63}$")
    cases: list[dict] = Field(min_length=1, max_length=100)
    timeout_s: int = Field(default=3600, ge=1, le=86400)

    @model_validator(mode="after")
    def safe_payload(self):
        forbidden = {"command", "shell", "script", "executable", "cwd", "remote_path", "ssh_command"}
        def walk(value):
            if isinstance(value, dict):
                for key, item in value.items():
                    if str(key).lower() in forbidden:
                        raise ValueError("client payload contains a forbidden execution field")
                    walk(item)
            elif isinstance(value, list):
                for item in value:
                    walk(item)
        walk(self.cases)
        if len(json.dumps([case.model_dump() if hasattr(case, "model_dump") else case for case in self.cases],
                          ensure_ascii=False).encode("utf-8")) > 2_000_000:
            raise ValueError("HPC request exceeds 2 MB")
        return self


def create_app(settings=None, *, engine=None, start_worker=True):
    settings = settings or Settings.from_env()
    engine = engine or make_engine(settings.database_url)
    sessions = make_session_factory(engine)
    verifier, provider, scheduler = OIDCVerifier(settings), OpenAICompatibleProvider(settings), SlurmAdapter(settings)
    app = FastAPI(title="CableSimPro Control Plane", version="0.2.0")
    app.state.engine, app.state.sessions, app.state.settings = engine, sessions, settings
    bearer = HTTPBearer(auto_error=False)
    stop_event = Event()
    worker_threads = []

    if settings.auto_create_schema and settings.database_url.startswith("sqlite"):
        Base.metadata.create_all(engine)

    def db_session():
        with sessions() as session:
            yield session

    def context_dependency(credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
                           tenant_id: str | None = Header(default=None, alias="X-Tenant-ID"),
                           session: Session = Depends(db_session)):
        if credentials is None or credentials.scheme.lower() != "bearer":
            raise HTTPException(401, "Bearer OIDC access token required", headers={"WWW-Authenticate": "Bearer"})
        try:
            claims = verifier.verify(credentials.credentials)
            with session.begin():
                user = provision_user(session, claims, settings)
                memberships = session.scalars(select(Membership).where(
                    Membership.user_id == user.id, Membership.active.is_(True))).all()
                membership = next((m for m in memberships if m.tenant_id == tenant_id), None) if tenant_id else (
                    memberships[0] if len(memberships) == 1 else None)
                if membership is None:
                    raise HTTPException(403, "X-Tenant-ID must identify an active organization membership")
                tenant = session.get(Tenant, membership.tenant_id)
                if tenant is None or tenant.status != "active":
                    raise HTTPException(403, "organization is not active")
                return Context(user, tenant, membership)
        except AuthenticationError as exc:
            status = 503 if "not configured" in str(exc).lower() else 401
            raise HTTPException(status, str(exc)) from None
        except IntegrityError:
            session.rollback()
            raise HTTPException(409, "identity provisioning conflict; retry the request") from None

    def require_admin(context):
        if context.membership.role not in ("org_admin", "platform_admin"):
            raise HTTPException(403, "organization administrator role required")

    @app.get("/health/live")
    def live():
        return {"status": "alive"}

    @app.get("/health/ready")
    def ready(session: Session = Depends(db_session)):
        try:
            session.execute(text("SELECT 1"))
            db_status = "ready"
        except Exception:
            db_status = "unavailable"
        slurm_state = scheduler.configuration()
        return {"status": "ready" if db_status == "ready" else "degraded", "database": db_status,
                "oidc": "configured" if settings.oidc_configured else "not_configured",
                "ai_provider": "configured" if settings.ai_configured else "not_configured",
                "slurm": slurm_state["status"]}

    @app.get("/v1/me")
    def me(context=Depends(context_dependency), session: Session = Depends(db_session)):
        memberships = session.scalars(select(Membership).where(
            Membership.user_id == context.user.id, Membership.active.is_(True))).all()
        return {"user": {"id": context.user.id, "email": context.user.email, "display_name": context.user.display_name},
                "organizations": [{"id": m.tenant_id, "role": m.role,
                                   "name": session.get(Tenant, m.tenant_id).name if session.get(Tenant, m.tenant_id) else ""}
                                  for m in memberships],
                "selected_organization": context.tenant.id, "plan": context.tenant.plan_code}

    @app.get("/v1/quota")
    def quota(context=Depends(context_dependency), session: Session = Depends(db_session)):
        rows = session.scalars(select(QuotaAccount).where(QuotaAccount.tenant_id == context.tenant.id)
                               .order_by(QuotaAccount.resource)).all()
        return {"tenant_id": context.tenant.id, "plan": context.tenant.plan_code, "accounts": [
            {"resource": r.resource, "unit": r.unit, "granted": str(r.granted), "reserved": str(r.reserved),
             "consumed": str(r.consumed), "available": str(r.granted-r.reserved-r.consumed), "version": r.version}
            for r in rows]}

    @app.get("/v1/ledger")
    def ledger_history(limit: int = 100, context=Depends(context_dependency), session: Session = Depends(db_session)):
        rows = session.scalars(select(LedgerEvent).where(LedgerEvent.tenant_id == context.tenant.id)
            .order_by(LedgerEvent.created_at.desc()).limit(min(max(limit, 1), 500))).all()
        return {"events": [{"id": r.id, "user_id": r.user_id, "task_id": r.task_id, "resource": r.resource,
            "type": r.event_type, "amount": str(r.amount), "unit": r.unit, "reason": r.reason,
            "metadata": r.event_metadata, "created_at": r.created_at.isoformat()} for r in rows]}

    @app.post("/v1/invitations")
    def invite(body: InvitationRequest, context=Depends(context_dependency), session: Session = Depends(db_session)):
        require_admin(context)
        if body.role not in ("member", "project_admin"):
            raise HTTPException(422, "unsupported invitation role")
        raw = token_urlsafe(32)
        row = Invitation(tenant_id=context.tenant.id, email=body.email.lower(), role=body.role,
            token_hash=sha256(raw.encode()).hexdigest(), expires_at=now_utc()+timedelta(days=7), created_by=context.user.id)
        session.add(row)
        session.flush()
        session.add(AuditEvent(tenant_id=context.tenant.id, actor_id=context.user.id, action="invitation.created",
            target_type="invitation", target_id=row.id, event_metadata={"email": row.email, "role": row.role}))
        session.commit()
        return {"invitation_token": raw, "expires_at": row.expires_at.isoformat(), "tenant_id": row.tenant_id, "role": row.role}

    @app.post("/v1/invitations/accept")
    def accept(body: AcceptInvitationRequest, context=Depends(context_dependency), session: Session = Depends(db_session)):
        try:
            invitation = accept_invitation(session, user=context.user, token_hash=sha256(body.token.encode()).hexdigest())
            session.add(AuditEvent(tenant_id=invitation.tenant_id, actor_id=context.user.id, action="invitation.accepted",
                target_type="membership", target_id=context.user.id, event_metadata={"role": invitation.role}))
            session.commit()
        except AuthenticationError as exc:
            session.rollback()
            raise HTTPException(400, str(exc)) from None
        return {"accepted": True}

    @app.get("/v1/admin/overview")
    def admin_overview(context=Depends(context_dependency), session: Session = Depends(db_session)):
        member_count = session.scalar(select(func.count()).select_from(Membership).where(
            Membership.tenant_id == context.tenant.id, Membership.active.is_(True))) or 0
        task_count = session.scalar(select(func.count()).select_from(Task).where(Task.tenant_id == context.tenant.id)) or 0
        failed_count = session.scalar(select(func.count()).select_from(Task).where(
            Task.tenant_id == context.tenant.id, Task.status.in_(("failed", "reconciliation_required")))) or 0
        accounts = session.scalars(select(QuotaAccount).where(QuotaAccount.tenant_id == context.tenant.id)).all()
        return {"organization": {"id": context.tenant.id, "name": context.tenant.name, "plan": context.tenant.plan_code},
            "members": member_count, "tasks": task_count, "failed_or_reconcile": failed_count,
            "quota": [{"resource": a.resource, "unit": a.unit, "granted": str(a.granted),
                       "reserved": str(a.reserved), "consumed": str(a.consumed),
                       "available": str(a.granted-a.reserved-a.consumed)} for a in accounts],
            "integrations": {"oidc": "configured" if settings.oidc_configured else "not_configured",
                "ai": "configured" if settings.ai_configured else "not_configured",
                "slurm": scheduler.configuration()["status"]},
            "model_registry": [{"id": model, "provider": "openai-compatible", "enabled": settings.ai_configured,
                "pricing": "not_configured"} for model in settings.ai_allowed_models]}

    @app.get("/v1/admin/members")
    def admin_members(context=Depends(context_dependency), session: Session = Depends(db_session)):
        require_admin(context)
        rows = session.execute(select(Membership, User).join(User, User.id == Membership.user_id).where(
            Membership.tenant_id == context.tenant.id).order_by(Membership.created_at)).all()
        return {"members": [{"user_id": u.id, "email": u.email, "display_name": u.display_name,
            "role": m.role, "active": m.active and u.active, "joined_at": m.created_at.isoformat()}
            for m, u in rows]}

    @app.put("/v1/admin/members/{user_id}/role")
    def admin_member_role(user_id: str, body: RoleRequest, context=Depends(context_dependency),
                          session: Session = Depends(db_session)):
        require_admin(context)
        if body.role not in ("org_admin", "project_admin", "member"):
            raise HTTPException(422, "unsupported organization role")
        member = session.scalar(select(Membership).where(Membership.tenant_id == context.tenant.id,
                                                          Membership.user_id == user_id))
        if member is None:
            raise HTTPException(404, "member not found in this organization")
        if member.user_id == context.user.id and body.role != "org_admin":
            raise HTTPException(409, "cannot remove your own organization administrator role")
        previous_role = member.role
        member.role = body.role
        session.add(AuditEvent(tenant_id=context.tenant.id, actor_id=context.user.id, action="membership.role_changed",
            target_type="membership", target_id=user_id, event_metadata={"from": previous_role, "to": body.role}))
        session.commit()
        return {"user_id": user_id, "role": member.role}

    @app.post("/v1/admin/members/{user_id}/disable")
    def disable_member(user_id: str, context=Depends(context_dependency), session: Session = Depends(db_session)):
        require_admin(context)
        if user_id == context.user.id:
            raise HTTPException(409, "cannot disable your own active organization membership")
        member = session.scalar(select(Membership).where(
            Membership.tenant_id == context.tenant.id, Membership.user_id == user_id))
        if member is None:
            raise HTTPException(404, "member not found in this organization")
        member.active = False
        session.add(AuditEvent(tenant_id=context.tenant.id, actor_id=context.user.id, action="membership.disabled",
            target_type="membership", target_id=user_id, event_metadata={}))
        session.commit()
        return {"user_id": user_id, "active": False}

    @app.get("/v1/admin/audit")
    def admin_audit(limit: int = 250, context=Depends(context_dependency), session: Session = Depends(db_session)):
        require_admin(context)
        rows = session.scalars(select(AuditEvent).where(AuditEvent.tenant_id == context.tenant.id)
            .order_by(AuditEvent.created_at.desc()).limit(min(max(limit, 1), 500))).all()
        return {"events": [{"id": row.id, "actor_id": row.actor_id, "action": row.action,
            "target_type": row.target_type, "target_id": row.target_id, "metadata": row.event_metadata,
            "created_at": row.created_at.isoformat()} for row in rows]}

    @app.post("/v1/admin/quota/adjust")
    def adjust(body: AdjustmentRequest, idempotency_key: str = Header(alias="Idempotency-Key"),
               context=Depends(context_dependency), session: Session = Depends(db_session)):
        require_admin(context)
        if not idempotency_key or len(idempotency_key) > 200:
            raise HTTPException(422, "valid Idempotency-Key required")
        try:
            event = ledger.adjust(session, tenant_id=context.tenant.id, resource=body.resource, unit=body.unit,
                delta=body.delta, idempotency_key=idempotency_key, actor_id=context.user.id, reason=body.reason)
            session.commit()
        except (ValueError, ledger.IdempotencyConflict) as exc:
            session.rollback()
            raise HTTPException(409, str(exc)) from None
        return {"event_id": event.id, "resource": event.resource, "amount": str(event.amount)}

    @app.get("/v1/admin/analytics")
    def admin_analytics(context=Depends(context_dependency), session: Session = Depends(db_session)):
        require_admin(context)
        since = now_utc() - timedelta(days=30)
        rows = session.scalars(select(LedgerEvent).where(
            LedgerEvent.tenant_id == context.tenant.id, LedgerEvent.created_at >= since,
            LedgerEvent.event_type.in_(("settle", "grant", "adjust"))).order_by(LedgerEvent.created_at)).all()
        daily = {}
        totals = {}
        for row in rows:
            day = row.created_at.date().isoformat()
            key = (row.resource, row.event_type)
            totals[key] = totals.get(key, Decimal("0")) + row.amount
            daily.setdefault(day, {})
            daily[day][row.resource] = daily[day].get(row.resource, Decimal("0")) + (row.amount if row.event_type == "settle" else Decimal("0"))
        ai_tasks = session.scalars(select(Task).where(
            Task.tenant_id == context.tenant.id, Task.kind == "ai", Task.created_at >= since,
            Task.status.in_(("succeeded", "succeeded_usage_unknown")))).all()
        models = {}
        for task in ai_tasks:
            model = str(task.request_metadata.get("model") or "unknown")
            usage = task.result_metadata.get("usage") or {}
            row = models.setdefault(model, {"model": model, "requests": 0, "input_tokens": 0, "output_tokens": 0, "usage_unknown": 0})
            row["requests"] += 1
            if usage.get("usage_known"):
                row["input_tokens"] += int(usage.get("input_tokens", 0))
                row["output_tokens"] += int(usage.get("output_tokens", 0))
            else:
                row["usage_unknown"] += 1
        return {"days": [{"date": day, **{k: str(v) for k, v in values.items()}} for day, values in sorted(daily.items())],
                "totals": [{"resource": resource, "event_type": event, "amount": str(value)}
                           for (resource, event), value in sorted(totals.items())],
                "models": list(models.values())}

    @app.post("/v1/ai/chat/completions")
    async def chat(body: ChatRequest, idempotency_key: str = Header(alias="Idempotency-Key"),
                   context=Depends(context_dependency), session: Session = Depends(db_session)):
        if not idempotency_key or len(idempotency_key) > 160:
            raise HTTPException(422, "valid Idempotency-Key required")
        if body.messages[-1].role != "user":
            raise HTTPException(422, "the final chat message must be from the user")
        estimated_bytes = sum(len(message.content.encode("utf-8")) for message in body.messages)
        if estimated_bytes > settings.ai_max_input_tokens * 3:
            raise HTTPException(413, {"code": "INPUT_LIMIT", "message": "AI input exceeds the configured conservative byte limit"})
        model = body.model or settings.ai_model
        try:
            provider.validate(model, body.max_tokens)
        except ProviderNotConfigured as exc:
            raise HTTPException(503, str(exc)) from None
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from None

        request_digest = sha256(json.dumps(body.model_dump(), sort_keys=True, ensure_ascii=False).encode()).hexdigest()
        existing = session.scalar(select(Task).where(Task.tenant_id == context.tenant.id,
                                                       Task.idempotency_key == idempotency_key))
        if existing:
            if (existing.kind == "ai" and existing.user_id == context.user.id
                    and existing.request_metadata.get("request_sha256") == request_digest
                    and existing.status in ("succeeded", "succeeded_usage_unknown")):
                return existing.result_metadata["provider_response"]
            raise HTTPException(409, "idempotency key already used; request must be reconciled")

        task_id = new_id()
        reserves = {"ai_requests": ("request", Decimal(1)),
                    "ai_input_tokens": ("token", Decimal(settings.ai_max_input_tokens)),
                    "ai_output_tokens": ("token", Decimal(body.max_tokens))}
        task = Task(id=task_id, tenant_id=context.tenant.id, user_id=context.user.id, kind="ai",
                    status="created", idempotency_key=idempotency_key,
                    request_metadata={"model": model, "max_tokens": body.max_tokens, "request_sha256": request_digest,
                                      "quota_reservation": {resource: str(value) for resource, (unit, value) in reserves.items()}})
        session.add(task)
        try:
            session.flush()
            for resource, (unit, value) in reserves.items():
                ledger.reserve(session, tenant_id=context.tenant.id, user_id=context.user.id, resource=resource,
                    unit=unit, value=value, idempotency_key=f"{task_id}:reserve:{resource}", task_id=task_id)
            task.status = "quota_reserved"
            session.commit()
        except (ledger.QuotaExceeded, ValueError, IntegrityError) as exc:
            session.rollback()
            if isinstance(exc, ledger.QuotaExceeded):
                raise HTTPException(402, {"code": "QUOTA_EXCEEDED", "resource": exc.resource,
                    "available": str(exc.available), "requested": str(exc.requested)}) from None
            raise HTTPException(409, "quota reservation or idempotency conflict") from None

        messages = [message.model_dump() for message in body.messages]
        try:
            response, usage = await provider.complete(model=model, messages=messages, max_tokens=body.max_tokens)
        except ProviderError as exc:
            task = session.get(Task, task_id)
            if exc.uncertain:
                task.status, task.error_code = "reconciliation_required", "AI_USAGE_UNKNOWN"
                task.result_metadata = {"message": exc.message, "reconciliation_required": True}
            else:
                for resource, (unit, value) in reserves.items():
                    ledger.release(session, tenant_id=context.tenant.id, user_id=context.user.id, resource=resource, unit=unit,
                        reserved_value=value, idempotency_key=f"{task_id}:release:{resource}", task_id=task_id, reason="provider_failed")
                task.status, task.error_code = "failed", "AI_PROVIDER_ERROR"
            session.commit()
            raise HTTPException(exc.status, exc.message) from None

        known = usage.get("usage_known", False)
        actual = {"ai_requests": Decimal(1),
                  "ai_input_tokens": Decimal(usage["input_tokens"]) if known else reserves["ai_input_tokens"][1],
                  "ai_output_tokens": Decimal(usage["output_tokens"]) if known else reserves["ai_output_tokens"][1]}
        for resource, (unit, reserved) in reserves.items():
            ledger.settle(session, tenant_id=context.tenant.id, user_id=context.user.id, resource=resource, unit=unit,
                reserved_value=reserved, actual_value=actual[resource], idempotency_key=f"{task_id}:settle:{resource}",
                task_id=task_id, usage_unknown=not known)
        task = session.get(Task, task_id)
        task.status = "succeeded" if known else "succeeded_usage_unknown"
        task.external_id = usage.get("provider_request_id")
        task.result_metadata = {"provider_response": response, "usage": usage}
        session.commit()
        return response

    @app.get("/v1/hpc/status")
    def hpc_status(context=Depends(context_dependency)):
        status = scheduler.configuration()
        return {"status": status["status"], "configured": status["configured"], "connected": status["connected"]}

    @app.post("/v1/hpc/check")
    def hpc_check(context=Depends(context_dependency)):
        require_admin(context)
        return scheduler.check()

    @app.get("/v1/admin/hpc/metrics")
    def hpc_metrics(context=Depends(context_dependency)):
        require_admin(context)
        return scheduler.metrics()

    @app.get("/v1/hpc/catalog")
    def hpc_catalog(context=Depends(context_dependency)):
        status = scheduler.configuration()
        if status["status"] != "configured":
            return {"status": status["status"], "plugins": []}
        try:
            from backend.kernel.hpc_executor import HpcExecutor
            from backend.plugin_host.registry import Registry
            executor = HpcExecutor(profile=Path(settings.slurm_profile).expanduser())
            rows = []
            for plugin in Registry().plugins.values():
                capabilities = [cap.id for cap in plugin.manifest.capabilities
                                if executor.required(plugin.manifest.id, cap.id)]
                if capabilities:
                    plugin.verify()
                    rows.append({"plugin_id": plugin.manifest.id, "version": plugin.manifest.version,
                                 "capabilities": sorted(capabilities)})
            return {"status": "ready", "plugins": rows}
        except Exception as exc:
            raise HTTPException(503, str(getattr(exc, "message", exc))[:500]) from None

    @app.post("/v1/hpc/jobs")
    def hpc_submit(body: HpcJobRequest, idempotency_key: str = Header(alias="Idempotency-Key"),
                   context=Depends(context_dependency), session: Session = Depends(db_session)):
        if not idempotency_key or len(idempotency_key) > 160:
            raise HTTPException(422, "valid Idempotency-Key required")
        status = scheduler.configuration()
        if status["status"] != "configured":
            raise HTTPException(503, {"code": "SLURM_NOT_CONFIGURED", "status": status["status"]})
        try:
            from backend.kernel.batch_slurm import allocation_estimate
            from backend.kernel.hpc_executor import HpcExecutor
            from backend.plugin_host.registry import Registry
            plugin = Registry().get(body.plugin_id)
            plugin.verify()
            if not plugin.manifest.capability(body.capability):
                raise ValueError("unknown plugin capability")
            executor = HpcExecutor(profile=Path(settings.slurm_profile).expanduser())
            if not executor.required(body.plugin_id, body.capability):
                raise HTTPException(403, "plugin/capability is not allowlisted for Slurm by the administrator")
            profile = json.loads(Path(settings.slurm_profile).expanduser().read_text("utf-8"))
            resources = HpcExecutor.resources(plugin.manifest, len(body.cases), body.timeout_s)
            estimate = allocation_estimate(resources, len(body.cases), profile)
            reserve_value = Decimal(str(estimate["upper_core_hours"]))
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(422, str(getattr(exc, "message", exc))[:500]) from None

        existing = session.scalar(select(Task).where(Task.tenant_id == context.tenant.id,
                                                       Task.idempotency_key == idempotency_key))
        request_digest = sha256(json.dumps(body.model_dump(), sort_keys=True, ensure_ascii=False).encode()).hexdigest()
        if existing:
            if existing.kind == "hpc" and existing.user_id == context.user.id and existing.request_metadata.get("request_sha256") == request_digest:
                return {"task_id": existing.id, "status": existing.status, "reservation_core_hours": existing.request_metadata.get("reserved_core_hours")}
            raise HTTPException(409, "idempotency key already used for a different task")
        task_id = new_id()
        task = Task(id=task_id, tenant_id=context.tenant.id, user_id=context.user.id, kind="hpc",
            status="created", idempotency_key=idempotency_key,
            request_metadata={**body.model_dump(), "request_sha256": request_digest,
                              "reserved_core_hours": str(reserve_value), "allocation_estimate": estimate})
        session.add(task)
        try:
            session.flush()
            ledger.reserve(session, tenant_id=context.tenant.id, user_id=context.user.id,
                resource="hpc_core_hours", unit="core_hour", value=reserve_value,
                idempotency_key=f"{task_id}:reserve:hpc_core_hours", task_id=task_id)
            task.status = "queued"
            session.commit()
        except ledger.QuotaExceeded as exc:
            session.rollback()
            raise HTTPException(402, {"code": "QUOTA_EXCEEDED", "resource": exc.resource,
                "available": str(exc.available), "requested": str(exc.requested)}) from None
        except (ValueError, IntegrityError) as exc:
            session.rollback()
            raise HTTPException(409, "quota reservation or idempotency conflict") from None
        return {"task_id": task_id, "status": "queued", "reservation_core_hours": str(reserve_value),
                "allocation_estimate": estimate}

    @app.post("/v1/tasks/{task_id}/resume")
    def resume_task(task_id: str, context=Depends(context_dependency), session: Session = Depends(db_session)):
        task = session.scalar(select(Task).where(Task.id == task_id, Task.tenant_id == context.tenant.id))
        if task is None:
            raise HTTPException(404, "task not found")
        if task.kind != "hpc" or task.status != "reconciliation_required":
            raise HTTPException(409, "task is not waiting for HPC reconciliation")
        if task.user_id != context.user.id and context.membership.role not in ("org_admin", "platform_admin"):
            raise HTTPException(403, "only the task owner or organization administrator may resume it")
        task.status, task.error_code = "queued", None
        session.commit()
        return {"task_id": task.id, "status": task.status}

    @app.post("/v1/tasks/{task_id}/cancel")
    def cancel_task(task_id: str, context=Depends(context_dependency), session: Session = Depends(db_session)):
        task = session.scalar(select(Task).where(Task.id == task_id, Task.tenant_id == context.tenant.id))
        if task is None:
            raise HTTPException(404, "task not found")
        if task.user_id != context.user.id and context.membership.role not in ("org_admin", "platform_admin"):
            raise HTTPException(403, "only the task owner or organization administrator may cancel it")
        if task.kind != "hpc":
            raise HTTPException(409, "only HPC tasks can be cancelled through Slurm")
        if task.status == "queued":
            changed = session.execute(update(Task).where(Task.id == task_id, Task.status == "queued")
                                      .values(status="cancelled", error_code=None))
            if changed.rowcount == 1:
                reserved = Decimal(task.request_metadata["reserved_core_hours"])
                ledger.release(session, tenant_id=task.tenant_id, user_id=task.user_id,
                    resource="hpc_core_hours", unit="core_hour", reserved_value=reserved,
                    idempotency_key=f"{task_id}:release:hpc_core_hours", task_id=task_id,
                    reason="cancelled_before_submission")
                session.commit()
                return {"task_id": task_id, "status": "cancelled"}
            session.refresh(task)
        if task.status not in ("running", "reconciliation_required"):
            raise HTTPException(409, "task is not in a cancellable state")
        try:
            from backend.kernel.hpc_executor import HpcExecutor
            executor = HpcExecutor(profile=Path(settings.slurm_profile).expanduser(), operation=task_id)
            receipt = executor.request_cancel(task_id, task.request_metadata["plugin_id"],
                                              task.request_metadata["capability"], phase="run")
        except Exception as exc:
            raise HTTPException(503, str(getattr(exc, "message", exc))[:500]) from None
        task.result_metadata = {**task.result_metadata, "cancellation_requested": True,
                                "cancellation_receipt": receipt}
        session.commit()
        return {"task_id": task_id, "status": task.status, "cancellation": receipt}

    @app.post("/v1/tasks/{task_id}/resolve-ai-usage")
    def resolve_ai_usage(task_id: str, body: ResolveUsageRequest, context=Depends(context_dependency),
                         session: Session = Depends(db_session)):
        require_admin(context)
        task = session.scalar(select(Task).where(Task.id == task_id, Task.tenant_id == context.tenant.id))
        if task is None:
            raise HTTPException(404, "task not found")
        if task.kind != "ai" or task.status != "reconciliation_required":
            raise HTTPException(409, "AI task is not waiting for usage reconciliation")
        reservation = task.request_metadata.get("quota_reservation") or {}
        units = {"ai_requests": "request", "ai_input_tokens": "token", "ai_output_tokens": "token"}
        try:
            for resource, unit in units.items():
                value = Decimal(reservation[resource])
                if body.decision == "charge_reserved":
                    ledger.settle(session, tenant_id=context.tenant.id, user_id=task.user_id, resource=resource,
                        unit=unit, reserved_value=value, actual_value=value,
                        idempotency_key=f"{task_id}:settle:{resource}", task_id=task_id, usage_unknown=True)
                else:
                    ledger.release(session, tenant_id=context.tenant.id, user_id=task.user_id, resource=resource,
                        unit=unit, reserved_value=value, idempotency_key=f"{task_id}:release:{resource}",
                        task_id=task_id, reason="admin_resolved_provider_usage_unknown")
            task.status = "succeeded_usage_unknown" if body.decision == "charge_reserved" else "failed"
            task.error_code = "AI_USAGE_UNKNOWN" if body.decision == "charge_reserved" else "AI_PROVIDER_UNCONFIRMED"
            task.result_metadata = {**task.result_metadata, "reconciliation": body.decision}
            session.add(AuditEvent(tenant_id=context.tenant.id, actor_id=context.user.id,
                action="ai.usage_reconciled", target_type="task", target_id=task_id,
                event_metadata={"decision": body.decision}))
            session.commit()
        except Exception as exc:
            session.rollback()
            raise HTTPException(409, "usage reconciliation failed: " + str(exc)[:300]) from None
        return {"task_id": task_id, "status": task.status, "decision": body.decision}

    @app.get("/v1/tasks")
    def tasks(limit: int = 100, context=Depends(context_dependency), session: Session = Depends(db_session)):
        statement = select(Task).where(Task.tenant_id == context.tenant.id)
        if context.membership.role not in ("org_admin", "platform_admin"):
            statement = statement.where(Task.user_id == context.user.id)
        rows = session.scalars(statement.order_by(Task.created_at.desc()).limit(min(max(limit, 1), 500))).all()
        return {"tasks": [{"id": r.id, "kind": r.kind, "status": r.status, "external_id": r.external_id,
            "error_code": r.error_code, "request": {k: v for k, v in r.request_metadata.items()
                if k not in ("cases", "messages")}, "result": r.result_metadata,
            "created_at": r.created_at.isoformat(), "updated_at": r.updated_at.isoformat()} for r in rows]}

    @app.on_event("startup")
    def startup():
        if start_worker and settings.slurm_configured:
            from .worker import recover_interrupted, worker_loop
            recover_interrupted(sessions)
            for index in range(settings.hpc_worker_concurrency):
                thread = Thread(target=worker_loop, args=(sessions, settings, stop_event),
                                daemon=True, name=f"cablesim-hpc-worker-{index + 1}")
                worker_threads.append(thread)
                thread.start()

    @app.on_event("shutdown")
    def shutdown():
        stop_event.set()
        for thread in worker_threads:
            if thread.is_alive():
                thread.join(timeout=3)
        engine.dispose()

    return app


app = create_app()
