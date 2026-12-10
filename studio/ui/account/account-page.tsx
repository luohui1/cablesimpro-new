import { useState } from 'react';
import { Brain, CircuitBoard, Cpu, Database, MemoryStick } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Icon } from '@/kit/icon';
import { HpcCenter } from '@/compute/hpc-center';
import { accountNumber, type AccountQuota, type AccountTask } from './api';
import { useAccountAuth } from './auth';
import { useAccountProfile } from './queries';
const AI = ['ai_requests', 'ai_input_tokens', 'ai_output_tokens'];
const HPC = ['hpc_core_hours', 'hpc_gpu_hours', 'hpc_memory_gb_hours'];
const OTHER = ['storage_gb_days'];
const RESOURCE: Record<string, string> = {
  ai_requests: 'AI 请求次数', ai_input_tokens: 'AI 输入 Token', ai_output_tokens: 'AI 输出 Token',
  hpc_core_hours: 'CPU 核时', hpc_gpu_hours: 'GPU 时', hpc_memory_gb_hours: '内存 GB·时', storage_gb_days: '存储 GB·天',
};
const UNIT: Record<string, string> = { request: '次', token: 'Token', core_hour: '核时', gpu_hour: 'GPU·时', gb_hour: 'GB·时', gb_day: 'GB·天' };
const ROLE: Record<string, string> = { org_admin: '组织管理员', project_admin: '项目管理员', member: '普通成员' };
const TASK: Record<string, string> = {
  created: '已创建', quota_reserved: '额度已预留', queued: '排队中', running: '运行中',
  succeeded: '已完成', succeeded_usage_unknown: '完成 · 用量待核对',
  failed: '失败', cancelled: '已取消', reconciliation_required: '待对账',
};
const time = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });
const dated = (value: string) => Number.isNaN(new Date(value).valueOf()) ? '—' : time.format(new Date(value));
const errorText = (reason: unknown, fallback: string) => reason instanceof Error ? reason.message : fallback;

function RequestError({ title, message, retry }: { title: string; message: string; retry?: () => void }) {
  return <Alert variant="destructive" role="alert"><AlertTitle>{title}</AlertTitle><AlertDescription>
    <p className="m-0">{message}</p>{retry && <Button variant="outline" size="sm" className="mt-2" onClick={retry}>重试</Button>}
  </AlertDescription></Alert>;
}

const RESOURCE_ICON: Record<string, typeof Cpu> = {
  ai_requests: Brain, ai_input_tokens: Brain, ai_output_tokens: Brain,
  hpc_core_hours: Cpu, hpc_gpu_hours: CircuitBoard, hpc_memory_gb_hours: MemoryStick, storage_gb_days: Database,
};

function QuotaGroup({ resources, quotas, title, compact = false }: { resources: string[]; quotas: AccountQuota[]; title: string; compact?: boolean }) {
  return <section aria-label={title} className="grid gap-2">
    <h2 className="m-0 text-base font-semibold">{title}</h2>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {resources.map(resource => {
        const quota = quotas.find(item => item.resource === resource);
        const granted = Number(quota?.granted), consumed = Number(quota?.consumed), reserved = Number(quota?.reserved);
        const percent = !!quota && granted > 0 && Number.isFinite(consumed + reserved)
          ? Math.min(100, Math.max(0, (consumed + reserved) / granted * 100)) : null;
        const ResourceIcon = RESOURCE_ICON[resource] ?? Database;
        return <Card size="sm" className="studio-resource-card min-w-0 gap-3 border border-line ring-0" key={resource}>
          <CardHeader><CardTitle className="flex items-center gap-2 font-medium">
            <ResourceIcon className="size-4 shrink-0 text-studio-brand" aria-hidden="true" />{RESOURCE[resource] ?? resource}
          </CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-2">
            {quota ? <>
              <div className="flex flex-wrap items-baseline gap-x-1"><span className="text-xl font-semibold tabular-nums">{accountNumber(quota.available, 2)}</span>
                <span className="text-xs text-ink-2">{UNIT[quota.unit] ?? quota.unit}可用</span></div>
              {percent !== null && <Progress value={percent} aria-label={RESOURCE[resource] + '已用及预留占比'} />}
              {!compact && <span className="text-xs text-ink-2">总额 {accountNumber(quota.granted, 2)} · 已用 {accountNumber(quota.consumed, 2)} · 预留 {accountNumber(quota.reserved, 2)}</span>}
            </> : <Badge variant="outline" className="self-start">未分配</Badge>}
          </CardContent>
        </Card>;
      })}
    </div>
  </section>;
}

