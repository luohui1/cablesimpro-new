from __future__ import annotations

from dataclasses import asdict
from decimal import Decimal
import sys
from pathlib import Path
from uuid import UUID, uuid5

from sqlalchemy import select, update

from . import ledger
from .config import Settings
from .models import Task

REPOSITORY_ROOT = Path(__file__).resolve().parents[3]
if str(REPOSITORY_ROOT) not in sys.path:
    sys.path.insert(0, str(REPOSITORY_ROOT))


def run_hpc_task(task_id: str, sessions, settings: Settings) -> None:
    with sessions() as session:
        task = session.get(Task, task_id)
        if task is None or task.status != "running":
            return
        metadata = dict(task.request_metadata)
        tenant_id, user_id = task.tenant_id, task.user_id
        reserved = Decimal(metadata["reserved_core_hours"])
        plugin_id, capability = metadata["plugin_id"], metadata["capability"]
        cases, timeout_s = metadata["cases"], metadata["timeout_s"]

    try:
        from backend.kernel.hpc_executor import HpcExecutor
        from backend.plugin_host.registry import Registry

        plugin = Registry().get(plugin_id)
        plugin.verify()
        executor = HpcExecutor(profile=Path(settings.slurm_profile).expanduser(), operation=task_id)
        if not executor.required(plugin_id, capability):
            raise RuntimeError("该方法未被管理员的 Slurm profile 允许远端执行")
        result = executor.run(plugin_id, capability, cases, timeout_s=timeout_s, phase="run")
        remote = result.environment.get("remote_execution")
        if not isinstance(remote, dict) or remote.get("backend") != "slurm":
            raise RuntimeError("远端执行回执缺失；拒绝把本机执行当作超算结果")
        seconds = remote.get("actual_cpu_seconds")
        usage_known = type(seconds) in (int, float) and seconds >= 0
        raw_actual = Decimal(str(seconds)) / Decimal(3600) if usage_known else reserved
        usage_known = usage_known and raw_actual <= reserved
        actual = min(reserved, raw_actual)
        payload = {
            "run_id": result.run_id, "plugin_id": result.plugin_id, "plugin_version": result.plugin_version,
            "capability": result.capability, "method_version": result.method_version,
            "request_sha256": result.request_sha256, "environment": result.environment,
            "cases": [asdict(case) for case in result.cases],
            "actual_core_hours": str(actual), "usage_known": usage_known,
        }
        with sessions() as session:
            task = session.get(Task, task_id)
            if task is None:
                return
            ledger.settle(session, tenant_id=tenant_id, user_id=user_id, resource="hpc_core_hours",
                unit="core_hour", reserved_value=reserved, actual_value=actual,
                idempotency_key=f"{task_id}:settle:hpc_core_hours", task_id=task_id, usage_unknown=not usage_known)
            task.status = "succeeded" if all(c.status == "succeeded" for c in result.cases) else "failed"
            task.external_id = str(remote.get("job_id") or "") or None
            task.result_metadata = payload
            if task.status == "failed":
                task.error_code = "PLUGIN_CASE_FAILED"
            session.commit()
    except Exception as exc:
        code = getattr(exc, "code", type(exc).__name__)
        # HpcExecutor persists the deterministic plan and execution receipt. Use
        # sacct's terminal CPU seconds when present; otherwise hold an uncertain
        # remote submission for explicit reconciliation rather than double-submit.
        progress = {}
        try:
            from backend.kernel.hpc_executor import HpcExecutor
            executor = HpcExecutor(profile=Path(settings.slurm_profile).expanduser(), operation=task_id)
            run_id = str(uuid5(UUID(task_id), plugin_id + "/" + capability + "/run"))
            receipt = executor.root / run_id / "execution.json"
            if receipt.is_file():
                import json
                progress = json.loads(receipt.read_text("utf-8"))
        except Exception:
            progress = {}
        seconds = progress.get("actual_cpu_seconds")
        states = progress.get("slurm_states") or []
        terminal = bool(progress.get("state") in ("collecting", "completed", "failed") and
                        all(state not in ("PENDING", "RUNNING", "COMPLETING", "REQUEUED") for state in states))
        usage_known = terminal and type(seconds) in (int, float) and seconds >= 0
        raw_actual = Decimal(str(seconds)) / Decimal(3600) if usage_known else reserved
        usage_known = usage_known and raw_actual <= reserved
        actual = min(reserved, raw_actual)
        uncertain = bool(progress.get("job_id")) and not terminal or code in (
            "REMOTE_DISCONNECTED", "REMOTE_SUBMITTED", "REMOTE_SUBMITTING")
        with sessions() as session:
            task = session.get(Task, task_id)
            if task is None:
                return
            task.status = "reconciliation_required" if uncertain else "failed"
            task.error_code = str(code)[:64]
            task.external_id = str(progress.get("job_id") or "") or None
            task.result_metadata = {"message": str(getattr(exc, "message", exc))[:1000],
                "quota_reserved_core_hours": str(reserved), "actual_core_hours": str(actual),
                "usage_known": usage_known, "reconciliation_required": uncertain,
                "execution": progress}
            if not uncertain:
                if progress.get("job_id"):
                    ledger.settle(session, tenant_id=tenant_id, user_id=user_id, resource="hpc_core_hours",
                        unit="core_hour", reserved_value=reserved, actual_value=actual,
                        idempotency_key=f"{task_id}:settle:hpc_core_hours", task_id=task_id, usage_unknown=not usage_known)
                else:
                    ledger.release(session, tenant_id=tenant_id, user_id=user_id, resource="hpc_core_hours",
                        unit="core_hour", reserved_value=reserved, idempotency_key=f"{task_id}:release:hpc_core_hours",
                        task_id=task_id, reason="hpc_preflight_or_submission_failed")
            session.commit()


def recover_interrupted(sessions) -> None:
    # Called once by the API process before any worker threads start.
    with sessions() as session:
        session.execute(update(Task).where(Task.kind == "hpc", Task.status == "running")
                        .values(status="reconciliation_required", error_code="WORKER_RESTARTED"))
        session.commit()


def worker_loop(sessions, settings: Settings, stop_event) -> None:
    while not stop_event.is_set():
        task_id = None
        with sessions() as session:
            candidate = session.scalar(select(Task.id).where(Task.kind == "hpc", Task.status == "queued")
                                       .order_by(Task.created_at).limit(1))
            if candidate:
                claimed = session.execute(update(Task).where(Task.id == candidate, Task.status == "queued")
                                          .values(status="running"))
                session.commit()
                if claimed.rowcount == 1:
                    task_id = candidate
        if task_id:
            run_hpc_task(task_id, sessions, settings)
        else:
            stop_event.wait(1.5)
