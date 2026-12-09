// Read-only delivery centre over the original stored files. Listing or opening does not export or approve anything.
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Download, ExternalLink, FileText, RefreshCw, Search } from 'lucide-react';
import { useState } from 'react';
import { REVIEW_NAMES } from '@shared/format';
import type { DeliveryIndexEntry } from '@shared/types';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { EmptyState } from '@/kit/workbench/premise';
import { api } from '@/state/api';

const typeNames = { calculation: '计算书', specification: '规格书' };
const date = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' });
const PAGE_SIZE = 15;
const heading = (row: DeliveryIndexEntry) => row.kind === 'calculation' ? row.title : row.report.title;
const provenance = (row: DeliveryIndexEntry) => row.kind === 'calculation' ? row.project.name : `第 ${row.report.version} 版`;

function DeliveryRow({ row }: { row: DeliveryIndexEntry }) {
  const calculation = row.kind === 'calculation';
  const href = calculation ? row.url : row.report.url;
  const dateString = calculation ? row.created : row.report.created;
  const preview = calculation ? href : `${href}?preview=1`;
  const download = calculation ? `${href}?download` : href;
  return <TableRow>
    <TableCell className="font-medium"><div className="flex items-center gap-2"><FileText className="size-4 shrink-0 text-ink-2" />{heading(row)}</div></TableCell>
    <TableCell><Badge variant="secondary">{typeNames[row.kind]}</Badge> <Badge variant="outline">
      {calculation ? row.run_status === 'failed' ? '计算失败记录' : 'HTML' : REVIEW_NAMES[row.report.review]}
    </Badge></TableCell>
    <TableCell className="text-ink-2">
      {calculation ? <Link to="/p/$projectId" params={{ projectId: row.project.id }} search={{ run: row.run }} className="hover:underline">{row.project.name} · #{row.sequence}</Link>
        : row.series ? <Link to="/library/$seriesId" params={{ seriesId: row.series }} search={{ spec: row.report.spec, version: row.report.version }} className="hover:underline">{provenance(row)}</Link> : provenance(row)}
    </TableCell>
    <TableCell className="whitespace-nowrap text-ink-2">{Number.isNaN(Date.parse(dateString)) ? '—' : date.format(new Date(dateString))}</TableCell>
    <TableCell><div className="flex items-center gap-1">
      <a aria-label={`预览${typeNames[row.kind]}：${heading(row)}`} className={buttonVariants({ variant: 'ghost', size: 'sm' })} href={preview} target="_blank" rel="noopener noreferrer"><ExternalLink />预览</a>
      <a aria-label={`下载${typeNames[row.kind]}：${heading(row)}`} className={buttonVariants({ variant: 'ghost', size: 'sm' })} href={download} download><Download />下载</a>
      {!calculation && <a className={buttonVariants({ variant: 'ghost', size: 'sm' })} href={`${href}/snapshot`} download>来源快照</a>}
    </div></TableCell>
  </TableRow>;
}

export function DeliveriesPage() {
  const query = useQuery({ queryKey: ['delivery-index'], queryFn: api.deliveries, staleTime: 15_000 });
  const [tab, setTab] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const term = search.trim().toLocaleLowerCase();
  const matches = (query.data ?? []).filter(row => (tab === 'all' || row.kind === tab)
    && [heading(row), provenance(row), typeNames[row.kind]].join(' ').toLocaleLowerCase().includes(term));
  return <section className="min-h-0 overflow-auto p-3 sm:p-6" aria-label="交付文件">
    <Card className="gap-4 border border-line ring-0">
      <CardHeader>
        <CardTitle><h1 className="m-0 text-h1">交付文件</h1></CardTitle>
        <CardDescription>查看已生成的计算书与规格书，追溯到保存的运行或型号版本。</CardDescription>
        <CardAction><Button variant="outline" size="sm" onClick={() => void query.refetch()} disabled={query.isFetching}><RefreshCw />刷新</Button></CardAction>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-4">
        <InputGroup className="w-full max-w-md">
          <InputGroupAddon><Search /></InputGroupAddon>
          <InputGroupInput aria-label="搜索交付文件" placeholder="搜索文件、工程或型号版本" value={search} onChange={event => { setSearch(event.target.value); setLimit(PAGE_SIZE); }} />
        </InputGroup>
        <Tabs value={tab} onValueChange={value => { setTab(value as string); setLimit(PAGE_SIZE); }}>
          <TabsList aria-label="交付文件类型"><TabsTrigger value="all">全部</TabsTrigger><TabsTrigger value="calculation">计算书</TabsTrigger><TabsTrigger value="specification">规格书</TabsTrigger></TabsList>
          {['all', 'calculation', 'specification'].map(value => <TabsContent key={value} value={value}>
            {value === tab && (query.isPending ? <Skeleton aria-label="正在载入交付文件" className="h-24 w-full" /> : query.isError ? <Alert variant="destructive">
              <AlertDescription>无法读取本机交付文件。请尝试刷新。</AlertDescription>
            </Alert> : matches.length === 0 ? <EmptyState icon="object/file" title={term ? '没有匹配的文件' : '还没有交付文件'}
              description={term ? '试试其他关键词。' : '在工程运行里导出计算书，或在型号工作区生成规格书。'} />
              : <div className="overflow-hidden rounded-card border border-line"><Table className="min-w-192">
                <TableCaption className="sr-only">保存的交付文件</TableCaption>
                <TableHeader className="bg-subtle"><TableRow><TableHead>文件</TableHead><TableHead>类型与状态</TableHead><TableHead>来源</TableHead><TableHead>记录时间</TableHead><TableHead>操作</TableHead></TableRow></TableHeader>
                <TableBody>{matches.slice(0, limit).map(row => <DeliveryRow key={row.kind === 'calculation' ? `${row.project.id}/${row.run}` : row.report.id} row={row} />)}</TableBody>
              </Table></div>)}
          </TabsContent>)}
        </Tabs>
        {matches.length > limit && <Button className="self-center" variant="outline" onClick={() => setLimit(value => value + PAGE_SIZE)}>加载更多（已显示 {limit} / {matches.length}）</Button>}
      </CardContent>
    </Card>
  </section>;
}
