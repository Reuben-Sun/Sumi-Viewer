import { Capacitor, registerPlugin, SystemBars, type PluginListenerHandle } from '@capacitor/core';
import { BlobReader, type RandomAccessReader } from '@sumi/core';
import { idbGet, idbPut, idbDelete } from './db';
import { credsOf, parseSmbUri, profileForUri, type SmbDiscovered, type SmbEntry, type SmbFoundBook, type SmbProfile } from './smb';
import { smbProfiles } from './smbStore';
import { mimeOf } from './location';

/** 书籍文件引用：Android 为 content:// URI（已持久授权）或应用私有文件路径；Web 为 IndexedDB 中的 File */
export interface BookRef {
  uri: string;
  name: string;
  size: number;
}

export interface MobileFiles {
  readonly native: boolean;
  pick(): Promise<BookRef[]>;
  /** 选一个目录并递归扫出里面的书（绕开机型选择器不列未知扩展名的问题） */
  pickFolder(): Promise<BookRef[]>;
  open(ref: BookRef): Promise<RandomAccessReader>;
  release(ref: BookRef): Promise<void>;
  exists(ref: BookRef): Promise<boolean>;
  onOpenFile(cb: (ref: BookRef) => void): Promise<() => void>;
  launchFile(): Promise<BookRef | null>;
  setImmersive(on: boolean): Promise<void>;
  keepScreenOn(on: boolean): Promise<void>;
  /** 音量键翻页开关（仅阅读时占用音量键） */
  setVolumeKeys(on: boolean): Promise<void>;
  /** 阅读亮度：-1 = 跟随系统，0.05~1 = 固定 */
  setBrightness(value: number): Promise<void>;
  onHardwareKey(cb: (k: { key: 'up' | 'down' }) => void): Promise<() => void>;
  /** SMB：列目录（导入时浏览用）；web 回落不支持 */
  smbList(profile: SmbProfile, path: string): Promise<SmbEntry[]>;
  /** SMB：订阅配置变化后供 open() 解析凭据（由 library 在加载后调用） */
  smbSyncProfiles(profiles: SmbProfile[]): void;
  /** SMB：局域网自动发现服务器（mDNS + NetBIOS），返回 主机/端口/名字 */
  smbDiscover(timeoutMs?: number): Promise<SmbDiscovered[]>;
  /** SMB：只给账号密码，自动探出共享与漫画目录 */
  smbAutoConfig(host: string, port: number, domain: string, user: string, pass: string): Promise<SmbFoundBook>;
  /** SMB：把文件拷进应用私有目录，返回本地 file:// 引用（导入用） */
  smbDownload(profile: SmbProfile, path: string, name: string): Promise<BookRef>;
  /** 应用私有目录里拷贝进来的书占多少（IndexedDB 的配额统计看不到这块） */
  localUsage(): Promise<{ booksBytes: number; booksCount: number }>;
  /** 删掉应用目录里已不在书架的拷贝 */
  pruneCopies(keep: string[]): Promise<{ bytes: number; count: number }>;
  /** 系统是否深色（权威来源，WebView 的媒体查询会失真） */
  systemDark(): Promise<boolean>;
  /** 触感反馈（长按等） */
  haptic(kind?: 'light' | 'medium'): Promise<void>;
  /** 开着手势密码时置位：退到后台后任务管理器的缩略图会变空白 */
  setPrivacyLock(on: boolean): Promise<void>;
  /** 调系统分享面板把这个文件发出去 */
  share(ref: BookRef): Promise<void>;
  /** 导出到用户选的文件夹；返回 saved=false 表示用户取消 */
  exportTo(ref: BookRef): Promise<{ saved: boolean; bytes?: number; error?: string }>;
}

