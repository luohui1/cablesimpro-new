import { useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { reportFailure } from '@/components/notice';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { PageHeader } from '@/kit/workbench/page';
import { EmptyState } from '@/kit/workbench/premise';
import { Icon } from '@/kit/icon';
import { ApiError, api } from '@/state/api';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { parseFemRatingImport, readFemRatingFile } from '@shared/fem-rating-import';
import { downloadEmergencyReport, secondsText, type EmergencyCurvePoint, type EmergencyRatingRecord } from '@shared/rating-print-report';
import { RatingFrame } from './frame';

type ResponsePoint = { time_s: string; rise_k: string };
const numeric = (value: string) => value.trim() === '' ? null : Number(value);
const dateText = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
};
function sameEmergencyThermalReference(a: EmergencyRatingRecord, b: EmergencyRatingRecord) {
  return a.input.circuit_id === b.input.circuit_id
    && a.input.reference_current_a === b.input.reference_current_a
    && a.input.initial_current_a === b.input.initial_current_a
    && a.input.initial_to_reference_resistance_ratio === b.input.initial_to_reference_resistance_ratio
    && a.input.steady_joule_rise_k === b.input.steady_joule_rise_k
    && JSON.stringify(a.input.rated_response) === JSON.stringify(b.input.rated_response)
    && a.input.response_source === b.input.response_source
    && a.input.source === b.input.source
    && a.run.plugin_version === b.run.plugin_version
    && a.run.method_version === b.run.method_version;
}

function NumberField({ id, label, unit, value, onChange, placeholder }: {
  id: string; label: string; unit: string; value: string; onChange: (value: string) => void; placeholder?: string;
}) {
  return <div className="grid gap-2">
    <Label htmlFor={id}>{label} <span className="font-normal text-ink-2">({unit})</span></Label>
    <Input id={id} type="number" inputMode="decimal" step="any" value={value}
      placeholder={placeholder ?? '请输入'} onChange={event => onChange(event.target.value)} />
  </div>;
}

function EmergencyCurve({ rows }: { rows: EmergencyCurvePoint[] }) {
  if (!rows.length) return null;
  const maxTime = Math.max(...rows.map(row => row.time_s), 1);
  const timeScale = maxTime >= 3600 ? 3600 : maxTime >= 120 ? 60 : 1;
  const timeUnit = timeScale === 3600 ? 'h' : timeScale === 60 ? 'min' : 's';
  const maxCurrent = Math.max(...rows.map(row => row.permissible_current_a), 1);
  const currentScale = maxCurrent >= 1000 ? 1000 : 1;
  const currentUnit = currentScale === 1000 ? 'kA' : 'A';
  const rawStep = maxCurrent / currentScale / 4;
  const decimal = 10 ** Math.floor(Math.log10(rawStep));
  const step = ([1, 2, 2.5, 5, 10].find(n => n * decimal >= rawStep) ?? 10) * decimal;
  const count = Math.ceil(maxCurrent / currentScale / step + .14);
  const x = (time: number) => 64 + time / maxTime * 514;
  const y = (current: number) => 182 - current / currentScale / (count * step) * 150;
  return <section className="grid gap-2 rounded-xl border border-line bg-surface p-3" aria-label="允许应急电流响应">
    <header className="flex flex-wrap items-start justify-between gap-2">
      <div><h3 className="m-0 text-sm font-semibold">允许应急电流</h3>
        <p className="m-0 mt-1 text-xs text-ink-2">给定持续时间下的允许电流</p></div>
      <span className="rounded-md bg-copper-fill px-2 py-1 text-xs font-medium text-copper-strong">{rows.length} 个响应节点</span>
    </header>
    <svg viewBox="0 0 620 232" role="img" aria-label="各已提供阶跃响应节点对应的允许应急电流" className="w-full text-ink-2">
      {Array.from({ length: count + 1 }, (_, i) => <g key={i}>
        <path d={`M64 ${y(i * step * currentScale)}H578`} stroke="currentColor" opacity={i === 0 ? '.45' : '.14'} />
        <text x="54" y={y(i * step * currentScale) + 4} textAnchor="end" fontSize="11" fill="currentColor">{Number((i * step).toFixed(4))}</text></g>)}
      {[0, .25, .5, .75, 1].map(fraction => <g key={fraction}>
        <path d={`M${x(maxTime * fraction)} 32V182`} stroke="currentColor" opacity=".10" />
        <text x={x(maxTime * fraction)} y="201" textAnchor="middle" fontSize="11" fill="currentColor">{Number((maxTime * fraction / timeScale).toFixed(2))}</text>
      </g>)}
      <text x="64" y="20" fontSize="11" fill="currentColor">允许电流 / {currentUnit}</text>
      <text x="578" y="221" textAnchor="end" fontSize="11" fill="currentColor">持续时间 / {timeUnit}</text>
      {rows.map(row => <g key={row.time_s} className="text-copper-strong">
        {rows.length <= 12 && <path d={`M${x(row.time_s)} ${y(row.permissible_current_a)}V182`} stroke="currentColor" opacity=".36" strokeDasharray="3 4" />}
        <circle cx={x(row.time_s)} cy={y(row.permissible_current_a)} r={rows.length > 24 ? '2.4' : '4.4'} fill="currentColor">
          <title>{secondsText(row.time_s)} · {row.permissible_current_a.toFixed(1)} A</title></circle>
        {rows.length <= 4 && <text x={x(row.time_s) + (row.time_s === maxTime ? -8 : 8)} y={y(row.permissible_current_a) - 8}
          textAnchor={row.time_s === maxTime ? 'end' : 'start'} fontSize="12" fill="currentColor">{(row.permissible_current_a / currentScale).toFixed(currentScale === 1 ? 1 : 2)} {currentUnit}</text>}
      </g>)}
    </svg>
    <p className="m-0 text-xs text-ink-2">每个标记都对应一个保存响应节点，不连线，不外推。</p>
  </section>;
}

