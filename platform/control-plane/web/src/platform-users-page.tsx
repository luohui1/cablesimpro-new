import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Eye, EyeOff, KeyRound, MoreHorizontal, Plus, RefreshCw, UserCog, X } from "lucide-react";
import {
  createPlatformUser, resetPlatformUserPassword, setPlatformUserActive, setPlatformUserQuota,
  type PlatformUser, type PlatformUserCreate, type UserQuota,
} from "./api";
import { Badge } from "./components/ui/badge";
import { Button } from "./components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./components/ui/card";
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle,
} from "./components/ui/dialog";
import { Input } from "./components/ui/input";
import { Table, TBody, Td, Th, THead, Tr } from "./components/ui/table";
import { formatDate, formatNumber, formatQuotaUnit } from "./lib/utils";

type DefaultQuota = { resource: string; unit: string; granted: string };
type Props = {
  users?: PlatformUser[];
  defaults?: DefaultQuota[];
  loading: boolean;
  defaultsLoading: boolean;
  error?: string;
  currentUserId: string;
  onRefresh: () => void;
};

const emptyUser: PlatformUserCreate = {
  username: "",
  display_name: "",
  email: "",
  password: "",
  quotas: {},
};

function resourceName(value: string) {
  return ({
    ai_requests: "AI 请求次数",
    ai_input_tokens: "AI 输入 Token",
    ai_output_tokens: "AI 输出 Token",
    hpc_core_hours: "超算 CPU 核时",
    hpc_gpu_hours: "GPU 时",
    hpc_memory_gb_hours: "内存 GB·时",
    storage_gb_days: "存储 GB·天",
  } as Record<string, string>)[value] || value;
}

function makePassword() {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), value => alphabet[value & 63]).join("");
}

function userAdminError(reason: unknown) {
  const message = reason instanceof Error ? reason.message : "";
  if (message.includes("username or email already exists")) return "用户名或邮箱已存在，请检查后重试。";
  if (message.includes("user administration is not configured")) return "身份服务尚未配置，请联系平台管理员。";
  if (message.includes("user-management request failed")) return "身份服务暂时不可用，请稍后重试。";
  if (message.includes("below reserved") || message.includes("reduce granted quota")) return "新额度不能低于已预留和已消耗额度。";
  if (message.includes("Idempotency-Key")) return "额度调整请求标识已被用于其他操作，请重新提交。";
  if (message.includes("cannot disable your own")) return "不能停用当前登录账号。";
  if (message.includes("not found")) return "未找到该用户或工作区，请刷新后重试。";
  if (message.includes("local user provisioning failed")) return "本地账号创建失败，已尝试撤销身份账号，请联系管理员核对。";
  return "操作失败，请检查输入后重试。";
}

function QuotaUsage({ quota, label }: { quota?: UserQuota; label: string }) {
  if (!quota) return <span className="text-muted-foreground">—</span>;
  const granted = Number(quota.granted);
  const consumed = Number(quota.consumed);
  const reserved = Number(quota.reserved);
  const committed = consumed + reserved;
  const percent = granted > 0 ? Math.min(100, committed / granted * 100) : 0;
  return <div className="min-w-32 space-y-1">
    <div className="flex justify-between gap-2 text-xs tabular-nums">
      <span>{formatNumber(consumed, 2)} / {formatNumber(granted, 2)}</span>
      <span className="text-muted-foreground">{formatQuotaUnit(quota.unit)}</span>
    </div>
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={granted || 1}
      aria-valuenow={committed}
      className="h-1.5 overflow-hidden rounded-full bg-muted"
    >
      <div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
    </div>
    {reserved > 0 && <div className="text-[11px] text-muted-foreground">预留 {formatNumber(reserved, 2)}</div>}
  </div>;
}

