import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity, ArrowUpRight, BrainCircuit, Cable, ChartNoAxesCombined, Check,
  ClipboardList, Cpu, Database, FileText, KeyRound, LayoutDashboard, LogOut, Menu, Network,
  Plus, RefreshCw, Search, Server, ShieldCheck, UserCog, Users, Wallet, X,
} from "lucide-react";
import {
  Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { useAuth } from "./auth";
import {
  api, configureApi, getPlatformUserDefaults, getPlatformUsers,
  type Analytics, type HpcCatalog, type Member, type Overview, type QuotaAccount, type Task,
} from "./api";
import { Badge } from "./components/ui/badge";
import { Button } from "./components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./components/ui/card";
import { Input } from "./components/ui/input";
import { Separator } from "./components/ui/separator";
import { Table, TBody, Td, Th, THead, Tr } from "./components/ui/table";
import { formatDate, formatNumber, formatQuotaUnit } from "./lib/utils";
import { PlatformUsersPage } from "./platform-users-page";

type Org = { id: string; role: string; name: string };
type Me = { user: { id: string; email: string; display_name: string }; organizations: Org[]; selected_organization: string; plan: string };
type Page = "overview" | "members" | "platformUsers" | "quotas" | "analytics" | "tasks" | "integrations" | "audit";

const nav: Array<{ id: Page; label: string; icon: typeof LayoutDashboard; group: string }> = [
  { id: "overview", label: "总览", icon: LayoutDashboard, group: "工作空间" },
  { id: "members", label: "组织与成员", icon: Users, group: "组织管理" },
  { id: "platformUsers", label: "用户管理", icon: UserCog, group: "组织管理" },
  { id: "quotas", label: "额度与账本", icon: Wallet, group: "资源管理" },
  { id: "analytics", label: "用量分析", icon: ChartNoAxesCombined, group: "资源管理" },
  { id: "tasks", label: "任务中心", icon: ClipboardList, group: "资源管理" },
  { id: "integrations", label: "服务接入", icon: Network, group: "平台设置" },
  { id: "audit", label: "审计记录", icon: ShieldCheck, group: "平台设置" },
];

function Status({ value }: { value: string }) {
  const variants: Record<string, "success" | "warning" | "destructive" | "secondary" | "outline"> = {
    configured: "success", ready: "success", succeeded: "success", succeeded_usage_unknown: "warning",
    queued: "warning", running: "warning", quota_reserved: "warning", reconciliation_required: "destructive",
    failed: "destructive", not_configured: "outline", unreachable: "destructive", invalid_profile: "destructive",
  };
  const labels: Record<string, string> = {
    configured: "已配置", ready: "已连接", succeeded: "成功", succeeded_usage_unknown: "用量未知",
    queued: "排队中", running: "运行中", quota_reserved: "额度已预留", reconciliation_required: "待对账",
    failed: "失败", not_configured: "未配置", unreachable: "连接失败", invalid_profile: "配置无效",
  };
  return <Badge variant={variants[value] || "secondary"}>{labels[value] || value}</Badge>;
}

function taskKindLabel(kind: string) {
  switch (kind) {
    case "ai": return "AI 对话请求";
    case "ocr": return "OCR 识别";
    case "hpc": return "超算作业";
    default: return kind;
  }
}

function taskKindBadge(kind: string) {
  switch (kind) {
    case "ai": return "AI";
    case "ocr": return "OCR";
    case "hpc": return "HPC";
    default: return kind;
  }
}

function Metric({ title, value, detail, icon: Icon, tone = "blue" }: {
  title: string; value: string; detail: string; icon: typeof Activity; tone?: "blue" | "green" | "amber" | "violet";
}) {
  return <Card>
    <CardContent className="flex items-start justify-between gap-4 pt-5">
      <div className="min-w-0">
        <p className="text-sm text-muted-foreground">{title}</p>
        <p className="mt-2 text-2xl font-semibold tracking-tight tabular-nums">{value}</p>
        <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
      </div>
      <div className={`rounded-xl p-3 ${tone === "green" ? "bg-emerald-50 text-emerald-700" : tone === "amber" ? "bg-amber-50 text-amber-700" : tone === "violet" ? "bg-violet-50 text-violet-700" : "bg-blue-50 text-blue-700"}`}>
        <Icon size={19} />
      </div>
    </CardContent>
  </Card>;
}

function Empty({ title, description }: { title: string; description: string }) {
  return <div className="flex min-h-52 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border px-6 text-center">
    <Database className="mb-1 size-7 text-muted-foreground/60" />
    <p className="text-sm font-medium">{title}</p>
    <p className="max-w-md text-xs leading-5 text-muted-foreground">{description}</p>
  </div>;
}

function Loading() {
  return <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">{[1,2,3,4].map(x => <div key={x} className="h-28 animate-pulse rounded-xl border bg-card" />)}</div>;
}

function OverviewPage({ overview, analytics, tasks, onNavigate }: {
  overview?: Overview; analytics?: Analytics; tasks?: Task[]; onNavigate: (page: Page) => void;
}) {
  if (!overview) return <Loading />;
  const aiTokens = (overview.quota.find(q => q.resource === "ai_input_tokens")?.consumed || "0");
  const hpc = overview.quota.find(q => q.resource === "hpc_core_hours");
  const latest = (tasks || []).slice(0, 5);
  const chartData = (analytics?.days || []).map(row => ({
    date: row.date.slice(5), ai: Number(row.ai_input_tokens || 0) + Number(row.ai_output_tokens || 0),
    hpc: Number(row.hpc_core_hours || 0),
  }));
  return <div className="space-y-6">
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <Metric title="组织成员" value={formatNumber(overview.members)} detail="当前组织有效成员" icon={Users} />
      <Metric title="累计任务" value={formatNumber(overview.tasks)} detail="AI 请求、OCR 识别与超算作业" icon={ClipboardList} tone="violet" />
      <Metric title="AI 输入 Token" value={formatNumber(aiTokens)} detail="账本已结算用量" icon={BrainCircuit} tone="green" />
      <Metric title="超算可用核时" value={hpc ? formatNumber(hpc.available, 2) : "0"} detail="按组织额度实时计算" icon={Cpu} tone="amber" />
    </div>
    <div className="grid gap-4 xl:grid-cols-[1.6fr_1fr]">
      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <div><CardTitle>近 30 天资源消耗</CardTitle><CardDescription>来自额度结算账本，不包含估算数据</CardDescription></div>
          <Badge variant="outline">近 30 天</Badge>
        </CardHeader>
        <CardContent>
          {chartData.length ? <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
                <XAxis dataKey="date" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} />
                <YAxis tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} />
                <Tooltip />
                <Line type="monotone" dataKey="ai" name="AI Token" stroke="#3976ad" strokeWidth={2.2} dot={false} />
                <Line type="monotone" dataKey="hpc" name="超算核时" stroke="#27956d" strokeWidth={2.2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div> : <Empty title="暂无结算记录" description="当 AI Provider 或 Slurm 作业产生真实用量后，这里会显示按日统计的趋势。" />}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>服务接入状态</CardTitle><CardDescription>服务端运行配置与连接状态</CardDescription></CardHeader>
        <CardContent className="space-y-4">
          {[
            { label: "身份认证 OIDC", value: overview.integrations.oidc, icon: KeyRound },
            { label: "AI Provider", value: overview.integrations.ai, icon: BrainCircuit },
            { label: "OCR 识别", value: overview.integrations.ocr, icon: FileText },
            { label: "Slurm 超算", value: overview.integrations.slurm, icon: Server },
          ].map(item => <div key={item.label} className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3"><div className="rounded-lg bg-muted p-2"><item.icon className="size-4 text-muted-foreground" /></div><span className="text-sm font-medium">{item.label}</span></div>
            <Status value={item.value} />
          </div>)}
          <Separator />
          <Button variant="outline" className="w-full" onClick={() => onNavigate("integrations")}>查看接入配置 <ArrowUpRight /></Button>
        </CardContent>
      </Card>
    </div>
    <div className="grid gap-4 xl:grid-cols-[1.5fr_1fr]">
      <Card>
        <CardHeader className="flex-row items-center justify-between"><div><CardTitle>最近任务</CardTitle><CardDescription>组织内最近创建的任务</CardDescription></div><Button size="sm" variant="ghost" onClick={() => onNavigate("tasks")}>全部任务 <ArrowUpRight /></Button></CardHeader>
        <CardContent>
          {latest.length ? <Table><THead><Tr><Th>任务</Th><Th>类型</Th><Th>状态</Th><Th>创建时间</Th></Tr></THead><TBody>{latest.map(task => <Tr key={task.id}><Td><span className="font-medium">{task.request.plugin_id ? String(task.request.plugin_id) : taskKindLabel(task.kind)}</span><p className="mt-0.5 font-mono text-[11px] text-muted-foreground">{task.id.slice(0, 8)}</p></Td><Td>{taskKindBadge(task.kind)}</Td><Td><Status value={task.status} /></Td><Td className="text-muted-foreground">{formatDate(task.created_at)}</Td></Tr>)}</TBody></Table> : <Empty title="还没有任务" description="AI 请求、OCR 识别和超算任务将在这里留下可追溯的运行记录。" />}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>资源额度</CardTitle><CardDescription>已授予、已预留与已消耗</CardDescription></CardHeader>
        <CardContent className="space-y-5">
          {overview.quota.map(q => {
            const granted = Number(q.granted), used = Number(q.consumed), reserved = Number(q.reserved);
            const percent = granted > 0 ? Math.min(100, (used + reserved) / granted * 100) : 0;
            return <div key={q.resource} className="space-y-2">
              <div className="flex items-center justify-between gap-3"><span className="text-sm font-medium">{resourceName(q.resource)}</span><span className="text-xs tabular-nums text-muted-foreground">{formatNumber(used + reserved, 2)} / {formatNumber(granted, 2)} {formatQuotaUnit(q.unit)}</span></div>
              <div className="h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: percent + "%" }} /></div>
              <div className="flex justify-between text-[11px] text-muted-foreground"><span>已用 {formatNumber(used, 2)}</span><span>预留 {formatNumber(reserved, 2)}</span></div>
            </div>;
          })}
        </CardContent>
      </Card>
    </div>
  </div>;
}

