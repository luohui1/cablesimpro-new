"""Verify, prepare offline dependencies and run the standalone Studio distribution."""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import signal
import socket
import subprocess
import sys
import time
from urllib.error import URLError
from urllib.request import ProxyHandler, build_opener
import webbrowser

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from scripts import release_node_runtime, release_python_runtime
from scripts.release_support import (InstallLock, ROOT, atomic_json, digest, native_runtime_policy,
                                     node_runtime_policy, python_path, utf8_output, windows_long_paths_enabled,
                                     windows_path_policy)
from scripts.studio_release_support import (ENTRY, MAINTENANCE, runtime_environment, studio_manifest, verify_node_modules,
                                           verify_python_core, workspace_home)


def prepare(root: Path, home: Path, port: int) -> tuple[dict, dict[str, str]]:
    """Nothing from the workspace is copied into the program, or used as package input."""
    root = root.resolve()
    home = workspace_home(root, home)
    bundle = studio_manifest(root)
    environment = runtime_environment(root, home, port)
    native_runtime_policy(root)
    node_runtime_policy(root)
    if sys.platform == "win32":
        windows_path_policy(root, root / "wheelhouse", long_paths_enabled=windows_long_paths_enabled(),
                            payload=bundle["files"])
    with InstallLock(root / ".studio-install.lock"):
        node = release_node_runtime.installed_node(root)
        observed = release_node_runtime.inspect_runtime(node)
        expected = bundle.get("node_runtime", {})
        if (observed.get("version") != expected.get("version") or observed.get("platform") != sys.platform
                or observed.get("arch") != "x64" or not observed.get("typescript")):
            raise RuntimeError("随包 Node.js 与 Studio 发行清单不一致。")
        release_python_runtime.installed_base_python(root)
        shim = root / "scripts/release_python.sh"
        if sys.platform == "linux" and shim.is_file():
            shim.chmod(0o755)
        python = python_path(root)
        receipt = root / ".studio-install.json"
        saved = json.loads(receipt.read_text("utf-8")) if receipt.is_file() else {}
        identity = {"build_id": bundle["build_id"], "requirements_sha256": digest(root / "requirements.lock")}
        if saved and any(saved.get(key) != value for key, value in identity.items()):
            raise RuntimeError("此目录已有其他版本的 Python 环境；请把发行包解压到新目录，再使用原工程目录。")
        if python.is_symlink():
            raise RuntimeError("发行 Python 环境不能链接到外部解释器。")
        if not python.is_file():
            release_python_runtime.create_environment(root, environment)
        if not saved:
            clean = release_python_runtime.clean_python_environment(environment)
            subprocess.run([str(python), "-I", "-B", "-m", "pip", "install", "--no-index", "--no-cache-dir",
                            "--disable-pip-version-check", "--require-hashes", "--find-links", str(root / "wheelhouse"),
                            "-r", str(root / "requirements.lock")], cwd=root, env=clean, check=True)
            subprocess.run([str(python), "-I", "-B", "-m", "pip", "check"], cwd=root, env=clean, check=True)
        sqlite = verify_node_modules(node, root / "studio")
        verify_python_core(root, environment)
        if not saved:
            atomic_json(receipt, {**identity, "offline": True, "node_runtime": sqlite})
    return bundle, environment


def check_port(port: int) -> None:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        try:
            probe.bind(("127.0.0.1", port))
        except OSError as error:
            raise RuntimeError(f"Studio 端口 {port} 已被占用；请停止现有服务或指定 --port。") from error


def wait_ready(process: subprocess.Popen, port: int, home: Path, timeout: float = 60) -> str:
    url = f"http://127.0.0.1:{port}/"
    # A corporate HTTP proxy must not receive workspace paths or loopback startup probes.
    opener = build_opener(ProxyHandler({}))
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise RuntimeError(f"Studio 启动进程已退出（{process.returncode}）。")
        try:
            with opener.open(url + "api/status", timeout=1) as response:
                status = json.loads(response.read(1024 * 1024))
            if status.get("home") == str(home) and process.poll() is None:
                return url
        except (OSError, URLError, ValueError):
            pass
        time.sleep(0.1)
    raise RuntimeError("Studio 未在启动时限内就绪；请查看上面的宿主错误。")


