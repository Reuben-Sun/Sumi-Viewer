// e2e 小工具：所有等待都必须有上限，卡住就按失败处理，绝不无限等。
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** 给任何 promise 加硬超时；超时抛错（附操作名，便于定位） */
export function withTimeout(p, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`超时 ${ms}ms：${label}`)), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

/** 轮询直到 fn 返回真值；到时间就失败，不会挂住 */
export async function until(fn, { ms = 30000, step = 300, label = '等待条件' } = {}) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await withTimeout(Promise.resolve().then(fn), Math.max(2000, ms), label);
    if (v) return v;
    if (Date.now() > end) throw new Error(`超时 ${ms}ms：${label}`);
    await new Promise((r) => setTimeout(r, step));
  }
}

/** 断言收集器 */
export function makeCheck() {
  const failed = [];
  const check = (cond, msg) => {
    console.log(`${cond ? '✓' : '✗'} ${msg}`);
    if (!cond) failed.push(msg);
  };
  return { check, failed };
}

/** 用 CLI 读 mcomic 信息（异步，别阻塞事件循环） */
export async function mcomicInfo(path) {
  const { stdout } = await run('node', ['packages/cli/dist/mcomic.js', 'info', path], { encoding: 'utf8', timeout: 20000 });
  return stdout;
}

export const field = (text, re) => new RegExp(re).exec(text)?.[1]?.trim() ?? '';

/** 整个脚本的总看门狗：跑太久直接判失败 */
export function watchdog(ms, label = 'e2e') {
  const t = setTimeout(() => {
    console.error(`\n✗ ${label} 总时长超过 ${ms}ms，判失败`);
    process.exit(1);
  }, ms);
  t.unref?.();
  return () => clearTimeout(t);
}
