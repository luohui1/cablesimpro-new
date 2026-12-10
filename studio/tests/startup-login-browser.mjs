// Chromium testing against Studio on loopback. This checks the actual first-load sequence, not a mock layout.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const origin = process.env.STUDIO_STARTUP_TEST_ORIGIN ?? 'http://127.0.0.1:18310';
const screen = process.env.STUDIO_STARTUP_SCREENSHOT_DIR;
const b = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-background-networking'] });
try {
  const c = await b.newContext({ viewport: { width: 1440, height: 1000 } });
  await c.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const p = await c.newPage();
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  await p.addInitScript(() => {
    const capture = { sawSplash: false, sawLibrary: false, revealedWithLogin: false, renderedAuthOnly: false, splashMark: null };
    window.startupCapture = capture;
    const observer = new MutationObserver(() => {
      const splash = document.querySelector('#startup-splash');
      if (splash) {
        capture.sawSplash = true;
        capture.splashMark = splash.querySelector('img.mark')?.src ?? capture.splashMark;
      }
      if (document.querySelector('nav[aria-label="工作台导航"]')) capture.sawLibrary = true;
      if (capture.sawSplash && !splash && !capture.revealedWithLogin) {
        capture.revealedWithLogin = Boolean(document.querySelector('#studio-login-heading'));
        capture.renderedAuthOnly = !document.querySelector('nav[aria-label="工作台导航"]') && !document.querySelector('#root').inert;
        observer.disconnect();
      }
    });
    observer.observe(document, { childList: true, subtree: true });
  });
  await p.goto(origin + '/', { waitUntil: 'domcontentloaded' });
  await p.waitForURL(origin + '/login');
  await p.locator('#studio-login-heading').waitFor();
  await p.locator('#startup-splash').waitFor({ state: 'detached' });
  const capture = await p.evaluate(() => window.startupCapture);
  assert.equal(capture.sawSplash, true);
  assert.equal(capture.sawLibrary, false);
  assert.equal(capture.revealedWithLogin, true);
  assert.equal(capture.renderedAuthOnly, true);
  const brand = p.locator('[data-cablesimpro-mark]');
  assert.equal(await brand.count(), 1);
  await brand.evaluate(img => img.decode());
  const brandUrl = await brand.evaluate(img => img.src);
  assert.equal(capture.splashMark, brandUrl);
  assert.equal(await p.locator('link[rel=icon]').evaluate(link => link.href), brandUrl);
  assert.equal(await p.getByRole('button', { name: '前往云端登录' }).evaluate(e => getComputedStyle(e).backgroundColor), 'rgb(0, 100, 188)');
  assert.equal(await p.locator('.studio-login img').count(), 1);
  assert.equal(await p.locator('.studio-login figure').count(), 0);
  assert((await p.getByRole('form', { name: '登录组织账号' }).boundingBox()).width <= 384);
  const local = p.getByRole('link', { name: '进入本机工作台' });
  await local.waitFor();
  if (screen) await p.screenshot({ path: screen + '/Studio-开屏直达登录.png' });
  await local.click();
  await p.waitForURL(origin + '/library');
  const trigger = p.getByRole('button', { name: '我的', exact: true });
  assert.equal(await p.locator('header [data-cablesimpro-mark], [data-sidebar=header] [data-cablesimpro-mark]').first().evaluate(img => img.src), brandUrl);
  assert.equal(await trigger.locator('[data-slot=avatar]').isVisible(), true);
  await trigger.click();
  await p.getByRole('menuitem', { name: '超算与任务', exact: true }).waitFor();
  if (screen) await p.screenshot({ path: screen + '/Studio-左下角头像菜单.png', animations: 'disabled' });
  await p.getByRole('menuitem', { name: '账号', exact: true }).click();
  await p.getByRole('dialog').waitFor();
  if (screen) await p.screenshot({ path: screen + '/Studio-官方账号模板.png', animations: 'disabled' });
  await p.keyboard.press('Escape');
  await p.getByRole('dialog').waitFor({ state: 'hidden' });
  assert.equal(await p.getByRole('button', { name: '我的', exact: true }).evaluate(e => e === document.activeElement), true);

  const mobile = await b.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  await mobile.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const q = await mobile.newPage();
  await q.goto(origin + '/');
  await q.waitForURL(origin + '/login');
  await q.locator('#startup-splash').waitFor({ state: 'detached' });
  assert.equal(await q.getByRole('link',{name:'进入本机工作台'}).isVisible(), true);
  assert.equal(await q.locator('.studio-login img').count(), 1);
  assert.equal(await q.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  if (screen) await q.screenshot({ path: screen + '/Studio-手机开屏登录.png' });
  await q.goto(origin + '/library');
  await q.waitForURL(origin + '/library');
  assert.equal(await q.locator('#studio-login-heading').count(), 0);
  assert.deepEqual(errors, []);
  console.log('Startup splash → full-screen login, no intermediate library, workbench escape, dialog keyboard and mobile reduced motion passed.');
} finally {
  await b.close();
}
