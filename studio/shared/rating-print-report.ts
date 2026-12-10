// Serialize standalone printable HTML documents for live rating pages. The report is an
// independent offline file, with no dependencies on the application's UI or its theme.

export type AirRatingRecord = {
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
      iterations: number; history?: { iteration: number; current_a: number; surface_temperature_rise_k: number }[];
    };
    operating?: { status: string; current_a: number; conductor_temperature_c?: number | null; temperature_margin_k?: number | null } | null;
  };
};

/** Old air methods inverted the temperature bracket. Keep their immutable records, not their estimates. */
export function airOperatingSupported(record: Pick<AirRatingRecord, 'result' | 'run'>): boolean {
  const recorded = [record.run.method_version, record.result.method_version].filter((value): value is string => typeof value === 'string');
  return recorded.length > 0 && recorded.every(version => {
    const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
    return Boolean(match && (Number(match[1]) > 1 || (Number(match[1]) === 1 && (Number(match[2]) > 0 || Number(match[3]) >= 1))));
  });
}

export type AirSensitivityPoint = {
  ambient_temperature_c: number;
  ampacity_a?: number;
  run_id?: string;
  status: 'succeeded' | 'refused';
  message?: string;
};

export type AirLoadPoint = {
  current_a: number;
  conductor_temperature_c?: number;
  temperature_margin_k?: number;
  run_id?: string;
  status: 'succeeded' | 'refused';
  message?: string;
};

