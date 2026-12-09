// A separate user-triggered geometry gallery. Examples are not engineering library entries or Agent tools.
import { createHash } from 'node:crypto';
import { obj, str } from '@earendil-works/pi-schema';
import type { CadDesignExample, DesignCad } from '../shared/cad.ts';
import type { LibraryEntry } from '../shared/types.ts';
import { StudioError } from './core.ts';
import type { Operation, Studio } from './operations.ts';
import sectorFixture from './cad-sector-4x240.json' with { type: 'json' };

const wireArmoured: CadDesignExample = {
  id: 'yjv72-1x120',
  title: 'YJV72 8.7/15 kV · 1×120 mm²',
  kind: 'design-example',
  subtitle: '单芯铝丝铠装 · 逐层检视导体绞线、铜丝屏蔽与反向扎带',
  source: 'CableSimPro YJV72 设计样例。部分标称尺寸据 GB/T 12706.2–2020；绞距、丝数等为明示设计输入。各字段出处见样例来源。',
  limitations: [
    '设计样例，非厂家制造数据、标准合规结论或工程产品规格。',
    '仅为几何实体预览。未运行热校核、短路校核或有限元，不可作为生产或验收依据。',
    '180 mm 指设计截取长度与外护套长度；螺旋结构的 STEP 总包围盒轴向可略长。',
  ],
};

/** Only fixed bundled sources are offered here, not the latest mutable library version. */
interface BundledPreset { spec: string; sourceState: LibraryEntry['state']; example: CadDesignExample }
const bundled = new Map<string, BundledPreset>([
  ['huayuan-yjv22-3x240', {
    spec: 'huayuan.yjv22-15kv-240', sourceState: 'public',
    example: {
      id: 'huayuan-yjv22-3x240', title: '华远 YJV22 8.7/15 kV · 3×240 mm²',
      kind: 'design-example', subtitle: '三芯 · 双钢带螺旋铠装 · 公开表衍生模型',
      source: '随附江苏华远 YJV22 8.7/15 kV 公开结构表 3×240 行，并补入型号库已明示的工程假设；附档记录原资料与参数来源。',
      limitations: [
        '公开尺寸不等于完整制造数据。三芯位置、钢带参数等采用已记录的工程假设；不是样品扫描、厂验模型或厂家认证。',
        '紧压导体按外径包络，金属屏蔽带因制造参数不足按包络；双钢带由插件按输入生成曲面，未模拟成缆扭转或制造公差。',
        '仅供观察几何。不运行载流量、短路或有限元，不作为生产或验收依据。',
      ],
    },
  }],
  ['yjq02-110kv-1x800', {
    spec: 'system.yjq02-110kv-800', sourceState: 'demo',
    example: {
      id: 'yjq02-110kv-1x800', title: 'YJQ02 64/110 kV · 1×800 mm²',
      kind: 'design-example', subtitle: '高压单芯 · XLPE 与平滑铅护套 · 结构演示',
      source: '型号系列参考公开高压产品目录；34.0 mm 导体包络和 R20 来自跨护套系列参考，其余尺寸与物性为型号库明示的演示假设。',
      limitations: [
        '按典型构造建模，非指定厂家 1×800 产品。导体是紧压包络，未建单丝；铅护套按平滑连续层。',
        '仅供观察几何。不运行载流量、短路或有限元，不可用于产品选型、生产或验收。',
      ],
    },
  }],
]);

const sectorFour: CadDesignExample = {
  id: 'sectoral-4x240', title: '0.6/1 kV · 四芯扇形 4×240 mm²',
  kind: 'design-example', subtitle: '四个 90° 扇形铜导体 · XLPE 绝缘 · PE 护套',
  source: 'CableSimPro 声明式教学设计，非厂家数据。扇形弧径 37 mm，圆弧中心距电缆轴 8 mm，朝向依次 0°、90°、180°、270°；XLPE 偏置 1.6 mm、公共填充包络加厚 1.0 mm、PE 护套 2.5 mm。',
  limitations: [
    '240 mm² 是每芯标称金属截面；CAD 表示理想扇形包络，单芯几何面积约 268.80 mm²。未建单丝、压紧空隙、成缆扭转或制造公差。',
    '电压、材料与尺寸都是声明的演示输入。仅观察几何，不是厂家规格、合规结论或生产验收依据；未运行热、短路或有限元计算。',
  ],
};

