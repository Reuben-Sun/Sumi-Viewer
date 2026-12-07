import { ImageCodec, isStorableKind, probeImage, type PageInput } from '@sumi/core';
import type { EncodeJob, EncodeResult } from './encode.worker';

export type TargetCodec = 'original' | 'webp' | 'jpeg';

export interface EncodeOptions {
  codec: TargetCodec;
  /** 0-100；100 = 无损 */
  quality: number;
  grayLossless: boolean;
  /** 最长边上限，0 = 不缩放 */
  maxEdge: number;
  /** PDF 导入分辨率 */
  pdfDpi: number;
}

/**
 * 图像编码档位。
 *
 * 实测（Chromium 编码）：
 * - 单张 1200×1700 彩页（原 JPEG 113 KB）：
 *   q82 27 KB · q88 33 KB · q92 39 KB · q95 48 KB · q98 54 KB · 无损 266 KB
 * - 整本 13 页线稿/平涂样例：q82 339 KB · q92 392 KB · 无损 685 KB
 *
 * 结论：q92 相对 q82 只多 10–16% 体积，色彩与细线明显更干净；q95 起体积增长加快。
 * 因此 WebP 默认 92（“很高”档）；黑白线稿在有损模式下仍与无损择小保存。
 * 无损档会跳过“择小”逻辑，按用户要求原样无损输出。
 */
export type QualityPreset = 'lossless' | 'veryHigh' | 'high' | 'balanced' | 'small';

export const QUALITY_PRESETS: Record<QualityPreset, { label: string; quality: number; lossless?: boolean; hint: string }> = {
  lossless: {
    label: '无损',
    quality: 100,
    lossless: true,
    hint: '与原图逐像素一致。体积按内容而定：线稿约为 q92 的 1.7 倍，照片类可达 7 倍',
  },
  veryHigh: { label: '很高', quality: 92, hint: '默认。色彩与细线明显更干净，整本仅比“高”大约 10–15%' },
  high: { label: '高', quality: 88, hint: '更省空间，细线略有损失' },
  balanced: { label: '均衡', quality: 82, hint: '体积优先，适合手机阅读' },
  small: { label: '小体积', quality: 68, hint: '明显压缩痕迹，仅用于传输' },
};

export function presetOf(o: EncodeOptions): QualityPreset | 'custom' {
  for (const [k, v] of Object.entries(QUALITY_PRESETS)) {
    const preset = k as QualityPreset;
    if (v.lossless ? o.quality >= 100 : o.quality === v.quality) return preset;
  }
  return 'custom';
}

export const DEFAULT_ENCODE: EncodeOptions = {
  codec: 'webp',
  quality: QUALITY_PRESETS.veryHigh.quality,
  grayLossless: true,
  maxEdge: 0,
  pdfDpi: 170,
};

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
