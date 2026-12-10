'use strict';
// CableSimPro Desktop: an Electron shell around the existing Cable Studio host and Python computing core.
const { app, BrowserWindow, Menu, dialog, ipcMain, session, shell, net, safeStorage } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { cloudConfig } = require('./config.cjs');
const { createPolicy } = require('./security.cjs');
const { AuthService, AuthError } = require('./auth.cjs');
const { ensureRuntime, pruneOtherBuilds } = require('./runtime.cjs');
const { HostProcess } = require('./backend.cjs');
const { createLog } = require('./log.cjs');

const PRODUCT = 'CableSimPro';
// Own directories, separate from the legacy platform's %LOCALAPPDATA%\CableSimPro engineering data.
const DATA_NAME = 'CableSimPro-Desktop';
const selfCheckArg = process.argv.find(arg => arg === '--self-check' || arg.startsWith('--self-check='));

app.setName(PRODUCT);
app.setPath('userData', path.join(app.getPath('appData'), DATA_NAME));
app.setAppLogsPath(path.join(app.getPath('appData'), DATA_NAME, 'logs'));
app.setAppUserModelId('cn.cablesimpro.desktop');
app.enableSandbox();

const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const programs = path.join(localAppData, DATA_NAME, 'programs');
const resources = app.isPackaged ? process.resourcesPath
  : (process.env.CABLESIM_DESKTOP_RESOURCES || path.join(__dirname, '..', '.stage', 'resources'));
const preloadFile = path.join(__dirname, '..', 'preload', 'preload.cjs');
const iconFile = path.join(resources, 'brand', 'app.ico');

let log = () => {};
let policy = null;           // navigation policy of the running workbench; null until it is up
let host = null;
let auth = null;
let splash = null;
let mainWindow = null;
let runtimeInfo = null;
let workspaceHome = '';
let quitting = false;

const securePreferences = () => ({
  preload: preloadFile, sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInWorker: false,
  nodeIntegrationInSubFrames: false, webviewTag: false, safeDialogs: true, devTools: !app.isPackaged,
});

function resolveWorkspace() {
  const chosen = process.env.CABLESIM_DESKTOP_HOME || process.env.CABLE_STUDIO_HOME || path.join(os.homedir(), 'CableStudio-data');
  const home = path.resolve(chosen);
  const inside = (parent, child) => { const rel = path.relative(parent, child).toLowerCase(); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); };
  if (path.parse(home).root === home) throw new Error('工程目录不能是磁盘根目录：' + home);
  for (const program of [programs, resources]) {
    if (inside(program, home) || inside(home, program)) throw new Error('工程目录必须与程序目录相互独立：' + home);
  }
  return home;
}

// ---- splash -----------------------------------------------------------------------------------

function createSplash() {
  splash = new BrowserWindow({
    width: 520, height: 320, frame: false, resizable: false, maximizable: false, minimizable: true, fullscreenable: false,
    show: false, center: true, backgroundColor: '#ffffff', title: PRODUCT,
    icon: fs.existsSync(iconFile) ? iconFile : undefined,
    webPreferences: { ...securePreferences(), preload: undefined },
  });
  let mark = '';
  try {
    mark = 'data:image/svg+xml;base64,' + fs.readFileSync(path.join(__dirname, '..', 'renderer', 'cablesimpro-mark.svg')).toString('base64');
  } catch { /* the splash still works without the mark */ }
  const html = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'splash.html'), 'utf8').replace('@MARK@', mark);
  splash.once('ready-to-show', () => splash?.show());
  splash.on('closed', () => { log('[splash] closed'); splash = null; });
  splash.webContents.on('render-process-gone', (_e, details) => log('[splash] renderer gone: ' + details.reason + ' ' + details.exitCode));
  splash.webContents.on('did-fail-load', (_e, code, description) => log(`[splash] load failed ${code} ${description}`));
  void splash.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
}

let lastStatus = '';
function setStatus(message, fraction = null) {
  if (message !== lastStatus) log('[start] ' + message);
  lastStatus = message;
  if (!splash || splash.isDestroyed()) return;
  splash.webContents.executeJavaScript(`window.__setStatus&&window.__setStatus(${JSON.stringify(message)},${JSON.stringify(fraction)})`).catch(() => {});
}

