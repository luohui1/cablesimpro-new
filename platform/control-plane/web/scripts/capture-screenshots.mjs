import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";

const base = process.env.PREVIEW_BASE_URL || "http://127.0.0.1:4173";
const authority = process.env.VITE_OIDC_AUTHORITY || "https://identity.example.test/";
const clientId = process.env.VITE_OIDC_CLIENT_ID || "cablesim-preview";
const output = new URL("../artifacts/ui-screenshots/", import.meta.url);
await mkdir(output, { recursive: true });

const quota = [
  { resource: "ai_requests", unit: "request", granted: "20000", reserved: "0", consumed: "4821", available: "15179" },
  { resource: "ai_input_tokens", unit: "token", granted: "20000000", reserved: "0", consumed: "3842000", available: "16158000" },
  { resource: "ai_output_tokens", unit: "token", granted: "5000000", reserved: "0", consumed: "1284000", available: "3716000" },
  { resource: "hpc_core_hours", unit: "core_hour", granted: "5000", reserved: "320", consumed: "1420", available: "3260" },
  { resource: "hpc_gpu_hours", unit: "gpu_hour", granted: "800", reserved: "20", consumed: "126", available: "654" },
  { resource: "hpc_memory_gb_hours", unit: "gb_hour", granted: "200000", reserved: "0", consumed: "18500", available: "181500" },
  { resource: "storage_gb_days", unit: "gb_day", granted: "500000", reserved: "0", consumed: "42100", available: "457900" },
];
const overview = {
  organization: { id: "org-preview-001", name: "华东电缆工程研究院", plan: "engineering-pro" },
  members: 18, tasks: 1264, failed_or_reconcile: 2, quota,
  integrations: { oidc: "configured", ai: "configured", slurm: "configured" },
  model_registry: [
    { id: "gpt-engineering-pro", provider: "openai-compatible", enabled: true, pricing: "not_configured" },
    { id: "cablesim-assistant-v2", provider: "openai-compatible", enabled: true, pricing: "not_configured" },
    { id: "deep-analysis-32k", provider: "openai-compatible", enabled: true, pricing: "not_configured" },
  ],
};
const days = Array.from({ length: 18 }, (_, i) => {
  const d = new Date(Date.now() - (17 - i) * 86400000);
  return {
    date: d.toISOString().slice(0, 10),
    ai_input_tokens: String(145000 + ((i * 37191) % 210000)),
    ai_output_tokens: String(45000 + ((i * 17011) % 95000)),
    hpc_core_hours: (22 + ((i * 13) % 65)).toFixed(2),
    ai_requests: String(65 + ((i * 19) % 90)),
  };
});
const analytics = {
  days,
  totals: [
    { resource: "ai_requests", event_type: "settle", amount: "4821" },
    { resource: "ai_input_tokens", event_type: "settle", amount: "3842000" },
    { resource: "ai_output_tokens", event_type: "settle", amount: "1284000" },
    { resource: "hpc_core_hours", event_type: "settle", amount: "1420.50" },
  ],
  models: [
    { model: "gpt-engineering-pro", requests: 782, input_tokens: 1840000, output_tokens: 624000, usage_unknown: 1 },
    { model: "cablesim-assistant-v2", requests: 326, input_tokens: 1180000, output_tokens: 418000, usage_unknown: 0 },
    { model: "deep-analysis-32k", requests: 142, input_tokens: 822000, output_tokens: 242000, usage_unknown: 1 },
  ],
};
const tasks = [
  { id: "a7a4b301-99b0-4c25-8a6f-000000000001", kind: "hpc", status: "running", external_id: "Slurm 804218", error_code: null, request: { plugin_id: "cablesim.thermal", capability: "steady-state-thermal" }, result: {}, created_at: new Date(Date.now()-3*60000).toISOString(), updated_at: new Date().toISOString() },
  { id: "a7a4b301-99b0-4c25-8a6f-000000000002", kind: "ai", status: "succeeded", external_id: "req_9ab231", error_code: null, request: { model: "gpt-engineering-pro" }, result: {}, created_at: new Date(Date.now()-18*60000).toISOString(), updated_at: new Date().toISOString() },
  { id: "a7a4b301-99b0-4c25-8a6f-000000000003", kind: "hpc", status: "queued", external_id: null, error_code: null, request: { plugin_id: "cablesim.electrical", capability: "ampacity-analysis" }, result: {}, created_at: new Date(Date.now()-38*60000).toISOString(), updated_at: new Date().toISOString() },
  { id: "a7a4b301-99b0-4c25-8a6f-000000000004", kind: "hpc", status: "reconciliation_required", external_id: "Slurm 804190", error_code: "REMOTE_DISCONNECTED", request: { plugin_id: "cablesim.thermal", capability: "steady-state-thermal" }, result: {}, created_at: new Date(Date.now()-2*3600000).toISOString(), updated_at: new Date().toISOString() },
  { id: "a7a4b301-99b0-4c25-8a6f-000000000005", kind: "ai", status: "succeeded", external_id: "req_9ab228", error_code: null, request: { model: "cablesim-assistant-v2" }, result: {}, created_at: new Date(Date.now()-4*3600000).toISOString(), updated_at: new Date().toISOString() },
];
const members = [
  { user_id: "user-001", email: "zhang.engineer@example.com", display_name: "张工", role: "org_admin", active: true, joined_at: "2026-10-03T08:00:00Z" },
  { user_id: "user-002", email: "li.thermal@example.com", display_name: "李工", role: "project_admin", active: true, joined_at: "2026-10-09T08:00:00Z" },
  { user_id: "user-003", email: "wang.design@example.com", display_name: "王工", role: "member", active: true, joined_at: "2026-10-12T08:00:00Z" },
  { user_id: "user-004", email: "chen.analysis@example.com", display_name: "陈工", role: "member", active: true, joined_at: "2026-10-15T08:00:00Z" },
  { user_id: "user-005", email: "zhou.admin@example.com", display_name: "周工", role: "member", active: false, joined_at: "2026-09-21T08:00:00Z" },
];
const ledgerEvents = [
  { id: "ledger-1", user_id: "user-001", task_id: tasks[0].id, resource: "hpc_core_hours", type: "reserve", amount: "320", unit: "core_hour", reason: "超算作业预留", created_at: new Date(Date.now()-3*60000).toISOString() },
  { id: "ledger-2", user_id: "user-002", task_id: tasks[1].id, resource: "ai_input_tokens", type: "settle", amount: "24500", unit: "token", reason: "AI Provider usage 结算", created_at: new Date(Date.now()-18*60000).toISOString() },
  { id: "ledger-3", user_id: "user-001", task_id: null, resource: "hpc_core_hours", type: "grant", amount: "5000", unit: "core_hour", reason: "Engineering Pro 套餐初始额度", created_at: "2026-12-01T09:00:00Z" },
];
const auditEvents = [
  { id: "audit-1", actor_id: "user-001", action: "invitation.created", target_type: "invitation", target_id: "invite-008", metadata: { email: "new.engineer@example.com", role: "member" }, created_at: new Date(Date.now()-35*60000).toISOString() },
  { id: "audit-2", actor_id: "user-001", action: "membership.role_changed", target_type: "membership", target_id: "user-003", metadata: { from: "member", to: "project_admin" }, created_at: new Date(Date.now()-2*3600000).toISOString() },
];
const responseFor = (path) => {
  if (path === "/v1/me") return { user: { id: "user-001", email: "admin@example.com", display_name: "工程管理员" }, organizations: [{ id: "org-preview-001", role: "org_admin", name: "华东电缆工程研究院" }], selected_organization: "org-preview-001", plan: "engineering-pro" };
  if (path === "/v1/admin/overview") return overview;
  if (path === "/v1/admin/analytics") return analytics;
  if (path === "/v1/tasks") return { tasks };
  if (path === "/v1/admin/members") return { members };
  if (path === "/v1/hpc/catalog") return { status: "ready", plugins: [
    { plugin_id: "cablesim.thermal", version: "2.4.1", capabilities: ["steady-state-thermal", "transient-thermal"] },
    { plugin_id: "cablesim.electrical", version: "1.8.0", capabilities: ["ampacity-analysis", "voltage-drop"] },
  ] };
  if (path === "/v1/admin/hpc/metrics") return { status: "ready", configured: true, source: "slurm:squeue", queue_depth: 24, pending_jobs: 7, running_jobs: 17, allocated_cpus: 864, average_wait_seconds: 184, pending_wait_samples: 7 };
  if (path.startsWith("/v1/ledger")) return { events: ledgerEvents };
  if (path.startsWith("/v1/admin/audit")) return { events: auditEvents };
  return { detail: "Preview API route not found: " + path };
};

