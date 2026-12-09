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


class SlurmAdapter:
    """Allowlisted SSH/Sinfo adapter. Only trusted workers may submit generated scripts."""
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
            return {"configured": True, "connected": False, "status": "configured", "ssh_alias": alias, "partition": partition}
        except (OSError, ValueError, TypeError):
            return {"configured": True, "connected": False, "status": "invalid_profile"}

    def _ssh(self, args: list[str], timeout=30, input_text=None) -> str:
        cfg = self.configuration()
        if cfg["status"] != "configured":
            raise SchedulerNotConfigured("Slurm profile is not configured")
        command = " ".join(shlex.quote(part) for part in args)
        try:
            result = self.runner(["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", cfg["ssh_alias"], command],
                input=input_text, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=timeout, check=False)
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
            return {"configured": True, "connected": bool(partitions), "status": "ready" if partitions else "no_partitions", "partitions": partitions}
        except (SchedulerNotConfigured, SchedulerError) as exc:
            return {"configured": True, "connected": False, "status": "unreachable", "message": str(exc)}

    def submit_generated_script(self, *, script: str, partition: str, cpus: int, memory_mb: int, wall_minutes: int) -> str:
        cfg = self.configuration()
        if cfg["status"] != "configured":
            raise SchedulerNotConfigured("Slurm profile is not configured")
        if not isinstance(script, str) or not script.startswith("#!/bin/") or len(script.encode()) > 256000:
            raise ValueError("invalid generated Slurm script")
        if partition != cfg["partition"] or not re.fullmatch(r"[A-Za-z0-9_.-]{1,64}", partition):
            raise ValueError("partition is not allowlisted")
        if not (1 <= cpus <= 256 and 256 <= memory_mb <= 1048576 and 1 <= wall_minutes <= 10080):
            raise ValueError("resource request exceeds policy")
        output = self._ssh(["sbatch", "--parsable", "--partition", partition, "--cpus-per-task", str(cpus),
                            "--mem", str(memory_mb), "--time", str(wall_minutes)], timeout=60, input_text=script)
        job_id = output.split(";", 1)[0].strip()
        if not re.fullmatch(r"[0-9]+", job_id):
            raise SchedulerError("Slurm returned invalid job id")
        return job_id

    def query(self, job_id: str) -> dict:
        if not re.fullmatch(r"[0-9]+", job_id):
            raise ValueError("invalid Slurm job id")
        return json.loads(self._ssh(["sacct", "-j", job_id, "--json"]))

    def cancel(self, job_id: str) -> None:
        if not re.fullmatch(r"[0-9]+", job_id):
            raise ValueError("invalid Slurm job id")
        self._ssh(["scancel", job_id])
