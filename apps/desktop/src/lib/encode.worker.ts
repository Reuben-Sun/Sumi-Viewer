/// <reference lib="webworker" />
export interface EncodeJob {
  id: number;
  bytes?: Uint8Array;
  mime?: string;
  bitmap?: ImageBitmap;
  codec: 'webp' | 'jpeg' | 'png';
  /** 0-100；100 = 无损（WebP lossless / PNG） */
  quality: number;
  /** 强制无损（忽略 quality） */
  lossless?: boolean;
  grayLossless: boolean;
  maxEdge: number; // 0 = 不限
}
export interface EncodeResult {
  id: number;
  ok: boolean;
  bytes?: Uint8Array;
  width?: number;
  height?: number;
  mime?: string;
  gray?: boolean;
  lossless?: boolean;
  error?: string;
}

function isGray(data: Uint8ClampedArray): boolean {
  let colored = 0;
  let total = 0;
  for (let i = 0; i < data.length; i += 4 * 7) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    total++;
    if (Math.abs(r - g) > 12 || Math.abs(g - b) > 12 || Math.abs(r - b) > 12) colored++;
  }
  return total > 0 && colored / total < 0.005;
}

self.onmessage = async (e: MessageEvent<EncodeJob>) => {
  const j = e.data;
  try {
    let bmp = j.bitmap ?? (await createImageBitmap(new Blob([j.bytes as BlobPart], { type: j.mime })));
    let w = bmp.width;
    let h = bmp.height;
    if (j.maxEdge && Math.max(w, h) > j.maxEdge) {
      const s = j.maxEdge / Math.max(w, h);
      w = Math.max(1, Math.round(w * s));
      h = Math.max(1, Math.round(h * s));
      const scaled = await createImageBitmap(bmp, { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' });
      bmp.close();
      bmp = scaled;
    }
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext('2d', { willReadFrequently: false })!;
    if (j.codec === 'jpeg') {
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, w, h);
    }
    ctx.drawImage(bmp, 0, 0);
    bmp.close();
    const type = `image/${j.codec}`;
    let gray = false;
    if (j.grayLossless && j.codec === 'webp') {
      const sw = Math.min(w, 400);
      const sh = Math.max(1, Math.round((h * sw) / w));
      const probe = new OffscreenCanvas(sw, sh);
      const pc = probe.getContext('2d')!;
      pc.drawImage(canvas, 0, 0, sw, sh);
      gray = isGray(pc.getImageData(0, 0, sw, sh).data);
    }
    // 100 视为无损：WebP 用 quality=1 即 lossless 编码；PNG 本身无损
    const wantLossless = j.lossless || j.quality >= 100 || j.codec === 'png';
    let blob = await canvas.convertToBlob(
      wantLossless ? { type: j.codec === 'png' ? 'image/png' : 'image/webp', quality: 1 } : { type, quality: j.quality / 100 },
    );
    let lossless = wantLossless;
    if (gray && !wantLossless) {
      // 线稿/黑白页：无损往往更小且无边缘糊化 → 两者择小
      const ll = await canvas.convertToBlob({ type: 'image/webp', quality: 1 });
      if (ll.size <= blob.size * 1.05) {
        blob = ll;
        lossless = true;
      }
    }
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const res: EncodeResult = { id: j.id, ok: true, bytes, width: w, height: h, mime: blob.type, gray, lossless };
    (self as unknown as Worker).postMessage(res, [bytes.buffer]);
  } catch (err) {
    (self as unknown as Worker).postMessage({ id: j.id, ok: false, error: String((err as Error)?.message ?? err) } satisfies EncodeResult);
  }
};
