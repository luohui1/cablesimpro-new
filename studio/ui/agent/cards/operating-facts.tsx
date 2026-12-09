import { useState } from 'react';
import { fixed } from '@shared/format';
import type { RunRecord } from '@shared/types';
import { Badge } from '@/components/ui/badge';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Icon } from '@/kit/icon';
import { savedQuantity, type Quantity, type SavedFact } from './saved-quantity';

const quantities = [
  { id: 'ampacity', label: '允许电流', icon: 'calc/ampacity' },
  { id: 'temperature', label: '温度', icon: 'calc/thermal-field' },
  { id: 'loss', label: '损耗', icon: 'calc/electrical-params' },
] as const;

function Facts({ rows }: { rows: SavedFact[] }) {
  return <dl className="m-0 grid gap-1 text-xs">{rows.map(({ label, value, unit }) =>
    <div key={label} className="flex flex-wrap items-baseline justify-between gap-1">
      <dt className="text-ink-2">{label}</dt>
      <dd className="m-0 text-ink tabular-nums">{fixed(value, 2)} {unit}</dd>
    </div>)}</dl>;
}

export function SavedQuantityView({ baseline, candidate }: { baseline: RunRecord; candidate?: RunRecord }) {
  const [quantity, setQuantity] = useState<Quantity>('ampacity');
  const runs = candidate ? [{ record: baseline, label: '基准' }, { record: candidate, label: '对照' }] : [{ record: baseline, label: '保存记录' }];
  return <section aria-label="保存的工程结果" className="mx-auto flex w-full max-w-2xl flex-col gap-3">
    <ToggleGroup aria-label="工程量" size="sm" variant="outline" value={[quantity]} onValueChange={values => {
      const next = quantities.find(item => item.id === values[0]);
      if (next) setQuantity(next.id);
    }}>
      {quantities.map(({ id, label, icon }) => <ToggleGroupItem key={id} value={id}
        className="gap-1 data-pressed:bg-activity-blue-fill data-pressed:text-activity-blue-ink">
        <Icon name={icon} />{label}
      </ToggleGroupItem>)}
    </ToggleGroup>
    {quantity !== 'ampacity' && <p className="m-0 text-xs text-ink-2">取自各记录的保存负荷，按保存的回路和相别展示；不混入额定工况。</p>}
    <div className={candidate ? 'grid min-w-0 grid-cols-2 items-start gap-2' : 'grid min-w-0'}>
      {runs.map(({ record, label }) => {
        const { groups, note } = savedQuantity(record, quantity);
        return <section key={label} aria-label={`${label}运行 #${record.sequence}`} className="min-w-0 rounded-card border border-line bg-surface">
          <h3 className="m-0 border-b border-line px-3 py-2 text-sm font-medium text-ink">{label} #{record.sequence}</h3>
          <div className="flex min-w-0 flex-col gap-3 px-3 py-2">
            {groups.map((group, index) => <div key={index} className="flex min-w-0 flex-col gap-2">
              <h4 className="m-0 break-words text-xs font-medium text-activity-blue-ink">{group.label}</h4>
              {group.facts && <Facts rows={group.facts} />}
              {group.cables?.map(({ label: phase, facts, hottest, load }, i) => <div key={i} className="space-y-2 border-t border-line pt-2">
                <div className="flex flex-wrap items-center gap-2 text-xs font-medium">{phase}
                  {load !== undefined && <span className="text-ink-2 tabular-nums">负荷 {fixed(load, 2)} A</span>}
                  {hottest && <Badge variant="secondary">本次最热</Badge>}
                </div>
                {facts.length ? <Facts rows={facts} /> : <p className="m-0 text-xs text-ink-2">此电缆未保存该工程量。</p>}
              </div>)}
              {group.note && <p className="m-0 text-xs text-ink-2">{group.note}</p>}
            </div>)}
            {note && <p className="m-0 text-xs text-ink-2">{note}</p>}
          </div>
        </section>;
      })}
    </div>
  </section>;
}
