import { describe, expect, it } from 'vitest';
import { mimeOf, placeOf } from '../src/location';

describe('placeOf', () => {
  it('SMB 拷贝进私有目录的副本 → 应用内部', () => {
    const p = placeOf({ uri: 'file:///data/user/0/com.sumi.viewer/files/books/[Gray] Cantarella-1.mcomic', name: 'x.mcomic' });
    expect(p.kind).toBe('app');
    expect(p.dir).toBe('files/books');
    expect(p.name).toBe('[Gray] Cantarella-1.mcomic');
    expect(p.hint).toContain('删除手机上的原文件不影响');
  });

  it('私有目录里的其他文件也认得出来', () => {
    const p = placeOf({ uri: 'file:///data/user/0/com.sumi.viewer/files/tmp/a%20b.pdf', name: 'a b.pdf' });
    expect(p.kind).toBe('app');
    expect(p.dir).toBe('files/tmp');
    expect(p.name).toBe('a b.pdf');
  });

  it('系统选择器选的文件夹里的书 → 手机存储 + 目录路径（真实 URI 形态）', () => {
    const uri =
      'content://com.android.externalstorage.documents/tree/primary%3ADownload%2FSumiBooks/document/primary%3ADownload%2FSumiBooks%2F%5BWaribashi%5D%20Night.mcomic';
    const p = placeOf({ uri, name: 'Night.mcomic' });
    expect(p.kind).toBe('device');
    expect(p.label).toBe('手机存储');
    expect(p.dir).toBe('内部存储/Download/SumiBooks');
    expect(p.name).toBe('[Waribashi] Night.mcomic');
    expect(p.hint).toContain('没有拷贝');
  });

  it('SD 卡卷标也能读出来', () => {
    const p = placeOf({ uri: 'content://com.android.externalstorage.documents/document/1A2B-3C4D%3AManga%2Fb.mcomic', name: 'b.mcomic' });
    expect(p.dir).toBe('存储卡 1A2B-3C4D/Manga');
    expect(p.name).toBe('b.mcomic');
  });

  it('SMB 直连 → 网络位置，带主机名和目录', () => {
    const p = placeOf({ uri: 'smb://192.168.31.63/Shared/comics/%E6%97%A5%E6%9C%AC/a.mcomic', name: 'a.mcomic' });
    expect(p.kind).toBe('network');
    expect(p.label).toBe('网络位置 SMB · 192.168.31.63');
    expect(p.dir).toBe('Shared/comics/日本');
    expect(p.name).toBe('a.mcomic');
  });

  it('其他应用提供 → 标出 authority', () => {
    const p = placeOf({ uri: 'content://com.tencent.mtt.fileprovider/download/1.pdf', name: '1.pdf' });
    expect(p.kind).toBe('other');
    expect(p.label).toContain('com.tencent.mtt.fileprovider');
  });
});

describe('mimeOf', () => {
  it('按扩展名给 MIME', () => {
    expect(mimeOf('a.mcomic')).toBe('application/x-mcomic');
    expect(mimeOf('B.PDF')).toBe('application/pdf');
    expect(mimeOf('c.cbz')).toBe('application/vnd.comicbook+zip');
    expect(mimeOf('d.webp')).toBe('image/webp');
    expect(mimeOf('e')).toBe('application/octet-stream');
  });
});
