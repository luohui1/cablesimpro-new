// The calculation sheet: one self-contained, printable HTML file rendered from a run record.
// It only restates what the record holds; nothing is recomputed here.
import { BONDING_NAMES, compact, EDDY_NAMES, fixed, KIND_NAMES, LEVEL_NAMES, PHASE_NAMES, ROLE_NAMES, STATE_NAMES } from '../shared/format.ts';
import { fit, heat, sectionShape } from '../shared/geometry.ts';
import type { CableState, DomainDocument, RunRecord, Summary } from '../shared/types.ts';

const escape = (value: unknown): string => String(value ?? '').replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]!);
const cell = (value: unknown, numeric = false): string => `<td${numeric ? ' class="n"' : ''}>${escape(value)}</td>`;
const table = (head: string[], rows: string[][], numeric: number[] = []): string =>
  `<table><thead><tr>${head.map(item => `<th>${escape(item)}</th>`).join('')}</tr></thead><tbody>${rows.map(row =>
    `<tr>${row.map((item, index) => cell(item, numeric.includes(index))).join('')}</tr>`).join('')}</tbody></table>`;
const pairs = (rows: [string, unknown][]): string =>
  `<dl>${rows.filter(([, value]) => value !== undefined && value !== null && value !== '').map(([label, value]) =>
    `<div><dt>${escape(label)}</dt><dd>${escape(value)}</dd></div>`).join('')}</dl>`;
const list = (items: string[]): string => items.length ? `<ul>${items.map(item => `<li>${escape(item)}</li>`).join('')}</ul>` : '<p>无。</p>';

function cableName(id: string, document: DomainDocument): string {
  for (const circuit of document.circuits) {
    if (circuit.id === id) return circuit.label;
    const cable = circuit.cables.find(item => item.id === id);
    if (cable) return cable.phase === 'L1L2L3' ? circuit.label : `${circuit.label} · ${PHASE_NAMES[cable.phase] ?? cable.phase}`;
  }
  return id;
}

