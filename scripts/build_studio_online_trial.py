"""Build the opt-in Linux Studio trial (not the formal offline release)."""
from __future__ import annotations

import argparse
import gzip
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
from tempfile import TemporaryDirectory

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from scripts import build_studio_release as studio_release, release_agent
from scripts.release_support import ROOT, digest

PRODUCT = "CableStudio-Linux-x86_64-ONLINE-TRIAL"
LOCK = "requirements-linux-x86_64-cp312.lock"

START = """Cable Studio Linux x86_64 联网试用包
1. 需要 glibc 2.34+、CPython 3.12（含 venv）、Node.js 24.22.3 与 npm，
   以及系统 libGL.so.1 / libXrender.so.1。首次安装需联网；SQLite 原生模块
   可能需要 Python、make、C/C++ 编译器和对应的 Node 头文件。
2. 解压到新的可写目录，运行 ./start-studio-trial.sh。
   打开 http://127.0.0.1:18200/，开屏后直接显示登录页；离线选「进入本机工作台」。
3. 使用已有组织账号时，先停止本地试用进程，再运行
   ./start-studio-trial.sh --connect-cloud，在终端所示本机地址进入「我的」。
   云登录默认使用已登记的 8100 回调；如已占用，可设 TRIAL_PORT=8040。
4. 这是试用，不是旧工程自动迁移。旧版工程库的盘点、归档与历史对照
   见 studio/docs/旧版工程数据接续.md。不要直接覆盖旧目录或旧数据库。
   要打开已校验迁移的独立目录，可用 ./start-studio-trial.sh --home /绝对路径/新工作区。
5. 禁止将软件工程样例当作现场设计依据。云端作业需要组织授权并会用到额度；
   未登录、未连接或超出授权时不得把状态解读为已接通。
"""


def write_json(path: Path, value: dict) -> None:
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def build(output: Path, wheel_lock: Path, notices: Path, node: Path, root: Path = ROOT) -> None:
    root = root.resolve()
    output = output.resolve()
    output.parent.mkdir(parents=True, exist_ok=True)
    if output.exists():
        raise FileExistsError("请选择新的输出文件名")
    ui = root / "studio" / "dist"
    studio_release.validate_ui(ui)
    source_commit = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=root, text=True).strip()
    if subprocess.run(["git", "diff", "--quiet", "HEAD", "--", "studio", "scripts"], cwd=root).returncode:
        raise RuntimeError("请先提交 Studio 相关源码；不能将未提交的运行时代码标成已有版本")
    evidence = studio_release.validation_sources(root, node)
    paths, imports = studio_release.studio_sources(root, evidence_files=evidence)
    studio = root / "studio"
    package = json.loads((studio / "package.json").read_text("utf-8"))
    lock = json.loads((studio / "package-lock.json").read_text("utf-8"))
    node_version = json.loads((root / "scripts/node_runtime.lock.json").read_text())["version"]
    dependencies = {name: package["dependencies"][name] for name in sorted({release_agent.package_name(item) for item in imports})}
    engines = {"node": node_version}
    derived = release_agent.production_lock(lock, dependencies, version=package["version"], engines=engines)
    derived["name"] = derived["packages"][""]["name"] = "cable-studio-online-linux-trial"
    for value in derived["packages"].values():
        if resolved := value.get("resolved"):
            canonical_url = resolved.replace("https://registry.npmmirror.com/", "https://registry.npmjs.org/", 1)
            if not canonical_url.startswith("https://registry.npmjs.org/") or not value.get("integrity"):
                raise RuntimeError("拒绝未锁完整性或未知 registry 的 npm 包")
            value["resolved"] = canonical_url
    with TemporaryDirectory(prefix="studio-trial-", dir=output.parent) as temp:
        stage = Path(temp) / PRODUCT
        stage.mkdir()
        for name in paths:
            dest = stage / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(root / name, dest)
        shutil.copytree(ui, stage / "studio/dist")
        shutil.copytree(root / "licenses", stage / "licenses")
        shutil.copyfile(wheel_lock, stage / LOCK)
        shutil.copyfile(notices, stage / "THIRD_PARTY_NOTICES.txt")
        launcher = stage / "start-studio-trial.sh"
        shutil.copyfile(root / "scripts/start_studio_online_trial.sh", launcher)
        launcher.chmod(0o755)
        (stage / "SOURCE-COMMIT").write_text(source_commit + "\n", encoding="utf-8")
        (stage / "START-HERE.txt").write_text(START, encoding="utf-8")
        write_json(stage / "studio/package.json", {"name": derived["name"], "version": package["version"], "private": True,
                                                  "type": "module", "engines": engines, "dependencies": dependencies})
        write_json(stage / "studio/package-lock.json", derived)
        files = sorted(file for file in stage.rglob("*") if file.is_file())
        manifest = stage / "PAYLOAD-SHA256SUMS"
        manifest.write_text("".join(f"{digest(file)}  ./{file.relative_to(stage).as_posix()}\n" for file in files), encoding="utf-8")

        def sanitize(entry: tarfile.TarInfo) -> tarfile.TarInfo:
            entry.uid = entry.gid = entry.mtime = 0
            entry.uname = entry.gname = ""
            return entry

        tmp = Path(temp) / "package.tar.gz"
        with tmp.open("wb") as raw, gzip.GzipFile(fileobj=raw, mode="wb", filename="", mtime=0) as gz:
            with tarfile.open(fileobj=gz, mode="w|", format=tarfile.PAX_FORMAT) as archive:
                archive.add(stage, arcname=PRODUCT, filter=sanitize)
        tmp.replace(output)
    print(f"{digest(output)}  {output.name}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--wheel-lock", type=Path, required=True)
    parser.add_argument("--notices", type=Path, required=True)
    parser.add_argument("--node", type=Path, default=Path(shutil.which("node") or "node"))
    args = parser.parse_args()
    build(args.output, args.wheel_lock, args.notices, args.node)
