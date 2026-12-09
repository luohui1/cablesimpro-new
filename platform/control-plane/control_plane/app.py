from __future__ import annotations

from datetime import timedelta
from hashlib import sha256
from secrets import token_urlsafe
from decimal import Decimal

from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from . import ledger
from .config import Settings
from .db import make_engine, make_session_factory
from .identity import AuthenticationError, OIDCVerifier, accept_invitation, provision_user
from .models import Base, Invitation, LedgerEvent, Membership, QuotaAccount, Task, Tenant, User, now_utc, new_id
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


class ChatRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    model: str | None = None
    messages: list[dict] = Field(min_length=1, max_length=100)
    max_tokens: int = Field(default=1024, ge=1, le=32768)


def create_app(settings=None, *, engine=None):
    settings = settings or Settings.from_env()
    engine = engine or make_engine(settings.database_url)
    sessions = make_session_factory(engine)
    verifier, provider, scheduler = OIDCVerifier(settings), OpenAICompatibleProvider(settings), SlurmAdapter(settings)
    app = FastAPI(title="CableSimPro Control Plane", version="0.1.0")
    app.state.engine, app.state.sessions, app.state.settings = engine, sessions, settings
    bearer = HTTPBearer(auto_error=False)

    if settings.auto_create_schema and settings.database_url.startswith("sqlite"):
        Base.metadata.create_all(engine)

    def db_session():
        with sessions() as session:
            yield session

    def context_dependency(credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
                           tenant_id: str | None = Header(default=None, alias="X-Tenant-ID"),
                           session: Session = Depends(db_session)):
        if credentials is None or credentials.scheme.lower() != "bearer":
            raise HTTPException(401, "Bearer OIDC token required", headers={"WWW-Authenticate": "Bearer"})
        try:
            claims = verifier.verify(credentials.credentials)
            with session.begin():
                user = provision_user(session, claims, settings)
                memberships = session.scalars(select(Membership).where(Membership.user_id == user.id, Membership.active.is_(True))).all()
                membership = next((m for m in memberships if m.tenant_id == tenant_id), None) if tenant_id else (memberships[0] if len(memberships) == 1 else None)
                if membership is None:
                    raise HTTPException(403, "X-Tenant-ID must identify an active organization membership")
                tenant = session.get(Tenant, membership.tenant_id)
                if tenant is None or tenant.status != "active":
                    raise HTTPException(403, "organization is not active")
                return Context(user, tenant, membership)
        except AuthenticationError as exc:
            raise HTTPException(403 if "not configured" not in str(exc).lower() else 503, str(exc)) from None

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
        return {"status": "ready" if db_status == "ready" else "degraded", "database": db_status,
                "oidc": "configured" if settings.oidc_configured else "not_configured",
                "ai_provider": "configured" if settings.ai_configured else "not_configured",
                "slurm": scheduler.configuration()["status"]}

    @app.get("/v1/me")
    def me(context=Depends(context_dependency), session: Session = Depends(db_session)):
        memberships = session.scalars(select(Membership).where(Membership.user_id == context.user.id, Membership.active.is_(True))).all()
        return {"user": {"id": context.user.id, "email": context.user.email, "display_name": context.user.display_name},
                "organizations": [{"id": m.tenant_id, "role": m.role} for m in memberships],
                "selected_organization": context.tenant.id, "plan": context.tenant.plan_code}

    @app.get("/v1/quota")
    def quota(context=Depends(context_dependency), session: Session = Depends(db_session)):
        rows = session.scalars(select(QuotaAccount).where(QuotaAccount.tenant_id == context.tenant.id)).all()
        return {"tenant_id": context.tenant.id, "plan": context.tenant.plan_code, "accounts": [
            {"resource": r.resource, "unit": r.unit, "granted": str(r.granted), "reserved": str(r.reserved),
             "consumed": str(r.consumed), "available": str(r.granted-r.reserved-r.consumed)} for r in rows]}

    @app.get("/v1/ledger")
    def ledger_history(limit: int = 100, context=Depends(context_dependency), session: Session = Depends(db_session)):
        rows = session.scalars(select(LedgerEvent).where(LedgerEvent.tenant_id == context.tenant.id)
            .order_by(LedgerEvent.created_at.desc()).limit(min(max(limit, 1), 500))).all()
        return {"events": [{"id": r.id, "task_id": r.task_id, "resource": r.resource, "type": r.event_type,
            "amount": str(r.amount), "unit": r.unit, "reason": r.reason, "metadata": r.event_metadata,
            "created_at": r.created_at.isoformat()} for r in rows]}

    @app.post("/v1/invitations")
    def invite(body: InvitationRequest, context=Depends(context_dependency), session: Session = Depends(db_session)):
        require_admin(context)
        if body.role not in ("member", "project_admin"):
            raise HTTPException(422, "unsupported invitation role")
        raw = token_urlsafe(32)
        row = Invitation(tenant_id=context.tenant.id, email=body.email.lower(), role=body.role,
            token_hash=sha256(raw.encode()).hexdigest(), expires_at=now_utc()+timedelta(days=7), created_by=context.user.id)
        session.add(row)
        session.commit()
        return {"invitation_token": raw, "expires_at": row.expires_at.isoformat(), "tenant_id": row.tenant_id}

    @app.post("/v1/invitations/accept")
    def accept(body: AcceptInvitationRequest, context=Depends(context_dependency), session: Session = Depends(db_session)):
        try:
            accept_invitation(session, user=context.user, token_hash=sha256(body.token.encode()).hexdigest())
            session.commit()
        except AuthenticationError as exc:
            session.rollback()
            raise HTTPException(400, str(exc)) from None
        return {"accepted": True}

    @app.post("/v1/quota/adjust")
    def adjust(body: AdjustmentRequest, idempotency_key: str = Header(alias="Idempotency-Key"),
               context=Depends(context_dependency), session: Session = Depends(db_session)):
        require_admin(context)
        try:
            event = ledger.adjust(session, tenant_id=context.tenant.id, resource=body.resource, unit=body.unit,
                delta=body.delta, idempotency_key=idempotency_key, actor_id=context.user.id, reason=body.reason)
            session.commit()
        except (ValueError, ledger.IdempotencyConflict) as exc:
            session.rollback()
            raise HTTPException(409, str(exc)) from None
        return {"event_id": event.id, "resource": event.resource, "amount": str(event.amount)}

    @app.post("/v1/ai/chat/completions")
    async def chat(body: ChatRequest, idempotency_key: str = Header(alias="Idempotency-Key"),
                   context=Depends(context_dependency), session: Session = Depends(db_session)):
        if not idempotency_key or len(idempotency_key) > 160:
            raise HTTPException(422, "valid Idempotency-Key required")
        model = body.model or settings.ai_model
        try:
            provider.validate(model, body.max_tokens)
        except ProviderNotConfigured as exc:
            raise HTTPException(503, str(exc)) from None
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from None

        existing = session.scalar(select(Task).where(Task.tenant_id == context.tenant.id, Task.idempotency_key == idempotency_key))
        if existing:
            if existing.kind != "ai" or existing.status not in ("succeeded", "succeeded_usage_unknown"):
                raise HTTPException(409, "idempotency key already used; request status must be reconciled")
            return existing.result_metadata["provider_response"]

        task_id = new_id()
        reserves = {"ai_requests": ("request", Decimal(1)),
                    "ai_input_tokens": ("token", Decimal(settings.ai_max_input_tokens)),
                    "ai_output_tokens": ("token", Decimal(body.max_tokens))}
        task = Task(id=task_id, tenant_id=context.tenant.id, user_id=context.user.id, kind="ai",
                    status="created", idempotency_key=idempotency_key,
                    request_metadata={"model": model, "max_tokens": body.max_tokens})
        session.add(task)
        try:
            session.flush()
            for resource, (unit, value) in reserves.items():
                ledger.reserve(session, tenant_id=context.tenant.id, user_id=context.user.id, resource=resource,
                    unit=unit, value=value, idempotency_key=f"{task_id}:reserve:{resource}", task_id=task_id)
            task.status = "quota_reserved"
            session.commit()
        except (ledger.QuotaExceeded, ValueError) as exc:
            session.rollback()
            if isinstance(exc, ledger.QuotaExceeded):
                raise HTTPException(402, {"code": "QUOTA_EXCEEDED", "resource": exc.resource,
                    "available": str(exc.available), "requested": str(exc.requested)}) from None
            raise HTTPException(409, str(exc)) from None

        try:
            response, usage = await provider.complete(model=model, messages=body.messages, max_tokens=body.max_tokens)
        except ProviderError as exc:
            for resource, (unit, value) in reserves.items():
                ledger.release(session, tenant_id=context.tenant.id, user_id=context.user.id, resource=resource, unit=unit,
                    reserved_value=value, idempotency_key=f"{task_id}:release:{resource}", task_id=task_id, reason="provider_failed")
            task = session.get(Task, task_id)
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
        return scheduler.check()

    @app.get("/v1/tasks")
    def tasks(limit: int = 100, context=Depends(context_dependency), session: Session = Depends(db_session)):
        rows = session.scalars(select(Task).where(Task.tenant_id == context.tenant.id)
            .order_by(Task.created_at.desc()).limit(min(max(limit, 1), 500))).all()
        return {"tasks": [{"id": r.id, "kind": r.kind, "status": r.status, "external_id": r.external_id,
            "error_code": r.error_code, "request": r.request_metadata, "result": r.result_metadata,
            "created_at": r.created_at.isoformat()} for r in rows]}

    @app.on_event("shutdown")
    def shutdown():
        engine.dispose()

    return app


app = create_app()
