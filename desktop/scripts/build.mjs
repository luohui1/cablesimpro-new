// Builds CableSimPro-Desktop-x64.exe on a Windows x64 machine.
//
//   node scripts/build.mjs [assets|tools|studio|wheels|payload|archive|package|all]
//
// Everything bulky (pinned toolchains, wheelhouse, staged runtime, installer output) lives in
// CABLESIM_DESKTOP_WORK (default <repo>/.data/desktop-build); nothing there is committed.
// The runtime is the repository's own locked Studio release (scripts/build_studio_release.py): pinned Node.js and
// CPython, hash-pinned wheels, the production lockfile of studio/. This script adds the Electron shell around it.
import { createHash } from 'node:crypto';
import { cpSync, createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const DESKTOP = resolve(HERE, '..');
const REPO = resolve(DESKTOP, '..');
const WORK = resolve(process.env.CABLESIM_DESKTOP_WORK || join(REPO, '.data', 'desktop-build'));
const TOOLS = join(WORK, 'tools');
const DOWNLOADS = join(WORK, 'dl');
const WHEELS = join(WORK, 'wheels');
const RELEASE = join(WORK, 'r');                 // short path: the release builder stages and verifies under it
const PAYLOAD = join(WORK, 'payload');
const STAGE = join(WORK, 'stage');
const RESOURCES = join(STAGE, 'resources');
const OUT = join(WORK, 'out');
const ARCHIVE_NAME = 'studio-runtime.7z';
const EXE_NAME = 'CableSimPro-Desktop-x64.exe';
const MAX_RELATIVE_PATH = 190;                    // program dir + this must stay below MAX_PATH on a default Windows

const step = message => console.log(`\n== ${message}`);
const sha256 = file => new Promise((done, fail) => {
  const hash = createHash('sha256');
  createReadStream(file).on('data', c => hash.update(c)).on('error', fail).on('end', () => done(hash.digest('hex')));
});

function run(command, args, { cwd = REPO, env = {}, capture = false } = {}) {
  console.log('>', command, args.join(' '));
  const result = spawnSync(command, args, {
    cwd, env: { ...process.env, ...env }, stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit', encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} exited with ${result.status}`);
  return result.stdout;
}

const toolEnv = () => ({
  PATH: [join(TOOLS, 'node'), join(TOOLS, 'python'), process.env.PATH].join(delimiter),
  npm_config_cache: join(WORK, 'npm-cache'),
  ELECTRON_CACHE: join(WORK, 'electron-cache'),
  ELECTRON_BUILDER_CACHE: join(WORK, 'builder-cache'),
  PYTHONUTF8: '1',
});
const python = () => join(TOOLS, 'python', 'python.exe');
const nodeExe = () => join(TOOLS, 'node', 'node.exe');
// Node refuses to spawn .cmd shims without a shell; run the npm CLI script with the pinned node instead.
const npm = (args, options) => run(nodeExe(), [join(TOOLS, 'node', 'node_modules', 'npm', 'bin', 'npm-cli.js'), ...args], options);

function walk(directory) {
  const files = [];
  let longest = '';
  let bytes = 0;
  const visit = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      const rel = relative(directory, full);
      if (rel.length > longest.length) longest = rel;
      if (entry.isDirectory()) visit(full);
      else { files.push(rel); bytes += statSync(full).size; }
    }
  };
  visit(directory);
  return { files, bytes, longest };
}

// ---- icons and the splash mark, from the current brand mark -----------------------------------------------

async function assets() {
  step('brand assets from studio/ui/shell/cablesimpro-mark.svg');
  const mark = join(REPO, 'studio', 'ui', 'shell', 'cablesimpro-mark.svg');
  cpSync(mark, join(DESKTOP, 'renderer', 'cablesimpro-mark.svg'));
  const { default: sharp } = await import('sharp');
  const { default: pngToIco } = await import('png-to-ico');
  const svg = readFileSync(mark);
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const pngs = [];
  for (const size of sizes) {
    const inner = Math.round(size * 0.84);
    const logo = await sharp(svg, { density: Math.max(72, size * 3) }).resize(inner, inner, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
    const radius = Math.round(size * 0.2);
    const plate = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${radius}" fill="#ffffff"/><rect x="0.5" y="0.5" width="${size - 1}" height="${size - 1}" rx="${radius}" fill="none" stroke="#d6dde4"/></svg>`);
    pngs.push(await sharp(plate).composite([{ input: logo, gravity: 'centre' }]).png().toBuffer());
  }
  mkdirSync(join(RESOURCES, 'brand'), { recursive: true });
  writeFileSync(join(RESOURCES, 'brand', 'app.ico'), await pngToIco(pngs));
  writeFileSync(join(RESOURCES, 'brand', 'app-256.png'), pngs[pngs.length - 1]);
  console.log('icon sizes', sizes.join(' / '));

  // Shown by the portable launcher while it unpacks the application, before Electron's own splash appears.
  const width = 520, height = 320;
  const logo = await sharp(svg, { density: 300 }).resize(96, 86, { fit: 'contain', background: { r: 255, g: 255, b: 255, alpha: 0 } }).png().toBuffer();
  const text = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#ffffff"/>
    <text x="260" y="205" text-anchor="middle" font-family="Segoe UI, Microsoft YaHei UI, sans-serif" font-size="32" font-weight="600" fill="#12283a">Cable<tspan fill="#0064bc">Sim</tspan>Pro</text>
    <text x="260" y="245" text-anchor="middle" font-family="Microsoft YaHei UI, Microsoft YaHei, sans-serif" font-size="14" fill="#4d6274">正在启动…</text></svg>`);
  const { data, info } = await sharp(text).composite([{ input: logo, top: 72, left: 212 }]).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  writeFileSync(join(RESOURCES, 'brand', 'portable-splash.bmp'), bmp(data, info.width, info.height));
}

/** 24-bit bottom-up BMP from RGB rows (the portable launcher accepts only BMP). */
function bmp(rgb, width, height) {
  const row = Math.ceil((width * 3) / 4) * 4;
  const out = Buffer.alloc(54 + row * height);
  out.write('BM', 0, 'ascii');
  out.writeUInt32LE(out.length, 2);
  out.writeUInt32LE(54, 10);
  out.writeUInt32LE(40, 14);
  out.writeInt32LE(width, 18);
  out.writeInt32LE(height, 22);
  out.writeUInt16LE(1, 26);
  out.writeUInt16LE(24, 28);
  out.writeUInt32LE(row * height, 34);
  for (let y = 0; y < height; y++) {
    const target = 54 + (height - 1 - y) * row;
    for (let x = 0; x < width; x++) {
      const source = (y * width + x) * 3;
      out[target + x * 3] = rgb[source + 2];
      out[target + x * 3 + 1] = rgb[source + 1];
      out[target + x * 3 + 2] = rgb[source];
    }
  }
  return out;
}

// ---- pinned toolchain ---------------------------------------------------------------------------------------

async function download(url, file, expected) {
  if (existsSync(file) && (await sha256(file)) === expected) return;
  mkdirSync(dirname(file), { recursive: true });
  run('curl.exe', ['-L', '--fail', '--retry', '5', '--retry-delay', '5', '-sS', '-o', file, url]);
  const actual = await sha256(file);
  if (actual !== expected) throw new Error(`${url} does not match the pinned SHA-256 (got ${actual})`);
}

async function tools() {
  step('pinned Node.js and CPython (scripts/*_runtime.lock.json)');
  const node = JSON.parse(readFileSync(join(REPO, 'scripts', 'node_runtime.lock.json'), 'utf8')).targets.win32;
  const py = JSON.parse(readFileSync(join(REPO, 'scripts', 'python_runtime.lock.json'), 'utf8')).targets.win32;
  if (!existsSync(nodeExe())) {
    const zip = join(DOWNLOADS, 'node.zip');
    await download(node.url, zip, node.sha256);
    rmSync(join(TOOLS, 'node'), { recursive: true, force: true });
    run('tar.exe', ['-xf', zip, '-C', TOOLS]);
    renameSync(join(TOOLS, node.root), join(TOOLS, 'node'));
  }
  if (!existsSync(python())) {
    const archive = join(DOWNLOADS, 'python.tar.gz');
    await download(py.url, archive, py.sha256);
    rmSync(join(TOOLS, 'python'), { recursive: true, force: true });
    mkdirSync(join(TOOLS, 'python'), { recursive: true });
    run('tar.exe', ['-xzf', archive, '-C', join(TOOLS, 'python'), '--strip-components=1']);
  }
  run(nodeExe(), ['-v']);
  run(python(), ['--version']);
}

function studio() {
  step('Studio front end (npm ci, npm run build)');
  const env = toolEnv();
  if (!existsSync(join(REPO, 'studio', 'node_modules', '.package-lock.json'))) {
    npm(['ci', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: join(REPO, 'studio'), env });
  }
  npm(['run', 'build'], { cwd: join(REPO, 'studio'), env });
}

function wheels() {
  step('Windows CPython 3.12 wheelhouse');
  const requirements = [join('backend', 'requirements.txt'), join('plugins', 'cablesim.cable-geometry', 'src', 'requirements.txt')];
  const stamp = createHash('sha256').update(requirements.map(file => readFileSync(join(REPO, file))).join('\n')).digest('hex');
  const marker = join(WORK, 'wheels.stamp'); // the wheelhouse itself may hold nothing but wheels
  if (existsSync(marker) && readFileSync(marker, 'utf8') === stamp) { console.log('wheelhouse is current'); return; }
  mkdirSync(WHEELS, { recursive: true });
  run(python(), ['-m', 'pip', 'download', '--disable-pip-version-check', '--only-binary=:all:', '--timeout', '60', '--retries', '8',
    '--dest', WHEELS, ...requirements.flatMap(file => ['-r', file])], { env: toolEnv() });
  writeFileSync(marker, stamp);
}

// ---- the locked Studio release, then the shell's runtime payload ----------------------------------------------

function committed() {
  const dirty = spawnSync('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: REPO, encoding: 'utf8' }).stdout.trim();
  if (dirty) throw new Error('The release builder requires a clean, committed tree:\n' + dirty);
  return spawnSync('git', ['rev-parse', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).stdout.trim();
}

function payload() {
  step('locked Studio release (scripts/build_studio_release.py)');
  const commit = committed();
  const env = toolEnv();
  const venv = join(WORK, 'build-venv');
  if (!existsSync(join(venv, 'Scripts', 'python.exe'))) {
    run(python(), ['-m', 'venv', venv], { env });
    run(join(venv, 'Scripts', 'python.exe'), ['-m', 'pip', 'install', '--disable-pip-version-check', '--no-index', '--find-links', WHEELS, '-r', 'backend/requirements.txt'], { env });
  }
  rmSync(RELEASE, { recursive: true, force: true });
  mkdirSync(RELEASE, { recursive: true });
  const zip = join(RELEASE, 'CableStudio-Windows-x86_64.zip');
  run(join(venv, 'Scripts', 'python.exe'), ['scripts/build_studio_release.py', '--studio-dist', 'studio/dist', '--wheelhouse', WHEELS, '--output', zip], { env });

  step('unpack and pre-install the wheels into the bundled CPython');
  rmSync(PAYLOAD, { recursive: true, force: true });
  mkdirSync(PAYLOAD, { recursive: true });
  run('tar.exe', ['-xf', zip, '-C', PAYLOAD]);
  const root = join(PAYLOAD, 'CableStudio');
  const bundled = join(root, 'runtime', 'python', 'python.exe');
  const clean = { PYTHONUTF8: '1', PYTHONNOUSERSITE: '1', PIP_NO_INDEX: '1' };
  run(bundled, ['-I', '-B', '-m', 'pip', 'install', '--no-index', '--no-cache-dir', '--disable-pip-version-check', '--require-hashes', '--no-warn-script-location',
    '--find-links', join(root, 'wheelhouse'), '-r', join(root, 'requirements.lock')], { cwd: root, env: clean });
  run(bundled, ['-I', '-B', '-m', 'pip', 'check'], { cwd: root, env: clean });
  rmSync(join(root, 'wheelhouse'), { recursive: true, force: true });
  rmSync(join(root, 'runtime', 'python', 'Scripts'), { recursive: true, force: true });
  run(bundled, ['-I', '-m', 'compileall', '-q', '-j', '0', join(root, 'runtime', 'python', 'Lib', 'site-packages')], { cwd: root, env: clean });

  step('verify the unpacked runtime with its own interpreters');
  run(join(root, 'runtime', 'node', 'node.exe'), ['--input-type=module', '-e',
    "const {default:D}=await import('better-sqlite3');const d=new D(':memory:');d.exec('create table t(v integer);insert into t values(42)');" +
    "if(d.prepare('select v from t').get().v!==42)process.exit(1);await import('@earendil-works/pi-coding-agent');console.log('node ok',process.version)"],
  { cwd: join(root, 'studio'), env: { NODE_ENV: 'production', PI_OFFLINE: '1', PI_TELEMETRY: '0', SystemRoot: process.env.SystemRoot } });
  run(bundled, ['-I', '-B', '-c',
    "import sys;from pathlib import Path;r=Path(sys.argv[1]);sys.path[:0]=[str(r),str(r/'studio/core')];import openpyxl,xlrd,cadquery;" +
    "from studio_core.__main__ import handle;assert handle({'id':1,'method':'ping','params':{}})=={'id':1,'result':{'ok':True}};" +
    "assert Path(sys.base_prefix).resolve()==(r/'runtime/python').resolve();print('python core ok',sys.version.split()[0])", root],
  { cwd: root, env: clean });
  const release = JSON.parse(readFileSync(join(root, 'release-manifest.json'), 'utf8'));
  writeFileSync(join(WORK, 'payload.json'), JSON.stringify({ commit, release_build_id: release.build_id, node: release.node_runtime?.version, python: release.python_runtime?.version }));
}

async function archive() {
  step('runtime archive (7z) and manifest');
  const root = join(PAYLOAD, 'CableStudio');
  const info = JSON.parse(readFileSync(join(WORK, 'payload.json'), 'utf8'));
  const { files, bytes, longest } = walk(root);
  if (longest.length > MAX_RELATIVE_PATH) throw new Error(`Runtime path too long for a default Windows install (${longest.length}): ${longest}`);
  const sevenZip = join(DESKTOP, 'node_modules', '7zip-bin', 'win', 'x64', '7za.exe');
  mkdirSync(join(RESOURCES, 'bin'), { recursive: true });
  cpSync(sevenZip, join(RESOURCES, 'bin', '7za.exe'));
  const target = join(RESOURCES, ARCHIVE_NAME);
  rmSync(target, { force: true });
  // -mx=3: noticeably faster to build and to unpack on first launch, for a slightly larger EXE.
  run(sevenZip, ['a', '-t7z', '-m0=lzma2', '-mx=3', '-mmt=on', '-ms=on', '-bso0', '-bsp1', target, '*'], { cwd: root });
  const archiveSha = await sha256(target);
  const buildId = createHash('sha256').update(`${info.release_build_id}:${archiveSha}`).digest('hex');
  const manifest = {
    format: 'cablesim.desktop-runtime/1', build_id: buildId, git_commit: info.commit, release_build_id: info.release_build_id,
    node_version: info.node, python_version: info.python,
    archive: { name: ARCHIVE_NAME, sha256: archiveSha, size: statSync(target).size },
    unpacked_bytes: bytes, files: files.length, longest_relative_path: longest.length,
  };
  writeFileSync(join(RESOURCES, 'runtime-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(JSON.stringify(manifest, null, 2));
}

// ---- the portable EXE -------------------------------------------------------------------------------------------

async function pack() {
  step('electron-builder portable x64');
  const info = JSON.parse(readFileSync(join(WORK, 'payload.json'), 'utf8'));
  // Shell-only commits (desktop/) reuse the runtime payload; any change to what the payload was built from needs a rebuild.
  const head = committed();
  const drift = spawnSync('git', ['diff', '--name-only', info.commit, head, '--', '.', ':(exclude)desktop'], { cwd: REPO, encoding: 'utf8' });
  if (drift.status !== 0 || drift.stdout.trim()) throw new Error('Runtime sources changed since the payload was built; run `node scripts/build.mjs payload` again.\n' + drift.stdout);
  rmSync(OUT, { recursive: true, force: true });
  run(nodeExe(), [join(DESKTOP, 'node_modules', 'electron-builder', 'cli.js'), '--config', 'electron-builder.config.cjs', '--win', 'portable', '--x64', '--publish', 'never'], {
    cwd: DESKTOP, env: { ...toolEnv(), CABLESIM_DESKTOP_STAGE: STAGE, CABLESIM_DESKTOP_OUT: OUT, CSC_IDENTITY_AUTO_DISCOVERY: 'false' },
  });
  const exe = join(OUT, EXE_NAME);
  if (!existsSync(exe)) throw new Error('electron-builder did not produce ' + exe);
  const manifest = JSON.parse(readFileSync(join(RESOURCES, 'runtime-manifest.json'), 'utf8'));
  const digest = await sha256(exe);
  const receipt = {
    file: exe, sha256: digest, size_bytes: statSync(exe).size, git_commit: head, runtime_commit: info.commit, runtime_build_id: manifest.build_id,
    electron: JSON.parse(readFileSync(join(DESKTOP, 'node_modules', 'electron', 'package.json'), 'utf8')).version,
    command: 'node desktop/scripts/build.mjs', built_at: new Date().toISOString(),
  };
  writeFileSync(exe + '.json', JSON.stringify(receipt, null, 2) + '\n');
  writeFileSync(join(OUT, 'SHA256SUMS.txt'), `${digest}  ${EXE_NAME}\n`);
  console.log(JSON.stringify(receipt, null, 2));
}

const commands = { assets, tools, studio, wheels, payload, archive, package: pack };
const requested = process.argv[2] || 'all';
const order = requested === 'all' ? ['tools', 'studio', 'wheels', 'payload', 'assets', 'archive', 'package'] : [requested];
for (const name of order) {
  if (!commands[name]) { console.error('Unknown step: ' + name + '. Use one of: ' + Object.keys(commands).join(', ') + ', all'); process.exit(64); }
  await commands[name]();
}
