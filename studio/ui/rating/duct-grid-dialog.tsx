import { useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { fixed } from '@shared/format';
import { DUCT_GRID_LIMITS as limits } from '@shared/duct-grid';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Toggle } from '@/components/ui/toggle';
import { Icon } from '@/kit/icon';
import { api, ApiError } from '@/state/api';

type Preview = Awaited<ReturnType<typeof api.ductGridPreview>>;
type Draft = { rows: string; columns: string; pitch_mm: string; depth_mm: string; inner_mm: string; outer_mm: string };
const columnClasses = ['grid-cols-1', 'grid-cols-2', 'grid-cols-3', 'grid-cols-4', 'grid-cols-5', 'grid-cols-6'];
const fields: { key: keyof Draft; name: string; max: number; step: 1 | 'any' }[] = [
  { key: 'rows', name: '行数', max: limits.maxRows, step: 1 },
  { key: 'columns', name: '列数', max: limits.maxColumns, step: 1 },
  { key: 'pitch_mm', name: '中心距 (mm)', max: limits.maxPitchMm, step: 'any' },
  { key: 'depth_mm', name: '排管组中心埋深 (mm)', max: limits.maxDepthMm, step: 'any' },
  { key: 'inner_mm', name: '管内径 (mm)', max: limits.maxPipeMm, step: 'any' },
  { key: 'outer_mm', name: '管外径 (mm)', max: limits.maxPipeMm, step: 'any' },
];
const dimension = (value: string, max: number) => Number.isInteger(Number(value)) && Number(value) >= 1 && Number(value) <= max ? Number(value) : 0;
const keyOf = (row: number, column: number) => `${row}/${column}`;

function DuctGridSvg({ result }: { result: Preview }) {
  const margin = 34;
  const radius = result.outer_mm / 2;
  const min = Math.min(...result.cells.map(cell => cell.x_mm - radius));
  const max = Math.max(...result.cells.map(cell => cell.x_mm + radius));
  const bottom = Math.max(...result.cells.map(cell => Math.abs(cell.z_mm) + radius));
  // One scale and a common ground datum for every returned center and radius; axes use millimetres.
  const scale = Math.min((440 - margin * 2) / (max - min), (270 - margin * 2) / bottom);
  const x = (value: number) => 220 + (value - (max + min) / 2) * scale;
  const y = (depth: number) => margin + depth * scale;
  const scaleMm = Math.pow(10, Math.floor(Math.log10(60 / scale)));
  return <svg role="img" aria-label="已核对的排管断面" viewBox="0 0 440 292" className="block w-full rounded-field border border-line bg-surface">
    <rect x={margin} y={margin} width={440 - margin * 2} height={270 - margin} className="fill-subtle" />
    <path d={`M${margin} ${margin}H${440-margin}`} stroke="currentColor" className="text-ink-2" />
    <text x={margin} y={margin - 8} className="fill-ink-2" fontSize={11}>地表 · 0 mm</text>
    <path d={`M${margin} ${y(result.depth_mm)}H${440-margin}`} stroke="currentColor" strokeDasharray="4 4" className="text-ink-3" />
    {result.cells.map(cell => {
      const selected = cell.circuit !== null;
      const atX = x(cell.x_mm);
      const atY = y(Math.abs(cell.z_mm));
      return <g key={cell.index} data-duct-cell={cell.index} data-occupied={selected ? 'true' : 'false'}>
        <title>{`管位 ${cell.index + 1} · ${selected ? `回路 ${cell.circuit}` : '空管'} · x ${cell.x_mm} mm，z ${cell.z_mm} mm`}</title>
        <circle cx={atX} cy={atY} r={radius * scale} fill="none" stroke="currentColor" className={selected ? 'text-activity-blue-strong' : 'text-ink-3'} />
        <circle cx={atX} cy={atY} r={result.inner_mm / 2 * scale} className="fill-surface" />
        {selected && <circle cx={atX} cy={atY} r={result.cable_mm / 2 * scale} className="fill-activity-blue-fill text-activity-blue-strong" stroke="currentColor" />}
      </g>;
    })}
    <g transform={`translate(${margin} 271)`} stroke="currentColor" className="text-ink-2">
      <path d={`M0 -4v8M0 0h${scaleMm * scale}m0 -4v8`} />
      <text x={scaleMm * scale + 8} y={4} stroke="none" className="fill-ink-2" fontSize={11}>{scaleMm} mm</text>
    </g>
  </svg>;
}

