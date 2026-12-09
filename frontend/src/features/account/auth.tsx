import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState,
  type ReactNode,
} from "react";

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
};

type Transaction = {
  state: string;
  verifier: string;
  redirect_uri: string;
};

type AccountAuthValue = {
  config: AccountAuthConfig | null;
  ready: boolean;
  accessToken: string | null;
  callbackError: string | null;
  error: string | null;
  login: () => Promise<void>;
  logout: () => Promise<void>;
  getAccessToken: () => Promise<string | null>;
};

const SESSION_KEY = "cablesim:account:session";
const TRANSACTION_KEY = "cablesim:account:oidc-transaction";
const PROCESSING_KEY = "cablesim:account:oidc-processing";
const Context = createContext<AccountAuthValue | null>(null);

function readSession(): TokenSet | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(SESSION_KEY) || "null") as TokenSet | null;
    return value && typeof value.access_token === "string" ? value : null;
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
  return config.redirect_uri || (window.location.origin + "/auth/callback");
}

async function jsonResponse(response: Response, label: string): Promise<Record<string, unknown>> {
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = typeof payload.error_description === "string"
      ? payload.error_description
      : typeof payload.detail === "string" ? payload.detail : label;
    throw new Error(message);
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error(label);
  return payload as Record<string, unknown>;
}

// The browser never trusts ID-token claims for account authorization. The Control Plane
// verifies the signed JWT access token (issuer, audience, expiry and verified email)
// before it returns the user's account or provisions an organization.
function toTokenSet(payload: Record<string, unknown>, previous?: TokenSet): TokenSet {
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
  };
}

export function AccountAuthProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<AccountAuthConfig | null>(null);
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<TokenSet | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [callbackError, setCallbackError] = useState<string | null>(null);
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
    const response = await fetch(issuer + "/.well-known/openid-configuration", { cache: "no-store" });
    const payload = await jsonResponse(response, "无法读取 OIDC 服务发现文档");
    const returnedIssuer = typeof payload.issuer === "string" ? payload.issuer.replace(/\/+$/, "") : "";
    if (returnedIssuer !== issuer) throw new Error("OIDC issuer 与服务发现文档不一致");
    if (typeof payload.authorization_endpoint !== "string" || typeof payload.token_endpoint !== "string") {
      throw new Error("OIDC 服务发现文档缺少授权或令牌端点");
    }
    const value: OidcMetadata = {
      issuer,
      authorization_endpoint: payload.authorization_endpoint,
      token_endpoint: payload.token_endpoint,
      end_session_endpoint: typeof payload.end_session_endpoint === "string" ? payload.end_session_endpoint : undefined,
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
    });
    if (!response.ok) {
      saveSession(null);
      return null;
    }
    const payload = await jsonResponse(response, "刷新登录状态失败");
    const next = toTokenSet(payload, current);
    saveSession(next);
    return next;
  }, [loadMetadata, saveSession]);

  const getAccessToken = useCallback(async (): Promise<string | null> => {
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
        saveSession(null);
        return null;
      })
      .finally(() => { refreshInFlight.current = null; });
    refreshInFlight.current = pending;
    return pending;
  }, [refreshSession, saveSession]);

  const login = useCallback(async () => {
    const cfg = configRef.current;
    if (!cfg?.enabled) throw new Error(cfg?.message || "账号服务尚未配置");
    const metadata = await loadMetadata();
    const verifier = randomValue(48);
    const challenge = base64Url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
    const state = randomValue(32);
    const callback = redirectUri(cfg);
    const transaction: Transaction = { state, verifier, redirect_uri: callback };
    sessionStorage.removeItem(PROCESSING_KEY);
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

  const logout = useCallback(async () => {
    const current = sessionRef.current;
    const cfg = configRef.current;
    saveSession(null);
    sessionStorage.removeItem(TRANSACTION_KEY);
    sessionStorage.removeItem(PROCESSING_KEY);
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
  }, [loadMetadata, saveSession]);

  useEffect(() => {
    let active = true;
    const bootstrap = async () => {
      try {
        const response = await fetch("/api/account/config", { cache: "no-store" });
        const payload = await jsonResponse(response, "无法读取账号服务配置");
        const nextConfig = payload as unknown as AccountAuthConfig;
        configRef.current = nextConfig;
        if (active) setConfig(nextConfig);

        if (window.location.pathname === "/auth/callback") {
          const params = new URLSearchParams(window.location.search);
          const state = params.get("state") || "";
          const code = params.get("code") || "";
          const processing = sessionStorage.getItem(PROCESSING_KEY);
          if (processing && processing === state) return;
          if (params.get("error")) throw new Error(params.get("error_description") || params.get("error") || "登录被取消");
          const transactionRaw = sessionStorage.getItem(TRANSACTION_KEY);
          if (!nextConfig.enabled || !transactionRaw || !code) throw new Error("登录回调不完整，请重新登录");
          const transaction = JSON.parse(transactionRaw) as Transaction;
          if (!state || state !== transaction.state) throw new Error("登录 state 校验失败，请重新登录");
          sessionStorage.setItem(PROCESSING_KEY, state);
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
            cache: "no-store",
          });
          const tokenPayload = await jsonResponse(tokenResponse, "OIDC 登录令牌交换失败");
          const nextSession = toTokenSet(tokenPayload);
          saveSession(nextSession);
          sessionStorage.removeItem(TRANSACTION_KEY);
          sessionStorage.removeItem(PROCESSING_KEY);
          if (active) setCallbackError(null);
          window.location.replace("/me");
          return;
        }

        const saved = nextConfig.enabled ? readSession() : null;
        if (saved) {
          sessionRef.current = saved;
          if (active) setSession(saved);
          if (saved.expires_at <= Date.now() + 60_000 && saved.refresh_token) {
            await refreshSession(saved);
          } else if (saved.expires_at <= Date.now()) {
            saveSession(null);
          }
        }
      } catch (reason) {
        const message = reason instanceof Error ? reason.message : "账号认证初始化失败";
        if (active) {
          if (window.location.pathname === "/auth/callback") setCallbackError(message);
          else setError(message);
        }
        try { sessionStorage.removeItem(PROCESSING_KEY); } catch { /* ignore */ }
      } finally {
        if (active) setReady(true);
      }
    };
    void bootstrap();
    return () => { active = false; };
  }, [loadMetadata, refreshSession, saveSession]);

  const value = useMemo<AccountAuthValue>(() => ({
    config, ready, accessToken: session?.access_token || null, callbackError, error,
    login, logout, getAccessToken,
  }), [config, ready, session, callbackError, error, login, logout, getAccessToken]);

  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useAccountAuth() {
  const value = useContext(Context);
  if (!value) throw new Error("AccountAuthProvider is missing");
  return value;
}
