/** Geometry only. All lengths are millimetres, and z increases upward from grade (z=0). */
export const DUCT_GRID_LIMITS = {
  maxRows: 6, maxColumns: 6, maxOccupied: 9,
  maxPipeMm: 5_000, maxPitchMm: 10_000, maxDepthMm: 100_000,
} as const;

export interface DuctGridInput {
  rows: number;
  columns: number;
  /** Zero-based row-major cell indices. */
  occupied: number[];
  pitch_mm: number;
  /** Distance below grade to the grid centre. */
  depth_mm: number;
  inner_mm: number;
  outer_mm: number;
}

export interface DuctGridCell {
  index: number;
  row: number;
  column: number;
  x_mm: number;
  z_mm: number;
  /** One-based circuit number in sorted occupied-cell order; null denotes a spare pipe. */
  circuit: number | null;
}

export interface DuctGridPreview extends DuctGridInput {
  cable_mm: number;
  cable_name: string;
  cells: DuctGridCell[];
  scope: 'geometry_only';
}