function resourceName(value: string) {
  return ({ ai_requests: "AI 请求次数", ai_input_tokens: "AI 输入 Token", ai_output_tokens: "AI 输出 Token", hpc_core_hours: "超算 CPU 核时", hpc_gpu_hours: "GPU 时", hpc_memory_gb_hours: "内存 GB·时", storage_gb_days: "存储 GB·天" } as Record<string,string>)[value] || value;
}

function JoinOrganizationPage() {
  const [token, setToken] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const client = useQueryClient();
  const accept = useMutation({
    mutationFn: () => api("/v1/invitations/accept", { method: "POST", body: JSON.stringify({ token: token.trim() }) }),
    onSuccess: () => { setToken(""); setError(""); setMessage("邀请已接受。刷新组织选择器即可切换到新组织。"); void client.invalidateQueries({ queryKey: ["me"] }); },
    onError: e => { setMessage(""); setError(String(e)); },
  });
  return <Card><CardHeader><CardTitle>加入已有组织</CardTitle><CardDescription>粘贴组织管理员发给你的邀请令牌。邀请邮箱必须与当前已验证的 OIDC 邮箱一致。</CardDescription></CardHeader><CardContent>
    <form className="flex flex-col gap-3 sm:flex-row" onSubmit={e => { e.preventDefault(); accept.mutate(); }}>
      <Input value={token} onChange={e => setToken(e.target.value)} placeholder="粘贴邀请令牌" minLength={20} maxLength={200} required />
      <Button type="submit" disabled={accept.isPending || token.trim().length < 20}>接受邀请</Button>
    </form>
    {message && <p className="mt-3 text-sm text-emerald-700">{message}</p>}
    {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
  </CardContent></Card>;
}

function MembersPage({ members, onRefresh }: { members: Member[]; onRefresh: () => void }) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("member");
  const [invite, setInvite] = useState<string | null>(null);
  const [error, setError] = useState("");
  const client = useQueryClient();
  const mutation = useMutation({
    mutationFn: () => api<{ invitation_token: string; expires_at: string }>("/v1/invitations", { method: "POST", body: JSON.stringify({ email, role }) }),
    onSuccess: result => { setInvite(result.invitation_token); setEmail(""); setError(""); onRefresh(); },
    onError: e => setError(String(e)),
  });
  const changeRole = useMutation({
    mutationFn: ({ userId, nextRole }: { userId: string; nextRole: string }) => api("/v1/admin/members/" + userId + "/role", { method: "PUT", body: JSON.stringify({ role: nextRole }) }),
    onSuccess: () => { void client.invalidateQueries({ queryKey: ["members"] }); },
  });
  const disableMember = useMutation({
    mutationFn: (userId: string) => api("/v1/admin/members/" + userId + "/disable", { method: "POST" }),
    onSuccess: () => { void client.invalidateQueries({ queryKey: ["members"] }); },
    onError: e => setError(String(e)),
  });
  return <div className="space-y-5">
    <div className="grid gap-4 xl:grid-cols-[1.2fr_1fr]">
      <Card>
        <CardHeader><CardTitle>邀请组织成员</CardTitle><CardDescription>邀请链接只显示一次，请通过可信渠道发送给对应邮箱。</CardDescription></CardHeader>
        <CardContent>
          <form className="flex flex-col gap-3 sm:flex-row" onSubmit={e => { e.preventDefault(); mutation.mutate(); }}>
            <Input type="email" required placeholder="name@company.com" value={email} onChange={e => setEmail(e.target.value)} />
            <select className="h-9 rounded-lg border border-input bg-background px-3 text-sm" value={role} onChange={e => setRole(e.target.value)}><option value="member">普通成员</option><option value="project_admin">项目管理员</option></select>
            <Button type="submit" disabled={mutation.isPending || !email}><Plus /> 创建邀请</Button>
          </form>
          {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
          {invite && <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900"><div className="mb-2 flex items-center gap-2 font-medium"><Check size={16} /> 邀请已创建</div><code className="break-all text-xs">{invite}</code><div className="mt-2"><Button size="sm" variant="outline" onClick={() => void navigator.clipboard.writeText(invite)}>复制邀请令牌</Button></div></div>}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>成员角色说明</CardTitle><CardDescription>按组织范围执行权限检查</CardDescription></CardHeader>
        <CardContent className="space-y-3 text-sm">
          <div><Badge variant="success">组织管理员</Badge><p className="mt-1 text-muted-foreground">管理成员、邀请、额度调整和组织审计。</p></div>
          <div><Badge variant="secondary">项目管理员</Badge><p className="mt-1 text-muted-foreground">当前作为组织内项目管理角色预留，资源操作仍受组织策略约束。</p></div>
          <div><Badge variant="outline">普通成员</Badge><p className="mt-1 text-muted-foreground">使用组织获批的 AI 与超算资源，查看组织任务。</p></div>
        </CardContent>
      </Card>
    </div>
    <Card>
      <CardHeader className="flex-row items-center justify-between"><div><CardTitle>组织成员</CardTitle><CardDescription>{members.length} 位成员</CardDescription></div><Button size="sm" variant="outline" onClick={onRefresh}><RefreshCw /> 刷新</Button></CardHeader>
      <CardContent>
        {members.length ? <Table><THead><Tr><Th>成员</Th><Th>角色</Th><Th>状态</Th><Th>加入时间</Th><Th>调整角色</Th></Tr></THead><TBody>{members.map(m => <Tr key={m.user_id}><Td><div className="font-medium">{m.display_name}</div><div className="text-xs text-muted-foreground">{m.email}</div></Td><Td>{m.role}</Td><Td><Badge variant={m.active ? "success" : "destructive"}>{m.active ? "正常" : "停用"}</Badge></Td><Td className="text-muted-foreground">{formatDate(m.joined_at)}</Td><Td><div className="flex items-center gap-2"><select aria-label="调整成员角色" disabled={!m.active} className="h-8 rounded-md border border-input bg-background px-2 text-xs disabled:opacity-50" value={m.role} onChange={e => changeRole.mutate({ userId: m.user_id, nextRole: e.target.value })}><option value="org_admin">组织管理员</option><option value="project_admin">项目管理员</option><option value="member">普通成员</option></select><Button size="sm" variant="ghost" disabled={!m.active || disableMember.isPending} onClick={() => disableMember.mutate(m.user_id)}>停用</Button></div></Td></Tr>)}</TBody></Table> : <Empty title="暂无成员" description="组织成员在完成 OIDC 登录或接受邀请后会显示在这里。" />}
      </CardContent>
    </Card>
  </div>;
}

function QuotasPage({ quota, onRefresh }: { quota: QuotaAccount[]; onRefresh: () => void }) {
  const [resource, setResource] = useState("ai_requests");
  const [unit, setUnit] = useState("request");
  const [delta, setDelta] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const mutation = useMutation({
    mutationFn: () => api("/v1/admin/quota/adjust", { method: "POST", headers: { "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ resource, unit, delta: Number(delta), reason }) }),
    onSuccess: () => { setDelta(""); setReason(""); setError(""); onRefresh(); },
    onError: e => setError(String(e)),
  });
  const choose = (value: string) => { setResource(value); setUnit(quota.find(q => q.resource === value)?.unit || "request"); };
  return <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
    <Card>
      <CardHeader><CardTitle>额度账户</CardTitle><CardDescription>余额按账本计算；预留额度不会被重复分配。</CardDescription></CardHeader>
      <CardContent>
        {quota.length ? <Table><THead><Tr><Th>资源</Th><Th>单位</Th><Th>已授予</Th><Th>已预留</Th><Th>已消耗</Th><Th>可用</Th></Tr></THead><TBody>{quota.map(q => <Tr key={q.resource}><Td className="font-medium">{resourceName(q.resource)}</Td><Td>{formatQuotaUnit(q.unit)}</Td><Td className="tabular-nums">{formatNumber(q.granted, 2)}</Td><Td className="tabular-nums">{formatNumber(q.reserved, 2)}</Td><Td className="tabular-nums">{formatNumber(q.consumed, 2)}</Td><Td className="font-semibold tabular-nums">{formatNumber(q.available, 2)}</Td></Tr>)}</TBody></Table> : <Empty title="尚无额度账户" description="账号由管理员创建；组织计划配置后，额度账户由服务端自动建立。" />}
      </CardContent>
    </Card>
    <Card>
      <CardHeader><CardTitle>管理员额度调整</CardTitle><CardDescription>正数增加额度，负数减少额度。调整会写入审计账本。</CardDescription></CardHeader>
      <CardContent>
        <form className="space-y-3" onSubmit={e => { e.preventDefault(); mutation.mutate(); }}>
          <label className="block space-y-1 text-sm"><span className="font-medium">资源类型</span><select className="h-9 w-full rounded-lg border border-input bg-background px-3" value={resource} onChange={e => choose(e.target.value)}>{quota.map(q => <option key={q.resource} value={q.resource}>{resourceName(q.resource)}</option>)}</select></label>
          <label className="block space-y-1 text-sm"><span className="font-medium">调整数量</span><Input type="number" step="any" required value={delta} onChange={e => setDelta(e.target.value)} placeholder="例如 50000 或 -1000" /></label>
          <label className="block space-y-1 text-sm"><span className="font-medium">调整原因</span><textarea className="min-h-24 w-full rounded-lg border border-input bg-background p-3 text-sm outline-none focus:ring-2 focus:ring-ring" required minLength={5} maxLength={500} value={reason} onChange={e => setReason(e.target.value)} placeholder="填写业务原因与审批依据" /></label>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Button type="submit" className="w-full" disabled={mutation.isPending || !delta || !reason.trim()}>确认调整额度</Button>
        </form>
      </CardContent>
    </Card>
  </div>;
}

function AnalyticsPage({ analytics }: { analytics?: Analytics }) {
  const data = (analytics?.days || []).map(r => ({ date: r.date.slice(5), aiInput: Number(r.ai_input_tokens || 0), aiOutput: Number(r.ai_output_tokens || 0), hpc: Number(r.hpc_core_hours || 0), requests: Number(r.ai_requests || 0) }));
  return <div className="space-y-4">
    <div className="grid gap-4 md:grid-cols-3">
      {(analytics?.totals || []).filter(t => t.event_type === "settle").map(t => <Metric key={t.resource} title={resourceName(t.resource)} value={formatNumber(t.amount, 2)} detail="近 30 天实际结算" icon={t.resource.includes("hpc") ? Cpu : BrainCircuit} />)}
    </div>
    <Card><CardHeader><CardTitle>AI Token 消耗趋势</CardTitle><CardDescription>Provider 返回 usage 后按账本 settle 记录</CardDescription></CardHeader><CardContent>{data.length ? <div className="h-80"><ResponsiveContainer width="100%" height="100%"><BarChart data={data}><CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" /><XAxis dataKey="date" tickLine={false} axisLine={false} /><YAxis tickLine={false} axisLine={false} /><Tooltip /><Bar dataKey="aiInput" name="输入 Token" fill="#3f7fb2" radius={[4,4,0,0]} /><Bar dataKey="aiOutput" name="输出 Token" fill="#83b49a" radius={[4,4,0,0]} /></BarChart></ResponsiveContainer></div> : <Empty title="暂无 AI 结算数据" description="AI Provider 返回真实 usage 后才会生成用量图表。" />}</CardContent></Card>
    <Card><CardHeader><CardTitle>超算核时趋势</CardTitle><CardDescription>来自 Slurm / sacct 实际 CPU 秒数结算</CardDescription></CardHeader><CardContent>{data.some(d => d.hpc > 0) ? <div className="h-64"><ResponsiveContainer width="100%" height="100%"><LineChart data={data}><CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" /><XAxis dataKey="date" tickLine={false} axisLine={false} /><YAxis tickLine={false} axisLine={false} /><Tooltip /><Line dataKey="hpc" name="CPU 核时" stroke="#27956d" strokeWidth={2.5} dot={false} /></LineChart></ResponsiveContainer></div> : <Empty title="暂无超算核时记录" description="未配置真实 Slurm 集群时不会显示虚构的队列或资源占用。" />}</CardContent></Card>
    <Card><CardHeader><CardTitle>模型用量明细</CardTitle><CardDescription>按 Provider 模型 ID 汇总请求与 Token；usage 缺失单独计数</CardDescription></CardHeader><CardContent>
      {(analytics?.models || []).length ? <Table><THead><Tr><Th>模型 ID</Th><Th>请求数</Th><Th>输入 Token</Th><Th>输出 Token</Th><Th>未知用量</Th></Tr></THead><TBody>{analytics!.models.map(m => <Tr key={m.model}><Td className="font-medium">{m.model}</Td><Td>{formatNumber(m.requests)}</Td><Td>{formatNumber(m.input_tokens)}</Td><Td>{formatNumber(m.output_tokens)}</Td><Td>{formatNumber(m.usage_unknown)}</Td></Tr>)}</TBody></Table> : <Empty title="暂无模型调用" description="成功调用并返回真实 usage 的模型会在这里汇总。" />}
    </CardContent></Card>
  </div>;
}

function TasksPage({ tasks, onRefresh }: { tasks: Task[]; onRefresh: () => void }) {
  const catalogQuery = useQuery({ queryKey: ["hpc-catalog"], queryFn: () => api<HpcCatalog>("/v1/hpc/catalog") });
  const plugins = catalogQuery.data?.plugins || [];
  const [pluginId, setPluginId] = useState("");
  const [capability, setCapability] = useState("");
  const selectedPlugin = plugins.find(plugin => plugin.plugin_id === pluginId);
  useEffect(() => {
    if (plugins.length && !selectedPlugin) {
      setPluginId(plugins[0].plugin_id);
      setCapability(plugins[0].capabilities[0] || "");
    } else if (selectedPlugin && !selectedPlugin.capabilities.includes(capability)) {
      setCapability(selectedPlugin.capabilities[0] || "");
    }
  }, [plugins, selectedPlugin, capability]);
  const [timeout, setTimeout] = useState("3600");
  const [casesText, setCasesText] = useState('[{"case_id":"case-001","input":{}}]');
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const mutation = useMutation({
    mutationFn: async () => {
      const cases = JSON.parse(casesText);
      if (!Array.isArray(cases) || !cases.length) throw new Error("cases 必须是非空 JSON 数组");
      return api<{ task_id: string; status: string; reservation_core_hours: string }>("/v1/hpc/jobs", {
        method: "POST", headers: { "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({ plugin_id: pluginId, capability, cases, timeout_s: Number(timeout) }),
      });
    },
    onSuccess: result => { setError(""); setNotice("任务已排队：" + result.task_id + "，额度预留 " + result.reservation_core_hours + " 核时"); onRefresh(); },
    onError: e => { setNotice(""); setError(String(e)); },
  });
  const resume = useMutation({ mutationFn: (id: string) => api("/v1/tasks/" + id + "/resume", { method: "POST" }), onSuccess: onRefresh, onError: e => setError(String(e)) });
  const cancelTask = useMutation({
    mutationFn: (id: string) => api("/v1/tasks/" + id + "/cancel", { method: "POST" }),
    onSuccess: onRefresh, onError: e => setError(String(e)),
  });
  const resolveAi = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: "charge_reserved" | "release_reserved" }) =>
      api("/v1/tasks/" + id + "/resolve-ai-usage", { method: "POST", body: JSON.stringify({ decision }) }),
    onSuccess: onRefresh, onError: e => setError(String(e)),
  });
  return <div className="space-y-4">
    <Card>
      <CardHeader><CardTitle>提交超算任务</CardTitle><CardDescription>仅接受已封签插件与管理员允许的 capability；客户端不能提交 shell 脚本、任意命令或远端路径。</CardDescription></CardHeader>
      <CardContent>
        <form className="grid gap-3 xl:grid-cols-[1fr_1fr_140px]" onSubmit={e => { e.preventDefault(); mutation.mutate(); }}>
          <label className="space-y-1 text-sm"><span className="font-medium">已授权插件</span><select className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm" value={pluginId} onChange={e => { const next = plugins.find(p => p.plugin_id === e.target.value); setPluginId(e.target.value); setCapability(next?.capabilities[0] || ""); }} disabled={!plugins.length}><option value="">选择管理员允许的插件</option>{plugins.map(plugin => <option key={plugin.plugin_id} value={plugin.plugin_id}>{plugin.plugin_id} · {plugin.version}</option>)}</select></label>
          <label className="space-y-1 text-sm"><span className="font-medium">Capability</span><select className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm" value={capability} onChange={e => setCapability(e.target.value)} disabled={!selectedPlugin}><option value="">选择计算能力</option>{selectedPlugin?.capabilities.map(id => <option key={id} value={id}>{id}</option>)}</select></label>
          <label className="space-y-1 text-sm"><span className="font-medium">超时（秒）</span><Input type="number" min={1} max={86400} value={timeout} onChange={e => setTimeout(e.target.value)} /></label>
          <label className="space-y-1 text-sm xl:col-span-3"><span className="font-medium">工程输入案例 JSON</span><textarea spellCheck={false} className="min-h-36 w-full rounded-lg border border-input bg-background p-3 font-mono text-xs leading-5 outline-none focus:ring-2 focus:ring-ring" value={casesText} onChange={e => setCasesText(e.target.value)} /></label>
          <div className="xl:col-span-3 flex flex-wrap items-center justify-between gap-3"><p className="max-w-2xl text-xs text-muted-foreground">提交前服务端会校验插件封签、管理员 Slurm allowlist 和预计核时额度。实际消耗以远端核算记录为准。</p><Button type="submit" disabled={mutation.isPending || !pluginId || !capability}><Cpu /> 提交超算作业</Button></div>
        </form>
        {catalogQuery.data && !plugins.length && <p className="mt-3 text-sm text-amber-700">当前 Slurm profile 没有允许远端运行的插件能力，或集群尚未配置。</p>}
        {catalogQuery.error && <p className="mt-3 text-sm text-destructive">{String(catalogQuery.error)}</p>}
        {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
        {notice && <p className="mt-3 text-sm text-emerald-700">{notice}</p>}
      </CardContent>
    </Card>
    <Card>
      <CardHeader className="flex-row items-center justify-between"><div><CardTitle>任务执行记录</CardTitle><CardDescription>运行状态、外部作业编号及失败恢复</CardDescription></div><Button variant="outline" size="sm" onClick={onRefresh}><RefreshCw /> 刷新</Button></CardHeader>
      <CardContent>
        {tasks.length ? <Table><THead><Tr><Th>任务</Th><Th>类型</Th><Th>状态</Th><Th>外部 ID</Th><Th>创建时间</Th><Th>操作</Th></Tr></THead><TBody>{tasks.map(task => <Tr key={task.id}><Td><span className="font-mono text-xs">{task.id.slice(0, 12)}</span>{task.error_code && <p className="text-xs text-destructive">{task.error_code}</p>}</Td><Td>{taskKindBadge(task.kind)}</Td><Td><Status value={task.status} /></Td><Td className="font-mono text-xs">{task.external_id || "—"}</Td><Td className="text-muted-foreground">{formatDate(task.created_at)}</Td><Td><div className="flex flex-wrap gap-1">
            {task.kind === "hpc" && ["queued", "running", "reconciliation_required"].includes(task.status) &&
              <Button size="sm" variant="ghost" onClick={() => cancelTask.mutate(task.id)} disabled={cancelTask.isPending}>取消作业</Button>}
            {task.status === "reconciliation_required" && task.kind === "hpc" &&
              <Button size="sm" variant="outline" onClick={() => resume.mutate(task.id)} disabled={resume.isPending}>恢复超算对账</Button>}
            {task.status === "reconciliation_required" && ["ai", "ocr"].includes(task.kind) &&
              <><Button size="sm" variant="outline" onClick={() => resolveAi.mutate({ id: task.id, decision: "charge_reserved" })} disabled={resolveAi.isPending}>按预留结算</Button><Button size="sm" variant="ghost" onClick={() => resolveAi.mutate({ id: task.id, decision: "release_reserved" })} disabled={resolveAi.isPending}>释放额度</Button></>}
          </div></Td></Tr>)}</TBody></Table> : <Empty title="没有任务记录" description="通过 AI 代理、OCR 或超算作业入口提交的任务会显示在这里。" />}
      </CardContent>
    </Card>
  </div>;
}

function IntegrationsPage({ overview, tenantId, isAdmin }: { overview?: Overview; tenantId: string; isAdmin: boolean }) {
  const hpcQuery = useQuery({ queryKey: ["hpc-metrics", tenantId], queryFn: () => api<Record<string, any>>("/v1/admin/hpc/metrics"), enabled: isAdmin });
  const metrics = hpcQuery.data;
  const rows = [
    { key: "oidc", name: "身份认证 / OIDC", icon: KeyRound, status: overview?.integrations.oidc || "not_configured", detail: "使用 Authorization Code + PKCE；服务端校验 JWT 签名、issuer、audience、有效期和已验证邮箱。", vars: "CABLESIM_OIDC_ISSUER / AUDIENCE / JWKS_URL" },
    { key: "ai", name: "AI Provider", icon: BrainCircuit, status: overview?.integrations.ai || "not_configured", detail: "OpenAI-compatible API；模型 allowlist、服务端密钥、额度预留、Provider usage 结算。", vars: "CABLESIM_AI_BASE_URL / MODEL / API_KEY / ALLOWED_MODELS" },
    { key: "ocr", name: "OCR 识别", icon: FileText, status: overview?.integrations.ocr || "not_configured", detail: "Mistral-compatible OCR API；服务端密钥、幂等任务记录与请求额度结算。", vars: "CABLESIM_OCR_BASE_URL / MODEL / API_KEY" },
    { key: "user_admin", name: "平台用户管理", icon: UserCog, status: overview?.integrations.user_admin || "not_configured", detail: "平台管理员通过服务端 Casdoor API 创建和管理用户账号；客户端密钥仅保存在服务端。", vars: "CABLESIM_CASDOOR_URL / CLIENT_ID / CLIENT_SECRET / ORGANIZATION / APPLICATION" },
    { key: "slurm", name: "Slurm 超算集群", icon: Server, status: overview?.integrations.slurm || "not_configured", detail: "复用仓库现有冻结插件运行计划、SSH/SCP 传输、sbatch/sacct 核时回执。", vars: "CABLESIM_SLURM_PROFILE" },
  ];
  return <div className="space-y-4">
    {rows.map(row => <Card key={row.key}><CardContent className="flex flex-col gap-4 pt-5 md:flex-row md:items-start md:justify-between">
      <div className="flex gap-3"><div className="rounded-xl bg-muted p-3"><row.icon className="size-5 text-muted-foreground" /></div><div className="max-w-3xl"><div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold">{row.name}</h3><Status value={row.status} /></div><p className="mt-2 text-sm text-muted-foreground">{row.detail}</p><code className="mt-3 block break-all rounded-md bg-muted px-3 py-2 text-xs">{row.vars}</code></div></div>
      <Badge variant="outline">服务端配置</Badge>
    </CardContent></Card>)}
    <Card><CardHeader><CardTitle>模型 Registry</CardTitle><CardDescription>允许列表来自服务端配置；没有真实价格表时不估算费用</CardDescription></CardHeader><CardContent>
      {(overview?.model_registry || []).length ? <Table><THead><Tr><Th>模型 ID</Th><Th>Provider</Th><Th>状态</Th><Th>计费</Th></Tr></THead><TBody>{overview!.model_registry.map(model => <Tr key={model.id}><Td className="font-medium">{model.id}</Td><Td>{model.provider}</Td><Td><Badge variant={model.enabled ? "success" : "outline"}>{model.enabled ? "已启用" : "未启用"}</Badge></Td><Td><Badge variant="outline">{model.pricing === "not_configured" ? "价格表未配置" : model.pricing}</Badge></Td></Tr>)}</TBody></Table> : <Empty title="模型 Registry 未配置" description="在服务端设置 CABLESIM_AI_ALLOWED_MODELS 和 Provider 凭据后，模型才会出现在这里。" />}
    </CardContent></Card>
    {isAdmin && <Card><CardHeader className="flex-row items-center justify-between"><div><CardTitle>Slurm 实时队列</CardTitle><CardDescription>读取真实 squeue JSON；无法读取的指标保持空值</CardDescription></div><Button size="sm" variant="outline" onClick={() => void hpcQuery.refetch()}><RefreshCw /> 刷新</Button></CardHeader><CardContent>
      {!metrics ? <Empty title="尚无队列快照" description="请先配置管理员 Slurm profile 并读取集群队列。" /> : <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric title="队列作业" value={metrics.queue_depth == null ? "—" : formatNumber(metrics.queue_depth)} detail="squeue 返回的当前作业数" icon={ClipboardList} />
        <Metric title="等待作业" value={metrics.pending_jobs == null ? "—" : formatNumber(metrics.pending_jobs)} detail="当前 PENDING 状态" icon={Activity} tone="amber" />
        <Metric title="运行作业" value={metrics.running_jobs == null ? "—" : formatNumber(metrics.running_jobs)} detail="当前 RUNNING 状态" icon={Cpu} tone="green" />
        <Metric title="分配 CPU" value={metrics.allocated_cpus == null ? "—" : formatNumber(metrics.allocated_cpus)} detail="仅在 Slurm 返回完整 CPU 字段时显示" icon={Server} tone="violet" />
      </div>}
      {metrics?.status && <div className="mt-3 flex items-center gap-2 text-xs text-muted-foreground"><Status value={metrics.status} />{metrics.message || (metrics.average_wait_seconds == null ? "等待时长不可用" : "平均等待 " + formatNumber(metrics.average_wait_seconds) + " 秒")}</div>}
    </CardContent></Card>}
    <Card><CardHeader><CardTitle>部署边界</CardTitle><CardDescription>没有凭据和实际连接验证时，界面不会伪造已连接状态。</CardDescription></CardHeader><CardContent className="text-sm leading-6 text-muted-foreground">生产部署需要先配置 OIDC 应用、AI Provider 凭据和管理员维护的 Slurm profile。密钥只放服务端环境变量或 Secret Manager，不会进入浏览器、数据库明文或 Git。Slurm profile 的 SSH 别名、远端目录、Python 环境及插件 allowlist 由管理员维护。</CardContent></Card>
  </div>;
}

function AuditPage({ tenantId, isAdmin }: { tenantId: string; isAdmin: boolean }) {
  const query = useQuery({ queryKey: ["ledger", tenantId], queryFn: () => api<{ events: Array<{ id: string; user_id: string | null; task_id: string | null; resource: string; type: string; amount: string; unit: string; reason: string | null; created_at: string }> }>("/v1/ledger?limit=250") });
  const adminAudit = useQuery({ queryKey: ["admin-audit", tenantId], queryFn: () => api<{ events: Array<{ id: string; actor_id: string; action: string; target_type: string; target_id: string; metadata: Record<string, unknown>; created_at: string }> }>("/v1/admin/audit?limit=250"), enabled: isAdmin });
  const events = query.data?.events || [];
  return <div className="space-y-4">{isAdmin && <Card><CardHeader><CardTitle>组织管理审计</CardTitle><CardDescription>邀请创建/接受、成员角色变更与停用记录</CardDescription></CardHeader><CardContent>
    {(adminAudit.data?.events || []).length ? <Table><THead><Tr><Th>时间</Th><Th>操作者</Th><Th>动作</Th><Th>目标</Th><Th>详情</Th></Tr></THead><TBody>{adminAudit.data!.events.map(e => <Tr key={e.id}><Td className="text-muted-foreground">{formatDate(e.created_at)}</Td><Td className="font-mono text-xs">{e.actor_id.slice(0,8)}</Td><Td>{e.action}</Td><Td className="font-mono text-xs">{e.target_type}:{e.target_id.slice(0,8)}</Td><Td className="text-xs text-muted-foreground">{JSON.stringify(e.metadata)}</Td></Tr>)}</TBody></Table> : <Empty title="暂无组织管理操作" description="成员与邀请操作会记录在组织审计中。" />}
  </CardContent></Card>}
  <Card><CardHeader className="flex-row items-center justify-between"><div><CardTitle>额度审计账本</CardTitle><CardDescription>每次授予、预留、结算、释放与管理员调整的不可变记录</CardDescription></div><Button size="sm" variant="outline" onClick={() => void query.refetch()}><RefreshCw /> 刷新</Button></CardHeader><CardContent>
    {query.isLoading ? <Loading /> : events.length ? <Table><THead><Tr><Th>时间</Th><Th>资源</Th><Th>事件</Th><Th>数量</Th><Th>任务</Th><Th>原因</Th></Tr></THead><TBody>{events.map(e => <Tr key={e.id}><Td className="text-muted-foreground">{formatDate(e.created_at)}</Td><Td>{resourceName(e.resource)}</Td><Td><Badge variant={e.type === "settle" ? "success" : e.type === "adjust" ? "warning" : "secondary"}>{e.type}</Badge></Td><Td className="tabular-nums">{e.amount} {formatQuotaUnit(e.unit)}</Td><Td className="font-mono text-xs">{e.task_id?.slice(0, 8) || "—"}</Td><Td className="max-w-52 truncate text-muted-foreground">{e.reason || "—"}</Td></Tr>)}</TBody></Table> : <Empty title="没有账本事件" description="额度变更和资源使用结算将在这里留痕。" />}
  </CardContent></Card></div>;
}

export default function App() {
  const auth = useAuth();
  const [page, setPage] = useState<Page>("overview");
  const [tenantId, setTenantId] = useState<string | null>(() => window.sessionStorage.getItem("cablesim-tenant"));
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [search, setSearch] = useState("");
  const client = useQueryClient();
  configureApi(() => auth.accessToken, () => tenantId);
  const meQuery = useQuery({ queryKey: ["me", auth.accessToken], queryFn: () => api<Me>("/v1/me"), enabled: !!auth.accessToken });
  useEffect(() => {
    const organizations = meQuery.data?.organizations || [];
    if (organizations.length && !organizations.some(o => o.id === tenantId)) {
      const selected = organizations[0].id;
      setTenantId(selected); window.sessionStorage.setItem("cablesim-tenant", selected);
    }
  }, [meQuery.data, tenantId]);
  const overviewQuery = useQuery({ queryKey: ["overview", tenantId], queryFn: () => api<Overview>("/v1/admin/overview"), enabled: !!auth.accessToken && !!tenantId });
  const analyticsQuery = useQuery({ queryKey: ["analytics", tenantId], queryFn: () => api<Analytics>("/v1/admin/analytics"), enabled: !!auth.accessToken && !!tenantId });
  const tasksQuery = useQuery({ queryKey: ["tasks", tenantId], queryFn: () => api<{ tasks: Task[] }>("/v1/tasks"), enabled: !!auth.accessToken && !!tenantId, refetchInterval: 10000 });
  const membersQuery = useQuery({ queryKey: ["members", tenantId], queryFn: () => api<{ members: Member[] }>("/v1/admin/members"), enabled: !!auth.accessToken && !!tenantId });
  const isPlatformAdmin = meQuery.data?.organizations.some(o => o.id === tenantId && o.role === "platform_admin") || false;
  const platformUsersQuery = useQuery({
    queryKey: ["platform-users", meQuery.data?.user.id],
    queryFn: getPlatformUsers,
    enabled: !!auth.accessToken && !!tenantId && page === "platformUsers" && isPlatformAdmin,
  });
  const platformUserDefaultsQuery = useQuery({
    queryKey: ["platform-user-defaults"],
    queryFn: getPlatformUserDefaults,
    enabled: !!auth.accessToken && !!tenantId && page === "platformUsers" && isPlatformAdmin,
  });
  const refresh = () => { void client.invalidateQueries(); };
  const activePage = nav.find(n => n.id === page);
  const orgs = meQuery.data?.organizations || [];
  const selectedOrg = orgs.find(o => o.id === tenantId);
  const isAdmin = selectedOrg?.role === "org_admin" || isPlatformAdmin;

  if (!auth.configured) return <div className="flex min-h-screen items-center justify-center p-6"><Card className="w-full max-w-xl"><CardHeader><CardTitle>需要配置 OIDC 身份提供方</CardTitle><CardDescription>此平台不提供不安全的本地密码登录，也不会使用演示账号或假数据。</CardDescription></CardHeader><CardContent className="space-y-3 text-sm"><p>请部署时设置 <code>VITE_OIDC_AUTHORITY</code>、<code>VITE_OIDC_CLIENT_ID</code>、<code>VITE_OIDC_REDIRECT_URI</code>，并在身份提供方登记回调地址。</p><Badge variant="warning">OIDC 未配置</Badge></CardContent></Card></div>;
  if (auth.loading) return <div className="flex min-h-screen items-center justify-center text-sm text-muted-foreground">正在验证身份…</div>;
  if (!auth.user) return <div className="flex min-h-screen items-center justify-center p-6"><Card className="w-full max-w-md"><CardHeader><div className="mb-3 flex size-12 items-center justify-center rounded-xl bg-primary/10 text-primary"><Cable /></div><CardTitle className="text-xl">CableSimPro Control Center</CardTitle><CardDescription>统一管理组织身份、AI 资源、超算作业与额度账本。</CardDescription></CardHeader><CardContent><Button className="w-full" onClick={() => void auth.login()}>使用组织账号登录 <ArrowUpRight /></Button><p className="mt-4 text-center text-xs text-muted-foreground">安全认证由组织 OIDC 提供方完成</p></CardContent></Card></div>;
  if (meQuery.isError) return <div className="flex min-h-screen items-center justify-center p-6"><Card className="max-w-lg"><CardHeader><CardTitle>无法读取组织信息</CardTitle><CardDescription>{String(meQuery.error)}</CardDescription></CardHeader><CardContent><Button onClick={() => void meQuery.refetch()}>重试</Button></CardContent></Card></div>;
  if (!meQuery.data || !tenantId) return <div className="flex min-h-screen items-center justify-center text-sm text-muted-foreground">正在初始化组织与额度账户…</div>;

  return <div className="min-h-screen">
    <aside className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-border bg-card transition-transform lg:translate-x-0 ${sidebarOpen ? "translate-x-0" : "-translate-x-full"}`}>
      <div className="flex h-16 items-center gap-3 border-b border-border px-5"><div className="flex size-9 items-center justify-center rounded-xl bg-primary text-primary-foreground"><Cable size={19} /></div><div><p className="text-sm font-semibold">CableSimPro</p><p className="text-[11px] text-muted-foreground">CONTROL CENTER</p></div><button className="ml-auto rounded-md p-1 text-muted-foreground hover:bg-muted lg:hidden" onClick={() => setSidebarOpen(false)}><X size={18} /></button></div>
      <div className="border-b border-border p-3"><label className="mb-1.5 block px-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">当前组织</label><select className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm" value={tenantId} onChange={e => { setTenantId(e.target.value); window.sessionStorage.setItem("cablesim-tenant", e.target.value); }} aria-label="切换组织">{orgs.map(o => <option key={o.id} value={o.id}>{o.name || o.id}</option>)}</select></div>
      <nav className="flex-1 overflow-y-auto px-3 py-4">
        {["工作空间","组织管理","资源管理","平台设置"].map(group => <div key={group} className="mb-5"><p className="mb-2 px-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{group}</p><div className="space-y-1">{nav.filter(n => n.group === group && (n.id !== "platformUsers" || isPlatformAdmin)).map(item => <button key={item.id} onClick={() => { setPage(item.id); setSidebarOpen(false); }} className={`flex h-10 w-full items-center gap-3 rounded-lg px-3 text-sm transition-colors ${page === item.id ? "bg-primary/10 font-medium text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}><item.icon size={17} />{item.label}{page === item.id && <span className="ml-auto size-1.5 rounded-full bg-primary" />}</button>)}</div></div>)}
      </nav>
      <div className="border-t border-border p-3"><div className="flex items-center gap-3 rounded-lg bg-muted/60 p-3"><div className="flex size-8 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">{meQuery.data.user.display_name.slice(0,1)}</div><div className="min-w-0 flex-1"><p className="truncate text-xs font-semibold">{meQuery.data.user.display_name}</p><p className="truncate text-[11px] text-muted-foreground">{meQuery.data.user.email}</p></div><button title="退出登录" className="rounded-md p-1.5 text-muted-foreground hover:bg-background" onClick={() => void auth.logout()}><LogOut size={16} /></button></div></div>
    </aside>
    {sidebarOpen && <button aria-label="关闭导航" className="fixed inset-0 z-30 bg-black/30 lg:hidden" onClick={() => setSidebarOpen(false)} />}
    <main className="min-h-screen lg:pl-64">
      <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b border-border bg-background/90 px-4 backdrop-blur md:px-8">
        <div className="flex min-w-0 items-center gap-3"><button className="rounded-md p-2 hover:bg-muted lg:hidden" onClick={() => setSidebarOpen(true)}><Menu size={18} /></button><div className="min-w-0"><p className="truncate text-sm font-semibold">{activePage?.label || "总览"}</p><p className="hidden text-[11px] text-muted-foreground sm:block">{meQuery.data.organizations.find(o => o.id === tenantId)?.name || "CableSimPro"} · {meQuery.data.plan}</p></div></div>
        <div className="flex items-center gap-2"><div className="relative hidden md:block"><Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" /><Input className="h-9 w-56 pl-9" placeholder="搜索任务 ID…" value={search} onChange={e => setSearch(e.target.value)} /></div><Button variant="ghost" size="icon" title="刷新数据" onClick={refresh}><RefreshCw /></Button><div className="hidden items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5 text-xs sm:flex"><span className="size-2 rounded-full bg-emerald-500" /> 身份已验证</div></div>
      </header>
      <div className="mx-auto max-w-[1600px] space-y-6 p-4 md:p-8">
        <div className="flex flex-wrap items-end justify-between gap-3"><div><h1 className="text-xl font-semibold tracking-tight">{page === "overview" ? "平台运行总览" : activePage?.label}</h1><p className="mt-1 text-sm text-muted-foreground">{page === "platformUsers" ? "创建账号、分配资源、停用或重置密码。" : page === "overview" ? "查看组织资源、运行任务与外部服务接入状态。" : "管理组织资源与可追溯运行数据。"}</p></div><div className="flex items-center gap-2"><Badge variant="outline">计划 · {meQuery.data.plan}</Badge>{!isAdmin && <Badge variant="warning">成员视图</Badge>}</div></div>
        {page === "overview" && <OverviewPage overview={overviewQuery.data} analytics={analyticsQuery.data} tasks={tasksQuery.data?.tasks} onNavigate={setPage} />}
        {page === "members" && (isAdmin ? <MembersPage members={membersQuery.data?.members || []} onRefresh={() => void membersQuery.refetch()} /> : <JoinOrganizationPage />)}
        {page === "platformUsers" && (isPlatformAdmin ? <PlatformUsersPage
          users={platformUsersQuery.data?.users}
          defaults={platformUserDefaultsQuery.data?.quotas}
          loading={platformUsersQuery.isLoading}
          defaultsLoading={platformUserDefaultsQuery.isLoading}
          error={platformUsersQuery.error ? String(platformUsersQuery.error) : platformUserDefaultsQuery.error ? String(platformUserDefaultsQuery.error) : undefined}
          currentUserId={meQuery.data.user.id}
          onRefresh={() => { void platformUsersQuery.refetch(); void platformUserDefaultsQuery.refetch(); }}
        /> : <Empty title="需要平台管理员权限" description="平台用户管理仅对 platform_admin 开放。" />)}
        {page === "quotas" && (isAdmin ? <QuotasPage quota={overviewQuery.data?.quota || []} onRefresh={() => void overviewQuery.refetch()} /> : <Card><CardHeader><CardTitle>组织额度</CardTitle><CardDescription>只读查看当前组织的资源余额。</CardDescription></CardHeader><CardContent><Table><THead><Tr><Th>资源</Th><Th>已授予</Th><Th>已预留</Th><Th>已消耗</Th><Th>可用</Th></Tr></THead><TBody>{(overviewQuery.data?.quota || []).map(q => <Tr key={q.resource}><Td>{resourceName(q.resource)}</Td><Td>{q.granted}</Td><Td>{q.reserved}</Td><Td>{q.consumed}</Td><Td>{q.available}</Td></Tr>)}</TBody></Table></CardContent></Card>)}
        {page === "analytics" && (isAdmin ? <AnalyticsPage analytics={analyticsQuery.data} /> : <Empty title="需要组织管理员权限" description="用量分析当前仅对组织管理员开放。" />)}
        {page === "tasks" && <TasksPage tasks={(tasksQuery.data?.tasks || []).filter(t => !search || t.id.includes(search))} onRefresh={() => void tasksQuery.refetch()} />}
        {page === "integrations" && <IntegrationsPage overview={overviewQuery.data} tenantId={tenantId} isAdmin={isAdmin} />}
        {page === "audit" && <AuditPage tenantId={tenantId} isAdmin={isAdmin} />}
        {overviewQuery.isError && page !== "members" && <p className="text-sm text-destructive">{String(overviewQuery.error)}</p>}
        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4 text-[11px] text-muted-foreground"><span>CableSimPro · 多组织管理</span><span>仅显示数据库账本与外部服务真实回执</span></footer>
      </div>
    </main>
  </div>;
}
