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
import { api } from '@/state/api';
import { RatingFrame } from './frame';

type ResponsePoint = { time_s: string; rise_k: string };
type EmergencyCurvePoint = { time_s: number; rated_rise_k: number; permissible_current_a: number };
type EmergencyDuration = {
  status: string;
  safe_duration_s?: number | null;
  estimated_time_s?: number | null;
  bracket_s?: [number, number] | null;
  observed_duration_s?: number | null;
};
type EmergencyRatingRecord = {
  schema: string; id: string; created: string;
  run: { plugin_version?: string; method_version?: string; manifest_sha256?: string };
  input: {
    circuit_id: string; scope: string; reference_current_a: number; initial_current_a: number;
    initial_to_reference_resistance_ratio: number; steady_joule_rise_k: number;
    rated_response: { time_s: number; rise_k: number }[];
    overload_current_a?: number | null; response_source: string; source: string;
  };
  result: {
    current_curve: EmergencyCurvePoint[]; duration?: EmergencyDuration | null;
    clauses: string[]; limitations: string[]; not_covered: string[]; engineering_approval: boolean;
  };
};

const numeric = (value: string) => value.trim() === '' ? null : Number(value);
const dateText = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
};
const secondsText = (value: number) => value >= 3600
  ? `${(value / 3600).toFixed(2)} h`
  : `${value.toFixed(1)} s`;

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
  return <div className="grid gap-1.5">
    <Label htmlFor={id}>{label} <span className="font-normal text-ink-2">({unit})</span></Label>
    <Input id={id} type="number" inputMode="decimal" step="any" value={value}
      placeholder={placeholder ?? '请输入'} onChange={event => onChange(event.target.value)} />
  </div>;
}

