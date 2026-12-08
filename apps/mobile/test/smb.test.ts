import { describe, expect, it } from 'vitest';
import {
  authority,
  buildSmbUri,
  credsOf,
  isBookName,
  isSmbUri,
  joinPath,
  normalizePath,
  parentPath,
  parseSmbUri,
  pickBooks,
  profileForUri,
  type SmbProfile,
} from '../src/smb';

const base: SmbProfile = {
  id: 'p1',
  host: '192.168.1.10',
  port: 445,
  share: '漫画',
  path: '',
  domain: '',
  user: 'sumi',
  pass: 'secret',
};

describe('SMB 路径与 URI', () => {
  it('规范化 / 上级 / 拼接', () => {
    expect(normalizePath('//合集//Vol.1/')).toBe('合集/Vol.1');
    expect(normalizePath('')).toBe('');
    expect(parentPath('合集/Vol.1')).toBe('合集');
    expect(parentPath('Vol.1')).toBe('');
    expect(joinPath('合集', 'a.mcomic')).toBe('合集/a.mcomic');
    expect(joinPath('', 'a.mcomic')).toBe('a.mcomic');
  });

  it('authority：445 省略，IPv6 加方括号', () => {
    expect(authority(base)).toBe('192.168.1.10');
    expect(authority({ ...base, port: 1445 })).toBe('192.168.1.10:1445');
    expect(authority({ ...base, host: 'fe80::1', port: 445 })).toBe('[fe80::1]');
  });

  it('URI 里只放位置，不放凭据', () => {
    const uri = buildSmbUri(base, '合集/Vol.1/我的 漫画.mcomic');
    expect(uri).toBe('smb://192.168.1.10/%E6%BC%AB%E7%94%BB/%E5%90%88%E9%9B%86/Vol.1/%E6%88%91%E7%9A%84%20%E6%BC%AB%E7%94%BB.mcomic');
    expect(uri).not.toContain('secret');
    expect(uri).not.toContain('sumi@');
  });

  it('能解析回去（中文 / 空格 往返一致）', () => {
    const parsed = parseSmbUri(buildSmbUri({ ...base, port: 1445 }, '合集/我的 漫画.mcomic'));
    expect(parsed).toEqual({ authority: '192.168.1.10:1445', share: '漫画', path: '合集/我的 漫画.mcomic' });
  });

  it('非法 URI 返回 null', () => {
    for (const bad of ['', 'http://x/y', 'smb://host', 'smb://host/']) expect(parseSmbUri(bad)).toBeNull();
    expect(isSmbUri('smb://a/b')).toBe(true);
    expect(isSmbUri('content://a/b')).toBe(false);
  });

  it('按 authority 找配置（:445 与省略等价，大小写不敏感）', () => {
    const profiles: SmbProfile[] = [base, { ...base, id: 'p2', host: 'NAS.local', port: 1445 }];
    expect(profileForUri(profiles, 'smb://192.168.1.10/%E6%BC%AB%E7%94%BB/a.mcomic')?.id).toBe('p1');
    expect(profileForUri(profiles, 'smb://192.168.1.10:445/%E6%BC%AB%E7%94%BB/a.mcomic')?.id).toBe('p1');
    expect(profileForUri(profiles, 'smb://nas.local:1445/share/a.mcomic')?.id).toBe('p2');
    expect(profileForUri(profiles, 'smb://unknown/%E6%BC%AB%E7%94%BB/a.mcomic')).toBeNull();
  });

  it('认得出哪些是书', () => {
    expect(isBookName('a.mcomic')).toBe(true);
    expect(isBookName('B.CBZ')).toBe(true);
    expect(isBookName('x.pdf')).toBe(true);
    expect(isBookName('.hidden.mcomic')).toBe(false);
    expect(isBookName('readme.txt')).toBe(false);
    const picked = pickBooks([
      { name: '合集', dir: true, size: 0, mtime: 0 },
      { name: 'a.mcomic', dir: false, size: 1, mtime: 0 },
      { name: 'cover.jpg', dir: false, size: 1, mtime: 0 },
      { name: 'n.txt', dir: false, size: 1, mtime: 0 },
    ]);
    expect(picked.map((p) => p.name)).toEqual(['a.mcomic', 'cover.jpg']);
  });

  it('凭据从配置里取，不进 URI', () => {
    expect(credsOf(base)).toEqual({ domain: '', user: 'sumi', pass: 'secret' });
  });
});
