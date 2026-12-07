import { ImageCodec, isStorableKind, probeImage, type PageInput } from '@sumi/core';
import type { EncodeJob, EncodeResult } from './encode.worker';

export type TargetCodec = 'original' | 'webp' | 'jpeg';

export interface EncodeOptions {
  codec: TargetCodec;
  quality: number;
  grayLossless: boolean;
  /** 最长边上限，0 = 不缩放 */
  maxEdge: number;
  /** PDF 导入分辨率 */
  pdfDpi: number;
}

export const DEFAULT_ENCODE: EncodeOptions = { codec: 'webp', quality: 82, grayLossless: true, maxEdge: 0, pdfDpi: 170 };

const MIME_TO_CODEC: Record<string, ImageCodec> = {
  'image/webp': ImageCodec.WebP,
  'image/jpeg': ImageCodec.Jpeg,
  'image/png': ImageCodec.Png,
};

class WorkerPool {
  private workers: Worker[] = [];
  private idle: Worker[] = [];
  private queue: { job: Omit<EncodeJob, 'id'>; resolve: (r: EncodeResult) => void; transfer: Transferable[] }[] = [];
  private pending = new Map<number, (r: EncodeResult) => void>();
  private nextId = 1;
  readonly size: number;

  constructor() {
    const cores = navigator.hardwareConcurrency || 4;
    this.size = Math.max(2, Math.min(cores - 1, 6));
  }

  private spawn(): Worker {
    const w = new Worker(new URL('./encode.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<EncodeResult>) => {
      const cb = this.pending.get(e.data.id);
      this.pending.delete(e.data.id);
      cb?.(e.data);
      this.idle.push(w);
      this.pump();
    };
    this.workers.push(w);
    return w;
  }

  private pump() {
    while (this.queue.length) {
      let w = this.idle.pop();
      if (!w && this.workers.length < this.size) w = this.spawn();
      if (!w) return;
      const q = this.queue.shift()!;
      const id = this.nextId++;
      this.pending.set(id, q.resolve);
      w.postMessage({ ...q.job, id }, q.transfer);
    }
  }

  run(job: Omit<EncodeJob, 'id'>, transfer: Transferable[] = []): Promise<EncodeResult> {
    return new Promise((resolve) => {
      this.queue.push({ job, resolve, transfer });
      this.pump();
    });
  }
}

let poolInst: WorkerPool | null = null;
const pool = () => (poolInst ??= new WorkerPool());
export const encoderParallelism = () => pool().size;

function own(bytes: Uint8Array): Uint8Array {
  return bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes : bytes.slice();
}

async function runJob(job: Omit<EncodeJob, 'id'>, transfer: Transferable[] = []) {
  const r = await pool().run(job, transfer);
  if (!r.ok || !r.bytes) throw new Error(r.error ?? 'encode failed');
  return r;
}

/** 单页编码：按策略保留原图或转码；转码结果更大时回落原图 */
export async function encodePage(bytes: Uint8Array, o: EncodeOptions): Promise<PageInput> {
  const info = probeImage(bytes);
  const storable = isStorableKind(info.kind);
  const needResize = o.maxEdge > 0 && Math.max(info.width, info.height) > o.maxEdge;
  const sameTarget = (o.codec === 'webp' && info.kind === 'webp') || (o.codec === 'jpeg' && info.kind === 'jpeg');
  if (storable && !needResize && (o.codec === 'original' || sameTarget)) {
    return { bytes, width: info.width, height: info.height, icodec: info.icodec };
  }
  const codec = o.codec === 'original' ? 'webp' : o.codec;
  const r = await runJob({
    bytes: own(bytes.slice()),
    mime: info.mime,
    codec,
    quality: o.codec === 'original' ? 100 : o.quality,
    grayLossless: o.grayLossless || o.codec === 'original',
    maxEdge: o.maxEdge,
  });
  if (storable && !needResize && r.bytes!.length >= bytes.length) {
    return { bytes, width: info.width, height: info.height, icodec: info.icodec };
  }
  return { bytes: r.bytes!, width: r.width, height: r.height, icodec: MIME_TO_CODEC[r.mime!] ?? ImageCodec.None };
}

/** PDF 渲染结果等位图编码 */
export async function encodeBitmap(bitmap: ImageBitmap, o: EncodeOptions): Promise<PageInput> {
  const codec = o.codec === 'original' ? 'webp' : o.codec;
  const r = await runJob({ bitmap, codec, quality: o.quality, grayLossless: o.grayLossless, maxEdge: o.maxEdge }, [bitmap]);
  return { bytes: r.bytes!, width: r.width, height: r.height, icodec: MIME_TO_CODEC[r.mime!] ?? ImageCodec.None };
}

/** 系统缩略图用封面：最长边 ≤512，WebP q82，黑白页无损择优（§3.7） */
export async function makeCover(bytes: Uint8Array, mime?: string): Promise<{ bytes: Uint8Array; icodec: ImageCodec }> {
  const r = await runJob({ bytes: own(bytes.slice()), mime: mime ?? probeImage(bytes).mime, codec: 'webp', quality: 82, grayLossless: true, maxEdge: 512 });
  return { bytes: r.bytes!, icodec: ImageCodec.WebP };
}

/** 库 / 编辑器网格缩略图 */
export async function makeThumb(bytes: Uint8Array, mime?: string, maxEdge = 360): Promise<Uint8Array> {
  const r = await runJob({ bytes: own(bytes.slice()), mime: mime ?? probeImage(bytes).mime, codec: 'webp', quality: 75, grayLossless: false, maxEdge });
  return r.bytes!;
}
