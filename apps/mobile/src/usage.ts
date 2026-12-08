import { idbAll, idbClear, idbGet } from './db';

/** 一个 store 的占用 */
export interface StoreUsage {
  count: number;
  bytes: number;
}

export interface Usage {
  /** 资料库里有多少本 */
  books: number;
  /** 条目元数据（标题、进度、书签…） */
  meta: StoreUsage;
  /** 封面缩略图 */
  thumbs: StoreUsage;
  /** Web 回落的文件副本（Android 上没有） */
  files: StoreUsage;
  /** 设置项 */
  kv: StoreUsage;
  /** 拷进应用私有目录的书（原生文件，不在 IndexedDB 里） */
  local: StoreUsage;
  totalBytes: number;
  /** 整个 origin 的用量与配额（浏览器给的话） */
  originUsage?: number;
  quota?: number;
  /** 是否已申请持久化（避免被系统清掉） */
  persisted?: boolean;
}

const encoder = new TextEncoder();

/**
 * 估一条记录占多少字节。
 * Blob/ArrayBuffer 有准确大小；其它按 JSON 序列化后的 UTF-8 长度估——
 * IndexedDB 的实际落盘量会略有出入，对"看看有多大"足够。
 */
export function byteSize(v: unknown): number {
  if (v == null) return 0;
  if (v instanceof Blob) return v.size;
  if (v instanceof ArrayBuffer) return v.byteLength;
  if (ArrayBuffer.isView(v)) return v.byteLength;
  if (typeof v === 'string') return encoder.encode(v).length;
  try {
    const json = JSON.stringify(v);
    return json == null ? 0 : encoder.encode(json).length;
  } catch {
    // 循环引用之类数不出来，别让统计整体失败
    return 0;
  }
}

export function sumBytes(list: number[]): number {
  return list.reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);
}

/** 1024 进制，KB 以上一位小数、GB 两位 */
export function fmtBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  if (n < 1024) return `${Math.round(n)} B`;
  const kb = n / 1024;
  if (kb < 1024) return `${kb.toFixed(kb < 10 ? 1 : 0)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(mb < 10 ? 1 : 0)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

async function storeUsage(store: 'items' | 'thumbs' | 'files' | 'kv'): Promise<StoreUsage> {
  const all = await idbAll<unknown>(store).catch(() => [] as unknown[]);
  return { count: all.length, bytes: sumBytes(all.map(byteSize)) };
}

/** 统计各 store 的占用；任何一项读不出来都不影响其它项 */
export async function measureUsage(native?: { booksBytes: number; booksCount: number }): Promise<Usage> {
  const [meta, thumbs, files, kv, items] = await Promise.all([
    storeUsage('items'),
    storeUsage('thumbs'),
    storeUsage('files'),
    storeUsage('kv'),
    idbAll<{ missing?: boolean }>('items').catch(() => [] as { missing?: boolean }[]),
  ]);
  const usage: Usage = {
    books: items.filter((i) => !i.missing).length,
    meta,
    thumbs,
    files,
    kv,
    local: { count: native?.booksCount ?? 0, bytes: native?.booksBytes ?? 0 },
    totalBytes: meta.bytes + thumbs.bytes + files.bytes + kv.bytes + (native?.booksBytes ?? 0),
  };
  // 浏览器/WebView 的配额信息：拿不到就算了
  try {
    const est = await navigator.storage?.estimate?.();
    if (est) {
      usage.originUsage = est.usage;
      usage.quota = est.quota;
    }
    if (navigator.storage?.persisted) usage.persisted = await navigator.storage.persisted();
  } catch {
    // 忽略
  }
  return usage;
}

/** 清封面缓存（下次浏览时按需重建，不影响进度和书签） */
export async function clearThumbs(): Promise<StoreUsage> {
  const before = await storeUsage('thumbs');
  await idbClear('thumbs');
  return before;
}

/** 申请持久化存储：让系统别在空间紧张时把资料库清掉 */
export async function requestPersist(): Promise<boolean> {
  try {
    if (await navigator.storage?.persisted?.()) return true;
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}

/** 已保存的 SMB 配置条数（设置页里显示用） */
export async function smbProfileCount(): Promise<number> {
  const v = await idbGet<unknown[]>('kv', 'smbProfiles').catch(() => undefined);
  return Array.isArray(v) ? v.length : 0;
}
