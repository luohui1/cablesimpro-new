import { arr, bool, int, num, obj, str } from '@earendil-works/pi-schema';
import { StudioError } from './core.ts';
import type { Operation, Studio } from './operations.ts';

export function femPlanOperation(studio: Studio): Operation {
  return {
    id: 'fem-plan.prepare', kind: 'read', human_only: true, title: '准备稳态 FEM 计划',
    description: '读取指定工程不可变的 IEC 60287 校核请求并检查适用范围；不生成网格，不运行或提交任何作业。',
    parameters: obj({
      project: str({ minLength: 1, maxLength: 120 }), run: str({ minLength: 1, maxLength: 120 }),
      bounds_m: arr(num({}), { minItems: 4, maxItems: 4 }),
      mesh_sizes_m: arr(num({ exclusiveMinimum: 0 }), { minItems: 1, maxItems: 5 }),
      far_size_m: num({ exclusiveMinimum: 0 }), transition_m: num({ exclusiveMinimum: 0 }),
      max_nodes: int({ minimum: 100, maximum: 4_000_000 }),
      source: str({ minLength: 1, maxLength: 1000 }), equivalent_layers_acknowledged: bool({}),
      material_thermal_resistivity_json: str({ maxLength: 30_000 }),
    }),
    execute: async ({ project, run, material_thermal_resistivity_json, ...options }: {
      project: string; run: string; material_thermal_resistivity_json: string; [name: string]: unknown;
    }) => {
      let materials: unknown = {};
      if (material_thermal_resistivity_json.trim()) {
        try { materials = JSON.parse(material_thermal_resistivity_json); } catch {
          throw new StudioError({ code: 'FEM_PLAN_INVALID', message: '缺失材料表不是有效的 JSON。' }, 422);
        }
      }
      const record = studio.store.run(project, run);
      const { id, schema, project: frozenProject, status, kind, plugin_id, capability, manifest_sha256,
        method_version, plugin_version, request_sha256, document, parameters, request } = record;
      return studio.core.call('fem-plan.prepare', {
        record: { id, schema, project: frozenProject, status, kind, plugin_id, capability, manifest_sha256,
          method_version, plugin_version, request_sha256, document, parameters, request },
        options: { ...options, material_thermal_resistivity: materials },
      });
    },
  };
}