def stop(process: subprocess.Popen) -> None:
    if process.poll() is not None:
        return
    try:
        if os.name == "nt":
            process.send_signal(signal.CTRL_BREAK_EVENT)
        else:
            # Node first drains accepted operations and waits for its Python core. Signalling
            # the group here would kill that core before its final records were persisted.
            process.send_signal(signal.SIGTERM)
        process.wait(timeout=30)
    except (OSError, subprocess.TimeoutExpired):
        if os.name == "nt":
            subprocess.run(["taskkill", "/PID", str(process.pid), "/T", "/F"], check=False,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        else:
            try:
                os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
        process.wait()


def serve(root: Path, home: Path, port: int, *, open_browser: bool = True) -> int:
    bundle, environment = prepare(root, home, port)
    home = Path(environment["CABLE_STUDIO_HOME"])
    check_port(port)
    options = {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP} if os.name == "nt" else {"start_new_session": True}
    process = subprocess.Popen([str(release_node_runtime.installed_node(root)), str(root / "studio" / ENTRY)],
                               cwd=root, env=environment, **options)
    previous = {}

    def terminate(_signum, _frame):
        raise KeyboardInterrupt

    signals = [signal.SIGINT, signal.SIGTERM]
    if os.name == "nt":
        signals.append(signal.SIGBREAK)
    for signum in signals:
        previous[signum] = signal.signal(signum, terminate)
    try:
        url = wait_ready(process, port, home)
        print(json.dumps({"status": "ready", "product": "Cable Studio", "url": url,
                          "home": str(home), "build_id": bundle["build_id"]}, ensure_ascii=False), flush=True)
        if open_browser:
            webbrowser.open(url)
        return process.wait()
    except KeyboardInterrupt:
        return 0
    finally:
        stop(process)
        for signum, handler in previous.items():
            signal.signal(signum, handler)


def workspace_command(root: Path, arguments: list[str]) -> int:
    # Keep command validation in the maintenance CLI; inspect only its actual workspace
    # option so a release cannot restore into, or snapshot over, its own program directory.
    parser = argparse.ArgumentParser(add_help=False, allow_abbrev=False)
    parser.add_argument("--home")
    options, _ = parser.parse_known_args(arguments)
    root = root.resolve()
    caller = Path.cwd()
    if options.home is not None and not options.home.strip():
        raise RuntimeError("--home 需要非空的工作区路径。")
    home = Path(options.home if options.home is not None else os.environ.get("CABLE_STUDIO_HOME", "~/CableStudio-data"))
    _, environment = prepare(root, home, 8200)
    forwarded = []
    index = 0
    while index < len(arguments):
        argument = arguments[index]
        if argument == "--":
            forwarded.extend(arguments[index:])
            break
        if argument == "--home":
            forwarded.extend([argument, environment["CABLE_STUDIO_HOME"]])
            index += 2
            continue
        if argument.startswith("--home="):
            argument = "--home=" + environment["CABLE_STUDIO_HOME"]
        forwarded.append(argument)
        index += 1
    return subprocess.run([str(release_node_runtime.installed_node(root)), str(root / "studio" / MAINTENANCE),
                           *forwarded], cwd=caller, env=environment).returncode


def main(arguments: list[str] | None = None) -> int:
    utf8_output()
    arguments = sys.argv[1:] if arguments is None else arguments
    if arguments and arguments[0] == "workspace":
        return workspace_command(ROOT, arguments[1:])
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--home", type=Path, default=Path(os.environ.get("CABLE_STUDIO_HOME", "~/CableStudio-data")),
                        help="Engineering workspace outside the extracted program directory")
    parser.add_argument("--port", type=int, default=int(os.environ.get("CABLE_STUDIO_PORT", "8200")))
    parser.add_argument("--check", action="store_true", help="Prepare offline dependencies and verify runtimes, without starting Studio")
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args(arguments)
    if args.check:
        bundle, _ = prepare(ROOT, args.home, args.port)
        print(json.dumps({"status": "verified", "product": "Cable Studio", "build_id": bundle["build_id"]}))
        return 0
    return serve(ROOT, args.home, args.port, open_browser=not args.no_browser)


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except KeyboardInterrupt:
        raise SystemExit(0)
    except (OSError, RuntimeError, ValueError, subprocess.SubprocessError) as error:
        detail = error.stderr if isinstance(error, subprocess.CalledProcessError) and error.stderr else str(error)
        print("Studio 启动失败：" + str(detail)[-4000:], file=sys.stderr)
        raise SystemExit(1)
