// Local browser verification only. All identity/control traffic is intercepted;
// the network does not receive any real credentials or submit any remote work.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const base = process.env.STUDIO_HPC_TEST_ORIGIN ?? 'http://127.0.0.1:18573';
assert.equal(new URL(base).hostname, '127.0.0.1', 'smoke test must use loopback');
const issuer = base + '/test-identity';
const bearer = 'local-fixture-bearer';
const tenant = 'organization-example';
const body = [{ case_id: 'fixture-only', input: { specimen: 'fictional' } }];
let challenge;
const submitted = [];
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  await context.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== base) return route.abort();
    const json = (value, status = 200) => route.fulfill({ status, json: value });
    const path = url.pathname;
    if (path === '/api/account/config') return json({ enabled: true, issuer, client_id: 'fixture-client', audience: 'fixture-client',
      redirect_uri: base + '/auth/callback', scope: 'openid profile', message: '' });
    if (path === '/test-identity/.well-known/openid-configuration') return json({ issuer,
      authorization_endpoint: issuer + '/authorize', token_endpoint: issuer + '/token' });
    if (path === '/test-identity/authorize') {
      challenge = url.searchParams.get('code_challenge');
      const ret = new URL(base + '/auth/callback');
      ret.searchParams.set('code', 'one-time-fixture');
      ret.searchParams.set('state', url.searchParams.get('state'));
      return route.fulfill({ status: 302, headers: { location: ret.href } });
    }
    if (path === '/test-identity/token') {
      const form = new URLSearchParams(req.postData());
      assert.equal(createHash('sha256').update(form.get('code_verifier')).digest('base64url'), challenge);
      return json({ access_token: bearer, expires_in: 1000, token_type: 'Bearer' });
    }
    if (path.startsWith('/api/account/v1/')) {
      assert.equal(req.headers().authorization, 'Bearer ' + bearer);
      if (path.endsWith('/me')) return json({
        user: { id: 'local-fixture-user', display_name: '本地测试用户', email: 'fixture@example.invalid' },
        organizations: [{ id: tenant, role: 'member', name: '本地测试组织' }], selected_organization: tenant, plan: '本地测试',
      });
      assert.equal(req.headers()['x-tenant-id'], tenant);
      if (path.endsWith('/quota')) return json({ tenant_id: tenant, accounts: [] });
      if (path.endsWith('/hpc/status')) return json({ status: 'configured', connected: false, configured: true });
      if (path.endsWith('/hpc/catalog')) return json({ status: 'ready',
        plugins: [{ plugin_id: 'cablesim.simulation', version: '1.3.0', capabilities: ['iec-thermal-field'] }] });
      if (path.endsWith('/hpc/jobs')) {
        assert.equal(req.method(), 'POST');
        assert.deepEqual(req.postDataJSON(), { plugin_id: 'cablesim.simulation', capability: 'iec-thermal-field', timeout_s: 600, cases: body });
        const requestKey = req.headers()['idempotency-key'];
        assert.match(requestKey, /^[0-9a-f-]{36}$/);
        submitted.push(requestKey);
        if (submitted.length === 1) return route.abort('connectionreset');
        return json({ task_id: 'fixture-job', status: 'succeeded', reservation_core_hours: '0.25' });
      }
      if (path.endsWith('/tasks')) return json({ tasks: submitted.length < 2 ? [] : [{
        id: 'fixture-job', kind: 'hpc', status: 'succeeded', external_id: 'fixture-slurm-id', error_code: null,
        request: { plugin_id: 'cablesim.simulation' },
        created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:01Z',
        result: { run_id: 'fixture-run', request_sha256: 'd'.repeat(64), environment: { remote_execution: { backend: 'slurm' } },
          cases: [{ case_id: 'fixture-only', status: 'succeeded' }] },
      }] });
      return json({ detail: 'Unexpected fixture route' }, 404);
    }
    if (path === '/api/events') return route.fulfill({ contentType: 'text/event-stream', body: '' });
    if (path === '/api/status') return json({ agent: { configured: false } });
    if (path.startsWith('/api/')) return json([]);
    return route.continue();
  });
  const page = await context.newPage();
  await page.goto(base + '/me');
  await page.getByRole('dialog', { name: '我的' }).getByRole('link', { name: '登录', exact: true }).click();
  await page.getByRole('button', { name: '前往云端登录', exact: true }).click();
  await page.getByRole('dialog', { name: '我的' }).getByRole('button', { name: '超算与任务', exact: true }).click();
  await page.getByText('已配置 · 未验证连接', { exact: true }).waitFor();
  await page.getByRole('button', { name: '准备或提交超算作业' }).click();
  const method = { plugin_id: 'cablesim.simulation', capability: 'iec-thermal-field', version: '1.3.0', release_digest: 'fixture-lock' };
  await page.getByLabel('导入工况计划（不提交）').setInputFiles({
    name: 'legacy-fixture.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ integrity: 'verified', snapshot: {
      definition: { method, crosschecks: [], driver: { kind: 'batch' } }, lock: { method }, cases: body,
    }, output: { execution: 'old-result-must-not-be-forwarded' } })),
  });
  await page.getByText(/已载入 1 个旧版快照工况/).waitFor();
  assert.equal(submitted.length, 0);
  await page.getByLabel('超时（秒）').fill('600');
  const draft = page.getByRole('button', { name: '核对提交' });
  await draft.click();
  await page.getByRole('alertdialog').waitFor();
  assert.equal(submitted.length, 0);
  await page.getByRole('button', { name: '返回', exact: true }).click();
  assert.equal(submitted.length, 0);
  await draft.click();
  await page.getByRole('button', { name: '确认提交超算' }).click();
  await page.getByText(/以相同输入重试时沿用原提交标识/).waitFor();
  assert.equal(submitted.length, 1);
  await draft.click();
  await page.getByRole('button', { name: '确认提交超算' }).click();
  await page.getByText(/预留 0.25 核时/).waitFor();
  assert.equal(submitted.length, 2);
  assert.equal(submitted[0], submitted[1]);
  const awaited = page.waitForEvent('download');
  await page.getByRole('button', { name: '下载结果回传 JSON' }).click();
  const download = await awaited;
  assert.equal(download.suggestedFilename(), 'CableStudio-Slurm-fixture-job.json');
  const receipt = JSON.parse(await readFile(await download.path(), 'utf-8'));
  assert.equal(receipt.task_id, 'fixture-job');
  assert.equal(receipt.result.run_id, 'fixture-run');
  if (process.env.STUDIO_HPC_SCREENSHOT) await page.screenshot({ path: process.env.STUDIO_HPC_SCREENSHOT, fullPage: true });
  console.log('Passed: mock OAuth, real control API request shape, explicit confirmation, cancellation before submission, same-key network retry, and Slurm receipt download.');
} finally { await browser.close(); }