function EmergencyCurve({ rows }: { rows: EmergencyCurvePoint[] }) {
  if (!rows.length) return null;
  const maxTime = Math.max(...rows.map(row => row.time_s), 1);
  const minCurrent = Math.min(...rows.map(row => row.permissible_current_a));
  const maxCurrent = Math.max(...rows.map(row => row.permissible_current_a));
  const currentRange = Math.max(maxCurrent - minCurrent, 1e-6);
  const plotted = rows.map(row => ({
    ...row,
    x: 42 + (row.time_s / maxTime) * 536,
    y: 118 - ((row.permissible_current_a - minCurrent) / currentRange) * 84,
  }));
  return <section className="grid gap-2">
    <div className="flex items-center justify-between gap-2">
      <h3 className="m-0 text-sm font-semibold">允许应急电流响应</h3>
      <span className="text-xs text-ink-2">仅绘制已提供响应节点 · A / s</span>
    </div>
    <div className="rounded-lg border border-line bg-subtle/40 p-3">
      <svg viewBox="0 0 620 150" role="img" aria-label="各已提供阶跃响应节点对应的允许应急电流" className="h-36 w-full">
        <path d="M42 34 H578 M42 76 H578 M42 118 H578" stroke="currentColor" opacity=".12" fill="none" />
        {plotted.map(row => <g key={row.time_s}>
          <circle cx={row.x} cy={row.y} r="4.5" fill="currentColor">
            <title>{secondsText(row.time_s)} · {row.permissible_current_a.toFixed(1)} A</title>
          </circle>
        </g>)}
        <text x="42" y="143" fontSize="10" fill="currentColor" opacity=".65">0 s</text>
        <text x="578" y="143" fontSize="10" textAnchor="end" fill="currentColor" opacity=".65">{secondsText(maxTime)}</text>
        <text x="42" y="25" fontSize="10" fill="currentColor" opacity=".65">{maxCurrent.toFixed(1)} A</text>
        <text x="42" y="132" fontSize="10" fill="currentColor" opacity=".65">{minCurrent.toFixed(1)} A</text>
      </svg>
      {rows.length === 1 && <p className="m-0 text-xs text-ink-2">当前只有一个标准响应节点；图中不作节点间插值或响应尾部外推。</p>}
    </div>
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

function escapeHtml(value: unknown): string {
  const escaped: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value ?? '').replace(/[&<>"']/g, character => escaped[character] ?? character);
}

function downloadEmergencyReport(record: EmergencyRatingRecord) {
  const input = record.input, result = record.result;
  const hasOverload = typeof input.overload_current_a === 'number';
  const curveRows = result.current_curve.map(row =>
    `<tr><td>${secondsText(row.time_s)}</td><td>${row.rated_rise_k.toFixed(3)} K</td><td><strong>${row.permissible_current_a.toFixed(2)} A</strong></td>${hasOverload ? `<td>${input.overload_current_a!.toFixed(2)} A</td><td>${(row.permissible_current_a - input.overload_current_a!).toFixed(2)} A</td>` : ''}</tr>`).join('');
  const overloadHeaders = hasOverload ? '<th>待校核电流</th><th>该节点电流裕度</th>' : '';
  const responseRows = input.rated_response.map(row =>
    `<tr><td>${secondsText(row.time_s)}</td><td>${row.rise_k.toFixed(3)} K</td></tr>`).join('');
  const duration = result.duration ? JSON.stringify(result.duration, null, 2) : '未提供应急电流，未计算持续时间。';
  const limitations = result.limitations.map(item => `<li>${escapeHtml(item)}</li>`).join('');
  const notCovered = result.not_covered.map(item => `<li>${escapeHtml(item)}</li>`).join('');
  const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>IEC 60853 应急负荷校核 · ${escapeHtml(input.circuit_id)}</title>
<style>
:root{color-scheme:light;font-family:Arial,"Microsoft YaHei",sans-serif;color:#24343a;background:#f4f6f5}
body{margin:0;padding:32px}.sheet{max-width:980px;margin:auto;background:#fff;padding:42px 48px;box-shadow:0 8px 32px #18353b12}
h1{font-size:26px;margin:0 0 8px}h2{font-size:16px;margin:30px 0 10px;border-bottom:1px solid #dce5e1;padding-bottom:8px}
.muted{color:#66777a;font-size:12px}.notice{padding:12px 14px;background:#fff5df;border-left:4px solid #d79b39;margin:18px 0;font-size:13px}
table{width:100%;border-collapse:collapse;font-size:13px;margin:10px 0 18px}th,td{text-align:left;padding:9px 11px;border-bottom:1px solid #e8eeeb}th{font-weight:600;color:#53686b;background:#f7f9f8}
li{margin:7px 0;font-size:13px;line-height:1.55}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f6f8f7;padding:14px;font-size:11px;line-height:1.5}
button{border:0;background:#2d7f80;color:#fff;padding:10px 16px;border-radius:7px;cursor:pointer;margin-bottom:18px}
@media print{body{padding:0;background:#fff}.sheet{box-shadow:none;padding:12mm;max-width:none}button{display:none}h2{break-after:avoid}table,pre{break-inside:avoid}}
</style></head><body><main class="sheet">
<button onclick="window.print()">打印 / 另存为 PDF</button>
<h1>IEC 60853 应急负荷校核计算书</h1>
<p class="muted">IEC 60853-2 §8.1 / AMD1:2008 Annex F.6.2 已实现子集 · 记录：${escapeHtml(record.id)} · ${escapeHtml(record.created)}</p>
<div class="notice"><strong>适用边界：</strong>只对用户提供且有来源的额定阶跃响应计算热独立回路应急电流；不自动生成电缆热网络，不覆盖三回路组或完整 IEC 60853 应急推导。不得据此自动批准过负荷运行。</div>
<h2>一、输入状态</h2>
<table><tbody>
<tr><th>热对象 / 回路标识</th><td>${escapeHtml(input.circuit_id)}</td></tr>
<tr><th>参考电流 / 初始电流</th><td>${input.reference_current_a.toFixed(2)} A / ${input.initial_current_a.toFixed(2)} A</td></tr>
<tr><th>初始 / 参考电阻比</th><td>${input.initial_to_reference_resistance_ratio.toFixed(6)}</td></tr>
<tr><th>参考稳态焦耳温升</th><td>${input.steady_joule_rise_k.toFixed(3)} K</td></tr>
<tr><th>待校核应急电流</th><td>${input.overload_current_a == null ? '未提供' : input.overload_current_a.toFixed(2) + ' A'}</td></tr>
<tr><th>插件 / 方法版本</th><td>${escapeHtml(record.run.plugin_version ?? '未记录')} / ${escapeHtml(record.run.method_version ?? '未记录')}</td></tr>
</tbody></table>
<h2>二、允许应急电流响应</h2>
<table><thead><tr><th>时间</th><th>额定温升响应</th><th>允许应急电流</th>${overloadHeaders}</tr></thead><tbody>${curveRows}</tbody></table>
<p class="muted">节点电流裕度 = 允许应急电流 − 待校核电流；负值表示该响应节点不满足电流条件。持续时间仍以单独的安全下界/括区判断为准。</p>
<h2>三、持续时间括区</h2><pre>${escapeHtml(duration)}</pre>
<h2>四、额定阶跃响应输入</h2>
<table><thead><tr><th>时间</th><th>温升</th></tr></thead><tbody>${responseRows}</tbody></table>
<p class="muted">响应来源：${escapeHtml(input.response_source)}；工况来源：${escapeHtml(input.source)}</p>
<h2>五、适用限制</h2><ul>${limitations}</ul>
<h2>六、未覆盖范围</h2><ul>${notCovered}</ul>
<h2>七、完整输入快照</h2><pre>${escapeHtml(JSON.stringify(input, null, 2))}</pre>
<p class="muted">本报告只记录插件返回的计算结果，不构成工程审批、产品认证或运行许可。</p>
</main></body></html>`;
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `emergency-rating-${record.id}.html`;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function EmergencySummary({ record }: { record: EmergencyRatingRecord }) {
  const result = record.result, duration = result.duration;
  const headline = result.current_curve[0];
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
      <div className="mt-1 text-4xl font-semibold tabular-nums">{headline.permissible_current_a.toFixed(1)} <span className="text-lg font-normal text-ink-2">A</span></div>
      <div className="mt-2 text-sm text-ink-2">{secondsText(headline.time_s)} · 参考电流 {record.input.reference_current_a.toFixed(1)} A · 额定温升 {headline.rated_rise_k.toFixed(2)} K</div>
      {typeof overload === 'number' && <div className="mt-2 text-sm text-ink-2">待校核 {overload.toFixed(1)} A · 首节点电流裕度 {(headline.permissible_current_a - overload).toFixed(1)} A</div>}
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
    <EmergencyCurve rows={result.current_curve} />
    <div className="overflow-x-auto rounded-lg border border-line">
      <table className="w-full min-w-[420px] text-sm">
        <thead className="bg-subtle/60 text-left text-xs text-ink-2"><tr><th className="px-3 py-2">时间</th><th className="px-3 py-2">额定温升</th><th className="px-3 py-2">允许应急电流</th>{typeof overload === 'number' && <><th className="px-3 py-2">待校核电流</th><th className="px-3 py-2">电流裕度</th></>}</tr></thead>
        <tbody>{result.current_curve.map(row => <tr key={row.time_s} className="border-t border-line">
          <td className="px-3 py-2 tabular-nums">{secondsText(row.time_s)}</td>
          <td className="px-3 py-2 tabular-nums">{row.rated_rise_k.toFixed(3)} K</td>
          <td className="px-3 py-2 font-semibold tabular-nums">{row.permissible_current_a.toFixed(2)} A</td>
          {typeof overload === 'number' && <>
            <td className="px-3 py-2 tabular-nums">{overload.toFixed(2)} A</td>
            <td className="px-3 py-2 font-semibold tabular-nums">{(row.permissible_current_a - overload).toFixed(2)} A</td>
          </>}
        </tr>)}</tbody>
      </table>
    </div>
    <details className="rounded-lg border border-line p-3">
      <summary className="cursor-pointer text-sm font-medium">方法依据与适用限制</summary>
      <p className="mt-2 text-sm text-ink-2">插件 {record.run.plugin_version ?? '—'} · 方法 {record.run.method_version ?? '—'}</p>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-ink-2">{result.clauses.map(item => <li key={item}>{item}</li>)}</ul>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-ink-2">{result.limitations.map(item => <li key={item}>{item}</li>)}</ul>
      <p className="mt-3 text-xs font-medium text-ink-2">明确未覆盖</p>
      <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-ink-2">{result.not_covered.map(item => <li key={item}>{item}</li>)}</ul>
      <p className="mt-2 text-sm text-ink-2">阶跃响应来源：{record.input.response_source}；工况来源：{record.input.source}</p>
      <p className="mt-2 text-xs text-ink-2">工程批准状态：{result.engineering_approval ? '已批准' : '未批准；须由工程师独立复核'}</p>
    </details>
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
      const parsed = JSON.parse(femArtifactText) as Record<string, unknown>;
      const value = (parsed['x-cablesim.emergency-input'] && typeof parsed['x-cablesim.emergency-input'] === 'object'
        ? parsed['x-cablesim.emergency-input'] : parsed) as Record<string, unknown>;
      if (value.schema_version !== 'cablesim.iec60853-emergency/1' || value.scope !== 'thermally_isolated_circuit') {
        throw new Error('工件版本或热对象范围不匹配；请粘贴 cablesim.simulation 的 x-cablesim.emergency-input JSON。');
      }
      const points = value.rated_response;
      if (!Array.isArray(points) || !points.length
          || !points.every(point => point && typeof point === 'object'
            && typeof (point as Record<string, unknown>).time_s === 'number'
            && typeof (point as Record<string, unknown>).rise_k === 'number')) {
        throw new Error('FEM 工件缺少有效的 rated_response 节点。');
      }
      const requiredNumbers = ['reference_current_a', 'initial_current_a', 'initial_to_reference_resistance_ratio', 'steady_joule_rise_k'];
      if (requiredNumbers.some(key => typeof value[key] !== 'number' || !Number.isFinite(value[key]))
          || typeof value.circuit_id !== 'string' || !value.circuit_id.trim()
          || typeof value.response_source !== 'string' || !value.response_source.trim()
          || typeof value.source !== 'string' || !value.source.trim()) {
        throw new Error('FEM 工件缺少有效参考电流、初始状态、稳态温升或来源字段。');
      }
      const reference = value.reference_current_a as number;
      const initial = value.initial_current_a as number;
      const ratio = value.initial_to_reference_resistance_ratio as number;
      const steady = value.steady_joule_rise_k as number;
      if (reference <= 0 || initial < 0 || ratio <= 0 || ratio > 1 || steady <= 0
          || (initial / reference) ** 2 * ratio >= 1) {
        throw new Error('FEM 工件的参考电流、初始电流、电阻比或稳态温升超出应急方法适用范围。');
      }
      const rated = points as { time_s: number; rise_k: number }[];
      if (rated.some((point, index) => point.time_s <= 0 || point.rise_k <= 0
          || !Number.isFinite(point.time_s) || !Number.isFinite(point.rise_k)
          || point.rise_k > steady
          || (index > 0 && (point.time_s <= rated[index - 1].time_s || point.rise_k < rated[index - 1].rise_k)))) {
        throw new Error('FEM 阶跃响应节点必须为正的有限值，时间严格递增、温升不下降且不超过声明稳态温升。');
      }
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
      <div className="mx-auto grid w-full max-w-6xl gap-6 py-4 xl:grid-cols-[minmax(0,1fr)_minmax(380px,0.85fr)]">
        <form className="grid min-w-0 content-start gap-5" onSubmit={event => { event.preventDefault(); mutation.mutate(); }}>
          <section className="grid gap-3 border-b border-line pb-5">
            <div>
              <h2 className="m-0 text-base font-semibold">导入 FEM 热响应工件</h2>
              <p className="mt-1 text-sm text-ink-2">将 cablesim.simulation 的 x-cablesim.emergency-input 工件粘贴到这里，自动载入有来源的阶跃响应和热状态；本页不会伪造或自动生成 FEM 数据。</p>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="emergency-fem-file">直接选择 FEM 导出的 JSON 文件</Label>
              <Input id="emergency-fem-file" type="file" accept=".json,application/json"
                onChange={event => {
                  const file = event.target.files?.[0];
                  if (file) void file.text().then(setFemArtifactText).catch(error =>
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
              <div className="grid gap-1.5"><Label htmlFor="emergency-circuit">热对象 / 回路标识</Label><Input id="emergency-circuit" value={circuitId} onChange={event => setCircuitId(event.target.value)} placeholder="项目中的回路编号或热响应对象 ID" /></div>
              <NumberField id="emergency-reference" label="参考电流" unit="A" value={referenceCurrent} onChange={setReferenceCurrent} />
              <NumberField id="emergency-initial" label="应急前稳态电流" unit="A" value={initialCurrent} onChange={setInitialCurrent} />
              <NumberField id="emergency-resistance" label="初始 / 参考电阻比" unit="—" value={resistanceRatio} onChange={setResistanceRatio} />
              <NumberField id="emergency-rise" label="参考稳态焦耳温升" unit="K" value={steadyRise} onChange={setSteadyRise} />
              <NumberField id="emergency-overload" label="待校核应急电流（可选）" unit="A" value={overloadCurrent} onChange={setOverloadCurrent} />
            </div>
            <div className="flex items-center justify-between gap-2"><h3 className="m-0 text-sm font-semibold">额定阶跃响应节点</h3><Button type="button" variant="outline" size="sm" disabled={response.length >= 10000} onClick={addPoint}>添加节点</Button></div>
            {response.map((row, index) => <div key={index} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2">
              <NumberField id={'emergency-time-' + index} label="时间" unit="s" value={row.time_s}
                onChange={value => setResponse(rows => rows.map((item, i) => i === index ? { ...item, time_s: value } : item))} />
              <NumberField id={'emergency-rise-' + index} label="温升" unit="K" value={row.rise_k}
                onChange={value => setResponse(rows => rows.map((item, i) => i === index ? { ...item, rise_k: value } : item))} />
              <Button type="button" variant="ghost" size="sm" disabled={response.length <= 1} onClick={() => setResponse(rows => rows.filter((_, i) => i !== index))}>移除</Button>
            </div>)}
            <div className="grid gap-1.5"><Label htmlFor="emergency-response-source">阶跃响应来源</Label><Input id="emergency-response-source" value={responseSource} onChange={event => setResponseSource(event.target.value)} placeholder="厂家暂态试验、已验证热模型或标准附录算例" /></div>
          </section>
          <section className="grid gap-3">
            <div><h2 className="m-0 text-base font-semibold">工况来源与计算</h2><p className="mt-1 text-sm text-ink-2">初始状态、电阻比、稳态温升和应急电流均须有来源；输入曲线以外不作时间外推。</p></div>
            <div className="grid gap-1.5"><Label htmlFor="emergency-source">工况及参数来源</Label><Input id="emergency-source" value={source} onChange={event => setSource(event.target.value)} placeholder="项目编号、材料温度模型、标准算例或试验报告" /></div>
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" disabled={mutation.isPending}>{mutation.isPending ? <><Icon name="status/pending" />正在计算</> : <><Icon name="action/play" />计算应急电流响应</>}</Button>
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
                <button type="button" onClick={() => setRecord(item)} className="flex min-w-0 flex-1 items-center justify-between gap-3 text-left">
                  <span className="min-w-0"><span className="block truncate text-sm font-medium">{item.input.circuit_id}</span><span className="block text-xs text-ink-2">{dateText(item.created)}</span></span>
                  <span className="shrink-0 text-sm font-semibold tabular-nums">{item.result.current_curve[0]?.permissible_current_a.toFixed(1) ?? '—'} A</span>
                </button>
                <Button type="button" size="sm" variant={selected ? 'secondary' : 'ghost'}
                  disabled={!selected && selectedCompareIds.length >= 4}
                  onClick={() => setSelectedCompareIds(ids => selected ? ids.filter(id => id !== item.id) : [...ids, item.id])}>
                  {selected ? '已加入' : '对比'}
                </Button>
              </div>;
            })}
            {!history.data?.length && <p className="m-0 text-sm text-ink-2">暂无保存的应急计算记录。</p>}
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
              <table className="w-full min-w-[680px] text-xs">
                <thead className="bg-subtle/60 text-left text-ink-2"><tr>
                  <th className="px-3 py-2">记录 / 回路</th><th className="px-3 py-2">待校核电流</th>
                  <th className="px-3 py-2">首个节点允许电流</th><th className="px-3 py-2">持续时间判断</th>
                </tr></thead>
                <tbody>{comparisonRecords.map(item => {
                  const duration = item.result.duration;
                  const durationText = !item.input.overload_current_a || !duration ? '未计算'
                    : duration.status === 'within_reference_continuous_rating' ? '参考连续额定范围内'
                      : duration.status === 'bracketed_by_supplied_response'
                        ? `安全下界 ${secondsText(duration.safe_duration_s ?? 0)} · 估计 ${secondsText(duration.estimated_time_s ?? 0)}`
                        : `阈值未达到 · 已观测 ${secondsText(duration.observed_duration_s ?? 0)}`;
                  return <tr key={item.id} className="border-t border-line">
                    <td className="px-3 py-2"><span className="block font-medium">{item.input.circuit_id}</span><span className="text-ink-2">{item.id.slice(0, 18)}</span></td>
                    <td className="px-3 py-2 tabular-nums">{item.input.overload_current_a?.toFixed(1) ?? '未输入'} A</td>
                    <td className="px-3 py-2 font-semibold tabular-nums">{item.result.current_curve[0]?.permissible_current_a.toFixed(1) ?? '—'} A</td>
                    <td className="px-3 py-2">{durationText}</td>
                  </tr>;
                })}</tbody>
              </table>
            </div>
            <p className="m-0 text-xs text-ink-2">对比仅读取不可变记录。只有回路、参考电流、初始状态、阶跃响应来源和完整响应节点一致时，才适合比较不同应急电流；持续时间仅在各自输入响应覆盖范围内有效。</p>
          </section>}
        </aside>
      </div>
    </div>
  </RatingFrame>;
}
