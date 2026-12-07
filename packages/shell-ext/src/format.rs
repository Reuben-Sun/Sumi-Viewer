//! MCOMIC v1 常量与结构（与 packages/core/src/constants.ts 一致）

pub const MAGIC: [u8; 8] = *b"MCOMIC\x00\x01";
pub const FORMAT_VERSION: u16 = 1;
pub const HEADER_SIZE: usize = 128;
pub const BLOCK_AREA_START: u64 = 0x100;
pub const BLOCK_HEADER_SIZE: u32 = 40;
pub const PAGE_ENTRY_SIZE: usize = 64;

pub const FLAG_ENCRYPTED: u32 = 1 << 0;
pub const FLAG_READ_ONLY: u32 = 1 << 4;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u32)]
pub enum BlockType {
    Meta = 1,
    Cover = 2,
    PageTable = 3,
    Page = 4,
    Trailer = 5,
    ThumbCache = 6,
}

#[derive(Debug, Clone, Copy)]
pub struct Header {
    pub version: u16,
    pub flags: u32,
    pub seq: u64,
    pub file_size: u64,
    pub meta_off: u64,
    pub meta_len: u64,
    pub cover_off: u64,
    pub cover_len: u64,
    pub table_off: u64,
    pub table_len: u64,
    pub page_count: u32,
    pub cover_present: u8,
    pub cover_layer: u8,
}

impl Header {
    pub fn encrypted(&self) -> bool {
        self.flags & FLAG_ENCRYPTED != 0
    }
    pub fn read_only(&self) -> bool {
        self.flags & FLAG_READ_ONLY != 0
    }
}

#[derive(Debug, Clone, Copy)]
pub struct BlockHeader {
    pub btype: u32,
    pub ccodec: u8,
    pub icodec: u8,
    pub flags: u16,
    pub stored_len: u64,
    pub raw_len: u64,
    pub xxh3: u64,
    pub block_id: u64,
}

pub struct Block {
    pub header: BlockHeader,
    pub raw: Vec<u8>,
}

#[derive(Debug, Clone, Copy)]
pub struct PageEntry {
    pub data_off: u64,
    pub width: u32,
    pub height: u32,
    pub flags: u32,
    pub ccodec: u8,
    pub icodec: u8,
    pub stored_len: u64,
    pub raw_len: u64,
    pub xxh3: u64,
}
