import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { reportFailure } from '@/components/notice';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { PageHeader } from '@/kit/workbench/page';
import { EmptyState } from '@/kit/workbench/premise';
import { Icon } from '@/kit/icon';
import { api } from '@/state/api';
import { useLibrary } from '@/state/queries';
import { RatingFrame } from './frame';

type AirRatingRecord = {
  schema: string; id: string; created: string;
  model: { id: string; name: string; version: string; source?: string; content_sha256?: string };
  run: { plugin_version?: string; method_version?: string; manifest_sha256?: string };
  case: { evidence?: { method_basis?: string } };
  parameters: {
    source?: string; ks: number; kp: number; eddy: string; air_support: string; wall_clearance_m: number;
    direct_solar: boolean; solar_surface_material?: string; solar_absorption_coefficient?: number;
    solar_absorption_source?: string; solar_irradiance_w_m2?: number; target_current_a?: number;
  };
  document: { circuits: { bonding: { kind: string } }[] };
  conditions: { ambient_temperature_c: number; frequency_hz: number };
  result: {
    method: string; method_version: string; engineering_approval: boolean;
    limitations: string[];
    rating: {
      ampacity_a: number; conductor_limit_c: number; ambient_temperature_c: number;
      surface_temperature_c: number; sheath_temperature_c: number;
      t1_k_m_w: number; t3_k_m_w: number; t4_air_k_m_w: number;
      ac_resistance_ohm_m: number; capacitance_f_m: number; dielectric_loss_w_m: number;
      conductor_loss_w_m: number; sheath_loss_w_m: number; total_loss_w_m: number;
      lambda1: number; heat_transfer_coefficient: number; diameter_m: number;
      iterations: number; history: { iteration: number; current_a: number; surface_temperature_rise_k: number }[];
    };
    operating?: { status: string; current_a: number; conductor_temperature_c?: number | null; temperature_margin_k?: number | null } | null;
  };
};

const numberValue = (value: string) => value.trim() === '' ? null : Number(value);
const dateText = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
};

type AirSensitivityPoint = {
  ambient_temperature_c: number;
  ampacity_a?: number;
  run_id?: string;
  status: 'succeeded' | 'refused';
  message?: string;
};
type AirLoadPoint = {
  current_a: number;
  conductor_temperature_c?: number;
  temperature_margin_k?: number;
  run_id?: string;
  status: 'succeeded' | 'refused';
  message?: string;
};