function Tasks({ tasks }: { tasks: AccountTask[] }) {
  if (!tasks.length) return <p className="m-0 text-sm text-ink-2">当前组织还没有此账号创建的任务记录。</p>;
  return <div className="overflow-x-auto rounded-card border border-line"><Table>
    <TableHeader><TableRow><TableHead>任务</TableHead><TableHead>状态</TableHead><TableHead>时间</TableHead></TableRow></TableHeader>
    <TableBody>{tasks.map(task => <TableRow key={task.id}>
      <TableCell className="font-medium">{task.kind === 'hpc' ? String(task.request?.plugin_id || '超算作业') : task.kind === 'ai' ? 'AI 请求' : task.kind}
        <span className="ml-2 text-xs text-ink-2">{task.id.slice(0, 8)}</span></TableCell>
      <TableCell><Badge variant={task.status === 'succeeded' ? 'success' : task.status === 'failed' ? 'error' : 'outline'}>{TASK[task.status] || task.status}</Badge></TableCell>
      <TableCell className="whitespace-nowrap text-ink-2">{dated(task.created_at)}</TableCell>
    </TableRow>)}</TableBody>
  </Table></div>;
}

export type AccountSection = 'account' | 'quota' | 'compute';

export function AccountPanels({ sessionId, current }: { sessionId: string; current: AccountSection }) {
  const auth = useAccountAuth();
  const client = useQueryClient();
  const [invitation, setInvitation] = useState('');
  const { request, meQuery, me, organizations, org, tenant, quota } = useAccountProfile(sessionId);
  const tasks = useQuery({
    queryKey: ['studio-account', sessionId, 'tasks', tenant], retry: false, enabled: !!tenant && current === 'account',
    queryFn: () => request<{ tasks: AccountTask[] }>('/v1/tasks?limit=6', tenant),
  });
  const accept = useMutation({
    mutationFn: () => request<{ accepted: boolean }>('/v1/invitations/accept', tenant, {
      method: 'POST', body: JSON.stringify({ token: invitation.trim() }),
    }),
    onSuccess: async () => { setInvitation(''); await client.invalidateQueries({ queryKey: ['studio-account', sessionId] }); },
  });
  const chooseOrganization = (value: string | null) => { if (value) auth.selectTenant(value); };
  if (meQuery.isPending) return <Skeleton className="h-28 w-full" aria-label="正在同步账号资料" />;
  if (meQuery.isError || !me) return <RequestError title="暂时无法读取账号"
    message={errorText(meQuery.error, '请检查网络或重新登录。')} retry={() => void meQuery.refetch()} />;
  const quotas = (resources: string[], title: string, compact = false) => !tenant ? <p className="m-0 text-sm text-ink-2">请选择组织后查看资源额度。</p>
    : quota.isPending ? <Skeleton className="h-24 w-full" aria-label="正在读取额度" />
    : quota.isError ? <RequestError title="额度读取失败" message={errorText(quota.error, '无法读取组织余额。')} retry={() => void quota.refetch()} />
    : <QuotaGroup quotas={quota.data?.accounts ?? []} resources={resources} title={title} compact={compact} />;

  if (current === 'quota') return <>
    <Card size="sm" className="border border-line ring-0">
      <CardHeader><CardTitle>{org?.name || '未选择组织'}</CardTitle><CardDescription>组织共享额度。进度条表示已用和预留。</CardDescription>
        <CardAction><Button size="sm" variant="outline" disabled={!tenant || quota.isFetching} onClick={() => void quota.refetch()}>刷新额度</Button></CardAction>
      </CardHeader>
    </Card>
    {quotas(AI, 'AI 资源')}
    {tenant && quota.isSuccess && quotas([...HPC, ...OTHER], '计算与存储资源')}
  </>;
  if (current === 'compute') return tenant
    ? <HpcCenter tenantId={tenant} sessionId={sessionId} principalId={me.user.id} getAccessToken={auth.getAccessToken}
        budget={quotas(['hpc_core_hours', 'hpc_gpu_hours', 'hpc_memory_gb_hours'], '超算额度', true)} />
    : <Alert><AlertTitle>未选择组织</AlertTitle><AlertDescription>在「账号」里选择组织后查看超算与任务。</AlertDescription></Alert>;
  return <>
    <Card className="border border-line ring-0">
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Icon name="route/profile" />{me.user.display_name || 'CableSimPro 用户'}</CardTitle>
        <CardDescription>{me.user.email}</CardDescription>
        <CardAction><Badge variant="success">已登录</Badge></CardAction>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-ink-2" id="studio-account-org-label">当前组织</span>
        <Select value={tenant ?? null} onValueChange={chooseOrganization}>
          <SelectTrigger aria-labelledby="studio-account-org-label" disabled={!organizations.length}><SelectValue placeholder="无组织">{org?.name || tenant}</SelectValue></SelectTrigger>
          <SelectContent>{organizations.map(item => <SelectItem value={item.id} key={item.id}>{item.name || item.id}</SelectItem>)}</SelectContent>
        </Select>
        {org?.role && <Badge variant="outline">{ROLE[org.role] ?? org.role}</Badge>}
        {me.plan && <Badge variant="outline">{me.plan}</Badge>}
      </CardContent>
    </Card>
    {quotas(['ai_requests', 'hpc_core_hours', 'storage_gb_days'], '资源概览', true)}
    <Card size="sm" className="border border-line ring-0"><CardHeader><CardTitle>最近云端任务</CardTitle>
      <CardAction><Button variant="outline" size="sm" disabled={!tenant || tasks.isFetching} onClick={() => void tasks.refetch()}>刷新</Button></CardAction></CardHeader>
      <CardContent>{!tenant ? <p className="m-0">当前没有可用组织。</p> : tasks.isPending ? <Skeleton className="h-20 w-full" aria-label="正在读取任务" />
        : tasks.isError ? <RequestError title="任务读取失败" message={errorText(tasks.error, '无法读取云端任务。')} retry={() => void tasks.refetch()} />
        : <Tasks tasks={tasks.data?.tasks ?? []} />}</CardContent>
    </Card>
    <Collapsible className="min-w-0">
      <CollapsibleTrigger render={<Button variant="outline" size="sm" />}>加入已有组织</CollapsibleTrigger>
      <CollapsibleContent className="pt-2">
        <Card size="sm" className="border border-line ring-0"><CardHeader><CardDescription>邀请令牌由组织管理员创建，只能使用一次。</CardDescription></CardHeader>
          <CardContent>
            <form className="flex flex-wrap items-end gap-2" onSubmit={event => { event.preventDefault(); accept.mutate(); }}>
              <div className="grid min-w-56 gap-2"><Label htmlFor="studio-invitation">组织邀请令牌</Label>
                <Input id="studio-invitation" autoComplete="off" value={invitation} onChange={event => setInvitation(event.target.value)} minLength={20} maxLength={200} required /></div>
              <Button type="submit" variant="outline" disabled={accept.isPending || invitation.trim().length < 20}>接受邀请</Button>
            </form>
            {accept.isSuccess && <p className="m-0 mt-2 text-success">邀请已接受，组织列表已刷新。</p>}
            {accept.isError && <p role="alert" className="m-0 mt-2 text-error">{errorText(accept.error, '邀请接受失败')}</p>}
          </CardContent>
        </Card>
      </CollapsibleContent>
    </Collapsible>
    <Button variant="outline" className="self-start" onClick={() => void auth.logout()}>退出登录</Button>
  </>;
}

function CallbackBody() {
  const auth = useAccountAuth();
  return <main aria-label="账号登录" className="studio-account-brand mx-auto grid w-full max-w-md gap-4 p-6">
    {auth.callbackError ? <RequestError title="登录未完成" message={auth.callbackError} />
      : <Alert><Icon name="status/pending" /><AlertTitle>正在完成安全登录</AlertTitle><AlertDescription>正在校验回调并交换访问令牌。</AlertDescription></Alert>}
    {auth.callbackError && <Link to="/me" className={buttonVariants({ variant: 'outline' }) + ' self-start'}>返回我的</Link>}
  </main>;
}

export function AccountCallbackPage() {
  return <CallbackBody />;
}
