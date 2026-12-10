// The runs besides the rating of one set of conditions: a sweep of one condition and the choice of a section for a target
// current. A form asks for one; the run is saved as a record and opened at its address, where this view shows it.
import { useState } from 'react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { fieldModel, fieldNotice, savedConductorTemperatures } from '@/canvas/field-model';
import { buildScene } from '@/canvas/scene';
import { SectionCanvas } from '@/canvas/section-canvas';
import { SweepCurve } from '@/canvas/sweep-curve';
import { Icon } from '@/kit/icon';
import { TierMark, VerdictMark, type Tier } from '@/kit/marks';
import { Metric } from '@/kit/metric';
import { DataTable } from '@/kit/workbench/data-table';
import { Panel } from '@/kit/workbench/page';
import { api } from '@/state/api';
import { compact, fixed, KIND_NAMES } from '@shared/format';
import { TEMPERATURE_FIELD, type Candidate, type DomainDocument, type ProjectView, type RunHeader, type RunRecord } from '@shared/types';
import { messageOf } from './edit';
import { FormDialog, NumberField, parseNumber, textOf } from './fields';
import { EmptyState } from '@/kit/workbench/premise';

/** Why points or candidates could not be computed, in the host's words, each once. */
const reasonsOf = (messages: (string | undefined)[]): string[] => [...new Set(messages.filter((message): message is string => Boolean(message)))];

/** The reasons as text that can be read and tabbed to, not only hovered. */
function Reasons({ list }: { list: string[] }) {
  return list.length > 0 ? <ul className="m-0 flex list-none flex-col gap-2 border-t border-line px-4 py-3">
    {list.map(reason => <li key={reason} className="flex items-start gap-2 text-sm text-attention-ink"><Icon name="status/warning" className="mt-1" />{reason}</li>)}
  </ul> : null;
}

// ---- The forms ----

type SweepVariable = 'soil_thermal_resistivity' | 'ambient_temperature_c' | 'depth_m' | 'spacing_m' | 'current_a';

/**
 * What can be swept, in the host's words and units. The range the form starts with is only a starting point to edit: soil
 * resistivity over the span soils have, the others around the value now, with a number of points that makes round steps.
 */
const SWEEPS: { key: SweepVariable; label: string; unit: string; points: number; now: (view: ProjectView) => number | null; range: (now: number) => [number, number] }[] = [
  { key: 'soil_thermal_resistivity', label: '土壤热阻率', unit: 'K·m/W', points: 6, now: view => view.parts.conditions.soil_thermal_resistivity, range: () => [0.5, 3] },
  { key: 'ambient_temperature_c', label: '环境温度', unit: '°C', points: 7, now: view => view.parts.conditions.ambient_temperature_c, range: now => [now - 15, now + 15] },
  { key: 'depth_m', label: '中心埋深', unit: 'm', points: 7, now: view => view.parts.installation.depth_m, range: now => [Math.max(0.5, now - 0.7), Math.max(0.5, now - 0.7) + 1.5] },
  // Only a laying with a spacing of its own can have it swept.
  { key: 'spacing_m', label: '中心距', unit: 'm', points: 5, now: view => (view.preview?.layout.spacing === null || view.preview?.layout.spacing === undefined ? null : view.parts.installation.spacing_m ?? view.preview.layout.spacing), range: now => [now, now * 3] },
  { key: 'current_a', label: '负荷电流', unit: 'A', points: 5, now: view => view.parts.conditions.currents_a[0] ?? null, range: now => [now / 2, now * 1.5] },
];
const round = (value: number) => Number(value.toPrecision(3));

