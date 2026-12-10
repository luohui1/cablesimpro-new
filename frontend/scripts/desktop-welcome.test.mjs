import assert from "node:assert/strict";
import test from "node:test";
import { desktopWelcome, STARTUP_ANIMATION_MS } from "../src/lib/desktop-welcome.ts";

const local = { hostname: "127.0.0.1", pathname: "/", reducedMotion: false, launchSeen: false, guideSeen: false };
test("first local startup animates briefly and offers the tour", () => {
  assert.deepEqual(desktopWelcome(local), { animate: true, guide: true });
  assert.ok(STARTUP_ANIMATION_MS > 0 && STARTUP_ANIMATION_MS < 2000);
});
test("reduced motion and returning users are independent", () => {
  assert.deepEqual(desktopWelcome({ ...local, reducedMotion: true }), { animate: false, guide: true });
  assert.deepEqual(desktopWelcome({ ...local, launchSeen: true, guideSeen: true }), { animate: false, guide: false });
});
test("callbacks, deep links and public hosting never auto-open the launch or guide", () => {
  for (const args of [{ pathname: "/auth/callback" }, { pathname: "/me" }, { pathname: "/runs" }, { hostname: "example.com" }]) {
    assert.deepEqual(desktopWelcome({ ...local, ...args }), { animate: false, guide: false });
  }
});