function CreateUserDialog({ open, onOpenChange, defaults, onCreated }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaults: DefaultQuota[];
  onCreated: (displayName: string) => void;
}) {
  const [form, setForm] = useState<PlatformUserCreate>(emptyUser);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const setDialogOpen = (next: boolean) => {
    if (!next) {
      setForm(emptyUser);
      setShowPassword(false);
      setError("");
    }
    onOpenChange(next);
  };

  useEffect(() => {
    if (!open) return;
    setForm({
      ...emptyUser,
      quotas: Object.fromEntries(defaults.map(quota => [quota.resource, quota.granted])),
    });
    setShowPassword(false);
    setError("");
  }, [open, defaults]);

  const changeQuota = (resource: string, granted: string) => {
    setForm(current => ({ ...current, quotas: { ...current.quotas, [resource]: granted } }));
  };

  return <Dialog open={open} onOpenChange={setDialogOpen}>
    <DialogContent className="max-w-2xl">
      <div className="flex items-start justify-between gap-4">
        <div>
          <DialogTitle className="text-lg font-semibold">新建用户</DialogTitle>
          <DialogDescription className="mt-1 text-sm text-muted-foreground">创建登录账号并分配初始资源。</DialogDescription>
        </div>
        <DialogClose aria-label="关闭" className="rounded-md p-1 text-muted-foreground hover:bg-muted"><X size={18} /></DialogClose>
      </div>
      <form className="mt-5 space-y-4" onSubmit={async event => {
        event.preventDefault();
        setSaving(true);
        setError("");
        const name = form.display_name;
        try {
          await createPlatformUser(form);
          setDialogOpen(false);
          onCreated(name);
        } catch (reason) {
          setError(userAdminError(reason));
          setForm(current => ({ ...current, password: "" }));
        } finally {
          setSaving(false);
        }
      }}>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-sm"><span className="font-medium">用户名</span>
            <Input required minLength={3} maxLength={39} pattern="[A-Za-z0-9][A-Za-z0-9_.-]{2,38}" autoComplete="off" value={form.username}
              onChange={event => setForm(current => ({ ...current, username: event.target.value }))} />
          </label>
          <label className="space-y-1 text-sm"><span className="font-medium">显示名</span>
            <Input required minLength={1} maxLength={160} value={form.display_name}
              onChange={event => setForm(current => ({ ...current, display_name: event.target.value }))} />
          </label>
          <label className="space-y-1 text-sm sm:col-span-2"><span className="font-medium">邮箱</span>
            <Input type="email" required maxLength={320} autoComplete="off" value={form.email}
              onChange={event => setForm(current => ({ ...current, email: event.target.value }))} />
          </label>
          <label className="space-y-1 text-sm sm:col-span-2"><span className="font-medium">初始密码</span>
            <div className="flex gap-2">
              <div className="relative min-w-0 flex-1">
                <Input type={showPassword ? "text" : "password"} required minLength={8} maxLength={128}
                  autoComplete="new-password" className="pr-10" value={form.password}
                  onChange={event => setForm(current => ({ ...current, password: event.target.value }))} />
                <button type="button" aria-label={showPassword ? "隐藏密码" : "显示密码"}
                  className="absolute inset-y-0 right-2 flex items-center text-muted-foreground"
                  onClick={() => setShowPassword(value => !value)}>{showPassword ? <EyeOff size={16} /> : <Eye size={16} />}</button>
              </div>
              <Button type="button" variant="outline" onClick={() => setForm(current => ({ ...current, password: makePassword() }))}>随机生成</Button>
            </div>
          </label>
        </div>
        <section className="space-y-3">
          <div><h3 className="text-sm font-semibold">初始额度</h3><p className="text-xs text-muted-foreground">默认值来自平台套餐，可按需调整。</p></div>
          <div className="grid gap-3 sm:grid-cols-2">
            {defaults.map(quota => <label key={quota.resource} className="space-y-1 text-sm">
              <span className="font-medium">{resourceName(quota.resource)} <span className="text-xs text-muted-foreground">({formatQuotaUnit(quota.unit)})</span></span>
              <Input type="number" min="0" step="any" required value={form.quotas[quota.resource] ?? quota.granted}
                onChange={event => changeQuota(quota.resource, event.target.value)} />
            </label>)}
          </div>
        </section>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex justify-end gap-2 border-t border-border pt-4">
          <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>取消</Button>
          <Button type="submit" disabled={saving || !defaults.length}><Plus />创建用户</Button>
        </div>
      </form>
    </DialogContent>
  </Dialog>;
}

