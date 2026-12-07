/** 随机读源：本地文件 / Blob / 原生插件 / IPC 均实现此接口 */
export interface RandomAccessReader {
  size(): Promise<number>;
  /** 读取 [off, off+len)，越过文件尾时返回较短结果 */
  read(off: number, len: number): Promise<Uint8Array>;
  close?(): Promise<void>;
}

export interface RandomAccessFile extends RandomAccessReader {
  write(off: number, data: Uint8Array): Promise<void>;
  /** fdatasync */
  sync(): Promise<void>;
  truncate?(len: number): Promise<void>;
  close(): Promise<void>;
}

/** 编辑器 / Compact 需要的最小文件系统能力 */
export interface FileSystemAdapter {
  open(path: string, mode: 'r' | 'rw' | 'w'): Promise<RandomAccessFile>;
  rename(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
  exists(path: string): Promise<boolean>;
}

export async function readExact(r: RandomAccessReader, off: number, len: number): Promise<Uint8Array> {
  const b = await r.read(off, len);
  if (b.length < len) throw new Error(`short read at ${off}: wanted ${len}, got ${b.length}`);
  return b;
}

/** 内存文件（测试 / 浏览器内新建） */
export class MemoryFile implements RandomAccessFile {
  private buf: Uint8Array;
  private len: number;
  /** 测试用：写入钩子，抛错可模拟崩溃 */
  onWrite?: (off: number, data: Uint8Array) => void;

  constructor(initial?: Uint8Array) {
    this.buf = initial ? initial.slice() : new Uint8Array(1024);
    this.len = initial ? initial.length : 0;
  }
  async size() {
    return this.len;
  }
  async read(off: number, len: number) {
    const end = Math.min(this.len, off + len);
    if (off >= end) return new Uint8Array(0);
    return this.buf.slice(off, end);
  }
  async write(off: number, data: Uint8Array) {
    this.onWrite?.(off, data);
    const end = off + data.length;
    if (end > this.buf.length) {
      let cap = this.buf.length * 2;
      while (cap < end) cap *= 2;
      const nb = new Uint8Array(cap);
      nb.set(this.buf.subarray(0, this.len));
      this.buf = nb;
    }
    this.buf.set(data, off);
    if (end > this.len) this.len = end;
  }
  async sync() {}
  async truncate(len: number) {
    this.len = Math.min(this.len, len);
  }
  async close() {}
  bytes(): Uint8Array {
    return this.buf.slice(0, this.len);
  }
}

/** 浏览器 Blob/File 只读源 */
export class BlobReader implements RandomAccessReader {
  constructor(private blob: Blob) {}
  async size() {
    return this.blob.size;
  }
  async read(off: number, len: number) {
    const ab = await this.blob.slice(off, off + len).arrayBuffer();
    return new Uint8Array(ab);
  }
}

/** 内存文件系统（测试用） */
export class MemoryFS implements FileSystemAdapter {
  files = new Map<string, MemoryFile>();
  async open(path: string, mode: 'r' | 'rw' | 'w') {
    let f = this.files.get(path);
    if (mode === 'w' || !f) {
      if (mode === 'r' && !f) throw new Error(`ENOENT ${path}`);
      f = new MemoryFile();
      this.files.set(path, f);
    }
    return f;
  }
  async rename(from: string, to: string) {
    const f = this.files.get(from);
    if (!f) throw new Error(`ENOENT ${from}`);
    this.files.delete(from);
    this.files.set(to, f);
  }
  async remove(path: string) {
    this.files.delete(path);
  }
  async exists(path: string) {
    return this.files.has(path);
  }
}
