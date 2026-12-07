//! MCOMIC v1 只读解析（Windows Shell 扩展专用）
//!
//! 与 TS 核心库（packages/core）逐字节一致的头部/块解析子集：
//! 只读头部双槽、封面块、页 0、元数据（JSON）与页表（尺寸字段）。
//! 设计约束（设计文档 §7.1）：不做 IO 抽象、不做网络、不做 UI，可被系统随时杀死。

pub mod decode;
pub mod format;

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

use format::*;

/// 一次读入的文件（封面路径通常只需头 256B + 一个块；为简单起见按需区间读）
pub struct Reader {
    file: File,
    pub size: u64,
}

impl Reader {
    pub fn open(path: &Path) -> std::io::Result<Self> {
        let file = File::open(path)?;
        let size = file.metadata()?.len();
        Ok(Self { file, size })
    }

    fn read_at(&mut self, off: u64, len: usize) -> std::io::Result<Vec<u8>> {
        if off >= self.size {
            return Ok(Vec::new());
        }
        let len = len.min((self.size - off) as usize);
        let mut buf = vec![0u8; len];
        self.file.seek(SeekFrom::Start(off))?;
        let mut got = 0;
        while got < len {
            let n = self.file.read(&mut buf[got..])?;
            if n == 0 {
                break;
            }
            got += n;
        }
        buf.truncate(got);
        Ok(buf)
    }

    /// 读两个头部槽，返回 seq 最大的有效槽
    pub fn header(&mut self) -> Option<Header> {
        let head = self.read_at(0, HEADER_SIZE * 2).ok()?;
        let a = decode::header(head.get(..HEADER_SIZE as usize)?);
        let b = decode::header(head.get(HEADER_SIZE as usize..)?);
        match (a, b) {
            (Some(x), Some(y)) => Some(if x.seq >= y.seq { x } else { y }),
            (Some(x), None) => Some(x),
            (None, Some(y)) => Some(y),
            (None, None) => None,
        }
    }

    /// 读一个块：校验块头、按需解压、校验 XXH3
    pub fn block(&mut self, h: &Header, off: u64, known_len: u64, expect: BlockType) -> Option<Block> {
        if off < BLOCK_AREA_START || off >= self.size {
            return None;
        }
        let want = if known_len >= BLOCK_HEADER_SIZE as u64 {
            known_len
        } else {
            BLOCK_HEADER_SIZE as u64
        };
        let head = self.read_at(off, BLOCK_HEADER_SIZE as usize).ok()?;
        let hdr = decode::block_header(&head)?;
        if hdr.btype != expect {
            return None;
        }
        if off + hdr.stored_len > self.size {
            return None;
        }
        let stored_len = if known_len >= BLOCK_HEADER_SIZE as u64 {
            known_len.min(hdr.stored_len)
        } else {
            hdr.stored_len
        };
        let raw = if stored_len == BLOCK_HEADER_SIZE as u64 && hdr.raw_len == 0 {
            Vec::new()
        } else {
            let all = self.read_at(off, want as usize).ok()?;
            if all.len() < hdr.stored_len as usize {
                return None;
            }
            let data = &all[BLOCK_HEADER_SIZE as usize..hdr.stored_len as usize];
            let out = decode::decode_container(hdr.ccodec, data, hdr.raw_len as usize)?;
            if xxhash_rust::xxh3::xxh3_64(&out) != hdr.xxh3 {
                return None;
            }
            out
        };
        Some(Block { header: hdr, raw })
    }

    /// 当前页表（仅前 N 条，用于取尺寸/页数）
    pub fn table(&mut self, h: &Header, limit: usize) -> Vec<PageEntry> {
        if h.page_count == 0 {
            return Vec::new();
        }
        match self.block(h, h.table_off, h.table_len, BlockType::PageTable) {
            Some(b) => {
                let n = b.raw.len() / PAGE_ENTRY_SIZE;
                let n = n.min(h.page_count as usize).min(limit);
                let mut out = Vec::with_capacity(n);
                for i in 0..n {
                    let o = i * PAGE_ENTRY_SIZE;
                    if let Some(e) = decode::page_entry(&b.raw[o..o + PAGE_ENTRY_SIZE]) {
                        out.push(e);
                    }
                }
                out
            }
            None => Vec::new(),
        }
    }

    /// 第 i 页的原始图像字节（块级校验）
    pub fn page(&mut self, e: &PageEntry) -> Option<Block> {
        self.block_adopted(e.data_off, e.stored_len, BlockType::Page)
    }

