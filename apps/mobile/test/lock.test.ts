import { describe, expect, it } from 'vitest';
import { cooldownMs, createLock, isLockRecord, isValidPattern, normalizePattern, patternKey, verifyLock, visibleScreen } from '../src/lock';

// 测试用低迭代，跑得快
const FAST = 1000;

describe('手势规范化', () => {
  it('滑过中间点时自动补上（0 → 2 等于 0-1-2）', () => {
    expect(normalizePattern([0, 2])).toEqual([0, 1, 2]);
  });

  it('竖向跨两格也补中间点', () => {
    expect(normalizePattern([0, 6])).toEqual([0, 3, 6]);
  });

  it('对角线跨两格补中点', () => {
    expect(normalizePattern([0, 8])).toEqual([0, 4, 8]);
  });

  it('相邻点不补', () => {
    expect(normalizePattern([0, 1, 4])).toEqual([0, 1, 4]);
  });

  it('连续重复点被去掉（手指抖动）', () => {
    expect(normalizePattern([0, 0, 1, 1, 2])).toEqual([0, 1, 2]);
  });

  it('已选过的点不重复加入', () => {
    expect(normalizePattern([0, 1, 0])).toEqual([0, 1]);
  });

  it('越界点被忽略', () => {
    expect(normalizePattern([-1, 9, 0, 1])).toEqual([0, 1]);
  });

  it('key 用短横线连接', () => {
    expect(patternKey([0, 1, 4, 7])).toBe('0-1-4-7');
  });
});

describe('手势长度规则', () => {
  it('至少 4 个点', () => {
    expect(isValidPattern([0, 1, 2])).toBe(false);
    expect(isValidPattern([0, 1, 2, 3])).toBe(true);
    expect(isValidPattern([0, 1, 2, 3, 4, 5, 6, 7, 8])).toBe(true);
  });
});

describe('派生与校验', () => {
  it('同样的手势能通过校验', async () => {
    const rec = await createLock([0, 1, 2, 5], FAST);
    expect(await verifyLock(rec, [0, 1, 2, 5])).toBe(true);
  });

  it('中间点被自动补齐后也能通过（画 0→5，实际存的是 0-2-5...）', async () => {
    const rec = await createLock([0, 2, 5, 8], FAST);
    // 用手指快速滑过 0→2 时通常只上报 0 和 2，这里验证两种输入等价
    expect(await verifyLock(rec, [0, 1, 2, 5, 8])).toBe(true);
  });

  it('不同手势不通过', async () => {
    const rec = await createLock([0, 1, 2, 5], FAST);
    expect(await verifyLock(rec, [0, 1, 2, 6])).toBe(false);
    expect(await verifyLock(rec, [0, 1, 2])).toBe(false);
  });

  it('盐是随机的：同手势两次派生结果不同', async () => {
    const a = await createLock([0, 1, 2, 5], FAST);
    const b = await createLock([0, 1, 2, 5], FAST);
    expect(a.salt).not.toBe(b.salt);
    expect(a.hash).not.toBe(b.hash);
  });

  it('记录里不含明文手势', async () => {
    const rec = await createLock([0, 1, 2, 5], FAST);
    const json = JSON.stringify(rec);
    expect(json).not.toContain('0-1-2-5');
  });
});

describe('记录结构校验', () => {
  it('合法记录通过', async () => {
    expect(isLockRecord(await createLock([0, 1, 2, 5], FAST))).toBe(true);
  });

  it('脏数据被拒绝（避免把自己锁死）', () => {
    for (const bad of [null, undefined, {}, { salt: 'x' }, { salt: 'x', hash: 'y', iterations: 0 }, 'lock']) {
      expect(isLockRecord(bad)).toBe(false);
    }
  });
});

describe('失败惩罚', () => {
  it('前 4 次不用等', () => {
    expect(cooldownMs(0)).toBe(0);
    expect(cooldownMs(4)).toBe(0);
  });

  it('之后翻倍增长', () => {
    expect(cooldownMs(5)).toBe(2000);
    expect(cooldownMs(6)).toBe(4000);
    expect(cooldownMs(7)).toBe(8000);
  });

  it('最多 60 秒，不会涨到不可用', () => {
    expect(cooldownMs(20)).toBe(60_000);
  });
});

describe('锁屏优先级', () => {
  it('正在阅读时退到后台再回来，必须先显示锁屏而不是阅读页', () => {
    expect(visibleScreen(true, true, true)).toBe('lock');
  });

  it('锁屏盖在阅读页上，解锁后还能回到阅读', () => {
    expect(visibleScreen(false, true, true)).toBe('reader');
  });

  it('没开手势密码时不受影响', () => {
    expect(visibleScreen(true, false, true)).toBe('reader');
    expect(visibleScreen(true, false, false)).toBe('shelf');
  });

  it('书架上也一样要解锁', () => {
    expect(visibleScreen(true, true, false)).toBe('lock');
    expect(visibleScreen(false, true, false)).toBe('shelf');
  });
});
