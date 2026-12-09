// The answer, in the order an engineer asks: how much the cable can carry, which one reaches its limit first, how far it is
// from the limit at the saved load; under it, the numbers that explain it. Every number is the method's, as saved in the run,
// and what the method says (the cable that reaches its limit first, whether the load is within the limit) is said as it is.
import type { ReactNode } from 'react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Disclosure } from '@/kit/disclosure';
import { Icon } from '@/kit/icon';
import { TierMark } from '@/kit/marks';
import { LimitMeter, Metric } from '@/kit/metric';
import { PropertyList } from '@/kit/properties';
import { DataTable } from '@/kit/workbench/data-table';
import { Panel } from '@/kit/workbench/page';
import { EmptyState } from '@/kit/workbench/premise';
import { cn } from '@/lib/utils';
import { compact, fixed, LEVEL_NAMES } from '@shared/format';
import type { CableState, RunRecord } from '@shared/types';
import type { Rating } from './rating';

export type ConclusionState =
  | { kind: 'issue'; message: string }
  | { kind: 'empty'; /** Records exist, but none is a rating. */ others: boolean }
  | { kind: 'loading' }
  | { kind: 'failed'; message: string }
  | {
    kind: 'result'; record: RunRecord; rating: Rating;
    /** The inputs have changed since this was computed. */
    stale: boolean;
    names: (id: string) => string;
    /** The same names as short as they can be, for a table: the circuit, or the phase. */
    shortNames: (id: string) => string;
    /** What the cable calls its metal screen: 金属屏蔽 or 金属套. */
    screenName: string;
    selected: string | null;
    onSelect: (id: string | null) => void;
  };

const group = (title: string, items: string[]): ReactNode => items.length > 0 && <section key={title}>
  <h4 className="m-0 mb-1 text-sm font-medium text-ink">{title}</h4>
  <ul className="m-0 grid list-disc gap-1 pl-5 text-sm text-ink-2">{items.map(item => <li key={item}>{item}</li>)}</ul>
</section>;

