import { useMutation, useQuery } from '@tanstack/react-query';
import { ArrowRight, ChevronDown, ClipboardCheck, GitCompareArrows } from 'lucide-react';
import { Bar, BarChart, Cell, XAxis, YAxis } from 'recharts';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { compact, fixed } from '@shared/format';
import type { CorrectionPending, Gb50217Correction } from '@shared/model-types';
import type { ProjectView } from '@shared/types';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { ChartContainer } from '@/components/ui/chart';
import { Checkbox } from '@/components/ui/checkbox';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field, FieldLabel } from '@/components/ui/field';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api } from '@/state/api';
import { queryClient } from '@/state/queries';
import { messageOf } from './edit';

type Summary = Pick<Gb50217Correction, 'id' | 'created' | 'corrected_current_a'>;
const recordLabel = (row: Summary) => `${new Date(row.created).toLocaleString('zh-CN')} · ${fixed(row.corrected_current_a)} A`;

const chartConfig = {
  current: { label: '允许电流', color: 'var(--text)' },
};

function CorrectionResult({ result, view, onClose }: { result: Gb50217Correction; view: ProjectView; onClose: () => void }) {
  const baseline = result.baseline.ampacity_a;
  const corrected = result.corrected_current_a;
  const multiplier = result.total_factor;
  const comparison = [{ stage: '基准', current: baseline }, { stage: '校正', current: corrected }];
  const delta = corrected - baseline;
  const change = `${delta > 0 ? '+' : ''}${fixed(delta)} A`;
  return <>
    <Card className="border border-line ring-0" aria-label="校正电流前后对比">
      <CardHeader>
        <CardDescription className="flex flex-wrap items-center gap-2"><GitCompareArrows className="size-4" />
          GB 50217 · 附录 D <Badge variant="outline">{result.method_card.tier.label}</Badge>
          {result.inputs_sha256 !== view.inputs_sha256 && <Badge variant="outline">历史输入</Badge>}
        </CardDescription>
        <CardTitle className="text-h2">校正后允许电流</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="grid grid-cols-3 items-center gap-2 sm:grid-cols-5" aria-label="基准、校正值和变化">
          <div className="grid gap-1"><span className="text-xs text-ink-2">基准</span><span className="text-base font-semibold tabular-nums sm:text-lg">{fixed(baseline)} <span className="text-xs">A</span></span></div>
          <div className="hidden min-w-0 justify-center sm:flex"><ArrowRight className="size-5 text-ink-2" /></div>
          <div className="grid min-w-0 gap-1 sm:col-span-2"><span className="sr-only">校正</span><span className="text-h1 font-semibold tabular-nums">{fixed(corrected)} <span className="text-sm">A</span></span></div>
          <div className="grid gap-1"><span className="text-xs text-ink-2">变化</span><Badge variant="secondary" title="变化值使用未四舍五入的原始电流计算" className="w-fit whitespace-nowrap tabular-nums">{change}</Badge></div>
        </div>
        <ChartContainer config={chartConfig} className="h-20 min-h-0 w-full" aria-hidden="true">
          <BarChart data={comparison} layout="vertical" margin={{ left: 4, right: 16, top: 0, bottom: 0 }}>
            <XAxis type="number" hide domain={[0, 'dataMax']} />
            <YAxis type="category" dataKey="stage" width={40} tickLine={false} axisLine={false} />
            <Bar dataKey="current" radius={4} barSize={9} isAnimationActive={false}>
              <Cell fill="var(--ink-3)" /><Cell fill="var(--color-current)" />
            </Bar>
          </BarChart>
        </ChartContainer>
      </CardContent>
      <CardFooter className="flex-wrap gap-2">
        <Badge variant="outline">总系数 ×{compact(multiplier)}</Badge>
        <Link className="ml-auto underline" to="/p/$projectId" params={{ projectId: result.project.id }} search={{ run: result.baseline.run }} onClick={onClose}>
          查看基准运行 #{result.baseline.sequence}
        </Link>
      </CardFooter>
    </Card>
    <div className="grid gap-2 sm:grid-cols-2" aria-label="校正系数">
      {result.coefficients.map(item => <Card size="sm" className="border border-line ring-0" key={item.label}>
        <CardHeader><CardDescription>{item.label}</CardDescription><CardTitle className="tabular-nums">×{compact(item.factor)}</CardTitle></CardHeader>
        <CardContent className="grid gap-1">
          <p className="m-0 text-sm">{item.condition}</p>
          <p className="m-0 text-xs text-ink-2">{item.standard} {item.clause}{item.printed_page !== null ? ` · 第 ${item.printed_page} 页` : ''}</p>
        </CardContent>
      </Card>)}
    </div>
    <Collapsible>
      <CollapsibleTrigger render={<Button variant="ghost" size="sm" />}><ChevronDown />适用范围与方法版本</CollapsibleTrigger>
      <CollapsibleContent className="px-2 py-2 text-sm text-ink-2">{result.scope} · {result.method_version}</CollapsibleContent>
    </Collapsible>
  </>;
}

