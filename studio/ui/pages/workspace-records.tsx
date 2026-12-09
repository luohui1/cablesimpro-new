import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { RefreshCw, Search } from 'lucide-react';
import { useState } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Disclosure } from '@/kit/disclosure';
import { api } from '@/state/api';
import type { RunHeader } from '@shared/types';

const NAMES: Record<RunHeader['kind'], string> = { rating: '载流量', sweep: '参数扫描', selection: '方案选型' };
const time = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' });
const dated = (value: string) => Number.isNaN(new Date(value).valueOf()) ? '—' : time.format(new Date(value));

export function RunsPage() {
  const query = useQuery({ queryKey: ['run-index'], queryFn: api.runIndex, staleTime: 15_000 });
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(15);
  const rows = (query.data ?? []).filter(row =>
    [row.project.name, row.title, NAMES[row.kind], row.headline ?? ''].join(' ').toLowerCase().includes(search.trim().toLowerCase()));
  return <section className="min-h-0 overflow-auto p-3 sm:p-6" aria-label="运行记录">
    <Card className="gap-4 border border-line ring-0">
      <CardHeader>
        <CardTitle><div className="flex flex-wrap items-center gap-2"><h1 className="m-0 text-h1">运行记录</h1>{query.data && <Badge variant="outline">{query.data.length} 次运行</Badge>}</div></CardTitle>
        <CardDescription>查看本机工程保存的载流量、扫描和选型记录。</CardDescription>
        <CardAction><Button variant="outline" size="sm" onClick={() => void query.refetch()} disabled={query.isFetching}><RefreshCw />刷新</Button></CardAction>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-4">
        <InputGroup className="w-full max-w-md">
          <InputGroupAddon><Search /></InputGroupAddon>
          <InputGroupInput aria-label="搜索运行记录" value={search} placeholder="搜索工程、运行或结论" onChange={event => { setSearch(event.target.value); setLimit(15); }} />
        </InputGroup>
        {query.isPending ? <Skeleton className="h-24 w-full" /> : query.isError ? <Alert variant="destructive"><AlertDescription>无法读取本机运行记录。</AlertDescription></Alert>
          : rows.length === 0 ? <Alert><AlertDescription>{search ? '没有匹配的运行记录。' : '还没有保存的运行。完成一次校核后，记录会出现在这里。'}</AlertDescription></Alert>
          : <div className="overflow-x-auto rounded-card border border-line">
            <Table className="min-w-160">
              <TableHeader className="bg-subtle"><TableRow><TableHead>运行</TableHead><TableHead>所属工程</TableHead><TableHead>状态</TableHead><TableHead>结论摘要</TableHead><TableHead>时间</TableHead></TableRow></TableHeader>
              <TableBody>{rows.slice(0, limit).map(run => <TableRow key={`${run.project.id}/${run.id}`}>
                <TableCell className="font-medium"><Link to="/p/$projectId" params={{ projectId: run.project.id }} search={{ run: run.id }} className="hover:underline">{NAMES[run.kind]} · #{run.sequence}</Link></TableCell>
                <TableCell>{run.project.name}</TableCell>
                <TableCell><Badge variant={run.status === 'failed' || !run.current ? 'outline' : 'secondary'}>{run.status === 'failed' ? '失败' : run.current ? '当前输入' : '历史输入'}</Badge></TableCell>
                <TableCell>{run.headline ?? '查看原始结果'}</TableCell><TableCell className="whitespace-nowrap text-ink-2">{dated(run.created)}</TableCell>
              </TableRow>)}</TableBody>
            </Table>
          </div>}
        {rows.length > limit && <Button className="self-center" variant="outline" onClick={() => setLimit(value => value + 15)}>加载更多（已显示 {limit} / {rows.length}）</Button>}
      </CardContent>
    </Card>
  </section>;
}

interface MethodRow { id: string; title: string; family: string; summary: string; plugin: string; method_version: string; limitations: string[]; validation_cases: string[] }

export function MethodsPage() {
  const query = useQuery({ queryKey: ['method-catalogue'], queryFn: () => api.op<MethodRow[]>('methods.list', {}), staleTime: 60_000 });
  return <section aria-label="计算方法" className="min-h-0 overflow-auto p-3 sm:p-6">
    <h1 className="m-0 mb-4 text-h1">计算方法</h1>
    {query.isPending ? <Skeleton className="h-24 w-full" /> : query.isError ? <Alert variant="destructive"><AlertDescription>无法读取本机插件的方法清单。</AlertDescription></Alert>
      : <div className="grid gap-4">{query.data.map(method => <Card key={method.id} className="gap-3 border border-line ring-0">
        <CardHeader><CardTitle>{method.title}</CardTitle><CardDescription>{method.plugin} · {method.method_version}</CardDescription>
          <CardAction><Badge variant="secondary">{method.family}</Badge></CardAction>
        </CardHeader>
        <CardContent className="grid gap-2"><p className="m-0 text-sm">{method.summary}</p>
          <Disclosure title="适用限制与验证算例">
            <ul className="my-2 list-disc space-y-1 pl-5 text-sm text-ink-2">{[...method.limitations, ...method.validation_cases].map((text, index) => <li key={index}>{text}</li>)}</ul>
          </Disclosure>
        </CardContent>
      </Card>)}</div>}
  </section>;
}
