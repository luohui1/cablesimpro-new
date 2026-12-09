import { useState } from 'react';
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
type LoadSegment = { duration_s: string; current_a: string };
type PeriodicRatingRecord = {
  schema: string; id: string; created: string;
  run: { plugin_version?: string; method_version?: string };
  assessment?: { ambient_temperature_c: number; conductor_limit_c: number; source: string };
  input: {
    circuit_id: string; reference_current_a: number; initial_current_a: number;
    initial_to_reference_resistance_ratio: number; steady_joule_rise_k: number;
    rated_response: { time_s: number; rise_k: number }[];
    load_cycle: { duration_s: number; current_a: number }[];
    response_source: string; source: string;
  };
  result: {
    method: string; period_s: number; periodic_steady_state: boolean; converged_cycles: number;
    peak_temperature_rise_k: number; peak_time_in_cycle_s: number;
    cycle_temperature_curve?: { time_s: number; temperature_rise_k: number }[];
    cycle_boundary_difference_k?: number;
    segment_peaks: { segment: number; duration_s: number; current_a: number; peak_time_in_cycle_s: number; temperature_rise_k: number }[];
    limitations: string[]; engineering_approval: boolean;
  };
};
const numeric = (value: string) => value.trim() === '' ? null : Number(value);
const dateText = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
};
function samePeriodicThermalReference(a: PeriodicRatingRecord, b: PeriodicRatingRecord) {
  return !!a.assessment && !!b.assessment
    && a.input.circuit_id === b.input.circuit_id
    && a.input.reference_current_a === b.input.reference_current_a
    && a.input.initial_current_a === b.input.initial_current_a
    && a.input.initial_to_reference_resistance_ratio === b.input.initial_to_reference_resistance_ratio
    && a.input.steady_joule_rise_k === b.input.steady_joule_rise_k
    && a.input.response_source === b.input.response_source
    && a.run.plugin_version === b.run.plugin_version
    && a.run.method_version === b.run.method_version
    && JSON.stringify(a.input.rated_response) === JSON.stringify(b.input.rated_response)
    && a.assessment?.ambient_temperature_c === b.assessment?.ambient_temperature_c
    && a.assessment?.conductor_limit_c === b.assessment?.conductor_limit_c
    && a.assessment?.source === b.assessment?.source;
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
function LoadCycleChart({ rows }: { rows: PeriodicRatingRecord['input']['load_cycle'] }) {
  if (!rows.length) return null;
  const width = Math.max(600, rows.length * 42 + 72), height = 190;
  const left = 48, right = width - 16, top = 14, bottom = 150;
  const total = rows.reduce((sum, row) => sum + row.duration_s, 0);
  const maximum = Math.max(...rows.map(row => row.current_a), 1e-9);
  const x = (time: number) => left + (time / total) * (right - left);
  const y = (current: number) => bottom - (current / maximum) * (bottom - top);
  let elapsed = 0;
  const commands = ['M ' + x(0) + ' ' + y(rows[0].current_a)];
  rows.forEach((row, index) => {
    elapsed += row.duration_s;
    commands.push('L ' + x(elapsed) + ' ' + y(row.current_a));
    if (index < rows.length - 1) commands.push('L ' + x(elapsed) + ' ' + y(rows[index + 1].current_a));
  });
  return <section className="grid gap-2" aria-label="周期负荷电流时间曲线">
    <div className="flex items-center justify-between gap-2">
      <h3 className="m-0 text-sm font-semibold">周期负荷电流曲线</h3>
      <span className="text-xs text-ink-2">一个完整周期 · A / s</span>
    </div>
    <div className="overflow-x-auto rounded-lg border border-line bg-subtle/30 p-2">
      <svg width={width} height={height} viewBox={'0 0 ' + width + ' ' + height} role="img"
        aria-label={rows.map((row, index) => '第' + (index + 1) + '段：' + row.current_a + '安，持续' + row.duration_s + '秒').join('；')}>
        {[0, 0.25, 0.5, 0.75, 1].map(fraction => {
          const value = maximum * fraction, yy = y(value);
          return <g key={fraction}>
            <line x1={left} x2={right} y1={yy} y2={yy} stroke="currentColor" opacity=".12" />
            <text x={left - 8} y={yy + 4} textAnchor="end" fontSize="10" fill="currentColor" opacity=".65">{value.toFixed(1)}</text>
          </g>;
        })}
        <path d={commands.join(' ')} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
        {rows.map((row, index) => {
          const start = rows.slice(0, index).reduce((sum, item) => sum + item.duration_s, 0);
          const end = start + row.duration_s;
          return <g key={index}>
            <text x={(x(start) + x(end)) / 2} y={bottom + 16} textAnchor="middle" fontSize="10" fill="currentColor" opacity=".7">{(index + 1)}</text>
            <text x={(x(start) + x(end)) / 2} y={Math.max(top + 10, y(row.current_a) - 6)} textAnchor="middle" fontSize="10" fill="currentColor">{row.current_a.toFixed(1)}</text>
          </g>;
        })}
        <text x={left} y={height - 5} fontSize="10" fill="currentColor" opacity=".6">分段序号（总周期 {total.toFixed(1)} s）</text>
      </svg>
    </div>
  </section>;
}

function StepResponseChart({ rows }: { rows: PeriodicRatingRecord['input']['rated_response'] }) {
  if (!rows.length) return null;
  const maxTime = Math.max(...rows.map(row => row.time_s), 1);
  const maxRise = Math.max(...rows.map(row => row.rise_k), 1e-9);
  const points = rows.map(row => ({
    x: 42 + (row.time_s / maxTime) * 536,
    y: 118 - (row.rise_k / maxRise) * 84,
  }));
  const path = points.map((point, index) => (index ? 'L' : 'M') + point.x.toFixed(1) + ' ' + point.y.toFixed(1)).join(' ');
  return <section className="grid gap-2" aria-label="参考阶跃响应温升时间曲线">
    <div className="flex items-center justify-between gap-2">
      <h3 className="m-0 text-sm font-semibold">参考阶跃温升响应</h3>
      <span className="text-xs text-ink-2">输入热响应 · K / s</span>
    </div>
    <div className="rounded-lg border border-line bg-subtle/30 p-3">
      <svg viewBox="0 0 620 150" role="img" aria-label="输入阶跃响应节点的温升随时间变化" className="h-36 w-full">
        <path d="M42 34 H578 M42 76 H578 M42 118 H578" stroke="currentColor" opacity=".12" fill="none" />
        {rows.length > 1 && <path d={path} stroke="currentColor" strokeWidth="2.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />}
        {points.map((point, index) => <g key={rows[index].time_s}>
          <circle cx={point.x} cy={point.y} r="4" fill="currentColor">
            <title>{rows[index].time_s.toFixed(1)} s · {rows[index].rise_k.toFixed(2)} K</title>
          </circle>
        </g>)}
        <text x="42" y="143" fontSize="10" fill="currentColor" opacity=".65">0 s</text>
        <text x="578" y="143" fontSize="10" textAnchor="end" fill="currentColor" opacity=".65">{maxTime.toFixed(1)} s</text>
        <text x="42" y="25" fontSize="10" fill="currentColor" opacity=".65">{maxRise.toFixed(2)} K</text>
      </svg>
      <p className="m-0 text-xs text-ink-2">此曲线是输入的额定阶跃响应；周期稳态计算结果另以分段峰值显示，不把输入响应误标为周期温度曲线。</p>
    </div>
  </section>;
}

function SegmentPeakTimeline({ rows, period }: {
  rows: PeriodicRatingRecord['result']['segment_peaks']; period: number;
}) {
  if (!rows.length) return null;
  const maximum = Math.max(...rows.map(row => row.temperature_rise_k), 1e-9);
  const times = rows.map(row => row.peak_time_in_cycle_s);
  const minTime = Math.min(0, ...times), maxTime = Math.max(period, ...times);
  const span = Math.max(maxTime - minTime, 1e-9);
  const points = rows.map(row => ({
    ...row,
    x: 48 + ((row.peak_time_in_cycle_s - minTime) / span) * 520,
    y: 118 - (row.temperature_rise_k / maximum) * 84,
  }));
  return <section className="grid gap-2" aria-label="周期内各分段峰值温升时刻散点图">
    <div className="flex items-center justify-between gap-2">
      <h3 className="m-0 text-sm font-semibold">周期内峰值时刻分布</h3>
      <span className="text-xs text-ink-2">插件实际求得的分段极值 · K / s</span>
    </div>
    <div className="rounded-lg border border-line bg-subtle/30 p-3">
      <svg viewBox="0 0 600 150" role="img"
        aria-label={rows.map(row => `第${row.segment}段峰值 ${row.temperature_rise_k.toFixed(2)} K，时刻 ${row.peak_time_in_cycle_s.toFixed(2)} 秒`).join('；')}
        className="h-36 w-full">
        <path d="M48 34 H568 M48 76 H568 M48 118 H568" stroke="currentColor" opacity=".12" fill="none" />
        <path d="M48 118 H568" stroke="currentColor" opacity=".4" fill="none" />
        {points.map(point => <g key={point.segment}>
          <circle cx={point.x} cy={point.y} r="5" fill="currentColor">
            <title>第{point.segment}段 · {point.peak_time_in_cycle_s.toFixed(3)} s · {point.temperature_rise_k.toFixed(3)} K</title>
          </circle>
          <text x={point.x} y={Math.max(12, point.y - 9)} textAnchor="middle" fontSize="10" fill="currentColor">{point.segment}</text>
        </g>)}
        <text x="48" y="140" fontSize="10" fill="currentColor" opacity=".65">0 s</text>
        <text x="568" y="140" textAnchor="end" fontSize="10" fill="currentColor" opacity=".65">{period.toFixed(2)} s</text>
        <text x="48" y="24" fontSize="10" fill="currentColor" opacity=".65">{maximum.toFixed(2)} K</text>
      </svg>
      <p className="m-0 text-xs text-ink-2">每个点是对应负荷分段内的真实最大温升及其时刻。点之间不连线，避免把分段极值误读为连续温度—时间轨迹。</p>
    </div>
  </section>;
}

function CycleTemperatureChart({ rows, period, assessment }: {
  rows?: PeriodicRatingRecord['result']['cycle_temperature_curve']; period: number;
  assessment?: PeriodicRatingRecord['assessment'];
}) {
  if (!rows || rows.length < 2) return null;
  const minTime = rows[0].time_s, maxTime = rows[rows.length - 1].time_s;
  const limitRise = assessment ? assessment.conductor_limit_c - assessment.ambient_temperature_c : undefined;
  const minRise = Math.min(...rows.map(row => row.temperature_rise_k), ...(limitRise === undefined ? [] : [limitRise]));
  const maxRise = Math.max(...rows.map(row => row.temperature_rise_k), ...(limitRise === undefined ? [] : [limitRise]));
  const timeRange = Math.max(maxTime - minTime, 1e-9);
  const riseRange = Math.max(maxRise - minRise, 1e-6);
  const plotted = rows.map(row => ({
    ...row,
    x: 48 + ((row.time_s - minTime) / timeRange) * 520,
    y: 118 - ((row.temperature_rise_k - minRise) / riseRange) * 84,
  }));
  const path = plotted.map((row, index) => (index ? 'L' : 'M') + row.x.toFixed(2) + ' ' + row.y.toFixed(2)).join(' ');
  return <section className="grid gap-2" aria-label="周期稳态温升随时间变化曲线">
    <div className="flex items-center justify-between gap-2">
      <h3 className="m-0 text-sm font-semibold">{assessment ? '周期稳态导体温度—时间曲线' : '周期稳态温升—时间曲线'}</h3>
      <span className="text-xs text-ink-2">{assessment ? '绝对温度及导体温限 · °C / s' : '真实叠加响应 · K / s'}</span>
    </div>
    <div className="rounded-lg border border-line bg-subtle/30 p-3">
      <svg viewBox="0 0 600 150" role="img"
        aria-label={rows.map(row => `${row.time_s.toFixed(2)} 秒，温升 ${row.temperature_rise_k.toFixed(2)} K`).join('；')}
        className="h-36 w-full">
        <path d="M48 34 H568 M48 76 H568 M48 118 H568" stroke="currentColor" opacity=".12" fill="none" />
        {limitRise !== undefined && <g>
          <path d={`M48 ${(118 - ((limitRise - minRise) / riseRange) * 84).toFixed(2)} H568`}
            stroke="#c47a28" strokeWidth="1.5" strokeDasharray="5 4" fill="none" />
          <text x="568" y={(118 - ((limitRise - minRise) / riseRange) * 84 - 5).toFixed(2)}
            textAnchor="end" fontSize="10" fill="#c47a28">导体温限 {assessment!.conductor_limit_c.toFixed(1)} °C</text>
        </g>}
        <path d={path} stroke="currentColor" strokeWidth="2.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        {plotted.map(row => <g key={row.time_s}>
          <circle cx={row.x} cy={row.y} r="3.2" fill="currentColor">
            <title>{row.time_s.toFixed(3)} s · {row.temperature_rise_k.toFixed(3)} K{assessment ? ` · ${(assessment.ambient_temperature_c + row.temperature_rise_k).toFixed(2)} °C` : ''}</title>
          </circle>
        </g>)}
        <text x="48" y="140" fontSize="10" fill="currentColor" opacity=".65">0 s</text>
        <text x="568" y="140" textAnchor="end" fontSize="10" fill="currentColor" opacity=".65">{period.toFixed(2)} s</text>
        <text x="48" y="24" fontSize="10" fill="currentColor" opacity=".65">{assessment ? (assessment.ambient_temperature_c + maxRise).toFixed(1) + ' °C' : maxRise.toFixed(2) + ' K'}</text>
        <text x="48" y="132" fontSize="10" fill="currentColor" opacity=".65">{assessment ? (assessment.ambient_temperature_c + minRise).toFixed(1) + ' °C' : minRise.toFixed(2) + ' K'}</text>
      </svg>
      <p className="m-0 text-xs text-ink-2">曲线由阶跃响应与完整周期负荷逐段线性叠加得到；负荷切换后的温升延迟与恢复过程均保留。节点之间按输入阶跃响应的分段线性定义连接，不作未观测尾部外推。{assessment ? `环境 ${assessment.ambient_temperature_c.toFixed(1)} °C；虚线为 ${assessment.conductor_limit_c.toFixed(1)} °C 导体温限。` : '未提供导体温限，图中仅显示温升。'}</p>
      <p className="m-0 text-xs text-ink-2">周期首末温升差：{(rows[0].temperature_rise_k - rows[rows.length - 1].temperature_rise_k).toExponential(2)} K。</p>
    </div>
  </section>;
}

