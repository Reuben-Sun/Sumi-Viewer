//! 二进制解码：头部槽、块头、容器解压（raw / zstd / lz4）、页表条目、元数据 JSON（极简提取）。

use crate::format::*;

pub fn rd_u16(b: &[u8], o: usize) -> u16 {
    u16::from_le_bytes([b[o], b[o + 1]])
}
pub fn rd_u32(b: &[u8], o: usize) -> u32 {
    u32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]])
}
pub fn rd_u64(b: &[u8], o: usize) -> u64 {
    let mut a = [0u8; 8];
    a.copy_from_slice(&b[o..o + 8]);
    u64::from_le_bytes(a)
}

/// 头部槽校验：magic + header_size + XXH3 覆盖 [0,24) 与 [32,128)（§3.2）
pub fn header(slot: &[u8]) -> Option<Header> {
    if slot.len() < HEADER_SIZE || slot[..8] != MAGIC {
        return None;
    }
    if rd_u16(slot, 10) != HEADER_SIZE as u16 {
        return None;
    }
    let hash = xxhash_rust::xxh3::xxh3_64_with_seed(&[], 0);
    let _ = hash;
    let mut h = Xxh3State::new();
    h.update(&slot[0..24]);
    h.update(&slot[32..HEADER_SIZE]);
    if h.digest() != rd_u64(slot, 24) {
        return None;
    }
    Some(Header {
        version: rd_u16(slot, 8),
        flags: rd_u32(slot, 12),
        seq: rd_u64(slot, 16),
        file_size: rd_u64(slot, 32),
        meta_off: rd_u64(slot, 40),
        meta_len: rd_u64(slot, 48),
        cover_off: rd_u64(slot, 56),
        cover_len: rd_u64(slot, 64),
        table_off: rd_u64(slot, 72),
        table_len: rd_u64(slot, 80),
        page_count: rd_u32(slot, 88),
        cover_present: slot[92],
        cover_layer: slot[93],
    })
}

pub fn block_header(b: &[u8]) -> Option<BlockHeader> {
    if b.len() < BLOCK_HEADER_SIZE as usize {
        return None;
    }
    let btype = rd_u32(b, 0);
    if !(1..=6).contains(&btype) {
        return None;
    }
    let stored_len = rd_u64(b, 8);
    if stored_len < BLOCK_HEADER_SIZE as u64 || stored_len % 8 != 0 {
        return None;
    }
    Some(BlockHeader {
        btype,
        ccodec: b[4],
        icodec: b[5],
        flags: rd_u16(b, 6),
        stored_len,
        raw_len: rd_u64(b, 16),
        xxh3: rd_u64(b, 24),
        block_id: rd_u64(b, 32),
    })
}

pub fn page_entry(b: &[u8]) -> Option<PageEntry> {
    if b.len() < PAGE_ENTRY_SIZE {
        return None;
    }
    Some(PageEntry {
        data_off: rd_u64(b, 16),
        width: rd_u32(b, 24),
        height: rd_u32(b, 28),
        flags: rd_u32(b, 32),
        ccodec: b[36],
        icodec: b[37],
        stored_len: rd_u64(b, 40),
        raw_len: rd_u64(b, 48),
        xxh3: rd_u64(b, 56),
    })
}

pub fn decode_container(ccodec: u8, data: &[u8], raw_len: usize) -> Option<Vec<u8>> {
    match ccodec {
        0 => (data.len() >= raw_len).then(|| data[..raw_len].to_vec()),
        1 => zstd_decode(data, raw_len),
        2 => lz4_decode(data, raw_len),
        _ => None,
    }
}

fn zstd_decode(data: &[u8], raw_len: usize) -> Option<Vec<u8>> {
    let mut dec = ruzstd::decoding::StreamingDecoder::new(data).ok()?;
    let mut out = Vec::with_capacity(raw_len);
    std::io::Read::read_to_end(&mut dec, &mut out).ok()?;
    (out.len() == raw_len).then_some(out)
}

/// LZ4 block 格式（输出达到 raw_len 即停，忽略尾部 padding）
pub fn lz4_decode(src: &[u8], raw_len: usize) -> Option<Vec<u8>> {
    let mut dst = vec![0u8; raw_len];
    let (mut s, mut d) = (0usize, 0usize);
    while s < src.len() && d < raw_len {
        let token = src[s];
        s += 1;
        let mut lit = (token >> 4) as usize;
        if lit == 15 {
            loop {
                let b = *src.get(s)?;
                s += 1;
                lit += b as usize;
                if b != 255 {
                    break;
                }
            }
        }
        if s + lit > src.len() || d + lit > raw_len {
            return None;
        }
        dst[d..d + lit].copy_from_slice(&src[s..s + lit]);
        s += lit;
        d += lit;
        if d >= raw_len {
            break;
        }
        let offset = u16::from_le_bytes([*src.get(s)?, *src.get(s + 1)?]) as usize;
        s += 2;
        if offset == 0 || offset > d {
            return None;
        }
        let mut mlen = (token & 15) as usize;
        if mlen == 15 {
            loop {
                let b = *src.get(s)?;
                s += 1;
                mlen += b as usize;
                if b != 255 {
                    break;
                }
            }
        }
        mlen += 4;
        if d + mlen > raw_len {
            return None;
        }
        let mut m = d - offset;
        for _ in 0..mlen {
            dst[d] = dst[m];
            d += 1;
            m += 1;
        }
    }
    (d == raw_len).then_some(dst)
}