function QuotaDialog({ user, open, onOpenChange, onUpdated }: {
  user: PlatformUser | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUpdated: (message: string) => void;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const mutation = useMutation({
    mutationFn: async () => {
      if (!user) return 0;
      const changed = user.quota.filter(quota => values[quota.resource] !== undefined && values[quota.resource] !== quota.granted);
      for (const quota of changed) {
        await setPlatformUserQuota(user.user_id, {
          resource: quota.resource,
          granted: values[quota.resource],
          reason: "管理员调整额度",
        }, crypto.randomUUID());
      }
      return changed.length;
    },
    onSuccess: count => {
      setError("");
      onOpenChange(false);
      onUpdated(count ? `已更新 ${count} 项资源额度。` : "额度没有变化。");
    },
    onError: reason => {
      setError(userAdminError(reason));
      onUpdated("");
    },
  });

  useEffect(() => {
    if (!open || !user) return;
    setValues(Object.fromEntries(user.quota.map(quota => [quota.resource, quota.granted])));
    setError("");
  }, [open, user]);

  if (!user) return null;
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-w-2xl">
      <div className="flex items-start justify-between gap-4">
        <div><DialogTitle className="text-lg font-semibold">分配资源</DialogTitle>
          <DialogDescription className="mt-1 text-sm text-muted-foreground">{user.display_name} · {user.username || user.email}</DialogDescription></div>
        <DialogClose aria-label="关闭" className="rounded-md p-1 text-muted-foreground hover:bg-muted"><X size={18} /></DialogClose>
      </div>
      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        {user.quota.map(quota => <label key={quota.resource} className="space-y-1 text-sm">
          <span className="font-medium">{resourceName(quota.resource)} <span className="text-xs text-muted-foreground">({formatQuotaUnit(quota.unit)})</span></span>
          <Input type="number" min="0" step="any" value={values[quota.resource] ?? quota.granted}
            onChange={event => setValues(current => ({ ...current, [quota.resource]: event.target.value }))} />
          <span className="block text-xs text-muted-foreground">已授予 {formatNumber(quota.granted, 2)} · 已预留 {formatNumber(quota.reserved, 2)} · 已消耗 {formatNumber(quota.consumed, 2)}</span>
        </label>)}
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}。已提交的资源调整仍会保留，请刷新核对。</p>}
      <div className="mt-5 flex justify-end gap-2 border-t border-border pt-4">
        <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
        <Button disabled={mutation.isPending || !user.quota.some(quota => values[quota.resource] !== undefined && values[quota.resource] !== quota.granted)}
          onClick={() => mutation.mutate()}>保存额度</Button>
      </div>
    </DialogContent>
  </Dialog>;
}

