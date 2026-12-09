from __future__ import annotations

from decimal import Decimal, InvalidOperation
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError

from .models import LedgerEvent, QuotaAccount


class QuotaExceeded(Exception):
    def __init__(self, resource: str, available: Decimal, requested: Decimal):
        self.resource, self.available, self.requested = resource, available, requested
        super().__init__(f"quota exceeded for {resource}")


class IdempotencyConflict(Exception):
    pass


def amount(value) -> Decimal:
    try:
        result = Decimal(str(value))
    except (InvalidOperation, ValueError, TypeError) as exc:
        raise ValueError("amount must be a finite decimal") from exc
    if not result.is_finite() or result < 0:
        raise ValueError("amount must be a finite non-negative decimal")
    try:
        return result.quantize(Decimal("0.00000001"))
    except InvalidOperation as exc:
        raise ValueError("amount exceeds quota precision") from exc


def _existing(session, key, *, tenant_id, owner_type, owner_id, resource, event_type, value, task_id):
    event = session.scalar(select(LedgerEvent).where(LedgerEvent.idempotency_key == key))
    if event is None:
        return None
    if (
        event.tenant_id != tenant_id or event.owner_type != owner_type or event.owner_id != owner_id
        or event.resource != resource or event.event_type != event_type or event.amount != value
        or event.task_id != task_id
    ):
        raise IdempotencyConflict("idempotency key was already used for a different ledger operation")
    return event


def grant(session, *, tenant_id, resource, unit, value, idempotency_key, reason, metadata=None):
    value = amount(value)
    if value <= 0:
        raise ValueError("grant must be greater than zero")
    existing = _existing(session, idempotency_key, tenant_id=tenant_id, owner_type="tenant",
                         owner_id=tenant_id, resource=resource, event_type="grant", value=value, task_id=None)
    if existing:
        return existing
    account = session.scalar(select(QuotaAccount).where(
        QuotaAccount.owner_type == "tenant", QuotaAccount.owner_id == tenant_id,
        QuotaAccount.resource == resource,
    ).with_for_update())
    if account is None:
        account = QuotaAccount(owner_type="tenant", owner_id=tenant_id, tenant_id=tenant_id,
                               resource=resource, unit=unit, granted=Decimal("0"))
        session.add(account)
        session.flush()
    if account.unit != unit:
        raise ValueError("quota unit cannot change after account creation")
    account.granted = account.granted + value
    account.version += 1
    event = LedgerEvent(tenant_id=tenant_id, owner_type="tenant", owner_id=tenant_id,
                        resource=resource, event_type="grant", amount=value, unit=unit,
                        idempotency_key=idempotency_key, reason=reason, event_metadata=metadata or {})
    session.add(event)
    session.flush()
    return event


def reserve(session, *, tenant_id, user_id, resource, unit, value, idempotency_key, task_id):
    value = amount(value)
    if value <= 0:
        raise ValueError("reservation must be greater than zero")
    existing = _existing(session, idempotency_key, tenant_id=tenant_id, owner_type="tenant",
                         owner_id=tenant_id, resource=resource, event_type="reserve", value=value, task_id=task_id)
    if existing:
        return existing
    try:
        with session.begin_nested():
            changed = session.execute(
                update(QuotaAccount)
                .where(
                    QuotaAccount.owner_type == "tenant", QuotaAccount.owner_id == tenant_id,
                    QuotaAccount.resource == resource, QuotaAccount.unit == unit,
                    QuotaAccount.granted - QuotaAccount.reserved - QuotaAccount.consumed >= value,
                )
                .values(reserved=QuotaAccount.reserved + value, version=QuotaAccount.version + 1)
            )
            if changed.rowcount != 1:
                account = session.scalar(select(QuotaAccount).where(
                    QuotaAccount.owner_type == "tenant", QuotaAccount.owner_id == tenant_id,
                    QuotaAccount.resource == resource,
                ))
                available = Decimal("0") if account is None else account.granted - account.reserved - account.consumed
                raise QuotaExceeded(resource, available, value)
            event = LedgerEvent(tenant_id=tenant_id, user_id=user_id, task_id=task_id,
                                owner_type="tenant", owner_id=tenant_id, resource=resource,
                                event_type="reserve", amount=value, unit=unit,
                                idempotency_key=idempotency_key)
            session.add(event)
            session.flush()
            return event
    except IntegrityError:
        existing = _existing(session, idempotency_key, tenant_id=tenant_id, owner_type="tenant",
                             owner_id=tenant_id, resource=resource, event_type="reserve", value=value, task_id=task_id)
        if existing:
            return existing
        raise


