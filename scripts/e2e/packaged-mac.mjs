// 验证打包后的 macOS .app 可启动并打开文件
import { _electron as electron } from 'playwright-core';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeBook } from './fixtures.mjs';
const book = makeBook(join(mkdtempSync(join(tmpdir(), 'sumi-pk-')), '打包验证.mcomic'), 12);
const exe = process.env.SUMI_APP ?? 'apps/desktop/release/mac-arm64/Sumi Viewer.app/Contents/MacOS/Sumi Viewer';
const app = await electron.launch({ executablePath: exe, args: [`--user-data-dir=${mkdtempSync(join(tmpdir(), 'ud-'))}`, book] });
const win = await app.firstWindow();
const errs = [];
win.on('pageerror', (e) => errs.push(e.message));
await win.waitForSelector('.sumi-page:not(.sumi-page-loading)', { timeout: 20000 });
console.log('packaged:', await app.evaluate(({ app }) => app.isPackaged), '| page', await win.locator('.sumi-pageno').innerText());
await win.screenshot({ path: '/tmp/sumi-shots/packaged.png' });
console.log(errs.join('\n') || 'no errors');
await app.close();
