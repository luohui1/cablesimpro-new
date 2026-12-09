import { CONDITION_FIELDS, INSTALLATION_FIELDS, METHOD_FIELDS, pick, type Field } from '../shared/format.ts';
import type { RunRecord } from '../shared/types.ts';
import { digest, inputsDigest } from './store.ts';

export interface RatingInputChange { label: string; before: string; after: string }
type Snapshot = Pick<RunRecord, 'inputs' | 'inputs_sha256'> & Partial<Pick<RunRecord, 'document' | 'method_card'>>;

function display(value: unknown, field: Field): string {
  if (value == null) return field.empty ?? '未填';
  if (typeof value === 'number') {
    // Compare the stored values before formatting. If a unit conversion hides a change,
    // the caller falls back to the values recorded in the original SI units.
    return `${value * (field.scale ?? 1)}${field.unit ? ` ${field.unit}` : ''}`;
  }
  return typeof value === 'string' ? (field.options?.[value] ?? value) : '有值';
}

function otherFields(value: object | null, known: string[]): Record<string, unknown> | null {
  return value && Object.fromEntries(Object.entries(value).filter(([key]) => !known.includes(key)));
}

/** Compare immutable saved workbench inputs, not today's Project state or live method defaults. */
export function compareSavedRatingInputs(a: Snapshot, b: Snapshot): { input_changes: RatingInputChange[]; comparison_context: string } {
  const input_changes: RatingInputChange[] = [];
  const [base, next] = [a.inputs, b.inputs];
  const raw = (value: unknown) => value === undefined ? '未填' : value === null ? '未设' : String(value);
  const add = (label: string, before: string, after: string) => input_changes.push({ label, before, after });
  let unresolved = false;
  const fields = (before: unknown, after: unknown, list: Field[]) => {
    for (const field of list) {
      const oldValue = pick(before, field.key);
      const newValue = pick(after, field.key);
      if (Object.is(oldValue, newValue)) continue;
      const left = display(oldValue, field);
      const right = display(newValue, field);
      if (left !== right) add(field.label, left, right);
      else if (typeof oldValue === 'number' && typeof newValue === 'number') {
        const storedUnit = field.scale === 1000 ? 'm' : field.scale === .001 ? 'V' : field.unit;
        add(field.label, `${oldValue}${storedUnit ? ` ${storedUnit}` : ''}`, `${newValue}${storedUnit ? ` ${storedUnit}` : ''}`);
      } else if (oldValue == null && newValue == null) add(field.label, raw(oldValue), raw(newValue));
      else unresolved = true;
    }
  };

  if (base.cable.id !== next.cable.id || base.cable.content_sha256 !== next.cable.content_sha256) {
    const cableName = (cable: typeof base.cable) => `${cable.name}（${cable.version}）`;
    const collision = cableName(base.cable) === cableName(next.cable);
    add('电缆型号与保存版本', collision ? `${cableName(base.cable)} · 基准快照` : cableName(base.cable),
      collision ? `${cableName(next.cable)} · 对照快照` : cableName(next.cable));
  }
  if (base.installation.layout !== next.installation.layout) {
    const label = (record: Snapshot) => record.document?.sections.find(section => section.layout_template?.kind === record.inputs.installation.layout)?.label
      ?? record.inputs.installation.layout;
    const [left, right] = [label(a), label(b)];
    add('敷设方式', left === right ? base.installation.layout : left, left === right ? next.installation.layout : right);
  }
  for (const [key, label] of [['duct', '敷设管'], ['backfill', '回填区域']] as const) {
    if ((base.installation[key] == null) !== (next.installation[key] == null)) {
      add(label, base.installation[key] == null ? '未设' : '已设', next.installation[key] == null ? '未设' : '已设');
    }
  }
  fields(base.installation, next.installation, INSTALLATION_FIELDS);
  fields(base.conditions, next.conditions, CONDITION_FIELDS);
  const [leftCurrents, rightCurrents] = [base.conditions.currents_a, next.conditions.currents_a];
  for (let index = 0; index < Math.max(leftCurrents.length, rightCurrents.length); index++) {
    if (leftCurrents[index] !== rightCurrents[index]) {
      const current = (value: number | undefined) => value === undefined ? '未设' : `${value} A`;
      add(`第 ${index + 1} 回负荷电流`, current(leftCurrents[index]), current(rightCurrents[index]));
    }
  }
  if (base.method.method !== next.method.method) {
    const [left, right] = [a.method_card?.method, b.method_card?.method];
    add('计算方法', !left || left === right ? base.method.method : left, !right || left === right ? next.method.method : right);
  }
  fields(base.method, next.method, METHOD_FIELDS);
  const unlisted = (parts: typeof base) => ({
    conditions: otherFields(parts.conditions, ['currents_a', ...CONDITION_FIELDS.map(field => field.key)]),
    installation: otherFields(parts.installation, ['layout', 'duct', 'backfill', ...INSTALLATION_FIELDS.map(field => field.key)]),
    duct: otherFields(parts.installation.duct, ['inner_diameter_m', 'outer_diameter_m', 'thermal_resistivity']) ?? {},
    backfill: otherFields(parts.installation.backfill, ['width', 'height', 'thermal_resistivity']) ?? {},
    method: otherFields(parts.method, ['method', 'parameters']),
    overrides: otherFields(parts.method.parameters, METHOD_FIELDS.map(field => field.key.split('.')[1])),
  });
  const unexplained = unresolved || digest(unlisted(base)) !== digest(unlisted(next))
    || inputsDigest(base) !== a.inputs_sha256 || inputsDigest(next) !== b.inputs_sha256
    || (a.inputs_sha256 !== b.inputs_sha256 && input_changes.length === 0);
  const count = input_changes.length;
  const comparison_context = unexplained
    ? `${count ? `列出 ${count} 处可识别的输入差异；` : ''}另有未能逐项解释的保存输入、扩展参数或摘要差异。不能据此归因。`
    : count === 0 ? '两次校核的保存输入摘要一致；这不代表计算方法、环境或结果相同。'
      : count === 1 ? '两份保存输入仅列出一处可识别差异；这不证明它造成了结果变化。'
        : `两份保存输入列出 ${count} 处差异；不能把结果变化归因于单一输入。`;
  return { input_changes, comparison_context };
}
