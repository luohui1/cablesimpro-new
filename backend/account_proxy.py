from __future__ import annotations

import os
import re
from urllib.parse import urlsplit

import httpx
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse, Response

router = APIRouter(prefix="/api/account", tags=["account-bridge"])

_READ_ROUTES = {
    "v1/me",
    "v1/quota",
    "v1/ledger",
    "v1/tasks",
    "v1/hpc/status",
}
_WRITE_ROUTES = {
    ("POST", "v1/invitations/accept"),
}
_TASK_ACTION = re.compile(r"v1/tasks/[0-9a-fA-F-]{36}/(cancel|resume|resolve-ai-usage)$")


def _config() -> dict:
    issuer = os.getenv("CABLESIM_OIDC_ISSUER", "").strip().rstrip("/")
    client_id = os.getenv("CABLESIM_OIDC_CLIENT_ID", "").strip()
    audience = os.getenv("CABLESIM_OIDC_AUDIENCE", "").strip()
    control_plane_url = os.getenv("CABLESIM_CONTROL_PLANE_URL", "").strip().rstrip("/")
    parsed = urlsplit(control_plane_url) if control_plane_url else None
    issuer_parts = urlsplit(issuer) if issuer else None
    safe_issuer = bool(
        issuer_parts and issuer_parts.scheme in ("https", "http") and issuer_parts.hostname
        and not issuer_parts.username and not issuer_parts.password
        and not issuer_parts.query and not issuer_parts.fragment
        and (issuer_parts.scheme == "https" or issuer_parts.hostname in ("127.0.0.1", "localhost"))
    )
    safe_url = bool(
        parsed and parsed.scheme in ("https", "http") and parsed.hostname
        and not parsed.username and not parsed.password and not parsed.query and not parsed.fragment
        and (parsed.scheme == "https" or parsed.hostname in ("127.0.0.1", "localhost"))
    )
    enabled = bool(issuer and safe_issuer and client_id and audience and safe_url)
    return {
        "enabled": enabled,
        "issuer": issuer,
        "client_id": client_id,
        "audience": audience,
        "scope": os.getenv("CABLESIM_OIDC_SCOPE", "openid profile email offline_access").strip(),
        "redirect_uri": os.getenv("CABLESIM_OIDC_REDIRECT_URI", "").strip(),
        "message": "" if enabled else "云端账号服务尚未配置。请配置主程序的控制面地址与 OIDC 客户端。",
    }


@router.get("/config")
def account_config():
    """Public SPA settings only. Never returns server credentials or provider secrets."""
    return _config()


@router.api_route("/{path:path}", methods=["GET", "POST"])
async def account_proxy(path: str, request: Request):
    method = request.method.upper()
    if not (
        method == "GET" and path in _READ_ROUTES
        or (method, path) in _WRITE_ROUTES
        or method == "POST" and _TASK_ACTION.fullmatch(path)
    ):
        raise HTTPException(404, "账号服务接口不存在")

    config = _config()
    if not config["enabled"]:
        raise HTTPException(503, config["message"])

    authorization = request.headers.get("authorization", "")
    if not authorization.lower().startswith("bearer ") or len(authorization) > 16_384:
        raise HTTPException(401, "需要有效的组织账号访问令牌")

    body = await request.body()
    if len(body) > 2 * 1024 * 1024:
        raise HTTPException(413, "账号请求体超过 2 MiB 限制")

    base_url = os.getenv("CABLESIM_CONTROL_PLANE_URL", "").strip().rstrip("/")
    headers = {
        "Authorization": authorization,
        "Accept": request.headers.get("accept", "application/json"),
    }
    for name in ("content-type", "x-tenant-id", "idempotency-key"):
        value = request.headers.get(name)
        if value:
            headers[name] = value

    target = base_url + "/" + path
    if request.url.query:
        target += "?" + request.url.query
    try:
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(25.0, connect=5.0),
            follow_redirects=False,
        ) as client:
            upstream = await client.request(method, target, headers=headers, content=body or None)
    except httpx.HTTPError:
        raise HTTPException(502, "云端账号服务暂时不可用，请稍后重试") from None

    response_headers = {}
    for name in ("content-type", "www-authenticate", "retry-after"):
        value = upstream.headers.get(name)
        if value:
            response_headers[name] = value
    return Response(content=upstream.content, status_code=upstream.status_code, headers=response_headers)