// ---- main window ------------------------------------------------------------------------------

function windowState() {
  const file = path.join(app.getPath('userData'), 'window-state.json');
  const fallback = { width: 1480, height: 920, maximized: false };
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (Number.isInteger(value.width) && Number.isInteger(value.height) && value.width >= 900 && value.height >= 600) return { ...fallback, ...value };
  } catch { /* first run */ }
  return fallback;
}

function createMainWindow(url) {
  const state = windowState();
  const bounds = { width: state.width, height: state.height };
  if (Number.isInteger(state.x) && Number.isInteger(state.y)) {
    const { screen } = require('electron');
    const visible = screen.getAllDisplays().some(d => state.x >= d.bounds.x - 50 && state.y >= d.bounds.y - 50 && state.x < d.bounds.x + d.bounds.width - 100 && state.y < d.bounds.y + d.bounds.height - 100);
    if (visible) Object.assign(bounds, { x: state.x, y: state.y });
  }
  mainWindow = new BrowserWindow({
    ...bounds, minWidth: 1024, minHeight: 680, show: false, title: PRODUCT, backgroundColor: '#ffffff', autoHideMenuBar: true,
    icon: fs.existsSync(iconFile) ? iconFile : undefined, webPreferences: securePreferences(),
  });
  mainWindow.on('page-title-updated', event => event.preventDefault());
  mainWindow.once('ready-to-show', () => {
    if (state.maximized) mainWindow.maximize();
    mainWindow.show();
    mainWindow.focus();
    splash?.close();
  });
  mainWindow.webContents.on('did-fail-load', (_event, code, description, failedUrl, isMainFrame) => {
    if (!isMainFrame || code === -3) return;
    log(`[window] load failed ${code} ${description} ${failedUrl}`);
    dialog.showErrorBox(PRODUCT, `无法加载本机工作台：${description}`);
  });
  mainWindow.on('close', () => {
    try {
      const maximized = mainWindow.isMaximized();
      const { x, y, width, height } = mainWindow.getNormalBounds();
      fs.writeFileSync(path.join(app.getPath('userData'), 'window-state.json'), JSON.stringify({ x, y, width, height, maximized }));
    } catch { /* not worth blocking the exit */ }
  });
  mainWindow.on('closed', () => { mainWindow = null; });
  void mainWindow.loadURL(url);
}

function installMenu() {
  const about = () => {
    const m = runtimeInfo?.manifest;
    void dialog.showMessageBox({
      type: 'info', title: PRODUCT, message: `${PRODUCT} Desktop ${app.getVersion()}`,
      detail: [`提交 ${m?.git_commit ?? '未知'}`, `运行环境 ${m?.build_id?.slice(0, 16) ?? '未知'}`, `Node.js ${m?.node_version ?? ''} / CPython ${m?.python_version ?? ''}`,
        `Electron ${process.versions.electron}`, `工程目录 ${workspaceHome}`, `日志 ${log.directory}`].join('\n'),
    });
  };
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: '编辑', submenu: [{ role: 'undo', label: '撤销' }, { role: 'redo', label: '重做' }, { type: 'separator' }, { role: 'cut', label: '剪切' },
      { role: 'copy', label: '复制' }, { role: 'paste', label: '粘贴' }, { role: 'selectAll', label: '全选' }] },
    { label: '视图', submenu: [{ role: 'reload', label: '重新加载' }, { type: 'separator' }, { role: 'resetZoom', label: '实际大小' },
      { role: 'zoomIn', label: '放大' }, { role: 'zoomOut', label: '缩小' }, { type: 'separator' }, { role: 'togglefullscreen', label: '全屏' }] },
    { label: '帮助', submenu: [
      { label: '打开工程目录', click: () => void shell.openPath(workspaceHome) },
      { label: '打开日志目录', click: () => void shell.openPath(log.directory) },
      { type: 'separator' }, { label: `关于 ${PRODUCT}`, click: about }] },
  ]));
}

// ---- policy: every window, current and future ----------------------------------------------------

