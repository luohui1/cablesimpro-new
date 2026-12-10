export const SEEN_LAUNCH = "cablesimpro:desktop-launch:v1";
export const SEEN_GUIDE = "cablesimpro:first-run-guide:v1";
export const STARTUP_ANIMATION_MS = 1250;

export function desktopWelcome(input: {
  hostname: string;
  pathname: string;
  reducedMotion: boolean;
  launchSeen: boolean;
  guideSeen: boolean;
}) {
  // Local desktop workbench; never delay deep links, logout callbacks or OIDC.
  const eligible = ["localhost", "127.0.0.1", "[::1]"].includes(input.hostname) && input.pathname === "/";
  return {
    animate: eligible && !input.reducedMotion && !input.launchSeen,
    guide: eligible && !input.guideSeen,
  };
}
