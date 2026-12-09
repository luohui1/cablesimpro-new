import { useMutation, useQuery } from '@tanstack/react-query';
import { ChevronDown, ClipboardCheck } from 'lucide-react';
import { Bar, BarChart, Cell, XAxis, YAxis } from 'recharts';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { compact, fixed } from '@shared/format';
import type { CorrectionPending, Gb50217Correction } from '@shared/model-types';
import type { ProjectView } from '@shared/types';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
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
    <Card className="gap-0 border border-line ring-0" aria-label="校正电流前后对比">
      <CardContent className="grid gap-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="m-0 text-sm font-medium text-ink-2">校正后允许电流</h3>
            <div className="pt-1 text-4xl font-semibold tracking-tight tabular-nums text-ink">{fixed(corrected)} <span className="text-base font-medium">A</span></div>
          </div>
          <div className="flex flex-wrap justify-end gap-1">
            <Badge variant="outline">{result.method_card.tier.label}</Badge>
            {result.inputs_sha256 !== view.inputs_sha256 && <Badge variant="outline">历史输入</Badge>}
          </div>
        </div>
        <div className="grid grid-cols-2 items-center gap-5">
          <ChartContainer config={chartConfig} className="h-16 min-h-0 w-full" aria-hidden="true">
            <BarChart data={comparison} layout="vertical" margin={{ left: 0, right: 6, top: 0, bottom: 0 }}>
              <XAxis type="number" hide domain={[0, 'dataMax']} />
              <YAxis type="category" dataKey="stage" width={34} tickLine={false} axisLine={false} />
              <Bar dataKey="current" radius={4} barSize={8} isAnimationActive={false}>
                <Cell fill="var(--ink-3)" /><Cell fill="var(--color-current)" />
              </Bar>
            </BarChart>
          </ChartContainer>
          <dl className="m-0 grid gap-2 border-l border-line pl-5 text-sm tabular-nums">
            <div className="flex justify-between gap-2"><dt className="text-ink-2">基准</dt><dd className="m-0">{fixed(baseline)} A</dd></div>
            <div className="flex justify-between gap-2" title="变化值使用未四舍五入的原始电流计算"><dt className="text-ink-2">变化</dt><dd className="m-0">{change}</dd></div>
          </dl>
        </div>
      </CardContent>
    </Card>
    <Collapsible className="min-w-0 rounded-field border border-line">
      <CollapsibleTrigger render={<Button variant="ghost" className="w-full justify-between px-4" />}>
        <span>校正系数与依据</span><span className="ml-auto text-xs tabular-nums text-ink-2">总系数 ×{compact(multiplier)}</span><ChevronDown />
      </CollapsibleTrigger>
      <CollapsibleContent className="grid gap-3 border-t border-line px-4 py-3">
        <Table><TableHeader><TableRow><TableHead>校正项</TableHead><TableHead>系数</TableHead><TableHead>条款</TableHead></TableRow></TableHeader>
          <TableBody>{result.coefficients.map(item => <TableRow key={item.label}>
            <TableCell className="whitespace-normal">{item.label}<span className="block text-xs text-ink-2">{item.condition}</span></TableCell>
            <TableCell className="tabular-nums">×{compact(item.factor)}</TableCell>
            <TableCell className="whitespace-normal">{item.standard} {item.clause}{item.printed_page !== null ? ` · 第 ${item.printed_page} 页` : ''}</TableCell>
          </TableRow>)}</TableBody>
        </Table>
        <p className="m-0 text-xs text-ink-2">{result.scope} · {result.method_version}</p>
      </CollapsibleContent>
    </Collapsible>
    <Link className="justify-self-start text-sm text-ink-2 underline underline-offset-4 hover:text-ink" to="/p/$projectId"
      params={{ projectId: result.project.id }} search={{ run: result.baseline.run }} onClick={onClose}>
      查看基准运行 #{result.baseline.sequence}
    </Link>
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
        <DialogDescription>附录 D · 10 kV 及以下三芯直埋 · 仅供参考</DialogDescription>
      </DialogHeader>
      {shownRecords.length > 0 && <Field orientation="horizontal">
        <FieldLabel htmlFor="correction-record" className="shrink-0">查看记录</FieldLabel>
        <Select value={record || 'new'} items={[{ value: 'new', label: '新建校正' }, ...shownRecords.map(row => ({ value: row.id, label: recordLabel(row) }))]} onValueChange={value => { confirmation.reset(); setChecked(false); setRecord(value === 'new' ? '' : value ?? ''); }} disabled={confirmation.isPending}>
          <SelectTrigger id="correction-record" className="min-w-0 flex-1"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="new">新建校正</SelectItem>{shownRecords.map(row => <SelectItem key={row.id} value={row.id}>{recordLabel(row)}</SelectItem>)}</SelectContent>
        </Select>
      </Field>}
      {index.isError && <Alert variant="destructive"><AlertDescription>保存的校正记录暂时无法读取。</AlertDescription></Alert>}
      {error && <Alert variant="destructive"><AlertDescription>{messageOf(error)}</AlertDescription></Alert>}
      {record ? result ? <CorrectionResult result={result} view={view} onClose={onClose} />
        : !saved.isError && <p role="status" className="m-0">正在读取校正记录…</p>
        : runs.length === 0 ? <Alert><AlertDescription>先按基准条件完成一次载流量校核，再回到这里。</AlertDescription></Alert>
          : <>
            <Field orientation="horizontal">
              <FieldLabel htmlFor="correction-baseline" className="shrink-0">基准运行</FieldLabel>
              <Select value={baseline} items={runs.map(run => ({ value: run.id, label: `#${run.sequence} · ${run.title}` }))} onValueChange={value => { confirmation.reset(); setChecked(false); setBaseline(value ?? ''); }} disabled={confirmation.isPending}>
                <SelectTrigger id="correction-baseline" className="min-w-0 flex-1"><SelectValue /></SelectTrigger>
                <SelectContent>{runs.map(run => <SelectItem key={run.id} value={run.id}>#{run.sequence} · {run.title}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            {precheck.isFetching && <p role="status" className="m-0">正在核对基准条件…</p>}
            {precheck.data && <>
              <Collapsible key={baseline} defaultOpen={!usable} className="min-w-0 rounded-field border border-line">
                <CollapsibleTrigger aria-label="查看逐项核对" render={<Button variant="ghost" className="w-full justify-start px-3" />}>
                  <ClipboardCheck />
                  <span>{usable ? '软件核对项全部符合' : '基准不符合，不能校正'}</span>
                  <Badge className="ml-auto" variant={usable ? 'secondary' : 'destructive'}>
                    {precheck.data.checks.filter(item => item.passed).length} / {precheck.data.checks.length}
                  </Badge><ChevronDown />
                </CollapsibleTrigger>
                <CollapsibleContent className="border-t border-line px-2">
                  <Table><TableHeader><TableRow><TableHead>基准核对项</TableHead><TableHead>状态</TableHead></TableRow></TableHeader>
                    <TableBody>{precheck.data.checks.map(item => <TableRow key={item.item}><TableCell className="whitespace-normal">{item.item}<span className="block text-ink-2">{item.detail}</span></TableCell>
                      <TableCell><Badge variant={item.passed ? 'secondary' : 'destructive'}>{item.passed ? '符合' : '不符'}</Badge></TableCell></TableRow>)}</TableBody>
                  </Table>
                </CollapsibleContent>
              </Collapsible>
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
