// Conversational study graphics are views over an immutable host run. Refused points/remnants are never converted to zero.
import { compact, fixed } from '@shared/format';
import type { Candidate, RunRecord } from '@shared/types';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { CardFrame, OpenInWorkbench, RefusalCard } from '@/kit/chat/cards';
import { Disclosure } from '@/kit/disclosure';
import { CurveChart, TargetBar } from '@/kit/workbench/chart';
import { useOpen } from './open';

const amps = (value: number | null | undefined) => typeof value === 'number' && Number.isFinite(value) ? value : null;
const currentAxis = { key: 'ampacity', label: '允许电流', unit: 'A', format: fixed };

type StudyProps = { record: RunRecord; href: string; presentation?: 'overview' | 'chart' | 'table' };

export function SweepStudy({ record, href, presentation }: StudyProps) {
  const open = useOpen();
  const actions = <OpenInWorkbench onClick={() => open(href)} />;
  const sweep = record.sweep;
  if (!sweep?.points.length) return <RefusalCard kind="refused" title={record.title} reason="保存的扫描没有返回数据点。" actions={actions} />;
  const points = sweep.points.map(point => ({
    id: point.case_id, value: point.value, ampacity: amps(point.ampacity_a),
    reason: point.error?.message ?? (point.ampacity_a == null ? '方法没有返回允许电流' : undefined),
    operating: point.operating_error?.message,
  }));
  const valid = points.filter(point => point.ampacity !== null && Number.isFinite(point.value));
  const count = valid.length;
  const refused = points.length - count;
  const first = valid[0];
  const plot = count > 0 && new Set(points.filter(point => Number.isFinite(point.value)).map(point => point.value)).size > 1;
  const loads = record.inputs.conditions.currents_a;
  const steadyLoad = sweep.variable !== 'current_a' && loads.length > 0 && Number.isFinite(loads[0]) && loads.every(load => load === loads[0]) ? loads[0] : undefined;
  return <CardFrame icon="calc/sweep" title={record.title} actions={actions} data-card="sweep"
    aside={refused > 0 && <Badge variant="attention">{refused} 点无结果</Badge>}>
    {presentation !== 'table' && (plot
      ? <CurveChart sampled className="h-60" data={points} reasonKey="reason"
        x={{ key: 'value', label: sweep.label, unit: sweep.unit, format: compact }} y={currentAxis}
        limit={steadyLoad === undefined ? undefined : { value: steadyLoad, label: `保存负荷 ${compact(steadyLoad)} A` }} />
      : first
        ? <p className="m-0 text-sm text-ink"><strong className="tabular-nums">{fixed(first.ampacity)} A</strong> · {sweep.label} {compact(first.value)} {sweep.unit}（只有一处数值，未画趋势线）</p>
        : <p className="m-0 text-sm text-attention-ink">没有算出允许电流。{points.find(point => point.reason)?.reason}</p>)}
    <Disclosure title={`采样点 · ${count} / ${points.length}`} defaultOpen={presentation === 'table'} className="mt-2 border-t border-line">
      <Table>
        <TableCaption className="sr-only">保存的扫描采样点</TableCaption>
        <TableHeader><TableRow><TableHead>{sweep.label}（{sweep.unit}）</TableHead><TableHead numeric>允许电流（A）</TableHead><TableHead>说明</TableHead></TableRow></TableHeader>
        <TableBody>{points.map(point => <TableRow key={point.id}>
          <TableCell className="tabular-nums">{Number.isFinite(point.value) ? compact(point.value) : '—'}</TableCell>
          <TableCell numeric>{point.ampacity === null ? '未算出' : fixed(point.ampacity)}</TableCell>
          <TableCell>{point.reason ?? point.operating ?? '—'}</TableCell>
        </TableRow>)}</TableBody>
      </Table>
    </Disclosure>
  </CardFrame>;
}

