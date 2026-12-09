from decimal import Decimal
import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from control_plane.ledger import IdempotencyConflict, QuotaExceeded, grant, reserve, settle, release
from control_plane.models import Base, LedgerEvent, QuotaAccount, Tenant, new_id


@pytest.fixture
def session():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    factory = sessionmaker(engine, expire_on_commit=False)
    with factory() as db:
        tenant = Tenant(id=new_id(), name="test", plan_code="test")
        db.add(tenant)
        db.flush()
        grant(db, tenant_id=tenant.id, resource="ai_requests", unit="request", value=10,
              idempotency_key="grant:1", reason="test")
        db.commit()
        yield db, tenant.id
    engine.dispose()


def test_reserve_settle_and_release_are_idempotent(session):
    db, tenant_id = session
    reserve(db, tenant_id=tenant_id, user_id=None, resource="ai_requests", unit="request",
            value=3, idempotency_key="reserve:1", task_id="task-1")
    reserve(db, tenant_id=tenant_id, user_id=None, resource="ai_requests", unit="request",
            value=3, idempotency_key="reserve:1", task_id="task-1")
    db.commit()
    account = db.scalar(select(QuotaAccount).where(QuotaAccount.resource == "ai_requests"))
    assert account.reserved == Decimal("3.00000000")
    settle(db, tenant_id=tenant_id, user_id=None, resource="ai_requests", unit="request",
           reserved_value=3, actual_value=1, idempotency_key="settle:1", task_id="task-1")
    settle(db, tenant_id=tenant_id, user_id=None, resource="ai_requests", unit="request",
           reserved_value=3, actual_value=1, idempotency_key="settle:1", task_id="task-1")
    db.commit()
    account = db.scalar(select(QuotaAccount).where(QuotaAccount.resource == "ai_requests"))
    assert account.reserved == Decimal("0E-8") and account.consumed == Decimal("1.00000000")


def test_quota_limit_and_idempotency_conflict(session):
    db, tenant_id = session
    with pytest.raises(QuotaExceeded):
        reserve(db, tenant_id=tenant_id, user_id=None, resource="ai_requests", unit="request",
                value=11, idempotency_key="reserve:too-large", task_id="task-2")
    reserve(db, tenant_id=tenant_id, user_id=None, resource="ai_requests", unit="request",
            value=2, idempotency_key="reserve:2", task_id="task-2")
    db.commit()
    with pytest.raises(IdempotencyConflict):
        reserve(db, tenant_id=tenant_id, user_id=None, resource="ai_requests", unit="request",
                value=3, idempotency_key="reserve:2", task_id="task-2")


def test_release_returns_reserved_quota(session):
    db, tenant_id = session
    reserve(db, tenant_id=tenant_id, user_id=None, resource="ai_requests", unit="request",
            value=4, idempotency_key="reserve:3", task_id="task-3")
    release(db, tenant_id=tenant_id, user_id=None, resource="ai_requests", unit="request",
            reserved_value=4, idempotency_key="release:3", task_id="task-3", reason="cancelled")
    db.commit()
    account = db.scalar(select(QuotaAccount).where(QuotaAccount.resource == "ai_requests"))
    assert account.reserved == Decimal("0E-8") and account.consumed == Decimal("0E-8")
    assert db.scalar(select(LedgerEvent).where(LedgerEvent.event_type == "release")) is not None


def test_concurrent_reservations_never_exceed_grant(tmp_path):
    from concurrent.futures import ThreadPoolExecutor
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    database = tmp_path / "quota.sqlite"
    engine = create_engine(f"sqlite:///{database}", connect_args={"check_same_thread": False, "timeout": 30})
    Base.metadata.create_all(engine)
    factory = sessionmaker(engine, expire_on_commit=False)
    with factory() as db:
        tenant = Tenant(id=new_id(), name="concurrency", plan_code="test")
        db.add(tenant)
        db.flush()
        tenant_id = tenant.id
        grant(db, tenant_id=tenant_id, resource="hpc_core_hours", unit="core_hour", value=5,
              idempotency_key="grant:concurrency", reason="test")
        db.commit()

    def attempt(index):
        with factory() as db:
            try:
                reserve(db, tenant_id=tenant_id, user_id=None, resource="hpc_core_hours", unit="core_hour",
                        value=1, idempotency_key=f"reserve:concurrent:{index}", task_id=None)
                db.commit()
                return True
            except QuotaExceeded:
                db.rollback()
                return False

    with ThreadPoolExecutor(max_workers=10) as pool:
        outcomes = list(pool.map(attempt, range(10)))
    with factory() as db:
        account = db.scalar(select(QuotaAccount).where(QuotaAccount.resource == "hpc_core_hours"))
        assert sum(outcomes) == 5
        assert account.reserved == Decimal("5.00000000")
        assert account.reserved + account.consumed <= account.granted
    engine.dispose()