// ───────────────────────── Android 原生插件 ─────────────────────────
interface SumiFilesPlugin {
  pick(): Promise<{ files: BookRef[] }>;
  pickFolder(): Promise<{ files: BookRef[] }>;
  open(o: { uri: string }): Promise<{ handle: number; size: number }>;
  read(o: { handle: number; offset: number; length: number }): Promise<{ data: string }>;
  close(o: { handle: number }): Promise<void>;
  release(o: { uri: string }): Promise<void>;
  exists(o: { uri: string }): Promise<{ exists: boolean }>;
  getLaunchFile(): Promise<{ file?: BookRef }>;
  keepScreenOn(o: { on: boolean }): Promise<void>;
  setVolumeKeys(o: { on: boolean }): Promise<void>;
  setBrightness(o: { value: number }): Promise<void>;
  smbList(o: {
    host: string;
    port: number;
    share: string;
    path: string;
    domain: string;
    user: string;
    pass: string;
  }): Promise<{ entries: SmbEntry[] }>;
  smbOpen(o: {
    host: string;
    port: number;
    share: string;
    path: string;
    domain: string;
    user: string;
    pass: string;
  }): Promise<{ handle: number; size: number }>;
  smbDiscover(o: { timeoutMs?: number }): Promise<{ servers: SmbDiscovered[] }>;
  smbAutoConfig(o: {
    host: string;
    port: number;
    domain: string;
    user: string;
    pass: string;
  }): Promise<SmbFoundBook>;
  localUsage(): Promise<{ booksBytes: number; booksCount: number }>;
  pruneCopies(o: { keep: string[] }): Promise<{ bytes: number; count: number }>;
  systemTheme(): Promise<{ dark: boolean }>;
  haptic(o: { kind?: string }): Promise<void>;
  setPrivacyLock(o: { on: boolean }): Promise<{ on: boolean }>;
  share(o: { uri: string; name: string; mime?: string }): Promise<void>;
  exportTo(o: { uri: string; name: string; mime?: string }): Promise<{ saved: boolean; bytes?: number; error?: string }>;
  smbDownload(o: {
    host: string;
    port: number;
    share: string;
    path: string;
    name: string;
    domain: string;
    user: string;
    pass: string;
  }): Promise<{ uri: string; name: string; size: number }>;
  smbStat(o: {
    host: string;
    port: number;
    share: string;
    path: string;
    domain: string;
    user: string;
    pass: string;
  }): Promise<{ exists: boolean; size: number }>;
  addListener(ev: 'openFile', cb: (f: BookRef) => void): Promise<PluginListenerHandle>;
  addListener(ev: 'hardwareKey', cb: (k: { key: 'up' | 'down' }) => void): Promise<PluginListenerHandle>;
}

const SumiFiles = registerPlugin<SumiFilesPlugin>('SumiFiles');