    fn block_adopted(&mut self, off: u64, len: u64, t: BlockType) -> Option<Block> {
        // 复用 block()，但需要 Header 才能查上限；直接用文件尾作上限
        if off < BLOCK_AREA_START || off >= self.size {
            return None;
        }
        let head = self.read_at(off, BLOCK_HEADER_SIZE as usize).ok()?;
        let hdr = decode::block_header(&head)?;
        if hdr.btype != t || off + hdr.stored_len > self.size {
            return None;
        }
        let all = self.read_at(off, hdr.stored_len as usize).ok()?;
        if all.len() < hdr.stored_len as usize {
            return None;
        }
        let data = &all[BLOCK_HEADER_SIZE as usize..hdr.stored_len as usize];
        let out = decode::decode_container(hdr.ccodec, data, hdr.raw_len as usize)?;
        if xxhash_rust::xxh3::xxh3_64(&out) != hdr.xxh3 {
            return None;
        }
        let _ = len;
        Some(Block { header: hdr, raw: out })
    }
}

/// 元数据（只取系统集成需要的字段）
#[derive(Debug, Default, Clone)]
pub struct Meta {
    pub title: Option<String>,
    pub authors: Vec<String>,
    pub series: Option<String>,
    pub chapter: Option<String>,
    pub description: Option<String>,
    pub language: Option<String>,
    pub tags: Vec<String>,
    pub page_count: Option<u32>,
    pub reading_direction: Option<String>,
}

/// 封面字节（已是可解码图像）；无内联封面时回落页 0（§3.7）
pub struct Cover {
    pub bytes: Vec<u8>,
    pub icodec: u8,
}

/// 一次打开的文档：头部 + 懒加载的元数据/页表
pub struct Doc {
    reader: Reader,
    pub header: Header,
    meta: Option<Meta>,
    pages: Option<Vec<PageEntry>>,
}

impl Doc {
    pub fn open(path: &Path) -> Option<Self> {
        let mut reader = Reader::open(path).ok()?;
        let header = reader.header()?;
        Some(Self {
            reader,
            header,
            meta: None,
            pages: None,
        })
    }

    pub fn meta(&mut self) -> &Meta {
        if self.meta.is_none() {
            let m = match self
                .reader
                .block(&self.header, self.header.meta_off, self.header.meta_len, BlockType::Meta)
            {
                Some(b) => decode::metadata(&b.raw),
                None => Meta::default(),
            };
            self.meta = Some(m);
        }
        self.meta.as_ref().unwrap()
    }

    pub fn pages(&mut self) -> &Vec<PageEntry> {
        if self.pages.is_none() {
            // Shell 扩展只需要页数/尺寸 → 最多读前 32 条，避免大目录全解码
            self.pages = Some(self.reader.table(&self.header, 32));
        }
        self.pages.as_ref().unwrap()
    }

    pub fn page_count(&self) -> u32 {
        self.header.page_count
    }

    /// 缩略图路径：只读头部 + 封面块，不做解码（§7.1 性能预算）
    pub fn cover(&mut self) -> Option<Cover> {
        let h = self.header;
        if h.cover_present == 1 && h.cover_len > 0 && h.cover_layer == 0 {
            if let Some(b) = self.reader.block(&h, h.cover_off, h.cover_len, BlockType::Cover) {
                return Some(Cover {
                    bytes: b.raw,
                    icodec: b.header.icodec,
                });
            }
        }
        // 回落：页 0
        let first = self.reader.table(&h, 1).into_iter().next()?;
        let b = self.reader.page(&first)?;
        Some(Cover {
            bytes: b.raw,
            icodec: first.icodec,
        })
    }

    /// 预览窗格：封面 + 前 n 页（§7.3 轻量浏览）
    pub fn preview_pages(&mut self, n: usize) -> Vec<Vec<u8>> {
        let h = self.header;
        let table = self.reader.table(&h, n);
        let mut out = Vec::new();
        for e in table.iter().take(n) {
            if let Some(b) = self.reader.page(e) {
                out.push(b.raw);
            }
        }
        out
    }

    /// 页尺寸（第 i 页，0 基）
    pub fn page_size(&mut self, i: usize) -> Option<(u32, u32)> {
        if i == 0 {
            let h = self.header;
            let e = self.reader.table(&h, 1).into_iter().next()?;
            return Some((e.width, e.height));
        }
        self.pages().get(i).map(|e| (e.width, e.height))
    }
}

#[cfg(test)]
mod tests;