export const designCadExamples = (): CadDesignExample[] => [wireArmoured, ...Array.from(bundled.values(), row => row.example), sectorFour];

async function buildBundled(studio: Studio, preset: BundledPreset): Promise<DesignCad> {
  const entries = await studio.core.call<LibraryEntry[]>('library.bundled');
  const entry = entries.find(row => row.id === preset.spec && row.state === preset.sourceState);
  if (!entry) throw new StudioError({ code: 'CAD_SOURCE_MISSING', message: '没有找到这个样例的随附来源，不显示替代模型。' });
  return buildFixedGeometry(studio, entry, preset.example, entry.content_sha256, {
    '/bundled_source': { kind: preset.sourceState === 'public' ? 'asset' : 'demo', reference: entry.source, reviewed: false },
  });
}

async function buildFixedGeometry(
  studio: Studio, entry: { payload: unknown }, example: CadDesignExample, contentSha: string, provenance: DesignCad['provenance'],
): Promise<DesignCad> {
  const geometry = await studio.core.call<Pick<DesignCad, 'model' | 'method' | 'environment' | 'artifact_sha256' | 'warnings' | 'presentation_meshes'>>('product.geometry', {
    entry, reference_detail: true,
  });
  const { model } = geometry;
  let solid_count = 0;
  const counts = { conductor_strands: 0, screen_wires: 0, armour_wires: 0 };
  for (const layer of model.layers) {
    const count = layer.solid_count;
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 1 || !layer.display_mesh?.prototypes.length) {
      throw new StudioError({ code: 'CAD_ARTIFACT_INVALID', message: '原几何插件未交付有效分层实体或显示网格，不显示替代模型。' });
    }
    solid_count += count;
    if (layer.role === 'conductor' && layer.construction?.form === 'stranded_round') counts.conductor_strands += count;
    if (layer.role === 'metallic_screen' && layer.construction?.form === 'wires') counts.screen_wires += count;
    if (layer.role === 'armour' && layer.construction?.form === 'wires') counts.armour_wires += count;
  }
  if (!solid_count || !model.step_text.startsWith('ISO-10303-21;')) {
    throw new StudioError({ code: 'CAD_ARTIFACT_INVALID', message: '原几何插件未交付有效 STEP，不显示替代模型。' });
  }
  return {
    ...geometry, example, solid_count, counts, content_sha256: contentSha, provenance,
    step_sha256: createHash('sha256').update(model.step_text).digest('hex'),
  };
}

export function designCadOperation(studio: Studio): Operation {
  // Coalesce concurrent requests per preset. An error is retryable; no synthetic fallback is returned.
  const cache = new Map<string, Promise<DesignCad>>();
  return {
    id: 'cad.example', title: '生成设计样例 CAD', kind: 'run', human_only: true,
    description: '用已封签的本机几何插件构建设计样例，不添加工程或型号，不运行载流量和有限元。',
    parameters: obj({ id: str({ description: 'CAD 样例标识' }) }),
    execute: async ({ id }: { id: string }) => {
      const preset = bundled.get(id);
      if (id !== wireArmoured.id && id !== sectorFour.id && !preset) throw new StudioError({ code: 'CAD_EXAMPLE_UNKNOWN', message: '没有这个 CAD 设计样例。', path: '/id' }, 404);
      const cached = cache.get(id);
      if (cached) return cached;
      const pending = (preset ? buildBundled(studio, preset)
        : id === sectorFour.id ? buildFixedGeometry(studio, sectorFixture, sectorFour,
          createHash('sha256').update(JSON.stringify(sectorFixture.payload)).digest('hex'),
          { '/bundled_source': { kind: 'demo', reference: sectorFour.source, reviewed: false } })
        : studio.core.call<Omit<DesignCad, 'example'>>('cad.example.geometry').then(model => ({ ...model, example: wireArmoured })))
        .catch(error => { cache.delete(id); throw error; });
      cache.set(id, pending);
      return pending;
    },
  };
}
