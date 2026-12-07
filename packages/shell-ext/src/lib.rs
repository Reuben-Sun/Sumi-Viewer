//! MCOMIC v1 只读解析核心（Windows Shell 扩展用）
//!
//! 与 packages/core（TS）逐字节一致的只读子集，供缩略图 / 预览 / 属性使用：
//! 只读头部双槽、封面块、页 0、元数据与页表尺寸字段。
//! 约束（设计文档 §7.1/§7.2）：无全局可变状态、不联网、不做长任务、可被系统随时杀死。

pub mod decode;
pub mod ffi;
pub mod format;

#[cfg(windows)]
mod com;

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

use decode::Meta;
use format::*;

pub use decode::Meta as Metadata;

/// 数据源：文件路径 或 已读入内存的字节（IInitializeWithStream）
#[derive(Clone)]
enum Backing {
    File,
    Bytes(Vec<u8>),
}

struct Src {
    backing: Backing,
    file: Option<File>,
    size: u64,
}

impl Src {
    fn read_at(&mut self, off: u64, len: usize) -> Option<Vec<u8>> {
        if off >= self.size {
            return Some(Vec::new());
        }
        let len = len.min((self.size - off) as usize);
        match &self.backing {
            Backing::Bytes(all) => {
                let start = off as usize;
                let end = (start + len).min(all.len());
                Some(all.get(start..end)?.to_vec())
            }
            Backing::File => {
                let f = self.file.as_mut()?;
                let mut buf = vec![0u8; len];
                f.seek(SeekFrom::Start(off)).ok()?;
                let mut got = 0;
                while got < len {
                    let n = f.read(&mut buf[got..]).ok()?;
                    if n == 0 {
                        break;
                    }
                    got += n;
                }
                buf.truncate(got);
                Some(buf)
            }
        }
    }
}

/// 封面（已是可解码图像字节）
pub struct Cover {
    pub bytes: Vec<u8>,
    pub icodec: u8,
}

/// 打开的文档
pub struct Doc {
    src: Src,
    pub header: Header,
    meta: Option<Meta>,
    pages: Option<Vec<PageEntry>>,
}

const MAX_STREAM: u64 = 512 * 1024 * 1024;
/// 页表最多解析条数（Shell 只用到页数/尺寸）
const MAX_ENTRIES: usize = 64;

impl Doc {
    pub fn open(path: &Path) -> Option<Self> {
        let file = File::open(path).ok()?;
        let size = file.metadata().ok()?.len();
        Self::finish(Src {
            backing: Backing::File,
            file: Some(file),
            size,
        })
    }

    pub fn open_bytes(bytes: Vec<u8>) -> Option<Self> {
        if bytes.is_empty() || bytes.len() as u64 > MAX_STREAM {
            return None;
        }
        let size = bytes.len() as u64;
        Self::finish(Src {
            backing: Backing::Bytes(bytes),
            file: None,
            size,
        })
    }

