import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CatalogShell, usePageTheme } from "@/components/catalog-shell";
import { Icon } from "@/components/icon";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAccountAuth } from "@/features/account/auth";
import {
  accountApi, accountNumber, AccountApiError,
  type AccountMe, type AccountQuota, type AccountTask, type AccountHpcStatus,
} from "@/features/account/api";

const AI_RESOURCES = ["ai_requests", "ai_input_tokens", "ai_output_tokens"];
const HPC_RESOURCES = ["hpc_core_hours", "hpc_gpu_hours", "hpc_memory_gb_hours"];
const OTHER_RESOURCES = ["storage_gb_days"];

function resourceName(resource: string): string {
  const names: Record<string, string> = {
    ai_requests: "AI 请求次数",
    ai_input_tokens: "AI 输入 Token",
    ai_output_tokens: "AI 输出 Token",
    hpc_core_hours: "CPU 核时",
    hpc_gpu_hours: "GPU 时",
    hpc_memory_gb_hours: "内存 GB·时",
    storage_gb_days: "存储 GB·天",
  };
  return names[resource] || resource;
}

function unitName(unit: string): string {
  const names: Record<string, string> = {
    request: "次",
    token: "Token",
    core_hour: "核时",
    gpu_hour: "GPU·时",
    gb_hour: "GB·时",
    gb_day: "GB·天",
  };
  return names[unit] || unit;
}

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function roleName(role: string): string {
  return ({ org_admin: "组织管理员", project_admin: "项目管理员", member: "普通成员" } as Record<string, string>)[role] || role;
}

function taskState(status: string): string {
  return ({
    created: "已创建", quota_reserved: "额度已预留", queued: "排队中", running: "运行中",
    succeeded: "已完成", succeeded_usage_unknown: "完成 · 用量待核对",
    failed: "失败", cancelled: "已取消", reconciliation_required: "待对账",
  } as Record<string, string>)[status] || status;
}

function taskBadge(status: string): "default" | "secondary" | "destructive" | "outline" {
  if (status === "succeeded") return "default";
  if (status === "failed" || status === "reconciliation_required") return "destructive";
  if (status === "running" || status === "queued" || status === "quota_reserved") return "secondary";
  return "outline";
}

function QuotaMeter({ quota }: { quota?: AccountQuota }) {
  if (!quota) {
    return <div className="account-quota-card" data-empty="true">
      <div className="account-quota-heading"><strong>额度尚未分配</strong><Badge variant="outline">未分配</Badge></div>
      <p className="muted">该资源当前没有可用额度账户，请联系组织管理员。</p>
    </div>;
  }
  const granted = Number(quota.granted);
  const reserved = Number(quota.reserved);
  const consumed = Number(quota.consumed);
  const available = Number(quota.available);
  const percent = granted > 0 ? Math.min(100, Math.max(0, (reserved + consumed) / granted * 100)) : 0;
  return <div className="account-quota-card">
    <div className="account-quota-heading">
      <div><strong>{resourceName(quota.resource)}</strong><small>{unitName(quota.unit)}</small></div>
      <Badge variant={available > 0 ? "secondary" : "outline"}>{granted > 0 ? "已分配" : "未分配"}</Badge>
    </div>
    <div className="account-quota-balance">
      <strong>{accountNumber(available, 2)}</strong>
      <span>可用</span>
    </div>
    <Progress value={percent} aria-label={resourceName(quota.resource) + "额度使用率"} />
    <div className="account-quota-foot">
      <span>已授予 {accountNumber(granted, 2)}</span>
      <span>已消耗 {accountNumber(consumed, 2)}</span>
      <span>已预留 {accountNumber(reserved, 2)}</span>
    </div>
  </div>;
}

function QuotaGroup({ title, description, resources, accounts }: {
  title: string;
  description: string;
  resources: string[];
  accounts: AccountQuota[];
}) {
  return <section className="account-section">
    <header className="account-section-head"><div><h2>{title}</h2><p>{description}</p></div></header>
    <div className="account-quota-grid">
      {resources.map(resource => <QuotaMeter key={resource} quota={accounts.find(item => item.resource === resource)} />)}
    </div>
  </section>;
}

