//! 二进制解码：头部、块头、容器解压（raw / zstd / lz4）、页表条目、元数据 JSON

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

/// 头部槽：magic + header_size + XXH3(seq 之后的 [24,32) ∪ [32,128))
pub fn header(b: &[u8]) -> Option<Header> {
    if b.len() < HEADER_SIZE as usize || b[..8] != MAGIC {
        return None;
    }
    if rd_u16(b, 10) != HEADER_SIZE as u16 {
        return None;
    }
    let mut h = Xxh3State::new();
    h.update(&b[0..24]);
    h.update(&b[32..128]);
    if h.digest() != rd_u64(b, 24) {
        return None;
    }
    let version = rd_u16(b, 8);
    if version != FORMAT_VERSION {
        return None;
    }
    Some(Header {
        version,
        flags: rd_u32(b, 12),
        seq: rd_u64(b, 16),
        file_size: rd_u64(b, 32),
        meta_off: rd_u64(b, 40),
        meta_len: rd_u64(b, 48),
        cover_off: rd_u64(b, 56),
        cover_len: rd_u64(b, 64),
        table_off: rd_u64(b, 72),
        table_len: rd_u64(b, 80),
        page_count: rd_u32(b, 88),
        cover_present: b[92],
        cover_layer: b[93],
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
    // 加密文件：Shell 扩展一律回落默认图标（§6.1 / §9.3）
    match ccodec {
        0 => {
            if data.len() < raw_len {
                None
            } else {
                Some(data[..raw_len].to_vec())
            }
        }
        1 => zstd_decode(data, raw_len),
        2 => lz4_decode(data, raw_len),
        _ => None,
    }
}

fn zstd_decode(data: &[u8], raw_len: usize) -> Option<Vec<u8>> {
    let mut dec = ruzstd::decoding::StreamingDecoder::new(data).ok()?;
    let mut out = Vec::with_capacity(raw_len);
    std::io::Read::read_to_end(&mut dec, &mut out).ok()?;
    if out.len() != raw_len {
        return None;
    }
    Some(out)
}

/// LZ4 block 格式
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
        let offset = rd_u16(src, s) as usize;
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
    if d != raw_len {
        return None;
    }
    Some(dst)
}

// ───────────────────────── 元数据（极简 JSON 提取） ─────────────────────────
// 不引入 serde：只需提取少数字符串字段与 pageCount，避免增加 DLL 体积
pub fn metadata(raw: &[u8]) -> Meta {
    let text = String::from_utf8_lossy(raw);
    let text = text.strip_prefix('\u{feff}').unwrap_or(&text);
    let mut m = Meta::default();
    m.title = json_string(text, "title");
    m.series = json_string(text, "series");
    m.chapter = json_string(text, "chapter");
    m.description = json_string(text, "description");
    m.language = json_string(text, "language");
    m.reading_direction = json_string(text, "readingDirection");
    m.authors = json_string_array(text, "author");
    m.tags = json_string_array(text, "tags");
    m.page_count = json_u32(text, "pageCount");
    m
}

fn field_pos(text: &str, key: &str) -> Option<usize> {
    let pat = format!("\"{}\"", key);
    let i = text.find(&pat)?;
    let rest = &text[i + pat.len()..];
    let colon = rest.find(':')?;
    Some(i + pat.len() + colon + 1)
}

fn skip_ws(b: &[u8], mut i: usize) -> usize {
    while i < b.len() && (b[i] as char).is_whitespace() {
        i += 1;
    }
    i
}

pub fn json_string(text: &str, key: &str) -> Option<String> {
    let b = text.as_bytes();
    let mut i = skip_ws(b, field_pos(text, key)?);
    if *b.get(i)? != b'"' {
        return None;
    }
    i += 1;
    let mut out = String::new();
    while i < b.len() {
        match b[i] {
            b'"' => return Some(out),
            b'\\' => {
                i += 1;
                match *b.get(i)? {
                    b'n' => out.push('\n'),
                    b't' => out.push('\t'),
                    b'r' => out.push('\r'),
                    b'"' => out.push('"'),
                    b'\\' => out.push('\\'),
                    b'/' => out.push('/'),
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
                // 复制一个 UTF-8 字符
                let ch = text[i..].chars().next()?;
                out.push(ch);
                i += ch.len_utf8();
            }
        }
    }
    None
}

pub fn json_string_array(text: &str, key: &str) -> Vec<String> {
    let b = text.as_bytes();
    let Some(pos) = field_pos(text, key) else {
        return Vec::new();
    };
    let mut i = skip_ws(b, pos);
    if *b.get(i).unwrap_or(&0) != b'[' {
        return Vec::new();
    }
    i += 1;
    let mut out = Vec::new();
    loop {
        i = skip_ws(b, i);
        match *b.get(i).unwrap_or(&0) {
            b']' => break,
            b',' => {
                i += 1;
                continue;
            }
            b'"' => {
                let rest = &text[i..];
                if let Some(s) = json_string(&format!("{{\"v\":{}", rest.split(',').next().unwrap_or("")), "v") {
                    out.push(s);
                } else if let Some(s) = grab_string(rest) {
                    out.push(s);
                }
                // 跳过该字符串
                let mut j = i + 1;
                while j < b.len() {
                    if b[j] == b'\\' {
                        j += 2;
                        continue;
                    }
                    if b[j] == b'"' {
                        break;
                    }
                    j += 1;
                }
                i = j + 1;
            }
            _ => break,
        }
    }
    out
}

fn grab_string(s: &str) -> Option<String> {
    let b = s.as_bytes();
    if *b.first()? != b'"' {
        return None;
    }
    let mut out = String::new();
    let mut i = 1;
    while i < b.len() {
        match b[i] {
            b'"' => return Some(out),
            b'\\' => {
                i += 1;
                if let Some(c) = b.get(i) {
                    out.push(*c as char);
                }
                i += 1;
            }
            _ => {
                let ch = s[i..].chars().next()?;
                out.push(ch);
                i += ch.len_utf8();
            }
        }
    }
    None
}

pub fn json_u32(text: &str, key: &str) -> Option<u32> {
    let b = text.as_bytes();
    let i = skip_ws(b, field_pos(text, key)?);
    let mut j = i;
    while j < b.len() && b[j].is_ascii_digit() {
        j += 1;
    }
    text.get(i..j)?.parse().ok()
}

// ───────────────────────── XXH3-64（增量，头部哈希用） ─────────────────────────
pub struct Xxh3State {
    chunks: Vec<u8>,
}
impl Xxh3State {
    pub fn new() -> Self {
        Self { chunks: Vec::new() }
    }
    pub fn update(&mut self, d: &[u8]) {
        self.chunks.extend_from_slice(d);
    }
    pub fn digest(&self) -> u64 {
        xxhash_rust::xxh3::xxh3_64(&self.chunks)
    }
}
