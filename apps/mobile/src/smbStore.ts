import { idbGet, idbPut } from './db';
import type { SmbProfile } from './smb';

/**
 * SMB 服务器配置（持久化在 IndexedDB 的 kv 里）。
 *
 * 资料库条目只记 `smb://host/share/path`，打开时按 authority 到这里取凭据；
 * 没勾「记住密码」的配置里 pass 为空，需要在本次会话里重新输入。
 */
const KEY = 'smbProfiles';

let profiles: SmbProfile[] = [];

export const smbProfiles = {
  get(): SmbProfile[] {
    return profiles;
  },

  async load(): Promise<void> {
    // 读失败时不要用空列表覆盖内存里的配置，否则下一次 save 会把用户存的服务器抹掉
    const list = await idbGet<SmbProfile[]>('kv', KEY).catch(() => undefined);
    if (Array.isArray(list)) profiles = list;
  },

  async save(next: SmbProfile[]): Promise<void> {
    profiles = next;
    try {
      await idbPut('kv', KEY, next);
    } catch (e) {
      console.warn('[sumi] 保存 SMB 配置失败', e);
    }
  },

  async add(p: SmbProfile): Promise<void> {
    const next = profiles.filter((x) => x.id !== p.id);
    next.push(p);
    await this.save(next);
  },

  async remove(id: string): Promise<void> {
    await this.save(profiles.filter((p) => p.id !== id));
  },

  async rememberPath(id: string, lastPath: string): Promise<void> {
    const p = profiles.find((x) => x.id === id);
    if (!p || p.lastPath === lastPath) return;
    await this.save(profiles.map((x) => (x.id === id ? { ...x, lastPath } : x)));
  },
};

/** 生成一个稳定 id（同一台服务器同一共享） */
export function profileId(host: string, port: number, share: string): string {
  return `${host.toLowerCase()}:${port}:${share.replace(/^\/+/, '')}`;
}
