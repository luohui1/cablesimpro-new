import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState,
  type ReactNode,
} from "react";
import { desktopBridge } from "./desktop-bridge";

export type AccountAuthConfig = {
  enabled: boolean;
  issuer: string;
  client_id: string;
  audience: string;
  scope: string;
  redirect_uri: string;
  message: string;
};

type OidcMetadata = {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  end_session_endpoint?: string;
};

type TokenSet = {
  access_token: string;
  token_type: string;
  expires_at: number;
  refresh_token?: string;
  id_token?: string;
  scope?: string;
  session_id: string;
  config_id: string;
};

type Transaction = {
  state: string;
  verifier: string;
  redirect_uri: string;
  config_id: string;
};

type AccountAuthValue = {
  config: AccountAuthConfig | null;
  ready: boolean;
  sessionId: string | null;
  preferredTenant: string;
  selectTenant: (tenant: string) => void;
  callbackError: string | null;
  error: string | null;
  login: () => Promise<void>;
  cancelLogin: () => Promise<void>;
  logout: () => Promise<void>;
  getAccessToken: () => Promise<string | null>;
  /** True inside the Windows desktop shell, where sign-in runs in the shell's main process and system browser. */
  desktop: boolean;
};

const TENANT_KEY = "cable-studio:account:tenant";
const SESSION_KEY = "cable-studio:account:session";
const TRANSACTION_KEY = "cable-studio:account:oidc-transaction";
const Context = createContext<AccountAuthValue | null>(null);

function readSession(config: AccountAuthConfig): TokenSet | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(SESSION_KEY) || "null") as TokenSet | null;
    return value && typeof value.access_token === "string" && typeof value.session_id === "string"
      && value.config_id === configId(config) && Number.isFinite(value.expires_at) ? value : null;
  } catch {
    return null;
  }
}