/** Installation envelope and temperature, not a drawing of the manufactured cross section. */
export function sectionSvg(document: DomainDocument, states: CableState[] = [], ambient = 0, width = 720, height = 320): string {
  const section = document.sections[0];
  const { cables, bounds } = sectionShape(document);
  const legend = 200;
  const groupTop = Math.max(...cables.map(cable => cable.z + cable.radius),
    ...(section.enclosures ?? []).map(duct => duct.z + (duct.outer_diameter ?? 0) / 2),
    section.backfill ? section.backfill.z + section.backfill.height / 2 : -Infinity);
  const pad = Math.max(.05, .28 * Math.max(bounds.right - bounds.left, groupTop - bounds.bottom));
  const view = fit({ left: bounds.left - pad, right: bounds.right + pad, bottom: bounds.bottom, top: Math.min(0, groupTop + pad) },
    width - legend, height, { top: 44, right: 16, bottom: 54, left: 16 });
  const byId = new Map(states.map(state => [state.id, state]));
  const parts: string[] = [];
  const ground = view.y(0);
  const groundShown = ground > 30;
  parts.push(`<rect x="0" y="${Math.max(0, ground)}" width="${width - legend}" height="${height - Math.max(0, ground)}" fill="#f4f1ea"/>`);
  if (groundShown) parts.push(`<line x1="0" y1="${ground}" x2="${width - legend}" y2="${ground}" stroke="#555" stroke-width="1.5"/><text x="12" y="${ground - 8}" class="t">地表</text>`);
  if (section.backfill) {
    const region = section.backfill;
    parts.push(`<rect x="${view.x(region.x - region.width / 2)}" y="${view.y(region.z + region.height / 2)}" width="${region.width * view.scale}" height="${region.height * view.scale}" fill="#e3e6ea" stroke="#8a929c" stroke-dasharray="5 4"/>`);
  }
  for (const duct of section.enclosures ?? []) {
    parts.push(`<circle cx="${view.x(duct.x)}" cy="${view.y(duct.z)}" r="${((duct.outer_diameter ?? 0) + (duct.inner_diameter ?? 0)) / 4 * view.scale}" fill="#fff" stroke="#6b7280" stroke-width="${Math.max(1.5, ((duct.outer_diameter ?? 0) - (duct.inner_diameter ?? 0)) / 2 * view.scale)}"/>`);
  }
  const colour = (id: string) => { const state = byId.get(id); return state ? heat(state.conductor_c, ambient, state.limit_c) : '#c8793a'; };
  for (const cable of cables) {
    const cx = view.x(cable.x), cy = view.y(cable.z);
    parts.push(`<circle cx="${cx}" cy="${cy}" r="${cable.radius * view.scale}" fill="${byId.has(cable.id) ? colour(cable.id) : '#d3d8de'}" stroke="#374151"/>`);
  }
  const depth = section.layout_template?.depth;
  if (depth) parts.push(`<text x="12" y="22" class="b">中心埋深 ${compact(depth)} m${groundShown ? '' : '（地表在图的上方）'}</text>`);
  const spacing = section.layout_template?.spacing;
  if (spacing && cables.length > 1) {
    const y = Math.min(height - 28, view.y(bounds.bottom) + 22);
    const [a, b] = [...cables].sort((p, q) => p.x - q.x || q.z - p.z).slice(0, 2);
    parts.push(`<path d="M${view.x(a.x)} ${y}H${view.x(b.x)}M${view.x(a.x)} ${y - 5}v10M${view.x(b.x)} ${y - 5}v10" stroke="#111" fill="none"/>`);
    parts.push(`<text x="${(view.x(a.x) + view.x(b.x)) / 2}" y="${y + 18}" class="b" text-anchor="middle">中心距 ${compact(spacing * 1000, 5)} mm</text>`);
  }
  cables.forEach((cable, index) => {
    const state = byId.get(cable.id);
    const y = 22 + index * 22;
    parts.push(`<rect x="${width - legend + 14}" y="${y - 11}" width="12" height="12" rx="3" fill="${colour(cable.id)}"/>`);
    parts.push(`<text x="${width - legend + 34}" y="${y}" class="t">${escape(cableName(cable.id, document))}</text>`);
    if (state) parts.push(`<text x="${width - 4}" y="${y}" class="b" text-anchor="end">${fixed(state.conductor_c)} °C</text>`);
  });
  return `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="敷设位置与外包络示意，不含内部截面"><style>.t{font:13px sans-serif;fill:#111}.b{font:600 13px sans-serif;fill:#111}</style>${parts.join('')}</svg>`;
}

function cableTable(record: RunRecord): string {
  const cable = record.inputs.cable.payload.cable_type;
  const materials = record.inputs.cable.payload.materials;
  const label = (id: string) => materials.find(material => material.id === id)?.label ?? id;
  const rows: string[][] = [];
  const layers = (location: string, values: typeof cable.common_layers) => {
    for (const { role, material, thickness } of values) {
      rows.push([location, ROLE_NAMES[role] ?? role, label(material), `厚度 ${compact(thickness * 1000)} mm`]);
    }
  };
  for (const [index, { conductor, layers: coreLayers }] of cable.cores.entries()) {
    const location = `芯 ${index + 1}`;
    rows.push([location, "导体", label(conductor.material), `声明直径 ${compact(conductor.diameter * 1000)} mm`]);
    layers(location, coreLayers);
  }
  layers("公共层", cable.common_layers);
  return '<p>以下为型号输入声明尺寸，不是实测尺寸或精确制造截面。</p>'
    + table(["位置", "结构层", "材料", "声明尺寸"], rows);
}

