#!/usr/bin/env node
/**
 * 真机 WebView 调试：通过 adb 把 WebView 的 devtools 端口转到本机，
 * 用 CDP 在设备页面里执行一段 JS 并打印结果。
 *
 * 前提：debug 包已安装并运行（WebView 调试开关由 Capacitor debug 构建打开）。
 *
 * 用法：
 *   node scripts/android-eval.mjs "document.title"
 *   node scripts/android-eval.mjs --file probe.js       # 从文件读取表达式
 *   node scripts/android-eval.mjs --json "({w: innerWidth})"
 *
 * 可选环境变量：ADB（adb 路径）、CDP_PORT（默认 9222）、SUMI_APP_ID（默认 com.sumi.viewer）
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const APP_ID = process.env.SUMI_APP_ID ?? 'com.sumi.viewer';
const PORT = Number(process.env.CDP_PORT ?? 9222);
const ADB = process.env.ADB ?? defaultAdb();

function defaultAdb() {
  const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT ?? join(homedir(), 'Library/Android/sdk');
  return join(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');
}

const adb = (...args) => execFileSync(ADB, args, { encoding: 'utf8' }).trim();

function pickExpression(argv) {
  const args = argv.slice();
  const asJson = args.includes('--json');
  const fileIdx = args.indexOf('--file');
  if (fileIdx >= 0) return { expr: readFileSync(args[fileIdx + 1], 'utf8'), asJson };
  const rest = args.filter((a) => a !== '--json');
  if (!rest.length) {
    console.error('用法: node scripts/android-eval.mjs "<js 表达式>" | --file <path> [--json]');
    process.exit(2);
  }
  return { expr: rest.join(' '), asJson };
}

const { expr, asJson } = pickExpression(process.argv.slice(2));

const pid = adb('shell', 'pidof', APP_ID);
if (!pid) {
  console.error(`[android-eval] ${APP_ID} 没有在运行`);
  process.exit(1);
}
adb('forward', `tcp:${PORT}`, `localabstract:webview_devtools_remote_${pid}`);

const { chromium } = await import('playwright-core');
const browser = await chromium.connectOverCDP(`http://localhost:${PORT}`);
try {
  const page = browser.contexts()[0]?.pages()[0];
  if (!page) throw new Error('没有找到 WebView 页面');
  const value = await page.evaluate(expr);
  console.log(asJson ? JSON.stringify(value, null, 2) : typeof value === 'string' ? value : JSON.stringify(value, null, 2));
} finally {
  await browser.close();
  adb('forward', '--remove', `tcp:${PORT}`);
}
