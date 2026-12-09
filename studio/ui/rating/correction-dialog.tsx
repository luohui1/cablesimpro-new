import { useMutation, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { compact, fixed } from '@shared/format';
import type { CorrectionPending, Gb50217Correction } from '@shared/model-types';
import type { ProjectView } from '@shared/types';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field, FieldLabel } from '@/components/ui/field';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api } from '@/state/api';
import { queryClient } from '@/state/queries';
import { messageOf } from './edit';

type Summary = Pick<Gb50217Correction, 'id' | 'created' | 'corrected_current_a'>;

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
  const usable = Boolean(precheck.data?.checks.every(item => item.passed));
  return <Dialog open onOpenChange={open => { if (!open && !confirmation.isPending) onClose(); }}>
    <DialogContent showCloseButton={!confirmation.isPending} className="max-h-dvh w-11/12 max-w-2xl overflow-auto">
      <DialogHeader>
        <DialogTitle>GB 50217 载流量校正</DialogTitle>
        <DialogDescription>对比保存的基准与当前工程输入。限 10 kV 及以下三芯直埋、按附录 D 校正，结果仅供参考。</DialogDescription>
      </DialogHeader>
      <Field>
        <FieldLabel htmlFor="correction-record">查看记录</FieldLabel>
        <Select value={record || 'new'} onValueChange={value => { confirmation.reset(); setChecked(false); setRecord(value === 'new' ? '' : value ?? ''); }} disabled={confirmation.isPending}>
          <SelectTrigger id="correction-record" className="w-full"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="new">新建校正</SelectItem>{index.data?.map(row => <SelectItem key={row.id} value={row.id}>
            {new Date(row.created).toLocaleString('zh-CN')} · {fixed(row.corrected_current_a)} A
          </SelectItem>)}</SelectContent>
        </Select>
      </Field>
      {index.isError && <Alert variant="destructive"><AlertDescription>保存的校正记录暂时无法读取。</AlertDescription></Alert>}
      {error && <Alert variant="destructive"><AlertDescription>{messageOf(error)}</AlertDescription></Alert>}
      {record ? result ? <>
        <Card size="sm" className="border border-line ring-0"><CardHeader><CardTitle>校正后允许电流 {fixed(result.corrected_current_a)} A</CardTitle></CardHeader>
          <CardContent className="grid gap-2">
            <p className="m-0">总系数 {compact(result.total_factor)} · {result.method_card.tier.label} · {result.method_version}</p>
            <p className="m-0">{result.scope}</p>
            {result.inputs_sha256 !== view.inputs_sha256 && <Badge variant="outline">历史输入</Badge>}
            <Link className="underline" to="/p/$projectId" params={{ projectId: project }} search={{ run: result.baseline.run }} onClick={onClose}>
              查看基准运行 #{result.baseline.sequence}（{fixed(result.baseline.ampacity_a)} A）
            </Link>
          </CardContent></Card>
        <Table><TableHeader><TableRow><TableHead>校正项</TableHead><TableHead>系数</TableHead><TableHead>依据</TableHead></TableRow></TableHeader>
          <TableBody>{result.coefficients.map(item => <TableRow key={item.label}>
            <TableCell>{item.label} · {item.condition}</TableCell><TableCell>{compact(item.factor)}</TableCell>
            <TableCell>{item.standard} {item.clause}{item.printed_page !== null ? ` · 第 ${item.printed_page} 页` : ''}</TableCell>
          </TableRow>)}</TableBody></Table>
      </> : !saved.isError && <p role="status" className="m-0">正在读取校正记录…</p>
        : runs.length === 0 ? <Alert><AlertDescription>先按基准条件完成一次载流量校核，再回到这里。</AlertDescription></Alert>
          : <>
            <Field>
              <FieldLabel htmlFor="correction-baseline">基准运行</FieldLabel>
              <Select value={baseline} onValueChange={value => { confirmation.reset(); setChecked(false); setBaseline(value ?? ''); }} disabled={confirmation.isPending}>
                <SelectTrigger id="correction-baseline" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>{runs.map(run => <SelectItem key={run.id} value={run.id}>#{run.sequence} · {run.title}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            {precheck.isFetching && <p role="status" className="m-0">正在核对基准条件…</p>}
            {precheck.data && <>
              <Table><TableHeader><TableRow><TableHead>基准核对项</TableHead><TableHead>状态</TableHead></TableRow></TableHeader>
                <TableBody>{precheck.data.checks.map(item => <TableRow key={item.item}><TableCell className="whitespace-normal">{item.item}<span className="block text-ink-2">{item.detail}</span></TableCell>
                  <TableCell><Badge variant={item.passed ? 'secondary' : 'destructive'}>{item.passed ? '符合' : '不符'}</Badge></TableCell></TableRow>)}</TableBody></Table>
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
