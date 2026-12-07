import { createXXHash3, type IHasher } from 'hash-wasm';

let hasher: IHasher | null = null;
let initPromise: Promise<void> | null = null;

/** 必须在使用任何读写 API 前调用一次（加载 WASM）。可重复调用。 */
export function initCore(): Promise<void> {
  if (hasher) return Promise.resolve();
  if (!initPromise) {
    initPromise = createXXHash3(0, 0).then((h) => {
      hasher = h;
    });
  }
  return initPromise;
}

function need(): IHasher {
  if (!hasher) throw new Error('@sumi/core not initialized: call await initCore() first');
  return hasher;
}

function hexToU64(hex: string): bigint {
  return BigInt('0x' + hex);
}

/** XXH3-64（seed=0），返回 u64 值 */
export function xxh3(...parts: Uint8Array[]): bigint {
  const h = need();
  h.init();
  for (const p of parts) h.update(p);
  return hexToU64(h.digest('hex'));
}
