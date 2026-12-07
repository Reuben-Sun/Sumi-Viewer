/**
 * CLI 打包：用 esbuild 的 JS API 而不是命令行。
 *
 * 原来写的是 `esbuild ... --banner:js='#!/usr/bin/env node'`：
 * POSIX shell 会剥掉单引号，但 Windows 的 cmd.exe 不认单引号，
 * banner 里那个空格会把参数劈成两段 —— `--banner:js='#!/usr/bin/env`
 * 和 `node'`，后者被 esbuild 当成第二个入口文件，于是报
 * “Must use "outdir" when there are multiple input files”。
 * 走 API 就没有任何 shell 解析参与，三端行为一致。
 */
import { build } from 'esbuild';

await build({
  entryPoints: ['src/main.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  outfile: 'dist/mcomic.js',
  banner: { js: '#!/usr/bin/env node' },
  logLevel: 'info',
});
