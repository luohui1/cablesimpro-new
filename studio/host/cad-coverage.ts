// A coverage index over saved revisions. It only detects categorical blockers in the current CAD contract;
// everything else must still be generated and validated by the sealed native geometry operation.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { CadCoverageEntry } from '../shared/cad.ts';
import type { LibraryEntry } from '../shared/types.ts';
import type { Library } from './library.ts';

type WireParameters = { wire_count?: number; wire_diameter?: number; lay_length?: number };

function issueFor(entry: LibraryEntry): Pick<CadCoverageEntry, 'status' | 'reason'> {
  const cable = entry.payload.cable_type;
  const layers = [...cable.common_layers, ...cable.cores.flatMap(core => core.layers)];
  if (layers.some(layer => layer.form === 'corrugated')) {
    return { status: 'unsupported', reason: '当前实体插件不支持波纹金属套。不可按光滑套代替。' };
  }
  const winding = [...layers.filter(layer => layer.form === 'wires'),
    ...cable.cores.map(core => core.conductor).filter(conductor => conductor.form === 'stranded_round')];
  if (winding.some(part => {
    const { wire_count, wire_diameter, lay_length } = part as WireParameters;
    return wire_count === undefined || wire_count === null || wire_diameter === undefined || wire_diameter === null || lay_length === undefined || lay_length === null;
  })) return { status: 'missing_inputs', reason: '圆绞或丝层缺少单丝根数、丝径或绞距；请核对该版构造数据。' };
  return { status: 'unverified' };
}

// This snapshot records actual sealed generation and positive-volume STEP re-import.
// It is evidence for the exact inputs and reviewed plugin below, not a general whitelist.
const VERIFIED_MANIFEST = '176532a11da9615eb35379c353d4d2555c1ed2e3a448437bedc440c0ad7e0475';
const VERIFIED: Record<string, [string, number]> = {
  // Public nominal low-voltage envelopes, without invented conductor strands.
  'lv-prysmian-yjv-3p1.3x240-1x120': ['8ee4b425be246ad94e74a3c3db935c7c35d89a919fdf26479609e119be855ba8', 10],
  'lv-prysmian-yjlv-3p1.3x240-1x120': ['1fe007f3e049b0a042501370c6ef298fdc97f7647590e4cbd764ffee805e64fc', 10],
  'lv-prysmian-yjv-4p1.4x240-1x120': ['bb3d06a068ab9741995c1abd06c4d8936c1a59c9060d9dfbadf0b952a621af2e', 12],
  'lv-prysmian-yjlv-4p1.4x240-1x120': ['4de7a6b5d2c84d58cf06d70c0aafcc095ce091c36917b04f04465fd6fffb4ab2', 12],
  'lv-prysmian-yjv.240': ['d94c7c0813b4150d42f495082be4caa99e4b2f8b2e2a55f2e2106e4f33109954', 3],
  'lv-prysmian-yjlv.240': ['33b69b6ddfd36c5cd100935cfd2dd7388b9c7e3dcd3e37f93212fb874e25caba', 3],
  'system.yjq02-110kv-800': ['f3dc4c005f7ddb6a7b2f1317149d39ade7f4c7fb28a681dc331d70d39839679c', 6],
  'system.yjv22-15kv-300': ['3e913cff158ab0a51356864b29b14bdd7ccabe95ae6be53f967b9b69390a4c17', 21],
  'huayuan.yjv22-15kv-35': ['feb01b34e55546f6e8edf6fe35bad7627871a92ef21f4b16e1418cf8394a69d0', 21],
  'huayuan.yjv22-15kv-50': ['3a6074fbc59f6806835245e0151a97a3bd14ba8146ed1acab12c02c1113955b0', 21],
  'huayuan.yjv22-15kv-70': ['b7e17dfa9c75902b8cc2fbc08f9ddcfd661c2293eaf9869e3739c25d6df9e8e8', 21],
  'huayuan.yjv22-15kv-95': ['ebb71f0d0d1188edcbdfcda52a16d35308d0efb93cad763b308f069d811258af', 21],
  'huayuan.yjv22-15kv-120': ['93030e910e04c19e73b2c346ce21ffc781c04eb1b61ebd8abee0c00aa6faa08c', 21],
  'huayuan.yjv22-15kv-150': ['55e98cf8eb76bddbc591a0444c5c0fb9ff40d2bfb2718065b555222aa1cbebe6', 21],
  'huayuan.yjv22-15kv-185': ['4c8e5aa3d1bc779e159a46cbe134543653a9d1f0d1586ddf7ba4a6b578243f86', 21],
  'huayuan.yjv22-15kv-240': ['0d7f68a5fd18e0623b43749df3c9a9d42b95f21319d18cafbd6a5e8409f3e809', 21],
  'huayuan.yjv22-15kv-300': ['937a20245f550072aeb440b0a3d31b866789dc3699391a4c587248b1b81d34da', 21],
  'huayuan.yjv22-15kv-400': ['8dda634f413eddcdc3920da6fe2a0b211a769aa570df39727a4f58204f4ed5d0', 21],
};

function matchingManifest(): boolean {
  try {
    const manifest = readFileSync(new URL('../../plugins/cablesim.cable-geometry/plugin.json', import.meta.url));
    return createHash('sha256').update(manifest).digest('hex') === VERIFIED_MANIFEST;
  } catch { return false; }
}

export function cadCoverage(library: Library): CadCoverageEntry[] {
  const samePlugin = matchingManifest();
  return library.entries().flatMap(entry => {
    const series = library.seriesOfSpec(entry.id);
    if (!series) return [];
    const { u0_v, u_v, cores } = entry.summary;
    const issue = issueFor(entry);
    const [verifiedInput, verified_solids] = VERIFIED[entry.id] ?? [];
    const result: Pick<CadCoverageEntry, 'status' | 'reason' | 'verified_solids'> =
      samePlugin && issue.status === 'unverified' && entry.version === '1' && entry.content_sha256 === verifiedInput
        ? { status: 'reference_verified', verified_solids, reason: '此随附版本已完成原生 CAD 与 STEP 回读；不代表厂验。' }
        : issue;
    return [{
      spec: entry.id, series, version: Number(entry.version), name: entry.name, u0_v, u_v: u_v ?? null, cores, source: entry.state,
      ...result,
    }];
  }).sort((a, b) => (a.u_v ?? a.u0_v) - (b.u_v ?? b.u0_v) || a.cores - b.cores || a.name.localeCompare(b.name, 'zh-CN', { numeric: true }));
}
