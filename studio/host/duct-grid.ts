import { DUCT_GRID_LIMITS as limits, type DuctGridInput, type DuctGridPreview } from '../shared/duct-grid.ts';
import type { LibraryEntry } from '../shared/types.ts';
import { StudioError } from './core.ts';

const keys = ['rows', 'columns', 'occupied', 'pitch_mm', 'depth_mm', 'inner_mm', 'outer_mm'];
const refuse = (code: string, message: string, path?: string): never => {
  throw new StudioError({ code, message, path }, 422);
};

function checked(input: unknown): DuctGridInput {
  if (typeof input !== 'object' || input === null || Array.isArray(input)
      || Object.keys(input).length !== keys.length || keys.some(key => !Object.hasOwn(input, key))) {
    throw new StudioError({ code: 'DUCT_GRID_REQUEST_INVALID', message: '请提交行列数、穿缆孔位、中心距、中心埋深及管道内外径。' }, 400);
  }
  const values = input as Record<string, unknown>;
  function integer(key: 'rows' | 'columns', max: number) {
    const value = values[key];
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > max) {
      return refuse('DUCT_GRID_COUNT_INVALID', `排管${key === 'rows' ? '行' : '列'}数须为 1–${max} 的整数。`, '/' + key);
    }
    return value;
  }
  function dimension(key: 'pitch_mm' | 'depth_mm' | 'inner_mm' | 'outer_mm', label: string, max: number) {
    const value = values[key];
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > max) {
      return refuse('DUCT_GRID_DIMENSION_INVALID', `${label}须大于 0 mm，且不超过 ${max} mm。`, '/' + key);
    }
    return value;
  }
  const rows = integer('rows', limits.maxRows);
  const columns = integer('columns', limits.maxColumns);
  const occupied = values.occupied;
  if (!Array.isArray(occupied) || occupied.length < 1 || occupied.length > limits.maxOccupied
      || occupied.some(value => !Number.isInteger(value) || value < 0 || value >= rows * columns)
      || new Set(occupied).size !== occupied.length) {
    throw new StudioError({ code: 'DUCT_GRID_OCCUPIED_INVALID', message: '请选择 1–9 个不重复且在排管范围内的穿缆孔位。', path: '/occupied' }, 422);
  }
  return { rows, columns, occupied: [...occupied].sort((a, b) => a - b),
    pitch_mm: dimension('pitch_mm', '中心距', limits.maxPitchMm),
    depth_mm: dimension('depth_mm', '中心埋深', limits.maxDepthMm),
    inner_mm: dimension('inner_mm', '管内径', limits.maxPipeMm),
    outer_mm: dimension('outer_mm', '管外径', limits.maxPipeMm) };
}

/** Only computes coordinates; does not bind the arrangement to a study, write a file or call the solver. */
export function ductGridPreview(cable: LibraryEntry, input: unknown): DuctGridPreview {
  const grid = checked(input);
  if (cable.payload.cable_type.construction !== 'three_core' || cable.payload.cable_type.cores.length !== 3) {
    refuse('DUCT_GRID_CABLE_UNSUPPORTED', '排管孔位预览目前仅支持已保存的三芯电缆。', '/cable');
  }
  const cable_mm = cable.summary.outer_diameter_m * 1000;
  if (!Number.isFinite(cable_mm) || cable_mm <= 0) refuse('DUCT_GRID_CABLE_DIAMETER_MISSING', '已保存的型号没有有效电缆外径。', '/cable');
  const { rows, columns, pitch_mm, depth_mm, inner_mm, outer_mm, occupied } = grid;
  if (inner_mm >= outer_mm) refuse('DUCT_GRID_PIPE_WALL_INVALID', '管外径须大于管内径。', '/outer_mm');
  if (inner_mm <= cable_mm) refuse('DUCT_GRID_CABLE_CLEARANCE', '管内径须大于已保存电缆的外径。', '/inner_mm');
  if (pitch_mm < outer_mm) refuse('DUCT_GRID_PITCH_INVALID', '排管中心距不得小于管外径。', '/pitch_mm');
  if (depth_mm < (rows - 1) * pitch_mm / 2 + outer_mm / 2) {
    refuse('DUCT_GRID_DEPTH_INVALID', '中心埋深不足，最上层管道会高出地表。', '/depth_mm');
  }
  const circuits = new Map(occupied.map((index, i) => [index, i + 1]));
  const cells = Array.from({ length: rows * columns }, (_, index) => {
    const row = Math.floor(index / columns);
    const column = index % columns;
    return { index, row, column,
      x_mm: (column - (columns - 1) / 2) * pitch_mm,
      z_mm: ((rows - 1) / 2 - row) * pitch_mm - depth_mm,
      circuit: circuits.get(index) ?? null };
  });
  return { ...grid, cable_mm, cable_name: cable.name, cells, scope: 'geometry_only' };
}