function SegmentPeakChart({ rows }: { rows: PeriodicRatingRecord['result']['segment_peaks'] }) {
  if (!rows.length) return null;
  const width = Math.max(600, rows.length * 42 + 72);
  const height = 210;
  const left = 48, right = width - 16, top = 16, bottom = 166;
  const maximum = Math.max(...rows.map(row => row.temperature_rise_k), 1e-9);
  const slot = (right - left) / rows.length;
  const barWidth = Math.max(5, Math.min(28, slot * 0.58));
  const y = (value: number) => bottom - (value / maximum) * (bottom - top);
  return <section className="grid gap-2" aria-label="周期负荷各分段峰值温升图">
    <div className="flex items-center justify-between gap-2">
      <h3 className="m-0 text-sm font-semibold">周期分段峰值温升</h3>
      <span className="text-xs text-ink-2">按阶跃响应叠加 · K</span>
    </div>
    <div className="overflow-x-auto rounded-lg border border-line bg-subtle/30 p-2">
      <svg width={width} height={height} viewBox={'0 0 ' + width + ' ' + height} role="img"
        aria-label={rows.map(row => '第' + row.segment + '段 ' + row.temperature_rise_k.toFixed(2) + ' K').join('；')}>
        {[0, 0.25, 0.5, 0.75, 1].map(fraction => {
          const value = maximum * fraction, yy = y(value);
          return <g key={fraction}>
            <line x1={left} x2={right} y1={yy} y2={yy} stroke="currentColor" opacity=".12" />
            <text x={left - 8} y={yy + 4} textAnchor="end" fontSize="10" fill="currentColor" opacity=".65">{value.toFixed(1)}</text>
          </g>;
        })}
        {rows.map((row, index) => {
          const x = left + index * slot + (slot - barWidth) / 2;
          const yy = y(row.temperature_rise_k);
          return <g key={row.segment}>
            <rect x={x} y={yy} width={barWidth} height={Math.max(0, bottom - yy)} rx="3" fill="currentColor" opacity=".72" />
            <text x={x + barWidth / 2} y={Math.max(top + 10, yy - 5)} textAnchor="middle" fontSize="10" fill="currentColor">{row.temperature_rise_k.toFixed(1)}</text>
            <text x={x + barWidth / 2} y={bottom + 16} textAnchor="middle" fontSize="10" fill="currentColor" opacity=".7">{row.segment}</text>
          </g>;
        })}
        <text x={left} y={height - 6} fontSize="10" fill="currentColor" opacity=".6">分段序号</text>
      </svg>
    </div>
  </section>;
}