export function Conclusion({ state, onInspect }: { state: ConclusionState; onInspect: () => void }) {
  const inspect = <Button variant="outline" size="sm" onClick={onInspect}>查看参数</Button>;
  if (state.kind === 'issue') return <Panel><EmptyState icon="status/warning" title="输入未通过校核" description={state.message} action={inspect} /></Panel>;
  if (state.kind === 'loading') return <Panel><p role="status" className="m-0 flex items-center gap-2 px-4 py-4 text-sm text-ink-2"><Icon name="status/pending" />正在读取运行记录</p></Panel>;
  if (state.kind === 'empty') {
    return <Panel>
      <EmptyState icon="calc/ampacity" title={state.others ? '还没有校核' : '还没有运行记录'}
        description="核对参数后运行校核。" action={inspect} />
    </Panel>;
  }
  if (state.kind === 'failed') return <Panel><EmptyState icon="status/error" title="校核失败" description={state.message} /></Panel>;

  const { record, rating, stale, names, shortNames, screenName, selected, onSelect } = state;
  const card = record.method_card;
  const { focus } = rating;
  const losses = focus.losses_w_m;
  const thermal = focus.thermal_k_m_w;
  const several = rating.states.length > 1;
  const stateAt = (list: CableState[], id: string): CableState | undefined => list.find(item => item.id === id);
  const verification = record.summary?.verification;
  const unverified = verification?.rows.filter(row => !row.passed).length ?? 0;
  const warnings = record.summary?.warnings ?? [];
  const about = several ? <Badge variant="outline">{names(focus.id)}</Badge> : undefined;
  const body = (children: ReactNode) => <div className="px-4 pb-4">{children}</div>;
  const spare = rating.margin;
  // The load of every circuit, as one number when they are alike.
  const load = rating.loads.length === 0 ? null : rating.loads.every(value => value === rating.loads[0]) ? `${compact(rating.loads[0])} A` : `${rating.loads.map(value => compact(value)).join(' / ')} A`;
  const circuits = rating.summary.circuits ?? [];
  // The temperature that decides whether the load is fine is the hottest cable's, as the method names it.
  const meter = rating.hottest ?? rating.limitingState;

  return <Panel>
    <section aria-label="校核结论" className="flex flex-col gap-4 border-b border-line px-4 py-4 xl:px-5">
      {stale && <Alert className="border-line">
        <Icon name="status/warning" className="text-attention-ink" />
        <AlertTitle className="text-attention-ink">当前输入已改</AlertTitle>
        <AlertDescription>
          数值属于历史运行。
          <Button variant="link" size="xs" className="ml-2 h-auto" onClick={onInspect}>查看变更参数</Button>
        </AlertDescription>
      </Alert>}
      <div className="flex min-w-0 items-start justify-between gap-2">
        <Metric label={record.inputs.cable.reference_model ? "参考允许电流" : "允许电流"} value={fixed(rating.ampacity)} unit="A" detail={rating.summary.ampacity?.basis_name} />
        <div className="flex shrink-0 flex-col items-end gap-1">
          {card && <TierMark tier={card.tier.tier} />}
          <span className="text-xs text-ink-2 tabular-nums">保存结果 · #{record.sequence}</span>
        </div>
      </div>
      {record.inputs.cable.reference_model && <Alert className="border-line">
        <Icon name="status/info" /><AlertTitle>独立参考算例，非厂家额定值</AlertTitle>
        <AlertDescription>目录未公开的输入采用明示构造或材料假定，仅供试算。</AlertDescription>
      </Alert>}
      {rating.basis === 'common' && <p className="-mt-2 m-0 text-xs text-ink-2">各回路同时等电流时的每回上限，不是合计。</p>}
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="text-sm text-ink-2">先到温限</span>
        <span className="break-words text-sm font-semibold text-ink">{names(rating.limiting)}</span>
      </div>
      {rating.operating.length > 0
        ? <>
          <LimitMeter label={meter.id === rating.limiting ? '导体温度' : `导体温度 · ${shortNames(meter.id)}`}
            value={meter.conductor_c} limit={meter.limit_c} from={rating.ambient} unit="°C"
            caption={load || spare !== null ? <>
              {load && <>保存负荷 <span className="text-ink tabular-nums">{load}</span></>}
              {load && spare !== null ? '，' : null}
              {spare !== null && <>{spare >= 0 ? '余量' : '超出'} <span className={cn('tabular-nums', spare >= 0 ? 'text-ink' : 'text-error')}>{fixed(Math.abs(spare))} A</span></>}
            </> : undefined} />
          {rating.withinLimit === false && <Alert variant="destructive">
            <Icon name="status/error" />
            <AlertTitle>保存负荷下 {names(meter.id)} 已经超过温限</AlertTitle>
          </Alert>}
        </>
        : <Alert className="border-line">
          <Icon name="status/warning" className="text-attention-ink" />
          <AlertTitle className="text-attention-ink">保存负荷下没有稳态解</AlertTitle>
          <AlertDescription>{rating.operatingError?.message ?? '方法没有说明原因'}</AlertDescription>
        </Alert>}
      {unverified > 0 && <Alert variant="destructive">
        <Icon name="status/error" />
        <AlertTitle>独立核对有 {unverified} 项未通过</AlertTitle>
      </Alert>}
    </section>

    <h3 className="m-0 border-b border-line bg-subtle px-4 py-2 text-xs font-medium text-ink-2">复核明细</h3>
    {circuits.length > 1 && <Disclosure title="逐回路条件上限" aside={<Badge variant="outline">{circuits.length} 回</Badge>}>
      <p className="m-0 px-4 pb-3 text-sm text-ink-2">每行只改变该回路，其余回路保持各自保存负荷。各行上限不能同时使用。</p>
      <DataTable rows={circuits} rowKey={row => row.id} columns={[
        { key: 'circuit', header: '回路', cell: row => row.label },
        { key: 'load', header: '保存负荷', unit: 'A', numeric: true, cell: row => fixed(row.load_a) },
        { key: 'limit', header: '条件上限', unit: 'A', numeric: true, cell: row => row.ampacity_a === null
          ? <span className="text-attention-ink" title={row.error?.message}>未得出</span>
          : <span className="font-semibold" title={row.limiting_cable ? `先到温限：${names(row.limiting_cable)}` : undefined}>{fixed(row.ampacity_a)}</span> },
        { key: 'margin', header: '余量', unit: 'A', numeric: true, cell: row => <span className={cn((row.margin_a ?? 0) < 0 && 'text-error')}>{fixed(row.margin_a)}</span> },
      ]} />
    </Disclosure>}
    {several && <Disclosure title="各电缆" aside={<span className="text-sm font-normal text-ink-2">{rating.states.length} 根</span>}>
      <DataTable rowKey={row => row.id} rows={rating.states} selected={focus.id} onSelect={row => onSelect(row.id === selected ? null : row.id)} columns={[
        { key: 'name', header: '电缆', cell: row => <span className="flex items-center gap-2">{shortNames(row.id)}{rating.distinct && row.id === rating.hottest?.id && <Badge variant="secondary">最热</Badge>}</span> },
        { key: 'load', header: '负荷下', unit: '°C', numeric: true, width: 'w-24', cell: row => fixed(stateAt(rating.operating, row.id)?.conductor_c) },
        { key: 'rated', header: '带满', unit: '°C', numeric: true, width: 'w-20', cell: row => fixed(stateAt(rating.rated, row.id)?.conductor_c) },
      ]} />
    </Disclosure>}

    <Disclosure title={rating.moment === 'load' ? '保存负荷下的层温' : '允许电流下的层温'} aside={about}>
      {body(<PropertyList rows={[
        { label: '导体', value: fixed(focus.conductor_c), unit: '°C' },
        { label: screenName, value: fixed(focus.sheath_c), unit: '°C' },
        ...(focus.armour_c !== null && focus.armour_c !== undefined ? [{ label: '铠装', value: fixed(focus.armour_c), unit: '°C' }] : []),
        { label: '电缆表面', value: fixed(focus.surface_c), unit: '°C' },
        { label: '距温限', value: fixed(focus.margin_k), unit: 'K' },
      ]} />)}
    </Disclosure>

    <Disclosure title="损耗" aside={about}>
      {body(<PropertyList rows={[
        { label: '导体', value: fixed(losses.conductor, 2), unit: 'W/m' },
        { label: screenName, value: fixed(losses.sheath, 2), unit: 'W/m' },
        ...(losses.armour !== undefined ? [{ label: '铠装', value: fixed(losses.armour, 2), unit: 'W/m' }] : []),
        { label: '介质', value: fixed(losses.dielectric, 2), unit: 'W/m' },
        { label: '合计', value: fixed(losses.total, 2), unit: 'W/m' },
      ]} />)}
    </Disclosure>

    <Disclosure title="热阻" aside={about}>
      {body(<PropertyList rows={[
        { label: 'T₁ 绝缘', value: fixed(thermal.t1, 3), unit: 'K·m/W' },
        ...(thermal.t2 !== undefined ? [{ label: 'T₂ 内衬', value: fixed(thermal.t2, 3), unit: 'K·m/W' }] : []),
        { label: 'T₃ 外护套', value: fixed(thermal.t3, 3), unit: 'K·m/W' },
        ...(thermal.t4_wall > 0 ? [{ label: 'T₄ 管内空气', value: fixed(thermal.t4_air, 3), unit: 'K·m/W' }, { label: 'T₄ 管壁', value: fixed(thermal.t4_wall, 3), unit: 'K·m/W' }] : []),
        { label: 'T₄ 土壤', value: fixed(thermal.t4_soil, 3), unit: 'K·m/W' },
      ]} />)}
    </Disclosure>

    {several && rating.contributions && rating.contributions.length > 0 && <Disclosure title="表面温升由谁加的" aside={about}>
      {body(<PropertyList rows={[...rating.contributions].sort((a, b) => Number(b.self) - Number(a.self) || b.temperature_rise_k - a.temperature_rise_k)
        .map(item => ({ label: item.self ? '自身' : names(item.source), value: fixed(item.temperature_rise_k), unit: 'K' }))} />)}
    </Disclosure>}

    {warnings.length > 0 && <Disclosure title="运行提示" aside={<Badge variant="attention">{warnings.length}</Badge>}>
      {body(<ul className="m-0 grid list-disc gap-1 pl-5 text-sm text-ink-2">{warnings.map(warning => <li key={warning.code + warning.message}>{warning.message}</li>)}</ul>)}
    </Disclosure>}

    {card && <Disclosure title="算法与可信度" aside={<Badge variant="outline">依据</Badge>}>
      <div className="flex flex-col gap-4 px-4 pb-4">
        <p className="m-0 text-sm text-ink">{card.tier.tier === 'deliverable'
          ? '指定公开算例有整链对照。这是方法证据，不是当前工况或厂家数据的工程批准。'
          : card.tier.meaning}</p>
        {rating.summary.ampacity?.meaning && <p className="m-0 text-sm text-ink-2">{rating.summary.ampacity.meaning}</p>}
        <PropertyList rows={[
          { label: '方法', value: <span className="block max-w-36 whitespace-normal">{card.method}</span> },
          { label: '插件', value: <span className="block max-w-36 whitespace-normal break-words">{record.plugin_id} {record.plugin_version}</span> },
          { label: '验证水平', value: LEVEL_NAMES[card.validation.level] ?? card.validation.level },
          { label: '独立核对', value: verification ? `${verification.rows.filter(row => row.passed).length} / ${verification.rows.length} 项通过` : '本次没有核对项' },
        ]} />
        {group('分档依据', card.tier.basis)}
        {group('依据的标准条款', card.standards)}
        {group('适用范围', card.scope)}
        {group('假设', card.assumptions)}
        {group('验证过的算例', card.validation.cases)}
        <Disclosure title="运行标识" className="rounded-lg border border-line">
          <div className="grid gap-2 px-4 pb-4">
            {[
              { label: '方法版本', value: record.method_version },
              { label: '输入摘要', value: record.inputs_sha256 },
              { label: '方法清单摘要', value: record.manifest_sha256 },
              { label: '请求摘要', value: record.request_sha256 },
            ].filter(item => item.value).map(item => <div key={item.label}>
              <p className="m-0 text-xs text-ink-2">{item.label}</p>
              <code className="block break-all text-xs text-ink">{item.value}</code>
            </div>)}
          </div>
        </Disclosure>
      </div>
    </Disclosure>}
  </Panel>;
}
