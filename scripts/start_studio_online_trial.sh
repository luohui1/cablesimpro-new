#!/usr/bin/env bash
set -euo pipefail
umask 077
root="$(CDPATH='' cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
cd "$root"
python="$(command -v "${TRIAL_PYTHON:-python3.12}" || true)"
node="$(command -v "${TRIAL_NODE:-node}" || true)"
npm="$(command -v "${TRIAL_NPM:-npm}" || true)"
[[ -n "$python" && -n "$node" && -n "$npm" ]] || { echo 'Requires CPython 3.12 (venv) and Node.js 24.22.3 (with npm).'; exit 1; }
[[ "$("$node" -p 'process.version+":"+process.arch+":"+process.platform')" == 'v24.22.3:x64:linux' ]] || { echo 'Requires Node.js 24.22.3 for Linux x86_64.'; exit 1; }
port="${TRIAL_PORT:-18200}"
[[ "$port" =~ ^[1-9][0-9]{3,4}$ ]] && ((port >= 1024 && port <= 65535)) || { echo 'Invalid TRIAL_PORT.'; exit 64; }
wheelhouse=
check=0
cloud=0
workspace_arg=
while [[ $# -gt 0 ]]; do
  case "$1" in
    --wheelhouse) [[ $# -ge 2 ]] || exit 64; wheelhouse="$(cd -- "$2" && pwd -P)"; shift 2;;
    --install-only) check=1; shift;;
    --connect-cloud) cloud=1; shift;;
    --home) [[ $# -ge 2 ]] || exit 64; workspace_arg="$2"; shift 2;;
    *) echo 'Usage: start-studio-trial.sh [--wheelhouse DIR] [--install-only] [--connect-cloud] [--home WORKSPACE]' >&2; exit 64;;
  esac
done
# Keep the isolated engineering-only default. The deployed public OIDC registration
# already allows the loopback ports below; never add a client secret.
port="${TRIAL_PORT:-18200}"
if ((cloud)); then
  port="${TRIAL_PORT:-8100}"
  : "${CABLESIM_CONTROL_PLANE_URL:=https://control.38.244.14.138.sslip.io/api}"
  : "${CABLESIM_OIDC_ISSUER:=https://auth.38.244.14.138.sslip.io}"
  : "${CABLESIM_OIDC_CLIENT_ID:=cablesim-workbench}"
  : "${CABLESIM_OIDC_AUDIENCE:=cablesim-workbench}"
  : "${CABLESIM_OIDC_SCOPE:=openid profile email offline_access}"
  if [[ ! -v CABLESIM_OIDC_REDIRECT_URI ]]; then
    case "$port" in
      8100|8040|5173) CABLESIM_OIDC_REDIRECT_URI="http://127.0.0.1:$port/auth/callback";;
      *) echo 'For the supplied cloud profile use TRIAL_PORT=8100, 8040 or 5173 (registered OIDC callbacks).' >&2; exit 64;;
    esac
  fi
fi
[[ "$port" =~ ^[1-9][0-9]{3,4}$ ]] && ((port >= 1024 && port <= 65535)) || { echo 'Invalid TRIAL_PORT.' >&2; exit 64; }
account=()
for key in CABLESIM_CONTROL_PLANE_URL CABLESIM_OIDC_ISSUER CABLESIM_OIDC_CLIENT_ID CABLESIM_OIDC_AUDIENCE CABLESIM_OIDC_SCOPE CABLESIM_OIDC_REDIRECT_URI; do
  [[ ! -v "$key" ]] || account+=("$key=${!key}")
done
sha256sum -c PAYLOAD-SHA256SUMS --quiet
for dir in .trial-state .venv studio/node_modules; do
  [[ ! -L "$dir" ]] || { echo "Unexpected symlink: $dir" >&2; exit 1; }
done
state="$root/.trial-state"
workspace="$state/engineering"
if [[ -n "$workspace_arg" ]]; then
  workspace="$(realpath -e -- "$workspace_arg")" || { echo 'The migrated Studio workspace directory must already exist.' >&2; exit 64; }
  [[ -d "$workspace" && -w "$workspace" ]] || { echo 'Workspace must be a writable directory.' >&2; exit 64; }
  case "$workspace/" in "$root/"*) echo 'Explicit workspace must be outside the extracted program.' >&2; exit 64;; esac
  case "$root/" in "$workspace/"*) echo 'Do not point Studio at a parent of the extracted program.' >&2; exit 64;; esac
