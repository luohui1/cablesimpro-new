// 参数: what the saved structure gives (diameters, resistance, weight), what the electrical and short-circuit methods gave for
// it, what has not been calculated, and where the data came from. Values the method refused are listed as refused.
import { compact, fixed, STATE_NAMES } from '@shared/format';
import { resultValue, dateTime } from '@shared/products';
import type { ProductResult, SpecView, ValueRow } from '@shared/types';
import type { ReactNode } from 'react';
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Disclosure } from '@/kit/disclosure';
import { Icon } from '@/kit/icon';
import { PropertyGroup, PropertyList, type Property } from '@/kit/properties';
import { ResultGate } from './gate';
import { conditionLabel, conditionValue, ORIGIN_MARK, withoutHashes } from './model';

/** A three-core cable gives one row per core; equal values are shown once and say so. */
function grouped(result: ProductResult): { name: string; rows: ValueRow[] }[] {
  const groups = new Map<string, ValueRow[]>();
  for (const row of result.rows as ValueRow[]) {
    const name = (row.title ?? row.label ?? row.id).replace(/^芯 \d+ · /, '');
    groups.set(name, [...(groups.get(name) ?? []), row]);
  }
  return [...groups.entries()].map(([name, rows]) => ({ name, rows }));
}

/** A value a result could not give, and the method's own reason. */
interface Open { label: string; why: string; reason: string | null }

/** The values a result gave, and the ones it could not give. Cores that agree read once; cores that differ read one by one. */
function valueRows(result: ProductResult): { done: Property[]; open: Open[] } {
  const done: Property[] = [];
  const open: Open[] = [];
  for (const { name, rows } of grouped(result)) {
    const same = rows.every(item => item.value === rows[0].value && item.status === rows[0].status);
    for (const row of same ? [rows[0]] : rows) {
      const label = same ? name : (row.title ?? row.label ?? row.id);
      if (row.value === null) {
        open.push({ label, why: row.status === 'missing' ? '缺输入' : '未覆盖', reason: row.reason ?? null });
        continue;
      }
      const shown = resultValue({ ...row, value: Number(row.value.toPrecision(6)) });
      done.push({ label, value: compact(Number(shown.value), 4), unit: shown.unit === '1' ? '' : shown.unit });
    }
  }
  return { done, open };
}