function stateTables(title: string, states: CableState[], document: DomainDocument): string {
  if (!states.length) return '';
  const threeCore = states.some(state => state.thermal_k_m_w.t2 !== undefined);
  const ducted = states.some(state => state.thermal_k_m_w.t4_wall > 0);
  const temperatures = table(['电缆', '电流 A', '导体 °C', '温限 °C', '余量 K', '护套 °C', '表面 °C'], states.map(state => [
    cableName(state.id, document), fixed(state.current_a), fixed(state.conductor_c, 2), fixed(state.limit_c), fixed(state.margin_k, 2),
    fixed(state.sheath_c, 2), fixed(state.surface_c, 2)]), [1, 2, 3, 4, 5, 6]);
  const losses = table(['电缆', '导体损耗', '护套损耗', ...(threeCore ? ['铠装损耗'] : []), '介质损耗', '合计', 'λ1', '交流电阻 Ω/km'], states.map(state => [
    cableName(state.id, document), fixed(state.losses_w_m.conductor, 3), fixed(state.losses_w_m.sheath, 3),
    ...(threeCore ? [fixed(state.losses_w_m.armour, 3)] : []), fixed(state.losses_w_m.dielectric, 3), fixed(state.losses_w_m.total, 3),
    fixed(state.lambda1, 4), compact(state.ac_resistance_ohm_m * 1000, 5)]), [1, 2, 3, 4, 5, 6, 7]);
  const thermal = table(['电缆', 'T1', ...(threeCore ? ['T2'] : []), 'T3', ...(ducted ? ['T4 管内空气', 'T4 管壁'] : []), 'T4 土壤（自身）', '互热温升 K'], states.map(state => [
    cableName(state.id, document), fixed(state.thermal_k_m_w.t1, 4), ...(threeCore ? [fixed(state.thermal_k_m_w.t2, 4)] : []),
    fixed(state.thermal_k_m_w.t3, 4), ...(ducted ? [fixed(state.thermal_k_m_w.t4_air, 4), fixed(state.thermal_k_m_w.t4_wall, 4)] : []),
    fixed(state.thermal_k_m_w.t4_soil, 4), fixed(state.mutual_rise_k, 2)]), [1, 2, 3, 4, 5, 6, 7]);
  return `<h3>${escape(title)}</h3><h4>温度</h4>${temperatures}<h4>损耗 W/m</h4>${losses}<h4>热阻 K·m/W</h4>${thermal}`;
}

