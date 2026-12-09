from __future__ import annotations

from datetime import timedelta
from decimal import Decimal
from hashlib import sha256
from pathlib import Path
from secrets import token_urlsafe
from threading import Event, Thread
from typing import Literal
from urllib.parse import urlsplit
import asyncio
import json
import re

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import StreamingResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator
from sqlalchemy import func, select, update, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from . import ledger
from .casdoor import CasdoorAdmin, CasdoorError
from .config import Settings
from .db import make_engine, make_session_factory
from .identity import AuthenticationError, OIDCVerifier, accept_invitation, provision_personal_workspace, provision_user
from .models import AuditEvent, Base, Invitation, LedgerEvent, Membership, QuotaAccount, Task, Tenant, User, now_utc, new_id
from .providers import OCRProvider, OpenAICompatibleProvider, ProviderError, ProviderNotConfigured
from .scheduler import SlurmAdapter


class Context:
    def __init__(self, user, tenant, membership):
        self.user, self.tenant, self.membership = user, tenant, membership


def require_platform_admin(context):
    if context.membership.role != "platform_admin":
        raise HTTPException(403, "platform administrator role required")


def _personal_workspace(session, user_id: str):
    rows = session.execute(
        select(Membership, Tenant)
        .join(Tenant, Tenant.id == Membership.tenant_id)
        .where(Membership.user_id == user_id)
        .order_by(Membership.created_at, Membership.id)
    ).all()
    return rows[0] if rows else None


def _quota_snapshot(session, tenant_id: str):
    accounts = session.scalars(
        select(QuotaAccount).where(QuotaAccount.tenant_id == tenant_id).order_by(QuotaAccount.resource)
    ).all()
    return [_quota_account_data(account) for account in accounts]


def _quota_account_data(account: QuotaAccount):
    return {
        "resource": account.resource,
        "unit": account.unit,
        "granted": str(account.granted),
        "reserved": str(account.reserved),
        "consumed": str(account.consumed),
        "available": str(account.granted - account.reserved - account.consumed),
    }


def _platform_user_data(session, user: User, membership: Membership, tenant: Tenant):
    return {
        "user_id": user.id,
        "username": user.username,
        "email": user.email,
        "display_name": user.display_name,
        "active": user.active,
        "created_at": user.created_at.isoformat(),
        "tenant_id": tenant.id,
        "tenant_name": tenant.name,
        "role": membership.role,
        "quota": _quota_snapshot(session, tenant.id),
    }


def _is_casdoor_duplicate(error: CasdoorError) -> bool:
    message = error.message.casefold()
    if any(value in message for value in ("not exist", "doesn't exist", "does not exist")):
        return False
    return any(value in message for value in ("already exists", "already exist", "duplicate", "exists"))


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


class PlatformUserCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    username: str = Field(min_length=3, max_length=39, pattern=r"^[a-zA-Z0-9][a-zA-Z0-9_.-]{2,38}$")
    display_name: str = Field(min_length=1, max_length=160)
    email: str = Field(min_length=3, max_length=320)
    password: str = Field(min_length=8, max_length=128)
    quotas: dict[str, Decimal] | None = None

    @field_validator("display_name")
    @classmethod
    def validate_display_name(cls, value):
        value = value.strip()
        if not value:
            raise ValueError("display_name cannot be blank")
        return value

    @field_validator("email")
    @classmethod
    def validate_email(cls, value):
        value = value.strip()
        if "@" not in value:
            raise ValueError("email must contain @")
        return value.lower()

    @field_validator("quotas")
    @classmethod
    def validate_quotas(cls, value):
        if value is not None:
            normalized = {}
            for resource, amount in value.items():
                try:
                    normalized[resource] = ledger.amount(amount)
                except ValueError:
                    raise ValueError("quota values must be finite, non-negative and within quota precision") from None
            return normalized
        return value


class PlatformQuotaRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    resource: str = Field(min_length=1, max_length=64)
    granted: Decimal
    reason: str = Field(min_length=5, max_length=500)

    @field_validator("granted")
    @classmethod
    def validate_granted(cls, value):
        try:
            return ledger.amount(value)
        except ValueError:
            raise ValueError("granted must be finite, non-negative and within quota precision") from None

    @field_validator("reason")
    @classmethod
    def validate_reason(cls, value):
        value = value.strip()
        if len(value) < 5:
            raise ValueError("reason must contain at least 5 non-whitespace characters")
        return value


class PlatformPasswordRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    password: str = Field(min_length=8, max_length=128)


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
    stream: bool = False


class OCRDocument(BaseModel):
    model_config = ConfigDict(extra="forbid")
    type: Literal["document_url", "image_url"]
    document_url: str | None = None
    image_url: str | None = None

    @model_validator(mode="after")
    def validate_document(self):
        field = "document_url" if self.type == "document_url" else "image_url"
        value = getattr(self, field)
        other = "image_url" if field == "document_url" else "document_url"
        if not value or getattr(self, other) is not None:
            raise ValueError(f"document.type requires only {field}")
        if value.strip() != value:
            raise ValueError("document URL must not contain surrounding whitespace")
        if value.lower().startswith("data:"):
            if "," not in value:
                raise ValueError("document data URI is invalid")
            return self
        parsed = urlsplit(value)
        if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
            raise ValueError("document URL must use HTTPS or a data URI")
        return self


class OCRRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    document: OCRDocument
    pages: list[int] | None = Field(default=None, max_length=1000)
    include_image_base64: bool = False

    @model_validator(mode="after")
    def validate_pages(self):
        if self.pages is not None and any(page < 0 for page in self.pages):
            raise ValueError("pages must contain non-negative page numbers")
        return self


MAX_OCR_REQUEST_BYTES = 50 * 1024 * 1024
MAX_STREAM_RELAY_BYTES = 8 * 1024 * 1024


def _sse_error(status: int, message: str) -> str:
    payload = json.dumps({"error": {"status": status, "message": message}},
                         ensure_ascii=False, separators=(",", ":"))
    return f"data: {payload}\n\n"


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


