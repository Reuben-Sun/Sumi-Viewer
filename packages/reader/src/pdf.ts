import * as pdfjs from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { RandomAccessReader } from '@sumi/core';

let assetsBase = '';
let configured = false;

/**
 * 配置 pdf.js：workerSrc 由应用传入（vite `?url` 导入），
 * assetsBase 指向复制出来的 cmaps / standard_fonts / wasm / iccs 目录的父路径（以 / 结尾）。
 */
export function configurePdf(opts: { workerSrc: string; assetsBase?: string }) {
  pdfjs.GlobalWorkerOptions.workerSrc = opts.workerSrc;
  assetsBase = opts.assetsBase ?? '';
  configured = true;
}

export interface PdfDoc {
  doc: PDFDocumentProxy;
  sizes: { width: number; height: number }[];
  render(i: number, targetWidth: number): Promise<{ blob: Blob; width: number; height: number }>;
  renderToCanvas(i: number, scale: number): Promise<HTMLCanvasElement>;
  destroy(): Promise<void>;
}

class ReaderTransport extends pdfjs.PDFDataRangeTransport {
  constructor(
    private reader: RandomAccessReader,
    length: number,
    initial: Uint8Array,
  ) {
    super(length, initial);
  }
  override requestDataRange(begin: number, end: number) {
    this.reader.read(begin, end - begin).then(
      (chunk) => this.onDataRange(begin, chunk),
      (e) => console.error('pdf range read failed', e),
    );
  }
}

export async function openPdf(reader: RandomAccessReader): Promise<PdfDoc> {
  if (!configured) throw new Error('configurePdf() not called');
  const length = await reader.size();
  const initLen = Math.min(length, 256 * 1024);
  const initial = await reader.read(0, initLen);
  const small = length <= 8 * 1024 * 1024;
  const common = {
    cMapUrl: assetsBase ? assetsBase + 'cmaps/' : undefined,
    cMapPacked: true,
    standardFontDataUrl: assetsBase ? assetsBase + 'standard_fonts/' : undefined,
    wasmUrl: assetsBase ? assetsBase + 'wasm/' : undefined,
    iccUrl: assetsBase ? assetsBase + 'iccs/' : undefined,
    isEvalSupported: false,
  };
  const task = small
    ? pdfjs.getDocument({ ...common, data: length === initLen ? initial : await reader.read(0, length) })
    : pdfjs.getDocument({
        ...common,
        range: new ReaderTransport(reader, length, initial),
        rangeChunkSize: 512 * 1024,
        disableAutoFetch: true,
        disableStream: true,
      });
  const doc = await task.promise;
  const sizes: { width: number; height: number }[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const p = await doc.getPage(i);
    const vp = p.getViewport({ scale: 1 });
    sizes.push({ width: Math.round(vp.width), height: Math.round(vp.height) });
  }

  // 渲染串行化，避免 pdf.js 同页并发渲染冲突与内存峰值
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T,>(fn: () => Promise<T>): Promise<T> => {
    const r = chain.then(fn, fn);
    chain = r.catch(() => undefined);
    return r;
  };

  const renderToCanvas = (i: number, scale: number) =>
    serial(async () => {
      const page = await doc.getPage(i + 1);
      const vp = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(vp.width));
      canvas.height = Math.max(1, Math.floor(vp.height));
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
      page.cleanup();
      return canvas;
    });

  return {
    doc,
    sizes,
    renderToCanvas,
    async render(i, targetWidth) {
      const base = sizes[i]?.width || 600;
      const scale = Math.min(4, Math.max(0.25, targetWidth / base));
      const canvas = await renderToCanvas(i, scale);
      const blob = await new Promise<Blob>((res, rej) =>
        canvas.toBlob((b) => (b ? res(b) : rej(new Error('toBlob failed'))), 'image/jpeg', 0.92),
      );
      const out = { blob, width: canvas.width, height: canvas.height };
      canvas.width = canvas.height = 0;
      return out;
    },
    async destroy() {
      await task.destroy();
    },
  };
}
