import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldLabel } from '@/components/ui/field';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { PageHeader } from '@/kit/workbench/page';
import { api } from '@/state/api';
import { LV_INSTALLATION, lvConditionRows, type LvInstallation, type LvReferenceProduct, type LvReferenceRecord } from '@shared/lv-reference';
import { messageOf } from './edit';
import { RatingFrame } from './frame';

const indexKey = ['lv-reference', 'records'] as const;

function launchDownload(report: { filename: string; html: string }) {
  const url = URL.createObjectURL(new Blob([report.html], { type: 'text/html;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = report.filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function LvReferencePage() {
  const q = useQueryClient();
  const products = useQuery({ queryKey: ['lv-reference', 'products'], queryFn: () => api.op<LvReferenceProduct[]>('lv.reference.products', {}) });
  const archive = useQuery({ queryKey: indexKey, queryFn: () => api.op<LvReferenceRecord[]>('lv.reference.list', {}) });
  const [productId, setProductId] = useState<string | null>(null);
  const [installation, setInstallation] = useState<LvInstallation | null>(null);
  const [selectedRecord, setSelectedRecord] = useState<LvReferenceRecord | null>(null);
  const product = products.data?.find(item => item.product_id === productId);
  const config = product?.configurations.find(item => item.conditions.installation === installation);
  const run = useMutation({
    mutationFn: ({ id, conditions }: { id: string; conditions: NonNullable<typeof config>['conditions'] }) =>
      api.op<LvReferenceRecord>('lv.reference.rating', { product_id: id, conditions }),
    onSuccess: (record) => {
      setSelectedRecord(record);
      void q.invalidateQueries({ queryKey: indexKey });
    },
  });
  const download = useMutation({
    mutationFn: (id: string) => api.op<{ filename: string; html: string }>('lv.reference.export', { id }),
    onSuccess: launchDownload,
  });
  const result = selectedRecord?.result;
  const error = products.error ?? run.error ?? archive.error ?? download.error;
  return <RatingFrame>
    <PageHeader title="低压目录载流量" marks={<Badge variant="outline">厂家原值 · 非直算</Badge>}
      primary={<Link to="/workbench" search={{ list: true }} className={buttonVariants({ variant: 'outline' })}>返回载流量工程</Link>} />
    <div className="min-h-0 flex-1 overflow-auto p-6">
      <div className="mx-auto grid w-full max-w-5xl gap-5">
        <Alert><AlertDescription>仅适用于同一厂家料号、相同敷设和目录条件。桥架、分组或不同温度不能直接套用，也不会覆盖工程求解结果。</AlertDescription></Alert>
        {error && <Alert variant="destructive"><AlertDescription>{messageOf(error)}</AlertDescription></Alert>}
        <div className="grid items-start gap-5 lg:grid-cols-2">
          <Card>
            <CardHeader><CardTitle>型号与敷设</CardTitle></CardHeader>
            <CardContent className="grid gap-4">
              <Field>
                <FieldLabel htmlFor="lv-product">0.6/1 kV 厂家料号</FieldLabel>
                <Select value={productId} disabled={products.isPending || run.isPending}
                  onValueChange={value => { setProductId(value); setInstallation(null); setSelectedRecord(null); run.reset(); }}>
                  <SelectTrigger id="lv-product" className="w-full"><SelectValue placeholder="选择一个精确规格">{product?.designation}</SelectValue></SelectTrigger>
                  <SelectContent>{products.data?.map(item => <SelectItem key={item.product_id} value={item.product_id}>{item.designation} · {item.manufacturer_part_number}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel htmlFor="lv-installation">目录敷设</FieldLabel>
                <Select value={installation} disabled={!product || run.isPending}
                  onValueChange={value => { setInstallation(value); setSelectedRecord(null); run.reset(); }}>
                  <SelectTrigger id="lv-installation" className="w-full">
                    <SelectValue placeholder="选择目录所列条件">{config && LV_INSTALLATION[config.conditions.installation]}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>{product?.configurations.map(item => <SelectItem key={item.conditions.installation} value={item.conditions.installation}>{LV_INSTALLATION[item.conditions.installation]}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              {config && <Table aria-label="目录原始条件"><TableBody>{lvConditionRows(config.conditions).map(([label, value]) =>
                <TableRow key={label}><TableHead scope="row">{label}</TableHead><TableCell>{value}</TableCell></TableRow>)}</TableBody></Table>}
              <Button disabled={!config || !product || run.isPending} onClick={() => { if (config && product) run.mutate({ id: product.product_id, conditions: config.conditions }); }}>
                {run.isPending ? '正在读取目录…' : '读取目录并保存记录'}
              </Button>
            </CardContent>
          </Card>
          <Card aria-live="polite">
            <CardHeader><CardTitle>已保存的参考结果</CardTitle></CardHeader>
            <CardContent className="grid gap-4">
              {!result || !selectedRecord ? <p className="m-0 text-sm text-ink-2">选型号和敷设后读取目录，或打开下方记录。</p> : <>
                <div><span className="block text-sm text-ink-2">{result.product.designation} · {LV_INSTALLATION[result.conditions.installation]}</span>
                  <strong className="text-3xl tabular-nums">{result.ampacity_a} A</strong>
                  <p className="m-0 text-xs text-ink-2">目录依据：{result.source.standard_as_cited_by_manufacturer}（厂家声明）</p></div>
                <Table aria-label="已保存工况"><TableBody>{lvConditionRows(result.conditions).map(([label, value]) =>
                  <TableRow key={label}><TableHead scope="row">{label}</TableHead><TableCell>{value}</TableCell></TableRow>)}</TableBody></Table>
                <div className="flex flex-wrap gap-2">
                  <a href={result.product.catalogue_url} target="_blank" rel="noreferrer" className={buttonVariants({ variant: 'outline' })}>查看厂家目录</a>
                  <Button variant="secondary" disabled={download.isPending} onClick={() => download.mutate(selectedRecord.id)}>下载参考单</Button>
                </div>
              </>}
            </CardContent>
          </Card>
        </div>
        <Card>
          <CardHeader><CardTitle>历史记录</CardTitle></CardHeader>
          <CardContent>
            {!archive.data?.length ? <p className="m-0 text-sm text-ink-2">{archive.isPending ? '正在读取记录…' : '尚无目录参考记录。'}</p> :
              <Table><TableHeader><TableRow><TableHead>型号</TableHead><TableHead>敷设</TableHead><TableHead>目录载流量</TableHead><TableHead>记录</TableHead></TableRow></TableHeader>
                <TableBody>{archive.data.map(record => <TableRow key={record.id}>
                  <TableCell>{record.result.product.designation}</TableCell><TableCell>{LV_INSTALLATION[record.result.conditions.installation]}</TableCell>
                  <TableCell>{record.result.ampacity_a} A</TableCell><TableCell><Button variant="ghost" size="sm" onClick={() => setSelectedRecord(record)}>打开记录</Button></TableCell>
                </TableRow>)}</TableBody></Table>}
          </CardContent>
        </Card>
      </div>
    </div>
  </RatingFrame>;
}