function PasswordDialog({ user, open, onOpenChange, onUpdated }: {
  user: PlatformUser | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUpdated: (message: string) => void;
}) {
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const setDialogOpen = (next: boolean) => {
    if (!next) {
      setPassword("");
      setShowPassword(false);
      setError("");
    }
    onOpenChange(next);
  };

  useEffect(() => {
    if (!open) return;
    setPassword("");
    setShowPassword(false);
    setError("");
  }, [open, user]);

  if (!user) return null;
  return <Dialog open={open} onOpenChange={setDialogOpen}>
    <DialogContent>
      <div className="flex items-start justify-between gap-4">
        <div><DialogTitle className="text-lg font-semibold">重置密码</DialogTitle>
          <DialogDescription className="mt-1 text-sm text-muted-foreground">{user.display_name} · {user.username}</DialogDescription></div>
        <DialogClose aria-label="关闭" className="rounded-md p-1 text-muted-foreground hover:bg-muted"><X size={18} /></DialogClose>
      </div>
      <form className="mt-5 space-y-4" onSubmit={async event => {
        event.preventDefault();
        if (!user) return;
        setSaving(true);
        setError("");
        try {
          await resetPlatformUserPassword(user.user_id, password);
          setDialogOpen(false);
          onUpdated("密码已重置。");
        } catch (reason) {
          setError(userAdminError(reason));
          setPassword("");
        } finally {
          setSaving(false);
        }
      }}>
        <label className="space-y-1 text-sm"><span className="font-medium">新密码</span>
          <div className="relative">
            <Input type={showPassword ? "text" : "password"} required minLength={8} maxLength={128}
              autoComplete="new-password" className="pr-10" value={password} onChange={event => setPassword(event.target.value)} />
            <button type="button" aria-label={showPassword ? "隐藏密码" : "显示密码"}
              className="absolute inset-y-0 right-2 flex items-center text-muted-foreground"
              onClick={() => setShowPassword(value => !value)}>{showPassword ? <EyeOff size={16} /> : <Eye size={16} />}</button>
          </div>
        </label>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex justify-end gap-2 border-t border-border pt-4">
          <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>取消</Button>
          <Button type="submit" disabled={saving}><KeyRound />重置密码</Button>
        </div>
      </form>
    </DialogContent>
  </Dialog>;
}

