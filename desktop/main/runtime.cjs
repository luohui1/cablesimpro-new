'use strict';
// First-run unpacking of the locked Windows runtime (Node.js, CPython with its wheels, the Studio host and sources).
// The runtime ships as one archive resource outside app.asar and is unpacked once per build into
// %LOCALAPPDATA%\CableSimPro\programs\<build>, never into the engineering workspace.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const FORMAT = 'cablesim.desktop-runtime/1';
const READY = '.cablesim-ready.json';

class RuntimeError extends Error {}

function readManifest(resources) {
  const file = path.join(resources, 'runtime-manifest.json');
  let value;
  try { value = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { throw new RuntimeError('安装包缺少运行环境清单，请重新下载 CableSimPro-Desktop-x64.exe。'); }
  if (value.format !== FORMAT || !/^[0-9a-f]{64}$/.test(value.build_id || '') || !/^[0-9a-f]{64}$/.test(value.archive?.sha256 || '')) {
    throw new RuntimeError('运行环境清单无效，请重新下载 CableSimPro-Desktop-x64.exe。');
  }
  return value;
}

function layout(root) {
  return {
    root,
    node: path.join(root, 'runtime', 'node', 'node.exe'),
    python: path.join(root, 'runtime', 'python', 'python.exe'),
    entry: path.join(root, 'studio', 'host', 'server.ts'),
  };
}

function isReady(target, manifest) {
  try {
    const marker = JSON.parse(fs.readFileSync(path.join(target, READY), 'utf8'));
    const files = layout(target);
    return marker.build_id === manifest.build_id && marker.archive_sha256 === manifest.archive.sha256
      && fs.statSync(files.node).isFile() && fs.statSync(files.python).isFile() && fs.statSync(files.entry).isFile();
  } catch { return false; }
}

function sha256File(file, onBytes) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(file, { highWaterMark: 4 * 1024 * 1024 });
    stream.on('data', chunk => { hash.update(chunk); onBytes?.(chunk.length); });
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

function removeTree(dir) {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

function extract(sevenZip, archive, destination, onPercent) {
  return new Promise((resolve, reject) => {
    const child = spawn(sevenZip, ['x', '-y', '-bsp1', '-bso0', '-bse1', '-mmt=on', `-o${destination}`, archive],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let tail = '';
    const read = chunk => {
      const text = chunk.toString('utf8');
      tail = (tail + text).slice(-2000);
      const matches = text.match(/(\d{1,3})%/g);
      if (matches) onPercent(Math.min(100, Number.parseInt(matches[matches.length - 1], 10)));
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.on('error', reject);
    child.on('close', code => (code === 0 ? resolve() : reject(new RuntimeError(`运行环境解包失败（7z 退出码 ${code}）。${tail.trim()}`))));
  });
}

/**
 * @param {object} options
 * @param {string} options.resources   directory holding runtime-manifest.json, studio-runtime.7z and bin/7za.exe
 * @param {string} options.programs    parent of the per-build program directories
 * @param {(message:string, fraction:number|null)=>void} [options.progress]
 * @returns {Promise<{root:string,node:string,python:string,entry:string,manifest:object,unpacked:boolean}>}
 */
async function ensureRuntime({ resources, programs, progress = () => {} }) {
  const manifest = readManifest(resources);
  const target = path.join(programs, manifest.build_id.slice(0, 16));
  if (isReady(target, manifest)) return { ...layout(target), manifest, unpacked: false };

  const archive = path.join(resources, manifest.archive.name);
  const sevenZip = path.join(resources, 'bin', '7za.exe');
  if (!fs.existsSync(archive) || !fs.existsSync(sevenZip)) throw new RuntimeError('安装包缺少运行环境压缩包，请重新下载 CableSimPro-Desktop-x64.exe。');

  fs.mkdirSync(programs, { recursive: true });
  const free = fs.statfsSync(programs);
  const needed = Math.ceil(manifest.unpacked_bytes * 1.1);
  if (free.bavail * free.bsize < needed) {
    throw new RuntimeError(`磁盘空间不足：首次运行需要约 ${Math.ceil(needed / 2 ** 30)} GB 解包运行环境（${programs}）。`);
  }

  progress('正在校验运行环境…', 0);
  let done = 0;
  const digest = await sha256File(archive, n => { done += n; progress('正在校验运行环境…', Math.min(0.1, (done / manifest.archive.size) * 0.1)); });
  if (digest !== manifest.archive.sha256) throw new RuntimeError('运行环境压缩包校验失败，请重新下载 CableSimPro-Desktop-x64.exe。');

  const partial = target + '.partial';
  removeTree(partial);
  removeTree(target); // an incomplete or mismatching earlier unpack of this same build
  progress('首次运行：正在解包运行环境（仅一次，约需 1–3 分钟）…', 0.1);
  try {
    await extract(sevenZip, archive, partial, percent => progress('首次运行：正在解包运行环境（仅一次，约需 1–3 分钟）…', 0.1 + percent / 100 * 0.9));
    const files = layout(partial);
    for (const required of [files.node, files.python, files.entry]) {
      if (!fs.existsSync(required)) throw new RuntimeError('运行环境解包不完整：缺少 ' + path.relative(partial, required));
    }
    fs.writeFileSync(path.join(partial, READY), JSON.stringify({ build_id: manifest.build_id, archive_sha256: manifest.archive.sha256 }));
    fs.renameSync(partial, target);
  } catch (error) {
    removeTree(partial);
    throw error;
  }
  return { ...layout(target), manifest, unpacked: true };
}

/** Delete program directories of other builds. Safe only when this process holds the single-instance lock. */
function pruneOtherBuilds(programs, manifest) {
  const keep = manifest.build_id.slice(0, 16);
  let names = [];
  try { names = fs.readdirSync(programs); } catch { return; }
  for (const name of names) {
    if (!/^[0-9a-f]{16}(\.partial)?$/.test(name) || name === keep) continue;
    try { removeTree(path.join(programs, name)); } catch { /* in use or locked: leave it */ }
  }
}

module.exports = { ensureRuntime, pruneOtherBuilds, readManifest, layout, RuntimeError, FORMAT };
