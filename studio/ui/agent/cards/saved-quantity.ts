import { PHASE_NAMES } from '../../../shared/format.ts';
import type { CableState, RunRecord } from '../../../shared/types.ts';

export type Quantity = 'ampacity' | 'temperature' | 'loss';
export type SavedFact = { label: string; value: number; unit: 'A' | '°C' | 'W/m' };
type CableFacts = { label: string; load?: number; facts: SavedFact[]; hottest: boolean };
type SavedGroup = { label: string; facts?: SavedFact[]; cables?: CableFacts[]; note?: string };

function fact(label: string, value: number | null | undefined, unit: SavedFact['unit']): SavedFact[] {
  return value != null && Number.isFinite(value) ? [{ label, value, unit }] : [];
}

function cableFacts(cable: CableState, quantity: 'temperature' | 'loss'): SavedFact[] {
  if (quantity === 'temperature') return [
    ...fact('导体', cable.conductor_c, '°C'),
    ...fact('导体温限', cable.limit_c, '°C'),
    ...fact('护套', cable.sheath_c, '°C'),
    ...fact('电缆表面', cable.surface_c, '°C'),
    ...fact('铠装', cable.armour_c, '°C'),
  ];
  return [
    ...fact('总损耗', cable.losses_w_m?.total, 'W/m'),
    ...fact('导体', cable.losses_w_m?.conductor, 'W/m'),
    ...fact('金属屏蔽或护套', cable.losses_w_m?.sheath, 'W/m'),
    ...fact('铠装', cable.losses_w_m?.armour, 'W/m'),
    ...fact('介质', cable.losses_w_m?.dielectric, 'W/m'),
  ];
}

export function savedQuantity(run: RunRecord, quantity: Quantity): { groups: SavedGroup[]; note?: string } {
  const summary = run.summary;
  if (quantity === 'ampacity') {
    const overall = fact('允许电流', summary?.ampacity?.value_a, 'A');
    const groups: SavedGroup[] = overall.length ? [{ label: summary?.ampacity?.basis_name || '保存的校核结果', facts: overall }] : [];
    const circuits = summary?.circuits ?? [];
    if (circuits.length > 1 || (circuits.length === 1 && !overall.length)) {
      for (const circuit of circuits) {
        const values = fact('允许电流', circuit.ampacity_a, 'A');
        groups.push({ label: circuit.label, facts: values, note: values.length ? circuit.error?.message : circuit.error?.message ?? '此回路未保存允许电流。' });
      }
    }
    return { groups, note: summary?.error?.message ?? (groups.length ? summary?.ampacity?.meaning : '未保存允许电流。') };
  }

  const operating = summary?.operating;
  if (!operating?.cables.length) return { groups: [], note: operating?.error?.message ?? '保存负荷下未得到结果，不使用额定工况替代。' };
  const groupMap = new Map<string | undefined, SavedGroup>();
  for (const cable of operating.cables) {
    const id = cable.circuit || undefined;
    const label = summary?.circuits?.find(circuit => circuit.id === id)?.label
      || run.document?.circuits.find(circuit => circuit.id === id)?.label || '未标注回路';
    let group = groupMap.get(id);
    if (!group) {
      group = { label, cables: [] };
      groupMap.set(id, group);
    }
    const phase = cable.phase || run.document?.circuits.find(circuit => circuit.id === id)?.cables.find(item => item.id === cable.id)?.phase;
    group.cables?.push({ label: phase ? PHASE_NAMES[phase] ?? phase : '未标注相别', facts: cableFacts(cable, quantity),
      load: Number.isFinite(cable.current_a) ? cable.current_a : undefined, hottest: quantity === 'temperature' && operating.hottest_cable === cable.id });
  }
  return { groups: [...groupMap.values()], note: operating.error?.message };
}
