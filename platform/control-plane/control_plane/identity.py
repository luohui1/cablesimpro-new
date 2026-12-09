from __future__ import annotations

from hashlib import sha256
from sqlalchemy import select
import jwt
from jwt import PyJWKClient

from . import ledger
from .config import Settings
from .models import Membership, Tenant, User, now_utc


class AuthenticationError(Exception):
    pass


def provision_personal_workspace(session, *, user, settings: Settings, name: str, role: str,
                                 tenant_suffix: str, quota_values=None, quota_reason="初始计划自动分配",
                                 quota_policy="server-side-provisioning"):
    tenant = Tenant(name=(name + tenant_suffix)[:160], plan_code=settings.default_plan)
    session.add(tenant)
    session.flush()
    membership = Membership(tenant_id=tenant.id, user_id=user.id, role=role)
    session.add(membership)
    session.flush()
    values = quota_values or {}
    for resource, (default_value, unit) in settings.default_quotas.items():
        value = values.get(resource, default_value)
        ledger.ensure_account(session, tenant_id=tenant.id, resource=resource, unit=unit)
        if value > 0:
            ledger.grant(session, tenant_id=tenant.id, resource=resource, unit=unit, value=value,
                idempotency_key=f"provision:{tenant.id}:{resource}", reason=quota_reason,
                metadata={"plan_code": settings.default_plan, "policy": quota_policy})
    return tenant, membership


class OIDCVerifier:
    def __init__(self, settings: Settings):
        self.settings = settings
        self._client = PyJWKClient(settings.oidc_jwks_url, cache_jwk_set=True, lifespan=300) if settings.oidc_jwks_url else None

    def verify(self, token: str) -> dict:
        if not self.settings.oidc_configured or self._client is None:
            raise AuthenticationError("OIDC is not configured")
        try:
            key = self._client.get_signing_key_from_jwt(token).key
            claims = jwt.decode(token, key, algorithms=["RS256", "ES256"],
                audience=self.settings.oidc_audience, issuer=self.settings.oidc_issuer,
                options={"require": ["exp", "iat", "sub", "iss", "aud"]}, leeway=30)
        except jwt.PyJWTError as exc:
            raise AuthenticationError("OIDC token is invalid or expired") from exc
        if not isinstance(claims.get("sub"), str) or not claims["sub"]:
            raise AuthenticationError("OIDC subject is missing")
        if claims.get("email_verified") is not True or not isinstance(claims.get("email"), str) or "@" not in claims["email"]:
            raise AuthenticationError("verified OIDC email is required")
        return claims


def provision_user(session, claims: dict, settings: Settings) -> User:
    user = session.scalar(select(User).where(User.issuer == claims["iss"], User.subject == claims["sub"]))
    if user:
        if not user.active:
            raise AuthenticationError("account is disabled")
        return user
    name = str(claims.get("name") or claims["email"].split("@", 1)[0])[:160]
    user = User(issuer=claims["iss"], subject=claims["sub"], email=claims["email"].lower(), display_name=name)
    session.add(user)
    session.flush()
    provision_personal_workspace(session, user=user, settings=settings, name=name, role="org_admin",
                                 tenant_suffix=" 的组织")
    return user


def accept_invitation(session, *, user: User, token_hash: str):
    from .models import Invitation
    invitation = session.scalar(select(Invitation).where(Invitation.token_hash == token_hash).with_for_update())
    if invitation is None or invitation.accepted_at is not None or invitation.expires_at <= now_utc():
        raise AuthenticationError("invitation is invalid, expired or already used")
    if invitation.email.lower() != user.email.lower():
        raise AuthenticationError("invitation email does not match verified OIDC email")
    membership = session.scalar(select(Membership).where(
        Membership.tenant_id == invitation.tenant_id, Membership.user_id == user.id))
    if membership is None:
        session.add(Membership(tenant_id=invitation.tenant_id, user_id=user.id, role=invitation.role))
    else:
        membership.active, membership.role = True, invitation.role
    invitation.accepted_at = now_utc()
    return invitation
