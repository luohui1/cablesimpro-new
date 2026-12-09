import { lazy, Suspense } from 'react';
import { Link } from '@tanstack/react-router';
import { fixed } from '@shared/format';
import type { CardRef, RatingComparison, RunRecord } from '@shared/types';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CardFrame } from '@/kit/chat/cards';
import { Disclosure } from '@/kit/disclosure';
import { Icon } from '@/kit/icon';
import { useRun } from '@/state/queries';
import { useEngineeringCanvas } from '../engineering-canvas';
import { ComparisonSection } from './comparison-section';
import { SavedOperatingFacts } from './operating-facts';

const ComparisonCad = lazy(() => import('./comparison-cad').then(module => ({ default: module.ComparisonCad })));

const ComparisonBody = lazy(() => import('./comparison-cad').then(module => ({ default: module.ComparisonBody })));
type ComparisonRef = Extract<CardRef, { kind: 'rating_comparison' }>;

const sameSavedRun = (record: RunRecord, project: string, row: RatingComparison['baseline']) =>
  record.project.id === project && record.id === row.run && record.kind === 'rating' && record.status === 'succeeded'
  && record.inputs_sha256 === row.inputs_sha256 && record.manifest_sha256 === row.manifest_sha256;

function PreviewUnavailable() {
  return <Alert variant="destructive"><Icon name="status/error" /><AlertTitle>无法读取对应运行快照</AlertTitle>
    <AlertDescription>不会用当前工程的输入替代。请打开下方对应运行核对。</AlertDescription>
  </Alert>;
}

function ComparisonViews({ card, docked = false }: { card: ComparisonRef; docked?: boolean }) {
  const { baseline, candidate } = card.comparison;
  const a = useRun(card.project, baseline.run);
  const b = useRun(card.project, candidate.run);
  const ready = a.data && b.data && sameSavedRun(a.data, card.project, baseline) && sameSavedRun(b.data, card.project, candidate)
    ? { baseline: a.data, candidate: b.data } : null;
  const preview = (kind: '2d' | '3d' | 'thermal') => {
    if (ready) {
      if (kind === '2d') return <ComparisonSection {...ready} />;
      if (kind === 'thermal') return <ThermalSummary {...ready} />;
      return <Suspense fallback={<Skeleton aria-label="正在打开三维视图" className="h-40 w-full" />}>
        {docked ? <ComparisonBody project={card.project} {...ready} /> : <ComparisonCad project={card.project} {...ready} />}
      </Suspense>;
    }
    return a.isPending || b.isPending ? <Skeleton aria-label="正在读取保存运行" className="h-40 w-full" /> : <PreviewUnavailable />;
  };
  return <Tabs defaultValue="2d" className={docked ? 'min-h-0 min-w-0 flex-1 gap-0 overflow-hidden' : 'mt-3 min-w-0 gap-3'}>
    <div className={docked ? 'shrink-0 overflow-x-auto border-b border-line px-4 py-2' : undefined}>
      <TabsList aria-label="对比视图">
        <TabsTrigger value="2d">2D 断面</TabsTrigger>
        <TabsTrigger value="3d">3D 模型</TabsTrigger>
        <TabsTrigger value="thermal">温度与损耗</TabsTrigger>
      </TabsList>
    </div>
    <TabsContent value="2d" className={docked ? 'min-h-0 overflow-y-auto px-4 py-3' : undefined}>{preview('2d')}</TabsContent>
    <TabsContent value="3d" className={docked ? 'flex min-h-0 flex-col overflow-hidden' : undefined}>{preview('3d')}</TabsContent>
    <TabsContent value="thermal" className={docked ? 'min-h-0 overflow-y-auto px-4 py-3' : undefined}>{preview('thermal')}</TabsContent>
  </Tabs>;
}

