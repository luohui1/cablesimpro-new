import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { UserManager, WebStorageStateStore, type User } from "oidc-client-ts";

const authority = import.meta.env.VITE_OIDC_AUTHORITY as string | undefined;
const clientId = import.meta.env.VITE_OIDC_CLIENT_ID as string | undefined;
const redirectUri = import.meta.env.VITE_OIDC_REDIRECT_URI as string | undefined;
const audience = import.meta.env.VITE_OIDC_AUDIENCE as string | undefined;
const configured = Boolean(authority && clientId && redirectUri);
const manager = configured ? new UserManager({
  authority: authority!, client_id: clientId!, redirect_uri: redirectUri!,
  post_logout_redirect_uri: window.location.origin,
  response_type: "code", scope: import.meta.env.VITE_OIDC_SCOPE || "openid profile email offline_access",
  extraQueryParams: audience ? { audience } : {},
  userStore: new WebStorageStateStore({ store: window.sessionStorage }),
  automaticSilentRenew: true, monitorSession: false,
}) : null;

type AuthValue = { user: User | null; loading: boolean; configured: boolean; login: () => Promise<void>; logout: () => Promise<void>; accessToken: string | null };
const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let alive = true;
    async function boot() {
      try {
        if (manager && window.location.pathname === "/auth/callback") {
          const callbackUser = await manager.signinRedirectCallback();
          if (alive) setUser(callbackUser);
          window.history.replaceState({}, document.title, "/");
        } else if (manager) {
          const current = await manager.getUser();
          if (alive) setUser(current && !current.expired ? current : null);
        }
      } catch (error) {
        console.error("OIDC callback failed", error);
      } finally {
        if (alive) setLoading(false);
      }
    }
    void boot();
    const onUser = (value: User) => { if (alive) setUser(value); };
    const onUnload = () => { if (alive) setUser(null); };
    manager?.events.addUserLoaded(onUser);
    manager?.events.addUserUnloaded(onUnload);
    return () => {
      alive = false;
      manager?.events.removeUserLoaded(onUser);
      manager?.events.removeUserUnloaded(onUnload);
    };
  }, []);
  const value = useMemo<AuthValue>(() => ({
    user, loading, configured,
    accessToken: user?.access_token ?? null,
    login: async () => { if (!manager) throw new Error("OIDC is not configured"); await manager.signinRedirect(); },
    logout: async () => { if (!manager) return; await manager.signoutRedirect(); },
  }), [user, loading]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error("AuthProvider missing");
  return value;
}