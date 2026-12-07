import type { BookSource } from './sources';

export interface CachedPage {
  url: string;
  width: number;
  height: number;
  bytes: number;
  /** 渲染时使用的目标宽度（PDF 重渲染判断） */
  target: number;
}

interface Slot {
  promise: Promise<CachedPage>;
  value?: CachedPage;
  target: number;
}

/** 页面 LRU：按 Blob 字节数限额，固定（可见）页不淘汰 */
export class PageCache {
  private slots = new Map<number, Slot>();
  private bytes = 0;
  pinned = new Set<number>();
  constructor(
    private source: BookSource,
    public limitBytes = 256 * 1024 * 1024,
  ) {}

  peek(i: number): CachedPage | undefined {
    return this.slots.get(i)?.value;
  }

  get(i: number, target = 0): Promise<CachedPage> {
    const s = this.slots.get(i);
    const rerender = this.source.kind === 'pdf' && s?.value && target > s.target * 1.25;
    if (s && !rerender) {
      this.slots.delete(i);
      this.slots.set(i, s);
      return s.promise;
    }
    const slot: Slot = { target, promise: null as unknown as Promise<CachedPage> };
    slot.promise = this.source.loadPage(i, { targetWidth: target }).then(
      (p) => {
        const v: CachedPage = { url: URL.createObjectURL(p.blob), width: p.width, height: p.height, bytes: p.blob.size, target };
        // PDF 高分辨率重渲染：释放旧图
        if (s?.value) {
          this.bytes -= s.value.bytes;
          const old = s.value.url;
          setTimeout(() => URL.revokeObjectURL(old), 2000);
        }
        slot.value = v;
        this.bytes += v.bytes;
        this.evict();
        return v;
      },
      (e) => {
        this.slots.delete(i);
        throw e;
      },
    );
    this.slots.delete(i);
    this.slots.set(i, slot);
    return slot.promise;
  }

  private evict() {
    if (this.bytes <= this.limitBytes) return;
    for (const [i, s] of this.slots) {
      if (this.bytes <= this.limitBytes) break;
      if (this.pinned.has(i) || !s.value) continue;
      this.bytes -= s.value.bytes;
      URL.revokeObjectURL(s.value.url);
      this.slots.delete(i);
    }
  }

  destroy() {
    for (const s of this.slots.values()) if (s.value) URL.revokeObjectURL(s.value.url);
    this.slots.clear();
    this.bytes = 0;
  }
}