export function RatingComparisonResult({ card }: { card: ComparisonRef }) {
  const { baseline, candidate, delta_a, note, input_changes = [], comparison_context } = card.comparison;
  const canvas = useEngineeringCanvas();
  const id = JSON.stringify(['rating-comparison', card.project, baseline.run, candidate.run, baseline.inputs_sha256, candidate.inputs_sha256]);
  const rows = [{ name: '基准', value: baseline }, { name: '对照', value: candidate }];
  const open = canvas?.activeId === id;
  return <CardFrame icon="action/history" title="工程校核对比" data-card="rating-comparison"
    aside={delta_a === null ? <Badge variant="attention">口径不同</Badge>
      : <Badge variant="secondary" className="tabular-nums">对照 {delta_a > 0 ? '+' : ''}{fixed(delta_a)} A</Badge>}
    actions={rows.map(({ name, value }) => <Link key={name} to="/p/$projectId" params={{ projectId: card.project }} search={{ run: value.run }}
      className={buttonVariants({ variant: 'ghost', size: 'sm' })}><Icon name="action/external" data-icon="inline-start" />打开{name} #{value.sequence}</Link>)}>
    <div className="grid grid-cols-2 divide-x divide-line rounded-lg border border-line bg-subtle">
      {rows.map(({ name, value }) => <div key={name} className="min-w-0 px-3 py-2">
        <span className="text-xs text-ink-2">{name} #{value.sequence} · {value.basis_name || value.basis}</span>
        <p className="m-0 text-xl font-semibold text-ink tabular-nums">{fixed(value.value_a)} <span className="text-sm font-normal text-ink-2">A</span></p>
      </div>)}
    </div>
    {delta_a === null && <p className="mb-0 text-sm text-ink-2">{note}</p>}
    {canvas ? <Button type="button" variant="outline" size="sm" className="mt-3" aria-expanded={open}
      onClick={() => open ? canvas.close() : canvas.open({
        id, title: '工程校核对比', description: `基准 #${baseline.sequence} / 对照 #${candidate.sequence} · 保存的运行快照`,
        content: <ComparisonViews card={card} docked />,
      })}>
      <Icon name="tool/view-3d" data-icon="inline-start" />{open ? '收起工程画布' : '打开工程画布'}
    </Button> : <ComparisonViews card={card} />}
    {input_changes.length > 0 && <Disclosure title="输入差异" defaultOpen={input_changes.length === 1}
      aside={<Badge variant="secondary">{input_changes.length} 项</Badge>} className="mt-3 border-t border-line">
      <Table>
        <TableHeader><TableRow><TableHead>参数</TableHead><TableHead>基准</TableHead><TableHead>对照</TableHead></TableRow></TableHeader>
        <TableBody>{input_changes.map(({ label, before, after }, index) => <TableRow key={`${label}/${index}`}>
          <TableCell className="whitespace-normal">{label}</TableCell>
          <TableCell className="whitespace-normal tabular-nums">{before}</TableCell>
          <TableCell className="whitespace-normal font-medium tabular-nums">{after}</TableCell>
        </TableRow>)}</TableBody>
      </Table>
      {comparison_context && <p className="m-0 px-4 py-2 text-xs text-ink-2">{comparison_context}</p>}
    </Disclosure>}
    {!input_changes.length && comparison_context && <p className="mt-3 mb-0 text-xs text-ink-2">{comparison_context}</p>}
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

function ThermalSummary({ baseline, candidate }: { baseline: RunRecord; candidate: RunRecord }) {
  return <div className="grid grid-cols-2 gap-3" aria-label="保存负荷下的温度与损耗">
    {[baseline, candidate].map((record, index) => <section key={record.id} className="min-w-0 rounded-lg border border-line px-3 py-2">
      <h4 className="m-0 text-sm font-semibold">{index === 0 ? '基准' : '对照'} #{record.sequence} · 保存负荷下最热电缆</h4>
      <SavedOperatingFacts record={record} />
    </section>)}
  </div>;
}