export function CorrectionDialog({ view, onClose }: { view: ProjectView; onClose: () => void }) {
  const project = view.meta.id;
  const runs = view.runs.filter(run => run.kind === 'rating' && run.status === 'succeeded');
  const [baseline, setBaseline] = useState(runs[0]?.id ?? '');
  const [checked, setChecked] = useState(false);
  const [record, setRecord] = useState('');
  const index = useQuery({ queryKey: ['corrections', project, view.meta.revision], queryFn: () => api.op<Summary[]>('correction.list', { project }) });
  const saved = useQuery({ queryKey: ['correction', project, record], queryFn: () => api.op<Gb50217Correction>('correction.get', { project, correction: record }), enabled: Boolean(record) });
  const precheck = useQuery({
    queryKey: ['correction-precheck', project, baseline, view.inputs_sha256],
    queryFn: () => api.op<CorrectionPending>('correction.gb50217', { project, baseline_run: baseline, expected_inputs_sha256: view.inputs_sha256 }),
    enabled: Boolean(baseline) && !record,
  });
  const confirmation = useMutation({
    mutationFn: () => api.op<Gb50217Correction>('correction.gb50217', { project, baseline_run: baseline, expected_inputs_sha256: view.inputs_sha256, baseline_confirmed: true }),
    onSuccess: result => {
      queryClient.setQueryData(['correction', project, result.id], result);
      setRecord(result.id);
      setChecked(false);
      void queryClient.invalidateQueries({ queryKey: ['corrections', project] });
    },
  });
  const error = confirmation.error ?? (record ? saved.error : precheck.error);
  const result = record ? saved.data : undefined;
  const records = index.data ?? [];
  const shownRecords = result && !records.some(row => row.id === result.id) ? [result, ...records] : records;
  const usable = Boolean(precheck.data?.checks.every(item => item.passed));
  return <Dialog open onOpenChange={open => { if (!open && !confirmation.isPending) onClose(); }}>
    <DialogContent showCloseButton={!confirmation.isPending} className="max-h-dvh w-11/12 max-w-2xl overflow-auto">
      <DialogHeader>
        <DialogTitle>GB 50217 载流量校正</DialogTitle>
        <DialogDescription>对比保存的基准与当前工程输入。限 10 kV 及以下三芯直埋、按附录 D 校正，结果仅供参考。</DialogDescription>
      </DialogHeader>
      <Field>
        <FieldLabel htmlFor="correction-record">查看记录</FieldLabel>
        <Select value={record || 'new'} items={[{ value: 'new', label: '新建校正' }, ...shownRecords.map(row => ({ value: row.id, label: recordLabel(row) }))]} onValueChange={value => { confirmation.reset(); setChecked(false); setRecord(value === 'new' ? '' : value ?? ''); }} disabled={confirmation.isPending}>
          <SelectTrigger id="correction-record" className="w-full"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="new">新建校正</SelectItem>{shownRecords.map(row => <SelectItem key={row.id} value={row.id}>{recordLabel(row)}</SelectItem>)}</SelectContent>
        </Select>
      </Field>
      {index.isError && <Alert variant="destructive"><AlertDescription>保存的校正记录暂时无法读取。</AlertDescription></Alert>}
      {error && <Alert variant="destructive"><AlertDescription>{messageOf(error)}</AlertDescription></Alert>}
      {record ? result ? <CorrectionResult result={result} view={view} onClose={onClose} />
        : !saved.isError && <p role="status" className="m-0">正在读取校正记录…</p>
        : runs.length === 0 ? <Alert><AlertDescription>先按基准条件完成一次载流量校核，再回到这里。</AlertDescription></Alert>
          : <>
            <Field>
              <FieldLabel htmlFor="correction-baseline">基准运行</FieldLabel>
              <Select value={baseline} items={runs.map(run => ({ value: run.id, label: `#${run.sequence} · ${run.title}` }))} onValueChange={value => { confirmation.reset(); setChecked(false); setBaseline(value ?? ''); }} disabled={confirmation.isPending}>
                <SelectTrigger id="correction-baseline" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>{runs.map(run => <SelectItem key={run.id} value={run.id}>#{run.sequence} · {run.title}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            {precheck.isFetching && <p role="status" className="m-0">正在核对基准条件…</p>}
            {precheck.data && <>
              <Card size="sm" className="border border-line ring-0">
                <CardHeader>
                  <CardDescription className="flex items-center gap-2"><ClipboardCheck className="size-4" />基准条件核对</CardDescription>
                  <CardTitle className="flex flex-wrap items-center gap-2">
                    <span>{usable ? '软件核对项全部符合' : '基准不符合，不能校正'}</span>
                    <Badge variant={usable ? 'secondary' : 'destructive'}>
                      {precheck.data.checks.filter(item => item.passed).length} / {precheck.data.checks.length} 项通过
                    </Badge>
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <Collapsible key={baseline} defaultOpen={!usable}>
                    <CollapsibleTrigger render={<Button variant="outline" size="sm" />}><ChevronDown />查看逐项核对</CollapsibleTrigger>
                    <CollapsibleContent className="mt-2 rounded-field border border-line">
                      <Table><TableHeader><TableRow><TableHead>基准核对项</TableHead><TableHead>状态</TableHead></TableRow></TableHeader>
                        <TableBody>{precheck.data.checks.map(item => <TableRow key={item.item}><TableCell className="whitespace-normal">{item.item}<span className="block text-ink-2">{item.detail}</span></TableCell>
                          <TableCell><Badge variant={item.passed ? 'secondary' : 'destructive'}>{item.passed ? '符合' : '不符'}</Badge></TableCell></TableRow>)}</TableBody>
                      </Table>
                    </CollapsibleContent>
                  </Collapsible>
                </CardContent>
              </Card>
              {usable && <Field orientation="horizontal"><Checkbox id="correction-confirm" checked={checked} onCheckedChange={setChecked} disabled={confirmation.isPending} />
                <FieldLabel htmlFor="correction-confirm">确认这是单根、同型号、同导体温限及埋深的基准，且未做并列校正。</FieldLabel></Field>}
              <Button className="justify-self-end" disabled={!usable || !checked || precheck.isFetching || confirmation.isPending} onClick={() => confirmation.mutate()}>
                {confirmation.isPending ? '正在校正…' : '校正并保存'}
              </Button>
            </>}
          </>}
    </DialogContent>
  </Dialog>;
}
