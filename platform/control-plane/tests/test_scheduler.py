import json
from dataclasses import replace
from types import SimpleNamespace

from control_plane.config import Settings
from control_plane.scheduler import SlurmAdapter


def test_scheduler_check_and_queue_metrics_use_long_ssh_timeouts(tmp_path):
    profile = tmp_path / "slurm-profile.json"
    profile.write_text(json.dumps({
        "ssh_alias": "scnet",
        "partition": "compute",
        "remote_root": "/home/test",
        "python": "/usr/bin/python3",
    }), encoding="utf-8")
    calls = []

    def runner(args, **kwargs):
        calls.append((args, kwargs))
        output = "compute*\n" if "sinfo" in args[-1] else '{"jobs":[]}'
        return SimpleNamespace(returncode=0, stdout=output, stderr="")

    adapter = SlurmAdapter(replace(Settings.from_env(), slurm_profile=str(profile)), runner=runner)
    assert adapter.check()["status"] == "ready"
    assert calls[0][1]["timeout"] == 90
    assert ["-o", "ConnectTimeout=10"] == calls[0][0][3:5]

    assert adapter.metrics()["status"] == "ready"
    assert calls[1][1]["timeout"] == 120