function SensitivityChart({ rows }: { rows: AirSensitivityPoint[] }) {
  const points = rows.filter((row): row is AirSensitivityPoint & { ampacity_a: number } =>
    row.status === 'succeeded' && typeof row.ampacity_a === 'number' && Number.isFinite(row.ampacity_a));
  if (points.length < 2) return null;
  const ordered = [...points].sort((a, b) => a.ambient_temperature_c - b.ambient_temperature_c);
  const minX = ordered[0].ambient_temperature_c, maxX = ordered[ordered.length - 1].ambient_temperature_c;
  const minY = Math.min(...ordered.map(row => row.ampacity_a)), maxY = Math.max(...ordered.map(row => row.ampacity_a));
  const xRange = Math.max(maxX - minX, 1), yRange = Math.max(maxY - minY, 1e-6);
  const plotted = ordered.map(row => ({
    ...row,
    x: 42 + ((row.ambient_temperature_c - minX) / xRange) * 536,
    y: 118 - ((row.ampacity_a - minY) / yRange) * 84,
  }));
  const path = plotted.map((row, index) => (index ? 'L' : 'M') + row.x.toFixed(1) + ' ' + row.y.toFixed(1)).join(' ');
  return <div className="rounded-lg border border-line bg-subtle/40 p-3">
    <div className="mb-2 flex items-center justify-between gap-2 text-sm">
      <span className="font-medium">环境温度敏感性</span>
      <span className="text-xs text-ink-2">每个点均为独立插件重算</span>
    </div>
    <svg viewBox="0 0 620 150" role="img" aria-label="环境温度与允许电流的真实计算敏感性曲线" className="h-36 w-full">
      <path d="M42 34 H578 M42 76 H578 M42 118 H578" stroke="currentColor" opacity=".12" fill="none" />
      <path d={path} stroke="currentColor" strokeWidth="2.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      {plotted.map(row => <g key={row.ambient_temperature_c}>
        <circle cx={row.x} cy={row.y} r="4.5" fill="currentColor">
          <title>{row.ambient_temperature_c.toFixed(1)} °C · {row.ampacity_a.toFixed(1)} A</title>
        </circle>
      </g>)}
      <text x="42" y="143" fontSize="10" fill="currentColor" opacity=".65">{minX.toFixed(1)} °C</text>
      <text x="578" y="143" fontSize="10" textAnchor="end" fill="currentColor" opacity=".65">{maxX.toFixed(1)} °C</text>
      <text x="42" y="25" fontSize="10" fill="currentColor" opacity=".65">{maxY.toFixed(1)} A</text>
      <text x="42" y="132" fontSize="10" fill="currentColor" opacity=".65">{minY.toFixed(1)} A</text>
    </svg>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {ordered.map(row => <div key={row.ambient_temperature_c} className="rounded-md border border-line bg-surface px-2 py-1.5 text-xs">
        <div className="text-ink-2 tabular-nums">{row.ambient_temperature_c.toFixed(1)} °C</div>
        <div className="font-semibold tabular-nums">{row.ampacity_a.toFixed(1)} A</div>
      </div>)}
    </div>
  </div>;
}
function FieldInput({ id, label, value, onChange, unit, placeholder, step = 'any' }: {
  id: string; label: string; value: string; onChange: (value: string) => void; unit: string; placeholder?: string; step?: string;
}) {
  return <div className="grid gap-1.5">
    <Label htmlFor={id}>{label} <span className="text-ink-2 font-normal">({unit})</span></Label>
    <Input id={id} type="number" inputMode="decimal" step={step} value={value} placeholder={placeholder ?? '请输入'} onChange={event => onChange(event.target.value)} />
  </div>;
}
function Choice({ id, label, value, onChange, placeholder, options }: {
  id: string; label: string; value: string; onChange: (value: string) => void; placeholder: string; options: { value: string; label: string }[];
}) {
  return <div className="grid gap-1.5">
    <Label htmlFor={id}>{label}</Label>
    <Select value={value} onValueChange={value => value && onChange(value)}>
      <SelectTrigger id={id} className="w-full"><SelectValue placeholder={placeholder} /></SelectTrigger>
      <SelectContent>{options.map(option => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
    </Select>
  </div>;
}
function ConvergenceChart({ history }: { history: AirRatingRecord['result']['rating']['history'] }) {
  if (history.length < 2) return null;
  const values = history.map(row => row.current_a);
  const min = Math.min(...values), max = Math.max(...values), span = Math.max(max - min, 1e-9);
  const points = values.map((value, index) => [32 + index * (560 / (values.length - 1)), 120 - ((value - min) / span) * 90] as const);
  const path = points.map((point, index) => (index ? 'L' : 'M') + point[0].toFixed(1) + ' ' + point[1].toFixed(1)).join(' ');
  return <div className="rounded-lg border border-line bg-subtle/40 p-3">
    <div className="mb-2 flex items-center justify-between gap-2 text-sm"><span className="font-medium">载流量迭代收敛</span><span className="text-ink-2 tabular-nums">{history.length} 次迭代</span></div>
    <svg viewBox="0 0 620 150" role="img" aria-label="每次迭代的载流量收敛曲线" className="h-36 w-full">
      <path d="M32 30 H592 M32 75 H592 M32 120 H592" stroke="currentColor" opacity=".12" fill="none" />
      <path d={path} stroke="currentColor" strokeWidth="2.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={points[points.length - 1][0]} cy={points[points.length - 1][1]} r="4" fill="currentColor" />
      <text x="32" y="144" fontSize="10" fill="currentColor" opacity=".65">第 1 次</text>
      <text x="592" y="144" fontSize="10" textAnchor="end" fill="currentColor" opacity=".65">第 {history.length} 次</text>
    </svg>
    <div className="flex justify-between text-xs text-ink-2 tabular-nums"><span>{min.toFixed(2)} A</span><span>{max.toFixed(2)} A</span></div>
  </div>;
}
function escapeReportHtml(value: unknown): string {
  const escaped: Record<string, string> = {
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  };
  return String(value ?? '').replace(/[&<>"']/g, character => escaped[character] ?? character);
}

function downloadAirReport(record: AirRatingRecord, sensitivity: AirSensitivityPoint[], loadSensitivity: AirLoadPoint[]) {
  const rated = record.result.rating;
  const summary = [
    ['电缆型号', record.model.name],
    ['型号版本', record.model.version],
    ['型号来源', record.model.source ?? '未记录'],
    ['环境空气温度', `${rated.ambient_temperature_c.toFixed(1)} °C`],
    ['导体温度限值', `${rated.conductor_limit_c.toFixed(1)} °C`],
    ['允许电流', `${rated.ampacity_a.toFixed(2)} A`],
    ['保存负荷电流', typeof record.parameters.target_current_a === 'number' ? `${record.parameters.target_current_a.toFixed(2)} A` : '未记录'],
    ['运行导体温度', typeof record.result.operating?.conductor_temperature_c === 'number' ? `${record.result.operating.conductor_temperature_c.toFixed(2)} °C` : '未计算'],
    ['运行温度裕度', typeof record.result.operating?.temperature_margin_k === 'number' ? `${record.result.operating.temperature_margin_k.toFixed(2)} K` : '未计算'],
    ['外部空气热阻 T₄', `${rated.t4_air_k_m_w.toFixed(5)} K·m/W`],
    ['内部热阻 T₁', `${rated.t1_k_m_w.toFixed(5)} K·m/W`],
    ['外护层热阻 T₃', `${rated.t3_k_m_w.toFixed(5)} K·m/W`],
    ['导体损耗', `${rated.conductor_loss_w_m.toFixed(4)} W/m`],
    ['护套损耗', `${rated.sheath_loss_w_m.toFixed(4)} W/m`],
    ['介质损耗', `${rated.dielectric_loss_w_m.toFixed(4)} W/m`],
    ['总损耗', `${rated.total_loss_w_m.toFixed(4)} W/m`],
    ['插件版本', record.run.plugin_version ?? '未记录'],
    ['方法版本', record.run.method_version ?? record.result.method_version ?? '未记录'],
    ['插件清单 SHA-256', record.run.manifest_sha256 ?? '未记录'],
    ['型号内容 SHA-256', record.model.content_sha256 ?? '未记录'],
    ['运行记录 ID', record.id],
    ['计算时间', record.created],
  ];
  const table = summary.map(([label, value]) =>
    `<tr><th>${escapeReportHtml(label)}</th><td>${escapeReportHtml(value)}</td></tr>`).join('');
  const limitations = record.result.limitations.map(item => `<li>${escapeReportHtml(item)}</li>`).join('');
  const sensitivityRows = sensitivity.map(row => `<tr><td>${row.ambient_temperature_c.toFixed(1)} °C</td><td>${row.status === 'succeeded' && typeof row.ampacity_a === 'number' ? `${row.ampacity_a.toFixed(2)} A` : '拒算'}</td><td>${escapeReportHtml(row.run_id ?? row.message ?? '—')}</td></tr>`).join('');
  const loadRows = loadSensitivity.map(row => `<tr><td>${row.current_a.toFixed(2)} A</td><td>${row.status === 'succeeded' && typeof row.conductor_temperature_c === 'number' ? `${row.conductor_temperature_c.toFixed(2)} °C` : '拒算'}</td><td>${typeof row.temperature_margin_k === 'number' ? `${row.temperature_margin_k.toFixed(2)} K` : '—'}</td><td>${escapeReportHtml(row.run_id ?? row.message ?? '—')}</td></tr>`).join('');
  const inputs = escapeReportHtml(JSON.stringify({
    model: record.model, document: record.document, parameters: record.parameters, conditions: record.conditions,
  }, null, 2));
  const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>空气敷设载流量计算书 · ${escapeReportHtml(record.model.name)}</title>
<style>
:root{color-scheme:light;font-family:Arial,"Microsoft YaHei",sans-serif;color:#24343a;background:#f4f6f5}
body{margin:0;padding:32px}.sheet{max-width:980px;margin:auto;background:#fff;padding:42px 48px;box-shadow:0 8px 32px #18353b12}
h1{font-size:26px;margin:0 0 8px}h2{font-size:16px;margin:30px 0 10px;border-bottom:1px solid #dce5e1;padding-bottom:8px}
.muted{color:#66777a;font-size:12px}.notice{padding:12px 14px;background:#fff5df;border-left:4px solid #d79b39;margin:18px 0;font-size:13px}
table{width:100%;border-collapse:collapse;font-size:13px}th,td{text-align:left;padding:9px 11px;border-bottom:1px solid #e8eeeb}th{width:32%;font-weight:600;color:#53686b;background:#f7f9f8}
li{margin:7px 0;font-size:13px;line-height:1.55}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f6f8f7;padding:14px;font-size:11px;line-height:1.5}
button{border:0;background:#2d7f80;color:#fff;padding:10px 16px;border-radius:7px;cursor:pointer;margin-bottom:18px}
@media print{body{padding:0;background:#fff}.sheet{box-shadow:none;padding:12mm;max-width:none}button{display:none}h2{break-after:avoid}table,pre{break-inside:avoid}}
</style></head><body><main class="sheet">
<button onclick="window.print()">打印 / 另存为 PDF</button>
<h1>IEC 60287 空气敷设载流量计算书</h1>
<p class="muted">方法：IEC 60287-1-1:2023 + IEC 60287-2-1:2023 §4.2.1 · 记录：${escapeReportHtml(record.id)}</p>
<div class="notice"><strong>验证状态：</strong>本空气敷设方法尚未完成独立公开基准复算。本计算书为可追溯的插件运行记录，不构成工程审批或运行许可。</div>
<h2>一、计算结果摘要</h2><table><tbody>${table}</tbody></table>
<h2>二、环境温度敏感性</h2>
${sensitivity.length ? `<table><thead><tr><th>环境温度</th><th>允许电流</th><th>运行记录 / 拒算原因</th></tr></thead><tbody>${sensitivityRows}</tbody></table>` : '<p class="muted">本次未执行敏感性扫描。</p>'}
<h2>三、负荷温升敏感性</h2>
${loadSensitivity.length ? `<table><thead><tr><th>负荷电流</th><th>导体温度</th><th>温度裕度</th><th>运行记录 / 拒算原因</th></tr></thead><tbody>${loadRows}</tbody></table>` : '<p class="muted">本次未执行负荷温升扫描。</p>'}
<h2>四、方法适用限制</h2><ul>${limitations}</ul>
<h2>五、完整输入快照</h2><pre>${inputs}</pre>
<p class="muted">本报告由 CableSimPro Studio 根据不可变运行记录生成。数值、来源、插件版本和输入快照均应结合项目设计文件复核。</p>
</main></body></html>`;
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `air-rating-${record.id}.html`;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function AirComparison({ records, onRemove, onClear }: {
  records: AirRatingRecord[];
  onRemove: (id: string) => void;
  onClear: () => void;
}) {
  if (!records.length) return null;
  const base = records[0];
  const sameBoundary = records.every(record =>
    record.conditions.frequency_hz === base.conditions.frequency_hz
    && record.conditions.ambient_temperature_c === base.conditions.ambient_temperature_c
    && record.parameters.target_current_a === base.parameters.target_current_a
    && record.result.rating.conductor_limit_c === base.result.rating.conductor_limit_c
    && record.parameters.ks === base.parameters.ks
    && record.parameters.kp === base.parameters.kp
    && record.parameters.eddy === base.parameters.eddy
    && record.parameters.air_support === base.parameters.air_support
    && record.parameters.wall_clearance_m === base.parameters.wall_clearance_m
    && record.parameters.direct_solar === base.parameters.direct_solar
    && record.parameters.solar_surface_material === base.parameters.solar_surface_material
    && record.parameters.solar_absorption_coefficient === base.parameters.solar_absorption_coefficient
    && record.parameters.solar_irradiance_w_m2 === base.parameters.solar_irradiance_w_m2
    && record.document.circuits?.[0]?.bonding?.kind === base.document.circuits?.[0]?.bonding?.kind);
  const maximum = Math.max(...records.map(record => record.result.rating.ampacity_a), 1e-9);
  return <section className="grid min-w-0 gap-3 border-b border-line pb-5" aria-labelledby="air-comparison-title">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h2 id="air-comparison-title" className="m-0 text-base font-semibold">方案对比</h2>
        <p className="mt-1 text-xs text-ink-2">基于已保存的真实运行记录 · {records.length} 个方案</p>
      </div>
      <Button type="button" variant="ghost" size="sm" onClick={onClear}>清空对比</Button>
    </div>
    <div className={sameBoundary ? "text-xs text-ink-2" : "rounded-md border border-line bg-subtle/50 px-3 py-2 text-xs text-ink-2"}>
      {sameBoundary
        ? "环境、电气和敷设边界一致；可用于同工况型号方案对比。"
        : "所选方案的环境、电气或敷设条件存在差异；仅比较各自工况结果，不应直接作为型号排名。"}
    </div>
    <div className="overflow-x-auto rounded-lg border border-line">
      <table className="w-full min-w-[800px] text-sm">
        <thead className="bg-subtle/60 text-left text-xs text-ink-2">
          <tr><th className="px-3 py-2">型号 / 工况</th><th className="px-3 py-2">允许电流</th><th className="px-3 py-2">导体温限</th><th className="px-3 py-2">环境</th><th className="px-3 py-2">负荷</th><th className="px-3 py-2">T₄</th><th className="px-3 py-2">总损耗</th><th className="px-3 py-2">温度裕度</th><th className="px-3 py-2"></th></tr>
        </thead>
        <tbody>
          {records.map(record => {
            const rating = record.result.rating;
            const operating = record.result.operating;
            const load = record.parameters.target_current_a;
            const bonding = record.document.circuits?.[0]?.bonding?.kind;
            const solarMaterial = record.parameters.solar_surface_material;
            const solarSigma = solarMaterial === 'bitumen_jute' || solarMaterial === 'cr' ? 0.8
              : solarMaterial === 'pvc' ? 0.6 : solarMaterial === 'pe' ? 0.4
                : solarMaterial === 'other' ? record.parameters.solar_absorption_coefficient : undefined;
            return <tr key={record.id} className="border-t border-line align-top">
              <td className="px-3 py-2">
                <div className="font-medium">{record.model.name}</div>
                <div className="text-xs text-ink-2">{record.model.version} · {bonding === 'single_point' ? '单点接地' : bonding === 'both_ends' ? '两端接地' : '接地未知'}</div>
                <div className="text-xs text-ink-2">{record.parameters.direct_solar
                  ? `日照 ${solarMaterial ?? '未记录'} · σ=${solarSigma?.toFixed(2) ?? '—'} · ${record.parameters.solar_irradiance_w_m2?.toFixed(0) ?? '—'} W/m²`
                  : '遮阳'} · {record.parameters.air_support === 'ladder_cleats' ? '非连续梯架/夹具' : record.parameters.air_support}</div>
              </td>
              <td className="px-3 py-2">
                <div className="font-semibold tabular-nums">{rating.ampacity_a.toFixed(1)} A</div>
                <div className="mt-1 h-1.5 w-24 overflow-hidden rounded-full bg-subtle">
                  <div className="h-full rounded-full bg-current" style={{ width: `${Math.max(0, Math.min(100, rating.ampacity_a / maximum * 100))}%` }} />
                </div>
              </td>
              <td className="px-3 py-2 tabular-nums">{rating.conductor_limit_c.toFixed(1)} °C</td>
              <td className="px-3 py-2 tabular-nums">{rating.ambient_temperature_c.toFixed(1)} °C</td>
              <td className="px-3 py-2 tabular-nums">{typeof load === 'number' ? `${load.toFixed(1)} A` : '—'}</td>
              <td className="px-3 py-2 tabular-nums">{rating.t4_air_k_m_w.toFixed(4)} K·m/W</td>
              <td className="px-3 py-2 tabular-nums">{rating.total_loss_w_m.toFixed(2)} W/m</td>
              <td className="px-3 py-2 tabular-nums">{operating?.status === 'within_limit' && typeof operating.temperature_margin_k === 'number'
                ? `${operating.temperature_margin_k.toFixed(1)} K`
                : operating?.status === 'above_limit' ? '负荷超限' : '—'}</td>
              <td className="px-3 py-2"><Button type="button" variant="ghost" size="sm" onClick={() => onRemove(record.id)}>移除</Button></td>
            </tr>;
          })}
        </tbody>
      </table>
    </div>
  </section>;
}

function LoadTemperatureChart({ rows }: { rows: AirLoadPoint[] }) {
  const points = rows.filter((row): row is AirLoadPoint & { conductor_temperature_c: number } =>
    row.status === 'succeeded' && typeof row.conductor_temperature_c === 'number' && Number.isFinite(row.conductor_temperature_c));
  if (points.length < 2) return null;
  const ordered = [...points].sort((a, b) => a.current_a - b.current_a);
  const minX = ordered[0].current_a, maxX = ordered[ordered.length - 1].current_a;
  const minY = Math.min(...ordered.map(row => row.conductor_temperature_c));
  const maxY = Math.max(...ordered.map(row => row.conductor_temperature_c));
  const xRange = Math.max(maxX - minX, 1e-6), yRange = Math.max(maxY - minY, 1e-6);
  const plotted = ordered.map(row => ({
    ...row,
    x: 42 + ((row.current_a - minX) / xRange) * 536,
    y: 118 - ((row.conductor_temperature_c - minY) / yRange) * 84,
  }));
  const path = plotted.map((row, index) => (index ? 'L' : 'M') + row.x.toFixed(1) + ' ' + row.y.toFixed(1)).join(' ');
  return <div className="rounded-lg border border-line bg-subtle/40 p-3">
    <div className="mb-2 flex items-center justify-between gap-2 text-sm">
      <span className="font-medium">负荷—导体温度曲线</span>
      <span className="text-xs text-ink-2">每个点均为独立插件重算</span>
    </div>
    <svg viewBox="0 0 620 150" role="img" aria-label="负荷电流与导体稳态温度的真实计算曲线" className="h-36 w-full">
      <path d="M42 34 H578 M42 76 H578 M42 118 H578" stroke="currentColor" opacity=".12" fill="none" />
      <path d={path} stroke="currentColor" strokeWidth="2.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      {plotted.map(row => <g key={row.current_a}>
        <circle cx={row.x} cy={row.y} r="4.5" fill="currentColor">
          <title>{row.current_a.toFixed(1)} A · {row.conductor_temperature_c.toFixed(1)} °C</title>
        </circle>
      </g>)}
      <text x="42" y="143" fontSize="10" fill="currentColor" opacity=".65">{minX.toFixed(1)} A</text>
      <text x="578" y="143" fontSize="10" textAnchor="end" fill="currentColor" opacity=".65">{maxX.toFixed(1)} A</text>
      <text x="42" y="25" fontSize="10" fill="currentColor" opacity=".65">{maxY.toFixed(1)} °C</text>
      <text x="42" y="132" fontSize="10" fill="currentColor" opacity=".65">{minY.toFixed(1)} °C</text>
    </svg>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {ordered.map(row => <div key={row.current_a} className="rounded-md border border-line bg-surface px-2 py-1.5 text-xs">
        <div className="text-ink-2 tabular-nums">{row.current_a.toFixed(1)} A</div>
        <div className="font-semibold tabular-nums">{row.conductor_temperature_c.toFixed(1)} °C</div>
        {typeof row.temperature_margin_k === 'number' && <div className="text-ink-2 tabular-nums">裕度 {row.temperature_margin_k.toFixed(1)} K</div>}
      </div>)}
    </div>
  </div>;
}

function ResultView({ record, sensitivity, sensitivityPending, onRunSensitivity, loadSensitivity, loadPending, onRunLoad }: {
  record: AirRatingRecord; sensitivity: AirSensitivityPoint[]; sensitivityPending: boolean; onRunSensitivity: () => void;
  loadSensitivity: AirLoadPoint[]; loadPending: boolean; onRunLoad: () => void;
}) {
  const result = record.result, rated = result.rating, operating = result.operating;
  const metric = (label: string, value: string, unit: string) => <div className="min-w-0 border-b border-line py-3">
    <div className="text-xs text-ink-2">{label}</div><div className="mt-1 truncate text-lg font-semibold tabular-nums">{value} <span className="text-xs font-normal text-ink-2">{unit}</span></div>
  </div>;
  return <section className="grid min-w-0 gap-4" aria-labelledby="air-result-title">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div><h2 id="air-result-title" className="m-0 text-base font-semibold">计算结果</h2><p className="mt-1 text-sm text-ink-2">{record.model.name} · {record.model.version} · {dateText(record.created)}</p></div>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="attention">方法尚未完成独立基准验证</Badge>
        <Button type="button" variant="outline" size="sm" onClick={onRunSensitivity} disabled={sensitivityPending || loadPending}>
          {sensitivityPending ? <><Icon name="status/pending" />正在逐点重算</> : '环境温度敏感性'}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={onRunLoad} disabled={loadPending || sensitivityPending}>
          {loadPending ? <><Icon name="status/pending" />正在逐点重算</> : '负荷温升扫描'}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => downloadAirReport(record, sensitivity, loadSensitivity)}>
          导出计算书
        </Button>
      </div>
    </div>
    <div className="rounded-xl border border-line bg-surface p-4">
      <div className="text-sm text-ink-2">IEC 60287 空气敷设允许电流</div>
      <div className="mt-1 text-4xl font-semibold tabular-nums">{rated.ampacity_a.toFixed(1)} <span className="text-lg font-normal text-ink-2">A</span></div>
      <div className="mt-2 text-sm text-ink-2">导体温限 {rated.conductor_limit_c.toFixed(1)} °C · 环境 {rated.ambient_temperature_c.toFixed(1)} °C · 额定边界表面温度 {rated.surface_temperature_c.toFixed(1)} °C</div>
      {operating && <div className="mt-3 border-t border-line pt-3 text-sm">
        {operating.status === 'within_limit'
          ? <span>保存负荷 {operating.current_a.toFixed(1)} A：导体温度约 {operating.conductor_temperature_c?.toFixed(1)} °C，温度裕度 {operating.temperature_margin_k?.toFixed(1)} K。</span>
          : operating.status === 'above_limit'
            ? <span className="text-danger">保存负荷 {operating.current_a.toFixed(1)} A 超过该工况允许电流；未给出超限温度估算。</span>
            : <span>零负荷；仍可能存在介质损耗，本次未给出导体温度估算。</span>}
      </div>}
    </div>
    <div className="grid grid-cols-2 gap-x-5 sm:grid-cols-3">
      {metric('外部空气热阻 T₄', rated.t4_air_k_m_w.toFixed(4), 'K·m/W')}
      {metric('内部热阻 T₁', rated.t1_k_m_w.toFixed(4), 'K·m/W')}
      {metric('外护层热阻 T₃', rated.t3_k_m_w.toFixed(4), 'K·m/W')}
      {metric('导体损耗', rated.conductor_loss_w_m.toFixed(2), 'W/m')}
      {metric('护套损耗', rated.sheath_loss_w_m.toFixed(2), 'W/m')}
      {metric('介质损耗', rated.dielectric_loss_w_m.toFixed(3), 'W/m')}
      {metric('总损耗', rated.total_loss_w_m.toFixed(2), 'W/m')}
      {metric('交流电阻', rated.ac_resistance_ohm_m.toExponential(4), 'Ω/m')}
      {metric('护套损耗因数 λ₁', rated.lambda1.toFixed(5), '—')}
      {metric('热耗散系数 h', rated.heat_transfer_coefficient.toFixed(3), 'W/(m²·K⁵⁄⁴)')}
      {metric('电缆外径', (rated.diameter_m * 1000).toFixed(2), 'mm')}
      {metric('电容量', rated.capacitance_f_m.toExponential(4), 'F/m')}
    </div>
    <ConvergenceChart history={rated.history} />
    {loadSensitivity.length > 0 && <section className="grid gap-2">
      <LoadTemperatureChart rows={loadSensitivity} />
      {loadSensitivity.some(row => row.status === 'refused') && <div className="rounded-lg border border-line p-3 text-xs text-ink-2">
        {loadSensitivity.filter(row => row.status === 'refused').map(row =>
          <p key={row.current_a} className="m-0">负荷 {row.current_a.toFixed(1)} A：该工况拒算 — {row.message}</p>)}
      </div>}
      <p className="m-0 text-xs text-ink-2">扫描电流取允许电流的 25%、50%、75%、90% 和 100%，每个点重新执行同一插件并保存独立运行记录；不使用经验比例估算温度。</p>
    </section>}
    {sensitivity.length > 0 && <section className="grid gap-2">
      <SensitivityChart rows={sensitivity} />
      {sensitivity.some(row => row.status === 'refused') && <div className="rounded-lg border border-line p-3 text-xs text-ink-2">
        {sensitivity.filter(row => row.status === 'refused').map(row =>
          <p key={row.ambient_temperature_c} className="m-0">环境 {row.ambient_temperature_c.toFixed(1)} °C：该工况拒算 — {row.message}</p>)}
      </div>}
      <p className="m-0 text-xs text-ink-2">敏感性扫描采用当前保存记录的型号、电气参数、敷设边界与日照条件，按环境温度 ±5/±10 °C 重新运行同一插件；每个成功工况均保存为独立不可变运行记录。扫描不改变原始计算记录。</p>
    </section>}
    <details className="rounded-lg border border-line p-3">
      <summary className="cursor-pointer text-sm font-medium">方法依据、输入来源与适用限制</summary>
      <p className="mt-2 text-sm text-ink-2">{result.method} · 插件 {record.run.plugin_version ?? '—'} · 方法 {record.run.method_version ?? result.method_version}</p>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-ink-2">{result.limitations.map(item => <li key={item}>{item}</li>)}</ul>
      <p className="mt-2 text-sm">来源：{record.model.source ?? '未记录型号来源'}；{String(record.case.evidence?.method_basis ?? record.parameters.source ?? '未记录工况来源')}</p>
    </details>
  </section>;
}

export function AirRatingPage() {
  const navigate = useNavigate();
  const library = useLibrary();
  const models = useMemo(() => (library.data ?? []).filter(entry => entry.payload.cable_type.construction === 'single_core'), [library.data]);
  const [modelId, setModelId] = useState('');
  const model = models.find(entry => entry.id === modelId) ?? models[0];
  const [ambient, setAmbient] = useState(''), [current, setCurrent] = useState(''), [frequency, setFrequency] = useState('');
  const [bonding, setBonding] = useState(''), [ks, setKs] = useState(''), [kp, setKp] = useState('');
  const [eddy, setEddy] = useState(''), [support, setSupport] = useState(''), [wallClearance, setWallClearance] = useState(''), [solar, setSolar] = useState('');
  const [surface, setSurface] = useState(''), [irradiance, setIrradiance] = useState('1000');
  const [otherCoefficient, setOtherCoefficient] = useState(''), [otherSource, setOtherSource] = useState('');
  const [source, setSource] = useState('');
  const [record, setRecord] = useState<AirRatingRecord | null>(null);
  const [sensitivity, setSensitivity] = useState<AirSensitivityPoint[]>([]);
  const [loadSensitivity, setLoadSensitivity] = useState<AirLoadPoint[]>([]);
  const [selectedCompareIds, setSelectedCompareIds] = useState<string[]>([]);
  const history = useQuery({ queryKey: ['air-rating-runs'], queryFn: () => api.op<AirRatingRecord[]>('air-rating.list', {}) });
  const comparisonRecords = useMemo(
    () => (history.data ?? []).filter(item => selectedCompareIds.includes(item.id)),
    [history.data, selectedCompareIds],
  );
  useEffect(() => { if (models.length && !models.some(entry => entry.id === modelId)) setModelId(models[0].id); }, [models, modelId]);
  const mutation = useMutation({
    mutationFn: () => {
      const values = [ambient, current, frequency, ks, kp, irradiance, wallClearance].map(numberValue);
      const [ambientValue, currentValue, frequencyValue, ksValue, kpValue, irradianceValue, wallClearanceValue] = values;
      if (values.some(value => value === null || !Number.isFinite(value)) || ambientValue! < -20 || ambientValue! > 80
          || currentValue! < 0 || frequencyValue! <= 0 || ksValue! <= 0 || ksValue! > 1 || kpValue! <= 0 || kpValue! > 1
          || irradianceValue! <= 0 || irradianceValue! > 2000 || wallClearanceValue! <= 0 || !bonding || !eddy || !support || !solar || !source.trim()) {
        throw new Error('请完整填写环境温度、负荷、频率、ks/kp、接地方式、涡流模型、支承净距、日照和参数来源。');
      }
      if (solar === 'direct' && !surface) throw new Error('直射日照时必须选择表面材料。');
      if (solar === 'direct' && surface === 'other' && (numberValue(otherCoefficient) === null || !otherSource.trim())) {
        throw new Error('其他表面必须填写 0–1 的日照吸收系数和来源。');
      }
      return api.op<AirRatingRecord>('air-rating.run', {
        model_id: model!.id, ambient_temperature_c: ambientValue, current_a: currentValue, frequency_hz: frequencyValue,
        bonding, ks: ksValue, kp: kpValue, eddy, air_support: support, wall_clearance_m: wallClearanceValue, direct_solar: solar === 'direct',
        ...(solar === 'direct' ? {
          solar_surface_material: surface,
          ...(surface === 'other' ? { solar_absorption_coefficient: numberValue(otherCoefficient), solar_absorption_source: otherSource } : {}),
          solar_irradiance_w_m2: irradianceValue,
        } : {}),
        source,
      });
    },
    onSuccess: async made => { setRecord(made); setSensitivity([]); setLoadSensitivity([]); await history.refetch(); },
    onError: reportFailure,
  });
  const sensitivityMutation = useMutation({
    mutationFn: async () => {
      if (!record) throw new Error('请先完成一次空气敷设计算或打开已有运行记录。');
      const base = record.conditions.ambient_temperature_c;
      const current = record.parameters.target_current_a;
      const source = record.parameters.source;
      const bonding = record.document.circuits?.[0]?.bonding?.kind;
      if (typeof current !== 'number' || !Number.isFinite(current) || typeof source !== 'string' || !source.trim()
          || (bonding !== 'both_ends' && bonding !== 'single_point')) {
        throw new Error('保存记录缺少原始负荷电流、护套接地方式或来源，无法复现敏感性工况。');
      }
      const temperatures = [base - 10, base - 5, base, base + 5, base + 10]
        .filter(value => value >= -20 && value <= 80);
      if (temperatures.length < 2) throw new Error('当前环境温度接近方法输入边界，至少需要两个有效温度点才能进行敏感性分析。');
      const rows: AirSensitivityPoint[] = [];
      for (const temperature of temperatures) {
        try {
          const made = await api.op<AirRatingRecord>('air-rating.run', {
            model_id: record.model.id,
            ambient_temperature_c: temperature,
            current_a: current,
            frequency_hz: record.conditions.frequency_hz,
            bonding,
            ks: record.parameters.ks,
            kp: record.parameters.kp,
            eddy: record.parameters.eddy,
            air_support: record.parameters.air_support,
            wall_clearance_m: record.parameters.wall_clearance_m,
            direct_solar: record.parameters.direct_solar,
            ...(record.parameters.direct_solar ? {
              solar_surface_material: record.parameters.solar_surface_material,
              ...(record.parameters.solar_surface_material === 'other' ? {
                solar_absorption_coefficient: record.parameters.solar_absorption_coefficient,
                solar_absorption_source: record.parameters.solar_absorption_source,
              } : {}),
              solar_irradiance_w_m2: record.parameters.solar_irradiance_w_m2,
            } : {}),
            source: `${source} · 环境温度敏感性 ${temperature.toFixed(1)} °C`,
          });
          rows.push({ ambient_temperature_c: temperature, ampacity_a: made.result.rating.ampacity_a, run_id: made.id, status: 'succeeded' });
        } catch (error) {
          rows.push({ ambient_temperature_c: temperature, status: 'refused', message: error instanceof Error ? error.message : String(error) });
        }
      }
      return rows;
    },
    onSuccess: async rows => { setSensitivity(rows); await history.refetch(); },
    onError: reportFailure,
  });
  const loadSensitivityMutation = useMutation({
    mutationFn: async () => {
      if (!record) throw new Error('请先完成一次空气敷设计算或打开已有运行记录。');
      const ratedCurrent = record.result.rating.ampacity_a;
      const source = record.parameters.source;
      const bonding = record.document.circuits?.[0]?.bonding?.kind;
      if (!Number.isFinite(ratedCurrent) || ratedCurrent <= 0 || typeof source !== 'string' || !source.trim()
          || (bonding !== 'both_ends' && bonding !== 'single_point')) {
        throw new Error('保存记录缺少允许电流、护套接地方式或工况来源，无法复现负荷扫描。');
      }
      const currents = [0.25, 0.5, 0.75, 0.9, 1.0].map(fraction => ratedCurrent * fraction);
      const rows: AirLoadPoint[] = [];
      for (const current of currents) {
        try {
          const made = await api.op<AirRatingRecord>('air-rating.run', {
            model_id: record.model.id,
            ambient_temperature_c: record.conditions.ambient_temperature_c,
            current_a: current,
            frequency_hz: record.conditions.frequency_hz,
            bonding,
            ks: record.parameters.ks,
            kp: record.parameters.kp,
            eddy: record.parameters.eddy,
            air_support: record.parameters.air_support,
            wall_clearance_m: record.parameters.wall_clearance_m,
            direct_solar: record.parameters.direct_solar,
            ...(record.parameters.direct_solar ? {
              solar_surface_material: record.parameters.solar_surface_material,
              ...(record.parameters.solar_surface_material === 'other' ? {
                solar_absorption_coefficient: record.parameters.solar_absorption_coefficient,
                solar_absorption_source: record.parameters.solar_absorption_source,
              } : {}),
              solar_irradiance_w_m2: record.parameters.solar_irradiance_w_m2,
            } : {}),
            source: `${source} · 负荷温升扫描 ${current.toFixed(1)} A`,
          });
          const operating = made.result.operating;
          if (operating?.status === 'within_limit' && typeof operating.conductor_temperature_c === 'number'
              && Number.isFinite(operating.conductor_temperature_c)) {
            rows.push({ current_a: current, conductor_temperature_c: operating.conductor_temperature_c,
              temperature_margin_k: operating.temperature_margin_k ?? undefined, run_id: made.id, status: 'succeeded' });
          } else {
            rows.push({ current_a: current, run_id: made.id, status: 'refused',
              message: operating?.status === 'above_limit' ? '负荷超过允许电流；插件未提供超限温度估算。' : '插件未返回可用的导体运行温度。' });
          }
        } catch (error) {
          rows.push({ current_a: current, status: 'refused', message: error instanceof Error ? error.message : String(error) });
        }
      }
      return rows;
    },
    onSuccess: async rows => { setLoadSensitivity(rows); await history.refetch(); },
    onError: reportFailure,
  });
  if (library.isPending) return <RatingFrame creating><EmptyState icon="status/pending" title="正在读取型号库" description="载入可用于空气敷设计算的单芯型号。" /></RatingFrame>;
  if (library.error) return <RatingFrame creating><EmptyState icon="status/error" title="型号库读取失败" description={library.error.message} /></RatingFrame>;
  if (!models.length) return <RatingFrame creating><EmptyState icon="object/cable" title="没有可用的单芯型号" description="请先在型号库建立或导入单芯电缆，并补齐导体、绝缘、护套和外护层材料参数。" /></RatingFrame>;
  return <RatingFrame creating>
    <PageHeader trail={[{ label: '载流量工程', onClick: () => void navigate({ to: '/workbench', search: { list: true } }) }]}
      title="空气敷设载流量" actions={<><Badge variant="attention">IEC 方法 · 未完成独立基准验证</Badge><Button type="button" variant="outline" size="sm" onClick={() => void navigate({ to: '/periodic-rating' })}>周期负荷温升</Button><Button type="button" variant="outline" size="sm" onClick={() => void navigate({ to: '/emergency-rating' })}>应急负荷校核</Button><Button type="button" variant="outline" size="sm" onClick={() => void navigate({ to: '/library' })}>型号库短路校核</Button></>} />
    <div className="min-h-0 flex-1 overflow-auto px-4 pb-8 sm:px-6">
      <div className="mx-auto grid w-full max-w-6xl gap-6 py-4 xl:grid-cols-[minmax(0,1fr)_minmax(380px,0.85fr)]">
        <form className="grid min-w-0 content-start gap-5" onSubmit={event => { event.preventDefault(); mutation.mutate(); }}>
          <section className="grid gap-3 border-b border-line pb-5">
            <div><h2 className="m-0 text-base font-semibold">型号与电气参数</h2><p className="mt-1 text-sm text-ink-2">自动读取型号库的结构、材料、电阻率与额定温限；缺项会拒算。</p></div>
            <Choice id="air-model" label="电缆型号" value={modelId || model?.id || ''} onChange={setModelId} placeholder="选择型号"
              options={models.map(entry => ({ value: entry.id, label: entry.name + ' · ' + entry.version }))} />
            {model && <div className="rounded-lg bg-subtle/60 px-3 py-2 text-xs text-ink-2">来源：{model.source} · {model.summary.area_mm2} mm² · U₀ {model.summary.u0_v / 1000} kV · {model.state === 'factory' ? '厂家数据' : model.state === 'public' ? '公开资料' : '演示/参考资料'}</div>}
            <div className="grid gap-3 sm:grid-cols-2">
              <FieldInput id="air-frequency" label="系统频率" unit="Hz" value={frequency} onChange={setFrequency} />
              <FieldInput id="air-current" label="保存负荷电流" unit="A" value={current} onChange={setCurrent} />
              <FieldInput id="air-ks" label="集肤系数 ks" unit="—" value={ks} onChange={setKs} />
              <FieldInput id="air-kp" label="邻近系数 kp" unit="—" value={kp} onChange={setKp} />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Choice id="air-bonding" label="护套接地" value={bonding} onChange={setBonding} placeholder="选择接地方式" options={[{ value: 'both_ends', label: '两端接地' }, { value: 'single_point', label: '单点接地' }]} />
              <Choice id="air-eddy" label="护套涡流" value={eddy} onChange={setEddy} placeholder="选择损耗模型" options={[{ value: 'ignored', label: '忽略涡流（需有依据）' }, { value: 'trefoil', label: '接触品字形涡流' }]} />
            </div>
          </section>
          <section className="grid gap-3 border-b border-line pb-5">
            <div><h2 className="m-0 text-base font-semibold">敷设与环境热边界</h2><p className="mt-1 text-sm text-ink-2">首发范围为三根单芯电缆相切品字形，不把地下热阻或通用对流系数套用到空气。</p></div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Choice id="air-support" label="支承方式" value={support} onChange={setSupport} placeholder="选择 IEC 表3条件" options={[{ value: 'ladder_cleats', label: '非连续梯架 / 夹具（表3 条件3）' }]} />
              <FieldInput id="air-ambient" label="环境空气温度" unit="°C" value={ambient} onChange={setAmbient} />
              <FieldInput id="air-wall-clearance" label="至相邻墙面净距" unit="m" value={wallClearance} onChange={setWallClearance} />
            </div>
            <Choice id="air-solar" label="日照条件" value={solar} onChange={setSolar} placeholder="选择日照边界" options={[{ value: 'protected', label: '遮阳 / 无直接日照' }, { value: 'direct', label: '直接暴露于日照' }]} />
            {solar === 'direct' && <>
              <div className="grid gap-3 sm:grid-cols-2">
                <Choice id="air-solar-material" label="表面材料（IEC 表4）" value={surface} onChange={setSurface} placeholder="选择表面材料" options={[
                  { value: 'bitumen_jute', label: '沥青 / 黄麻包覆 · σ=0.8' }, { value: 'cr', label: '氯丁橡胶 CR · σ=0.8' },
                  { value: 'pvc', label: 'PVC · σ=0.6' }, { value: 'pe', label: 'PE · σ=0.4' }, { value: 'other', label: '其他（自定义且须有来源）' },
                ]} />
                <FieldInput id="air-irradiance" label="太阳辐照度" unit="W/m²" value={irradiance} onChange={setIrradiance} />
              </div>
              {surface === 'other' && <div className="grid gap-3 sm:grid-cols-2">
                <FieldInput id="air-sigma" label="日照吸收系数 σ" unit="—" value={otherCoefficient} onChange={setOtherCoefficient} />
                <div className="grid gap-1.5"><Label htmlFor="air-sigma-source">吸收系数来源</Label><Input id="air-sigma-source" value={otherSource} onChange={event => setOtherSource(event.target.value)} placeholder="厂家材料试验 / 测量资料" /></div>
              </div>}
              <p className="m-0 text-xs text-ink-2">1000 W/m² 是 IEC 对多数纬度给出的参考值；建议优先使用当地有来源的辐照数据。</p>
            </>}
          </section>
          <section className="grid gap-3">
            <div><h2 className="m-0 text-base font-semibold">输入来源</h2><p className="mt-1 text-sm text-ink-2">记录 ks/kp、接地方式、敷设几何、环境温度和日照参数的依据。</p></div>
            <div className="grid gap-1.5"><Label htmlFor="air-source">参数及工况来源</Label><Input id="air-source" value={source} onChange={event => setSource(event.target.value)} placeholder="厂家资料、现场测量、标准表格或设计条件编号" /></div>
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" disabled={mutation.isPending || sensitivityMutation.isPending || loadSensitivityMutation.isPending}>{mutation.isPending ? <><Icon name="status/pending" />正在计算</> : <><Icon name="action/play" />运行 IEC 空气载流量</>}</Button>
              <span className="text-xs text-ink-2">运行记录不可修改；未通过输入边界时明确拒算。</span>
            </div>
          </section>
        </form>
        <aside className="grid min-w-0 content-start gap-5">
          {record ? <ResultView record={record} sensitivity={sensitivity}
            sensitivityPending={sensitivityMutation.isPending || loadSensitivityMutation.isPending || mutation.isPending}
            onRunSensitivity={() => sensitivityMutation.mutate()}
            loadSensitivity={loadSensitivity}
            loadPending={loadSensitivityMutation.isPending || sensitivityMutation.isPending || mutation.isPending}
            onRunLoad={() => loadSensitivityMutation.mutate()} /> : <div className="rounded-xl border border-line p-5">
            <h2 className="m-0 text-base font-semibold">空气热边界模型</h2>
            <p className="mt-2 text-sm text-ink-2">IEC 60287-2-1:2023 §4.2.1.1 / §4.2.1.2。按表3选择支承条件，以热耗散系数 h 和表面温升迭代求 T₄；直接日照使用表4吸收系数和显式辐照度。</p>
            <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-ink-2"><li>三根等负荷单芯电缆接触品字形。</li><li>非连续梯架/夹具；至墙面净距不小于 0.5D*e。</li><li>单层、自然散热；无相邻热源。</li><li>不把等效热阻结果伪装成 FEM 温度场。</li></ul>
            <Badge variant="attention" className="mt-4">独立基准复算尚未完成</Badge>
          </div>}
          <AirComparison records={comparisonRecords}
            onRemove={id => setSelectedCompareIds(ids => ids.filter(value => value !== id))}
            onClear={() => setSelectedCompareIds([])} />
          <div className="grid gap-2">
            <div className="flex items-center justify-between"><h2 className="m-0 text-sm font-semibold">最近空气敷设计算</h2><Button variant="ghost" size="sm" onClick={() => void history.refetch()}>刷新</Button></div>
            {(history.data ?? []).slice(0, 8).map(item => {
              const selected = selectedCompareIds.includes(item.id);
              const full = selectedCompareIds.length >= 4 && !selected;
              return <div key={item.id} className="flex min-w-0 items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2">
                <button type="button" onClick={() => { setRecord(item); setSensitivity([]); setLoadSensitivity([]); }}
                  className="flex min-w-0 flex-1 items-center justify-between gap-3 text-left hover:text-ink">
                  <span className="min-w-0"><span className="block truncate text-sm font-medium">{item.model.name}</span><span className="block text-xs text-ink-2">{dateText(item.created)}</span></span>
                  <span className="shrink-0 text-sm font-semibold tabular-nums">{item.result.rating.ampacity_a.toFixed(1)} A</span>
                </button>
                <Button type="button" variant={selected ? "secondary" : "outline"} size="sm" disabled={full}
                  aria-pressed={selected}
                  onClick={() => setSelectedCompareIds(ids => selected ? ids.filter(value => value !== item.id) : ids.length >= 4 ? ids : [...ids, item.id])}>
                  {selected ? '已加入' : '对比'}
                </Button>
              </div>;
            })}
            {!history.isPending && !history.data?.length && <p className="m-0 text-sm text-ink-2">暂无保存的空气敷设运行记录。</p>}
            {history.data?.length ? <p className="m-0 text-xs text-ink-2">最多选择 4 条运行记录；点击型号打开结果，点击“对比”加入方案对比。</p> : null}
          </div>
        </aside>
      </div>
    </div>
  </RatingFrame>;
}
