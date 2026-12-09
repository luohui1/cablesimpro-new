import { fixed } from '@shared/format';
import type { RunRecord } from '@shared/types';

const measured = (value: number | null | undefined, unit: string) =>
  value == null || !Number.isFinite(value) ? '无结果' : `${fixed(value, 2)} ${unit}`;

export function SavedOperatingFacts({ record }: { record: RunRecord }) {
  const operating = record.summary?.operating;
  const hot = operating?.cables.find(cable => cable.id === operating.hottest_cable);
  const facts = hot ? [
    ['负荷电流', measured(hot.current_a, 'A')],
    ['导体温度 / 温限', `${measured(hot.conductor_c, '°C')} / ${measured(hot.limit_c, '°C')}`],
    ['导体损耗', measured(hot.losses_w_m.conductor, 'W/m')],
    ['金属屏蔽或护套损耗', measured(hot.losses_w_m.sheath, 'W/m')],
    ...(hot.losses_w_m.armour == null ? [] : [['铠装损耗', measured(hot.losses_w_m.armour, 'W/m')]]),
    ['介质损耗', measured(hot.losses_w_m.dielectric, 'W/m')],
    ['总损耗', measured(hot.losses_w_m.total, 'W/m')],
  ] : [];
  return !hot ? <p className="mt-2 mb-0 text-xs text-ink-2">{operating?.error?.message ?? '没有可显示的运行温度和损耗。'}</p>
    : <dl className="m-0 mt-2 grid gap-1 text-xs">{facts.map(([label, value]) =>
      <div key={label} className="flex flex-wrap items-baseline justify-between gap-1">
        <dt className="text-ink-2">{label}</dt><dd className="m-0 text-ink tabular-nums">{value}</dd>
      </div>)}</dl>;
}
