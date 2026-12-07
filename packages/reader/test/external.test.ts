import { describe, expect, it, vi } from 'vitest';
import { externalNav, setExternalNav } from '../src/external';

describe('外部翻页通道（音量键 / 遥控器）', () => {
  it('没有宿主注册时不抛错', () => {
    setExternalNav(null);
    expect(() => externalNav(1)).not.toThrow();
  });

  it('注册后原样转发增量', () => {
    const h = vi.fn();
    setExternalNav(h);
    externalNav(-1);
    externalNav(1);
    expect(h.mock.calls).toEqual([[-1], [1]]);
    setExternalNav(null);
  });

  it('注销后不再转发', () => {
    const h = vi.fn();
    setExternalNav(h);
    setExternalNav(null);
    externalNav(1);
    expect(h).not.toHaveBeenCalled();
  });
});
