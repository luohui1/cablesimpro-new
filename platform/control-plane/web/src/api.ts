import { useAuth } from "./auth";

export type QuotaAccount = { resource: string; unit: string; granted: string; reserved: string; consumed: string; available: string };
export type Overview = { organization: { id: string; name: string; plan: string }; members: number; tasks: number; failed_or_reconcile: number; quota: QuotaAccount[]; integrations: { oidc: string; ai: string; ocr: string; slurm: string }; model_registry: Array<{ id: string; provider: string; enabled: boolean; pricing: string }> };
export type Member = { user_id: string; email: string; display_name: string; role: string; active: boolean; joined_at: string };
export type Task = { id: string; kind: string; status: string; external_id: string | null; error_code: string | null; request: Record<string, unknown>; result: Record<string, unknown>; created_at: string; updated_at: string };
export type HpcCatalog = { status: string; plugins: Array<{ plugin_id: string; version: string; capabilities: string[] }> };
export type Analytics = { days: Array<Record<string, string>>; totals: Array<{ resource: string; event_type: string; amount: string }>; models: Array<{ model: string; requests: number; input_tokens: number; output_tokens: number; usage_unknown: number }> };

let tokenProvider: (() => string | null) | null = null;
let tenantProvider: (() => string | null) | null = null;
export function configureApi(token: () => string | null, tenant: () => string | null) { tokenProvider = token; tenantProvider = tenant; }
export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const token = tokenProvider?.();
  const tenant = tenantProvider?.();
  if (token) headers.set("Authorization", "Bearer " + token);
  if (tenant) headers.set("X-Tenant-ID", tenant);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const response = await fetch("/api" + path, { ...init, headers, cache: "no-store" });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = typeof payload.detail === "string" ? payload.detail : payload.detail?.message || payload.detail?.code || "请求失败";
    throw new Error(String(detail));
  }
  return payload as T;
}
export function useApiConfig() {
  const auth = useAuth();
  return auth;
}