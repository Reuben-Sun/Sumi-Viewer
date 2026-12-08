import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Windows 的 cmd.exe 不认单引号：npm script 里写 `--flag='a b'` 时，
 * 引号会被原样传给子进程，然后按空格劈成两个参数。
 * 曾经因此把 `--banner:js='#!/usr/bin/env node'` 劈成
 * `--banner:js='#!/usr/bin/env` 和 `node'`，esbuild 把后者当成第二个入口文件，
 * CI 在 windows runner 上直接挂掉（本地 macOS/Linux 完全正常，很难在本地发现）。
 *
 * 规则：npm script 里需要带空格的参数，要么用双引号，要么干脆写个 node 脚本
 * 走 API（如 packages/cli/build.mjs），不要用单引号。
 */
// URL.pathname 在 Windows 上是 "/C:/..."（前导斜杠 + 正斜杠），不能直接当路径用
const root = fileURLToPath(new URL('../../../', import.meta.url));

function manifests(): string[] {
  const out = [join(root, 'package.json')];
  for (const group of ['packages', 'apps']) {
    const dir = join(root, group);
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir, { withFileTypes: true })) {
      if (!name.isDirectory()) continue;
      const p = join(dir, name.name, 'package.json');
      if (existsSync(p)) out.push(p);
    }
  }
  return out;
}

describe('npm scripts 的跨平台引号', () => {
  it('能找到各包的 package.json', () => {
    expect(manifests().length).toBeGreaterThan(3);
  });

  it('scripts 里不出现单引号（cmd.exe 不剥离，会切碎参数）', () => {
    const bad: string[] = [];
    for (const file of manifests()) {
      const scripts: Record<string, string> = JSON.parse(readFileSync(file, 'utf8')).scripts ?? {};
      for (const [name, cmd] of Object.entries(scripts)) {
        if (cmd.includes("'")) bad.push(`${file.replace(root, '')} → ${name}: ${cmd}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