def settle(session, *, tenant_id, user_id, resource, unit, reserved_value, actual_value,
           idempotency_key, task_id, usage_unknown=False):
    reserved_value, actual_value = amount(reserved_value), amount(actual_value)
    existing = _existing(session, idempotency_key, tenant_id=tenant_id, owner_type="tenant",
                         owner_id=tenant_id, resource=resource, event_type="settle", value=actual_value, task_id=task_id)
    if existing:
        return existing
    try:
        with session.begin_nested():
            changed = session.execute(
                update(QuotaAccount)
                .where(
                    QuotaAccount.owner_type == "tenant", QuotaAccount.owner_id == tenant_id,
                    QuotaAccount.resource == resource, QuotaAccount.unit == unit,
                    QuotaAccount.reserved >= reserved_value,
                    QuotaAccount.granted - (QuotaAccount.reserved - reserved_value)
                    - (QuotaAccount.consumed + actual_value) >= 0,
                )
                .values(
                    reserved=QuotaAccount.reserved - reserved_value,
                    consumed=QuotaAccount.consumed + actual_value,
                    version=QuotaAccount.version + 1,
                )
            )
            if changed.rowcount != 1:
                raise QuotaExceeded(resource, Decimal("0"), actual_value)
            event = LedgerEvent(tenant_id=tenant_id, user_id=user_id, task_id=task_id,
                                owner_type="tenant", owner_id=tenant_id, resource=resource,
                                event_type="settle", amount=actual_value, unit=unit,
                                idempotency_key=idempotency_key,
                                event_metadata={"reserved": str(reserved_value), "usage_unknown": usage_unknown})
            session.add(event)
            session.flush()
            return event
    except IntegrityError:
        existing = _existing(session, idempotency_key, tenant_id=tenant_id, owner_type="tenant",
                             owner_id=tenant_id, resource=resource, event_type="settle", value=actual_value, task_id=task_id)
        if existing:
            return existing
        raise


def release(session, *, tenant_id, user_id, resource, unit, reserved_value, idempotency_key, task_id, reason):
    reserved_value = amount(reserved_value)
    existing = _existing(session, idempotency_key, tenant_id=tenant_id, owner_type="tenant",
                         owner_id=tenant_id, resource=resource, event_type="release", value=reserved_value, task_id=task_id)
    if existing:
        return existing
    with session.begin_nested():
        changed = session.execute(
            update(QuotaAccount)
            .where(
                QuotaAccount.owner_type == "tenant", QuotaAccount.owner_id == tenant_id,
                QuotaAccount.resource == resource, QuotaAccount.unit == unit,
                QuotaAccount.reserved >= reserved_value,
            )
            .values(reserved=QuotaAccount.reserved - reserved_value, version=QuotaAccount.version + 1)
        )
        if changed.rowcount != 1:
            raise ValueError("reservation not found or already released")
        event = LedgerEvent(tenant_id=tenant_id, user_id=user_id, task_id=task_id,
                            owner_type="tenant", owner_id=tenant_id, resource=resource,
                            event_type="release", amount=reserved_value, unit=unit,
                            idempotency_key=idempotency_key, reason=reason)
        session.add(event)
        session.flush()
        return event


def adjust(session, *, tenant_id, resource, unit, delta, idempotency_key, actor_id, reason, metadata=None):
    delta = Decimal(str(delta)).quantize(Decimal("0.00000001"))
    if not delta.is_finite() or delta == 0:
        raise ValueError("adjustment must be a finite non-zero decimal")
    existing = session.scalar(select(LedgerEvent).where(LedgerEvent.idempotency_key == idempotency_key))
    if existing:
        if (
            existing.tenant_id != tenant_id or existing.resource != resource or existing.amount != delta
            or existing.event_type != "adjust" or existing.unit != unit or existing.user_id != actor_id
            or existing.reason != reason or (metadata is not None and existing.event_metadata != metadata)
        ):
            raise IdempotencyConflict("idempotency key was already used for a different adjustment")
        return existing
    account = session.scalar(select(QuotaAccount).where(
        QuotaAccount.owner_type == "tenant", QuotaAccount.owner_id == tenant_id,
        QuotaAccount.resource == resource,
    ).with_for_update())
    if account is None:
        raise ValueError("quota account does not exist")
    if account.granted + delta < account.reserved + account.consumed:
        raise ValueError("adjustment would reduce granted quota below reserved plus consumed")
    account.granted += delta
    account.version += 1
    event = LedgerEvent(tenant_id=tenant_id, user_id=actor_id, owner_type="tenant", owner_id=tenant_id,
                        resource=resource, event_type="adjust", amount=delta, unit=unit,
                        idempotency_key=idempotency_key, reason=reason, event_metadata=metadata or {})
    session.add(event)
    session.flush()
    return event


def ensure_account(session, *, tenant_id, resource, unit):
    """Create a zero-balance account so later plan grants have a stable target."""
    account = session.scalar(select(QuotaAccount).where(
        QuotaAccount.owner_type == "tenant", QuotaAccount.owner_id == tenant_id,
        QuotaAccount.resource == resource,
    ).with_for_update())
    if account is None:
        account = QuotaAccount(owner_type="tenant", owner_id=tenant_id, tenant_id=tenant_id,
                               resource=resource, unit=unit, granted=Decimal("0"))
        session.add(account)
        session.flush()
    elif account.unit != unit:
        raise ValueError("quota unit cannot change after account creation")
    return account
