import type { SumiApi } from '../../electron/preload';
import { setZstdCompressor, type FileSystemAdapter, type RandomAccessFile } from '@sumi/core';

declare global {
  interface Window {
    sumi: SumiApi;
  }
}

export const sumi = window.sumi;

export class IpcFile implements RandomAccessFile {
  constructor(
    readonly id: number,
    readonly path: string,
  ) {}
  static async open(path: string, mode: 'r' | 'rw' | 'w') {
    return new IpcFile(await sumi.fs.open(path, mode), path);
  }
  size() {
    return sumi.fs.size(this.id);
  }
  read(off: number, len: number) {
    return sumi.fs.read(this.id, off, len);
  }
  write(off: number, data: Uint8Array) {
    return sumi.fs.write(this.id, off, data);
  }
  sync() {
    return sumi.fs.sync(this.id);
  }
  truncate(len: number) {
    return sumi.fs.truncate(this.id, len);
  }
  close() {
    return sumi.fs.close(this.id);
  }
}

export const ipcFS: FileSystemAdapter = {
  open: (p, m) => IpcFile.open(p, m),
  rename: (a, b) => sumi.fs.rename(a, b),
  remove: (p) => sumi.fs.remove(p),
  exists: (p) => sumi.fs.exists(p),
};

export async function installIpcZstd() {
  if (await sumi.zstd.available()) setZstdCompressor((d, l) => sumi.zstd.compress(d, l));
}

export interface WalkEntry {
  path: string;
  rel: string;
  size: number;
  mtime: number;
  ino: string;
}
export const walk = (root: string, exts: string[], depth?: number) => sumi.fs.walk(root, exts, depth) as Promise<WalkEntry[]>;
export const statPath = (p: string) => sumi.fs.stat(p) as Promise<{ size: number; mtime: number; isDir: boolean; ino: string } | null>;
