'use strict';
// electron-builder configuration for the portable Windows x64 client (see scripts/build.mjs).
const path = require('node:path');

const stage = process.env.CABLESIM_DESKTOP_STAGE;
const output = process.env.CABLESIM_DESKTOP_OUT;
if (!stage || !output) throw new Error('Run through `node scripts/build.mjs` (CABLESIM_DESKTOP_STAGE / CABLESIM_DESKTOP_OUT are required).');

module.exports = {
  appId: 'cn.cablesimpro.desktop',
  productName: 'CableSimPro',
  copyright: 'CableSimPro',
  directories: { output },
  // The application itself is small and lives in app.asar. The locked runtime (node.exe, python.exe, the host)
  // must be real files, so it ships beside the asar as one archive and is unpacked once on first launch.
  files: ['main/**', 'preload/**', 'renderer/**', 'package.json'],
  asar: true,
  extraResources: [{ from: path.join(stage, 'resources'), to: '.', filter: ['**/*'] }],
  // The runtime archive is already compressed; storing avoids recompressing hundreds of MB and extracts faster each launch.
  compression: 'store',
  npmRebuild: false,
  nodeGypRebuild: false,
  buildDependenciesFromSource: false,
  win: {
    target: [{ target: 'portable', arch: ['x64'] }],
    icon: path.join(stage, 'resources', 'brand', 'app.ico'),
    requestedExecutionLevel: 'asInvoker',
    signAndEditExecutable: true,
  },
  portable: {
    artifactName: 'CableSimPro-Desktop-x64.exe',
    requestExecutionLevel: 'user',
    // Visible from the first second after a double-click, while the launcher unpacks the application.
    splashImage: path.join(stage, 'resources', 'brand', 'portable-splash.bmp'),
  },
  electronFuses: {
    runAsNode: false,
    enableCookieEncryption: true,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
    grantFileProtocolExtraPrivileges: false,
  },
  publish: null,
};
