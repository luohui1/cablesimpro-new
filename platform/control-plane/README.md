# CableSimPro Control Plane

A separately deployed, multi-tenant resource platform. It does not expose the local-only Cable Studio host as a public multi-tenant service. The web app uses React, TypeScript, Vite, Tailwind CSS 4 and shadcn/ui (Base UI / base-nova component style).

## Delivered foundation

- OIDC JWT verification (signature/JWKS, issuer, audience, expiry, verified email); browser login uses Authorization Code + PKCE through `oidc-client-ts`.
- First-login provisioning: server creates a personal organization, applies the server-selected plan and grants initial quotas. Invitations add verified identities to another organization.
- Tenant-scoped organization memberships and role checks (`org_admin`, `project_admin`, `member`).
- Platform-admin-only Casdoor account creation, password/availability management, personal workspaces, quota provisioning and audit events.
- SQLAlchemy data model and Alembic migration for tenants, users, memberships, invitations, tasks, quota accounts and ledger events.
- Database-backed grant/reserve/settle/release/adjust ledger. Conditional SQL updates and idempotency keys protect reservations from overspend; quota balances are derived from ledger-backed account state.
- OpenAI-compatible server proxy with server-side model allowlist and API key, pre-call request/token reservation, provider usage settlement, and explicit `succeeded_usage_unknown` when the provider omits usage.
- Mistral-compatible OCR proxy with server-side credentials, idempotent request tracking, and page-count quota settlement.
- HPC task queue reuses CableSimPro's existing frozen plugin runtime and `HpcExecutor` / Slurm transport. Only plugin/capability allowlisted in the administrator profile can be scheduled. A configurable worker pool (`CABLESIM_HPC_WORKERS`) persists task state, resumes deterministic run identities after an uncertain disconnect, and settles from Slurm CPU seconds when available.
- Dashboard pages for organization members, quota balances/adjustments, ledger audit, task execution, provider/Slurm status and 30-day usage trends. Charts are based on saved ledger/task data; missing integration data is shown as unavailable rather than mocked.
- Docker Compose deployment with PostgreSQL, API migrations, Vite-built frontend and Nginx same-origin API proxy.

## Important integration boundaries

The service is deployable but cannot authenticate users, call an AI provider or submit to a private cluster until the operator supplies valid external configuration:
- OIDC access tokens must be signed JWTs whose audience is `CABLESIM_OIDC_AUDIENCE`; the issuer must include a verified email claim.
- Platform user management uses the server-only `CABLESIM_CASDOOR_URL`, `CABLESIM_CASDOOR_CLIENT_ID` and `CABLESIM_CASDOOR_CLIENT_SECRET`; `CABLESIM_CASDOOR_ORGANIZATION` defaults to `cablesim` and `CABLESIM_CASDOOR_APPLICATION` defaults to `cablesim-workbench`. Platform administrators create accounts here; self-signup remains disabled.
- The OIDC SPA application must register the exact `VITE_OIDC_REDIRECT_URI` and post-logout URL. PKCE is handled by the browser OIDC client. Access-token revocation remains controlled by the identity provider; platform user lifecycle actions are forwarded to Casdoor by the Control Center.
- AI API keys are server-only environment secrets. Configure a model allowlist. Pricing/cost analytics are intentionally not shown until a real provider price table is configured.
- OCR uses `CABLESIM_OCR_BASE_URL` (for example, `https://api.mistral.ai/v1`), `CABLESIM_OCR_MODEL` and the server-only secret `CABLESIM_OCR_API_KEY`.
- `CABLESIM_SLURM_PROFILE` must point to an administrator-managed profile compatible with `backend/kernel/hpc_executor.py` and `backend/kernel/batch_slurm.py`, including `ssh_alias`, `partition`, `remote_root`, `python`, `remote_plugins` and/or `remote_capabilities`. SSH keys and the profile must never be committed.
- Slurm jobs run through the existing sealed plugin/runtime pipeline. The API never accepts client shell scripts or arbitrary remote commands. GPU, memory-hour and storage metering require corresponding scheduler/accounting support and are not reported as measured until implemented.

## Local development

```sh
cd platform/control-plane
python -m venv .venv
. .venv/bin/activate
pip install -e '.[test]'
export CABLESIM_DATABASE_URL=sqlite:///./control-plane.sqlite
export CABLESIM_AUTO_CREATE_SCHEMA=1
uvicorn control_plane.app:app --host 127.0.0.1 --port 8300
```

In another terminal:

```sh
cd platform/control-plane/web
npm install
VITE_OIDC_AUTHORITY=https://identity.example.com/ \
VITE_OIDC_CLIENT_ID=cablesim-control-center \
VITE_OIDC_REDIRECT_URI=http://127.0.0.1:8301/auth/callback \
VITE_OIDC_AUDIENCE=cablesim-control-plane npm run dev
```

Register the local callback URL with the OIDC provider. The API and browser must agree on the audience.

## Production deployment

```sh
cd platform/control-plane
cp .env.example .env
# Fill every OIDC/AI/Slurm value and replace all example secrets.
docker compose -f compose.yaml up --build -d
```

The compose stack listens on port 8080. Configure TLS at the ingress/reverse proxy and restrict access to the admin surface. PostgreSQL migrations run before the API starts. Backups, secret rotation, alert delivery, rate-limit policy and production incident response must be connected to the operator's infrastructure before public launch.

## Validation

Focused SQLite ledger tests live in `tests/test_ledger.py`. The PR must run the dedicated control-plane CI for Python contracts and frontend TypeScript/Vite build. A successful CI build does not substitute for OIDC, Provider or Slurm live integration checks.


## Main workbench account entry

The primary CableSimPro frontend exposes the same identity and quota data at **我的**. It uses the existing shadcn-style component system already present in `frontend/src/components/ui`, with an Authorization Code + PKCE sign-in flow and a same-origin backend bridge. The account page reads `/v1/me`, `/v1/quota`, `/v1/tasks` and `/v1/hpc/status` from this service; it does not create a second quota store.

See [MAIN_APP_SETUP.md](./MAIN_APP_SETUP.md) and [main-app.env.example](./main-app.env.example) for the main host's environment configuration and IdP redirect setup. The main host requires:
- `CABLESIM_CONTROL_PLANE_URL` (normally the Control Center Nginx `/api` route),
- `CABLESIM_OIDC_ISSUER`, `CABLESIM_OIDC_CLIENT_ID`, and `CABLESIM_OIDC_AUDIENCE`,
- an exact registered `CABLESIM_OIDC_REDIRECT_URI`.

The local backend exposes only a narrow allowlist of account endpoints and forwards the user's bearer token to the Control Plane. It does not expose the Control Plane URL to arbitrary client requests, and does not store the user's password or OIDC tokens in the engineering database. The main app's quota display is organization-scoped and explicitly labelled as shared organization balance.
