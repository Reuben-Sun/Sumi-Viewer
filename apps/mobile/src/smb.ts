/**
 * SMB 连接配置与 URI 约定。
 *
 * 资料库条目里只存 `smb://host[:port]/share/path`（不含帐号密码），
 * 打开时按 authority 去配置里取凭据 —— 这样把库条目发给别人不会带上密码。
 */
export interface SmbProfile {
  id: string;
  host: string;
  port: number;
  share: string;
  /** 共享内的子目录（浏览时变化） */
  path: string;
  domain: string;
  user: string;
  /** 仅在「记住密码」时保存 */
  pass: string;
  /** 上次访问的路径，下次连上直接进 */
  lastPath?: string;
}

/** 局域网里发现的一台服务器 */
export interface SmbDiscovered {
  /** 显示名（mDNS 服务名或 NetBIOS 名），可能为空 */
  name: string;
  host: string;
  port: number;
  /** mdns / netbios，仅用于显示"怎么找到的" */
  source: string;
}

/** 自动配置探到的第一本书：共享 + 路径 */
export interface SmbFoundBook {
  share: string;
  path: string;
  name: string;
  size: number;
}

export interface SmbEntry {
  name: string;
  dir: boolean;
  size: number;
  mtime: number;
}

export const SMB_SCHEME = 'smb://';

export function isSmbUri(uri: string): boolean {
  return uri.startsWith(SMB_SCHEME);
}

/** 规范化 path：去掉首尾斜杠、合并重复斜杠 */
export function normalizePath(path: string): string {
  return (path ?? '')
    .split('/')
    .filter((s) => s && s !== '.')
    .join('/');
}

/** 上一级目录；已经是根返回空串 */
export function parentPath(path: string): string {
  const p = normalizePath(path);
  const i = p.lastIndexOf('/');
  return i < 0 ? '' : p.slice(0, i);
}

export function joinPath(base: string, name: string): string {
  const b = normalizePath(base);
  return b ? `${b}/${name}` : name;
}

/** authority：host[:port]，IPv6 用方括号 */
export function authority(p: Pick<SmbProfile, 'host' | 'port'>): string {
  const host = p.host.includes(':') && !p.host.startsWith('[') ? `[${p.host}]` : p.host;
  return p.port && p.port !== 445 ? `${host}:${p.port}` : host;
}

/** smb://authority/share/path（各段做 URL 编码，保留 / 分隔） */
export function buildSmbUri(
  p: Pick<SmbProfile, 'host' | 'port' | 'share'>,
  path: string,
): string {
  const segs = normalizePath(path).split('/').filter(Boolean).map(encodeURIComponent);
  const base = `${SMB_SCHEME}${authority(p)}/${encodeURIComponent(p.share.replace(/^\/+/, ''))}`;
  return segs.length ? `${base}/${segs.join('/')}` : base;
}

export function parseSmbUri(uri: string): { authority: string; share: string; path: string } | null {
  if (!isSmbUri(uri)) return null;
  const rest = uri.slice(SMB_SCHEME.length);
  const slash = rest.indexOf('/');
  if (slash < 0) return null;
  const auth = rest.slice(0, slash);
  const parts = rest.slice(slash + 1).split('/').filter(Boolean);
  if (!parts.length) return null;
  const share = safeDecode(parts[0]);
  const path = parts.slice(1).map(safeDecode).join('/');
  return { authority: auth.toLowerCase(), share, path };
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** 按 authority 找配置（端口归一：445 与空等价） */
export function profileForUri(profiles: SmbProfile[], uri: string): SmbProfile | null {
  const parsed = parseSmbUri(uri);
  if (!parsed) return null;
  const want = parsed.authority.replace(/:445$/, '');
  for (const p of profiles) {
    if (authority(p).toLowerCase().replace(/:445$/, '') === want) return p;
  }
  return null;
}

const BOOK_EXT = /\.(mcomic|cbz|zip|pdf|jpe?g|png|webp|avif|gif|bmp)$/i;

export function isBookName(name: string): boolean {
  return BOOK_EXT.test(name) && !name.startsWith('.');
}

/** 目录项 → 可导入的书（保持传入顺序） */
export function pickBooks(entries: SmbEntry[]): SmbEntry[] {
  return entries.filter((e) => !e.dir && isBookName(e.name));
}

export interface SmbCreds {
  domain: string;
  user: string;
  pass: string;
}

/** 把配置拆成「连哪个共享」+「什么凭据」 */
/** 发现结果 → 可读标题：名字有就用名字，没有就用 IP */
export function serverLabel(s: SmbDiscovered): string {
  const n = s.name?.trim();
  const host = s.port === 445 ? s.host : `${s.host}:${s.port}`;
  return n ? `${n}  ${host}` : host;
}

export function credsOf(p: SmbProfile): SmbCreds {
  return { domain: p.domain, user: p.user, pass: p.pass };
}