    pub fn open_reader<R: Read + Seek + 'static>(_r: R) -> Option<Self> {
        None
    }

    fn finish(mut src: Src) -> Option<Self> {
        if src.size < BLOCK_AREA_START {
            return None;
        }
        let head = src.read_at(0, HEADER_SIZE * 2)?;
        let a = decode::header(head.get(..HEADER_SIZE)?);
        let b = decode::header(head.get(HEADER_SIZE..)?);
        let header = match (a, b) {
            (Some(x), Some(y)) => {
                if x.seq >= y.seq {
                    x
                } else {
                    y
                }
            }
            (Some(x), None) => x,
            (None, Some(y)) => y,
            (None, None) => return None,
        };
        Some(Self {
            src,
            header,
            meta: None,
            pages: None,
        })
    }

    /// 加密文件：Shell 扩展直接回落默认图标（§9.3）
    pub fn encrypted(&self) -> bool {
        self.header.encrypted()
    }

    pub fn meta(&mut self) -> &Meta {
        if self.meta.is_none() {
            let idx = self.header;
            let m = self
                .read_block(idx.meta_off, idx.meta_len, BlockType::Meta)
                .map(|b| decode::metadata(&b.raw))
                .unwrap_or_default();
            self.meta = Some(m);
        }
        self.meta.as_ref().unwrap()
    }

    /// 读块：校验块类型/长度/padding，解压并校验 XXH3（B 级）
    fn read_block(&mut self, off: u64, known_len: u64, expect: BlockType) -> Option<Block> {
        if off < BLOCK_AREA_START || off >= self.src.size {
            return None;
        }
        let head = self.src.read_at(off, BLOCK_HEADER_SIZE as usize)?;
        let hdr = decode::block_header(&head)?;
        if hdr.btype != expect.btype() || off + hdr.stored_len > self.src.size {
            return None;
        }
        let want = if known_len >= BLOCK_HEADER_SIZE as u64 {
            known_len.min(hdr.stored_len)
        } else {
            hdr.stored_len
        };
        let all = self.src.read_at(off, want as usize)?;
        if (all.len() as u64) < want {
            return None;
        }
        let data = all.get(BLOCK_HEADER_SIZE as usize..want as usize)?;
        let raw = decode::decode_container(hdr.ccodec, data, hdr.raw_len as usize)?;
        if xxhash_rust::xxh3::xxh3_64(&raw) != hdr.xxh3 {
            return None;
        }
        Some(Block { header: hdr, raw })
    }

    fn table(&mut self, limit: usize) -> Vec<PageEntry> {
        let h = self.header;
        if h.page_count == 0 {
            return Vec::new();
        }
        let Some(b) = self.read_block(h.table_off, h.table_len, BlockType::PageTable) else {
            return Vec::new();
        };
        let n = (b.raw.len() / PAGE_ENTRY_SIZE)
            .min(h.page_count as usize)
            .min(limit);
        (0..n)
            .filter_map(|i| decode::page_entry(&b.raw[i * PAGE_ENTRY_SIZE..(i + 1) * PAGE_ENTRY_SIZE]))
            .collect()
    }

    pub fn pages(&mut self) -> &Vec<PageEntry> {
        if self.pages.is_none() {
            let t = self.table(MAX_ENTRIES);
            self.pages = Some(t);
        }
        self.pages.as_ref().unwrap()
    }

    pub fn page_count(&self) -> u32 {
        self.header.page_count
    }

    /// 第 i 页（0 基）的原始图像字节（FFI / macOS 预览扩展用）
    pub fn page_bytes(&mut self, i: usize) -> Option<Vec<u8>> {
        let e = *self.table(i + 1).get(i)?;
        self.read_block(e.data_off, e.stored_len, BlockType::Page)
            .map(|b| b.raw)
    }

    /// 缩略图路径：只读头部 + 封面块 → 回落页 0（§3.7 / §6.2）
    pub fn cover(&mut self) -> Option<Cover> {
        let h = self.header;
        if h.encrypted() {
            return None;
        }
        if h.cover_present == 1 && h.cover_len > 0 && h.cover_layer == 0 {
            if let Some(b) = self.read_block(h.cover_off, h.cover_len, BlockType::Cover) {
                return Some(Cover {
                    bytes: b.raw,
                    icodec: b.header.icodec,
                });
            }
        }
        let first = self.table(1).into_iter().next()?;
        let b = self.read_block(first.data_off, first.stored_len, BlockType::Page)?;
        Some(Cover {
            bytes: b.raw,
            icodec: first.icodec,
        })
    }

    /// 预览窗格：前 n 页原始图像（坏页跳过）
    pub fn preview_pages(&mut self, n: usize) -> Vec<Vec<u8>> {
        let h = self.header;
        if h.encrypted() {
            return Vec::new();
        }
        let table = self.table(n);
        table
            .iter()
            .take(n)
            .filter_map(|e| self.read_block(e.data_off, e.stored_len, BlockType::Page).map(|b| b.raw))
            .collect()
    }

    /// 第 i 页（0 基）目录中的尺寸信息
    pub fn page_size(&mut self, i: usize) -> Option<(u32, u32)> {
        self.pages()
            .get(i)
            .map(|e| (e.width, e.height))
            .filter(|(w, h)| *w > 0 && *h > 0)
    }
}

impl BlockType {
    fn btype(self) -> u32 {
        self as u32
    }
}

/// 便捷函数：只取封面（缩略图扩展最常用路径）
pub fn read_cover(path: &Path) -> Option<Cover> {
    Doc::open(path)?.cover()
}

// ───────────────────────── DLL 导出 ─────────────────────────

/// DllMain 不做任何可能阻塞的工作（Explorer 会随时卸载/加载）
#[cfg(windows)]
#[no_mangle]
pub extern "system" fn DllMain(_h: *mut core::ffi::c_void, _reason: u32, _r: *mut core::ffi::c_void) -> i32 {
    1
}
