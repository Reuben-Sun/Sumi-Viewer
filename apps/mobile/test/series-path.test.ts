import { describe, expect, it, vi } from 'vitest';

// library.ts 依赖 Capacitor / IndexedDB；seriesPath 是纯函数，这里把依赖桩掉
vi.mock('../src/platform', () => ({ files: {} }));
vi.mock('../src/db', () => ({ idbAll: vi.fn(), idbGet: vi.fn(), idbPut: vi.fn(), idbDelete: vi.fn() }));

const { seriesPath } = await import('../src/library');
const ref = (uri: string, name: string) => ({ ref: { uri, name, size: 0 } });

describe('seriesPath', () => {
  it('从 SAF 文档 URI 还原所在文件夹', () => {
    const uri = 'content://com.android.externalstorage.documents/document/primary%3ADownload%2F%E6%BC%AB%E7%94%BB%2Fa.mcomic';
    expect(seriesPath(ref(uri, 'a.mcomic'))).toBe('Download/漫画/a.mcomic');
  });
  it('同文件夹的两本得到同一个目录', () => {
    const base = 'content://com.android.externalstorage.documents/document/primary%3ADownload%2F';
    const a = seriesPath(ref(base + 'v1.mcomic', '渲染之夜 第1卷.mcomic'));
    const b = seriesPath(ref(base + 'v2.mcomic', '渲染之夜 第2卷.mcomic'));
    expect(a.slice(0, a.lastIndexOf('/'))).toBe(b.slice(0, b.lastIndexOf('/')));
  });
  it('复制进私有目录的 file:// 用其目录', () => {
    expect(seriesPath(ref('file:///data/user/0/com.sumi.viewer/files/books/1a2b-x.mcomic', 'x.mcomic'))).toBe(
      'file:///data/user/0/com.sumi.viewer/files/books/x.mcomic',
    );
  });
  it('MediaStore 这类拿不到目录的 URI：每本自成一组', () => {
    const a = seriesPath(ref('content://media/external/file/1000000018', '第1卷.mcomic'));
    const b = seriesPath(ref('content://media/external/file/1000000019', '第2卷.mcomic'));
    expect(a.slice(0, a.lastIndexOf('/'))).not.toBe(b.slice(0, b.lastIndexOf('/')));
  });
  it('非法 % 编码不抛异常', () => {
    expect(() => seriesPath(ref('content://x/document/%E0%A4%A', 'a.mcomic'))).not.toThrow();
  });
});
