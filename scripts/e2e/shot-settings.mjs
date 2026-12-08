import { _electron as electron } from 'playwright-core';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { watchdog } from './harness.mjs';
const ud = mkdtempSync(join(tmpdir(), 'sumi-ud-'));
watchdog(240000, 'shot-settings.mjs');
const app = await electron.launch({ args: ['apps/desktop', `--user-data-dir=${ud}`], cwd: process.cwd() });
const win = await app.firstWindow();
win.setDefaultTimeout(15000);
win.setDefaultTimeout(15000); // 任何操作卡住 15s 即失败，不无限等
win.on('pageerror', (e) => console.log('pageerror', e.message));
await win.waitForSelector('.library', { timeout: 15000 });
await win.click('.toolbar .icon-btn[title="设置"]');
await win.waitForSelector('.dialog', { timeout: 5000 });
await win.waitForTimeout(600);
await win.screenshot({ path: '/tmp/sumi-shots/s1-settings.png' });
console.log(await win.locator('.dialog').innerText());
await app.close();