export function SweepDialog({ view, onClose, onDone }: { view: ProjectView; onClose: () => void; onDone: (record: RunRecord) => void | Promise<void> }) {
  const options = SWEEPS.filter(option => option.now(view) !== null);
  const [variable, setVariable] = useState<SweepVariable>(options[0].key);
  const start = (key: SweepVariable): [string, string] => {
    const option = SWEEPS.find(item => item.key === key)!;
    const [from, to] = option.range(option.now(view) as number);
    return [textOf(round(from)), textOf(round(to))];
  };
  const [from, setFrom] = useState(start(variable)[0]);
  const [to, setTo] = useState(start(variable)[1]);
  const [count, setCount] = useState(String(options[0].points));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const option = SWEEPS.find(item => item.key === variable)!;

  const values = (): number[] | string => {
    const [a, b, n] = [parseNumber(from), parseNumber(to), parseNumber(count)];
    if (a === null || b === null || !Number.isFinite(a) || !Number.isFinite(b)) return '起点和终点要填数字。';
    if (a === b) return '起点和终点不能相同。';
    if (n === null || !Number.isInteger(n) || n < 2 || n > 50) return '点数要填 2 到 50 之间的整数。';
    if (variable !== 'ambient_temperature_c' && variable !== 'current_a' && (a <= 0 || b <= 0)) return `${option.label}要大于 0。`;
    if (variable === 'current_a' && (a < 0 || b < 0)) return '负荷电流不能小于 0。';
    return Array.from({ length: n }, (_, index) => Number((a + ((b - a) * index) / (n - 1)).toPrecision(10)));
  };
  const planned = values();
  const submit = async () => {
    if (typeof planned === 'string') return setError(planned);
    setBusy(true);
    setError(null);
    try {
      await onDone(await api.op<RunRecord>('run.sweep', { project: view.meta.id, variable, values: planned }));
    } catch (failure) {
      setError(messageOf(failure));
      setBusy(false);
    }
  };
  return <FormDialog title="扫一个条件" description="只改变一个量，逐点算允许电流，存成一条运行记录；工程里的条件不变。" wide applyLabel="运行扫描" busy={busy} error={error} onClose={onClose} onSubmit={() => void submit()}>
    <ToggleGroup aria-label="扫哪个条件" className="flex-wrap" value={[variable]} onValueChange={next => {
      const key = next[0] as SweepVariable | undefined;
      if (!key) return;
      setVariable(key);
      const [low, high] = start(key);
      setFrom(low);
      setTo(high);
      setCount(String(SWEEPS.find(item => item.key === key)!.points));
    }}>
      {options.map(item => <ToggleGroupItem key={item.key} value={item.key}>{item.label}</ToggleGroupItem>)}
    </ToggleGroup>
    <div className="grid grid-cols-3 gap-4">
      <NumberField autoFocus label="起点" unit={option.unit} value={from} onChange={setFrom} />
      <NumberField label="终点" unit={option.unit} value={to} onChange={setTo} />
      <NumberField label="点数" value={count} onChange={setCount} />
    </div>
    <p className="m-0 text-sm text-ink-2">
      {typeof planned === 'string' ? planned : `共 ${planned.length} 点：${planned.slice(0, 6).map(value => compact(value)).join('、')}${planned.length > 6 ? ' …' : ''} ${option.unit}`}
    </p>
  </FormDialog>;
}

export function SelectionDialog({ view, onClose, onDone }: { view: ProjectView; onClose: () => void; onDone: (record: RunRecord) => void | Promise<void> }) {
  const [target, setTarget] = useState(textOf(view.parts.conditions.currents_a[0]));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    const value = parseNumber(target);
    if (value === null || !Number.isFinite(value) || value <= 0) return setError('目标电流要填大于 0 的数。');
    setBusy(true);
    setError(null);
    try {
      await onDone(await api.op<RunRecord>('run.select', { project: view.meta.id, target_current_a: value }));
    } catch (failure) {
      setError(messageOf(failure));
      setBusy(false);
    }
  };
  return <FormDialog title="按目标电流选截面" description="在现在的敷设和工况下，把同一系列的型号逐个算允许电流，选出带得动目标电流的最小截面，存成一条运行记录。"
    applyLabel="运行选型" busy={busy} error={error} onClose={onClose} onSubmit={() => void submit()}>
    <NumberField autoFocus label="目标电流" unit="A" value={target} onChange={setTarget} />
  </FormDialog>;
}

// ---- The records ----

const when = (iso: string) => new Date(iso).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });

/** Every record of the project, newest first: one is opened by choosing it. */
export function RunsDialog({ runs, shown, current, onOpen, onClose }: { runs: RunHeader[]; shown?: string; current: string; onOpen: (run: string) => void; onClose: () => void }) {
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="max-w-3xl">
      <DialogHeader>
        <DialogTitle>运行记录</DialogTitle>
        <DialogDescription>每次运行都存成一条不可改的记录。选一条，按它当时的条件和结果来看。</DialogDescription>
      </DialogHeader>
      <div className="flex max-h-96 min-h-0 flex-col overflow-hidden rounded-field border border-line">
        <DataTable rowKey={run => run.id} rows={runs} selected={shown} onSelect={run => onOpen(run.id)} columns={[
          { key: 'sequence', header: '序号', width: 'w-16', cell: run => `#${run.sequence}` },
          { key: 'kind', header: '类型', width: 'w-20', cell: run => KIND_NAMES[run.kind] ?? run.kind },
          { key: 'title', header: '结果', cell: run => <span className="font-medium">{run.title.includes(' · ') ? run.title.slice(run.title.indexOf(' · ') + 3) : run.title}</span> },
          { key: 'inputs', header: '条件', width: 'w-28', cell: run => (run.inputs_sha256 === current ? <span className="text-ink-2">与现在相同</span> : <Badge variant="attention">条件已改</Badge>) },
          { key: 'tier', header: '分档', width: 'w-24', cell: run => (run.tier ? <TierMark tier={run.tier as Tier} /> : <span className="text-ink-2">—</span>) },
          { key: 'created', header: '时间', width: 'w-28', cell: run => when(run.created) },
          { key: 'by', header: '发起', width: 'w-20', cell: run => (run.by === 'agent' ? 'Agent' : '工程师') },
        ]} />
      </div>
    </DialogContent>
  </Dialog>;
}

