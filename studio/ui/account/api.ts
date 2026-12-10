export type AccountUser = { id: string; email: string; display_name: string };
export type AccountOrganization = { id: string; role: string; name: string };
export type AccountMe = {
  user: AccountUser;
  organizations: AccountOrganization[];
  selected_organization: string;
  plan: string;
};
export type AccountQuota = {
  resource: string;
  unit: string;
  granted: string;
  reserved: string;
  consumed: string;
  available: string;
  version?: number;
};
export type AccountTask = {
  id: string;
  kind: string;
  status: string;
  external_id: string | null;
  error_code: string | null;
  request: Record<string, unknown>;
  result: Record<string, unknown>;
  created_at: string;
  updated_at: string;
};
export type AccountHpcStatus = {
  status: string;
  configured: boolean;
  connected: boolean;
};

export class AccountApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = "AccountApiError";
  }
}

export async function accountApi<T>(
  path: string,
  accessToken: string,
  tenantId?: string | null,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", "Bearer " + accessToken);
  if (tenantId) headers.set("X-Tenant-ID", tenantId);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const response = await fetch("/api/account" + path, {
    ...init,
    headers,
    cache: "no-store",
    redirect: "error",
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = payload?.detail ?? payload?.error;
    const message = typeof detail === "string" ? detail
      : typeof detail?.message === "string" ? detail.message
      : typeof detail?.code === "string" ? detail.code : "账号服务请求失败";
    throw new AccountApiError(response.status, message);
  }
  return payload as T;
}

export function accountNumber(value: string | number | null | undefined, digits = 0): string {
  if (value === null || value === undefined || value === "") return "—";
  const number = Number(value);
  return Number.isFinite(number)
    ? new Intl.NumberFormat("zh-CN", { maximumFractionDigits: digits }).format(number)
    : "—";
}