/** Small SVGs from stored ordinates, with no interpolation across refused points. */
function stateFigures(title: string, states: CableState[], document: DomainDocument): string {
  if (!states.length) return '';
  const rows = states.slice(0, 12);
  const height = 35 + rows.length * 23 + 21;
  const min = Math.min(0, ...rows.flatMap(row => [row.conductor_c, row.limit_c]));
  const max = Math.max(...rows.flatMap(row => [row.conductor_c, row.limit_c]));
  const x = (value: number) => 175 + 340 * (value - min) / (max - min || 1);
  const figure = (name: string, subtitle: string, content: string) => `<figure><svg viewBox="0 0 700 ${height}" role="img" aria-label="${escape(name)}"><rect x=".5" y=".5" width="699" height="${height - 1}" rx="7" fill="#fff" stroke="#c8d7e4"/><g font-size="13" fill="#172c40">${content}</g></svg><figcaption><strong>${escape(name)}</strong> · ${escape(subtitle)}${states.length > rows.length ? '（显示前 12 根，余项见保存结果表）' : ''}</figcaption></figure>`;
  const rowName = (row: CableState, y: number) => `<text x="12" y="${y}">${escape(cableName(row.id, document))}</text>`;
  let output = figure(`${title}：导体温度与温限`, '蓝条表示导体温度，橙线表示该电缆的温限；右侧为温度 / 温限。', rows.map((row, i) => {
    const y = 26 + 23 * i;
    return rowName(row, y) + `<rect x="175" y="${y - 10}" width="${x(row.conductor_c) - 175}" height="9" fill="#0064bc"/>`
      + `<path d="M${x(row.limit_c)} ${y - 13}v15" stroke="#c37832" stroke-width="2"/>`
      + `<text x="685" y="${y}" text-anchor="end">${fixed(row.conductor_c, 2)} / ${fixed(row.limit_c)} °C</text>`;
  }).join(''));
  const palette = ['#0064bc', '#6d8faa', '#c37832', '#3f8782', '#8664a1', '#a97950'];
  const stacks = (label: string, unit: string, definitions: [string, (r: CableState) => number | undefined][], desc: string) => {
    const shown = definitions.filter(([, f]) => rows.some(row => Number.isFinite(f(row)) && (f(row) ?? 0) > 0));
    const sums = rows.map(row => shown.reduce((total, [, f]) => total + Math.max(0, f(row) ?? 0), 0));
    const high = Math.max(...sums);
    if (!(high > 0)) return '';
    return figure(`${title}：${label}`, desc, rows.map((row, i) => {
      const y = 26 + 23 * i;
      let left = 175;
      return rowName(row, y) + shown.map(([, value], j) => {
        const width = 340 * Math.max(0, value(row) ?? 0) / high;
        const mark = `<rect x="${left}" y="${y - 10}" width="${width}" height="10" fill="${palette[j]}"/>`;
        left += width;
        return mark;
      }).join('') + `<text x="685" y="${y}" text-anchor="end">${fixed(sums[i], 3)} ${unit}</text>`;
    }).join('') + shown.map(([name], i) => `<rect x="${16 + 108 * i}" y="${height - 22}" width="9" height="9" fill="${palette[i]}"/><text x="${30 + 108 * i}" y="${height - 13}">${name}</text>`).join(''));
  };
  output += stacks('损耗组分', 'W/m', [
    ['导体', r => r.losses_w_m.conductor], ['护套', r => r.losses_w_m.sheath],
    ['铠装', r => r.losses_w_m.armour], ['介质', r => r.losses_w_m.dielectric],
  ], '保存分项以及已绘分项和；未输出项不补值。');
  output += stacks('热阻组分', 'K·m/W', [
    ['T1', r => r.thermal_k_m_w.t1], ['T2', r => r.thermal_k_m_w.t2], ['T3', r => r.thermal_k_m_w.t3],
    ['T4 管内空气', r => r.thermal_k_m_w.t4_air], ['T4 管壁', r => r.thermal_k_m_w.t4_wall], ['T4 土壤', r => r.thermal_k_m_w.t4_soil],
  ], '各分项之和不是等效总热阻；串并联含义见热阻结果表。');
  return output;
}

function sweepChart(record: RunRecord): string {
  const points = record.sweep!.points.filter(point => typeof point.ampacity_a === 'number');
  if (points.length < 2) return '';
  const [width, height, left, bottom] = [640, 260, 64, 40];
  const xs = points.map(point => point.value), ys = points.map(point => point.ampacity_a!);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const px = (value: number) => left + (value - x0) / (x1 - x0 || 1) * (width - left - 24);
  const py = (value: number) => 40 + (y1 - value) / (y1 - y0 || 1) * (height - bottom - 40);
  let follows = false;
  const path = record.sweep!.points.map(point => {
    if (typeof point.ampacity_a !== 'number') { follows = false; return ''; }
    const segment = `${follows ? 'L' : 'M'}${px(point.value)} ${py(point.ampacity_a)}`;
    follows = true;
    return segment;
  }).join('');
  const dots = points.map(point => `<circle cx="${px(point.value)}" cy="${py(point.ampacity_a!)}" r="3.5" fill="#1f4e79"/>`).join('');
  return `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="扫描曲线"><style>.t{font:13px sans-serif;fill:#111}</style>
    <path d="M${left} 40V${height - bottom}H${width - 24}" stroke="#555" fill="none"/><path d="${path}" stroke="#1f4e79" stroke-width="2" fill="none"/>${dots}
    <text x="${left - 8}" y="45" class="t" text-anchor="end">${fixed(y1, 0)}</text><text x="${left - 8}" y="${height - bottom}" class="t" text-anchor="end">${fixed(y0, 0)}</text>
    <text x="${left}" y="${height - 18}" class="t">${compact(x0)}</text><text x="${width - 24}" y="${height - 18}" class="t" text-anchor="end">${compact(x1)}</text>
    <text x="${width / 2}" y="${height - 4}" class="t" text-anchor="middle">${escape(record.sweep!.label)} ${escape(record.sweep!.unit)}</text>
    <text x="14" y="16" class="t">允许电流 A</text></svg>`;
}