export type PeriodicRatingRecord = {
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
export type EmergencyCurvePoint = { time_s: number; rated_rise_k: number; permissible_current_a: number };
export type EmergencyDuration = {
  status: string;
  safe_duration_s?: number | null;
  estimated_time_s?: number | null;
  bracket_s?: [number, number] | null;
  observed_duration_s?: number | null;
};
export type EmergencyRatingRecord = {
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

export const secondsText = (value: number) => value >= 3600
  ? `${(value / 3600).toFixed(2)} h`
  : `${value.toFixed(1)} s`;


function escapeHtml(value: unknown): string {
  const escaped: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value ?? '').replace(/[&<>"']/g, character => escaped[character] ?? character);
}

function downloadHtml(filename: string, html: string) {
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename.replace(/[^A-Za-z0-9._-]/g, '_');
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const PRINT_STYLES = `
:root{color-scheme:light;font-family:Arial,"Microsoft YaHei",sans-serif;color:#24343a;background:#f4f6f5}
body{margin:0;padding:32px}.sheet{max-width:980px;margin:auto;background:#fff;padding:42px 48px;box-shadow:0 8px 32px #18353b12}
h1{font-size:26px;margin:0 0 8px}h2{font-size:16px;margin:30px 0 10px;border-bottom:1px solid #dce5e1;padding-bottom:8px}
.muted{color:#66777a;font-size:12px}.notice{padding:12px 14px;background:#fff5df;border-left:4px solid #d79b39;margin:18px 0;font-size:13px}
table{width:100%;border-collapse:collapse;font-size:13px;margin:10px 0 18px}th,td{text-align:left;padding:9px 11px;border-bottom:1px solid #e8eeeb}th{font-weight:600;color:#53686b;background:#f7f9f8}
li{margin:7px 0;font-size:13px;line-height:1.55}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f6f8f7;padding:14px;font-size:11px;line-height:1.5}
button{border:0;background:#2d7f80;color:#fff;padding:10px 16px;border-radius:7px;cursor:pointer;margin-bottom:18px}
@media print{body{padding:0;background:#fff}.sheet{box-shadow:none;padding:12mm;max-width:none}button{display:none}h2{break-after:avoid}table,pre{break-inside:avoid}}
`;

export function downloadAirReport(record: AirRatingRecord, sensitivity: AirSensitivityPoint[], loadSensitivity: AirLoadPoint[]) {
  const rated = record.result.rating;
  const legacyTemperature = record.result.operating?.status === 'within_limit' && !airOperatingSupported(record);
  const operation = legacyTemperature ? null : record.result.operating;
  const summary = [
    ['电缆型号', record.model.name],
    ['型号版本', record.model.version],
    ['型号来源', record.model.source ?? '未记录'],
    ['环境空气温度', `${rated.ambient_temperature_c.toFixed(1)} °C`],
    ['导体温度限值', `${rated.conductor_limit_c.toFixed(1)} °C`],
    ['允许电流', `${rated.ampacity_a.toFixed(2)} A`],
    ['保存负荷电流', typeof record.parameters.target_current_a === 'number' ? `${record.parameters.target_current_a.toFixed(2)} A` : '未记录'],
    ['运行导体温度', typeof operation?.conductor_temperature_c === 'number' ? `${operation.conductor_temperature_c.toFixed(2)} °C` : legacyTemperature ? '旧版估算已隐藏，请重新计算' : '未计算'],
    ['运行温度裕度', typeof operation?.temperature_margin_k === 'number' ? `${operation.temperature_margin_k.toFixed(2)} K` : '未计算'],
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
    `<tr><th>${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`).join('');
  const limitations = record.result.limitations.map(item => `<li>${escapeHtml(item)}</li>`).join('');
  const sensitivityRows = sensitivity.map(row => `<tr><td>${row.ambient_temperature_c.toFixed(1)} °C</td><td>${row.status === 'succeeded' && typeof row.ampacity_a === 'number' ? `${row.ampacity_a.toFixed(2)} A` : '拒算'}</td><td>${escapeHtml(row.run_id ?? row.message ?? '—')}</td></tr>`).join('');
  const loadRows = loadSensitivity.map(row => {
    const accepted = row.status === 'succeeded';
    const temperature = accepted && typeof row.conductor_temperature_c === 'number' ? `${row.conductor_temperature_c.toFixed(2)} °C` : '拒算';
    const margin = accepted && typeof row.temperature_margin_k === 'number' ? `${row.temperature_margin_k.toFixed(2)} K` : '—';
    return `<tr><td>${row.current_a.toFixed(1)} A</td><td>${temperature}</td><td>${margin}</td><td>${escapeHtml([row.run_id, row.message].filter(Boolean).join(' · ') || '—')}</td></tr>`;
  }).join('');
  const inputs = escapeHtml(JSON.stringify({
    model: record.model, document: record.document, parameters: record.parameters, conditions: record.conditions,
  }, null, 2));
  const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>空气敷设载流量计算书 · ${escapeHtml(record.model.name)}</title>
<style>${PRINT_STYLES}</style></head><body><main class="sheet">
<button onclick="window.print()">打印 / 另存为 PDF</button>
<h1>IEC 60287 空气敷设载流量计算书</h1>
<p class="muted">方法：IEC 60287-1-1:2023 + IEC 60287-2-1:2023 §4.2.1 · 记录：${escapeHtml(record.id)}</p>
<div class="notice"><strong>验证状态：</strong>本空气敷设方法尚未完成独立公开基准复算。本计算书为可追溯的插件运行记录，不构成工程审批或运行许可。</div>
<h2>一、计算结果摘要</h2><table><tbody>${table}</tbody></table>
<h2>二、环境温度敏感性</h2>
${sensitivity.length ? `<table><thead><tr><th>环境温度</th><th>允许电流</th><th>运行记录 / 拒算原因</th></tr></thead><tbody>${sensitivityRows}</tbody></table>` : '<p class="muted">本次未执行敏感性扫描。</p>'}
<h2>三、负荷温升扫描</h2>
${loadSensitivity.length ? `<table><thead><tr><th>负荷电流</th><th>导体温度</th><th>裕度</th><th>运行记录 / 拒算原因</th></tr></thead><tbody>${loadRows}</tbody></table>` : '<p class="muted">本次未执行负荷温升扫描。</p>'}
<h2>四、方法适用限制</h2><ul>${limitations}</ul>
<h2>五、完整输入快照</h2><pre>${inputs}</pre>
<p class="muted">本报告由 CableSimPro Studio 根据不可变运行记录生成。数值、来源、插件版本和输入快照均应结合项目设计文件复核。</p>
</main></body></html>`;
  downloadHtml(`air-rating-${record.id}.html`, html);
}

export function downloadPeriodicReport(record: PeriodicRatingRecord) {
  const input = record.input, result = record.result;
  const responseRows = input.rated_response.map(point =>
    `<tr><td>${point.time_s.toFixed(3)} s</td><td>${point.rise_k.toFixed(4)} K</td></tr>`).join('');
  const loadRows = input.load_cycle.map((row, index) =>
    `<tr><td>${index + 1}</td><td>${row.duration_s.toFixed(3)} s</td><td>${row.current_a.toFixed(3)} A</td></tr>`).join('');
  const peakRows = (result.segment_peaks ?? []).map(row =>
    `<tr><td>${row.segment}</td><td>${row.current_a.toFixed(2)} A</td><td>${row.temperature_rise_k.toFixed(3)} K</td><td>${row.peak_time_in_cycle_s.toFixed(3)} s</td></tr>`).join('');
  const cycleRows = (result.cycle_temperature_curve ?? []).map(row =>
    `<tr><td>${row.time_s.toFixed(3)} s</td><td>${row.temperature_rise_k.toFixed(4)} K</td>${record.assessment ? `<td>${(record.assessment.ambient_temperature_c + row.temperature_rise_k).toFixed(3)} °C</td>` : ''}</tr>`).join('');
  const cycleAbsoluteHeader = record.assessment ? '<th>导体绝对温度</th>' : '';
  const cycleResponseNote = typeof result.cycle_boundary_difference_k === 'number'
    ? `周期首末边界差：${result.cycle_boundary_difference_k.toExponential(3)} K；仅列出实际叠加采样节点。`
    : '此历史记录创建于周期温升—时间工件上线之前，未保存完整周期曲线。';
  const limitations = result.limitations.map(item => `<li>${escapeHtml(item)}</li>`).join('');
  const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>IEC 60853 周期负荷温升计算书 · ${escapeHtml(input.circuit_id)}</title>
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
<p class="muted">响应方法：给定额定阶跃响应的有限记忆线性叠加 · 记录：${escapeHtml(record.id)} · ${escapeHtml(record.created)}</p>
<div class="notice"><strong>方法边界：</strong>本工件只计算给定阶跃响应下的周期稳态温升，不生成电缆热网络、不输出周期载流量或过负荷许可，也不构成工程审批。</div>
<h2>一、周期稳态结果</h2>
<table><tbody>
<tr><th>回路</th><td>${escapeHtml(input.circuit_id)}</td></tr>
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
<tr><th>温限来源</th><td>${escapeHtml(record.assessment.source)}</td></tr>` : '<tr><th>温限校核</th><td>未记录；本记录仅为温升响应</td></tr>'}
<tr><th>插件 / 方法版本</th><td>${escapeHtml(record.run.plugin_version ?? '未记录')} / ${escapeHtml(record.run.method_version ?? '未记录')}</td></tr>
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
<p class="muted">阶跃响应来源：${escapeHtml(input.response_source)}；工况来源：${escapeHtml(input.source)}</p>
<h2>六、适用限制</h2><ul>${limitations}</ul>
<h2>七、完整输入快照</h2><pre>${escapeHtml(JSON.stringify(input, null, 2))}</pre>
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

export function downloadEmergencyReport(record: EmergencyRatingRecord) {
  const input = record.input, result = record.result;
  const hasOverload = typeof input.overload_current_a === 'number';
  const curveRows = (result.current_curve ?? []).map(row =>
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
