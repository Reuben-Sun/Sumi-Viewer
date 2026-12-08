import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Windows 上 core.autocrlf 会把 CSS 检出成 CRLF，多行选择器里的 "\n" 会对不上
const css = readFileSync(new URL('../src/reader.css', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

const rule = (sel: string) => {
  const re = new RegExp(`${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`, 's');
  return re.exec(css)?.[1] ?? '';
};

describe('阅读器布局：工具栏不遮挡画面', () => {
  it('顶栏高度由变量决定（宿主可改）', () => {
    expect(rule('.sumi-topbar')).toMatch(/height:\s*var\(--sumi-topbar-h\)/);
    expect(rule('.sumi-topbar')).not.toMatch(/height:\s*\d+px/);
  });

  it('底条高度与安全区由变量决定', () => {
    const b = rule('.sumi-bottombar');
    expect(b).toMatch(/height:\s*var\(--sumi-bottombar-h\)/);
    expect(b).toMatch(/bottom:\s*max\(14px,\s*calc\(var\(--sumi-safe-bottom\)/);
  });

  it('UI 显示时舞台避开顶栏与底条', () => {
    const on = rule('.sumi-reader.ui-on .sumi-stage,\n.sumi-reader.ui-on .sumi-scroll');
    expect(on).toMatch(/top:\s*calc\(var\(--sumi-topbar-h\) \+ var\(--sumi-safe-top\)/);
    expect(on).toMatch(/bottom:\s*calc\(var\(--sumi-bottombar-h\) \+ var\(--sumi-safe-bottom\)/);
  });

  it('UI 隐藏时舞台回到全屏', () => {
    expect(rule('.sumi-stage')).toMatch(/top:\s*0/);
    expect(rule('.sumi-stage')).toMatch(/bottom:\s*0/);
  });
});