export function SweepView({ record }: { record: RunRecord }) {
  const sweep = record.sweep as NonNullable<RunRecord['sweep']>;
  const [active, setActive] = useState(0);
  const [display, setDisplay] = useState<'curve' | 'field'>('curve');
  const loads = record.inputs.conditions.currents_a;
  // The saved load is drawn against the curve when the sweep leaves it alone and every circuit carries the same.
  const load = sweep.variable !== 'current_a' && loads.every(value => value === loads[0]) ? loads[0] : undefined;
  const rows = sweep.points.map((point, index) => ({ ...point, index }));
  const reasons = reasonsOf(sweep.points.map(point => point.error?.message ?? point.operating_error?.message));
  const computed = sweep.points.some(point => typeof point.ampacity_a === 'number');
  const shown = rows[active];
  const caseResults = new Map(record.result.cases.map(result => [result.case_id, result]));
  const saved = shown && caseResults.get(shown.case_id);
  const document = (shown && record.request.cases.find(item => item.case_id === shown.case_id)?.input) as DomainDocument | undefined;
  const ready = display === 'field' && saved?.status === 'succeeded' && !shown?.error;
  const field = ready ? fieldModel(record, shown?.case_id, document ?? null) : null;
  const temperatures = ready && document && !shown?.operating_error ? savedConductorTemperatures(saved, document) : [];
  const scene = ready && document?.sections?.[0] && document.cable_types?.[0] ? buildScene(document, temperatures, undefined) : null;
  const title = shown ? `${sweep.label} ${compact(shown.value)} ${sweep.unit}` : '未选工况';
  const visualTitle = field ? '土壤温度场' : temperatures.length ? '导体温度断面' : '敷设断面';
  return <div className="flex min-h-0 flex-1 flex-col overflow-auto lg:flex-row lg:overflow-hidden">
    <Panel title={display === 'curve' ? `${sweep.label}变化时的允许电流` : `${visualTitle} · ${title}`} className="min-h-96 min-w-0 flex-1 lg:min-h-0"
      bodyClassName="relative flex flex-col bg-canvas" tools={<ToggleGroup aria-label="工况结果视图" value={[display]} onValueChange={next => {
        if (next[0] === 'curve' || next[0] === 'field') setDisplay(next[0]);
      }}>
        <ToggleGroupItem value="curve">载流量曲线</ToggleGroupItem>
        <ToggleGroupItem value="field">断面与温度</ToggleGroupItem>
      </ToggleGroup>}>
      {display === 'field'
        ? scene
          ? <SectionCanvas scene={scene} field={field} result={temperatures.length > 0} edit={null}
              notice={!field ? shown?.operating_error?.message ?? fieldNotice(saved) : null}
              status={field
                ? <><span>保存负荷 · IEC 解析土壤温度场（非有限元）</span><span>网格最高 {fixed(field.hottest)} °C</span></>
                : <span>{temperatures.length ? '保存负荷 · 仅显示导体温度' : '未取得保存负荷温度 · 仅几何'}</span>} />
          : <EmptyState icon="status/warning" title="该工况没有可绘制的已保存结果"
              description={shown?.error?.message ?? saved?.error?.message ?? '记录中没有与该工况匹配的计算断面。'} />
        : <>
          {!computed && <EmptyState icon="status/warning" title="没有一个点算得出" description={reasons[0] ?? '方法没有给出结果。'} />}
          <SweepCurve points={sweep.points.map(point => ({ value: point.value, ampacity: point.ampacity_a ?? null }))} xLabel={`${sweep.label} ${sweep.unit}`} load={load} active={active} />
        </>}
    </Panel>
    <Panel title={`${sweep.points.length} 个工况 · 选一行查看`} className="w-full flex-none border-t border-line lg:w-112 lg:border-t-0 lg:border-l">
      <DataTable rowKey={row => row.case_id} rows={rows} selected={shown?.case_id} onSelect={row => setActive(row.index)} columns={[
        { key: 'value', header: sweep.label, unit: sweep.unit, numeric: true, width: 'w-32', cell: row => compact(row.value) },
        { key: 'ampacity', header: '允许电流', unit: 'A', numeric: true, width: 'w-28', cell: row => <span className="font-medium">{fixed(row.ampacity_a)}</span> },
        { key: 'hottest', header: '最热导体', unit: '°C', numeric: true, width: 'w-28', cell: row => (row.operating_error ? '无稳态解' : fixed(row.hottest_conductor_c)) },
        { key: 'note', header: '温度场 / 状态', cell: row => {
          const message = row.error?.message ?? row.operating_error?.message;
          if (message) return <span title={message} className="inline-flex items-center gap-1 text-attention-ink"><Icon name="status/warning" />{row.error ? '算不出' : '无稳态解'}</span>;
          const available = Boolean(caseResults.get(row.case_id)?.artifacts[TEMPERATURE_FIELD]);
          return <span className="flex flex-wrap items-center gap-1">{available ? '有土壤场图' : typeof row.hottest_conductor_c === 'number' && Number.isFinite(row.hottest_conductor_c) ? '有导体温度' : '无温度结果'}
            {row.within_limit === false && <span title="保存负荷超温限" className="inline-flex items-center gap-1 text-attention-ink"><Icon name="status/warning" />超温限</span>}
          </span>;
        } },
      ]} />
      <Reasons list={reasons} />
    </Panel>
  </div>;
}

const finite = (value: number | undefined | null): value is number => typeof value === 'number' && Number.isFinite(value);

/** The solver saved the difference in A. The percentage is a presentation ratio to this run's target, not its limit. */
function targetMargin(candidate: Candidate, target: number) {
  if (candidate.error || (candidate.status !== undefined && candidate.status !== 'succeeded')
      || !finite(candidate.ampacity_a) || !finite(candidate.margin_a)) return null;
  const proportion = target > 0 && Number.isFinite(target) ? 100 * (candidate.margin_a / target) : NaN;
  return { amperes: candidate.margin_a, percent: Number.isFinite(proportion) ? proportion : null };
}

function signed(value: number | null) {
  if (value === null) return '—';
  return value === 0 ? '0.0' : (value > 0 ? '+' : '−') + fixed(Math.abs(value));
}

