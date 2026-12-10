import { useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { accountApi, type AccountHpcStatus, type AccountTask } from '@/account/api';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { parseCatalog, parsePlannedFile, parseSubmission, prepareJob, prepareRetryKey, slurmReceipt, type HpcJobBody, type HpcSubmission, type PlannedFile } from './hpc-contract';
import { SavedFemPlan } from './saved-fem-plan';

type HpcCenterProps = { getAccessToken: () => Promise<string | null>; tenantId: string; sessionId: string; principalId?: string; budget?: ReactNode };
const taskNames: Record<string, string> = {
  created: '已创建', queued: '排队中', running: '运行中', failed: '失败', succeeded: '完成',
  cancelled: '已取消', reconciliation_required: '待对账', quota_reserved: '已预留额度',
};
const taskName = (status: string) => taskNames[status] ?? status;
const errorText = (error: unknown) => error instanceof Error ? error.message : '服务请求失败。';

function saveReceipt(task: AccountTask): void {
  if (!slurmReceipt(task.result)) return;
  const payload = {
    task_id: task.id, status: task.status, external_id: task.external_id,
    created_at: task.created_at, updated_at: task.updated_at, result: task.result,
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'CableStudio-Slurm-' + task.id.replace(/[^\w-]/g, '_').slice(0, 100) + '.json';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function HpcCenter(props: HpcCenterProps) {
  return <HpcWorkspace key={JSON.stringify([props.sessionId, props.tenantId])} {...props} />;
}

function HpcWorkspace({ getAccessToken, tenantId, sessionId, principalId, budget }: HpcCenterProps) {
  const [pluginId, setPluginId] = useState('');
  const [capability, setCapability] = useState('');
  const [timeout, setTimeout] = useState('3600');
  const [casesText, setCasesText] = useState('');
  const [plannedFile, setPlannedFile] = useState<PlannedFile | null>(null);
  const [candidate, setCandidate] = useState<HpcJobBody | null>(null);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; uncertain?: boolean } | null>(null);
  const [receipt, setReceipt] = useState<HpcSubmission | null>(null);
  const busy = useRef(false);
  const importAttempt = useRef(0);
  const enabled = Boolean(tenantId && sessionId);
  async function api<T>(path: string, init?: RequestInit): Promise<T> {
    const access = await getAccessToken();
    if (!access) throw new Error('会话已失效，请重新登录。');
    return accountApi<T>(path, access, tenantId, init);
  }
  const status = useQuery({
    queryKey: ['studio-hpc-status', sessionId, tenantId], enabled, retry: false,
    queryFn: () => api<AccountHpcStatus>('/v1/hpc/status'),
  });
  const catalog = useQuery({
    queryKey: ['studio-hpc-catalog', sessionId, tenantId], enabled, retry: false,
    queryFn: async () => parseCatalog(await api('/v1/hpc/catalog')),
  });
  const tasks = useQuery({
    queryKey: ['studio-hpc-tasks', sessionId, tenantId], enabled, retry: false,
    queryFn: async () => (await api<{ tasks: AccountTask[] }>('/v1/tasks?limit=100')).tasks.filter(task => task.kind === 'hpc'),
  });
  const options = catalog.data?.plugins ?? [];
  const selected = options.find(plugin => plugin.plugin_id === pluginId);

  function clearPlan(): void {
    if (plannedFile) { setPlannedFile(null); setCasesText(''); }
    ++importAttempt.current;
  }
  function applyPlan(plan: PlannedFile): void {
    setPluginId(plan.pluginId);
    setCapability(plan.capability);
    setPlannedFile(plan);
    setCasesText(JSON.stringify(plan.cases, null, 2));
  }
  async function importFile(file: File): Promise<void> {
    const attempt = ++importAttempt.current;
    setFeedback(null);
    try {
      if (file.size > 2_000_000) throw new Error('上传文件不得超过 2 MB。');
      const plan = parsePlannedFile(catalog.data, await file.text(), '3600');
      if (importAttempt.current !== attempt) return;
      applyPlan(plan);
    } catch (error) {
      if (importAttempt.current === attempt) setFeedback({ text: errorText(error) });
    }
  }
  function validateDraft(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (busy.current) return;
    setFeedback(null);
    setReceipt(null);
    try {
      if (plannedFile && selected?.version !== plannedFile.version) throw new Error('计划插件版本与当前服务器目录不一致，请重新导入。');
      setCandidate(prepareJob(catalog.data, pluginId, capability, casesText, timeout));
    } catch (error) { setFeedback({ text: errorText(error) }); }
  }

  async function submit(): Promise<void> {
    if (busy.current || !candidate) return;
    const request = candidate;
    setCandidate(null);
    busy.current = true;
    setPending(true);
    let sent = false;
    try {
      // Persist only a local fingerprint and its key. If persistence fails, do not submit.
      if (plannedFile) {
        const refreshed = await catalog.refetch();
        const plugin = refreshed.data?.plugins.find(p => p.plugin_id === request.plugin_id);
        if (refreshed.isError || refreshed.data?.status !== 'ready'
            || plugin?.version !== plannedFile.version || !plugin.capabilities.includes(request.capability))
          throw new Error('服务器授权目录或版本已变更，请重新核对计划。');
      }
      const key = await prepareRetryKey(sessionStorage, JSON.stringify([principalId || sessionId, tenantId]), request);
      const access = await getAccessToken();
      if (!access) throw new Error('会话已失效，请重新登录。');
      sent = true;
      const result = parseSubmission(await accountApi('/v1/hpc/jobs', access, tenantId, {
        method: 'POST', headers: { 'Idempotency-Key': key.requestKey },
        body: JSON.stringify(request),
      }));
      // Retain the mapping even after success for the rest of the browser session:
      // repeated confirmation of an identical case set must not charge a second job.
      setReceipt(result);
      setFeedback(null);
    } catch (error) { setFeedback({ text: errorText(error), uncertain: sent }); }
    finally {
      setPending(false);
      busy.current = false;
      if (sent) void tasks.refetch();
    }
  }

  return <div className="grid min-w-0 gap-4">
    <section aria-label="超算调度状态" className="grid gap-2 rounded-xl border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="m-0 text-base font-semibold">超算调度</h2>
          <Badge variant={status.data?.connected && !status.isError ? 'success' : 'outline'}>{status.isError ? '状态无法读取' : status.isPending ? '正在读取状态' : status.data?.connected ? '集群已连接' : status.data?.configured ? '已配置 · 未验证连接' : '服务器未配置'}</Badge>
        </div>
        <Button variant="outline" size="sm" disabled={status.isFetching} onClick={() => void status.refetch()}>刷新状态</Button>
      </div>
      {status.isError && <p className="m-0 text-sm text-error" role="alert">{errorText(status.error)}</p>}
      <p className="m-0 text-xs text-ink-2">这是控制面报告的连接状态，不代表已执行求解。</p>
    </section>
    {budget}
    <section className="grid gap-3 rounded-xl border border-line bg-surface p-5" aria-label="超算任务记录">
      <header className="flex items-center justify-between gap-2"><h2 className="m-0 text-base font-semibold text-ink">超算任务记录</h2>
        <Button variant="outline" size="sm" disabled={status.isFetching || catalog.isFetching || tasks.isFetching}
          onClick={() => { void status.refetch(); void catalog.refetch(); void tasks.refetch(); }}>刷新</Button></header>
      {tasks.isError ? <p className="m-0 text-sm text-error" role="alert">{errorText(tasks.error)}</p>
        : tasks.isPending ? <p className="m-0 text-sm text-ink-2">正在读取组织任务。</p>
        : !tasks.data?.length ? <p className="m-0 text-sm text-ink-2">当前返回的任务中没有超算记录。</p>
        : <Table><TableHeader><TableRow><TableHead>任务</TableHead><TableHead>状态</TableHead><TableHead>作业号</TableHead><TableHead>结果</TableHead></TableRow></TableHeader>
          <TableBody>{tasks.data.map(task => {
            const result = slurmReceipt(task.result);
            return <TableRow key={task.id}>
              <TableCell className="break-all font-mono">{task.id}</TableCell>
              <TableCell>{taskName(task.status)}{task.error_code && <p className="m-0 text-xs text-ink-2">{task.error_code}</p>}</TableCell>
              <TableCell>{task.external_id ?? '—'}</TableCell>
              <TableCell>{result ? <><p className="m-0 text-xs text-ink-2">{result.caseCount} 个工况 · Slurm 运行回传</p><Button variant="outline" size="sm" onClick={() => saveReceipt(task)}>下载结果回传 JSON</Button></> : '无完整 Slurm 结果回传'}</TableCell>
            </TableRow>;
          })}</TableBody></Table>}
    </section>
    <Collapsible className="min-w-0 rounded-xl border border-line bg-surface p-4">
      <CollapsibleTrigger render={<Button variant="outline" size="sm" />}>准备或提交超算作业</CollapsibleTrigger>
      <CollapsibleContent className="mt-3 grid gap-3">
        <SavedFemPlan acceptPlan={!pending && catalog.data?.status === 'ready'} onPlan={plan => {
          try { setFeedback(null); applyPlan(parsePlannedFile(catalog.data, JSON.stringify(plan), '3600')); }
          catch (error) { setFeedback({ text: errorText(error) }); }
        }} />
        <section aria-label="超算作业提交" className="grid min-w-0 gap-4">
          <p className="m-0 text-sm text-ink-2">只使用控制中心授权的插件。提交可能预留组织 CPU 核时。</p>
          {catalog.isPending ? <p className="m-0 text-sm text-ink-2">正在读取服务器允许的计算能力。</p>
            : catalog.isError ? <p className="m-0 text-sm text-error" role="alert">{errorText(catalog.error)}</p>
            : options.length === 0 ? <p className="m-0 text-sm text-ink-2">没有可用超算能力。请核对许可或控制中心配置。</p> : null}
          <form className="grid gap-4" onSubmit={validateDraft}>
            <div className="grid gap-3 lg:grid-cols-2">
              <div className="grid gap-2"><Label htmlFor="hpc-plugin">已授权插件</Label>
                <Select value={pluginId} onValueChange={value => { clearPlan(); setPluginId(value ?? ''); setCapability(''); }}>
                  <SelectTrigger id="hpc-plugin" className="w-full" disabled={pending || !options.length}><SelectValue placeholder="选择插件" /></SelectTrigger>
                  <SelectContent>{options.map(row => <SelectItem value={row.plugin_id} key={row.plugin_id}>{row.plugin_id} · {row.version}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="grid gap-2"><Label htmlFor="hpc-capability">远端计算能力</Label>
                <Select value={capability} onValueChange={value => { clearPlan(); setCapability(value ?? ''); }}>
                  <SelectTrigger id="hpc-capability" className="w-full" disabled={pending || !selected?.capabilities.length}><SelectValue placeholder="选择计算能力" /></SelectTrigger>
                  <SelectContent>{selected?.capabilities.map(value => <SelectItem value={value} key={value}>{value}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="grid gap-2"><Label htmlFor="hpc-timeout">超时（秒）</Label>
                <Input id="hpc-timeout" type="number" min={1} max={86400} step={1} value={timeout} disabled={pending} onChange={event => setTimeout(event.target.value)} />
              </div>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="hpc-plan-file">导入工况计划（不提交）</Label>
              <Input id="hpc-plan-file" type="file" accept=".json,application/json" disabled={pending || catalog.data?.status !== 'ready'}
                onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void importFile(file); }} />
              {plannedFile && <p className="m-0 text-sm text-ink-2" role="status">已载入 {plannedFile.cases.length} 个{plannedFile.source === 'legacy-snapshot' ? '旧版快照' : '计划'}工况，插件版本 {plannedFile.version}，未提交。</p>}
              <Label htmlFor="hpc-cases">工况 JSON（高级）</Label>
              <Textarea id="hpc-cases" rows={6} spellCheck={false} className="font-mono text-xs" value={casesText} disabled={pending} onChange={event => setCasesText(event.target.value)} placeholder="粘贴按所选方法输入契约准备的工况数组" />
              <p className="m-0 text-xs text-ink-2">每个工况包含 case_id、input 及可选 parameters。不接受命令、脚本或远端路径；不会替当前工程自动生成 FEM 输入。</p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" disabled={pending || catalog.data?.status !== 'ready' || !selected || !capability || !casesText.trim()}>{pending ? '正在提交…' : '核对提交'}</Button>
              {receipt && <p className="m-0 break-all text-sm text-ink" role="status">任务 {receipt.task_id} · {taskName(receipt.status)} · 预留 {receipt.reservation_core_hours} 核时</p>}
            </div>
            {feedback && <p className="m-0 text-sm text-error" role="alert">{feedback.text}{feedback.uncertain && ' 请先刷新任务记录。以相同输入重试时沿用原提交标识。'}</p>}
          </form>
          <AlertDialog open={candidate !== null} onOpenChange={open => { if (!open) setCandidate(null); }}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>确认提交至组织超算</AlertDialogTitle>
                <AlertDialogDescription>将发送 {candidate?.cases.length ?? 0} 个工况的工程数据，服务端可能预留组织核时。请确认组织、插件和工况无误。</AlertDialogDescription>
              </AlertDialogHeader>
              <p className="m-0 break-all text-sm text-ink-2">{candidate?.plugin_id} / {candidate?.capability}</p>
              <AlertDialogFooter><AlertDialogCancel>返回</AlertDialogCancel><AlertDialogAction onClick={() => void submit()}>确认提交超算</AlertDialogAction></AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

        </section>
      </CollapsibleContent>
    </Collapsible>
  </div>;
}
