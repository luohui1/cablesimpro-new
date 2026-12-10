'use strict';
// Navigation, pop-up, download and permission policy of every window (pure functions; Electron-free).

function originOf(value) {
  try {
    const url = new URL(value);
    // blob:http://127.0.0.1:8200/<id> reports the origin that created the blob.
    return url.origin === 'null' ? null : url.origin;
  } catch { return null; }
}

function createPolicy(appOrigin) {
  const sameApp = value => originOf(value) !== null && originOf(value) === appOrigin;
  return Object.freeze({
    appOrigin,
    isAppUrl: sameApp,
    /** In-page navigation stays inside the local workbench. */
    allowNavigation: sameApp,
    /** Report and PDF previews open in a child window of the workbench; nothing else may open. */
    allowWindowOpen: value => value === 'about:blank' || sameApp(value),
    /** Only files the workbench itself produced (its own URLs or blobs it created). */
    allowDownload: sameApp,
    /** Clipboard copy and fullscreen only, and only for the workbench. */
    allowPermission: (permission, requestingUrl) =>
      sameApp(requestingUrl) && (permission === 'clipboard-sanitized-write' || permission === 'fullscreen'),
  });
}

module.exports = { createPolicy, originOf };