export function SelectionView({ record, cable, adopting, onAdopt }: { record: RunRecord; cable: string; adopting: boolean; onAdopt: (model: string) => void }) {
  const selection = record.selection as NonNullable<RunRecord['selection']>;
  const target = selection.target_current_a;
  const chosen = selection.candidates.find(candidate => candidate.model_id === selection.chosen);
  const margin = chosen ? targetMargin(chosen, target) : null;
  return <Panel title={`按 ${compact(target)} A 选截面`} className="min-w-0 flex-1"
    tools={chosen && chosen.model_id !== cable ? <Button variant="outline" size="sm" disabled={adopting} onClick={() => onAdopt(chosen.model_id)}><Icon name="action/replace" data-icon="inline-start" />改用这个型号</Button> : undefined}>
    <section aria-label="保存的选型结论" className="flex flex-col gap-3 border-b border-line px-6 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="m-0 text-h2 text-ink">{chosen ? `选中 ${chosen.name}` : '没有满足目标电流的型号'}</h2>
        <Badge variant="outline" className="tabular-nums">运行 #{record.sequence} · 保存工况</Badge>
      </div>
      {chosen && <div className="grid grid-cols-3 gap-4">
        <Metric size="md" label="允许电流" value={fixed(chosen.ampacity_a)} unit="A" detail={chosen.basis_name} />
        <Metric size="md" label="电流余量" value={signed(margin?.amperes ?? null)} unit={margin ? 'A' : undefined}
          tone={margin && margin.amperes < 0 ? 'error' : undefined} />
        <Metric size="md" label="相对目标的余量" value={signed(margin?.percent ?? null)} unit={finite(margin?.percent) ? '%' : undefined}
          tone={margin && margin.amperes < 0 ? 'error' : undefined} />
      </div>}
      <p className="m-0 text-sm text-ink-2">{chosen ? selection.rule : selection.reason ?? selection.rule}</p>
      {chosen?.at_target_error && <Alert variant="destructive">
        <Icon name="status/warning" /><AlertTitle>目标电流下的稳态温度未取得</AlertTitle>
        <AlertDescription>{chosen.at_target_error.message}</AlertDescription>
      </Alert>}
    </section>
    <p className="m-0 border-b border-line bg-subtle px-6 py-2 text-sm text-ink-2">
      余量率 =（允许电流 − 目标电流）÷ 目标电流 × 100%。数据来自该次运行，不代表当前输入或厂家保证值。
    </p>
    <DataTable rowKey={candidate => candidate.case_id} rows={selection.candidates} selected={chosen?.case_id} columns={[
      { key: 'name', header: '型号', cell: candidate => <span className="flex items-center gap-2 font-medium">{candidate.name}{candidate.model_id === selection.chosen && <Badge variant="selected">选中</Badge>}</span> },
      { key: 'area', header: '截面', unit: 'mm²', numeric: true, width: 'w-24', cell: candidate => compact(candidate.area_mm2) },
      { key: 'ampacity', header: '允许电流', unit: 'A', numeric: true, width: 'w-28', cell: candidate => <span className="font-medium">{fixed(candidate.error ? null : candidate.ampacity_a)}</span> },
      { key: 'margin', header: '余量', unit: 'A', numeric: true, width: 'w-24', cell: candidate => signed(targetMargin(candidate, target)?.amperes ?? null) },
      { key: 'marginPercent', header: '余量率', unit: '%', numeric: true, width: 'w-24', cell: candidate => signed(targetMargin(candidate, target)?.percent ?? null) },
      { key: 'target', header: '目标电流下最高导体温度', unit: '°C', numeric: true, width: 'w-52', cell: candidate =>
        candidate.at_target_error ? <span title={candidate.at_target_error.message}>未取得</span> : fixed(candidate.conductor_at_target_c) },
      { key: 'verdict', header: '电流达标', width: 'w-28', cell: candidate => (candidate.error || typeof candidate.meets_target !== 'boolean'
        ? <span title={candidate.error?.message}><VerdictMark verdict="missing" /></span>
        : <VerdictMark verdict={candidate.meets_target ? 'passed' : 'failed'} />) },
    ]} />
    <Reasons list={reasonsOf(selection.candidates.flatMap(candidate => [candidate.error?.message, candidate.at_target_error?.message]))} />
  </Panel>;
}