function escapePeriodicReportHtml(value: unknown): string {
  const escaped: Record<string, string> = {
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  };
  return String(value ?? '').replace(/[&<>"']/g, character => escaped[character] ?? character);
}

function downloadPeriodicReport(record: PeriodicRatingRecord) {
  const input = record.input, result = record.result;
  const responseRows = input.rated_response.map(point =>
    `<tr><td>${point.time_s.toFixed(3)} s</td><td>${point.rise_k.toFixed(4)} K</td></tr>`).join('');
  const loadRows = input.load_cycle.map((row, index) =>
    `<tr><td>${index + 1}</td><td>${row.duration_s.toFixed(3)} s</td><td>${row.current_a.toFixed(3)} A</td></tr>`).join('');
  const peakRows = result.segment_peaks.map(row =>
    `<tr><td>${row.segment}</td><td>${row.current_a.toFixed(2)} A</td><td>${row.temperature_rise_k.toFixed(3)} K</td><td>${row.peak_time_in_cycle_s.toFixed(3)} s</td></tr>`).join('');
  const cycleRows = (result.cycle_temperature_curve ?? []).map(row =>
    `<tr><td>${row.time_s.toFixed(3)} s</td><td>${row.temperature_rise_k.toFixed(4)} K</td>${record.assessment ? `<td>${(record.assessment.ambient_temperature_c + row.temperature_rise_k).toFixed(3)} °C</td>` : ''}</tr>`).join('');
  const cycleAbsoluteHeader = record.assessment ? '<th>导体绝对温度</th>' : '';
  const cycleResponseNote = typeof result.cycle_boundary_difference_k === 'number'
    ? `周期首末边界差：${result.cycle_boundary_difference_k.toExponential(3)} K；仅列出实际叠加采样节点。`
    : '此历史记录创建于周期温升—时间工件上线之前，未保存完整周期曲线。';
  const limitations = result.limitations.map(item => `<li>${escapePeriodicReportHtml(item)}</li>`).join('');
  const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>IEC 60853 周期负荷温升计算书 · ${escapePeriodicReportHtml(input.circuit_id)}</title>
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
<h1>IEC 60853 周期负荷温升计算书</h1>
<p class="muted">响应方法：给定额定阶跃响应的有限记忆线性叠加 · 记录：${escapePeriodicReportHtml(record.id)} · ${escapePeriodicReportHtml(record.created)}</p>
<div class="notice"><strong>方法边界：</strong>本工件只计算给定阶跃响应下的周期稳态温升，不生成电缆热网络、不输出周期载流量或过负荷许可，也不构成工程审批。</div>
<h2>一、周期稳态结果</h2>
<table><tbody>
<tr><th>回路</th><td>${escapePeriodicReportHtml(input.circuit_id)}</td></tr>
<tr><th>周期长度</th><td>${result.period_s.toFixed(3)} s</td></tr>
<tr><th>峰值温升</th><td><strong>${result.peak_temperature_rise_k.toFixed(3)} K</strong></td></tr>
<tr><th>峰值时刻</th><td>${result.peak_time_in_cycle_s.toFixed(3)} s</td></tr>
<tr><th>收敛周期数</th><td>${result.converged_cycles}</td></tr>
<tr><th>参考电流 / 初始电流</th><td>${input.reference_current_a.toFixed(3)} A / ${input.initial_current_a.toFixed(3)} A</td></tr>
<tr><th>参考稳态焦耳温升</th><td>${input.steady_joule_rise_k.toFixed(3)} K</td></tr>
${record.assessment ? `<tr><th>环境温度</th><td>${record.assessment.ambient_temperature_c.toFixed(2)} °C</td></tr>
<tr><th>导体温限</th><td>${record.assessment.conductor_limit_c.toFixed(2)} °C</td></tr>
<tr><th>周期峰值绝对温度</th><td>${(record.assessment.ambient_temperature_c + result.peak_temperature_rise_k).toFixed(2)} °C</td></tr>
<tr><th>温度裕度</th><td>${(record.assessment.conductor_limit_c - record.assessment.ambient_temperature_c - result.peak_temperature_rise_k).toFixed(2)} K</td></tr>
<tr><th>温限来源</th><td>${escapePeriodicReportHtml(record.assessment.source)}</td></tr>` : '<tr><th>温限校核</th><td>未记录；本记录仅为温升响应</td></tr>'}
<tr><th>插件 / 方法版本</th><td>${escapePeriodicReportHtml(record.run.plugin_version ?? '未记录')} / ${escapePeriodicReportHtml(record.run.method_version ?? '未记录')}</td></tr>
</tbody></table>
<h2>二、周期负荷分段</h2>
<table><thead><tr><th>分段</th><th>持续时间</th><th>电流</th></tr></thead><tbody>${loadRows}</tbody></table>
<h2>三、周期温升—时间响应与恢复过程</h2>
<p class="muted">${cycleResponseNote}</p>
${cycleRows ? `<table><thead><tr><th>周期内时刻</th><th>周期稳态温升</th>${cycleAbsoluteHeader}</tr></thead><tbody>${cycleRows}</tbody></table>` : '<p class="muted">无历史周期温度时间序列。</p>'}
<h2>四、分段峰值温升</h2>
<table><thead><tr><th>分段</th><th>电流</th><th>峰值温升</th><th>周期内时刻</th></tr></thead><tbody>${peakRows}</tbody></table>
<h2>五、额定阶跃响应</h2>
<table><thead><tr><th>时间</th><th>温升</th></tr></thead><tbody>${responseRows}</tbody></table>
<p class="muted">阶跃响应来源：${escapePeriodicReportHtml(input.response_source)}；工况来源：${escapePeriodicReportHtml(input.source)}</p>
<h2>六、适用限制</h2><ul>${limitations}</ul>
<h2>七、完整输入快照</h2><pre>${escapePeriodicReportHtml(JSON.stringify(input, null, 2))}</pre>
<p class="muted">本报告由 CableSimPro Studio 根据不可变运行记录生成。输入响应必须与参考电流、热对象和损耗口径一致，并由工程师独立复核。</p>
</main></body></html>`;
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `periodic-rating-${record.id}.html`;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Summary({ record }: { record: PeriodicRatingRecord }) {
  const result = record.result;
  return <section className="grid min-w-0 gap-4">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div><h2 className="m-0 text-base font-semibold">周期稳态结果</h2><p className="mt-1 text-sm text-ink-2">{record.input.circuit_id} · {dateText(record.created)}</p></div>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="attention">未完成独立基准验证</Badge>
        <Button type="button" variant="outline" size="sm" onClick={() => downloadPeriodicReport(record)}>导出计算书</Button>
      </div>
    </div>
    <div className="rounded-xl border border-line bg-surface p-4">
      <div className="text-sm text-ink-2">周期稳态峰值温升</div>
      <div className="mt-1 text-4xl font-semibold tabular-nums">{result.peak_temperature_rise_k.toFixed(2)} <span className="text-lg font-normal text-ink-2">K</span></div>
      <div className="mt-2 text-sm text-ink-2">周期 {result.period_s.toFixed(1)} s · 峰值时刻 {result.peak_time_in_cycle_s.toFixed(1)} s · 初始过渡 {result.converged_cycles} 个周期</div>
    </div>
    {record.assessment ? (() => {
      const absolutePeak = record.assessment.ambient_temperature_c + result.peak_temperature_rise_k;
      const margin = record.assessment.conductor_limit_c - absolutePeak;
      return <div className="rounded-xl border border-line p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="m-0 text-sm font-semibold">导体温限对照</h3>
          <Badge variant={margin >= 0 ? 'success' : 'error'}>{margin >= 0 ? '在声明温限内' : '超过声明温限'}</Badge>
        </div>
        <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div><div className="text-xs text-ink-2">周期峰值绝对温度</div><div className="mt-1 text-xl font-semibold tabular-nums">{absolutePeak.toFixed(2)} °C</div></div>
          <div><div className="text-xs text-ink-2">导体温限</div><div className="mt-1 text-xl font-semibold tabular-nums">{record.assessment.conductor_limit_c.toFixed(2)} °C</div></div>
          <div><div className="text-xs text-ink-2">温度裕度</div><div className="mt-1 text-xl font-semibold tabular-nums">{margin.toFixed(2)} K</div></div>
        </div>
        <p className="mt-2 mb-0 text-xs text-ink-2">环境 {record.assessment.ambient_temperature_c.toFixed(2)} °C · 温限来源：{record.assessment.source}</p>
      </div>;
    })() : <p className="m-0 rounded-lg border border-line p-3 text-xs text-ink-2">本条历史记录没有保存导体温限，不能据此判断是否满足温限。</p>}
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
      <div className="border-b border-line py-2"><div className="text-xs text-ink-2">参考电流</div><div className="mt-1 text-lg font-semibold tabular-nums">{record.input.reference_current_a.toFixed(1)} A</div></div>
      <div className="border-b border-line py-2"><div className="text-xs text-ink-2">稳态焦耳温升</div><div className="mt-1 text-lg font-semibold tabular-nums">{record.input.steady_joule_rise_k.toFixed(2)} K</div></div>
      <div className="border-b border-line py-2"><div className="text-xs text-ink-2">负荷分段</div><div className="mt-1 text-lg font-semibold tabular-nums">{result.segment_peaks.length}</div></div>
    </div>
    <LoadCycleChart rows={record.input.load_cycle} />
    <CycleTemperatureChart rows={result.cycle_temperature_curve ?? []} period={result.period_s} assessment={record.assessment} />
    <StepResponseChart rows={record.input.rated_response} />
    <SegmentPeakTimeline rows={result.segment_peaks} period={result.period_s} />
    <SegmentPeakChart rows={result.segment_peaks} />
    <div className="overflow-x-auto rounded-lg border border-line">
      <table className="w-full min-w-[520px] text-sm">
        <thead className="bg-subtle/60 text-left text-xs text-ink-2"><tr><th className="px-3 py-2">分段</th><th className="px-3 py-2">持续时间</th><th className="px-3 py-2">电流</th><th className="px-3 py-2">分段峰值温升</th><th className="px-3 py-2">峰值时刻</th></tr></thead>
        <tbody>{result.segment_peaks.map(row => <tr key={row.segment} className="border-t border-line">
          <td className="px-3 py-2 tabular-nums">{row.segment}</td><td className="px-3 py-2 tabular-nums">{row.duration_s.toFixed(1)} s</td>
          <td className="px-3 py-2 tabular-nums">{row.current_a.toFixed(1)} A</td><td className="px-3 py-2 font-medium tabular-nums">{row.temperature_rise_k.toFixed(2)} K</td>
          <td className="px-3 py-2 tabular-nums">{row.peak_time_in_cycle_s.toFixed(1)} s</td>
        </tr>)}</tbody>
      </table>
    </div>
    <details className="rounded-lg border border-line p-3">
      <summary className="cursor-pointer text-sm font-medium">方法依据与适用限制</summary>
      <p className="mt-2 text-sm text-ink-2">{result.method} · 插件 {record.run.plugin_version ?? '—'} · 方法 {record.run.method_version ?? '—'}</p>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-ink-2">{result.limitations.map(item => <li key={item}>{item}</li>)}</ul>
      <p className="mt-2 text-sm text-ink-2">阶跃响应来源：{record.input.response_source}；工况来源：{record.input.source}</p>
    </details>
  </section>;
}

export function PeriodicRatingPage() {
  const navigate = useNavigate();
  const [circuitId, setCircuitId] = useState('');
  const [referenceCurrent, setReferenceCurrent] = useState('');
  const [initialCurrent, setInitialCurrent] = useState('');
  const [resistanceRatio, setResistanceRatio] = useState('');
  const [steadyRise, setSteadyRise] = useState('');
  const [ambientTemperature, setAmbientTemperature] = useState('');
  const [conductorLimit, setConductorLimit] = useState('');
  const [temperatureLimitSource, setTemperatureLimitSource] = useState('');
  const [response, setResponse] = useState<ResponsePoint[]>([{ time_s: '0', rise_k: '0' }, { time_s: '', rise_k: '' }]);
  const [segments, setSegments] = useState<LoadSegment[]>([{ duration_s: '', current_a: '' }]);
  const [responseSource, setResponseSource] = useState('');
  const [source, setSource] = useState('');
  const [femArtifactText, setFemArtifactText] = useState('');
  const [record, setRecord] = useState<PeriodicRatingRecord | null>(null);
  const [selectedCompareIds, setSelectedCompareIds] = useState<string[]>([]);
  const history = useQuery({ queryKey: ['periodic-rating-runs'], queryFn: () => api.op<PeriodicRatingRecord[]>('periodic-rating.list', {}) });
  const comparisonRecords = useMemo(
    () => (history.data ?? []).filter(item => selectedCompareIds.includes(item.id)),
    [history.data, selectedCompareIds],
  );
  const comparisonComparable = comparisonRecords.length >= 2
    && comparisonRecords.slice(1).every(item => samePeriodicThermalReference(comparisonRecords[0], item));
  const mutation = useMutation({
    mutationFn: () => {
      const reference = numeric(referenceCurrent), initial = numeric(initialCurrent);
      const ratio = numeric(resistanceRatio), rise = numeric(steadyRise);
      const ambient = numeric(ambientTemperature), limit = numeric(conductorLimit);
      if (!circuitId.trim() || reference === null || !Number.isFinite(reference) || reference <= 0
          || initial === null || !Number.isFinite(initial) || initial < 0
          || ratio === null || !Number.isFinite(ratio) || ratio <= 0 || ratio > 1
          || rise === null || !Number.isFinite(rise) || rise <= 0
          || ambient === null || !Number.isFinite(ambient) || ambient < -20 || ambient > 80
          || limit === null || !Number.isFinite(limit) || limit <= ambient || limit > 250
          || !temperatureLimitSource.trim() || !responseSource.trim() || !source.trim()) {
        throw new Error('请填写回路、参考电流、初始电流、电阻比、稳态温升、环境温度、导体温限及其来源。导体温限必须高于环境温度。');
      }
      const ratedResponse = response.map(row => ({ time_s: numeric(row.time_s), rise_k: numeric(row.rise_k) }));
      if (ratedResponse.some(row => row.time_s === null || row.rise_k === null || !Number.isFinite(row.time_s) || !Number.isFinite(row.rise_k))) {
        throw new Error('阶跃响应各节点必须填写有限的时间和温升数值。');
      }
      const points = ratedResponse as { time_s: number; rise_k: number }[];
      if (points.length < 2 || points[0].time_s !== 0 || points[0].rise_k !== 0
          || points.some((row, index) => index > 0 && (row.time_s <= points[index - 1].time_s || row.rise_k < points[index - 1].rise_k))
          || Math.abs(points[points.length - 1].rise_k - rise) > 1e-6 * Math.max(rise, 1)) {
        throw new Error('阶跃响应必须从(0 s, 0 K)开始，时间严格递增、温升不下降，末点等于声明稳态焦耳温升。');
      }
      const loadCycle = segments.map(row => ({ duration_s: numeric(row.duration_s), current_a: numeric(row.current_a) }));
      if (!loadCycle.length || loadCycle.some(row => row.duration_s === null || row.duration_s <= 0 || row.current_a === null || row.current_a < 0
          || !Number.isFinite(row.duration_s) || !Number.isFinite(row.current_a))) {
        throw new Error('每个周期分段都必须填写正持续时间和非负有限电流。');
      }
      return api.op<PeriodicRatingRecord>('periodic-rating.run', {
        circuit_id: circuitId.trim(), reference_current_a: reference, initial_current_a: initial,
        initial_to_reference_resistance_ratio: ratio, steady_joule_rise_k: rise,
        rated_response: points, load_cycle: loadCycle,
        response_source: responseSource.trim(), source: source.trim(),
        ambient_temperature_c: ambient, conductor_limit_c: limit,
        temperature_limit_source: temperatureLimitSource.trim(),
      });
    },
    onSuccess: async made => { setRecord(made); await history.refetch(); },
    onError: reportFailure,
  });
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
        throw new Error('FEM 工件的参考电流、初始电流、电阻比或稳态温升超出周期方法适用范围。');
      }
      const rated = points as { time_s: number; rise_k: number }[];
      if (rated.some((point, index) => !Number.isFinite(point.time_s) || !Number.isFinite(point.rise_k)
          || point.time_s <= 0 || point.rise_k <= 0
          || (index > 0 && (point.time_s <= rated[index - 1].time_s || point.rise_k < rated[index - 1].rise_k))
          || point.rise_k > steady)) {
        throw new Error('FEM 阶跃响应节点无效：时间必须递增、温升不得下降且不得超过稳态温升。');
      }
      if (Math.abs(rated[rated.length - 1].rise_k - steady) > 1e-6 * Math.max(steady, 1)) {
        throw new Error('FEM 响应末点尚未达到声明稳态温升；周期响应不对未观测尾部外推，请先提供完整稳态末点。');
      }
      setRecord(null);
      setCircuitId(value.circuit_id as string);
      setReferenceCurrent(String(value.reference_current_a));
      setInitialCurrent(String(value.initial_current_a));
      setResistanceRatio(String(value.initial_to_reference_resistance_ratio));
      setSteadyRise(String(steady));
      setResponse([
        { time_s: '0', rise_k: '0' },
        ...rated.map(point => ({ time_s: String(point.time_s), rise_k: String(point.rise_k) })),
      ]);
      setResponseSource(value.response_source as string);
      setSource(value.source as string);
    } catch (error) {
      reportFailure(error instanceof Error ? error : new Error(String(error)));
    }
  };
  const addPoint = () => setResponse(rows => [...rows, { time_s: '', rise_k: '' }]);
  const addSegment = () => setSegments(rows => [...rows, { duration_s: '', current_a: '' }]);
  if (history.isPending) return <RatingFrame creating><EmptyState icon="status/pending" title="正在读取周期计算记录" description="读取本机保存的 IEC 60853 周期温升工件。" /></RatingFrame>;
  return <RatingFrame creating>
    <PageHeader trail={[{ label: '载流量工程', onClick: () => void navigate({ to: '/workbench', search: { list: true } }) }]}
      title="周期负荷温升" actions={<><Badge variant="attention">IEC 60853 · 响应曲线子集</Badge><Button type="button" variant="outline" size="sm" onClick={() => void navigate({ to: '/emergency-rating' })}>应急负荷校核</Button></>} />
    <div className="min-h-0 flex-1 overflow-auto px-4 pb-8 sm:px-6">
      <div className="mx-auto grid w-full max-w-6xl gap-6 py-4 xl:grid-cols-[minmax(0,1fr)_minmax(380px,0.85fr)]">
        <form className="grid min-w-0 content-start gap-5" onSubmit={event => { event.preventDefault(); mutation.mutate(); }}>
          <section className="grid gap-3 border-b border-line pb-5">
            <div>
              <h2 className="m-0 text-base font-semibold">导入 FEM 热响应工件</h2>
              <p className="mt-1 text-sm text-ink-2">将 cablesim.simulation 的 x-cablesim.emergency-input 工件粘贴到这里，载入真实仿真阶跃响应；只有响应末点达到声明稳态温升时才接受。</p>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="periodic-fem-file">直接选择 FEM 导出的 JSON 文件</Label>
              <Input id="periodic-fem-file" type="file" accept=".json,application/json"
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
            <div><h2 className="m-0 text-base font-semibold">参考热响应</h2><p className="mt-1 text-sm text-ink-2">输入同一回路、同一参考电流下有来源的单位阶跃温升响应。不会根据电缆结构自动猜测热网络。</p></div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5"><Label htmlFor="periodic-circuit">回路标识</Label><Input id="periodic-circuit" placeholder="例如 circuit/c1" value={circuitId} onChange={event => setCircuitId(event.target.value)} /></div>
              <NumberField id="periodic-reference" label="参考电流" unit="A" value={referenceCurrent} onChange={setReferenceCurrent} />
              <NumberField id="periodic-initial" label="初始稳态电流" unit="A" value={initialCurrent} onChange={setInitialCurrent} />
              <NumberField id="periodic-resistance" label="初始 / 参考电阻比" unit="—" value={resistanceRatio} onChange={setResistanceRatio} />
              <NumberField id="periodic-rise" label="参考电流稳态焦耳温升" unit="K" value={steadyRise} onChange={setSteadyRise} />
            </div>
            <div className="flex items-center justify-between gap-2"><h3 className="m-0 text-sm font-semibold">阶跃响应节点</h3><Button type="button" variant="outline" size="sm" disabled={response.length >= 2000} onClick={addPoint}><Icon name="action/add" data-icon="inline-start" />添加节点</Button></div>
            {response.map((row, index) => <div key={index} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2">
              <NumberField id={'response-time-' + index} label={index === 0 ? '时间' : '时间'} unit="s" value={row.time_s}
                onChange={value => setResponse(rows => rows.map((item, i) => i === index ? { ...item, time_s: value } : item))} />
              <NumberField id={'response-rise-' + index} label="温升" unit="K" value={row.rise_k}
                onChange={value => setResponse(rows => rows.map((item, i) => i === index ? { ...item, rise_k: value } : item))} />
              <Button type="button" variant="ghost" size="sm" disabled={response.length <= 2} onClick={() => setResponse(rows => rows.filter((_, i) => i !== index))}>移除</Button>
            </div>)}
            <div className="grid gap-1.5"><Label htmlFor="periodic-response-source">阶跃响应来源</Label><Input id="periodic-response-source" value={responseSource} onChange={event => setResponseSource(event.target.value)} placeholder="厂家暂态试验、已验证热网络、标准附录算例等" /></div>
          </section>
          <section className="grid gap-3 border-b border-line pb-5">
            <div className="flex items-center justify-between gap-2"><div><h2 className="m-0 text-base font-semibold">周期负荷</h2><p className="mt-1 text-sm text-ink-2">按一个完整周期顺序填写各段有效值电流和持续时间。</p></div><Button type="button" variant="outline" size="sm" disabled={segments.length >= 100} onClick={addSegment}><Icon name="action/add" data-icon="inline-start" />添加分段</Button></div>
            {segments.map((row, index) => <div key={index} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2">
              <NumberField id={'segment-duration-' + index} label={'第 ' + (index + 1) + ' 段持续时间'} unit="s" value={row.duration_s}
                onChange={value => setSegments(rows => rows.map((item, i) => i === index ? { ...item, duration_s: value } : item))} />
              <NumberField id={'segment-current-' + index} label="负荷电流" unit="A" value={row.current_a}
                onChange={value => setSegments(rows => rows.map((item, i) => i === index ? { ...item, current_a: value } : item))} />
              <Button type="button" variant="ghost" size="sm" disabled={segments.length <= 1} onClick={() => setSegments(rows => rows.filter((_, i) => i !== index))}>移除</Button>
            </div>)}
          </section>
          <section className="grid gap-3">
            <div><h2 className="m-0 text-base font-semibold">温限评估与工况来源</h2><p className="mt-1 text-sm text-ink-2">温升计算使用已提供阶跃响应；环境温度与导体温限仅用于把周期峰值温升换算为绝对温度并核对裕度，不改变插件求解结果。</p></div>
            <div className="grid gap-3 sm:grid-cols-2">
              <NumberField id="periodic-ambient" label="阶跃响应环境温度" unit="°C" value={ambientTemperature} onChange={setAmbientTemperature} />
              <NumberField id="periodic-limit" label="导体最高允许温度" unit="°C" value={conductorLimit} onChange={setConductorLimit} />
            </div>
            <div className="grid gap-1.5"><Label htmlFor="periodic-limit-source">导体温限来源</Label><Input id="periodic-limit-source" value={temperatureLimitSource} onChange={event => setTemperatureLimitSource(event.target.value)} placeholder="电缆型号绝缘等级、适用标准或项目技术条件" /></div>
            <div className="grid gap-1.5"><Label htmlFor="periodic-source">工况及参数来源</Label><Input id="periodic-source" value={source} onChange={event => setSource(event.target.value)} placeholder="项目编号、试验报告、热模型版本、负荷曲线来源" /></div>
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" disabled={mutation.isPending}>{mutation.isPending ? <><Icon name="status/pending" />正在计算</> : <><Icon name="action/play" />计算周期稳态温升</>}</Button>
              <span className="text-xs text-ink-2">不输出周期载流量或过负荷许可。</span>
            </div>
          </section>
        </form>
        <aside className="grid min-w-0 content-start gap-5">
          {record ? <Summary record={record} /> : <div className="rounded-xl border border-line p-5">
            <h2 className="m-0 text-base font-semibold">方法边界</h2>
            <p className="mt-2 text-sm text-ink-2">基于给定单位阶跃温升响应的有限记忆线性叠加，按完整周期的负荷跳变计算周期稳态温升。</p>
            <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-ink-2">
              <li>阶跃响应必须从(0 s, 0 K)开始，并以声明稳态温升结束。</li>
              <li>只支持热独立回路，不自动推导电缆或管内热网络。</li>
              <li>不输出周期载流量、应急过负荷许可或短路热稳定结论。</li>
            </ul>
            <Badge variant="attention" className="mt-4">独立公开基准复算尚未完成</Badge>
          </div>}
          <div className="grid gap-2">
            <div className="flex items-center justify-between"><h2 className="m-0 text-sm font-semibold">最近周期计算</h2><Button type="button" variant="ghost" size="sm" onClick={() => void history.refetch()}>刷新</Button></div>
            {(history.data ?? []).slice(0, 8).map(item => {
              const selected = selectedCompareIds.includes(item.id);
              return <div key={item.id} className="flex items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2">
                <button type="button" onClick={() => setRecord(item)} className="flex min-w-0 flex-1 items-center justify-between gap-3 text-left">
                  <span className="min-w-0"><span className="block truncate text-sm font-medium">{item.input.circuit_id}</span><span className="block text-xs text-ink-2">{dateText(item.created)}</span></span>
                  <span className="shrink-0 text-sm font-semibold tabular-nums">{item.result.peak_temperature_rise_k.toFixed(2)} K</span>
                </button>
                <Button type="button" size="sm" variant={selected ? 'secondary' : 'ghost'}
                  disabled={!selected && selectedCompareIds.length >= 4}
                  onClick={() => setSelectedCompareIds(ids => selected ? ids.filter(id => id !== item.id) : [...ids, item.id])}>
                  {selected ? '已加入' : '对比'}
                </Button>
              </div>;
            })}
            {!history.data?.length && <p className="m-0 text-sm text-ink-2">暂无保存的周期计算记录。</p>}
          </div>
          {comparisonRecords.length > 0 && <section className="grid gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="m-0 text-sm font-semibold">周期工况对比</h2>
              <div className="flex items-center gap-2">
                <Badge variant="secondary">{comparisonRecords.length}/4</Badge>
                <Button type="button" variant="ghost" size="sm" onClick={() => setSelectedCompareIds([])}>清空</Button>
              </div>
            </div>
            {comparisonRecords.length >= 2 && <Badge variant={comparisonComparable ? 'success' : 'attention'}>
              {comparisonComparable ? '同一热响应与温限，可比较负荷周期' : '热响应或温限边界不同，不可直接排名'}
            </Badge>}
            <div className="overflow-x-auto rounded-lg border border-line">
              <table className="w-full min-w-[920px] text-xs">
                <thead className="bg-subtle/60 text-left text-ink-2"><tr>
                  <th className="px-3 py-2">记录 / 回路</th><th className="px-3 py-2">周期</th>
                  <th className="px-3 py-2">负荷分段</th><th className="px-3 py-2">峰值温升</th><th className="px-3 py-2">绝对峰值</th>
                  <th className="px-3 py-2">温度裕度</th><th className="px-3 py-2">峰值时刻</th>
                </tr></thead>
                <tbody>{comparisonRecords.map(item => {
                  const absolute = item.assessment
                    ? item.assessment.ambient_temperature_c + item.result.peak_temperature_rise_k : null;
                  const margin = item.assessment && absolute !== null
                    ? item.assessment.conductor_limit_c - absolute : null;
                  return <tr key={item.id} className="border-t border-line">
                    <td className="px-3 py-2"><span className="block font-medium">{item.input.circuit_id}</span><span className="text-ink-2">{item.id.slice(0, 18)}</span></td>
                    <td className="px-3 py-2 tabular-nums">{item.result.period_s.toFixed(1)} s</td>
                    <td className="max-w-[240px] px-3 py-2 text-ink-2">{item.input.load_cycle.map((segment, index) => `${index + 1}) ${segment.duration_s.toFixed(1)} s × ${segment.current_a.toFixed(1)} A`).join(' · ')}</td>
                    <td className="px-3 py-2 font-semibold tabular-nums">{item.result.peak_temperature_rise_k.toFixed(2)} K</td>
                    <td className="px-3 py-2 tabular-nums">{absolute === null ? '未评估' : absolute.toFixed(2) + ' °C'}</td>
                    <td className="px-3 py-2 tabular-nums">{margin === null ? '未评估' : margin.toFixed(2) + ' K'}</td>
                    <td className="px-3 py-2 tabular-nums">{item.result.peak_time_in_cycle_s.toFixed(2)} s</td>
                  </tr>;
                })}</tbody>
              </table>
            </div>
            <p className="m-0 text-xs text-ink-2">对比仅读取不可变运行记录。只有回路、参考电流、初始状态、电阻比、稳态温升、阶跃响应数值及来源、插件/方法版本和温限边界一致时，才适合比较不同周期负荷的温升差异。</p>
          </section>}
        </aside>
      </div>
    </div>
  </RatingFrame>;
}