function LoginPanel({ configMessage, onLogin, busy, error }: {
  configMessage: string;
  onLogin: () => void;
  busy: boolean;
  error: string | null;
}) {
  return <section className="account-login-card settings-card">
    <div className="account-login-mark"><Icon name="route/profile" /></div>
    <Badge variant="outline">CableSimPro ID</Badge>
    <h2>登录你的 CableSimPro 账号</h2>
    <p>登录后同步组织身份、AI 额度、超算额度与云端任务记录。账号由组织身份服务统一管理。</p>
    {error && <p className="account-error" role="alert">{error}</p>}
    <Button variant="primary" onClick={onLogin} disabled={busy}>
      <Icon name="action/external" /> 登录 / 注册
    </Button>
    <small>{configMessage || "使用组织账号安全登录；主程序不会保存你的账号密码。"}</small>
  </section>;
}

export function AccountPage() {
  const auth = useAccountAuth();
  const { theme, navigate } = usePageTheme();
  const queryClient = useQueryClient();
  const [tenantId, setTenantId] = useState<string | null>(() => {
    try { return sessionStorage.getItem("cablesim:account:tenant"); } catch { return null; }
  });
  const [tab, setTab] = useState("overview");
  const [invitationToken, setInvitationToken] = useState("");
  const [loginBusy, setLoginBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const meQuery = useQuery({
    queryKey: ["account-me", auth.accessToken, tenantId],
    enabled: auth.ready && !!auth.accessToken,
    retry: false,
    queryFn: async () => {
      const token = await auth.getAccessToken();
      if (!token) throw new Error("登录状态已过期，请重新登录。");
      if (tenantId) {
        try {
          return await accountApi<AccountMe>("/v1/me", token, tenantId);
        } catch (error) {
          if (!(error instanceof AccountApiError) || error.status !== 403) throw error;
        }
      }
      return accountApi<AccountMe>("/v1/me", token);
    },
  });

  useEffect(() => {
    const organizations = meQuery.data?.organizations || [];
    if (!organizations.length) return;
    const selected = organizations.some(org => org.id === tenantId)
      ? tenantId
      : meQuery.data?.selected_organization || organizations[0].id;
    if (selected && selected !== tenantId) {
      setTenantId(selected);
      try { sessionStorage.setItem("cablesim:account:tenant", selected); } catch { /* session-only preference */ }
    }
  }, [meQuery.data, tenantId]);

  const quotaQuery = useQuery({
    queryKey: ["account-quota", auth.accessToken, tenantId],
    enabled: !!auth.accessToken && !!tenantId,
    retry: false,
    queryFn: async () => {
      const token = await auth.getAccessToken();
      if (!token || !tenantId) throw new Error("登录状态已过期");
      return accountApi<{ tenant_id: string; plan: string; accounts: AccountQuota[] }>("/v1/quota", token, tenantId);
    },
  });
  const tasksQuery = useQuery({
    queryKey: ["account-tasks", auth.accessToken, tenantId],
    enabled: !!auth.accessToken && !!tenantId,
    retry: false,
    queryFn: async () => {
      const token = await auth.getAccessToken();
      if (!token || !tenantId) throw new Error("登录状态已过期");
      return accountApi<{ tasks: AccountTask[] }>("/v1/tasks?limit=6", token, tenantId);
    },
  });
  const hpcQuery = useQuery({
    queryKey: ["account-hpc-status", auth.accessToken, tenantId],
    enabled: !!auth.accessToken && !!tenantId,
    retry: false,
    queryFn: async () => {
      const token = await auth.getAccessToken();
      if (!token || !tenantId) throw new Error("登录状态已过期");
      return accountApi<AccountHpcStatus>("/v1/hpc/status", token, tenantId);
    },
  });

  const invitationMutation = useMutation({
    mutationFn: async () => {
      const token = await auth.getAccessToken();
      if (!token || !tenantId) throw new Error("请先登录并选择组织");
      return accountApi<{ accepted: boolean }>("/v1/invitations/accept", token, tenantId, {
        method: "POST",
        body: JSON.stringify({ token: invitationToken.trim() }),
      });
    },
    onSuccess: async () => {
      setInvitationToken("");
      setLocalError(null);
      await queryClient.invalidateQueries({ queryKey: ["account-me"] });
    },
    onError: error => setLocalError(error instanceof Error ? error.message : "邀请接受失败"),
  });

  const me = meQuery.data;
  const quotas = quotaQuery.data?.accounts || [];
  const organizations = me?.organizations || [];
  const selectedOrganization = organizations.find(org => org.id === tenantId) || organizations[0];
  const aiAccounts = quotas.filter(item => AI_RESOURCES.includes(item.resource));
  const hpcAccounts = quotas.filter(item => HPC_RESOURCES.includes(item.resource));
  const aiRequestsAvailable = aiAccounts.find(item => item.resource === "ai_requests")?.available || "0";
  const hpcAvailable = hpcAccounts.find(item => item.resource === "hpc_core_hours")?.available || "0";
  const hpcState = hpcQuery.data?.status || "unknown";
  const hpcStateLabel = hpcState === "ready" ? "集群已连接"
    : hpcState === "configured" ? "已配置，待连接检查"
    : hpcState === "not_configured" ? "尚未配置集群" : hpcState === "unreachable" ? "集群连接失败" : "状态待确认";

  const switchOrganization = (next: string) => {
    setTenantId(next);
    try { sessionStorage.setItem("cablesim:account:tenant", next); } catch { /* session-only preference */ }
  };

  const openSettings = (section: string) => {
    void navigate({ to: "/settings", search: { theme, section } });
  };

  const login = async () => {
    setLoginBusy(true);
    setLocalError(null);
    try { await auth.login(); }
    catch (error) { setLocalError(error instanceof Error ? error.message : "无法启动登录"); setLoginBusy(false); }
  };

  if (!auth.ready) {
    return <CatalogShell title="我的" status={<Badge variant="outline">正在初始化</Badge>}>
      <div className="account-loading"><span className="loading-spinner" />正在读取账号服务配置…</div>
    </CatalogShell>;
  }

  if (!auth.config?.enabled) {
    return <CatalogShell title="我的" status={<Badge variant="outline">账号服务未配置</Badge>}>
      <div className="account-page">
        <LoginPanel configMessage={auth.config?.message || auth.error || "请在主程序环境配置云端控制面地址和 OIDC 客户端。"} onLogin={() => void login()} busy={loginBusy} error={localError} />
        <section className="settings-card account-config-note">
          <div className="settings-card-head"><strong>需要管理员完成一次部署配置</strong></div>
          <div className="settings-row"><div className="settings-row-label"><span>云端控制面</span><small>CABLESIM_CONTROL_PLANE_URL</small></div><Badge variant="outline">主程序环境变量</Badge></div>
          <div className="settings-row"><div className="settings-row-label"><span>身份提供方</span><small>CABLESIM_OIDC_ISSUER / CLIENT_ID / AUDIENCE</small></div><Badge variant="outline">OIDC / PKCE</Badge></div>
        </section>
      </div>
    </CatalogShell>;
  }

  if (!auth.accessToken) {
    return <CatalogShell title="我的" status={<Badge variant="outline">未登录</Badge>}>
      <div className="account-page">
        <LoginPanel configMessage="支持组织账号登录；首次注册后的组织和额度由服务端按计划自动分配。" onLogin={() => void login()} busy={loginBusy} error={localError || auth.error} />
      </div>
    </CatalogShell>;
  }

  if (meQuery.isPending) {
    return <CatalogShell title="我的" status={<Badge variant="secondary">正在同步</Badge>}>
      <div className="account-loading"><span className="loading-spinner" />正在同步账号、组织和资源额度…</div>
    </CatalogShell>;
  }

  if (meQuery.isError || !me) {
    return <CatalogShell title="我的" status={<Badge variant="destructive">账号读取失败</Badge>}>
      <div className="account-page">
        <section className="settings-card account-error-panel">
          <h2>暂时无法连接云端账号</h2>
          <p>{meQuery.error instanceof Error ? meQuery.error.message : "请检查网络或重新登录。"}</p>
          <div className="account-actions">
            <Button onClick={() => void meQuery.refetch()}>重新读取</Button>
            <Button variant="outline" onClick={() => void auth.logout()}>退出并重新登录</Button>
          </div>
        </section>
      </div>
    </CatalogShell>;
  }

  return <CatalogShell
    title="我的"
    path="账号与资源"
    status={<Badge variant="secondary">已登录</Badge>}
    actions={<>
      <Button variant="outline" onClick={() => openSettings("general")}><Icon name="nav/settings" /> 系统设置</Button>
      <Button variant="ghost" onClick={() => void auth.logout()}><Icon name="action/close" /> 退出登录</Button>
    </>}
  >
    <div className="account-page" data-state={quotaQuery.isError ? "partial" : "ready"}>
      <section className="account-profile">
        <Avatar size="lg" className="account-avatar"><AvatarFallback>{(me.user.display_name || me.user.email || "U").slice(0, 1).toUpperCase()}</AvatarFallback></Avatar>
        <div className="account-profile-copy">
          <h2>{me.user.display_name || "CableSimPro 用户"}</h2>
          <p>{me.user.email}</p>
          <div className="account-profile-meta">
            <Badge variant="outline">{roleName(selectedOrganization?.role || "")}</Badge>
            <Badge variant="secondary">{me.plan || "基础计划"}</Badge>
            <span className="muted">账号 ID · {me.user.id.slice(0, 8)}</span>
          </div>
        </div>
        <div className="account-org-switch">
          <Label htmlFor="account-organization">当前组织</Label>
          <select id="account-organization" value={tenantId || ""} onChange={event => switchOrganization(event.target.value)}>
            {organizations.map(org => <option key={org.id} value={org.id}>{org.name || org.id}</option>)}
          </select>
        </div>
      </section>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList aria-label="账号内容">
          <TabsTrigger value="overview">账号概览</TabsTrigger>
          <TabsTrigger value="ai">AI 额度</TabsTrigger>
          <TabsTrigger value="hpc">超算额度</TabsTrigger>
          <TabsTrigger value="settings">账号设置</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="account-tab-content">
          <div className="account-summary-grid">
            <section className="settings-card account-summary-card">
              <div className="account-summary-icon"><Icon name="agent/agent" /></div>
              <small>AI 可用请求</small>
              <strong>{quotaQuery.isPending ? "…" : accountNumber(aiRequestsAvailable, 0)}</strong>
              <span>AI 请求次数 · Token 另行计量</span>
            </section>
            <section className="settings-card account-summary-card">
              <div className="account-summary-icon"><Icon name="nav/simulation" /></div>
              <small>超算可用核时</small>
              <strong>{quotaQuery.isPending ? "…" : accountNumber(hpcAvailable, 2)}</strong>
              <span>CPU core-hour · 当前组织共享余额</span>
            </section>
            <section className="settings-card account-summary-card">
              <div className="account-summary-icon"><Icon name="run/run" /></div>
              <small>我的任务</small>
              <strong>{tasksQuery.data?.tasks.length ?? "—"}</strong>
              <span>最近任务记录</span>
            </section>
            <section className="settings-card account-summary-card">
              <div className="account-summary-icon"><Icon name="status/info" /></div>
              <small>超算服务</small>
              <strong className="account-summary-status">{hpcStateLabel}</strong>
              <span>由云端调度平台返回实际状态</span>
            </section>
          </div>

          <div className="account-content-grid">
            <section className="settings-card">
              <div className="settings-card-head"><strong>资源额度概览</strong><small>当前组织 · {me.plan || "基础计划"}</small></div>
              <div className="account-inline-quotas">
                {quotas.length ? quotas.slice(0, 6).map(item => <div key={item.resource} className="account-inline-quota">
                  <div><span>{resourceName(item.resource)}</span><strong>{accountNumber(item.available, 2)} <small>{unitName(item.unit)}</small></strong></div>
                  <Progress value={Number(item.granted) > 0 ? Math.min(100, (Number(item.consumed) + Number(item.reserved)) / Number(item.granted) * 100) : 0} />
                </div>) : <p className="muted account-empty">额度账户尚未建立，或当前组织计划未分配资源。</p>}
              </div>
              {quotaQuery.isError && <p className="account-error-inline">{quotaQuery.error instanceof Error ? quotaQuery.error.message : "额度读取失败"}</p>}
            </section>
            <section className="settings-card">
              <div className="settings-card-head"><strong>最近任务</strong><small>只显示当前账号创建的任务</small></div>
              {tasksQuery.data?.tasks.length ? <div className="account-task-list">
                {tasksQuery.data.tasks.slice(0, 5).map(task => <div className="account-task-row" key={task.id}>
                  <div className="account-task-kind"><Icon name={task.kind === "hpc" ? "nav/simulation" : "agent/agent"} /></div>
                  <div className="account-task-copy"><strong>{task.kind === "hpc" ? String(task.request.plugin_id || "超算作业") : "AI 请求"}</strong><small>{formatTime(task.created_at)} · {task.id.slice(0, 8)}</small></div>
                  <Badge variant={taskBadge(task.status)}>{taskState(task.status)}</Badge>
                </div>)}
              </div> : <p className="muted account-empty">{tasksQuery.isPending ? "正在读取任务…" : "还没有任务记录。开始 AI 分析或提交超算作业后会显示在这里。"}</p>}
              {tasksQuery.isError && <p className="account-error-inline">{tasksQuery.error instanceof Error ? tasksQuery.error.message : "任务读取失败"}</p>}
            </section>
          </div>
        </TabsContent>

        <TabsContent value="ai" className="account-tab-content">
          <QuotaGroup title="AI 资源额度" description="AI 请求次数、输入 Token 与输出 Token 分别计量；实际扣费以服务端 Provider usage 账本为准。"
            resources={AI_RESOURCES} accounts={quotas} />
          <section className="account-settings-callout settings-card">
            <div><strong>AI 模型与个人偏好</strong><p>模型连接、默认模型和 Agent 指令仍在本机系统设置中管理；云端额度由组织计划统一分发。</p></div>
            <Button variant="outline" onClick={() => openSettings("ai")}>打开 AI 模型设置 <Icon name="action/arrow-right" /></Button>
          </section>
        </TabsContent>

        <TabsContent value="hpc" className="account-tab-content">
          <div className="account-hpc-status settings-card">
            <div><strong>超算调度状态</strong><p>{hpcStateLabel} · 仅显示真实集群配置状态，不使用模拟队列数据。</p></div>
            <Badge variant={hpcState === "ready" ? "default" : "outline"}>{hpcStateLabel}</Badge>
          </div>
          <QuotaGroup title="超算资源额度" description="CPU 核时、GPU 时和内存时由组织计划分配；目前只有 CPU 核时接入了 Slurm 实际核时结算。"
            resources={HPC_RESOURCES} accounts={quotas} />
          <QuotaGroup title="其他资源额度" description="尚未接入真实计量的资源会保留账户展示，不代表已启用计费。" resources={OTHER_RESOURCES} accounts={quotas} />
          <section className="account-settings-callout settings-card">
            <div><strong>超算连接与计算位置</strong><p>集群凭据、方法执行位置和连接策略由管理员在调度平台配置。</p></div>
            <Button variant="outline" onClick={() => openSettings("compute")}>查看本机计算设置 <Icon name="action/arrow-right" /></Button>
          </section>
        </TabsContent>

        <TabsContent value="settings" className="account-tab-content">
          <section className="settings-card">
            <div className="settings-card-head"><strong>账号资料</strong><small>由组织身份提供方维护</small></div>
            <div className="settings-row"><div className="settings-row-label"><span>显示名称</span><small>修改请前往组织账号资料</small></div><strong>{me.user.display_name || "—"}</strong></div>
            <div className="settings-row"><div className="settings-row-label"><span>登录邮箱</span><small>必须是身份提供方已验证邮箱</small></div><strong>{me.user.email}</strong></div>
            <div className="settings-row"><div className="settings-row-label"><span>组织角色</span><small>权限由组织管理员分配</small></div><strong>{roleName(selectedOrganization?.role || "")}</strong></div>
          </section>
          <section className="settings-card">
            <div className="settings-card-head"><strong>加入已有组织</strong><small>邀请令牌只可使用一次</small></div>
            <form className="account-invitation-form" onSubmit={event => { event.preventDefault(); setLocalError(null); invitationMutation.mutate(); }}>
              <div><Label htmlFor="account-invitation-token">组织邀请令牌</Label><Input id="account-invitation-token" value={invitationToken} onChange={event => setInvitationToken(event.target.value)} minLength={20} maxLength={200} placeholder="粘贴管理员发送的邀请令牌" required /></div>
              <Button type="submit" variant="outline" disabled={invitationMutation.isPending || invitationToken.trim().length < 20}>接受邀请</Button>
            </form>
            {invitationMutation.isSuccess && <p className="account-success-inline">邀请已接受，组织列表正在刷新。</p>}
            {localError && <p className="account-error-inline">{localError}</p>}
          </section>
          <section className="settings-card">
            <div className="settings-card-head"><strong>本机偏好设置</strong><small>只影响当前设备</small></div>
            <div className="settings-row"><div className="settings-row-label"><span>显示与交互</span><small>主题、减少动态、工程单位等</small></div><Button variant="outline" onClick={() => openSettings("general")}>打开常规设置</Button></div>
            <div className="settings-row"><div className="settings-row-label"><span>AI 模型与 Agent</span><small>默认模型、上下文和指令</small></div><Button variant="outline" onClick={() => openSettings("ai")}>打开 AI 设置</Button></div>
            <div className="settings-row"><div className="settings-row-label"><span>计算位置</span><small>本机与超算的执行策略</small></div><Button variant="outline" onClick={() => openSettings("compute")}>打开计算设置</Button></div>
          </section>
          <section className="settings-card account-security-card">
            <div><strong>登录安全</strong><p>当前使用组织 OIDC 登录。访问令牌保存在当前浏览器会话中，不会写入 CableSimPro 工程数据库。</p></div>
            <Button variant="ghost" onClick={() => void auth.logout()}>退出当前账号</Button>
          </section>
        </TabsContent>
      </Tabs>
    </div>
  </CatalogShell>;
}

export function AccountCallbackPage() {
  const auth = useAccountAuth();
  return <CatalogShell title="账号登录" status={<Badge variant="outline">OIDC / PKCE</Badge>}>
    <div className="account-page">
      <section className="account-login-card settings-card">
        <div className="account-login-mark"><Icon name="route/profile" /></div>
        <h2>{auth.callbackError ? "登录未完成" : "正在完成安全登录"}</h2>
        <p>{auth.callbackError || "正在校验登录状态并安全交换访问令牌，请稍候。"}</p>
        {auth.callbackError && <div className="account-actions">
          <Button variant="primary" onClick={() => void auth.login()}>重新登录</Button>
          <Button variant="outline" onClick={() => window.location.assign("/me")}>返回我的</Button>
        </div>}
        {!auth.callbackError && <div className="account-loading"><span className="loading-spinner" />正在验证组织身份…</div>}
      </section>
    </div>
  </CatalogShell>;
}