function results(record: RunRecord): string {
  const document = record.document;
  if (record.kind === 'sweep') {
    const sweep = record.sweep!;
    return `<h2>结果</h2>${sweepChart(record) || '<p>可用扫描点不足两点，不绘制趋势曲线。</p>'}${table([`${sweep.label} ${sweep.unit}`, '允许电流 A', '保存负荷下最热导体 °C', '说明'], sweep.points.map(point => [
      compact(point.value), fixed(point.ampacity_a), point.operating_error ? '无稳态解' : fixed(point.hottest_conductor_c, 2),
      point.error?.message ?? point.operating_error?.message ?? (point.within_limit === false ? '保存负荷超过温限' : '')]), [0, 1, 2])}`;
  }
  if (record.kind === 'selection') {
    const selection = record.selection!;
    const chosen = selection.candidates.find(row => row.model_id === selection.chosen);
    return `<h2>结果</h2><p class="lead">${chosen ? `选定 ${escape(chosen.name)}：允许电流 ${fixed(chosen.ampacity_a)} A，目标 ${compact(selection.target_current_a)} A，余量 ${fixed(chosen.margin_a)} A。` : escape(selection.reason)}</p>
      <p>${escape(selection.rule)}</p>${table(['候选型号', '截面 mm²', '允许电流 A', '余量 A', '目标电流下导体 °C', '结论'], selection.candidates.map(row => [
      row.name + (row.model_id === selection.chosen ? '（选定）' : ''), compact(row.area_mm2), fixed(row.ampacity_a), fixed(row.margin_a),
      typeof row.conductor_at_target_c === 'number' ? fixed(row.conductor_at_target_c, 1) : row.at_target_error ? '无稳态解' : '—',
      row.error?.message ?? (row.meets_target ? '满足' : '不满足')]), [1, 2, 3, 4])}`;
  }
  const summary = record.summary as Summary;
  if (summary.status !== 'succeeded' || !document) return `<h2>结果</h2><p class="lead">未算出结果：${escape(summary.error?.message)}</p>`;
  const multi = (summary.circuits?.length ?? 0) > 1;
  const circuits = table(['回路', multi ? '条件上限 A' : '允许电流 A', '保存负荷 A', '余量 A', '限制电缆'], (summary.circuits ?? []).map(circuit => [
    circuit.label, circuit.ampacity_a === null ? circuit.error?.message ?? '—' : fixed(circuit.ampacity_a), fixed(circuit.load_a), fixed(circuit.margin_a),
    circuit.limiting_cable ? cableName(circuit.limiting_cable, document) : '—']), [1, 2, 3]);
  return `<h2>结果</h2><h3>${multi ? '逐回路条件上限' : '各回路允许电流'}</h3>${multi ? '<p>每行只改变该回路，其余回路保持各自保存负荷。各行上限不能同时使用。</p>' : ''}${circuits}
    <figure>${sectionSvg(document, summary.operating?.cables ?? [], summary.ambient_c ?? 0)}<figcaption>敷设位置与外包络示意（颜色表示保存负荷下的导体温度，不表示内部构造）</figcaption></figure>
    ${stateFigures('保存负荷', summary.operating?.cables ?? [], document)}
    ${stateFigures('额定工况', summary.rated?.cables ?? [], document)}
    ${summary.operating?.cables?.length ? '' : '<p class="note">保存负荷未发布导体热态，不绘制该工况的温度图。</p>'}
    ${record.result?.cases?.some(item => item.artifacts?.['x-cablesim.temperature-field']) ? '<p class="note">记录发布了土壤温度场；请在 PDF 草案查看保存网格颜色图。</p>' : '<p class="note">本记录未发布土壤温度场；上图为逐根导体的保存结果。</p>'}
    ${stateTables('额定工况（限制电缆到达温限）', summary.rated?.cables ?? [], document)}
    ${stateTables('保存负荷工况', summary.operating?.cables ?? [], document)}`;
}