def create_app(settings=None, *, engine=None, start_worker=True, casdoor_admin=None):
    settings = settings or Settings.from_env()
    engine = engine or make_engine(settings.database_url)
    sessions = make_session_factory(engine)
    verifier, provider, ocr_provider, scheduler = (
        OIDCVerifier(settings), OpenAICompatibleProvider(settings), OCRProvider(settings), SlurmAdapter(settings)
    )
    casdoor_admin = casdoor_admin or CasdoorAdmin(settings)
    app = FastAPI(title="CableSimPro Control Plane", version="0.2.0")
    app.state.engine, app.state.sessions, app.state.settings = engine, sessions, settings
    app.state.provider, app.state.ocr_provider = provider, ocr_provider
    app.state.casdoor_admin = casdoor_admin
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
                    Membership.user_id == user.id, Membership.active.is_(True)
                ).order_by(Membership.created_at, Membership.id)).all()
                # A user with multiple organizations gets a stable default so
                # /v1/me can list memberships before the SPA chooses one.
                membership = next((m for m in memberships if m.tenant_id == tenant_id), None) if tenant_id else (
                    memberships[0] if memberships else None)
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
                "ocr": "configured" if settings.ocr_configured else "not_configured",
                "user_admin": "configured" if settings.user_admin_configured else "not_configured",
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
                "ocr": "configured" if settings.ocr_configured else "not_configured",
                "user_admin": "configured" if settings.user_admin_configured else "not_configured",
                "slurm": scheduler.configuration()["status"]},
            "model_registry": [{"id": model, "provider": "openai-compatible", "enabled": settings.ai_configured,
                "pricing": "not_configured"} for model in settings.ai_allowed_models]}

    def require_user_admin():
        if not settings.user_admin_configured:
            raise HTTPException(503, "Casdoor user administration is not configured")

    @app.get("/v1/platform/users/defaults")
    def platform_user_defaults(context=Depends(context_dependency)):
        require_platform_admin(context)
        require_user_admin()
        return {"quotas": [
            {"resource": resource, "unit": unit, "granted": str(value)}
            for resource, (value, unit) in settings.default_quotas.items()
        ]}

    @app.get("/v1/platform/users")
    def platform_users(context=Depends(context_dependency), session: Session = Depends(db_session)):
        require_platform_admin(context)
        require_user_admin()
        rows = session.scalars(select(User).order_by(User.created_at, User.id)).all()
        users = []
        for user in rows:
            workspace = _personal_workspace(session, user.id)
            if workspace is not None:
                membership, tenant = workspace
                users.append(_platform_user_data(session, user, membership, tenant))
        return {"users": users}

    @app.post("/v1/platform/users")
    def create_platform_user(body: PlatformUserCreateRequest, context=Depends(context_dependency),
                             session: Session = Depends(db_session)):
        require_platform_admin(context)
        require_user_admin()
        unknown_resources = set(body.quotas or {}) - set(settings.default_quotas)
        if unknown_resources:
            raise HTTPException(422, "unsupported quota resource")
        duplicate = session.scalar(select(User.id).where(
            (func.lower(User.username) == body.username.lower()) |
            (func.lower(User.email) == body.email.lower())
        ))
        if duplicate is not None:
            raise HTTPException(409, "username or email already exists")

        created_remote = False

        def compensate_remote_user():
            if created_remote:
                try:
                    casdoor_admin.delete_user(body.username)
                except Exception:
                    pass

        try:
            casdoor_admin.create_user(
                username=body.username,
                display_name=body.display_name,
                email=body.email,
                password=body.password,
            )
            created_remote = True
            remote_user = casdoor_admin.get_user(body.username)
            subject = remote_user.get("id")
            if not isinstance(subject, str) or not subject:
                raise CasdoorError("Casdoor user subject is missing")
        except CasdoorError as exc:
            compensate_remote_user()
            status = 409 if _is_casdoor_duplicate(exc) else 502
            detail = "username or email already exists" if status == 409 else "Casdoor user-management request failed"
            raise HTTPException(status, detail) from None

        try:
            user = User(
                issuer=settings.oidc_issuer,
                subject=subject,
                username=body.username,
                email=body.email,
                display_name=body.display_name,
            )
            session.add(user)
            session.flush()
            quota_values = {
                resource: ledger.amount(default_value)
                for resource, (default_value, _) in settings.default_quotas.items()
            }
            if body.quotas is not None:
                quota_values.update(body.quotas)
            tenant, membership = provision_personal_workspace(
                session,
                user=user,
                settings=settings,
                name=body.display_name,
                role="member",
                tenant_suffix=" 的工作区",
                quota_values=quota_values,
                quota_reason="管理员创建账号分配",
                quota_policy="platform-admin-provisioning",
            )
            session.add(AuditEvent(
                tenant_id=context.tenant.id,
                actor_id=context.user.id,
                action="platform_user.created",
                target_type="user",
                target_id=user.id,
                event_metadata={
                    "username": body.username,
                    "email": body.email,
                    "tenant_id": tenant.id,
                    "quotas": {key: str(value) for key, value in quota_values.items()},
                },
            ))
            session.commit()
        except IntegrityError:
            session.rollback()
            compensate_remote_user()
            raise HTTPException(409, "username or email already exists") from None
        except Exception:
            session.rollback()
            compensate_remote_user()
            raise HTTPException(500, "local user provisioning failed; remote account cleanup attempted") from None
        return {"user": _platform_user_data(session, user, membership, tenant)}

    @app.put("/v1/platform/users/{user_id}/quota")
    def set_platform_user_quota(user_id: str, body: PlatformQuotaRequest,
                                idempotency_key: str = Header(alias="Idempotency-Key"),
                                context=Depends(context_dependency), session: Session = Depends(db_session)):
        require_platform_admin(context)
        require_user_admin()
        if not idempotency_key or len(idempotency_key) > 200:
            raise HTTPException(422, "valid Idempotency-Key required")
        configured_quota = settings.default_quotas.get(body.resource)
        if configured_quota is None:
            raise HTTPException(422, "unsupported quota resource")
        user = session.get(User, user_id)
        if user is None:
            raise HTTPException(404, "user not found")
        workspace = _personal_workspace(session, user.id)
        if workspace is None:
            raise HTTPException(404, "user workspace not found")
        _, tenant = workspace
        account = session.scalar(select(QuotaAccount).where(
            QuotaAccount.tenant_id == tenant.id, QuotaAccount.resource == body.resource
        ))
        if account is None:
            raise HTTPException(404, "quota account not found")
        granted = ledger.amount(body.granted)
        event_metadata = {"granted_after": str(granted)}
        existing = session.scalar(select(LedgerEvent).where(LedgerEvent.idempotency_key == idempotency_key))
        if existing is not None:
            if (
                existing.tenant_id != tenant.id or existing.user_id != context.user.id
                or existing.resource != body.resource or existing.event_type != "adjust"
                or existing.unit != configured_quota[1] or existing.reason != body.reason
                or existing.event_metadata != event_metadata
            ):
                raise HTTPException(409, "Idempotency-Key was already used for a different adjustment")
            return {"user_id": user.id, "tenant_id": tenant.id, "quota": _quota_account_data(account)}
        delta = granted - account.granted
        if delta == 0:
            return {"user_id": user.id, "tenant_id": tenant.id, "quota": _quota_account_data(account)}
        try:
            event = ledger.adjust(
                session,
                tenant_id=tenant.id,
                resource=body.resource,
                unit=configured_quota[1],
                delta=delta,
                idempotency_key=idempotency_key,
                actor_id=context.user.id,
                reason=body.reason,
                metadata=event_metadata,
            )
            session.add(AuditEvent(
                tenant_id=context.tenant.id,
                actor_id=context.user.id,
                action="platform_user.quota_adjusted",
                target_type="user",
                target_id=user.id,
                event_metadata={"resource": body.resource, "granted": str(granted), "reason": body.reason},
            ))
            session.commit()
        except (ValueError, ledger.IdempotencyConflict) as exc:
            session.rollback()
            raise HTTPException(409, str(exc)) from None
        return {"event_id": event.id, "user_id": user.id, "tenant_id": tenant.id,
                "quota": _quota_account_data(account)}

    @app.post("/v1/platform/users/{user_id}/password")
    def reset_platform_user_password(user_id: str, body: PlatformPasswordRequest,
                                     context=Depends(context_dependency), session: Session = Depends(db_session)):
        require_platform_admin(context)
        require_user_admin()
        user = session.get(User, user_id)
        if user is None:
            raise HTTPException(404, "user not found")
        if not user.username:
            raise HTTPException(409, "user has no Casdoor username")
        try:
            casdoor_admin.set_password(user.username, body.password)
        except CasdoorError:
            raise HTTPException(502, "Casdoor user-management request failed") from None
        session.add(AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=context.user.id,
            action="platform_user.password_reset",
            target_type="user",
            target_id=user.id,
            event_metadata={"username": user.username},
        ))
        session.commit()
        return {"user_id": user.id, "password_reset": True}

    def set_platform_user_forbidden(user_id, forbidden, context, session):
        require_platform_admin(context)
        require_user_admin()
        if forbidden and user_id == context.user.id:
            raise HTTPException(409, "cannot disable your own platform account")
        user = session.get(User, user_id)
        if user is None:
            raise HTTPException(404, "user not found")
        if not user.username:
            raise HTTPException(409, "user has no Casdoor username")
        try:
            casdoor_admin.set_forbidden(user.username, forbidden)
        except CasdoorError:
            raise HTTPException(502, "Casdoor user-management request failed") from None
        user.active = not forbidden
        session.add(AuditEvent(
            tenant_id=context.tenant.id,
            actor_id=context.user.id,
            action="platform_user.disabled" if forbidden else "platform_user.enabled",
            target_type="user",
            target_id=user.id,
            event_metadata={"username": user.username},
        ))
        session.commit()
        return {"user_id": user.id, "active": user.active}

    @app.post("/v1/platform/users/{user_id}/disable")
    def disable_platform_user(user_id: str, context=Depends(context_dependency),
                              session: Session = Depends(db_session)):
        return set_platform_user_forbidden(user_id, True, context, session)

    @app.post("/v1/platform/users/{user_id}/enable")
    def enable_platform_user(user_id: str, context=Depends(context_dependency),
                             session: Session = Depends(db_session)):
        return set_platform_user_forbidden(user_id, False, context, session)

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

        request_payload = body.model_dump() if body.stream else body.model_dump(exclude={"stream"})
        request_digest = sha256(json.dumps(request_payload, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
        existing = session.scalar(select(Task).where(Task.tenant_id == context.tenant.id,
                                                       Task.idempotency_key == idempotency_key))
        if existing:
            same_request = (existing.kind == "ai" and existing.user_id == context.user.id
                    and existing.request_metadata.get("request_sha256") == request_digest
                    and existing.status in ("succeeded", "succeeded_usage_unknown"))
            if (same_request and body.stream and existing.request_metadata.get("stream") is True):
                raise HTTPException(409, "stream responses cannot be replayed; start a new request")
            if (same_request and not body.stream
                    and "provider_response" in existing.result_metadata):
                return existing.result_metadata["provider_response"]
            raise HTTPException(409, "idempotency key already used; request must be reconciled")

        task_id = new_id()
        reserves = {"ai_requests": ("request", Decimal(1)),
                    "ai_input_tokens": ("token", Decimal(settings.ai_max_input_tokens)),
                    "ai_output_tokens": ("token", Decimal(body.max_tokens))}
        task = Task(id=task_id, tenant_id=context.tenant.id, user_id=context.user.id, kind="ai",
                    status="created", idempotency_key=idempotency_key,
                    request_metadata={"model": model, "max_tokens": body.max_tokens, "request_sha256": request_digest,
                                      "stream": body.stream,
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
        if body.stream:
            upstream = provider.stream(model=model, messages=messages, max_tokens=body.max_tokens)
            stream_task_id = task_id
            stream_tenant_id, stream_user_id = context.tenant.id, context.user.id

            async def stream_events():
                relayed_bytes = 0
                bytes_started = False
                metadata = upstream.metadata

                def result_metadata():
                    return {"usage": metadata.usage, "model": metadata.model,
                            "provider_request_id": metadata.provider_request_id}

                async def mark_reconciliation():
                    with sessions() as settlement_session:
                        stream_task = settlement_session.get(Task, stream_task_id)
                        if stream_task is not None and stream_task.status == "quota_reserved":
                            stream_task.status = "reconciliation_required"
                            stream_task.error_code = "AI_USAGE_UNKNOWN"
                            stream_task.result_metadata = result_metadata()
                            settlement_session.commit()

                async def mark_failed_and_release():
                    with sessions() as settlement_session:
                        stream_task = settlement_session.get(Task, stream_task_id)
                        if stream_task is None or stream_task.status != "quota_reserved":
                            return
                        for resource, (unit, reserved) in reserves.items():
                            ledger.release(
                                settlement_session, tenant_id=stream_tenant_id, user_id=stream_user_id,
                                resource=resource, unit=unit, reserved_value=reserved,
                                idempotency_key=f"{stream_task_id}:release:{resource}",
                                task_id=stream_task_id, reason="provider_failed",
                            )
                        stream_task.status = "failed"
                        stream_task.error_code = "AI_PROVIDER_ERROR"
                        stream_task.result_metadata = result_metadata()
                        settlement_session.commit()

                async def settle_stream():
                    usage = metadata.usage
                    known = usage["usage_known"]
                    actual = {
                        "ai_requests": Decimal(1),
                        "ai_input_tokens": Decimal(usage["input_tokens"]) if known else reserves["ai_input_tokens"][1],
                        "ai_output_tokens": Decimal(usage["output_tokens"]) if known else reserves["ai_output_tokens"][1],
                    }
                    with sessions() as settlement_session:
                        stream_task = settlement_session.get(Task, stream_task_id)
                        if stream_task is None or stream_task.status != "quota_reserved":
                            raise ValueError("stream task is no longer awaiting settlement")
                        for resource, (unit, reserved) in reserves.items():
                            ledger.settle(
                                settlement_session, tenant_id=stream_tenant_id, user_id=stream_user_id,
                                resource=resource, unit=unit, reserved_value=reserved, actual_value=actual[resource],
                                idempotency_key=f"{stream_task_id}:settle:{resource}", task_id=stream_task_id,
                                usage_unknown=not known,
                            )
                        stream_task.status = "succeeded" if known else "succeeded_usage_unknown"
                        stream_task.external_id = metadata.provider_request_id
                        stream_task.result_metadata = result_metadata()
                        settlement_session.commit()

                async def reconcile_after_disconnect():
                    cleanup = asyncio.create_task(mark_reconciliation())
                    try:
                        await asyncio.shield(cleanup)
                    except asyncio.CancelledError:
                        pass

                try:
                    async for chunk in upstream:
                        frame = (chunk.line + "\n\n").encode("utf-8")
                        if relayed_bytes + len(frame) > MAX_STREAM_RELAY_BYTES:
                            raise ProviderError(502, "AI provider stream exceeded the 8 MiB limit", uncertain=True)
                        if chunk.done:
                            try:
                                await settle_stream()
                            except Exception:
                                await mark_reconciliation()
                                yield _sse_error(502, "AI usage could not be settled; reconciliation is required")
                                return
                            relayed_bytes += len(frame)
                            bytes_started = True
                            yield frame
                            return
                        relayed_bytes += len(frame)
                        bytes_started = True
                        yield frame
                    await mark_reconciliation()
                    yield _sse_error(502, "AI provider stream ended before [DONE]; reconciliation is required")
                except ProviderError as exc:
                    if not bytes_started and exc.upstream_status is not None:
                        try:
                            await mark_failed_and_release()
                        except Exception:
                            await mark_reconciliation()
                    else:
                        await mark_reconciliation()
                    yield _sse_error(exc.upstream_status or exc.status, exc.message)
                except (asyncio.CancelledError, GeneratorExit):
                    await reconcile_after_disconnect()
                    raise
                except Exception:
                    await mark_reconciliation()
                    yield _sse_error(502, "AI provider stream failed; reconciliation is required")

            return StreamingResponse(stream_events(), media_type="text/event-stream",
                                     headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})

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

    @app.post("/v1/ai/ocr")
    async def ocr(request: Request, idempotency_key: str = Header(alias="Idempotency-Key"),
                  context=Depends(context_dependency), session: Session = Depends(db_session)):
        if not idempotency_key or len(idempotency_key) > 160:
            raise HTTPException(422, "valid Idempotency-Key required")
        content_length = request.headers.get("content-length")
        if content_length:
            try:
                if int(content_length) > MAX_OCR_REQUEST_BYTES:
                    raise HTTPException(413, "OCR request exceeds the 50 MiB limit")
            except ValueError:
                pass
        raw = bytearray()
        async for chunk in request.stream():
            raw.extend(chunk)
            if len(raw) > MAX_OCR_REQUEST_BYTES:
                raise HTTPException(413, "OCR request exceeds the 50 MiB limit")
        try:
            payload = json.loads(raw)
        except (TypeError, ValueError):
            raise HTTPException(422, "OCR request body must be valid JSON") from None
        try:
            body = OCRRequest.model_validate(payload)
        except ValidationError as exc:
            raise RequestValidationError(exc.errors(), body=payload) from None
        try:
            ocr_provider.validate()
        except ProviderNotConfigured as exc:
            raise HTTPException(503, str(exc)) from None

        request_body = body.model_dump(exclude_none=True)
        request_digest = sha256(json.dumps(request_body, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
        existing = session.scalar(select(Task).where(Task.tenant_id == context.tenant.id,
                                                      Task.idempotency_key == idempotency_key))
        if existing:
            if (existing.kind == "ocr" and existing.user_id == context.user.id
                    and existing.request_metadata.get("request_sha256") == request_digest
                    and existing.status == "succeeded"
                    and "provider_response" in existing.result_metadata):
                return existing.result_metadata["provider_response"]
            raise HTTPException(409, "idempotency key already used; request must be reconciled")

        task_id = new_id()
        reservation = Decimal(1)
        task = Task(
            id=task_id, tenant_id=context.tenant.id, user_id=context.user.id, kind="ocr",
            status="created", idempotency_key=idempotency_key,
            request_metadata={"model": settings.ocr_model, "request_sha256": request_digest,
                              "quota_reservation": {"ai_requests": str(reservation)}},
        )
        session.add(task)
        try:
            session.flush()
            ledger.reserve(session, tenant_id=context.tenant.id, user_id=context.user.id,
                resource="ai_requests", unit="request", value=reservation,
                idempotency_key=f"{task_id}:reserve:ai_requests", task_id=task_id)
            task.status = "quota_reserved"
            session.commit()
        except (ledger.QuotaExceeded, ValueError, IntegrityError) as exc:
            session.rollback()
            if isinstance(exc, ledger.QuotaExceeded):
                raise HTTPException(402, {"code": "QUOTA_EXCEEDED", "resource": exc.resource,
                    "available": str(exc.available), "requested": str(exc.requested)}) from None
            raise HTTPException(409, "quota reservation or idempotency conflict") from None

        try:
            response = await ocr_provider.ocr(body=request_body)
        except ProviderError as exc:
            task = session.get(Task, task_id)
            if exc.uncertain:
                task.status, task.error_code = "reconciliation_required", "AI_USAGE_UNKNOWN"
                task.result_metadata = {"message": exc.message, "reconciliation_required": True}
            else:
                ledger.release(session, tenant_id=context.tenant.id, user_id=context.user.id,
                    resource="ai_requests", unit="request", reserved_value=reservation,
                    idempotency_key=f"{task_id}:release:ai_requests", task_id=task_id,
                    reason="provider_failed")
                task.status, task.error_code = "failed", "OCR_PROVIDER_ERROR"
            session.commit()
            raise HTTPException(exc.status, exc.message) from None

        ledger.settle(session, tenant_id=context.tenant.id, user_id=context.user.id,
            resource="ai_requests", unit="request", reserved_value=reservation,
            actual_value=Decimal(1), idempotency_key=f"{task_id}:settle:ai_requests",
            task_id=task_id)
        task = session.get(Task, task_id)
        task.status = "succeeded"
        result_metadata = {"provider_response": response}
        usage_info = response.get("usage_info")
        pages_processed = usage_info.get("pages_processed") if isinstance(usage_info, dict) else None
        if type(pages_processed) is int and pages_processed >= 0:
            result_metadata["pages_processed"] = pages_processed
        task.result_metadata = result_metadata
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

    @app.post("/v1/tasks/{task_id}/resolve-ai-usage")
    def resolve_ai_usage(task_id: str, body: ResolveUsageRequest, context=Depends(context_dependency),
                         session: Session = Depends(db_session)):
        require_admin(context)
        task = session.scalar(select(Task).where(Task.id == task_id, Task.tenant_id == context.tenant.id))
        if task is None:
            raise HTTPException(404, "task not found")
        if task.kind not in ("ai", "ocr") or task.status != "reconciliation_required":
            raise HTTPException(409, "AI or OCR task is not waiting for usage reconciliation")
        reservation = task.request_metadata.get("quota_reservation") or {}
        units = {"ai_requests": "request"}
        if task.kind == "ai":
            units.update({"ai_input_tokens": "token", "ai_output_tokens": "token"})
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
                action=f"{task.kind}.usage_reconciled", target_type="task", target_id=task_id,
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
        close_casdoor = getattr(casdoor_admin, "close", None)
        if close_casdoor is not None:
            close_casdoor()
        engine.dispose()

    return app


app = create_app()