function EmergencyStepResponseChart({ rows }: { rows: EmergencyRatingRecord['input']['rated_response'] }) {
  if (!rows.length) return null;
  const maxTime = Math.max(...rows.map(row => row.time_s), 1);
  const maxRise = Math.max(...rows.map(row => row.rise_k), 1e-9);
  const points = rows.map(row => ({
    x: 42 + (row.time_s / maxTime) * 536,
    y: 118 - (row.rise_k / maxRise) * 84,
  }));
  const path = points.map((point, index) => (index ? 'L' : 'M') + point.x.toFixed(1) + ' ' + point.y.toFixed(1)).join(' ');
  return <section className="grid gap-2">
    <div className="flex items-center justify-between gap-2">
      <h3 className="m-0 text-sm font-semibold">输入阶跃温升响应</h3>
      <span className="text-xs text-ink-2">来源曲线 · K / s</span>
    </div>
    <div className="rounded-lg border border-line bg-subtle/40 p-3">
      <svg viewBox="0 0 620 150" role="img" aria-label="输入额定阶跃响应温升随时间变化" className="h-36 w-full">
        <path d="M42 34 H578 M42 76 H578 M42 118 H578" stroke="currentColor" opacity=".12" fill="none" />
        {rows.length > 1 && <path d={path} stroke="currentColor" strokeWidth="2.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />}
        {points.map((point, index) => <g key={rows[index].time_s}>
          <circle cx={point.x} cy={point.y} r="4" fill="currentColor">
            <title>{secondsText(rows[index].time_s)} · {rows[index].rise_k.toFixed(2)} K</title>
          </circle>
        </g>)}
        <text x="42" y="143" fontSize="10" fill="currentColor" opacity=".65">0 s</text>
        <text x="578" y="143" fontSize="10" textAnchor="end" fill="currentColor" opacity=".65">{secondsText(maxTime)}</text>
        <text x="42" y="25" fontSize="10" fill="currentColor" opacity=".65">{maxRise.toFixed(2)} K</text>
      </svg>
      <p className="m-0 text-xs text-ink-2">只显示已提供响应节点；单节点参考算例不在节点之间插值，也不对未观测尾部外推。</p>
    </div>
  </section>;
}

function EmergencySummary({ record }: { record: EmergencyRatingRecord }) {
  const result = record.result, duration = result.duration;
  const headline = result.current_curve?.[0];
  const overload = record.input.overload_current_a;
  return <section className="grid min-w-0 gap-4">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div><h2 className="m-0 text-base font-semibold">应急电流校核结果</h2><p className="mt-1 text-sm text-ink-2">{record.input.circuit_id} · {dateText(record.created)}</p></div>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="attention">仅覆盖给定响应子集</Badge>
        <Button type="button" variant="outline" size="sm" onClick={() => downloadEmergencyReport(record)}>导出计算书</Button>
      </div>
    </div>
    <div className="rounded-xl border border-line bg-surface p-4">
      <div className="text-sm text-ink-2">首个已提供响应节点的允许应急电流</div>
      <div className="mt-1 text-4xl font-semibold tabular-nums">{headline?.permissible_current_a.toFixed(1) ?? '—'} <span className="text-lg font-normal text-ink-2">A</span></div>
      <div className="mt-2 text-sm text-ink-2">{headline ? secondsText(headline.time_s) : '历史记录未保存电流曲线'} · 参考电流 {record.input.reference_current_a.toFixed(1)} A · 额定温升 {headline?.rated_rise_k.toFixed(2) ?? '—'} K</div>
      {headline && typeof overload === 'number' && <div className="mt-2 text-sm text-ink-2">待校核 {overload.toFixed(1)} A · 首节点电流裕度 {(headline.permissible_current_a - overload).toFixed(1)} A</div>}
    </div>
    {duration && <div className="rounded-lg border border-line p-3">
      <h3 className="m-0 text-sm font-semibold">应急持续时间判断</h3>
      {duration.status === 'within_reference_continuous_rating'
        ? <p className="mt-2 mb-0 text-sm text-ink-2">待校核电流不超过参考连续额定电流；本子集不需要求取应急持续时间。</p>
        : duration.status === 'bracketed_by_supplied_response'
          ? <p className="mt-2 mb-0 text-sm text-ink-2">安全时间下界 {secondsText(duration.safe_duration_s ?? 0)}；按已提供节点线性插值的阈值估计为 {secondsText(duration.estimated_time_s ?? 0)}；括区 {duration.bracket_s ? duration.bracket_s.map(secondsText).join(' – ') : '—'}。插值时刻是估计，不是额外验证点。</p>
          : <p className="mt-2 mb-0 text-sm text-ink-2">在已提供响应范围内未达到阈值；只记录观察范围 {secondsText(duration.observed_duration_s ?? 0)}，不对响应尾部外推。</p>}
    </div>}
    <EmergencyStepResponseChart rows={record.input.rated_response} />
    <EmergencyCurve rows={result.current_curve ?? []} />
    <div className="overflow-x-auto rounded-lg border border-line">
      <Table className="w-full min-w-105 text-sm">
        <TableHeader className="bg-subtle/60 text-left text-xs text-ink-2"><TableRow><TableHead className="px-3 py-2">时间</TableHead><TableHead className="px-3 py-2">额定温升</TableHead><TableHead className="px-3 py-2">允许应急电流</TableHead>{typeof overload === 'number' && <><TableHead className="px-3 py-2">待校核电流</TableHead><TableHead className="px-3 py-2">电流裕度</TableHead></>}</TableRow></TableHeader>
        <TableBody>{(result.current_curve ?? []).map(row => <TableRow key={row.time_s} className="border-t border-line">
          <TableCell className="px-3 py-2 tabular-nums">{secondsText(row.time_s)}</TableCell>
          <TableCell className="px-3 py-2 tabular-nums">{row.rated_rise_k.toFixed(3)} K</TableCell>
          <TableCell className="px-3 py-2 font-semibold tabular-nums">{row.permissible_current_a.toFixed(2)} A</TableCell>
          {typeof overload === 'number' && <>
            <TableCell className="px-3 py-2 tabular-nums">{overload.toFixed(2)} A</TableCell>
            <TableCell className="px-3 py-2 font-semibold tabular-nums">{(row.permissible_current_a - overload).toFixed(2)} A</TableCell>
          </>}
        </TableRow>)}</TableBody>
      </Table>
    </div>
    <Collapsible className="rounded-lg border border-line p-3">
      <CollapsibleTrigger render={<Button variant="ghost" size="sm" />}>方法依据与适用限制</CollapsibleTrigger>
      <CollapsibleContent>
      <p className="mt-2 text-sm text-ink-2">插件 {record.run.plugin_version ?? '—'} · 方法 {record.run.method_version ?? '—'}</p>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-ink-2">{result.clauses.map(item => <li key={item}>{item}</li>)}</ul>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-ink-2">{result.limitations.map(item => <li key={item}>{item}</li>)}</ul>
      <p className="mt-3 text-xs font-medium text-ink-2">明确未覆盖</p>
      <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-ink-2">{result.not_covered.map(item => <li key={item}>{item}</li>)}</ul>
      <p className="mt-2 text-sm text-ink-2">阶跃响应来源：{record.input.response_source}；工况来源：{record.input.source}</p>
      <p className="mt-2 text-xs text-ink-2">工程批准状态：{result.engineering_approval ? '已批准' : '未批准；须由工程师独立复核'}</p>
    </CollapsibleContent>
    </Collapsible>
  </section>;
}

export function EmergencyRatingPage() {
  const navigate = useNavigate();
  const [circuitId, setCircuitId] = useState('');
  const [referenceCurrent, setReferenceCurrent] = useState('');
  const [initialCurrent, setInitialCurrent] = useState('');
  const [resistanceRatio, setResistanceRatio] = useState('');
  const [steadyRise, setSteadyRise] = useState('');
  const [overloadCurrent, setOverloadCurrent] = useState('');
  const [response, setResponse] = useState<ResponsePoint[]>([{ time_s: '', rise_k: '' }]);
  const [responseSource, setResponseSource] = useState('');
  const [source, setSource] = useState('');
  const [femArtifactText, setFemArtifactText] = useState('');
  const [record, setRecord] = useState<EmergencyRatingRecord | null>(null);
  const [selectedCompareIds, setSelectedCompareIds] = useState<string[]>([]);
  const history = useQuery({ queryKey: ['emergency-rating-runs'], queryFn: () => api.op<EmergencyRatingRecord[]>('emergency-rating.list', {}) });
  const comparisonRecords = useMemo(
    () => (history.data ?? []).filter(item => selectedCompareIds.includes(item.id)),
    [history.data, selectedCompareIds],
  );
  const comparisonComparable = comparisonRecords.length >= 2
    && comparisonRecords.slice(1).every(item => sameEmergencyThermalReference(comparisonRecords[0], item));
  const mutation = useMutation({
    mutationFn: () => {
      const reference = numeric(referenceCurrent), initial = numeric(initialCurrent);
      const ratio = numeric(resistanceRatio), rise = numeric(steadyRise), overload = numeric(overloadCurrent);
      if (!circuitId.trim() || reference === null || !Number.isFinite(reference) || reference <= 0
          || initial === null || !Number.isFinite(initial) || initial < 0
          || ratio === null || !Number.isFinite(ratio) || ratio <= 0 || ratio > 1
          || rise === null || !Number.isFinite(rise) || rise <= 0
          || !responseSource.trim() || !source.trim()) {
        throw new Error('请填写回路标识、参考电流、初始电流、电阻比、稳态焦耳温升和全部来源。');
      }
      if ((initial / reference) ** 2 * ratio >= 1) throw new Error('初始稳态必须低于参考温限，请检查初始电流和电阻比。');
      if (overloadCurrent.trim() && (overload === null || overload <= 0 || !Number.isFinite(overload))) {
        throw new Error('待校核应急电流必须为正有限值。');
      }
      const points = response.map(row => ({ time_s: numeric(row.time_s), rise_k: numeric(row.rise_k) }));
      if (!points.length || points.some(row => row.time_s === null || row.time_s <= 0 || row.rise_k === null || row.rise_k <= 0
          || !Number.isFinite(row.time_s) || !Number.isFinite(row.rise_k))) {
        throw new Error('每个阶跃响应节点都必须填写正的有限时间和温升。');
      }
      const rated = points as { time_s: number; rise_k: number }[];
      if (rated.some((row, index) => !Number.isFinite(row.time_s) || !Number.isFinite(row.rise_k)
          || (index > 0 && (row.time_s <= rated[index - 1].time_s || row.rise_k < rated[index - 1].rise_k))
          || row.rise_k > rise)) {
        throw new Error('阶跃响应时间必须严格递增、温升不得下降，且任何节点不得超过声明稳态焦耳温升。');
      }
      return api.op<EmergencyRatingRecord>('emergency-rating.run', {
        circuit_id: circuitId.trim(), reference_current_a: reference, initial_current_a: initial,
        initial_to_reference_resistance_ratio: ratio, steady_joule_rise_k: rise,
        rated_response: rated, ...(overloadCurrent.trim() ? { overload_current_a: overload } : {}),
        response_source: responseSource.trim(), source: source.trim(),
      });
    },
    onSuccess: async made => { setRecord(made); await history.refetch(); },
    onError: reportFailure,
  });
  const loadReferenceExample = () => {
    setRecord(null);
    setCircuitId('circuit/reference');
    setReferenceCurrent('1550');
    setInitialCurrent('1195.05');
    setResistanceRatio(String(11.625 / 12.612));
    setSteadyRise('53.7');
    setOverloadCurrent('2131');
    setResponse([{ time_s: '21600', rise_k: '18.1' }]);
    setResponseSource('IEC 60853-2 AMD1:2008 F.6.2 / corrected F.3 column 6, PDF page 11');
    setSource('IEC 60853-2 AMD1:2008 public amendment, printed page 9');
  };
  const importFemArtifact = () => {
    try {
      const value = parseFemRatingImport(femArtifactText, 'emergency');
      const steady = value.steady_joule_rise_k;
      const rated = value.rated_response;
      setRecord(null);
      setCircuitId(value.circuit_id as string);
      setReferenceCurrent(String(value.reference_current_a));
      setInitialCurrent(String(value.initial_current_a));
      setResistanceRatio(String(value.initial_to_reference_resistance_ratio));
      setSteadyRise(String(value.steady_joule_rise_k));
      setResponse(rated.map(point => ({ time_s: String(point.time_s), rise_k: String(point.rise_k) })));
      setOverloadCurrent(typeof value.overload_current_a === 'number' ? String(value.overload_current_a) : '');
      setResponseSource(value.response_source as string);
      setSource(value.source as string);
    } catch (error) {
      reportFailure(error instanceof Error ? error : new Error(String(error)));
    }
  };
  const addPoint = () => setResponse(rows => [...rows, { time_s: '', rise_k: '' }]);
  if (history.isPending) return <RatingFrame creating><EmptyState icon="status/pending" title="正在读取应急计算记录" description="读取本机保存的 IEC 60853 应急响应工件。" /></RatingFrame>;
  return <RatingFrame creating>
    <PageHeader trail={[{ label: '载流量工程', onClick: () => void navigate({ to: '/workbench', search: { list: true } }) }]}
      title="应急负荷校核" actions={<><Badge variant="attention">IEC 60853-2 · 给定响应子集</Badge><Button type="button" variant="outline" size="sm" onClick={() => void navigate({ to: '/periodic-rating' })}>周期负荷温升</Button></>} />
    <div className="min-h-0 flex-1 overflow-auto px-4 pb-8 sm:px-6">
      <div className="mx-auto grid w-full max-w-6xl gap-6 py-4 xl:grid-cols-2">
        <form className="grid min-w-0 content-start gap-5" onSubmit={event => { event.preventDefault(); mutation.mutate(); }}>
          <section className="grid gap-3 border-b border-line pb-5">
            <div>
              <h2 className="m-0 text-base font-semibold">导入 FEM 热响应工件</h2>
              <p className="mt-1 text-sm text-ink-2">将 cablesim.simulation 的 x-cablesim.emergency-input 工件粘贴到这里，自动载入有来源的阶跃响应和热状态；本页不会伪造或自动生成 FEM 数据。</p>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="emergency-fem-file">直接选择 FEM 导出的 JSON 文件</Label>
              <Input id="emergency-fem-file" type="file" accept=".json,application/json"
                onChange={event => {
                  const file = event.target.files?.[0];
                  if (file) void readFemRatingFile(file).then(setFemArtifactText).catch(error =>
                    reportFailure(error instanceof Error ? error : new Error(String(error))));
                }} />
            </div>
            <Textarea rows={4} value={femArtifactText} onChange={event => setFemArtifactText(event.target.value)}
              placeholder="也可以粘贴 x-cablesim.emergency-input JSON 工件或其 artifact 对象" />
            <div><Button type="button" variant="outline" size="sm" disabled={!femArtifactText.trim()} onClick={importFemArtifact}>导入 FEM 响应工件</Button></div>
          </section>
          <section className="grid gap-3 border-b border-line pb-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div><h2 className="m-0 text-base font-semibold">参考热响应</h2><p className="mt-1 text-sm text-ink-2">输入同一热对象、同一参考电流口径下有来源的额定阶跃响应。不会自动生成电缆或管内热网络。</p></div>
              <Button type="button" variant="outline" size="sm" onClick={loadReferenceExample}>载入 AMD1 附录 F.6.2 基准算例</Button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-2"><Label htmlFor="emergency-circuit">热对象 / 回路标识</Label><Input id="emergency-circuit" value={circuitId} onChange={event => setCircuitId(event.target.value)} placeholder="项目中的回路编号或热响应对象 ID" /></div>
              <NumberField id="emergency-reference" label="参考电流" unit="A" value={referenceCurrent} onChange={setReferenceCurrent} />
              <NumberField id="emergency-initial" label="应急前稳态电流" unit="A" value={initialCurrent} onChange={setInitialCurrent} />
              <NumberField id="emergency-resistance" label="初始 / 参考电阻比" unit="—" value={resistanceRatio} onChange={setResistanceRatio} />
              <NumberField id="emergency-rise" label="参考稳态焦耳温升" unit="K" value={steadyRise} onChange={setSteadyRise} />
              <NumberField id="emergency-overload" label="待校核应急电流（可选）" unit="A" value={overloadCurrent} onChange={setOverloadCurrent} />
            </div>
            <div className="flex items-center justify-between gap-2"><h3 className="m-0 text-sm font-semibold">额定阶跃响应节点</h3><Button type="button" variant="outline" size="sm" disabled={response.length >= 10000} onClick={addPoint}>添加节点</Button></div>
            {response.map((row, index) => <div key={index} className="flex items-end gap-2">
              <NumberField id={'emergency-time-' + index} label="时间" unit="s" value={row.time_s}
                onChange={value => setResponse(rows => rows.map((item, i) => i === index ? { ...item, time_s: value } : item))} />
              <NumberField id={'emergency-rise-' + index} label="温升" unit="K" value={row.rise_k}
                onChange={value => setResponse(rows => rows.map((item, i) => i === index ? { ...item, rise_k: value } : item))} />
              <Button type="button" variant="ghost" size="sm" disabled={response.length <= 1} onClick={() => setResponse(rows => rows.filter((_, i) => i !== index))}>移除</Button>
            </div>)}
            <div className="grid gap-2"><Label htmlFor="emergency-response-source">阶跃响应来源</Label><Input id="emergency-response-source" value={responseSource} onChange={event => setResponseSource(event.target.value)} placeholder="厂家暂态试验、已验证热模型或标准附录算例" /></div>
          </section>
          <section className="grid gap-3">
            <div><h2 className="m-0 text-base font-semibold">工况来源与计算</h2><p className="mt-1 text-sm text-ink-2">初始状态、电阻比、稳态温升和应急电流均须有来源；输入曲线以外不作时间外推。</p></div>
            <div className="grid gap-2"><Label htmlFor="emergency-source">工况及参数来源</Label><Input id="emergency-source" value={source} onChange={event => setSource(event.target.value)} placeholder="项目编号、材料温度模型、标准算例或试验报告" /></div>
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" disabled={mutation.isPending}>{mutation.isPending ? <><Icon name="status/pending" />正在计算</> : <><Icon name="run/run" />计算应急电流响应</>}</Button>
              <span className="text-xs text-ink-2">仅输出已提供响应节点上的结果；不自动批准过负荷。</span>
            </div>
          </section>
        </form>
        <aside className="grid min-w-0 content-start gap-5">
          {record ? <EmergencySummary record={record} /> : <div className="rounded-xl border border-line p-5">
            <h2 className="m-0 text-base font-semibold">方法边界</h2>
            <p className="mt-2 text-sm text-ink-2">IEC 60853-2 §8.1 / AMD1:2008 附录 F.6.2。按给定额定阶跃响应计算热独立回路应急电流；允许时长只在响应节点覆盖范围内给出安全下界与括区。</p>
            <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-ink-2">
              <li>不从电缆结构自动生成热网络或阶跃响应。</li>
              <li>不覆盖三回路组 §8.2、管内热路或完整 IEC 60853 应急推导。</li>
              <li>未观测响应尾部不外推，插值时间只作为估计。</li>
            </ul>
            <Badge variant="attention" className="mt-4">只有附录 F.6.2 参考子例有基准验证</Badge>
          </div>}
          <div className="grid gap-2">
            <div className="flex items-center justify-between"><h2 className="m-0 text-sm font-semibold">最近应急计算</h2><Button variant="ghost" size="sm" onClick={() => void history.refetch()}>刷新</Button></div>
            {(history.data ?? []).slice(0, 8).map(item => {
              const selected = selectedCompareIds.includes(item.id);
              return <div key={item.id} className="flex items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2">
                <Button type="button" onClick={() => setRecord(item)} className="flex min-w-0 flex-1 items-center justify-between gap-3 text-left">
                  <span className="min-w-0"><span className="block truncate text-sm font-medium">{item.input.circuit_id}</span><span className="block text-xs text-ink-2">{dateText(item.created)}</span></span>
                  <span className="shrink-0 text-sm font-semibold tabular-nums">{item.result.current_curve?.[0]?.permissible_current_a.toFixed(1) ?? '—'} A</span>
                </Button>
                <Button type="button" size="sm" variant={selected ? 'secondary' : 'ghost'}
                  disabled={!selected && selectedCompareIds.length >= 4}
                  onClick={() => setSelectedCompareIds(ids => selected ? ids.filter(id => id !== item.id) : [...ids, item.id])}>
                  {selected ? '已加入' : '对比'}
                </Button>
              </div>;
            })}
            {history.error && <p role="status" className="m-0 text-sm text-ink-2">{history.error instanceof ApiError && history.error.status === 404
              ? '当前本地服务不支持读取这类历史记录；请升级客户端。' : '历史记录暂不可用，请重试。'}</p>}
            {!history.error && !history.data?.length && <p className="m-0 text-sm text-ink-2">暂无保存的应急计算记录。</p>}
          </div>
          {comparisonRecords.length > 0 && <section className="grid gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="m-0 text-sm font-semibold">应急方案对比</h2>
              <div className="flex items-center gap-2">
                <Badge variant="secondary">{comparisonRecords.length}/4</Badge>
                <Button type="button" variant="ghost" size="sm" onClick={() => setSelectedCompareIds([])}>清空</Button>
              </div>
            </div>
            {comparisonRecords.length >= 2 && <Badge variant={comparisonComparable ? 'success' : 'attention'}>
              {comparisonComparable ? '同一额定阶跃响应，可比较应急电流' : '热响应/初始状态不同，不可直接排名'}
            </Badge>}
            <div className="overflow-x-auto rounded-lg border border-line">
              <Table className="w-full min-w-170 text-xs">
                <TableHeader className="bg-subtle/60 text-left text-ink-2"><TableRow>
                  <TableHead className="px-3 py-2">记录 / 回路</TableHead><TableHead className="px-3 py-2">待校核电流</TableHead>
                  <TableHead className="px-3 py-2">首个节点允许电流</TableHead><TableHead className="px-3 py-2">持续时间判断</TableHead>
                </TableRow></TableHeader>
                <TableBody>{comparisonRecords.map(item => {
                  const duration = item.result.duration;
                  const durationText = !item.input.overload_current_a || !duration ? '未计算'
                    : duration.status === 'within_reference_continuous_rating' ? '参考连续额定范围内'
                      : duration.status === 'bracketed_by_supplied_response'
                        ? `安全下界 ${secondsText(duration.safe_duration_s ?? 0)} · 估计 ${secondsText(duration.estimated_time_s ?? 0)}`
                        : `阈值未达到 · 已观测 ${secondsText(duration.observed_duration_s ?? 0)}`;
                  return <TableRow key={item.id} className="border-t border-line">
                    <TableCell className="px-3 py-2"><span className="block font-medium">{item.input.circuit_id}</span><span className="text-ink-2">{item.id.slice(0, 18)}</span></TableCell>
                    <TableCell className="px-3 py-2 tabular-nums">{item.input.overload_current_a?.toFixed(1) ?? '未输入'} A</TableCell>
                    <TableCell className="px-3 py-2 font-semibold tabular-nums">{item.result.current_curve?.[0]?.permissible_current_a.toFixed(1) ?? '—'} A</TableCell>
                    <TableCell className="px-3 py-2">{durationText}</TableCell>
                  </TableRow>;
                })}</TableBody>
              </Table>
            </div>
            <p className="m-0 text-xs text-ink-2">对比仅读取不可变记录。只有回路、参考电流、初始状态、阶跃响应来源和完整响应节点一致时，才适合比较不同应急电流；持续时间仅在各自输入响应覆盖范围内有效。</p>
          </section>}
        </aside>
      </div>
    </div>
  </RatingFrame>;
}