export function PlatformUsersPage({ users = [], defaults = [], loading, defaultsLoading, error, currentUserId, onRefresh }: Props) {
  const client = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [allocationUser, setAllocationUser] = useState<PlatformUser | null>(null);
  const [passwordUser, setPasswordUser] = useState<PlatformUser | null>(null);
  const [menuUserId, setMenuUserId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");
  const activeMutation = useMutation({
    mutationFn: ({ userId, active }: { userId: string; active: boolean }) => setPlatformUserActive(userId, active),
    onSuccess: (_result, variables) => {
      setActionError("");
      setNotice(variables.active ? "账号已启用。" : "账号已停用。");
      void client.invalidateQueries({ queryKey: ["platform-users"] });
    },
    onError: reason => setActionError(userAdminError(reason)),
  });

  const refresh = () => {
    onRefresh();
    void client.invalidateQueries({ queryKey: ["platform-users"] });
  };
  const quotaUpdated = (message: string) => {
    setNotice(message);
    setActionError("");
    refresh();
  };

  return <div className="space-y-5">
    <Card>
      <CardHeader className="flex-row items-center justify-between gap-3">
        <div><CardTitle>平台账号与资源</CardTitle><CardDescription>账号由管理员创建，每个用户有独立的资源额度。</CardDescription></div>
        <div className="flex shrink-0 gap-2">
          <Button size="sm" variant="outline" onClick={refresh} disabled={loading}><RefreshCw />刷新</Button>
          <Button size="sm" onClick={() => { setNotice(""); setActionError(""); setCreateOpen(true); }}
            disabled={defaultsLoading || defaults.length === 0}><Plus />新建用户</Button>
        </div>
      </CardHeader>
      <CardContent>
        {(notice || actionError || error) && <div className="mb-4 space-y-2">
          {notice && <p role="status" className="text-sm text-emerald-700">{notice}</p>}
          {(actionError || error) && <p role="alert" className="text-sm text-destructive">{actionError || userAdminError(new Error(error || ""))}</p>}
        </div>}
        {loading ? <div className="py-10 text-center text-sm text-muted-foreground">正在读取平台用户…</div> :
          users.length ? <Table>
            <THead><Tr><Th>用户</Th><Th>邮箱</Th><Th>状态</Th><Th>AI 请求 已用 / 额度</Th><Th>CPU 核时</Th><Th>GPU 时</Th><Th>操作</Th></Tr></THead>
            <TBody>{users.map(user => {
              const ai = user.quota.find(quota => quota.resource === "ai_requests");
              const cpu = user.quota.find(quota => quota.resource === "hpc_core_hours");
              const gpu = user.quota.find(quota => quota.resource === "hpc_gpu_hours");
              const selfDisable = user.user_id === currentUserId && user.active;
              return <Tr key={user.user_id}>
                <Td className="max-w-48">
                  <div className="truncate whitespace-nowrap font-medium" title={user.display_name}>{user.display_name}</div>
                  <div className="truncate whitespace-nowrap text-xs text-muted-foreground" title={user.username || undefined}>{user.username || "身份账号未关联"}</div>
                  <div className="whitespace-nowrap text-[11px] text-muted-foreground">{formatDate(user.created_at)}</div>
                </Td>
                <Td className="max-w-40 truncate text-muted-foreground" title={user.email}>{user.email}</Td>
                <Td className="whitespace-nowrap"><Badge className="whitespace-nowrap" variant={user.active ? "success" : "secondary"}>{user.active ? "启用" : "停用"}</Badge></Td>
                <Td><QuotaUsage quota={ai} label="AI 请求额度使用情况" /></Td>
                <Td><QuotaUsage quota={cpu} label="CPU 核时额度使用情况" /></Td>
                <Td><QuotaUsage quota={gpu} label="GPU 时额度使用情况" /></Td>
                <Td className="w-12 whitespace-nowrap"><div className="relative">
                  <Button size="icon" variant="ghost" aria-label={`管理 ${user.display_name}`}
                    aria-expanded={menuUserId === user.user_id} onClick={() => setMenuUserId(current => current === user.user_id ? null : user.user_id)}>
                    <MoreHorizontal />
                  </Button>
                  {menuUserId === user.user_id && <div role="menu" className="absolute right-0 z-10 mt-1 min-w-36 rounded-lg border border-border bg-popover p-1 shadow-lg">
                    <button role="menuitem" className="w-full rounded-md px-3 py-2 text-left text-sm hover:bg-muted"
                      onClick={() => { setAllocationUser(user); setMenuUserId(null); }}>分配资源</button>
                    <button role="menuitem" disabled={!user.username}
                      title={!user.username ? "身份账号尚未关联" : undefined}
                      className="w-full rounded-md px-3 py-2 text-left text-sm hover:bg-muted disabled:opacity-50"
                      onClick={() => { setPasswordUser(user); setMenuUserId(null); }}>重置密码</button>
                    <button role="menuitem" disabled={!user.username || selfDisable || activeMutation.isPending}
                      title={selfDisable ? "不能停用当前账号" : !user.username ? "身份账号尚未关联" : undefined}
                      className="w-full rounded-md px-3 py-2 text-left text-sm hover:bg-muted disabled:opacity-50"
                      onClick={() => { activeMutation.mutate({ userId: user.user_id, active: !user.active }); setMenuUserId(null); }}>
                      {user.active ? "停用账号" : "启用账号"}
                    </button>
                  </div>}
                </div></Td>
              </Tr>;
            })}</TBody>
          </Table> : <div className="py-6"><UserCog className="mx-auto mb-2 size-8 text-muted-foreground/60" /><p className="text-center text-sm font-medium">暂无平台用户</p><p className="mt-1 text-center text-xs text-muted-foreground">新建用户后会在这里显示身份和资源额度。</p></div>}
      </CardContent>
    </Card>
    <CreateUserDialog open={createOpen} onOpenChange={setCreateOpen} defaults={defaults}
      onCreated={name => { setNotice(`${name} 已创建。`); setActionError(""); refresh(); }} />
    <QuotaDialog user={allocationUser} open={!!allocationUser}
      onOpenChange={open => { if (!open) setAllocationUser(null); }}
      onUpdated={quotaUpdated} />
    <PasswordDialog user={passwordUser} open={!!passwordUser}
      onOpenChange={open => { if (!open) setPasswordUser(null); }}
      onUpdated={quotaUpdated} />
  </div>;
}