/** Plot only the plugin's saved samples. Missing intervals deliberately break the line. */
function ShortCircuitTimeChart({ result }: { result: ProductResult }) {
  const curve = result.curve;
  if (!curve || curve.schema !== 'cablesim.short-circuit-curve/1' || curve.time_unit !== 's' || curve.current_unit !== 'A' ||
      curve.axis !== 'log' || curve.times_s.length < 2 || curve.times_s.some((t, i, all) => !Number.isFinite(t) || t <= 0 || (i > 0 && t <= all[i - 1]))) return null;
  const { times_s: times } = curve;
  const traces = new Map<string, { track: (typeof curve.series)[number]; values: (number | null)[]; titles: Set<string> }>();
  for (const track of curve.series) {
    if (track.values_a.length !== times.length || track.statuses.length !== times.length) continue;
    const values = track.values_a.map((value, i) => track.statuses[i] === 'available' && value !== null && Number.isFinite(value) && value > 0 ? value / 1000 : null);
    if (!values.some(value => value !== null)) continue;
    const title = track.title.replace(/^芯 \d+ · /, '');
    const role = track.row_id.split(':').at(-1);
    const key = JSON.stringify([role, values]);
    const existing = traces.get(key);
    if (existing) existing.titles.add(track.title);
    else traces.set(key, { track: { ...track, title }, values, titles: new Set([track.title]) });
  }
  const all = [...traces.values()];
  const max = Math.max(0, ...all.flatMap(trace => trace.values.filter((v): v is number => v !== null)));
  if (max <= 0) return null;
  const start = times[0], end = times[times.length - 1];
  const rawStep = max / 4, decimal = 10 ** Math.floor(Math.log10(rawStep));
  const step = ([1, 2, 2.5, 5, 10].find(n => n * decimal >= rawStep) ?? 10) * decimal;
  const count = Math.ceil(max / step + .12);
  const x = (t: number) => 64 + Math.log(t / start) / Math.log(end / start) * 514;
  const y = (ka: number) => 182 - ka / (count * step) * 150;
  const dash = (index: number) => ['none', '7 4', '2 3', '9 3 2 3'][index % 4];
  const lineTone = (index: number) => ['text-copper-strong', 'text-ink-2', 'text-attention-ink'][index % 3];
  const at = typeof curve.selected_time_s === 'number' ? times.indexOf(curve.selected_time_s) : -1;
  return <section className="mx-4 mb-4 grid gap-2 rounded-xl border border-line bg-surface p-3" aria-label="短路允许电流时间曲线">
    <header className="flex flex-wrap items-start justify-between gap-2">
      <div><h3 className="m-0 text-sm font-semibold">允许短路电流</h3>
        <p className="m-0 mt-1 text-xs text-ink-2">IEC 60949 · 保存的时间扫参</p></div>
      <span className="rounded-md bg-copper-fill px-2 py-1 text-xs font-medium text-copper-strong">{at >= 0 ? `选定 ${compact(times[at])} s` : '对数时间轴'}</span>
    </header>
    <svg viewBox="0 0 620 232" role="img" aria-label="允许短路电流 kA 与持续时间 s 的对数轴曲线" className="w-full text-ink-2">
      {Array.from({ length: count + 1 }, (_, i) => <g key={i}><path d={`M64 ${y(i * step)}H578`} stroke="currentColor" opacity={i === 0 ? '.45' : '.14'} />
        <text x="54" y={y(i * step) + 4} textAnchor="end" fill="currentColor" fontSize="11">{compact(i * step, 4)}</text></g>)}
      {[0.1, 0.2, 0.5, 1, 2, 5].filter(t => t >= start && t <= end).map(t => <g key={t}>
        <path d={`M${x(t)} 32V182`} stroke="currentColor" opacity=".10" />
        <text x={x(t)} y="201" textAnchor="middle" fill="currentColor" fontSize="11">{t}</text></g>)}
      <text x="64" y="20" fill="currentColor" fontSize="11">允许电流 / kA</text>
      <text x="578" y="221" textAnchor="end" fill="currentColor" fontSize="11">持续时间 / s（对数）</text>
      {at >= 0 && <path d={`M${x(times[at])} 32V182`} stroke="currentColor" opacity=".54" strokeDasharray="3 4" className="text-copper-strong" />}
      {all.map(({track, values}, series) => <g key={track.row_id} className={lineTone(series)}>
        <path d={values.map((value, i) => value === null ? '' : `${i > 0 && values[i - 1] !== null ? 'L' : 'M'}${x(times[i])} ${y(value)}`).join(' ')}
          fill="none" stroke="currentColor" strokeWidth="2.4" strokeDasharray={dash(series)} />
        {values.map((value, i) => value === null || (values[i - 1] !== null && values[i + 1] !== null && i !== at) ? null : <circle key={times[i]} cx={x(times[i])} cy={y(value)} r={i === at ? 3.7 : 1.7} fill="currentColor">
          <title>{track.title}：{compact(value, 4)} kA · {compact(times[i], 4)} s</title>
        </circle>)}
      </g>)}
    </svg>
    <ul className="m-0 grid list-none gap-2 p-0 text-xs text-ink-2">{all.map(({track,titles,values}, index) => <li key={track.row_id} className="flex flex-wrap items-center gap-1">
      <svg width="21" height="8" aria-hidden="true" className={lineTone(index)}><path d="M0 4H21" stroke="currentColor" strokeWidth="2" strokeDasharray={dash(index)} /></svg>
      <span>{titles.size > 1 ? `${track.title}（${titles.size} 芯相同）` : [...titles][0]}</span>
      {at >= 0 && values[at] !== null && <strong className="ml-auto tabular-nums text-ink">{compact(values[at], 4)} kA</strong>}
    </li>)}</ul>
    <p className="m-0 border-t border-line pt-2 text-xs text-ink-2">节点由插件逐点计算，缺输入或未覆盖不连线，不外推。</p>
  </section>;
}

