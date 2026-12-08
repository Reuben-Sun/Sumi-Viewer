import type { BookSource } from './sources';

export interface CachedPage {
  url: string;
  width: number;
  height: number;
  bytes: number;
  /** 渲染时使用的目标宽度（PDF 重渲染判断） */
  target: number;
  /** 已解码完成：新插入的 <img> 可以当帧画出，不会闪一下空白 */
  decoded: boolean;
}

interface Slot {
  promise: Promise<CachedPage>;
  value?: CachedPage;
  target: number;
  /** 持有已解码的图像，让浏览器的解码缓存保留这张位图；淘汰时释放 */
  holder?: HTMLImageElement;
}

/**
 * 预解码：在解码线程把位图解出来（不阻塞主线程）。
 * 非浏览器环境（单测）或解码失败时直接放行——由 <img> 自己解码兜底。
 */
async function predecode(url: string): Promise<HTMLImageElement | undefined> {
  if (typeof Image === 'undefined') return undefined;
  const im = new Image();
  im.decoding = 'async';
  im.src = url;
  try {
    await im.decode();
    return im;
  } catch {
    return undefined;
  }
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
      async (p) => {
        const url = URL.createObjectURL(p.blob);
        const holder = await predecode(url);
        slot.holder = holder;
        const v: CachedPage = {
          url,
          width: p.width || holder?.naturalWidth || 0,
          height: p.height || holder?.naturalHeight || 0,
          bytes: p.blob.size,
          target,
          decoded: !!holder,
        };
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
      s.holder = undefined;
      this.slots.delete(i);
    }
  }

  destroy() {
    for (const s of this.slots.values()) {
      if (s.value) URL.revokeObjectURL(s.value.url);
      s.holder = undefined;
    }
    this.slots.clear();
    this.bytes = 0;
  }
}