function b64ToBytes(b64: string): Uint8Array {
  const U = Uint8Array as unknown as { fromBase64?: (s: string) => Uint8Array };
  if (U.fromBase64) return U.fromBase64(b64);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * 原生随机读：优先走 WebView 拦截路由 /_sumi/read（二进制，零 base64），
 * 失败回落到插件 read（base64）。
 */
class NativeReader implements RandomAccessReader {
  private fastOk = true;
  constructor(
    private handle: number,
    private len: number,
  ) {}
  async size() {
    return this.len;
  }
  async read(off: number, len: number): Promise<Uint8Array> {
    if (off >= this.len || len <= 0) return new Uint8Array(0);
    len = Math.min(len, this.len - off);
    if (this.fastOk) {
      try {
        const r = await fetch(`/_sumi/read?h=${this.handle}&o=${off}&l=${len}`, { cache: 'no-store' });
        if (r.ok) return new Uint8Array(await r.arrayBuffer());
        this.fastOk = false;
        console.warn(`[sumi] fast read HTTP ${r.status}, falling back to plugin read`);
      } catch (e) {
        this.fastOk = false;
        console.warn('[sumi] fast read unavailable, falling back to plugin read', e);
      }
    }
    // 插件 read 单次上限 8MB，分块
    const out = new Uint8Array(len);
    let done = 0;
    while (done < len) {
      const n = Math.min(8 * 1024 * 1024, len - done);
      const { data } = await SumiFiles.read({ handle: this.handle, offset: off + done, length: n });
      const b = b64ToBytes(data);
      out.set(b, done);
      done += b.length;
      if (b.length === 0) break;
    }
    return done === len ? out : out.subarray(0, done);
  }
  async close() {
    await SumiFiles.close({ handle: this.handle });
  }
}

/** 当前已知的 SMB 配置（由 library 同步进来，open() 靠它取凭据） */
let knownProfiles: SmbProfile[] = [];

const isSmbRef = (ref: BookRef) => ref.uri.startsWith('smb://');

/** smb:// URI + 配置 → 原生调用参数 */
function smbTarget(ref: BookRef): { host: string; port: number; share: string; path: string; domain: string; user: string; pass: string } | null {
  const parsed = parseSmbUri(ref.uri);
  if (!parsed) return null;
  const p = profileForUri(knownProfiles, ref.uri) ?? profileForUri(smbProfiles.get(), ref.uri);
  if (!p) return null;
  return { host: p.host, port: p.port, share: parsed.share, path: parsed.path, ...credsOf(p) };
}

async function openSmb(ref: BookRef): Promise<RandomAccessReader> {
  const target = smbTarget(ref);
  if (!target) throw new Error('找不到该 SMB 服务器的配置，请重新添加');
  const { handle, size } = await SumiFiles.smbOpen(target);
  return new NativeReader(handle, size);
}

const androidFiles: MobileFiles = {
  native: true,
  async pick() {
    return (await SumiFiles.pick()).files;
  },
  async pickFolder() {
    return (await SumiFiles.pickFolder()).files;
  },
  async open(ref) {
    if (isSmbRef(ref)) return openSmb(ref);
    const { handle, size } = await SumiFiles.open({ uri: ref.uri });
    return new NativeReader(handle, size);
  },
  async release(ref) {
    if (isSmbRef(ref)) return; // SMB 没有持久授权要还，句柄在关闭阅读器时已回收
    await SumiFiles.release({ uri: ref.uri });
  },
  async exists(ref) {
    if (isSmbRef(ref)) {
      const t = smbTarget(ref);
      if (!t) return false;
      try {
        await SumiFiles.smbStat(t);
        return true;
      } catch {
        return false;
      }
    }
    return (await SumiFiles.exists({ uri: ref.uri })).exists;
  },
  async onOpenFile(cb) {
    const h = await SumiFiles.addListener('openFile', cb);
    return () => void h.remove();
  },
  async launchFile() {
    return (await SumiFiles.getLaunchFile()).file ?? null;
  },
  async setImmersive(on) {
    try {
      if (on) await SystemBars.hide();
      else await SystemBars.show();
    } catch {
      /* ignore */
    }
  },
  async keepScreenOn(on) {
    await SumiFiles.keepScreenOn({ on }).catch(() => undefined);
  },
  async setVolumeKeys(on) {
    await SumiFiles.setVolumeKeys({ on }).catch(() => undefined);
  },
  async setBrightness(value) {
    await SumiFiles.setBrightness({ value }).catch(() => undefined);
  },
  async smbList(profile, path) {
    const { entries } = await SumiFiles.smbList({
      host: profile.host,
      port: profile.port,
      share: profile.share.replace(/^\/+/, ''),
      path,
      ...credsOf(profile),
    });
    return entries ?? [];
  },
  smbSyncProfiles(next) {
    knownProfiles = next;
  },
  async smbDiscover(timeoutMs = 2600) {
    const { servers } = await SumiFiles.smbDiscover({ timeoutMs });
    return servers ?? [];
  },
  async smbAutoConfig(host, port, domain, user, pass) {
    return SumiFiles.smbAutoConfig({ host, port, domain, user, pass });
  },
  async localUsage() {
    return SumiFiles.localUsage();
  },
  async pruneCopies(keep) {
    return SumiFiles.pruneCopies({ keep });
  },
  async systemDark() {
    return (await SumiFiles.systemTheme()).dark;
  },
  async haptic(kind = 'light') {
    await SumiFiles.haptic({ kind }).catch(() => undefined);
  },
  async setPrivacyLock(on) {
    await SumiFiles.setPrivacyLock({ on }).catch(() => undefined);
  },
  async share(ref) {
    await SumiFiles.share({ uri: ref.uri, name: ref.name, mime: mimeOf(ref.name) });
  },
  async exportTo(ref) {
    return SumiFiles.exportTo({ uri: ref.uri, name: ref.name, mime: mimeOf(ref.name) });
  },
  async smbDownload(profile, path, name) {
    const r = await SumiFiles.smbDownload({
      host: profile.host,
      port: profile.port,
      share: profile.share.replace(/^\/+/, ''),
      path,
      name,
      ...credsOf(profile),
    });
    return { uri: r.uri, name: r.name ?? name, size: r.size ?? 0 };
  },
  async onHardwareKey(cb) {
    const h = await SumiFiles.addListener('hardwareKey', cb);
    return () => void h.remove();
  },
};

// ───────────────────────── 浏览器回落（开发 / 调试） ─────────────────────────
function webPick(directory: boolean): Promise<BookRef[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    if (directory) {
      // Chromium：选整个目录（只取一层，与原生 pickFolder 行为接近）
      input.setAttribute('webkitdirectory', '');
    } else {
      input.accept = '.mcomic,.pdf,.cbz,.zip,image/*,application/pdf';
    }
    input.onchange = async () => {
      const out: BookRef[] = [];
      for (const f of Array.from(input.files ?? [])) {
        if (!f.name || f.name.startsWith('.')) continue;
        if (!/\.(mcomic|cbz|zip|pdf|jpe?g|png|webp|avif|gif|bmp|jfxl|jxl)$/i.test(f.name)) continue;
        const uri = `idb:${crypto.randomUUID()}`;
        await idbPut('files', uri, f);
        out.push({ uri, name: f.name, size: f.size });
      }
      resolve(out);
    };
    input.oncancel = () => resolve([]);
    input.click();
  });
}

