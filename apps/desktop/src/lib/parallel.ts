/**
 * 批量转换的并行度控制。
 *
 * 一次转换 = 解压/解码 + 编码 + 写盘。编码本身已经由 worker 池摊满 CPU，
 * 所以再开很多本并行不会更快，反而抢内存和磁盘；但串行又会把 I/O 等待浪费掉。
 * 这里的做法是：给一个保守起点，跑起来后按单本耗时自适应加减。
 */

export interface PlanInput {
  /** 逻辑核心数（navigator.hardwareConcurrency） */
  cores: number;
  /** 这次要转几本 */
  count: number;
  /** 编码 worker 池大小 */
  encoders: number;
  /** 待转文件总大小（字节），用于判断是不是大文件 */
  bytes?: number;
}

/**
 * 起点：编码已经吃满 CPU，所以本数并行保持在"留一半核给编码与系统"的程度。
 * 小文件多时（总字节数少）可以多开几本，反正是 I/O 等待。
 */
export function initialConcurrency({ cores, count, encoders, bytes }: PlanInput): number {
  if (count <= 1) return 1;
  const hw = Math.max(1, cores || 4);
  // 编码占掉 encoders 个核，剩下的留给"每本自己的解压/写盘"
  const spare = Math.max(1, hw - Math.max(1, encoders));
  const perBook = bytes !== undefined && count > 0 && bytes / count < 8 * 1024 ** 2 ? 2 : 1;
  return Math.max(1, Math.min(count, Math.round(spare * perBook), 4));
}

export interface AdaptInput {
  /** 当前并行度 */
  current: number;
  /** 上限（一般来自 initialConcurrency 上下浮动后的硬顶） */
  cap: number;
  /** 刚完成那本的耗时（毫秒） */
  lastMs: number;
  /** 之前各本的平均耗时；样本不足时为 0 */
  avgMs: number;
  /** 队列里还剩几本 */
  remaining: number;
}

/**
 * 一次调整：刚完成的一本明显比平均慢 → 说明并行让它们互相拖累，减一；
 * 明显更快 → 还能再挤一点。只看相对值，不依赖绝对速度（机器差异太大）。
 */
export function adaptConcurrency({ current, cap, lastMs, avgMs, remaining }: AdaptInput): number {
  if (remaining <= 0) return current;
  if (avgMs <= 0 || lastMs <= 0) return current;
  const ratio = lastMs / avgMs;
  if (ratio > 1.45 && current > 1) return current - 1;
  if (ratio < 0.8 && current < cap) return current + 1;
  return current;
}

/** 建议的硬顶：不会超过核数一半，最多 4 本 */
export function concurrencyCap(cores: number): number {
  return Math.max(1, Math.min(4, Math.ceil(Math.max(1, cores || 4) / 2)));
}

/**
 * 可变并行度的任务池：并行度在运行中调整，变小时不打断正在跑的，只不再补新的。
 * 返回结果按输入顺序。
 */
export async function runAdaptive<T, R>(
  items: T[],
  opts: {
    start: number;
    cap: number;
    /** ≤0 表示不调整 */
    adapt?: boolean;
    fn: (item: T, index: number) => Promise<R>;
    onDone?: (done: number, concurrency: number) => void;
    now?: () => number;
  },
): Promise<R[]> {
  const out = new Array<R>(items.length);
  if (!items.length) return out;
  const now = opts.now ?? (() => Date.now());
  let next = 0;
  let done = 0;
  let concurrency = Math.max(1, Math.min(opts.start, items.length));
  let running = 0;
  const durations: number[] = [];

  await new Promise<void>((resolve) => {
    const finish = () => {
      if (done === items.length) resolve();
    };

    const launch = (): void => {
      while (running < concurrency && next < items.length) {
        const i = next++;
        running++;
        const t0 = now();
        void opts
          .fn(items[i], i)
          .then(
            (r) => {
              out[i] = r;
            },
            // 失败占位：调用方自己判断 undefined
            () => undefined as unknown as R,
          )
          .then(() => {
            const ms = now() - t0;
            running--;
            done++;
            durations.push(ms);
            if (opts.adapt && durations.length > 1) {
              const prev = durations.slice(0, -1);
              const avg = prev.reduce((a, b) => a + b, 0) / prev.length;
              concurrency = adaptConcurrency({
                current: concurrency,
                cap: Math.min(opts.cap, items.length),
                lastMs: ms,
                avgMs: avg,
                remaining: items.length - next,
              });
            }
            opts.onDone?.(done, concurrency);
            if (next >= items.length && running === 0) {
              finish();
              return;
            }
            launch();
          });
      }
      if (next >= items.length && running === 0) finish();
    };

    launch();
  });
  return out;
}
