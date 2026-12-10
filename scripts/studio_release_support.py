"""Standalone Studio payload and runtime checks shared by builder and launcher."""
from __future__ import annotations

import json
import os
from pathlib import Path
import subprocess
import sys

from scripts import release_node_runtime, release_python_runtime
from scripts.release_support import manifest, python_path

PRODUCT = "cable-studio"
METADATA = "studio/release.json"
ENTRY = "host/server.ts"
MAINTENANCE = "scripts/workspace.ts"
FORMAT = "cablesim.studio/1"
MODEL_ENVIRONMENT = frozenset({
    "DEEPSEEK_API_KEY", "CABLE_STUDIO_MODEL_BASE_URL", "CABLE_STUDIO_MODEL_ID",
    "CABLE_STUDIO_MODEL_API_KEY", "CABLE_STUDIO_MODEL_THINKING", "CABLE_STUDIO_USER",
})
# Studio is an OIDC public client. Forward only its exact non-secret settings.
ACCOUNT_ENVIRONMENT = frozenset({
    "CABLESIM_CONTROL_PLANE_URL", "CABLESIM_OIDC_ISSUER", "CABLESIM_OIDC_CLIENT_ID",
    "CABLESIM_OIDC_AUDIENCE", "CABLESIM_OIDC_SCOPE", "CABLESIM_OIDC_REDIRECT_URI",
})
CONNECTION_ENVIRONMENT = frozenset({
    "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY", "SSL_CERT_FILE", "SSL_CERT_DIR",
    "NODE_EXTRA_CA_CERTS",
})


def studio_manifest(root: Path, *, check_files: bool = True) -> dict:
    bundle = manifest(root, check_files=check_files)
    required = {METADATA, "studio/" + ENTRY, "studio/" + MAINTENANCE,
                "studio/dist/index.html", "studio/package-lock.json", "requirements.lock",
                "runtime/python-runtime.json", "runtime/node-runtime.json"}
    if bundle.get("product") != PRODUCT or not required <= bundle["files"].keys():
        raise RuntimeError("这不是完整的 Cable Studio 独立发行包。")
    metadata = json.loads((root / METADATA).read_text("utf-8"))
    if (metadata.get("format") != FORMAT or metadata.get("entry") != ENTRY
            or metadata.get("maintenance") != MAINTENANCE or metadata.get("ui") != "dist"):
        raise RuntimeError("Cable Studio 运行入口与发行清单不一致。")
    return bundle


def workspace_home(root: Path, home: Path) -> Path:
    """An upgrade replaces the extracted program, never the engineering workspace."""
    root, home = root.resolve(), home.expanduser().resolve()
    if home == root or root in home.parents or home in root.parents:
        raise RuntimeError("Studio 工程目录与程序目录必须相互独立；不能互相包含。")
    if home.exists() and not home.is_dir():
        raise RuntimeError("Studio 工程目录不是文件夹。")
    return home


def runtime_environment(root: Path, home: Path, port: int, inherited: dict[str, str] | None = None) -> dict[str, str]:
    if type(port) is not int or not 1 <= port <= 65535:
        raise RuntimeError("Studio 端口应为 1–65535。")
    root = root.resolve()
    home = workspace_home(root, home)
    source = os.environ if inherited is None else inherited
    environment = release_node_runtime.isolated_environment(source)
    environment.update({key: value for key, value in source.items()
                        if key in MODEL_ENVIRONMENT or key in ACCOUNT_ENVIRONMENT or key.upper() in CONNECTION_ENVIRONMENT})
    python = python_path(root)
    environment.update({"CABLE_STUDIO_HOME": str(home), "CABLE_STUDIO_PORT": str(port),
                        "CABLE_STUDIO_PYTHON": str(python), "CABLESIM_PLUGIN_PYTHON": str(python),
                        "PIP_NO_INDEX": "1", "PYTHONUTF8": "1", "PYTHONDONTWRITEBYTECODE": "1",
                        "PYTHONNOUSERSITE": "1", "OMP_NUM_THREADS": "1", "MKL_NUM_THREADS": "1",
                        "OPENBLAS_NUM_THREADS": "1"})
    libraries = root / "runtime/linux-libs"
    if sys.platform == "linux" and libraries.is_dir():
        environment["LD_LIBRARY_PATH"] = str(libraries)
        environment["CABLESIM_PLUGIN_PYTHON"] = str(root / "scripts/release_python.sh")
    return environment


def verify_node_modules(node: Path, studio: Path) -> dict:
    """Import both entries and actually open SQLite with the distributed Node ABI."""
    script = (
        "import { pathToFileURL } from 'node:url';"
        "import { resolve } from 'node:path';"
        "for (const name of JSON.parse(process.argv[1])) await import(pathToFileURL(resolve(name)).href);"
        "await import('@earendil-works/pi-coding-agent');"
        "const {default:Database} = await import('better-sqlite3');"
        "const db = new Database(':memory:');"
        "try { db.exec('create table probe (value integer); insert into probe values (42)');"
        "if (db.prepare('select value from probe').get().value !== 42) throw new Error('SQLite probe failed');"
        "console.log(JSON.stringify({node:process.versions.node,abi:process.versions.modules,"
        "sqlite:db.prepare('select sqlite_version() as version').get().version})); } finally { db.close(); }"
    )
    try:
        response = subprocess.run([str(node), "--input-type=module", "-e", script,
                                   json.dumps([ENTRY, MAINTENANCE])], cwd=studio,
                                  env=release_node_runtime.isolated_environment(extra={"PI_OFFLINE": "1", "PI_TELEMETRY": "0"}), capture_output=True,
                                  text=True, encoding="utf-8", timeout=180, check=True)
        observed = json.loads(response.stdout.strip())
        if not all(isinstance(observed.get(name), str) and observed[name] for name in ("node", "abi", "sqlite")):
            raise ValueError("incomplete SQLite runtime report")
        return observed
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        detail = error.stderr[-4000:] if isinstance(error, subprocess.CalledProcessError) else str(error)
        raise RuntimeError("Studio 无法使用随包 Node.js 加载宿主和 SQLite 原生模块：\n" + detail) from error


def verify_python_core(root: Path, environment: dict[str, str]) -> None:
    """Load the actual catalogue/Studio core, without running a native solver."""
    script = (
        "import json,sys;from pathlib import Path;root=Path(sys.argv[1]);"
        "sys.path[:0]=[str(root),str(root/'studio/core')];"
        "import openpyxl,xlrd,cadquery;"
        "from studio_core.__main__ import handle;"
        "reply=handle({'id':1,'method':'ping','params':{}});"
        "assert reply=={'id':1,'result':{'ok':True}},reply;"
        "assert Path(sys.base_prefix).resolve()==(root/'runtime/python').resolve(),sys.base_prefix;"
        "print(json.dumps(reply))"
    )
    subprocess.run([str(python_path(root)), "-I", "-B", "-c", script, str(root)], cwd=root,
                   env=release_python_runtime.clean_python_environment(environment),
                   check=True, timeout=180, capture_output=True, text=True, encoding="utf-8")
