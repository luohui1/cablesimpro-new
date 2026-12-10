"""Build a platform-specific, offline Cable Studio distribution from a clean commit."""
from __future__ import annotations

import argparse
from hashlib import sha256
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from scripts import release_agent, release_native, release_node_runtime, release_python_runtime
from scripts.build_release import payload_files, wheel_lock
from scripts.release_support import FORMAT as RELEASE_FORMAT, MANIFEST, ROOT, digest, safe_relative, target, utf8_output
from scripts.studio_release_support import ENTRY, FORMAT, MAINTENANCE, METADATA, PRODUCT, verify_node_modules

# catalogue_core currently lives under backend/; plugin seals can also refer to shared backend sources.
SOURCE_ROOTS = {"backend", "cablesim_sdk", "plugin-spec", "plugins"}
SUPPORT = ("run_studio_release.py", "studio_release_support.py", "release_support.py", "release_python_runtime.py",
           "python_runtime.lock.json", "release_node_runtime.py", "node_runtime.lock.json", "release_python.sh")
DATA_PREFIXES = ("studio/core/", "studio/skills/", "studio/docs/")
LEGACY_MAINTENANCE = {"studio/scripts/legacy_migration.py", "studio/scripts/legacy_project.py"}


def studio_sources(root: Path, *, evidence_files: list[str] | None = None) -> tuple[list[str], set[str]]:
    """Close both runnable entries, then include runtime Python/data and sealed plugin sources."""
    tracked = set(subprocess.check_output(["git", "ls-files", "-z"], cwd=root).decode().split("\0"))
    local: set[Path] = set()
    bare: set[str] = set()
    for entry in (ENTRY, MAINTENANCE):
        paths, dependencies = release_agent.source_closure(root / "studio", entry)
        local.update(paths)
        bare.update(dependencies)
    names = {path.relative_to(root.resolve()).as_posix() for path in local}
    names.update(name for name in tracked if name and
                 (name.split("/")[0] in SOURCE_ROOTS or name.startswith(DATA_PREFIXES)
                  or name.startswith("studio/host/") and name.endswith(".json")))
    names.update("scripts/" + name for name in SUPPORT)
    names.update(LEGACY_MAINTENANCE & tracked)
    names.add("studio/README.md")
    names.add("design/tokens.css")
    for name in evidence_files or []:
        safe_relative(name)
        names.add(name)
    for name in sorted(names):
        path = root / name
        if name not in tracked or path.is_symlink() or not path.is_file():
            raise RuntimeError("Studio 发行源码必须是存在的 Git 跟踪普通文件：" + name)
    return sorted(names), bare


def validation_sources(root: Path, node: Path) -> list[str]:
    """Keep the method page's existing evidence available after extraction, without running it."""
    script = (
        "import { pathToFileURL } from 'node:url'; import { resolve } from 'node:path';"
        "const root=process.argv[1];"
        "const {readValidationEvidence}=await import(pathToFileURL(resolve(root,'studio/host/validation-evidence.ts')).href);"
        "const index=readValidationEvidence(root);"
        "const paths=index.plugins.flatMap(p=>p.capabilities.flatMap(c=>c.references.flatMap(r=>r.files.flatMap("
        "f=>f.status==='available'?[f.path]:f.status==='ambiguous'?f.candidates:[]))));"
        "console.log(JSON.stringify([...new Set(paths)].sort()));"
    )
    try:
        result = subprocess.run([str(node), "--input-type=module", "-e", script, str(root.resolve())],
                                cwd=root, env=release_node_runtime.isolated_environment(), capture_output=True,
                                text=True, encoding="utf-8", timeout=60, check=True)
        paths = json.loads(result.stdout)
        if not isinstance(paths, list) or not all(isinstance(path, str) for path in paths):
            raise ValueError("Invalid evidence file index")
        return paths
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        detail = error.stderr[-4000:] if isinstance(error, subprocess.CalledProcessError) else str(error)
        raise RuntimeError("无法读取 Studio 方法页的本机证据文件，发行打包已停止：\n" + detail) from error


def validate_ui(ui: Path) -> None:
    if (not (ui / "index.html").is_file() or not any(ui.rglob("*.js")) or not any(ui.rglob("*.css"))):
        raise RuntimeError("请先在 studio 目录完成 npm ci 和 npm run build；需要真实 index.html、JS、CSS。")
    if ui.is_symlink() or any(path.is_symlink() for path in ui.rglob("*")):
        raise RuntimeError("Studio 界面构建目录不能包含符号链接。")


