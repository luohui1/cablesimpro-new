// 载流量表: two things that are kept apart. The reference grid is what the batch computes for every version (a fixed laying and
// six soils). The tables are what an engineer had computed for stated conditions and had written onto this version; each of
// their numbers is a run record, and the specification sheet prints them.
import { useQuery } from '@tanstack/react-query';
import { compact, fixed } from '@shared/format';
import type { RatingTable, RatingTableRow } from '@shared/model-types';
import type { RatingCondition, RatingRow, SpecView } from '@shared/types';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Disclosure } from '@/kit/disclosure';
import { Icon } from '@/kit/icon';
import { TierMark } from '@/kit/marks';
import { PropertyGroup, PropertyList } from '@/kit/properties';
import { DataTable, type Column } from '@/kit/workbench/data-table';
import { api } from '@/state/api';
import { ResultGate } from './gate';
import { shortTime } from './model';

const refused = (message: string | undefined) => <span className="text-error" title={message}>拒算</span>;

/** The reference values: one list per laying, soil resistivity down the side. */
function Reference({ view }: { view: SpecView }) {
  const result = view.results.rating!;
  const conditions = result.conditions as RatingCondition[];
  const rows = result.rows as RatingRow[];
  const layouts = [...new Set(conditions.map(item => item.layout))];
  const soils = [...new Set(conditions.map(item => item.soil_thermal_resistivity))];
  const at = (soil: number, layout: string) => rows.find(row => row.id === conditions.find(item => item.layout === layout && item.soil_thermal_resistivity === soil)?.id);
  const label = (layout: string) => rows.find(row => conditions.find(item => item.id === row.id)?.layout === layout)?.layout_label ?? '载流量';
  const first = conditions[0];
  const tier = rows.find(row => row.tier)?.tier;
  const errors = [...new Map(rows.filter(row => row.error).map(row => [row.error!.message, row])).values()];
  const valid = rows.filter((row): row is RatingRow & { ampacity_a: number } => row.ampacity_a != null);
  const span = valid.length ? [Math.min(...valid.map(row => row.ampacity_a)), Math.max(...valid.map(row => row.ampacity_a))] : null;
  const rejected = rows.filter(row => row.error).length;
  return <>
    <PropertyGroup title="基准载流量" aside={tier ? <TierMark tier={tier.tier} /> : undefined}>
      <dl className="m-0 grid grid-cols-3 gap-3">
        <div className="rounded-lg bg-subtle px-3 py-2"><dt className="text-sm text-ink-2">已算工况范围</dt>
          <dd className="m-0 text-ink tabular-nums font-semibold">{span ? `${fixed(span[0], 1)}${span[0] === span[1] ? '' : `–${fixed(span[1], 1)}`} A` : '无结果'}</dd></div>
        {first && <><div className="rounded-lg bg-subtle px-3 py-2"><dt className="text-sm text-ink-2">埋深</dt><dd className="m-0 text-metric-sm text-ink tabular-nums">{compact(first.depth_m)} m</dd></div>
          <div className="rounded-lg bg-subtle px-3 py-2"><dt className="text-sm text-ink-2">环境温度</dt><dd className="m-0 text-metric-sm text-ink tabular-nums">{compact(first.ambient_temperature_c)} °C</dd></div></>}
      </dl>
      {tier && <p className="m-0 text-sm text-ink-2">{tier.meaning}</p>}
      {rejected > 0 && <Alert className="border-line">
        <Icon name="status/error" className="text-error" />
        <AlertTitle>{rejected} 个基准工况拒算</AlertTitle>
        <AlertDescription>{errors[0]?.error?.message}</AlertDescription>
      </Alert>}
    </PropertyGroup>
    <Disclosure title="基准工况明细" aside={<Badge variant="secondary">{conditions.length} 项</Badge>}>
      <div className="space-y-4 px-4 pb-4">{layouts.map(layout => <div key={layout} className="flex flex-col gap-2">
        <h4 className="m-0 text-sm font-medium text-ink">{label(layout)}</h4>
        <PropertyList rows={soils.map(soil => {
          const row = at(soil, layout);
          return row?.ampacity_a != null ? { label: `热阻率 ${soil} K·m/W`, value: fixed(row.ampacity_a, 1), unit: 'A' } : { label: `热阻率 ${soil} K·m/W`, value: '拒算', tone: 'error' as const };
        })} />
      </div>)}</div>
    </Disclosure>
    {errors.length > 1 && <Disclosure title="全部拒算原因" aside={<Badge variant="attention">{errors.length} 种</Badge>}>
      <ul className="m-0 space-y-2 px-4 pb-4 text-sm text-ink-2">
        {errors.map(row => <li key={row.error!.message}><b className="font-medium text-ink">{row.layout_label ?? row.id}</b>：{row.error!.message}</li>)}
      </ul>
    </Disclosure>}
  </>;
}

