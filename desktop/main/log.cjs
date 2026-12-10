'use strict';
// Small append-only log in %APPDATA%\CableSimPro\logs. Tokens, codes and bearer headers are masked before writing.
const fs = require('node:fs');
const path = require('node:path');

const MAX_BYTES = 2 * 1024 * 1024;
const SECRET = /((?:access_token|refresh_token|id_token|code|code_verifier|client_secret|authorization)["']?\s*[:=]\s*["']?(?:Bearer\s+)?)[A-Za-z0-9._~+\/=-]{8,}/gi;

function redact(text) {
  return String(text).replace(SECRET, '$1[已隐藏]').replace(/Bearer\s+[A-Za-z0-9._~+\/=-]{8,}/gi, 'Bearer [已隐藏]');
}

function createLog(directory, name = 'desktop.log') {
  fs.mkdirSync(directory, { recursive: true });
  const file = path.join(directory, name);
  try {
    if (fs.statSync(file).size > MAX_BYTES) fs.renameSync(file, file + '.1');
  } catch { /* no previous log */ }
  const write = line => {
    try { fs.appendFileSync(file, `${new Date().toISOString()} ${redact(line)}\n`); } catch { /* logging must never break the app */ }
  };
  write.file = file;
  write.directory = directory;
  return write;
}

module.exports = { createLog, redact };
