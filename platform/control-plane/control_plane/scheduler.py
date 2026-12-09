import json
import re
import shlex
import subprocess
from pathlib import Path

from .config import Settings


class SchedulerNotConfigured(Exception):
    pass


class SchedulerError(Exception):
    pass


def _remote_path(value):
    return isinstance(value, str) and bool(re.fullmatch(r"/[A-Za-z0-9_./-]+", value)) and all(
        part not in (".", "..") for part in value.split("/")
    )


class SlurmAdapter:
    """Status/probe facade for the existing frozen CableSimPro Slurm execution pipeline."""
    def __init__(self, settings: Settings, runner=subprocess.run):
        self.settings, self.runner = settings, runner

    def configuration(self) -> dict:
        if not self.settings.slurm_configured:
            return {"configured": False, "connected": False, "status": "not_configured"}
        try:
            path = Path(self.settings.slurm_profile).expanduser()
            if not path.is_file() or path.stat().st_size > 65536:
                raise ValueError("profile missing or too large")
            value = json.loads(path.read_text("utf-8"))
            alias, partition = value.get("ssh_alias"), value.get("partition")
            if not isinstance(alias, str) or not re.fullmatch(r"[A-Za-z0-9_.-]{1,64}", alias):
                raise ValueError("invalid SSH alias")
            if not isinstance(partition, str) or not re.fullmatch(r"[A-Za-z0-9_.-]{1,64}", partition):
                raise ValueError("invalid partition")
            if not _remote_path(value.get("remote_root")) or not _remote_path(value.get("python")):
                raise ValueError("remote_root and python must be absolute allowlisted paths")
            if not _remote_path(value.get("control_python", value["python"])):
                raise ValueError("invalid control_python path")
            plugins = value.get("remote_plugins", [])
            capabilities = value.get("remote_capabilities", {})
            if not isinstance(plugins, list) or any(not isinstance(x, str) or not re.fullmatch(r"[a-z][a-z0-9.-]{1,127}", x) for x in plugins):
                raise ValueError("invalid remote plugin allowlist")
            if not isinstance(capabilities, dict) or any(
                not isinstance(k, str) or not re.fullmatch(r"[a-z][a-z0-9.-]{1,127}", k)
                or not isinstance(v, list) or any(not isinstance(x, str) or not re.fullmatch(r"[a-z][a-z0-9-]{0,63}", x) for x in v)
                for k, v in capabilities.items()
            ):
                raise ValueError("invalid remote capability allowlist")
            return {"configured": True, "connected": False, "status": "configured",
                    "ssh_alias": alias, "partition": partition,
                    "remote_plugins": sorted(set(plugins)),
                    "remote_capabilities": {k: sorted(set(v)) for k, v in capabilities.items()}}
        except (OSError, ValueError, TypeError):
            return {"configured": True, "connected": False, "status": "invalid_profile"}

    def _ssh(self, args: list[str], timeout=90) -> str:
        cfg = self.configuration()
        if cfg["status"] != "configured":
            raise SchedulerNotConfigured("Slurm profile is not configured")
        command = " ".join(shlex.quote(part) for part in args)
        options = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10"]
        profile = json.loads(Path(self.settings.slurm_profile).expanduser().read_text("utf-8"))
        ssh_config = profile.get("ssh_config")
        if ssh_config:
            path = Path(ssh_config).expanduser()
            if not path.is_absolute() or not path.is_file():
                raise SchedulerError("administrator SSH config path is invalid")
            options = ["-F", str(path), *options]
        try:
            result = self.runner(["ssh", *options, cfg["ssh_alias"], command],
                capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=timeout, check=False)
        except (OSError, subprocess.TimeoutExpired):
            raise SchedulerError("Slurm SSH command failed or timed out") from None
        if result.returncode:
            raise SchedulerError("Slurm command failed: " + (result.stderr or result.stdout)[-500:])
        return result.stdout.strip()

    def check(self) -> dict:
        cfg = self.configuration()
        if cfg["status"] != "configured":
            return cfg
        try:
            partitions = sorted({x.strip().rstrip("*") for x in self._ssh(["sinfo", "--noheader", "--format=%P"]).splitlines() if x.strip()})
            return {"configured": True, "connected": bool(partitions),
                    "status": "ready" if partitions else "no_partitions", "partitions": partitions}
        except (SchedulerNotConfigured, SchedulerError) as exc:
            return {"configured": True, "connected": False, "status": "unreachable", "message": str(exc)}

    def metrics(self) -> dict:
        """Read real queue metrics from squeue; unavailable fields stay null."""
        cfg = self.configuration()
        if cfg["status"] != "configured":
            return {"status": cfg["status"], "configured": cfg["configured"], "source": "slurm:squeue"}
        try:
            payload = json.loads(self._ssh(["squeue", "--json"], timeout=120))
            jobs = payload.get("jobs")
            if not isinstance(jobs, list):
                raise ValueError("squeue JSON does not contain a jobs list")
            states = [str(job.get("job_state") or job.get("state") or "").upper() for job in jobs]
            pending = [job for job, state in zip(jobs, states) if "PENDING" in state]
            running = [job for job, state in zip(jobs, states) if "RUNNING" in state]
            cpus = []
            for job in running:
                value = job.get("cpus") or job.get("cpus_allocated") or job.get("num_cpus")
                if isinstance(value, int) and value >= 0:
                    cpus.append(value)
            import time
            waits = []
            for job in pending:
                submitted = job.get("submit_time")
                try:
                    if isinstance(submitted, (int, float)):
                        waits.append(max(0, time.time() - submitted))
                    elif isinstance(submitted, str):
                        from datetime import datetime
                        waits.append(max(0, (datetime.now().astimezone() - datetime.fromisoformat(submitted)).total_seconds()))
                except (ValueError, TypeError):
                    pass
            return {
                "status": "ready", "configured": True, "source": "slurm:squeue",
                "queue_depth": len(jobs), "pending_jobs": len(pending), "running_jobs": len(running),
                "allocated_cpus": sum(cpus) if len(cpus) == len(running) else None,
                "average_wait_seconds": round(sum(waits) / len(waits)) if waits else None,
                "pending_wait_samples": len(waits),
            }
        except (SchedulerNotConfigured, SchedulerError, ValueError, TypeError, json.JSONDecodeError) as exc:
            return {"status": "metrics_unavailable", "configured": True, "source": "slurm:squeue",
                    "message": str(exc)[:300]}