def bundle_studio(root: Path, staged: Path, *, ui: Path, node: Path) -> dict:
    validate_ui(ui)
    evidence_files = validation_sources(root, node)
    sources, bare = studio_sources(root, evidence_files=evidence_files)
    studio = root / "studio"
    package = json.loads((studio / "package.json").read_text("utf-8"))
    lock_path = studio / "package-lock.json"
    lock = json.loads(lock_path.read_text("utf-8"))
    names = sorted({release_agent.package_name(name) for name in bare})
    declared = package.get("dependencies", {})
    if any(name not in declared for name in names):
        raise RuntimeError("Studio 运行入口引用了 package.json 未声明的生产依赖。")
    dependencies = {name: declared[name] for name in names}
    derived = release_agent.production_lock(lock, dependencies, version=package["version"], engines=package["engines"])
    derived["name"] = derived["packages"][""]["name"] = "cable-studio-release"
    for name in sources:
        destination = staged / name
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(root / name, destination)
    installed = staged / "studio"
    shutil.copytree(ui, installed / "dist")
    manifest = {"name": derived["name"], "version": package["version"], "private": True, "type": "module",
                "engines": package["engines"], "dependencies": dependencies}
    (installed / "package.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    (installed / "package-lock.json").write_text(json.dumps(derived, indent=2) + "\n", encoding="utf-8")
    program = shutil.which("npm.cmd" if os.name == "nt" else "npm")
    builder_node = shutil.which("node")
    if not program or not builder_node:
        raise RuntimeError("Studio 发行构建需要 npm 和与随包版本一致的 Node.js（安装端不需要）。")
    expected = release_node_runtime.inspect_runtime(node)
    observed = release_node_runtime.inspect_runtime(Path(builder_node))
    if any(observed[key] != expected[key] for key in ("version", "platform", "arch")):
        raise RuntimeError("构建机 Node.js 必须与随包 Node.js 完全一致，才能编译匹配 ABI 的 SQLite 模块。")
    environment = release_node_runtime.isolated_environment(extra={
        "PATH": str(node.parent) + os.pathsep + os.environ.get("PATH", ""),
        "npm_config_update_notifier": "false", "npm_config_fund": "false",
        "npm_config_target": expected["version"], "npm_config_runtime": "node",
    })
    # Lifecycle scripts are suppressed for the dependency tree. Only the required SQLite addon is rebuilt.
    subprocess.run([program, "ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund", "--no-progress"],
                   cwd=installed, env=environment, check=True)
    subprocess.run([program, "rebuild", "better-sqlite3", "--foreground-scripts", "--ignore-scripts=false", "--no-audit", "--no-fund"],
                   cwd=installed, env=environment, check=True)
    release_agent.prune_installed_tree(installed / "node_modules")
    sqlite = verify_node_modules(node, installed)
    metadata = {"format": FORMAT, "entry": ENTRY, "maintenance": MAINTENANCE, "ui": "dist",
                "source_files": sources, "evidence_files": evidence_files, "dependencies": dependencies,
                "studio_lock_sha256": digest(lock_path), "locked_packages": len(derived["packages"]) - 1,
                "runtime_probe": sqlite,
                "install": "Locked production dependencies; only better-sqlite3 lifecycle rebuilt; "
                           "both entries and an in-memory SQLite write/read verified with bundled Node.js."}
    (staged / METADATA).write_text(json.dumps(metadata, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return metadata


def write_launchers(staged: Path) -> None:
    (staged / "start.sh").write_text(
        '#!/bin/sh\nset -eu\ncase "$0" in\n'
        '  */*) studio_root=$(CDPATH= cd -- "${0%/*}" && pwd) ;;\n'
        '  *) studio_root=$(pwd) ;;\nesac\n'
        'studio_python="$studio_root/runtime/python/bin/python3.12"\n'
        'if [ ! -f "$studio_python" ]; then\n'
        "  printf '%s\\n' 'Cable Studio: extract the complete release ZIP; bundled Python is missing.' >&2\n"
        '  exit 1\nfi\nchmod u+x "$studio_python"\n'
        'exec "$studio_python" -I -B "$studio_root/scripts/run_studio_release.py" "$@"\n', encoding="utf-8")
    (staged / "start.sh").chmod(0o755)
    (staged / "start.cmd").write_text(
        '@echo off\nsetlocal\nset PYTHONUTF8=1\n'
        'if not exist "%~dp0runtime\\python\\python.exe" (\n'
        '  echo Cable Studio: extract the complete release ZIP; bundled Python is missing.\n'
        '  exit /b 1\n)\n'
        '"%~dp0runtime\\python\\python.exe" -I -B "%~dp0scripts\\run_studio_release.py" %*\n'
        'exit /b %errorlevel%\n', encoding="utf-8", newline="\r\n")


def build(ui: Path, wheels: Path, output: Path, *, root: Path = ROOT) -> dict:
    root = root.resolve()
    if sys.version_info[:2] != (3, 12) or target()["pointer_bits"] != 64 or sys.platform not in {"linux", "win32"}:
        raise RuntimeError("Studio 发行构建使用 Windows/Linux 的 64 位 CPython 3.12。")
    validate_ui(ui)
    if subprocess.run(["git", "diff", "--quiet", "HEAD", "--"], cwd=root).returncode:
        raise RuntimeError("发行构建要求干净的已提交源码；请先提交当前改动。")
    lock = wheel_lock(wheels)
    subprocess.run([sys.executable, str(root / "scripts/plugin_sdk.py"), "verify"], cwd=root, check=True)
    commit = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=root, text=True).strip()
    output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix="studio-package-", dir=output.parent) as scratch:
        staged = Path(scratch) / "CableStudio"
        staged.mkdir()
        python = release_python_runtime.bundle_runtime(staged, cache=root / ".data/python-downloads")
        node = release_node_runtime.bundle_runtime(staged, cache=root / ".data/node-downloads")
        native = release_native.bundle_native_runtime(staged)
        studio = bundle_studio(root, staged, ui=ui, node=release_node_runtime.runtime_path(staged))
        write_launchers(staged)
        shutil.copytree(wheels, staged / "wheelhouse")
        (staged / "requirements.lock").write_text(lock, encoding="utf-8")
        subprocess.run([str(release_python_runtime.runtime_path(staged)), "-I", "-B", "-m", "pip", "install",
                        "--dry-run", "--ignore-installed", "--no-index", "--no-cache-dir", "--require-hashes",
                        "--find-links", str(staged / "wheelhouse"), "-r", str(staged / "requirements.lock")],
                       env=release_python_runtime.clean_python_environment(), check=True)
        subprocess.run([sys.executable, str(root / "scripts/third_party_notices.py"),
                        "--wheelhouse", str(staged / "wheelhouse"), "--output", str(staged / "THIRD_PARTY_NOTICES.txt"),
                        "--node-modules", str(root / "studio/node_modules"),
                        "--node-modules", str(staged / "studio/node_modules")], check=True)
        with (staged / "THIRD_PARTY_NOTICES.txt").open("a", encoding="utf-8") as notices:
            for name, runtime in (("CPython", python), ("Node.js", node)):
                notices.write(f"\n{name} {runtime['version']} / {runtime['distribution']}\n{runtime['url']}\n")
                notices.write("SHA256 " + runtime["sha256"] + "\n" + "\n".join(runtime["license_files"]) + "\n")
            if native:
                notices.write("\nPrivate GLVND/X11 runtime: runtime/native-manifest.json; licenses in runtime/licenses/.\n")
        release_python_runtime.prune_bytecode(staged / "runtime/python")
        value = {"format": RELEASE_FORMAT, "product": PRODUCT, "target": target(), "git_commit": commit,
                 "python_runtime": python, "node_runtime": node, "studio": studio,
                 "native_runtime": {"manifest": release_native.METADATA, "minimum_glibc": native["minimum_glibc"]}
                 if native else None, "files": payload_files(staged, platform_name=sys.platform)}
        value["build_id"] = sha256(json.dumps(value, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
        (staged / MANIFEST).write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        # Installing/probing the staged package proves Python imports as well as the native Node ABI.
        # The temporary environment and receipt are not part of the distributed immutable payload.
        from scripts.run_studio_release import prepare
        prepare(staged, Path(scratch) / "workspace", 8200)
        shutil.rmtree(staged / ".venv")
        for name in (".studio-install.json", ".studio-install.lock"):
            (staged / name).unlink(missing_ok=True)
        temporary = Path(scratch) / output.name
        with zipfile.ZipFile(temporary, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
            for name in [*value["files"], MANIFEST]:
                archive.write(staged / name, "CableStudio/" + name)
        os.replace(temporary, output)
    source = output.with_suffix(".source.zip")
    subprocess.run(["git", "archive", "--format=zip", "--prefix=CableStudio-source/", "--output=" + str(source.resolve()),
                    commit], cwd=root, check=True)
    receipt = {"archive": str(output), "sha256": digest(output), "size_bytes": output.stat().st_size,
               "build_id": value["build_id"], "git_commit": commit, "target": target(),
               "source_archive": {"name": source.name, "sha256": digest(source), "size_bytes": source.stat().st_size}}
    output.with_suffix(output.suffix + ".json").write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
    return receipt


def main() -> int:
    utf8_output()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--studio-dist", type=Path, default=ROOT / "studio/dist")
    parser.add_argument("--wheelhouse", type=Path, required=True, help="Resolved CPython 3.12 platform wheels, including CAD")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    print(json.dumps(build(args.studio_dist, args.wheelhouse.resolve(), args.output.resolve()), ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (OSError, RuntimeError, ValueError, subprocess.CalledProcessError) as error:
        print("Studio 发行构建失败：" + str(error), file=sys.stderr)
        raise SystemExit(1)