let serverReady = false;
for (let attempt = 0; attempt < 45; attempt++) {
  try {
    const response = await fetch(base);
    if (response.ok) { serverReady = true; break; }
  } catch {}
  await new Promise(resolve => setTimeout(resolve, 1000));
}
if (!serverReady) throw new Error("Vite preview server did not become ready: " + base);

const browser = await chromium.launch({ headless: true, channel: "chrome" });
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1100 }, deviceScaleFactor: 1 });
  await page.addInitScript(({ issuer, client }) => {
    const key = "oidc.user:" + issuer + ":" + client;
    const user = {
      id_token: "preview.id.token",
      session_state: null,
      access_token: "preview-only-access-token",
      refresh_token: "preview-only-refresh-token",
      token_type: "Bearer",
      scope: "openid profile email offline_access",
      profile: { sub: "preview-user-001", email: "admin@example.com", email_verified: true, name: "工程管理员" },
      expires_at: Math.floor(Date.now() / 1000) + 3600,
    };
    sessionStorage.setItem(key, JSON.stringify(user));
  }, { issuer: authority, client: clientId });
  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname.replace(/^\/api/, "");
    const payload = responseFor(path);
    await route.fulfill({ status: payload.detail ? 404 : 200, contentType: "application/json", body: JSON.stringify(payload) });
  });
  await page.goto(base, { waitUntil: "networkidle" });
  await page.getByText("平台运行总览").first().waitFor({ timeout: 20000 });
  await page.waitForTimeout(600);
  await page.screenshot({ path: new URL("01-overview.png", output).pathname, fullPage: true });

  const pages = [
    ["组织与成员", "02-members.png"],
    ["额度与账本", "03-quotas.png"],
    ["任务中心", "04-hpc-tasks.png"],
    ["服务接入", "05-integrations.png"],
    ["审计记录", "06-audit.png"],
  ];
  for (const [label, file] of pages) {
    await page.getByRole("button", { name: label }).click();
    await page.locator("h1").filter({ hasText: label }).waitFor({ timeout: 10000 });
    await page.waitForTimeout(400);
    await page.screenshot({ path: new URL(file, output).pathname, fullPage: true });
  }
  console.log("Captured 6 CableSimPro Control Center screenshots:", output.pathname);
} finally {
  await browser.close();
}