export function DuctGridDialog({ projectId, onClose, defaultDepthMm }: {
  projectId: string;
  onClose: () => void;
  defaultDepthMm?: number;
}) {
  const [draft, setDraft] = useState<Draft>(() => ({
    rows: '2', columns: '4', pitch_mm: '250',
    depth_mm: Number.isFinite(defaultDepthMm) && defaultDepthMm! > 0 ? String(defaultDepthMm) : '1200',
    inner_mm: '140', outer_mm: '160',
  }));
  const [selection, setSelection] = useState(() => new Set([keyOf(0, 0), keyOf(0, 1)]));
  const preview = useMutation({ mutationFn: (input: Parameters<typeof api.ductGridPreview>[1]) => api.ductGridPreview(projectId, input) });
  const rows = dimension(draft.rows, limits.maxRows);
  const columns = dimension(draft.columns, limits.maxColumns);
  const slots = Array.from({ length: rows * columns }, (_, index) => {
    const row = Math.floor(index / columns);
    const column = index % columns;
    return { index, row, column, key: keyOf(row, column) };
  });
  const occupied = slots.filter(slot => selection.has(slot.key)).map(slot => slot.index);
  const canSubmit = occupied.length > 0 && fields.every(({ key }) => Number(draft[key]) > 0 && Number.isFinite(Number(draft[key])));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit || preview.isPending) return;
    preview.mutate({ rows, columns, occupied, pitch_mm: Number(draft.pitch_mm), depth_mm: Number(draft.depth_mm),
      inner_mm: Number(draft.inner_mm), outer_mm: Number(draft.outer_mm) });
  };
  const update = (key: keyof Draft, value: string) => {
    setDraft(previous => ({ ...previous, [key]: value }));
    preview.reset();
    if (key === 'rows' || key === 'columns') {
      // Keep still-visible row/column identities; don't shift row-major indices to another tube.
      const bound = dimension(value, key === 'rows' ? limits.maxRows : limits.maxColumns);
      if (!bound) return;
      setSelection(previous => new Set([...previous].filter(saved => {
        const [row, column] = saved.split('/').map(Number);
        return key === 'rows' ? row < bound : column < bound;
      })));
    }
  };
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="max-h-11/12 w-11/12 max-w-4xl overflow-y-auto">
      <form className="flex flex-col gap-4" onSubmit={submit}>
        <DialogHeader className="pr-8">
          <DialogTitle>自定义三芯排管</DialogTitle>
          <DialogDescription>用当前电缆检查管位、空管与埋深，只预览几何。不修改工程，不计算载流量。</DialogDescription>
        </DialogHeader>
        <div className="grid min-w-0 grid-cols-2 gap-4">
          <div className="flex min-w-0 flex-col gap-4">
            <div className="grid grid-cols-2 gap-3">
              {fields.map(({ key, name, max, step }) => <label key={key} className="flex min-w-0 flex-col gap-1 text-xs font-medium text-ink-2">
                {name}<Input type="number" min={step === 1 ? 1 : 0} max={max} step={step} required aria-invalid={preview.error instanceof ApiError && preview.error.issue.path === '/' + key} value={draft[key]} onChange={event => update(key, event.target.value)} />
              </label>)}
            </div>
            <section aria-label="排管占用" className="flex flex-col gap-2 rounded-card border border-line px-3 py-3">
              <div className="flex items-center justify-between gap-2"><h3 className="m-0 text-sm font-medium">选择占用管位</h3>
                <Badge variant="outline" title={`最多 ${limits.maxOccupied} 个穿缆管位`}>{occupied.length} 穿缆 · {slots.length - occupied.length} 空管</Badge></div>
              {slots.length ? <div className={`grid gap-1 ${columnClasses[columns - 1]}`}>
                {slots.map(({ index, row, column, key }) => <Toggle key={key} type="button" variant="outline"
                  aria-label={`第 ${row + 1} 行第 ${column + 1} 列`} title={`第 ${row + 1} 行第 ${column + 1} 列`}
                  pressed={selection.has(key)} disabled={!selection.has(key) && occupied.length >= limits.maxOccupied}
                  className="min-w-0 justify-center px-1 tabular-nums aria-pressed:border-activity-blue-line aria-pressed:bg-activity-blue-fill aria-pressed:text-activity-blue-ink"
                  onPressedChange={pressed => {
                    setSelection(previous => {
                      const next = new Set(previous);
                      if (pressed) next.add(key); else next.delete(key);
                      return next;
                    });
                    preview.reset();
                  }}>{index + 1}</Toggle>)}
              </div> : <p className="m-0 text-xs text-ink-2">请填写有效的行数和列数。</p>}
            </section>
          </div>
          <div className="flex min-w-0 flex-col gap-2 rounded-card border border-line bg-subtle px-3 py-3">
            <div className="flex items-center justify-between gap-2"><h3 className="m-0 text-sm font-medium">排管断面</h3><Badge variant="outline">仅几何</Badge></div>
            {preview.data ? <>
              <DuctGridSvg result={preview.data} />
              <p className="m-0 text-xs text-ink-2">{preview.data.cable_name} · 电缆外径 {fixed(preview.data.cable_mm, 2)} mm</p>
              <p className="m-0 text-xs text-ink-2">蓝色为已占用；虚线为排管组中心。</p>
            </> : preview.error ? <Alert variant="destructive"><Icon name="status/error" /><AlertTitle>无法预览</AlertTitle>
              <AlertDescription>{preview.error.message}</AlertDescription></Alert>
              : <div role="status" className="grid min-h-44 place-content-center gap-2 text-center text-ink-2">
                <Icon name={preview.isPending ? 'status/spinner' : 'tool/duct-bank'} className="mx-auto size-6" />
                <span>{preview.isPending ? '正在核对几何…' : '预览后按实际尺寸绘制。'}</span>
              </div>}
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" type="button" onClick={onClose}>返回</Button>
          <Button type="submit" disabled={!canSubmit || preview.isPending}><Icon name="tool/duct-bank" data-icon="inline-start" />预览排管</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