export function renderReport(record: RunRecord): string {
  const { cable, installation, conditions, method } = record.inputs;
  const card = record.method_card;
  const summary = record.summary;
  const document = record.document;
  const conclusion = record.kind === 'rating'
    ? summary?.ampacity ? `允许电流 ${fixed(summary.ampacity.value_a)} A（${summary.ampacity.basis_name}）` : '未算出允许电流'
    : record.title;
  const hot = [...(summary?.operating?.cables ?? [])].sort((left, right) => right.conductor_c - left.conductor_c)[0];
  const limiting = summary?.ampacity && document ? `受限于 ${cableName(summary.ampacity.limiting_cable, document)}` : '';
  const verification = summary?.verification;
  const parameters = (record.parameters ?? {}) as Record<string, any>;
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>载流量计算书 · ${escape(record.project.name)} · #${record.sequence}</title><style>
    body{font:14px/1.65 "Segoe UI","Microsoft YaHei UI","PingFang SC",sans-serif;color:#111;margin:0;background:#fff}
    main{max-width:820px;margin:0 auto;padding:36px 28px 60px}
    .eyebrow{font-size:12px;letter-spacing:.08em;color:#0064bc;font-weight:700;margin-bottom:6px}
    .report-title{font-size:16px;font-weight:600;color:#20384f;margin:4px 0 12px}
    .summary-band{display:grid;grid-template-columns:1fr 1fr;gap:18px;padding:11px 16px;margin:12px 0 14px;border:1px solid #c4d4e3;background:#f3f7fb;break-inside:avoid}
    .summary-band strong{display:block;color:#0b4e88;font-size:27px;line-height:1.25}.summary-label{color:#335372;font-size:12px}
    h1{font-size:27px;margin:0 0 4px;color:#172c40}h2{font-size:19px;margin:34px 0 10px;padding-bottom:6px;border-bottom:1px solid #c9ccd1}
    h3{font-size:16px;margin:22px 0 8px}h4{font-size:14px;margin:14px 0 6px;color:#333}
    table{border-collapse:collapse;width:100%;margin:6px 0 12px}th,td{border:1px solid #d5d8dd;padding:5px 9px;text-align:left;vertical-align:top}
    th{background:#f3f4f6;font-weight:600}td.n{text-align:right;font-variant-numeric:tabular-nums}
    dl{display:grid;grid-template-columns:1fr 1fr;gap:4px 28px;margin:6px 0 12px}dl div{display:flex;gap:10px;border-bottom:1px solid #eceef1;padding:4px 0}
    dt{color:#444;min-width:128px}dd{margin:0;font-weight:500;overflow-wrap:anywhere}
    .lead{font-size:20px;font-weight:600;margin:6px 0}.tier{display:inline-block;padding:2px 12px;border-radius:999px;border:1px solid #111;font-weight:600;margin-right:10px}
    .tier.reference{border-color:#9a6700;color:#7a5200;background:#fff8e6}.tier.deliverable{border-color:#1a7f37;color:#116329;background:#eefbf0}
    .note{background:#f6f7f9;border-left:3px solid #6b7280;padding:8px 12px;margin:10px 0}figure{margin:12px 0}figcaption{color:#333}
    ul{margin:6px 0 12px;padding-left:22px}svg{max-width:100%;height:auto}.mono{font-family:Consolas,monospace;font-size:13px;overflow-wrap:anywhere}
    @page{size:A4;margin:14mm}
    @media print{body{font-size:11px;print-color-adjust:exact;-webkit-print-color-adjust:exact}main{padding:0;max-width:none}h2,h3,h4{break-after:avoid}thead{display:table-header-group}tr,figure{break-inside:avoid}}
  </style></head><body><main>
  <div class="eyebrow">CableSimPro / 技术报告</div>
  <h1>载流量计算书草案</h1><p class="report-title">${escape(record.project.name)}</p>
  <p class="note">未审核、未签发。只重述已保存的计算及其输入，不替代工程审批。</p>
  <div class="summary-band"><div><span class="summary-label">${escape(summary?.ampacity?.basis_name ?? '保存结论')}</span>
  <strong>${escape(summary?.ampacity ? fixed(summary.ampacity.value_a) + ' A' : record.status === 'succeeded' ? KIND_NAMES[record.kind] : '未成功')}</strong>
  <span>${escape(card?.method ?? record.capability)}</span></div>
  <div><span class="summary-label">保存负荷下最高导体温度</span><strong>${hot ? fixed(hot.conductor_c) + ' °C' : '未输出'}</strong>
  <span>${hot ? '对应温限 ' + fixed(hot.limit_c) + ' °C' : '无已保存的可配对热态结果'}</span></div></div>
  ${pairs([['型号', cable.name], ['敷设', document?.sections?.[0]?.label ?? installation.layout], ['地表温度', `${compact(conditions.ambient_temperature_c)} °C`],
    ['土壤热阻率', `${compact(conditions.soil_thermal_resistivity)} K·m/W`], ['中心埋深', `${compact(installation.depth_m)} m`], ['保存负荷', conditions.currents_a.map(value => compact(value) + ' A').join(' / ')]])}
  ${pairs([['工程', record.project.name], ['记录', `#${record.sequence} · ${record.id}`], ['类型', KIND_NAMES[record.kind]], ['运行时间', new Date(record.created).toLocaleString('zh-CN', { hour12: false })],
    ['发起', record.by === 'agent' ? 'Agent（经同一套操作）' : '工程师']])}
  <h2>结论</h2>
  <p class="lead">${escape(conclusion)}${limiting ? `，${escape(limiting)}` : ''}</p>
  ${card ? `<p><span class="tier ${card.tier.tier}">${escape(card.tier.tier === 'deliverable' ? '整链对照' : card.tier.label)}</span>${escape(card.tier.tier === 'deliverable' ? '指定公开算例有整链对照，不代表工况通过工程审批。' : card.tier.meaning)}</p>${list(card.tier.basis)}` : ''}
  <div class="note">型号数据：${escape(STATE_NAMES[cable.state] ?? cable.state)}。${cable.reference_model ? '公开尺寸结合明示的构造或材料假定；结果仅供参考，不是厂家额定值，不得作为工程签发依据。' : cable.state === 'demo' ? '结构尺寸与物性含明示假设，不是厂家确认的产品数据；' : cable.state === 'factory' ? '尺寸取自本厂结构表，表中未列的量见来源说明；' : '尺寸取自公开厂家资料，未经厂家签章确认；'}交付前须由工程师核对出处。</div>
  <h2>输入</h2>
  <h3>型号</h3>
  ${pairs([['型号', cable.name], ['库版本', cable.version], ['额定电压 U0/U', `${compact(cable.summary.u0_v / 1000)} / ${compact((cable.summary.u_v ?? 0) / 1000)} kV`],
    ['导体截面', `${cable.summary.cores > 1 ? cable.summary.cores + '×' : ''}${compact(cable.summary.area_mm2)} mm²`],
    ['导体 20 °C 直流电阻', cable.summary.r20_ohm_m ? `${compact(cable.summary.r20_ohm_m * 1000, 5)} Ω/km` : undefined],
    ['导体温限', `${compact(cable.payload.cable_type.rating.max_conductor_temperature.normal - 273.15)} °C`],
    ['电缆外径', `${compact(cable.summary.outer_diameter_m * 1000, 5)} mm`], ['内容摘要', cable.content_sha256.slice(0, 16)]])}
  ${cableTable(record)}
  <p><strong>数据出处：</strong>${escape(cable.source)}</p>
  <h3>敷设</h3>
  ${pairs([['敷设方式', document?.sections[0].label ?? installation.layout], ['中心埋深', `${compact(installation.depth_m)} m`],
    ['中心距', document?.sections[0].layout_template?.spacing ? `${compact(document.sections[0].layout_template.spacing * 1000, 5)} mm` : undefined],
    ['护套接地', BONDING_NAMES[installation.bonding]], ['回路数', document?.circuits.length],
    ['管内径 / 外径', installation.duct ? `${compact(installation.duct.inner_diameter_m * 1000)} / ${compact(installation.duct.outer_diameter_m * 1000)} mm` : undefined],
    ['管材热阻率', installation.duct ? `${compact(installation.duct.thermal_resistivity ?? 6)} K·m/W` : undefined]])}
  ${document && record.kind !== 'rating' ? `<figure>${sectionSvg(document)}<figcaption>敷设位置与外包络示意，不表示内部构造。</figcaption></figure>` : ''}
  <h3>工况</h3>
  ${pairs([['土壤热阻率', `${compact(conditions.soil_thermal_resistivity)} K·m/W`], ['环境（地表）温度', `${compact(conditions.ambient_temperature_c)} °C`],
    ['负荷电流', conditions.currents_a.map(value => compact(value) + ' A').join(' / ')], ['频率', `${compact(conditions.frequency_hz)} Hz`],
    ['系统线电压', conditions.system_voltage_v ? `${compact(conditions.system_voltage_v / 1000)} kV` : undefined]])}
  <h3>方法参数</h3>
  ${pairs([['集肤效应系数 ks', parameters.ks], ['邻近效应系数 kp', parameters.kp], ['护套涡流损耗', EDDY_NAMES[parameters.eddy] ?? parameters.eddy],
    ['外部热阻公式', parameters.t4_form === 'exact' ? '精确式' : parameters.t4_form], ['计算依据', parameters.reference_basis ?? 'iec2023'],
    ['额定口径', parameters.rating_mode], ['电流迭代容差', parameters.solver ? `${parameters.solver.current_tolerance_a} A` : undefined],
    ['工程师改动的参数', Object.keys(method.parameters).length ? JSON.stringify(method.parameters) : '无，全部为库内声明的默认值']])}
  ${results(record)}
  ${verification ? `<h2>核对</h2><p>${escape(verification.basis)}</p>${table(['对象', '核对项', '计算值', '核对值', '差值', '容差', '单位', '结论'], verification.rows.map(row => [
    document ? cableName(row.entity, document) : row.entity, row.item, compact(row.computed, 8), compact(row.reference, 8), row.difference.toExponential(2),
    String(row.tolerance), row.unit, row.passed ? '通过' : '未通过']), [2, 3, 4, 5])}` : ''}
  ${card ? `<h2>方法卡</h2>${pairs([['方法', card.method], ['方法族', card.family], ['插件', card.plugin], ['方法版本', card.method_version], ['验证等级', LEVEL_NAMES[card.validation.level] ?? card.validation.level]])}
  <p>${escape(card.summary)}</p><h3>依据标准</h3>${list(card.standards)}<h3>本敷设形式的验证依据</h3>${list(card.validation.this_configuration)}
  <h3>方法的全部验证算例</h3>${list(card.validation.cases)}<h3>假设与取舍</h3>${list(card.assumptions)}<h3>适用范围与限制</h3>${list(card.scope)}` : ''}
  ${summary?.warnings?.length ? `<h3>运行提示</h3>${list(summary.warnings.map(warning => warning.message))}` : ''}
  <h2>追溯</h2>
  <dl class="mono">${[['插件', `${record.plugin_id} ${record.plugin_version}`], ['能力 / 方法版本', `${record.capability} / ${record.method_version}`],
    ['清单摘要 sha256', record.manifest_sha256], ['请求摘要 sha256', record.request_sha256], ['输入摘要 sha256', record.inputs_sha256],
    ['核心运行标识', record.core_run_id], ['工况数', record.request.cases.length], ['Python', record.environment.python]].map(([label, value]) =>
    `<div><dt>${escape(label)}</dt><dd>${escape(value)}</dd></div>`).join('')}</dl>
  <p>本计算书由运行记录生成，记录写入后不可改；同一输入重新运行会得到新的记录。</p>
  </main></body></html>`;
}
