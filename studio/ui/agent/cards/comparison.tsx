import { Link } from '@tanstack/react-router';
import { fixed } from '@shared/format';
import type { CardRef } from '@shared/types';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { CardFrame } from '@/kit/chat/cards';
import { Disclosure } from '@/kit/disclosure';
import { Icon } from '@/kit/icon';

export function RatingComparisonResult({ card }: { card: Extract<CardRef, { kind: 'rating_comparison' }> }) {
  const { baseline, candidate, delta_a, note, input_changes = [], comparison_context } = card.comparison;
  const rows = [{ name: '基准', value: baseline }, { name: '对照', value: candidate }];
  return <CardFrame icon="action/history" title="已保存校核记录比较" data-card="rating-comparison"
    actions={rows.map(({ name, value }) => <Link key={name} to="/p/$projectId" params={{ projectId: card.project }} search={{ run: value.run }}
      className={buttonVariants({ variant: 'ghost', size: 'sm' })}><Icon name="action/external" data-icon="inline-start" />打开{name} #{value.sequence}</Link>)}>
    <Table>
      <TableHeader><TableRow><TableHead>记录</TableHead><TableHead>口径</TableHead><TableHead numeric>允许电流（A）</TableHead></TableRow></TableHeader>
      <TableBody>{rows.map(({ name, value }) => <TableRow key={name}>
        <TableCell>{name} #{value.sequence}</TableCell>
        <TableCell>{value.basis_name || value.basis}</TableCell>
        <TableCell numeric>{fixed(value.value_a)}</TableCell>
      </TableRow>)}</TableBody>
    </Table>
    <p className="mt-3 mb-1 text-sm text-ink">
      {delta_a === null ? '不计算差值' : <>对照 − 基准：<strong className="tabular-nums">{delta_a > 0 ? '+' : ''}{fixed(delta_a)} A</strong></>}
    </p>
    <p className="m-0 text-sm text-ink-2">{note}</p>
    {comparison_context && <p className="mt-2 mb-0 text-sm text-ink-2">{comparison_context}</p>}
    {input_changes.length > 0 && <Disclosure title="输入差异" defaultOpen={input_changes.length === 1}
      aside={<Badge variant="secondary">{input_changes.length} 项</Badge>} className="mt-2 border-t border-line">
      <Table>
        <TableHeader><TableRow><TableHead>参数</TableHead><TableHead>基准</TableHead><TableHead>对照</TableHead></TableRow></TableHeader>
        <TableBody>{input_changes.map(({ label, before, after }, index) => <TableRow key={`${label}/${index}`}>
          <TableCell className="whitespace-normal">{label}</TableCell>
          <TableCell className="whitespace-normal tabular-nums">{before}</TableCell>
          <TableCell className="whitespace-normal font-medium tabular-nums">{after}</TableCell>
        </TableRow>)}</TableBody>
      </Table>
    </Disclosure>}
    <Disclosure title="记录来源与版本" className="mt-2 border-t border-line">
      <dl className="m-0 flex flex-col gap-2 px-4 pb-2 text-sm">
        {rows.map(({ name, value }) => <div key={name}>
          <dt className="font-medium text-ink">{name} #{value.sequence}</dt>
          <dd className="m-0 text-ink-2">{value.plugin} {value.plugin_version} · 方法 {value.method_version}</dd>
          <dd className="m-0 break-all text-xs text-ink-2">输入 SHA-256：{value.inputs_sha256}</dd>
          <dd className="m-0 break-all text-xs text-ink-2">插件 SHA-256：{value.manifest_sha256}</dd>
        </div>)}
      </dl>
    </Disclosure>
  </CardFrame>;
}