const webFiles: MobileFiles = {
  native: false,
  pick: () => webPick(false),
  pickFolder: () => webPick(true),
  async open(ref) {
    const f = await idbGet<File>('files', ref.uri);
    if (!f) throw new Error('文件已不存在');
    return new BlobReader(f);
  },
  async release(ref) {
    await idbDelete('files', ref.uri);
  },
  async exists(ref) {
    return !!(await idbGet('files', ref.uri));
  },
  async onOpenFile() {
    return () => undefined;
  },
  async launchFile() {
    return null;
  },
  async setImmersive(on) {
    try {
      if (on && !document.fullscreenElement) await document.documentElement.requestFullscreen();
      else if (!on && document.fullscreenElement) await document.exitFullscreen();
    } catch {
      /* ignore */
    }
  },
  async keepScreenOn() {},
  async setVolumeKeys() {},
  async setBrightness() {},
  async smbList() {
    throw new Error('浏览器里不支持 SMB，请用 Android 客户端');
  },
  smbSyncProfiles() {},
  async smbDiscover() {
    return [];
  },
  async smbAutoConfig() {
    throw new Error('浏览器里不支持 SMB，请用 Android 客户端');
  },
  async smbDownload() {
    throw new Error('浏览器里不支持 SMB，请用 Android 客户端');
  },
  async localUsage() {
    return { booksBytes: 0, booksCount: 0 };
  },
  async pruneCopies() {
    return { bytes: 0, count: 0 };
  },
  async systemDark() {
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? true;
  },
  async haptic(kind = 'light') {
    try {
      navigator.vibrate?.(kind === 'medium' ? 24 : 12);
    } catch {
      /* 浏览器不支持就算了 */
    }
  },
  async setPrivacyLock() {
    /* 浏览器没有对应能力 */
  },
  async share(ref) {
    throw new Error('浏览器里不支持分享，请用桌面端导出');
  },
  async exportTo(ref) {
    throw new Error('浏览器里不支持导出到文件夹');
  },
  async onHardwareKey() {
    return () => undefined;
  },
};

export const files: MobileFiles = Capacitor.getPlatform() === 'android' ? androidFiles : webFiles;
export const platform = Capacitor.getPlatform();