/** A row without a name of its own is called by its conditions, in words rather than the layout's identifier. */
function rowName(row: RatingTableRow): string {
  const auto = `${row.layout} · ${row.depth_m} m · ${row.soil_thermal_resistivity} K·m/W · ${row.ambient_temperature_c} °C`;
  return row.label === auto ? row.layout_label : row.label;
}

const tableColumns: Column<RatingTableRow>[] = [
  { key: 'condition', header: '敷设', width: 'w-full max-w-0', cell: row => <span className="block truncate" title={`${rowName(row)}\n环境 ${compact(row.ambient_temperature_c)} °C · ${compact(row.frequency_hz)} Hz${row.circuits ? ` · ${row.circuits} 回` : ''}${row.error ? `\n${row.error.message}` : ''}`}>{rowName(row)}</span> },
  { key: 'depth', header: '埋深', unit: 'm', numeric: true, width: 'w-20', cell: row => compact(row.depth_m) },
  { key: 'soil', header: '热阻率', unit: 'K·m/W', numeric: true, width: 'w-28', cell: row => compact(row.soil_thermal_resistivity) },
  { key: 'ampacity', header: '载流量', unit: 'A', numeric: true, width: 'w-24', cell: row => row.ampacity_a != null ? fixed(row.ampacity_a, 1) : refused(row.error?.message) },
];

function Saved({ view }: { view: SpecView }) {
  const tables = useQuery({ queryKey: ['library', 'rating-tables', view.spec.id, view.version.number],
    queryFn: () => api.op<RatingTable[]>('library.rating.tables', { spec: view.spec.id, version: view.version.number }) });
  if (tables.error) return <PropertyGroup title="写入这一版的载流量表"><p role="alert" className="m-0 text-sm text-error">{tables.error.message}</p></PropertyGroup>;
  if (!tables.data?.length) {
    return <PropertyGroup title="写入这一版的载流量表">
      <p className="m-0 text-sm text-ink">{tables.isPending ? '正在读取…' : '本版没有已写入的载流量表。'}</p>
    </PropertyGroup>;
  }
  return <Disclosure title="已写入的载流量表" aside={<Badge variant="secondary">{tables.data.length} 份</Badge>}>
    {tables.data.map(table => {
      const tier = table.rows.find(row => row.tier_label)?.tier_label;
      return <Disclosure key={table.id} title={table.title}
        aside={<span className="text-sm font-normal text-ink-2 tabular-nums">{shortTime(table.created)}</span>}>
        <DataTable columns={tableColumns} rows={table.rows} rowKey={row => row.id} />
        <p className="m-0 flex flex-wrap items-center gap-2 px-4 py-3 text-sm text-ink">
          {table.by}写入{tier && <Badge variant="outline">{tier}</Badge>}
        </p>
      </Disclosure>;
    })}
  </Disclosure>;
}

function ScreenEvidence({ view }: { view: SpecView }) {
  const saved = view.events.find(event => event.action === 'screen_r20_recorded' && event.object_id === view.version.id)?.detail;
  const value = saved?.r20_ohm_km;
  const source = saved?.source;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || typeof source !== 'string' || !source) return null;
  return <PropertyGroup title="铜屏蔽纵向直流电阻" aside={<Badge variant="outline">20 °C</Badge>}>
    <p className="m-0 text-sm font-medium tabular-nums">{value} Ω/km</p>
    <p className="m-0 break-words text-xs text-ink-2">来源：{source}</p>
  </PropertyGroup>;
}

export function RatingTab({ view, onCompute, busy, onWorkbench, onRecordScreen }: { view: SpecView; onCompute: (() => void) | null; busy: boolean; onWorkbench: (() => void) | undefined; onRecordScreen?: () => void }) {
  if (view.rating_restriction) return <><ScreenEvidence view={view} /><PropertyGroup title="此版本暂不支持载流量" aside={<Badge variant="outline">结构草稿</Badge>}>
    <p className="m-0 text-sm text-ink">{view.rating_restriction}</p>
    {onRecordScreen && <Button variant="outline" size="sm" className="mt-2 self-start" onClick={onRecordScreen}>录入屏蔽 R20</Button>}
  </PropertyGroup></>;
  return <>
    <ScreenEvidence view={view} />
    <PropertyGroup title="按敷设条件细算" aside={<Button variant="outline" size="sm" disabled={!onWorkbench} onClick={onWorkbench}><Icon name="calc/ampacity" data-icon="inline-start" />算载流量</Button>}>
      <p className="m-0 text-sm text-ink">{onWorkbench ? '在工作台按实际敷设与环境条件校核。' : '请回到最新版再进入工程校核。'}</p>
    </PropertyGroup>
    <ResultGate result={view.results.rating} name="基准载流量" onCompute={onCompute} busy={busy}><Reference view={view} /></ResultGate>
    <Saved view={view} />
  </>;
}
