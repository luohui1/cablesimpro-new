# CableSimPro Control Plane

A separate multi-tenant service. It does not turn the local-only Cable Studio host into a public multi-tenant server.

## Foundation

- OIDC JWT signature, issuer, audience, expiry and verified-email validation.
- First-login provisioning: a verified identity receives a personal organization, server-selected default plan and initial quota grants.
- Organization memberships, role-gated invitations and tenant-scoped reads.
- Database-backed quota ledger with grant / reserve / settle / release / adjust events, idempotency keys and atomic conditional updates.
- OpenAI-compatible server-side proxy with model allowlisting, pre-call reservation and provider-reported usage settlement.
- Explicit Slurm profile status and real SSH/Sinfo connectivity check. The adapter exposes allowlisted Slurm operations to trusted workers only.
- PostgreSQL is the production database. SQLite is for local development and focused tests.

## Not yet production-complete

- OIDC authorization-code callback, PKCE, refresh-token rotation and logout/session revocation.
- Alembic migrations and PostgreSQL concurrency integration test in deployment CI.
- Slurm worker integration with existing frozen CableSimPro batch/solver submission pipeline; no client-provided shell scripts are accepted.
- Streaming/cancellation for AI, provider fallback and production Secret Manager integration.
- Admin/member dashboard, audit export, backup/restore and operational alerting.

Do not present any external service as connected until its credentials, service and verification evidence exist.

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

Without valid OIDC and provider configuration, protected APIs reject unauthenticated requests and health reports the integrations as not configured.

## Production

Set CABLESIM_DATABASE_URL to PostgreSQL, configure OIDC issuer/audience/JWKS URL, AI provider base URL/model/API key, and an administrator-managed Slurm profile. Do not expose the service until TLS, reverse-proxy limits, secrets, migrations, backups and monitoring are configured.
