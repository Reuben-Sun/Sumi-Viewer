/** Node.js 适配（CLI / Electron 主进程 / 测试） */
import { open, rename, rm, stat } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import * as zlib from 'node:zlib';
import type { FileSystemAdapter, RandomAccessFile } from './io';
import { setZstdCompressor } from './codec';

export class NodeFile implements RandomAccessFile {
  constructor(private fh: FileHandle) {}
  static async open(path: string, mode: 'r' | 'rw' | 'w'): Promise<NodeFile> {
    const flags = mode === 'r' ? 'r' : mode === 'rw' ? 'r+' : 'w+';
    return new NodeFile(await open(path, flags));
  }
  async size() {
    return (await this.fh.stat()).size;
  }
  async read(off: number, len: number) {
    const buf = new Uint8Array(len);
    let got = 0;
    while (got < len) {
      const { bytesRead } = await this.fh.read(buf, got, len - got, off + got);
      if (bytesRead === 0) break;
      got += bytesRead;
    }
    return got === len ? buf : buf.subarray(0, got);
  }
  async write(off: number, data: Uint8Array) {
    let done = 0;
    while (done < data.length) {
      const { bytesWritten } = await this.fh.write(data, done, data.length - done, off + done);
      done += bytesWritten;
    }
  }
  async sync() {
    await this.fh.datasync();
  }
  async truncate(len: number) {
    await this.fh.truncate(len);
  }
  async close() {
    await this.fh.close();
  }
}

export const nodeFS: FileSystemAdapter = {
  open: (p, m) => NodeFile.open(p, m),
  rename: (a, b) => rename(a, b),
  remove: (p) => rm(p, { force: true }),
  exists: async (p) => {
    try {
      await stat(p);
      return true;
    } catch {
      return false;
    }
  },
};

/** 若当前 Node 支持 zstd（>=22.15），注册压缩器 */
export function installNodeZstd(): boolean {
  const z = zlib as unknown as {
    zstdCompressSync?: (b: Uint8Array, o?: object) => Buffer;
    constants: Record<string, number>;
  };
  if (typeof z.zstdCompressSync !== 'function') return false;
  const levelKey = z.constants.ZSTD_c_compressionLevel;
  setZstdCompressor((data, level) => {
    const out = z.zstdCompressSync!(data, { params: { [levelKey]: level } });
    return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
  });
  return true;
}