/** Show saved IEC 60949 capacity points on a common scale, never a time curve inferred from one duration. */
function ShortCircuitChart({ result }: { result: ProductResult }) {
  const points = (result.rows as ValueRow[] ?? []).flatMap(row => {
    if (row.status !== 'available' || row.unit !== 'A' || row.value === null || !Number.isFinite(row.value) ||
        row.value <= 0 || !/-(?:non)?adiabatic$/.test(row.id)) return [];
    const roles: Record<string, string> = { conductor: '导体', metallic_screen: '金属屏蔽', metallic_sheath: '金属护套', armour: '铠装' };
    const role = roles[row.id.split(':').at(-1)?.replace(/-(?:non)?adiabatic$/, '') ?? ''];
    const identity = row.id.split(':')[0];
    const core = /^core\/(\d+)$/.exec(identity)?.[1];
    const mode = row.id.endsWith('-nonadiabatic') ? '非绝热' : '绝热';
    const name = role ? `${core ? `芯 ${core} · ` : ''}${role} · ${mode}` : (row.title ?? row.label ?? row.id);
    return [{ id: row.id, name, availableKa: row.value / 1000 }];
  });
  if (!points.length) return null;
  const maximumKa = Math.max(...points.map(point => point.availableKa));
  const values = !Array.isArray(result.conditions) ? result.conditions?.values : undefined;
  const duration = values?.duration_s;
  return <section aria-label="短路容量对比图" className="mx-4 mb-4 grid gap-3 rounded-lg border border-line bg-subtle/45 p-3">
    <div className="flex flex-wrap items-baseline justify-between gap-1">
      <h3 className="m-0 text-sm font-semibold">组件允许短路电流</h3>
      <span className="text-xs text-ink-2">IEC 60949{typeof duration === 'number' && Number.isFinite(duration) ? ` · 保存持续时间 ${compact(duration)} s` : ''} · kA</span>
    </div>
    <ul className="m-0 grid list-none gap-2 p-0">
      {points.map(point => <li key={point.id} className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs">
        <span>{point.name}</span>
        <strong className="tabular-nums">{compact(point.availableKa, 4)} kA</strong>
        <svg viewBox="0 0 100 5" preserveAspectRatio="none" aria-hidden="true" className="h-1.5 w-full overflow-hidden rounded-full bg-surface">
          <rect width={point.availableKa / maximumKa * 100} height="5" className="fill-ink-2" />
        </svg>
      </li>)}
    </ul>
    <p className="m-0 text-xs text-ink-2">此记录仅保存单一时刻，重算可查看时间曲线。柱长从零起；未覆盖、缺输入或未计算的组件不画柱，也不把分量相加。</p>
  </section>;
}

/** The conditions a result was calculated under and the method that gave it: kept shut, since the answer comes first. */
function Conditions({ results }: { results: (ProductResult | undefined)[] }) {
  const seen = new Set<string>();
  const rows: { label: string; value: string; source?: string }[] = [];
  for (const result of results) {
    const conditions = result?.current && !Array.isArray(result.conditions) ? result.conditions : null;
    for (const [key, value] of Object.entries(conditions?.values ?? {})) {
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push({ label: conditionLabel(key), value: conditionValue(key, value), source: conditions!.sources[key] });
    }
  }
  const method = results.find(result => result?.current && result.method);
  if (method?.method) {
    rows.push({ label: '方法版本', value: method.method.method_version });
    rows.push({ label: '计算时间', value: dateTime(method.created) });
    rows.push({ label: '计算人', value: method.by });
  }
  if (!rows.length) return null;
  return <Disclosure title="计算条件与方法">
    <dl className="m-0 grid grid-cols-label gap-x-3 gap-y-2 px-4 pb-4 text-sm">
      {rows.map(row => <div key={row.label} className="contents">
        <dt className="text-ink-2">{row.label}</dt>
        <dd className="m-0 text-ink">{row.value}{row.source && <span className="ml-2 text-ink-2">{row.source}</span>}</dd>
      </div>)}
    </dl>
  </Disclosure>;
}

