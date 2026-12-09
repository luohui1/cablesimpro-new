// Read the real installed method catalogue through the host and exercise the existing /methods route.
// Also runnable alone: npm run build && node tests/validation-walk.ts [output folder].
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { createApp } from '../host/server.ts';
import { VALIDATION_LEVEL_LABELS } from '../shared/validation-evidence.ts';
import type { ValidationEvidenceIndex } from '../shared/validation-evidence.ts';
import { probe } from './probe.ts';

export async function walkValidation(browser: Browser, base: string, out: string, problems: string[]) {
  const response = await fetch(`${base}/api/validation-evidence`);
  assert.equal(response.status, 200, 'the installed evidence catalogue must be readable');
  const index = await response.json() as ValidationEvidenceIndex;
  assert.equal(index.execution, 'not_run');
  assert.equal(index.approval, 'not_assessed');
  assert.ok(index.counts.capabilities > 0);
  const plugin = index.plugins.find(plugin => plugin.capabilities.some(capability => capability.declared_level === 'interface-tested'
    && capability.references.some(reference => reference.files.some(file => file.status === 'available'))));
  assert.ok(plugin, 'the checked-out repository provides a declared interface-test source to inspect');
  const capability = plugin.capabilities.find(capability => capability.declared_level === 'interface-tested'
    && capability.references.some(reference => reference.files.some(file => file.status === 'available')))!;
  const reference = capability.references.flatMap(reference => reference.files).find(file => file.status === 'available')!;
  const names = index.plugins.flatMap(plugin => plugin.capabilities.map(capability => capability.title));

  for (const [width, height] of [[1366, 768], [1920, 1080]] as const) {
    const page = await browser.newPage({ viewport: { width, height } });
    page.on('pageerror', error => problems.push(`${width} methods page error: ${error.message}`));
    const capture = async (label: string) => {
      await page.evaluate(async () => { await document.fonts.ready; });
      await page.waitForTimeout(250); // Let the existing disclosure transition reach its final layout.
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'methods must not overflow the viewport horizontally');
      const titleLayout = await page.evaluate(titles => {
        const wanted = new Set(titles);
        const displayed = [...document.querySelectorAll('[aria-label="方法与验证依据"] button[aria-expanded] span')]
          .filter((element): element is HTMLElement => element instanceof HTMLElement && wanted.has(element.textContent?.trim() ?? ''));
        return { count: displayed.length, clipped: displayed
          .filter(element => getComputedStyle(element).textOverflow === 'ellipsis' || element.scrollWidth > element.clientWidth + 1 || element.scrollHeight > element.clientHeight + 1)
          .map(element => element.textContent) };
      }, names);
      assert.ok(titleLayout.count > 0, 'method titles are present for the layout check');
      assert.deepEqual(titleLayout.clipped, [], 'method titles must wrap without truncation');
      for (const issue of await page.evaluate(probe)) problems.push(`${width} methods-${label}: ${issue}`);
      await page.screenshot({ path: join(out, `${width}-methods-${label}.png`) });
    };
    try {
      await page.goto(`${base}/methods`);
      await page.getByRole('heading', { name: '方法与验证依据', exact: true }).waitFor();
      await page.getByText(`${index.counts.plugins} 个插件，${index.counts.capabilities} 项能力声明`, { exact: false }).waitFor();
      await capture('catalogue');

      await page.getByRole('combobox', { name: '验证声明级别', exact: true }).click();
      await page.getByRole('option', { name: new RegExp(`^${VALIDATION_LEVEL_LABELS['interface-tested']}`) }).click();
      await page.getByText(`当前显示 ${index.counts.levels['interface-tested']} 项`, { exact: false }).waitFor();
      await page.getByRole('textbox', { name: '搜索方法与依据', exact: true }).fill(plugin.id);
      const count = plugin.capabilities.filter(capability => capability.declared_level === 'interface-tested').length;
      await page.getByText(`当前显示 ${count} 项`, { exact: false }).waitFor();
      await page.getByRole('heading', { name: plugin.name, exact: true }).waitFor();
      await capture('filtered');

      await page.getByRole('button', { name: `${capability.title} ${VALIDATION_LEVEL_LABELS['interface-tested']}`, exact: true }).click();
      await page.getByRole('heading', { name: '适用限制', exact: true }).waitFor();
      await page.getByRole('button', { name: '引用文件与来源摘要', exact: true }).click();
      await page.getByText(`SHA-256：${reference.sha256}`, { exact: true }).waitFor();
      await page.getByRole('button', { name: '插件来源与封签身份', exact: true }).click();
      await page.getByText(plugin.current_manifest_sha256!, { exact: true }).waitFor();
      await page.getByText('本页未执行完整封签校验', { exact: false }).waitFor();
      await capture('sources');
      await page.getByText('本页未执行完整封签校验', { exact: false }).scrollIntoViewIfNeeded();
      await capture('identity');
    } catch (error) {
      await page.screenshot({ path: join(out, `${width}-methods-FAILED.png`) }).catch(() => undefined);
      throw error;
    } finally { await page.close(); }
  }
}

if (import.meta.main) {
  const out = resolve(process.argv[2] ?? join(import.meta.dirname, '..', '..', '.tmp', 'studio-validation-walk'));
  mkdirSync(out, { recursive: true });
  const home = mkdtempSync(join(tmpdir(), 'cable-studio-validation-walk-'));
  const app = createApp({ home, runtime: null });
  let browser: Browser | undefined;
  const problems: string[] = [];
  try {
    await new Promise<void>(done => app.server.listen(0, '127.0.0.1', done));
    const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
    browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || undefined,
      args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
    await walkValidation(browser, base, out, problems);
  } finally {
    await browser?.close();
    await app.close();
    rmSync(home, { recursive: true, force: true });
  }
  assert.deepEqual(problems, []);
  console.log(`method evidence: real API, filtering, source inspection and layout passed at both desktop sizes; screenshots: ${out}`);
}