const VISIBLE_CANDIDATES = 6;
const picked = (candidate: Candidate, chosen: string | null) => candidate.model_id === chosen;
const note = (candidate: Candidate) => candidate.error?.message ?? candidate.at_target_error?.message;
const verdict = (candidate: Candidate) => candidate.meets_target === true ? '满足' : candidate.meets_target === false ? '不足' : '未判定';

export function SelectionStudy({ record, href, presentation }: StudyProps) {
  const open = useOpen();
  const actions = <OpenInWorkbench onClick={() => open(href)} />;
  const selection = record.selection;
  if (!selection || !Number.isFinite(selection.target_current_a) || selection.target_current_a <= 0) {
    return <RefusalCard kind="refused" title={record.title} reason="保存的选型没有返回有效的目标电流。" actions={actions} />;
  }
  const { candidates, target_current_a: target, chosen } = selection;
  const winner = candidates.find(candidate => picked(candidate, chosen));
  const first = candidates.slice(0, VISIBLE_CANDIDATES);
  const shown = winner && !first.includes(winner) ? [winner, ...first.slice(0, VISIBLE_CANDIDATES - 1)] : first;
  const scale = Math.max(target, ...candidates.flatMap(candidate => amps(candidate.ampacity_a) ?? []));
  return <CardFrame icon="calc/selection" title={record.title} actions={actions} data-card="selection"
    aside={<Badge variant="outline">目标 {compact(target)} A</Badge>}>
    {presentation !== 'table' && <div className="flex min-w-0 flex-col gap-3">
      {!winner && <p className="m-0 text-sm text-ink-2">{selection.reason ?? '记录未选出型号。'}</p>}
      <ul className="m-0 flex list-none flex-col gap-3 p-0" aria-label="已保存候选载流量">
        {shown.map(candidate => {
          const value = amps(candidate.ampacity_a);
          const chosenRow = picked(candidate, chosen);
          const tone = chosenRow ? 'chosen' : candidate.meets_target === true ? 'meets' : 'short';
          return <li key={candidate.case_id} className="grid min-w-0 gap-1" data-selected-candidate={chosenRow || undefined}>
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <span className="min-w-0 flex-1 truncate text-ink" title={candidate.name}>{candidate.name}</span>
              {chosenRow && <Badge variant="selected">选中</Badge>}
              <span className="shrink-0 tabular-nums text-ink-2">{value === null ? '未算出' : `${fixed(value)} A`}</span>
            </div>
            {value === null ? <span className="text-xs text-attention-ink">{note(candidate) ?? '方法没有返回允许电流。'}</span>
              : <TargetBar value={value} target={target} max={scale} tone={tone} />}
          </li>;
        })}
      </ul>
      {shown.some(candidate => amps(candidate.ampacity_a) !== null) && <p className="m-0 text-xs text-ink-2">竖线为目标电流 · 所有条形使用相同 A 刻度</p>}
    </div>}
    <Disclosure title={`候选详情 · ${candidates.length} 项`} defaultOpen={presentation === 'table'} className="mt-2 border-t border-line">
      <Table>
        <TableCaption className="sr-only">保存的候选截面与目标判定</TableCaption>
        <TableHeader><TableRow><TableHead>型号</TableHead><TableHead numeric>截面（mm²）</TableHead><TableHead numeric>允许电流（A）</TableHead><TableHead>目标判定</TableHead></TableRow></TableHeader>
        <TableBody>{candidates.map(candidate => <TableRow key={candidate.case_id} data-state={picked(candidate, chosen) ? 'selected' : undefined}>
          <TableCell>{candidate.name}</TableCell><TableCell numeric>{compact(candidate.area_mm2)}</TableCell>
          <TableCell numeric>{amps(candidate.ampacity_a) === null ? '未算出' : fixed(candidate.ampacity_a)}</TableCell>
          <TableCell>{verdict(candidate)}{note(candidate) && <span className="block text-xs text-attention-ink">{note(candidate)}</span>}</TableCell>
        </TableRow>)}</TableBody>
      </Table>
    </Disclosure>
  </CardFrame>;
}