app.on('web-contents-created', (_event, contents) => {
  contents.on('will-attach-webview', event => event.preventDefault());
  const guard = (event, url) => { if (!policy || !policy.allowNavigation(url)) { event.preventDefault(); log('[policy] blocked navigation to ' + String(url).slice(0, 80)); } };
  contents.on('will-navigate', guard);
  contents.on('will-redirect', guard);
  contents.setWindowOpenHandler(({ url }) => {
    if (!policy || !policy.allowWindowOpen(url)) { log('[policy] blocked window.open to ' + String(url).slice(0, 80)); return { action: 'deny' }; }
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        width: 1100, height: 820, autoHideMenuBar: true, title: PRODUCT, icon: fs.existsSync(iconFile) ? iconFile : undefined,
        webPreferences: securePreferences(),
      },
    };
  });
});

function installSessionPolicy() {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(Boolean(policy?.allowPermission(permission, details?.requestingUrl || contents.getURL())));
  });
  ses.setPermissionCheckHandler((_contents, permission, origin) => Boolean(policy?.allowPermission(permission, origin)));
  ses.on('will-download', (event, item) => {
    if (!policy?.allowDownload(item.getURL())) {
      event.preventDefault();
      log('[policy] blocked download from ' + item.getURL().slice(0, 80));
      return;
    }
    item.once('done', (_e, state) => log(`[download] ${state} ${path.basename(item.getFilename())}`));
  });
}

// ---- account (OIDC, main process only) ----------------------------------------------------------

function sessionStore() {
  const file = path.join(app.getPath('userData'), 'account-session.bin');
  return {
    async load() {
      if (!safeStorage.isEncryptionAvailable()) return null;
      try { return JSON.parse(safeStorage.decryptString(fs.readFileSync(file))); } catch { return null; }
    },
    async save(value) {
      if (!safeStorage.isEncryptionAvailable()) return;
      fs.writeFileSync(file, safeStorage.encryptString(JSON.stringify(value)));
    },
    async clear() { fs.rmSync(file, { force: true }); },
  };
}

function setUpAccount(cloud) {
  const issuerOrigin = cloud.issuer ? new URL(cloud.issuer).origin : '';
  auth = new AuthService({
    config: cloud,
    fetch: (url, init) => net.fetch(url, init),
    // The only place the system browser is ever used, and only for the identity provider's own origin.
    openExternal: async url => {
      if (!issuerOrigin || new URL(url).origin !== issuerOrigin) throw new Error('refused');
      await shell.openExternal(url);
    },
    store: sessionStore(),
  });
  const trusted = event => Boolean(policy && event.senderFrame && event.senderFrame === event.sender.mainFrame && policy.isAppUrl(event.senderFrame.url));
  const handle = (channel, action) => ipcMain.handle(channel, async event => {
    if (!trusted(event)) return { ok: false, message: '拒绝来自此页面的请求。' };
    try { return { ok: true, value: await action() }; }
    catch (error) {
      if (!(error instanceof AuthError)) log('[auth] ' + (error && error.message));
      return { ok: false, message: error instanceof AuthError ? error.message : '账号操作失败，请重试。' };
    }
  });
  handle('desktop:auth:status', async () => auth.status());
  handle('desktop:auth:login', () => auth.login());
  handle('desktop:auth:cancel', async () => { auth.cancelLogin(); });
  handle('desktop:auth:logout', () => auth.logout());
  handle('desktop:auth:token', () => auth.getAccessToken());
  auth.on('change', status => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed() && policy?.isAppUrl(window.webContents.getURL())) window.webContents.send('desktop:auth:changed', status);
    }
  });
  void auth.restore();
}

// ---- lifecycle ----------------------------------------------------------------------------------

async function startWorkbench() {
  workspaceHome = resolveWorkspace();
  setStatus('正在准备运行环境…');
  runtimeInfo = await ensureRuntime({ resources, programs, progress: (message, fraction) => setStatus(message, fraction) });
  pruneOtherBuilds(programs, runtimeInfo.manifest);
  log(`[start] runtime ${runtimeInfo.manifest.build_id.slice(0, 16)} ${runtimeInfo.unpacked ? 'unpacked now' : 'ready'}; workspace ${workspaceHome}`);
  const cloud = cloudConfig();
  host = new HostProcess({ runtime: runtimeInfo, home: workspaceHome, cloud, log });
  setStatus('正在启动本地计算服务…');
  const { url, port } = await host.start();
  log('[start] host ready on port ' + port);
  policy = createPolicy(new URL(url).origin);
  return { url, cloud };
}