fi

mkdir -p "$state/home" "$state/config" "$state/cache" "$state/data" "$state/runtime" "$state/tmp" "$state/npm-cache"
clean=(env -i "PATH=$(dirname "$node"):$(dirname "$python"):/usr/bin:/bin" "HOME=$state/home" "XDG_CONFIG_HOME=$state/config" "XDG_CACHE_HOME=$state/cache" "XDG_DATA_HOME=$state/data" "XDG_RUNTIME_DIR=$state/runtime" "TMPDIR=$state/tmp" "LANG=C.UTF-8" "PYTHONUTF8=1" "PYTHONDONTWRITEBYTECODE=1" "PI_OFFLINE=1" "PI_TELEMETRY=0")
setup=("${clean[@]}" "NPM_CONFIG_USERCONFIG=/dev/null" "NPM_CONFIG_GLOBALCONFIG=$state/config/npm-global" "NPM_CONFIG_CACHE=$state/npm-cache")
for key in HTTP_PROXY HTTPS_PROXY ALL_PROXY NO_PROXY http_proxy https_proxy all_proxy no_proxy SSL_CERT_FILE SSL_CERT_DIR NODE_EXTRA_CA_CERTS; do
  [[ ! -v "$key" ]] || setup+=("$key=${!key}")
done
"${clean[@]}" "$python" -I - <<'PY'
import ctypes, platform, sys
if sys.implementation.name != 'cpython' or sys.version_info[:2] != (3, 12) or platform.machine() != 'x86_64' or sys.platform != 'linux':
    raise SystemExit('Requires Linux x86_64 and CPython 3.12.')
name, version = platform.libc_ver()
if name != 'glibc' or tuple(map(int, version.split('.')[:2])) < (2, 34):
    raise SystemExit('Requires glibc >= 2.34.')
for name in ('libGL.so.1', 'libXrender.so.1'):
    try: ctypes.CDLL(name)
    except OSError as exc: raise SystemExit(f'Missing system library {name}: {exc}')
PY
if [[ ! -f "$state/dependencies.ok" ]]; then
  [[ ! -e .venv && ! -e studio/node_modules ]] || { echo 'Unverified or interrupted install. Use a fresh extraction and preserve any existing engineering workspace.' >&2; exit 1; }
  mkdir "$state/install.lock"
  trap 'rmdir "$state/install.lock"' EXIT
  "${clean[@]}" "$python" -I -m venv .venv
  index=(--index-url https://pypi.org/simple)
  [[ -z "$wheelhouse" ]] || index=(--no-index --find-links "$wheelhouse")
  "${setup[@]}" .venv/bin/python -m pip --isolated --disable-pip-version-check install --no-cache-dir --only-binary=:all: --require-hashes "${index[@]}" -r requirements-linux-x86_64-cp312.lock
  "${clean[@]}" .venv/bin/python -m pip check
  (cd studio
    "${setup[@]}" "$npm" ci --registry=https://registry.npmjs.org --omit=dev --ignore-scripts --no-audit --no-fund --no-progress
    "${setup[@]}" "$npm" rebuild better-sqlite3 --foreground-scripts --ignore-scripts=false --no-audit --no-fund
    "${clean[@]}" "$node" --input-type=module -e 'import Database from "better-sqlite3"; const d=new Database(":memory:"); if(d.prepare("select 42 as n").get().n!==42) process.exit(1); d.close();'
  )
  sha256sum requirements-linux-x86_64-cp312.lock studio/package-lock.json > "$state/dependencies.ok"
  rmdir "$state/install.lock"
  trap - EXIT
fi
sha256sum -c "$state/dependencies.ok" --quiet
((check == 0)) || exit 0
echo "Cable Studio Linux trial: http://127.0.0.1:$port/"
exec "${clean[@]}" "${account[@]}" "CABLE_STUDIO_PORT=$port" "CABLE_STUDIO_HOME=$workspace" "CABLE_STUDIO_PYTHON=$root/.venv/bin/python" "CABLESIM_PLUGIN_PYTHON=$root/.venv/bin/python" "$node" "$root/studio/host/server.ts"
