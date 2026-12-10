// The only surface the Windows desktop shell exposes to the workbench (see desktop/preload/preload.cjs).
// Tokens live in the shell's main process; the page asks for one only when it makes an account request.
export type DesktopAuthStatus = { configured: boolean; signedIn: boolean; sessionId: string | null };

export type DesktopBridge = {
  auth: {
    status: () => Promise<DesktopAuthStatus>;
    login: () => Promise<DesktopAuthStatus>;
    cancelLogin: () => Promise<void>;
    logout: () => Promise<DesktopAuthStatus>;
    getAccessToken: () => Promise<string | null>;
    onChange: (listener: (status: DesktopAuthStatus) => void) => () => void;
  };
};

export function desktopBridge(): DesktopBridge | null {
  const value = (globalThis as { cablesimDesktop?: DesktopBridge }).cablesimDesktop;
  return value && typeof value.auth?.login === 'function' ? value : null;
}