// ───────────────────────── 元数据（只取系统集成需要字段） ─────────────────────────
// 不引入 serde：DLL 体积与冷启动更可控；JSON 由本仓库写出，转义规则有限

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

pub fn metadata(raw: &[u8]) -> Meta {
    let text = String::from_utf8_lossy(raw);
    let text = text.strip_prefix('\u{feff}').unwrap_or(&text);
    Meta {
        title: json_string(text, "title"),
        authors: json_string_array(text, "author"),
        series: json_string(text, "series"),
        chapter: json_string(text, "chapter"),
        description: json_string(text, "description"),
        language: json_string(text, "language"),
        tags: json_string_array(text, "tags"),
        page_count: json_u32(text, "pageCount"),
        reading_direction: json_string(text, "readingDirection"),
    }
}

fn value_start(text: &str, key: &str) -> Option<usize> {
    let pat = format!("\"{key}\"");
    let i = text.find(&pat)?;
    let rest = &text[i + pat.len()..];
    let colon = rest.find(':')?;
    let b = text.as_bytes();
    let mut p = i + pat.len() + colon + 1;
    while p < b.len() && (b[p] as char).is_whitespace() {
        p += 1;
    }
    Some(p)
}

/// 解析一段以 `"` 起始的 JSON 字符串，返回 (值, 结束后位置)
fn parse_string(text: &str, start: usize) -> Option<(String, usize)> {
    let b = text.as_bytes();
    if *b.get(start)? != b'"' {
        return None;
    }
    let mut out = String::new();
    let mut i = start + 1;
    while i < b.len() {
        match b[i] {
            b'"' => return Some((out, i + 1)),
            b'\\' => {
                i += 1;
                match *b.get(i)? {
                    b'n' => out.push('\n'),
                    b't' => out.push('\t'),
                    b'r' => out.push('\r'),
                    b'b' => out.push('\u{8}'),
                    b'f' => out.push('\u{c}'),
                    b'u' => {
                        let hex = text.get(i + 1..i + 5)?;
                        if let Ok(cp) = u32::from_str_radix(hex, 16) {
                            if let Some(c) = char::from_u32(cp) {
                                out.push(c);
                            }
                        }
                        i += 4;
                    }
                    o => out.push(o as char),
                }
                i += 1;
            }
            _ => {
                let ch = text[i..].chars().next()?;
                out.push(ch);
                i += ch.len_utf8();
            }
        }
    }
    None
}

pub fn json_string(text: &str, key: &str) -> Option<String> {
    let start = value_start(text, key)?;
    parse_string(text, start).map(|(s, _)| s).filter(|s| !s.is_empty())
}

pub fn json_string_array(text: &str, key: &str) -> Vec<String> {
    let Some(mut i) = value_start(text, key) else {
        return Vec::new();
    };
    let b = text.as_bytes();
    if *b.get(i).unwrap_or(&0) != b'[' {
        return Vec::new();
    }
    i += 1;
    let mut out = Vec::new();
    loop {
        while i < b.len() && (b[i] as char).is_whitespace() {
            i += 1;
        }
        match *b.get(i).unwrap_or(&0) {
            b']' => break,
            b',' => i += 1,
            b'"' => match parse_string(text, i) {
                Some((s, next)) => {
                    if !s.is_empty() {
                        out.push(s);
                    }
                    i = next;
                }
                None => break,
            },
            _ => break,
        }
    }
    out
}

pub fn json_u32(text: &str, key: &str) -> Option<u32> {
    let i = value_start(text, key)?;
    let b = text.as_bytes();
    let mut j = i;
    while j < b.len() && b[j].is_ascii_digit() {
        j += 1;
    }
    text.get(i..j)?.parse().ok()
}

// ───────────────────────── XXH3-64 增量（头部哈希） ─────────────────────────

pub struct Xxh3State {
    data: Vec<u8>,
}

impl Default for Xxh3State {
    fn default() -> Self {
        Self::new()
    }
}

impl Xxh3State {
    pub fn new() -> Self {
        Self { data: Vec::with_capacity(160) }
    }
    pub fn update(&mut self, d: &[u8]) {
        self.data.extend_from_slice(d);
    }
    pub fn digest(&self) -> u64 {
        xxhash_rust::xxh3::xxh3_64(&self.data)
    }
}
