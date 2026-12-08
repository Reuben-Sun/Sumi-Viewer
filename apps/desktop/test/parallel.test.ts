import { describe, expect, it } from 'vitest';
import { concurrencyCap, initialConcurrency, runAdaptive } from '../src/lib/parallel';

describe('并行度起点', () => {
  it('只有一本就串行', () => {
    expect(initialConcurrency({ cores: 16, count: 1, encoders: 6 })).toBe(1);
    expect(initialConcurrency({ cores: 16, count: 0, encoders: 6 })).toBe(1);
  });

  it('核多就多开，但不超过 4', () => {
    expect(initialConcurrency({ cores: 16, count: 10, encoders: 6 })).toBe(4);
    expect(initialConcurrency({ cores: 4, count: 10, encoders: 2 })).toBe(2);
  });

  it('核少时至少还能并行 1', () => {
    expect(initialConcurrency({ cores: 2, count: 5, encoders: 2 })).toBe(1);
    expect(initialConcurrency({ cores: 1, count: 5, encoders: 1 })).toBe(1);
  });

  it('小文件多时放宽一档（大多是 I/O 等待）', () => {
    const big = initialConcurrency({ cores: 8, count: 10, encoders: 4, bytes: 900 * 1024 ** 2 });
    const small = initialConcurrency({ cores: 8, count: 10, encoders: 4, bytes: 20 * 1024 ** 2 });
    expect(small).toBeGreaterThanOrEqual(big);
  });

  it('不超过待处理数量', () => {
    expect(initialConcurrency({ cores: 32, count: 2, encoders: 6 })).toBe(2);
  });
});

describe('并行度上限', () => {
  it('最多 4，至少 1', () => {
    expect(concurrencyCap(64)).toBe(4);
    expect(concurrencyCap(1)).toBe(1);
    // 0 = 拿不到核数，按 4 核保守估
    expect(concurrencyCap(0)).toBe(2);
  });
});

describe('自适应任务池', () => {
  it('结果按输入顺序返回', async () => {
    const out = await runAdaptive([3, 1, 2], { start: 2, cap: 2, fn: async (n) => n * 10 });
    expect(out).toEqual([30, 10, 20]);
  });

  it('每个任务恰好执行一次', async () => {
    const seen: number[] = [];
    await runAdaptive([1, 2, 3, 4, 5, 6, 7], {
      start: 3,
      cap: 4,
      fn: async (n) => {
        seen.push(n);
        await new Promise((r) => setTimeout(r, 1));
      },
    });
    expect(seen.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it('空输入直接返回', async () => {
    expect(await runAdaptive([], { start: 4, cap: 4, fn: async () => 1 })).toEqual([]);
  });

  it('单个任务失败不影响其它任务', async () => {
    const out = await runAdaptive([1, 2, 3], {
      start: 2,
      cap: 2,
      fn: async (n) => {
        if (n === 2) throw new Error('boom');
        return n;
      },
    });
    expect(out[0]).toBe(1);
    expect(out[1]).toBeUndefined();
    expect(out[2]).toBe(3);
  });

  it('完成任务数只在结束时等于总数，进度回调单调递增', async () => {
    const seen: number[] = [];
    await runAdaptive([1, 2, 3, 4], {
      start: 2,
      cap: 2,
      fn: async () => {
        await new Promise((r) => setTimeout(r, 1));
      },
      onDone: (d) => seen.push(d),
    });
    expect(seen).toEqual([1, 2, 3, 4]);
  });

  it('自适应：一批任务里并行度会被调整但仍有界', async () => {
    const conc: number[] = [];
    await runAdaptive(
      Array.from({ length: 12 }, (_, i) => i),
      {
        start: 2,
        cap: 3,
        adapt: true,
        fn: async () => {
          await new Promise((r) => setTimeout(r, 1));
        },
        onDone: (_d, c) => conc.push(c),
      },
    );
    expect(conc.length).toBe(12);
    expect(Math.min(...conc)).toBeGreaterThanOrEqual(1);
    expect(Math.max(...conc)).toBeLessThanOrEqual(3);
  });

  it('自适应为 1 本时不会超过上限', async () => {
    const conc: number[] = [];
    await runAdaptive(
      [1, 2, 3],
      {
        start: 1,
        cap: 1,
        adapt: true,
        fn: async () => new Promise((r) => setTimeout(r, 1)),
        onDone: (_d, c) => conc.push(c),
      },
    );
    expect(Math.max(...conc)).toBe(1);
  });
});
