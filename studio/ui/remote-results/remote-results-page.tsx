import { useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { exportResponse, readRemoteReceipt, type RemoteCase, type RemoteReceipt } from './receipt';

const title: Record<string, string> = { succeeded: '成功', failed: '失败', refused: '拒算', invalid: '无效', cancelled: '已取消' };

function ResultCase({ receipt, item }: { receipt: RemoteReceipt; item: RemoteCase }) {
  const download = () => {
    const payload = exportResponse(receipt, item);
    if (!payload) return;
    const url = URL.createObjectURL(new Blob([payload], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'CableStudio-FEM-' + item.id + '.json';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return <Card>
    <CardHeader>
      <CardTitle>工况 {item.id}</CardTitle>
      <CardDescription>原回执状态：{title[item.status] ?? item.status}</CardDescription>
    </CardHeader>
    <CardContent className="grid gap-4">
      {item.summary && <Alert><AlertDescription>{item.summary}</AlertDescription></Alert>}
      {item.scalars.length > 0 ? <div className="overflow-x-auto"><Table>
        <TableHeader><TableRow><TableHead>指标</TableHead><TableHead>对象</TableHead><TableHead>记录值</TableHead><TableHead>状态</TableHead></TableRow></TableHeader>
        <TableBody>{item.scalars.map((row, index) => <TableRow key={index}>
          <TableCell className="font-mono">{row.key}</TableCell>
          <TableCell>{row.entity || '—'}</TableCell>
          <TableCell className="tabular-nums">{row.value === null ? '—' : String(row.value)}{row.unit && ` ${row.unit}`}</TableCell>
          <TableCell>{row.status || '—'}</TableCell>
        </TableRow>)}</TableBody>
      </Table></div> : <p className="m-0 text-sm text-ink-2">该工况没有可展示的标量结果。</p>}
      {item.totalScalars > 200 && <p className="m-0 text-sm text-ink-2">仅预览前 200 条；请保留原回执。</p>}
      {item.fem && <section className="grid gap-2 rounded-field border border-line p-4">
        <h2 className="m-0 text-sm font-semibold">单回路 FEM 热响应</h2>
        <p className="m-0 text-xs text-ink-2">声明工件摘要：<span className="break-all font-mono">{item.fem.artifactDigest}</span></p>
        <p className="m-0 text-sm text-ink-2">{item.fem.periodic ? '工件末点符合周期页面的稳态输入要求。' : item.fem.periodicNote}</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={download}>提取 FEM 响应 JSON</Button>
          <Link className={buttonVariants({ variant: 'ghost' })} to="/emergency-rating">打开应急校核</Link>
          {item.fem.periodic && <Link className={buttonVariants({ variant: 'ghost' })} to="/periodic-rating">打开周期温升</Link>}
        </div>
      </section>}
    </CardContent>
  </Card>;
}

export function RemoteResultsPage() {
  const [data, setData] = useState<{ receipt: RemoteReceipt; fileDigest: string } | null>(null);
  const [selected, setSelected] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  async function open(file: File) {
    const current = ++request.current;
    setData(null); setError(''); setBusy(true);
    try {
      const result = await readRemoteReceipt(file);
      if (current === request.current) { setData(result); setSelected(result.receipt.cases[0].id); }
    } catch (e) { if (current === request.current) setError(e instanceof Error ? e.message : '无法读取回执。'); }
    finally { if (current === request.current) setBusy(false); }
  }
  const receipt = data?.receipt;
  const item = receipt?.cases.find(row => row.id === selected);
  return <main className="min-h-0 flex-1 overflow-auto bg-surface">
    <div className="mx-auto grid max-w-6xl gap-5 p-5 md:p-8">
      <header className="grid gap-2"><h1 className="m-0 text-2xl font-semibold">超算结果回执</h1>
        <p className="m-0 text-sm text-ink-2">打开「我的 → 超算」下载的 Slurm 结果 JSON，在本机核对工况和来源。不会联网、重跑作业或写入工程。</p></header>
      <Card><CardHeader><CardTitle>打开本地回执</CardTitle><CardDescription>UTF-8 JSON，最大 8 MiB。校验数据结构和摘要格式，不验证服务器签名或原始压缩结果。</CardDescription></CardHeader>
        <CardContent className="flex flex-wrap items-end gap-3">
          <div className="grid flex-1 gap-2"><Label htmlFor="remote-receipt">选择 Slurm 结果 JSON</Label>
            <Input id="remote-receipt" type="file" accept=".json,application/json" disabled={busy}
              onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void open(file); }} /></div>
          {data && <Button variant="outline" onClick={() => { request.current++; setData(null); setSelected(''); setError(''); setBusy(false); }}>清除预览</Button>}
        </CardContent>
      </Card>
      {error && <Alert variant="destructive"><AlertTitle>未打开回执</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}
      {receipt && <Card><CardHeader><CardTitle>Slurm 任务 {receipt.job}</CardTitle>
        <CardDescription>{receipt.plugin} {receipt.version} · {receipt.capability} · 方法 {receipt.methodVersion}</CardDescription></CardHeader>
        <CardContent className="grid gap-3">
          <Badge variant="outline" className="w-fit">本机只读 · 未认证回执</Badge>
          <dl className="m-0 grid gap-2 text-sm">
            <div><dt className="font-medium">任务 / 运行标识</dt><dd className="m-0 break-all">{receipt.task} / {receipt.run}</dd></div>
            <div><dt className="font-medium">声明冻结请求 / 计划摘要</dt><dd className="m-0 break-all font-mono">{receipt.requestDigest}<br />{receipt.planDigest}</dd></div>
            <div><dt className="font-medium">本地回执文件 SHA-256</dt><dd className="m-0 break-all font-mono">{data.fileDigest}</dd></div>
          </dl>
          <div className="grid max-w-md gap-2"><Label htmlFor="receipt-case">工况 ({receipt.cases.length})</Label>
            <Select value={selected} onValueChange={value => value && setSelected(value)}><SelectTrigger id="receipt-case"><SelectValue /></SelectTrigger>
              <SelectContent>{receipt.cases.map(row => <SelectItem key={row.id} value={row.id}>{row.id} · {title[row.status] ?? row.status}</SelectItem>)}</SelectContent>
            </Select></div>
        </CardContent>
      </Card>}
      {receipt && item && <ResultCase receipt={receipt} item={item} />}
    </div>
  </main>;
}