function describe(error) {
  const tail = error && error.tail ? '\n\n' + String(error.tail).trim().split(/\r?\n/).slice(-8).join('\n') : '';
  return (error && error.message ? error.message : String(error)) + tail;
}

async function selfCheck() {
  const output = selfCheckArg.includes('=') ? selfCheckArg.slice(selfCheckArg.indexOf('=') + 1) : '';
  const result = { ok: false };
  try {
    const { url } = await startWorkbench();
    const status = await (await fetch(url + 'api/status')).json();
    const account = await (await fetch(url + 'api/account/config')).json();
    result.ok = true;
    Object.assign(result, { url, home: status.home, runtime: runtimeInfo.manifest.build_id, unpacked: runtimeInfo.unpacked, accountEnabled: account.enabled, pid: host.pid });
  } catch (error) {
    result.error = describe(error);
  } finally {
    await host?.stop();
  }
  if (output) fs.writeFileSync(output, JSON.stringify(result, null, 2));
  app.exit(result.ok ? 0 : 1);
}

async function main() {
  if (!app.requestSingleInstanceLock()) { app.exit(0); return; }
  app.on('second-instance', () => {
    const window = mainWindow ?? splash;
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  });
  await app.whenReady();
  log = createLog(app.getPath('logs'));
  log(`[start] ${PRODUCT} Desktop ${app.getVersion()} electron ${process.versions.electron} ${app.isPackaged ? 'packaged' : 'dev'}`);
  installSessionPolicy();
  if (selfCheckArg) { await selfCheck(); return; }
  Menu.setApplicationMenu(null);
  createSplash();
  try {
    const { url, cloud } = await startWorkbench();
    setUpAccount(cloud);
    installMenu();
    host.on('crash', ({ code, tail }) => {
      if (quitting) return;
      log(`[host] exited unexpectedly (${code})`);
      void (async () => {
        const choice = await dialog.showMessageBox(mainWindow ?? undefined, {
          type: 'error', buttons: ['重新启动计算服务', '退出'], defaultId: 0, cancelId: 1, title: PRODUCT,
          message: '本地计算服务意外停止。', detail: String(tail).trim().split(/\r?\n/).slice(-6).join('\n'),
        });
        if (choice.response !== 0) { app.quit(); return; }
        try {
          const restarted = await host.start();
          policy = createPolicy(new URL(restarted.url).origin);
          await mainWindow?.loadURL(restarted.url);
        } catch (error) {
          dialog.showErrorBox(PRODUCT, '无法重新启动计算服务：\n' + describe(error));
          app.quit();
        }
      })();
    });
    createMainWindow(url);
  } catch (error) {
    log('[start] failed: ' + describe(error));
    splash?.hide();
    await dialog.showMessageBox({ type: 'error', title: PRODUCT, message: `${PRODUCT} 无法启动`, detail: `${describe(error)}\n\n日志：${log.file}` });
    app.quit();
  }
}

app.on('window-all-closed', () => { log('[quit] all windows closed'); app.quit(); });
app.on('render-process-gone', (_e, _contents, details) => log('[app] renderer gone: ' + details.reason));
app.on('child-process-gone', (_e, details) => log(`[app] ${details.type} process gone: ${details.reason} ${details.exitCode}`));
app.on('before-quit', event => {
  if (quitting || !host) return;
  event.preventDefault();
  quitting = true;
  for (const window of BrowserWindow.getAllWindows()) window.hide();
  log('[quit] stopping host');
  host.stop().catch(error => log('[quit] ' + error.message)).finally(() => { log('[quit] done'); app.exit(0); });
});

void main().catch(error => {
  try { log('[fatal] ' + describe(error)); } catch { /* no log yet */ }
  dialog.showErrorBox(PRODUCT, describe(error));
  app.exit(1);
});