export function ParamsTab({ view, onCompute, busy, structureDetails }: { view: SpecView; onCompute: (() => void) | null; busy: boolean; structureDetails?: ReactNode }) {
  const item = (key: string) => view.structure.find(entry => entry.key === key);
  // A value from the structure table is the usual case and says nothing; one the series states, the standard gives or an engineer
  // changed says so after its name.
  const named = (text: string, key: string): ReactNode => {
    const found = item(key);
    const tag = found && (found.revision || found.origin !== 'table') ? (found.revision ? ORIGIN_MARK.revised : ORIGIN_MARK[found.origin]) : null;
    return tag ? <>{text}<span className="ml-2 text-ink-2">{tag}</span></> : text;
  };
  const auxiliaryArea = item('auxiliary_area');
  const auxiliaryR20 = item('auxiliary_r20');
  const structure: Property[] = [
    { label: '外径', value: fixed(view.entry.summary.outer_diameter_m * 1000, 1), unit: 'mm' },
    { label: named(auxiliaryArea ? '主芯截面' : '导体截面', 'area'), value: compact(view.spec.area_mm2), unit: 'mm²' },
  ];
  if (auxiliaryArea) structure.push({ label: named('辅助芯截面', 'auxiliary_area'), value: compact(auxiliaryArea.value), unit: 'mm²' });
  const conductor = item('conductor_diameter');
  if (conductor) structure.push({ label: named(auxiliaryArea ? '主芯导体外径' : '导体外径', 'conductor_diameter'), value: compact(conductor.value), unit: 'mm' });
  if (view.entry.summary.r20_ohm_m != null) structure.push({ label: named(auxiliaryArea ? '主芯 R20（目录上限）' : '20 °C 直流电阻', 'r20'), value: compact(view.entry.summary.r20_ohm_m * 1000, 4), unit: 'Ω/km' });
  if (auxiliaryR20) structure.push({ label: named('辅助芯 R20（目录上限）', 'auxiliary_r20'), value: compact(auxiliaryR20.value, 4), unit: 'Ω/km' });
  const weight = item('weight');
  if (weight) structure.push({ label: named('重量', 'weight'), value: compact(weight.value, 6), unit: 'kg/km' });

  const electrical = view.results.electrical;
  const shortCircuit = view.results.short_circuit;
  const electricalRows = electrical?.current && !electrical.error ? valueRows(electrical) : null;
  const shortRows = shortCircuit?.current && !shortCircuit.error ? valueRows(shortCircuit) : null;
  const temperature = electrical?.current && !Array.isArray(electrical.conditions) ? electrical.conditions?.values.temperature_k : undefined;

  const source = withoutHashes(view.entry.source);
  const warnings = [...new Map(view.warnings.filter(issue => !source.includes(issue.message)).map(issue => [issue.message, issue])).values()];

  return <>
    <PropertyGroup title="结构与重量">
      <dl className="m-0 grid grid-cols-3 gap-3">
        {(auxiliaryArea ? structure.slice(0, 3) : [...structure.slice(0, 2), ...(weight ? structure.slice(-1) : [])]).map((metric, index) => <div key={index} className="min-w-0 rounded-lg bg-subtle px-3 py-2">
          <dt className="text-sm text-ink-2">{metric.label}</dt>
          <dd className="m-0 text-metric-sm text-ink tabular-nums">{metric.value} <span className="text-sm whitespace-nowrap text-ink-2">{metric.unit}</span></dd>
        </div>)}
      </dl>
    </PropertyGroup>
    <Disclosure title="完整结构参数" aside={<Badge variant="secondary">{structure.length} 项</Badge>}>
      <PropertyList className="px-4 pb-4" rows={structure} />
    </Disclosure>
    {view.derivation.locked_reference ? <div className="px-4 py-3">
      <Alert className="border-line">
        <Icon name="status/info" />
        <AlertTitle>{auxiliaryArea ? '目录尺寸与名义几何' : '仅作独立参考'}</AlertTitle>
        <AlertDescription>{auxiliaryArea ? '不假定接线和厂家绞合。本版不计算载流量或电气定额。' : '本版仅在工作台试算，不写入产品额定表。'}</AlertDescription>
      </Alert>
    </div> : <ResultGate result={electrical} name="电气参数" onCompute={onCompute} busy={busy}>
      <Disclosure title="每芯电气参数" aside={typeof temperature === 'number' ? <Badge variant="secondary">{conditionValue('temperature_k', temperature)}</Badge> : undefined}>
        <PropertyList className="px-4 pb-4" rows={electricalRows?.done ?? []} />
      </Disclosure>
    </ResultGate>}
    {structureDetails}
    {shortRows && shortCircuit && shortRows.done.length > 0 && <><ShortCircuitTimeChart result={shortCircuit} />{!shortCircuit.curve && <ShortCircuitChart result={shortCircuit} />}<Disclosure title="短路容量"><PropertyList className="px-4 pb-4" rows={shortRows.done} /></Disclosure></>}
    {!shortRows && electrical?.current && !electrical.error && <PropertyGroup title="短路容量">
      <p className="m-0 text-sm text-ink">{!shortCircuit ? '这一版还没有算短路容量。' : !shortCircuit.current ? '短路容量对不上现在的版本，需要重算。' : `短路容量没有算出来：${shortCircuit.error?.message ?? ''}`}</p>
    </PropertyGroup>}
    {((electricalRows?.open.length ?? 0) + (shortRows?.open.length ?? 0)) > 0 && <Disclosure title="缺输入与未覆盖项目"
      aside={<Badge variant="attention">{(electricalRows?.open.length ?? 0) + (shortRows?.open.length ?? 0)} 项</Badge>}>
      <ul className="m-0 flex list-none flex-col gap-3 px-4 pb-4">
        {[...(electricalRows?.open ?? []), ...(shortRows?.open ?? [])].map((item, index) => <li key={index} className="flex flex-col text-sm">
          <span className="flex items-baseline justify-between gap-3"><span className="text-ink">{item.label}</span><span className="shrink-0 text-ink-2">{item.why}</span></span>
          {item.reason && <span className="text-ink-2">{item.reason}</span>}
        </li>)}
      </ul>
    </Disclosure>}
    <Conditions results={[electrical, shortCircuit]} />
    <Disclosure title="来源与建模说明" aside={<span className="flex gap-2">{warnings.length > 0 && <Badge variant="attention">{warnings.length} 条提示</Badge>}<Badge variant="outline">{STATE_NAMES[view.series.origin] ?? view.series.origin}</Badge></span>}>
      <div className="space-y-3 px-4 pb-4 text-sm text-ink-2">
        {warnings.length > 0 && <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {warnings.map(issue => <li key={issue.code + issue.message} className="flex gap-2">
            <Icon name="status/warning" className="shrink-0 text-attention" />{issue.message}
          </li>)}
        </ul>}
        {!view.derivation.locked_reference && <p className="m-0">{view.derivation.note}</p>}
        <p className="m-0">{source}</p>
      </div>
    </Disclosure>
  </>;
}