function randomValue(bytes = 32): string {
  const data = new Uint8Array(bytes);
  crypto.getRandomValues(data);
  let binary = "";
  for (const value of data) binary += String.fromCharCode(value);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64Url(data: ArrayBuffer): string {
  const bytes = new Uint8Array(data);
  let binary = "";
  for (const value of bytes) binary += String.fromCharCode(value);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function redirectUri(config: AccountAuthConfig): string {
  const expected = window.location.origin + "/auth/callback";
  if (!config.redirect_uri) return expected;
  const actual = new URL(config.redirect_uri);
  if (actual.href !== expected) throw new Error("登录回调与当前 Studio 地址不一致；请使用已在登录服务登记的本机地址和端口。");
  return expected;
}

function configId(config: AccountAuthConfig): string {
  return JSON.stringify([config.issuer, config.client_id, config.audience, config.redirect_uri]);
}

function oidcEndpoint(value: string, issuer: string): string {
  const url = new URL(value);
  if (url.origin !== new URL(issuer).origin || url.username || url.password || url.hash) {
    throw new Error("登录服务端点不属于已配置的身份提供方。");
  }
  return url.href;
}

async function jsonResponse(response: Response, label: string): Promise<Record<string, unknown>> {
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(label);
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error(label);
  return payload as Record<string, unknown>;
}

// The browser never trusts ID-token claims for account authorization. The Control Plane
// verifies the signed JWT access token (issuer, audience, expiry and verified email)
// before it returns the user's account or provisions an organization.
function toTokenSet(payload: Record<string, unknown>, cfg: AccountAuthConfig, previous?: TokenSet): TokenSet {
  const access = payload.access_token;
  if (typeof access !== "string" || !access) throw new Error("身份提供方没有返回 access_token");
  const expires = Number(payload.expires_in);
  return {
    access_token: access,
    token_type: typeof payload.token_type === "string" ? payload.token_type : "Bearer",
    expires_at: Date.now() + (Number.isFinite(expires) && expires > 0 ? expires : 3600) * 1000,
    refresh_token: typeof payload.refresh_token === "string" ? payload.refresh_token : previous?.refresh_token,
    id_token: typeof payload.id_token === "string" ? payload.id_token : previous?.id_token,
    scope: typeof payload.scope === "string" ? payload.scope : previous?.scope,
    session_id: previous?.session_id ?? randomValue(16),
    config_id: configId(cfg),
  };
}

export function AccountAuthProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<AccountAuthConfig | null>(null);
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<TokenSet | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [callbackError, setCallbackError] = useState<string | null>(null);
  // Desktop shell: only a session id is visible here; the tokens stay in the shell's main process.
  const [desktopSessionId, setDesktopSessionId] = useState<string | null>(null);
  const [preferredTenant, setPreferredTenant] = useState(() => {
    try { return sessionStorage.getItem(TENANT_KEY) || ""; } catch { return ""; }
  });
  const selectTenant = useCallback((tenant: string) => {
    setPreferredTenant(tenant);
    try {
      if (tenant) sessionStorage.setItem(TENANT_KEY, tenant);
      else sessionStorage.removeItem(TENANT_KEY);
    } catch { /* session-only preference */ }
  }, []);

  const configRef = useRef<AccountAuthConfig | null>(null);
  const metadataRef = useRef<OidcMetadata | null>(null);
  const sessionRef = useRef<TokenSet | null>(null);
  const refreshInFlight = useRef<Promise<string | null> | null>(null);

  const saveSession = useCallback((value: TokenSet | null) => {
    sessionRef.current = value;
    setSession(value);
    try {
      if (value) sessionStorage.setItem(SESSION_KEY, JSON.stringify(value));
      else sessionStorage.removeItem(SESSION_KEY);
    } catch {
      setError("浏览器会话存储不可用，无法安全保持登录状态。");
    }
  }, []);

  const loadMetadata = useCallback(async (): Promise<OidcMetadata> => {
    const current = configRef.current;
    if (!current?.enabled) throw new Error(current?.message || "OIDC 尚未配置");
    if (metadataRef.current) return metadataRef.current;
    const issuer = current.issuer.replace(/\/+$/, "");
    const response = await fetch(issuer + "/.well-known/openid-configuration", { cache: "no-store", redirect: "error", credentials: "omit" });
    const payload = await jsonResponse(response, "无法读取 OIDC 服务发现文档");
    const returnedIssuer = typeof payload.issuer === "string" ? payload.issuer.replace(/\/+$/, "") : "";
    if (returnedIssuer !== issuer) throw new Error("OIDC issuer 与服务发现文档不一致");
    if (typeof payload.authorization_endpoint !== "string" || typeof payload.token_endpoint !== "string") {
      throw new Error("OIDC 服务发现文档缺少授权或令牌端点");
    }
    const value: OidcMetadata = {
      issuer,
      authorization_endpoint: oidcEndpoint(payload.authorization_endpoint, issuer),
      token_endpoint: oidcEndpoint(payload.token_endpoint, issuer),
      end_session_endpoint: typeof payload.end_session_endpoint === "string" ? oidcEndpoint(payload.end_session_endpoint, issuer) : undefined,
    };
    metadataRef.current = value;
    return value;
  }, []);

  const refreshSession = useCallback(async (current: TokenSet): Promise<TokenSet | null> => {
    const cfg = configRef.current;
    if (!cfg?.enabled || !current.refresh_token) return null;
    const metadata = await loadMetadata();
    const body = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: current.refresh_token,
      client_id: cfg.client_id,
    });
    const response = await fetch(metadata.token_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      cache: "no-store",
      redirect: "error", credentials: "omit",
    });
    if (sessionRef.current !== current) return null;
    if (!response.ok) {
      saveSession(null);
      return null;
    }
    const payload = await jsonResponse(response, "刷新登录状态失败");
    if (sessionRef.current !== current) return null;
    const next = toTokenSet(payload, cfg, current);
    saveSession(next);
    return next;
  }, [loadMetadata, saveSession]);

  const getAccessToken = useCallback(async (): Promise<string | null> => {
    const bridge = desktopBridge();
    if (bridge) return bridge.auth.getAccessToken().catch(() => null);
    const current = sessionRef.current;
    if (!current) return null;
    if (current.expires_at > Date.now() + 60_000) return current.access_token;
    if (!current.refresh_token) {
      saveSession(null);
      return null;
    }
    if (refreshInFlight.current) return refreshInFlight.current;
    const pending = refreshSession(current)
      .then(value => value?.access_token || null)
      .catch(() => {
        if (sessionRef.current === current) saveSession(null);
        return null;
      })
      .finally(() => { refreshInFlight.current = null; });
    refreshInFlight.current = pending;
    return pending;
  }, [refreshSession, saveSession]);

  const login = useCallback(async () => {
    const cfg = configRef.current;
    if (!cfg?.enabled) throw new Error(cfg?.message || "账号服务尚未配置");
    const bridge = desktopBridge();
    if (bridge) {
      const status = await bridge.auth.login();
      setDesktopSessionId(status.signedIn ? status.sessionId : null);
      return;
    }
    const callback = redirectUri(cfg);
    const metadata = await loadMetadata();
    const verifier = randomValue(48);
    const challenge = base64Url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
    const state = randomValue(32);
    const transaction: Transaction = { state, verifier, redirect_uri: callback, config_id: configId(cfg) };
    sessionStorage.setItem(TRANSACTION_KEY, JSON.stringify(transaction));
    const url = new URL(metadata.authorization_endpoint);
    url.searchParams.set("client_id", cfg.client_id);
    url.searchParams.set("redirect_uri", callback);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", cfg.scope || "openid profile email offline_access");
    url.searchParams.set("state", state);
    url.searchParams.set("code_challenge", challenge);
    url.searchParams.set("code_challenge_method", "S256");
    if (cfg.audience) url.searchParams.set("audience", cfg.audience);
    window.location.assign(url.toString());
  }, [loadMetadata]);

  const cancelLogin = useCallback(async () => {
    await desktopBridge()?.auth.cancelLogin();
  }, []);

  const logout = useCallback(async () => {
    const bridge = desktopBridge();
    if (bridge) {
      try { await bridge.auth.logout(); } finally { setDesktopSessionId(null); }
      selectTenant("");
      window.location.assign("/me");
      return;
    }
    const current = sessionRef.current;
    const cfg = configRef.current;
    saveSession(null);
    try {
      sessionStorage.removeItem(TRANSACTION_KEY);
      selectTenant("");
    } catch { /* local state was already cleared */ }
    if (!cfg?.enabled) {
      window.location.assign("/me");
      return;
    }
    try {
      const metadata = await loadMetadata();
      if (metadata.end_session_endpoint) {
        const url = new URL(metadata.end_session_endpoint);
        if (current?.id_token) url.searchParams.set("id_token_hint", current.id_token);
        url.searchParams.set("client_id", cfg.client_id);
        url.searchParams.set("post_logout_redirect_uri", window.location.origin + "/me");
        window.location.assign(url.toString());
        return;
      }
    } catch {
      // The local session is already cleared; return to the account page.
    }
    window.location.assign("/me");
  }, [loadMetadata, saveSession, selectTenant]);

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | undefined;
    const bootstrap = async () => {
      try {
        const response = await fetch("/api/account/config", { cache: "no-store" });
        const payload = await jsonResponse(response, "无法读取账号服务配置");
        const nextConfig = payload as unknown as AccountAuthConfig;
        if (typeof nextConfig.enabled !== "boolean" || (nextConfig.enabled
          && ![nextConfig.issuer, nextConfig.client_id, nextConfig.audience].every(value => typeof value === "string" && value.trim()))) {
          throw new Error("账号服务返回无效配置。");
        }
        if (!active) return;
        configRef.current = nextConfig;
        setConfig(nextConfig);

        const bridge = desktopBridge();
        if (bridge) {
          // The desktop shell owns the OIDC flow; the browser-tab session storage is never consulted.
          const status = await bridge.auth.status();
          if (active) setDesktopSessionId(status.signedIn ? status.sessionId : null);
          unsubscribe = bridge.auth.onChange(next => setDesktopSessionId(next.signedIn ? next.sessionId : null));
          return;
        }

        if (window.location.pathname === "/auth/callback") {
          const params = new URLSearchParams(window.location.search);
          const state = params.get("state") || "";
          const code = params.get("code") || "";
          // Never leave the short-lived authorization code in browser history or workspace preferences.
          window.history.replaceState(window.history.state, "", "/auth/callback");
          const transactionRaw = sessionStorage.getItem(TRANSACTION_KEY);
          sessionStorage.removeItem(TRANSACTION_KEY);
          if (params.get("error")) throw new Error("登录服务拒绝或取消了此次登录，请重试。");
          if (!nextConfig.enabled || !transactionRaw || !code) throw new Error("登录回调不完整，请重新登录");
          const transaction = JSON.parse(transactionRaw) as Transaction;
          if (!state || state !== transaction.state) throw new Error("登录 state 校验失败，请重新登录");
          if (transaction.config_id !== configId(nextConfig) || transaction.redirect_uri !== redirectUri(nextConfig)) {
            throw new Error("登录配置在授权期间已改变，请重新登录。");
          }
          const metadata = await loadMetadata();
          const body = new URLSearchParams({
            grant_type: "authorization_code",
            code,
            redirect_uri: transaction.redirect_uri,
            client_id: nextConfig.client_id,
            code_verifier: transaction.verifier,
          });
          const tokenResponse = await fetch(metadata.token_endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body,
            cache: "no-store", redirect: "error", credentials: "omit",
          });
          const tokenPayload = await jsonResponse(tokenResponse, "OIDC 登录令牌交换失败");
          const nextSession = toTokenSet(tokenPayload, nextConfig);
          saveSession(nextSession);
          sessionStorage.removeItem(TRANSACTION_KEY);
          if (active) setCallbackError(null);
          window.location.replace("/me");
          return;
        }

        const saved = nextConfig.enabled ? readSession(nextConfig) : null;
        if (saved) {
          sessionRef.current = saved;
          if (active) setSession(saved);
          if (saved.expires_at <= Date.now() + 60_000 && saved.refresh_token) {
            await refreshSession(saved);
          } else if (saved.expires_at <= Date.now()) {
            saveSession(null);
          }
        } else {
          // A former identity-provider session must not be revived after a configuration change.
          try { sessionStorage.removeItem(SESSION_KEY); } catch { /* no active session */ }
        }
      } catch (reason) {
        const message = reason instanceof Error ? reason.message : "账号认证初始化失败";
        if (active) {
          if (window.location.pathname === "/auth/callback") setCallbackError(message);
          else setError(message);
        }
        if (window.location.pathname === "/auth/callback") window.history.replaceState(window.history.state, "", "/auth/callback");
      } finally {
        if (active) setReady(true);
      }
    };
    void bootstrap();
    return () => { active = false; unsubscribe?.(); };
  }, [loadMetadata, refreshSession, saveSession]);

  const value = useMemo<AccountAuthValue>(() => ({
    config, ready, sessionId: session?.session_id ?? desktopSessionId, callbackError, error, preferredTenant, selectTenant,
    login, cancelLogin, logout, getAccessToken, desktop: desktopBridge() !== null,
  }), [config, ready, session, desktopSessionId, callbackError, error, preferredTenant, selectTenant, login, cancelLogin, logout, getAccessToken]);

  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useAccountAuth() {
  const value = useContext(Context);
  if (!value) throw new Error("AccountAuthProvider is missing");
  return value;
}
