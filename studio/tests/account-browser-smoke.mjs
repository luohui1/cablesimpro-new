// Run against a local Studio UI with an isolated Chromium context; all account and OIDC traffic is synthetic.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright';

const base = process.env.STUDIO_ACCOUNT_TEST_ORIGIN ?? 'http://127.0.0.1:18571';
const identity = base + '/test-identity';
const callback = base + '/auth/callback';
const token = 'stub-account-bearer';
const challengeHash = verifier => createHash('sha256').update(verifier).digest('base64url');
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_EXECUTABLE,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-background-networking'],
});

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const registered = new Set();
  const jobKeys = [];
  let enabled = false, quotaFailure = false, challenge, numTokenRequests = 0, rejectState = false;
  const organizations = [{ id: 'one', name: '验证组织 A', role: 'member' }, { id: 'two', name: '验证组织 B', role: 'org_admin' }];
  await context.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== base) { await route.abort(); return; }
    const json = (body, status = 200) => route.fulfill({ json: body, status });
    const path = url.pathname;
    if (path === '/api/account/config') return json({ enabled, issuer: identity, audience: 'cablesim-workbench', client_id: 'cablesim-workbench', redirect_uri: callback, scope: 'openid profile offline_access', message: enabled ? '' : '测试控制面未配置。' });
    if (path === '/test-identity/.well-known/openid-configuration') return json({
      issuer: identity, authorization_endpoint: identity + '/authorize', token_endpoint: identity + '/token',
    });
    if (path === '/test-identity/authorize') {
      assert.equal(url.searchParams.get('redirect_uri'), callback);
      assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
      challenge = url.searchParams.get('code_challenge');
      assert.equal(typeof challenge, 'string');
      assert.equal(challenge.length, 43);
      assert.equal(url.searchParams.has('client_secret'), false);
      const returned = new URL(callback);
      returned.searchParams.set('code', 'test-code-abc');
      returned.searchParams.set('state', rejectState ? 'wrong' : url.searchParams.get('state'));
      return route.fulfill({ status: 302, headers: { location: returned.href } });
    }
    if (path === '/test-identity/token') {
      numTokenRequests++;
      const form = new URLSearchParams(req.postData());
      assert.equal(form.get('code'), 'test-code-abc');
      assert.equal(form.get('client_id'), 'cablesim-workbench');
      assert.equal(challengeHash(form.get('code_verifier')), challenge);
      assert.equal(form.has('client_secret'), false);
      return json({ access_token: token, expires_in: 1000, token_type: 'Bearer' });
    }
    if (path.startsWith('/api/account/v1/')) {
      assert.equal(req.headers().authorization, 'Bearer ' + token);
      const tenant = req.headers()['x-tenant-id'];
      registered.add(path + ':' + (tenant || 'default'));
      if (path === '/api/account/v1/me') return json({
        user: { id: 'person', display_name: '模拟账号（仅测试）', email: 'fixture@example.invalid' },
        organizations, selected_organization: tenant || 'one', plan: '试用计划',
      });
      if (path === '/api/account/v1/quota') return quotaFailure ? json({ error: { message: '暂不能读取组织余额' } }, 503)
        : json({ tenant_id: tenant, plan: '试用计划', accounts: [{
          resource: 'hpc_core_hours', unit: 'core_hour', granted: '100', reserved: '15', consumed: '25', available: tenant === 'two' ? '35' : '60',
        }, {
          resource: 'ai_requests', unit: 'request', granted: '200', reserved: '0', consumed: '52', available: '148',
        }, {
          resource: 'ai_input_tokens', unit: 'token', granted: '200000', reserved: '0', consumed: '64000', available: '136000',
        }, {
          resource: 'storage_gb_days', unit: 'gb_day', granted: '90', reserved: '5', consumed: '12', available: '73',
        }] });
      if (path === '/api/account/v1/tasks') return json({ tasks: [{
        id: 'job-fixture', kind: 'hpc', status: 'running', request: { plugin_id: 'fixture-plugin' }, created_at: '2026-12-01T00:00:00Z',
      }] });
      if (path === '/api/account/v1/hpc/status') return json({ status: 'ready', connected: true, configured: true });
      if (path === '/api/account/v1/hpc/catalog') return json({
        status: 'ready', plugins: [{ plugin_id: 'fixture-plugin', version: '1.0', capabilities: ['fixture-capability'] }],
      });
      if (path === '/api/account/v1/hpc/jobs') {
        assert.equal(req.method(), 'POST');
        assert.equal(tenant, 'two');
        assert.deepEqual(req.postDataJSON(), { plugin_id: 'fixture-plugin', capability: 'fixture-capability',
          cases: [{ case_id: 'mock-case', input: { load: 1 } }], timeout_s: 3600 });
        jobKeys.push(req.headers()['idempotency-key']);
        return json({ task_id: 'mock-job-id', status: 'queued', reservation_core_hours: '0.25' }, 202);
      }
      return json({ detail: 'Fixture route not available' }, 404);
    }
    if (path === '/api/status') return json({ agent: { configured: false } });
    if (path === '/api/events') return route.fulfill({ contentType: 'text/event-stream', body: '' });
    if (path.startsWith('/api/')) return json([]);
    return route.continue();
  });

  const page = await context.newPage();
  page.setDefaultTimeout(14000);
  await page.goto(base + '/library');
  const quick = page.getByRole('button', { name: '我的', exact: true });
  const dialog = page.getByRole('dialog', { name: '我的', exact: true });
  await quick.waitFor();
  if (process.env.STUDIO_ACCOUNT_CLOSED_SCREENSHOT) await page.screenshot({ animations: 'disabled', path: process.env.STUDIO_ACCOUNT_CLOSED_SCREENSHOT });
  await quick.click();
  await page.getByRole('menuitem', { name: '账号', exact: true }).click();
  await dialog.waitFor();
  assert.equal(new URL(page.url()).pathname, '/library');
  await dialog.getByText('测试控制面未配置。', { exact: false }).waitFor();
  if (process.env.STUDIO_ACCOUNT_DISABLED_SCREENSHOT) await page.screenshot({ animations: 'disabled', path: process.env.STUDIO_ACCOUNT_DISABLED_SCREENSHOT });
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await quick.evaluate(el => el === document.activeElement), true);
  await page.goto(base + '/me');
  await page.waitForURL(base + '/library#account');
  await dialog.getByText('测试控制面未配置。', { exact: false }).waitFor();
  assert.equal(await dialog.getByRole('link', { name: '打开账号中心' }).count(), 0);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await page.waitForURL(base + '/library');

  enabled = true; rejectState = true;
  await page.goto(base + '/library');
  await quick.click();
  await page.getByRole('menuitem', { name: '账号', exact: true }).click();
  await dialog.getByRole('link', { name: '登录', exact: true }).click();
  await page.waitForURL(base + '/login');
  const cloudLogin = page.getByRole('button', { name: '前往云端登录', exact: true });
  await cloudLogin.waitFor();
  if (process.env.STUDIO_ACCOUNT_LOGIN_SCREENSHOT) await page.screenshot({ animations: 'disabled', path: process.env.STUDIO_ACCOUNT_LOGIN_SCREENSHOT });
  await cloudLogin.click();
  await page.getByText('登录 state 校验失败，请重新登录', { exact: true }).waitFor();
  assert.equal(new URL(page.url()).search, '');
  assert.equal(numTokenRequests, 0);
  assert.equal(await page.evaluate(() => JSON.stringify(localStorage).includes('test-code-abc')), false);
  await page.getByRole('link', { name: '返回我的' }).click();

  await page.waitForURL(base + '/library#account');
  rejectState = false;
  await dialog.getByRole('link', { name: '登录', exact: true }).click();
  await page.waitForURL(base + '/login');
  await cloudLogin.click();
  await page.waitForURL(base + '/library#account');
  await dialog.getByText('模拟账号（仅测试）', { exact: true }).waitFor();
  await dialog.getByText('fixture-plugin', { exact: false }).waitFor();
  await dialog.getByRole('region', { name: '资源概览' }).getByRole('progressbar').first().waitFor();
  await page.keyboard.press('Escape');
  await page.waitForURL(base + '/library');
  await quick.getByText('模拟账号（仅测试）', { exact: true }).waitFor();
  assert.equal(await quick.locator('[data-slot=avatar-fallback]').textContent(), '模拟');
  await quick.click();
  await page.getByRole('menuitem', { name: '账号', exact: true }).click();
  await dialog.getByRole('region', { name: '资源概览' }).getByRole('progressbar').first().waitFor();
  if (process.env.STUDIO_ACCOUNT_PROFILE_SCREENSHOT) await dialog.screenshot({ animations: 'disabled', path: process.env.STUDIO_ACCOUNT_PROFILE_SCREENSHOT });
  await dialog.getByRole('button', { name: '组织额度', exact: true }).click();
  await dialog.getByRole('region', { name: 'AI 资源', exact: true }).getByText('148', { exact: true }).waitFor();
  await dialog.getByRole('region', { name: '计算与存储资源' }).getByText('60', { exact: true }).waitFor();
  assert.equal(new URL(page.url()).pathname, '/library');
  if (process.env.STUDIO_ACCOUNT_SUMMARY_SCREENSHOT) await dialog.screenshot({ animations: 'disabled', path: process.env.STUDIO_ACCOUNT_SUMMARY_SCREENSHOT });
  await dialog.getByRole('button', { name: '超算与任务', exact: true }).click();
  await dialog.getByText('集群已连接', { exact: true }).waitFor();
  await dialog.getByText('job-fixture', { exact: true }).waitFor();
  assert.equal(new URL(page.url()).pathname, '/library');
  if (process.env.STUDIO_ACCOUNT_SCREENSHOT) await dialog.screenshot({ animations: 'disabled', path: process.env.STUDIO_ACCOUNT_SCREENSHOT });
  assert.equal(numTokenRequests, 1);
  await dialog.getByRole('button', { name: '账号', exact: true }).click();
  await dialog.getByRole('combobox', { name: '当前组织' }).click();
  await page.getByRole('option', { name: '验证组织 B' }).click();
  await dialog.getByText('验证组织 B', { exact: true }).waitFor();
  await dialog.getByRole('button', { name: '超算与任务', exact: true }).click();
  await dialog.getByRole('region', { name: '超算额度', exact: true }).getByText('35', { exact: true }).waitFor();
  await dialog.getByText('job-fixture', { exact: true }).waitFor();
  for (const path of ['me', 'quota', 'tasks', 'hpc/status']) assert(registered.has('/api/account/v1/' + path + ':two'));
  await dialog.getByRole('button', { name: '准备或提交超算作业' }).click();
  await dialog.getByRole('combobox', { name: '已授权插件' }).click();
  await page.getByRole('option', { name: /fixture-plugin/ }).click();
  await page.getByRole('combobox', { name: '远端计算能力' }).click();
  await page.getByRole('option', { name: 'fixture-capability' }).click();
  await page.getByLabel('工况 JSON（高级）').fill('[{"case_id":"mock-case","input":{"load":1}}]');
  await page.getByRole('button', { name: '核对提交' }).click();
  assert.equal(jobKeys.length, 0);
  await page.getByRole('button', { name: '确认提交超算' }).click();
  await page.getByText(/任务 mock-job-id/).waitFor();
  await page.getByRole('button', { name: '核对提交' }).click();
  await page.getByRole('button', { name: '确认提交超算' }).click();
  await page.getByText(/任务 mock-job-id/).waitFor();
  assert.equal(jobKeys.length, 2);
  assert.match(jobKeys[0], /^[0-9a-f-]{36}$/i);
  assert.equal(jobKeys[0], jobKeys[1]);

  quotaFailure = true;
  await page.reload();
  await quick.click();
  await page.getByRole('menuitem', { name: '超算与任务', exact: true }).click();
  await dialog.getByText('额度读取失败', { exact: true }).waitFor();
  assert.equal(await dialog.getByText('0 可用', { exact: true }).count(), 0);
  await dialog.getByRole('button', { name: '账号', exact: true }).click();
  await Promise.all([
    page.waitForEvent('framenavigated', frame => frame === page.mainFrame()),
    dialog.getByRole('button', { name: '退出登录', exact: true }).click(),
  ]);
  await dialog.getByRole('link', { name: '登录', exact: true }).waitFor();
  assert.equal(await page.evaluate(() => sessionStorage.getItem('cable-studio:account:session')), null);
  const mobile = await context.newPage({ viewport: { width: 390, height: 844 } });
  await mobile.setViewportSize({ width: 390, height: 844 });
  await mobile.goto(base + '/library');
  const mobileSidebar = mobile.getByRole('button', { name: '切换工程侧栏', exact: true }).first();
  await mobileSidebar.click();
  const mobileQuick = mobile.getByRole('button', { name: '我的', exact: true });
  await mobileQuick.click();
  await mobile.getByRole('menuitem', { name: '账号', exact: true }).click();
  const mobileDialog = mobile.getByRole('dialog', { name: '我的', exact: true });
  await mobileDialog.waitFor();
  await mobileDialog.getByRole('button', { name: '组织额度', exact: true }).click();
  assert.equal(await mobileDialog.getByRole('button', { name: '组织额度', exact: true }).getAttribute('aria-current'), 'page');
  if (process.env.STUDIO_ACCOUNT_MOBILE_SCREENSHOT) await mobile.screenshot({ animations: 'disabled', path: process.env.STUDIO_ACCOUNT_MOBILE_SCREENSHOT });
  const box = await mobileDialog.boundingBox();
  assert(box && box.x >= 0 && box.x + box.width <= 390);
  await mobile.keyboard.press('Escape');
  await mobileDialog.waitFor({ state: 'hidden' });
  console.log('Studio account browser smoke passed: single desktop/mobile account dialog, legacy link, resource cards, Escape/focus return, disabled bridge, state mismatch, verified PKCE, organization, quotas/HPC/tasks, confirmed idempotent HPC submission, error, logout.');
} finally {
  await browser.close();
}
