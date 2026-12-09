// Read-only delivery centre over original stored files; opening a card never exports or approves anything.
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Download, ExternalLink, FileCode2, FileText, RefreshCw, Search, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { REVIEW_NAMES } from '@shared/format';
import type { DeliveryIndexEntry } from '@shared/types';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardFooter } from '@/components/ui/card';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { EmptyState } from '@/kit/workbench/premise';
import { cn } from '@/lib/utils';
import { api } from '@/state/api';

const types = {
  calculation: { name: '计算书', format: 'HTML', icon: FileCode2, tone: 'bg-agent-fill text-agent-ink' },
  specification: { name: '规格书', format: 'PDF', icon: FileText, tone: 'bg-attention-fill text-attention-ink' },
} as const;
type DeliveryKind = keyof typeof types;
type DeliveryTab = DeliveryKind | 'all';
const kinds = ['calculation', 'specification'] as const;
const tabs = ['all', ...kinds] as const;
const date = new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const PAGE_SIZE = 15;
const heading = (row: DeliveryIndexEntry) => row.kind === 'calculation' ? row.title : row.report.title;
const provenance = (row: DeliveryIndexEntry) => row.kind === 'calculation' ? row.project.name : `第 ${row.report.version} 版`;

function FileSource({ row }: { row: DeliveryIndexEntry }) {
  const link = 'inline break-words text-ink-2 underline decoration-line-strong underline-offset-4 hover:text-ink';
  if (row.kind === 'calculation') return <Link to="/p/$projectId" params={{ projectId: row.project.id }} search={{ run: row.run }}
    className={link}>{row.project.name} · #{row.sequence}</Link>;
  return row.series ? <Link to="/library/$seriesId" params={{ seriesId: row.series }} search={{ spec: row.report.spec, version: row.report.version }}
    className={link}>{provenance(row)}</Link> : provenance(row);
}

function DeliveryCard({ row }: { row: DeliveryIndexEntry }) {
  const calculation = row.kind === 'calculation';
  const { icon: FileIcon, name, format, tone } = types[row.kind];
  const title = heading(row);
  const href = calculation ? row.url : row.report.url;
  const created = calculation ? row.created : row.report.created;
  const preview = calculation ? href : `${href}?preview=1`;
  const download = calculation ? `${href}?download` : href;
  return <Card size="sm" role="listitem" aria-label={title} data-delivery-format={format} className="min-w-0 gap-0 rounded-2xl border border-line py-0 shadow-none ring-0">
    <CardContent className="flex min-w-0 items-start gap-3 px-4 pt-4 pb-3">
      <div className={cn('grid size-14 shrink-0 place-content-center justify-items-center gap-1 rounded-xl', tone)} aria-label={format} role="img">
        <FileIcon className="size-5" aria-hidden="true" />
        <span className="font-mono text-xs font-semibold">{format}</span>
      </div>
      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex flex-wrap items-start gap-2">
          <h3 className="m-0 min-w-0 break-words text-base font-medium leading-snug text-ink">{title}</h3>
          {calculation ? row.run_status === 'failed' && <Badge variant="attention">计算失败记录</Badge>
            : <Badge variant="outline">{REVIEW_NAMES[row.report.review]}</Badge>}
        </div>
        <div className="min-w-0 text-sm text-ink-2"><FileSource row={row} /></div>
        <div className="text-xs text-ink-2">{Number.isNaN(Date.parse(created)) ? '—' : <time dateTime={created}>{date.format(new Date(created))}</time>}</div>
      </div>
    </CardContent>
    <CardFooter className="flex flex-wrap items-center gap-1 border-t border-line bg-surface px-3 py-2">
      <a aria-label={`预览${name}：${title}`} className={buttonVariants({ variant: 'outline', size: 'sm' })} href={preview} target="_blank" rel="noopener noreferrer"><ExternalLink data-icon="inline-start" />预览</a>
      <a aria-label={`下载${name}：${title}`} className={buttonVariants({ variant: 'ghost', size: 'sm' })} href={download} download><Download data-icon="inline-start" />下载</a>
      {!calculation && <a className={buttonVariants({ variant: 'ghost', size: 'sm' })} href={`${href}/snapshot`} download><ShieldCheck data-icon="inline-start" />来源快照</a>}
    </CardFooter>
  </Card>;
}

