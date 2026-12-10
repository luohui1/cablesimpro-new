'use strict';
// Public, non-secret settings of the production Control Plane and its identity provider (Casdoor).
// They are the values the deployed OIDC registration already allows (see scripts/start_studio_online_trial.sh);
// the desktop client is a public OIDC client and never carries a client secret.
const PRODUCTION = Object.freeze({
  controlPlaneUrl: 'https://control.38.244.14.138.sslip.io/api',
  issuer: 'https://auth.38.244.14.138.sslip.io',
  clientId: 'cablesim-workbench',
  audience: 'cablesim-workbench',
  scope: 'openid profile email offline_access',
});

// Loopback callbacks registered at the identity provider, in preference order.
const CALLBACK_PORTS = Object.freeze([8100, 8040, 5173]);
const CALLBACK_PATH = '/auth/callback';
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

function trustedUrl(value) {
  if (typeof value !== 'string' || !value || /[?#]/.test(value)) return null;
  try {
    const url = new URL(value);
    if (!url.hostname || url.username || url.password) return null;
    if (url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK.has(url.hostname))) return url;
  } catch { /* invalid */ }
  return null;
}

/**
 * The same non-secret variables the web workbench documents may override the defaults (for a private
 * deployment). Anything that is not an https URL (or a loopback one) disables cloud sign-in instead of
 * being used.
 */
function cloudConfig(env = process.env) {
  const pick = (name, fallback) => (typeof env[name] === 'string' && env[name].trim() ? env[name].trim() : fallback);
  const control = trustedUrl(pick('CABLESIM_CONTROL_PLANE_URL', PRODUCTION.controlPlaneUrl));
  const issuer = trustedUrl(pick('CABLESIM_OIDC_ISSUER', PRODUCTION.issuer));
  const clientId = pick('CABLESIM_OIDC_CLIENT_ID', PRODUCTION.clientId);
  const audience = pick('CABLESIM_OIDC_AUDIENCE', PRODUCTION.audience);
  const scope = pick('CABLESIM_OIDC_SCOPE', PRODUCTION.scope);
  const enabled = Boolean(control && issuer && clientId && audience);
  return Object.freeze({
    enabled,
    controlPlaneUrl: control ? control.href.replace(/\/+$/, '') : '',
    issuer: issuer ? issuer.href.replace(/\/+$/, '') : '',
    clientId, audience, scope,
    callbackPorts: CALLBACK_PORTS,
    callbackPath: CALLBACK_PATH,
  });
}

module.exports = { PRODUCTION, CALLBACK_PORTS, CALLBACK_PATH, cloudConfig, trustedUrl };