function DeliveryGroup({ kind, rows, count }: { kind: DeliveryKind; rows: DeliveryIndexEntry[]; count: number }) {
  const { name, format, tone } = types[kind];
  return <section className="flex min-w-0 flex-col gap-3" aria-labelledby={`deliveries-${kind}`}>
    <header className="flex items-center gap-2">
      <h2 id={`deliveries-${kind}`} className="m-0 text-h3 text-ink">{name}</h2>
      <Badge className={cn('border-transparent font-mono', tone)} variant="outline">{format}</Badge>
      <span className="ml-auto text-xs tabular-nums text-ink-2">{count} 份</span>
    </header>
    <div className="grid gap-3" role="list" aria-label={`保存的${name}`}>
      {rows.map(row => <DeliveryCard key={row.kind === 'calculation' ? `${row.project.id}/${row.run}` : row.report.id} row={row} />)}
    </div>
  </section>;
}

export function DeliveriesPage() {
  const query = useQuery({ queryKey: ['delivery-index'], queryFn: api.deliveries, staleTime: 15_000 });
  const [tab, setTab] = useState<DeliveryTab>('all');
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const term = search.trim().toLocaleLowerCase();
  const filtered = (query.data ?? []).filter(row => [
    heading(row), provenance(row), types[row.kind].name, types[row.kind].format,
  ].join(' ').toLocaleLowerCase().includes(term));
  const counts = { all: filtered.length, calculation: filtered.filter(row => row.kind === 'calculation').length,
    specification: filtered.filter(row => row.kind === 'specification').length };
  const matches = tab === 'all' ? filtered : filtered.filter(row => row.kind === tab);
  const visible = matches.slice(0, limit);
  return <section className="min-h-0 min-w-0 flex-1 overflow-auto px-3 py-5 sm:px-6 sm:py-8" aria-label="交付文件">
    <div className="mx-auto flex min-w-0 max-w-6xl flex-col gap-5">
      <header className="flex min-w-0 items-center justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h1 className="m-0 text-h1 text-ink">交付文件</h1>
          <p className="m-0 text-sm text-ink-2">已保存的文件与原始记录</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void query.refetch()} disabled={query.isFetching}><RefreshCw data-icon="inline-start" />刷新</Button>
      </header>
      <InputGroup className="w-full max-w-md">
        <InputGroupAddon><Search /></InputGroupAddon>
        <InputGroupInput aria-label="搜索交付文件" placeholder="搜索文件、工程或型号版本" value={search} onChange={event => { setSearch(event.target.value); setLimit(PAGE_SIZE); }} />
      </InputGroup>
      <Tabs className="gap-4" value={tab} onValueChange={value => { setTab(value as DeliveryTab); setLimit(PAGE_SIZE); }}>
        <TabsList variant="line" aria-label="交付文件类型" className="w-full gap-4">
          {tabs.map(value => {
            const label = value === 'all' ? '全部' : types[value].name;
            return <TabsTrigger key={value} value={value} aria-label={label}>{label}
              {!query.isPending && !query.isError && <span className="font-mono text-xs text-ink-2" aria-hidden="true">{counts[value]}</span>}
            </TabsTrigger>;
          })}
        </TabsList>
        {tabs.map(value => <TabsContent key={value} value={value} className="min-w-0">
          {value === tab && (query.isPending
            ? <Skeleton aria-label="正在载入交付文件" className="h-28 w-full" />
            : query.isError ? <Alert variant="destructive"><AlertDescription>无法读取本机交付文件。请尝试刷新。</AlertDescription></Alert>
              : matches.length === 0 ? <EmptyState icon="object/file" title={term ? '没有匹配的文件' : '还没有交付文件'}
                description={term ? '试试其他关键词。' : value === 'calculation' ? '在工程运行里导出计算书。' : value === 'specification' ? '在型号工作区生成规格书。' : '在工程运行或型号工作区生成。'} />
                : <div className={cn('grid items-start gap-6', value === 'all' && counts.calculation > 0 && counts.specification > 0 && 'lg:grid-cols-2')}>
                  {kinds.map(kind => {
                    const rows = visible.filter(row => row.kind === kind);
                    return rows.length > 0 && <DeliveryGroup key={kind} kind={kind} rows={rows} count={counts[kind]} />;
                  })}
                </div>)}
        </TabsContent>)}
      </Tabs>
      {matches.length > limit && <Button className="self-center" variant="outline" onClick={() => setLimit(value => value + PAGE_SIZE)}>加载更多（已显示 {limit} / {matches.length}）</Button>}
    </div>
  </section>;
}
