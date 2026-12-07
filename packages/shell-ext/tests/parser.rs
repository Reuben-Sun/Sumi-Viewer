//! 解析器测试：直接读取 TS CLI 生成的真实 MCOMIC 文件（跨实现一致性）
//! 生成方式见 build.rs 说明；运行时若夹具缺失则跳过并给出提示。

use mcomic_shell::*;
use std::path::{Path, PathBuf};
use std::process::Command;

fn fixtures() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../.tmp/fixtures")
}

/// 用 TS CLI 生成夹具（需要仓库已 npm run build:cli）
fn ensure_fixture(name: &str) -> Option<PathBuf> {
    let p = fixtures().join(name);
    if p.exists() {
        return Some(p);
    }
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
    let cli = root.join("packages/cli/dist/mcomic.js");
    if !cli.exists() {
        eprintln!("skip: CLI 未构建（npm run build:cli）");
        return None;
    }
    std::fs::create_dir_all(fixtures()).ok()?;
    let src = root.join(".tmp/gen");
    let out = Command::new("node")
        .arg(&cli)
        .arg("pack")
        .arg(&src)
        .arg("-o")
        .arg(&p)
        .arg("--rtl")
        .arg("--title")
        .arg("测试漫画")
        .arg("--author")
        .arg("作者甲")
        .output();
    match out {
        Ok(o) if o.status.success() && p.exists() => Some(p),
        _ => None,
    }
}

fn gen_images(dir: &Path, n: usize) {
    std::fs::create_dir_all(dir).unwrap();
    for i in 1..=n {
        let p = dir.join(format!("第{i}页.png"));
        if p.exists() {
            continue;
        }
        // 最小合法 PNG：用 image crate 生成
        let mut img = image::RgbaImage::new(200, 300);
        for (x, y, px) in img.enumerate_pixels_mut() {
            *px = image::Rgba([(x % 256) as u8, (y % 256) as u8, ((x + y + i as u32) % 256) as u8, 255]);
        }
        img.save(&p).unwrap();
    }
}

#[test]
fn reads_header_meta_and_cover() {
    ensure_dir();
    gen_images(&PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../.tmp/gen"), 5);
    let Some(path) = ensure_fixture("basic.mcomic") else {
        eprintln!("skip: 无夹具");
        return;
    };
    let mut doc = Doc::open(&path).expect("open");
    assert_eq!(doc.page_count(), 5);
    assert_eq!(doc.header.version, 1);
    assert!(!doc.encrypted());
    {
        let m = doc.meta();
        assert_eq!(m.title.as_deref(), Some("测试漫画"));
        assert_eq!(m.authors, vec!["作者甲".to_string()]);
        assert_eq!(m.reading_direction.as_deref(), Some("rtl"));
    }
    let cover = doc.cover().expect("cover");
    let img = image::load_from_memory(&cover.bytes).expect("decode cover");
    assert!(img.width() > 0 && img.height() > 0);
    assert_eq!(doc.pages().len(), 5);
    let (w, h) = doc.page_size(0).expect("page size in table");
    assert_eq!((w, h), (200, 300));
}

#[test]
fn rejects_non_mcomic_and_tampered_header() {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../.tmp/tamper");
    std::fs::create_dir_all(&dir).unwrap();
    let junk = dir.join("junk.mcomic");
    std::fs::write(&junk, vec![7u8; 4096]).unwrap();
    assert!(Doc::open(&junk).is_none());

    let Some(path) = ensure_fixture("basic.mcomic") else {
        return;
    };
    let mut bytes = std::fs::read(&path).unwrap();
    bytes[92] ^= 0xff; // 篡改 header 内字段 → XXH3 校验失败，两槽都坏
    let bad = dir.join("bad-header.mcomic");
    std::fs::write(&bad, &bytes).unwrap();
    assert!(Doc::open(&bad).is_none());

    // 截断到只剩头部：能打开但没有封面
    let short = dir.join("short.mcomic");
    std::fs::write(&short, &bytes[..128]).unwrap();
    assert!(Doc::open(&short).is_none());
}

#[test]
fn corrupt_cover_falls_back_to_page_zero() {
    let Some(path) = ensure_fixture("basic.mcomic") else {
        return;
    };
    let mut bytes = std::fs::read(&path).unwrap();
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../.tmp/tamper");
    std::fs::create_dir_all(&dir).unwrap();
    // 破坏封面块数据（块头之后 64 字节处）
    let doc = Doc::open(&path).unwrap();
    let cover_off = doc.header.cover_off as usize;
    drop(doc);
    for b in &mut bytes[cover_off + 60..cover_off + 80] {
        *b ^= 0x5a;
    }
    let f = dir.join("bad-cover.mcomic");
    std::fs::write(&f, &bytes).unwrap();
    let mut d = Doc::open(&f).expect("header ok");
    // 封面块校验失败 → 回落页 0
    let c = d.cover().expect("fallback cover");
    let img = image::load_from_memory(&c.bytes).expect("page 0 decodable");
    assert_eq!(img.width(), 200);
}

#[test]
fn lz4_and_zstd_container_decode() {
    // lz4: literals "abcd" + match(offset 4, len 8) + literals "xy"
    let src = [0x44u8, 97, 98, 99, 100, 4, 0, 0x20, 120, 121];
    let out = decode::lz4_decode(&src, 14).expect("lz4");
    assert_eq!(std::str::from_utf8(&out).unwrap(), "abcdabcdabcdxy");
    assert!(decode::lz4_decode(&src, 15).is_none());

    // zstd 由 CLI 写出的 metadata/page table 覆盖（见 reads_header_meta_and_cover）
}

#[test]
fn metadata_json_edge_cases() {
    let m = decode::metadata(br#"{"title":"A\"B\\C","author":["x","y,z"],"pageCount":42,"tags":[],"series":""}"#);
    assert_eq!(m.title.as_deref(), Some("A\"B\\C"));
    assert_eq!(m.authors, vec!["x", "y,z"]);
    assert_eq!(m.page_count, Some(42));
    assert!(m.tags.is_empty());
    assert_eq!(m.series, None);

    let m2 = decode::metadata(b"\xef\xbb\xbf{\"title\":\"BOM\",\"pageCount\": 7 }");
    assert_eq!(m2.title.as_deref(), Some("BOM"));
    assert_eq!(m2.page_count, Some(7));

    let m3 = decode::metadata(b"not json");
    assert!(m3.title.is_none());
}

#[test]
fn fast_save_version_is_read() {
    // 用 CLI 做一次 Fast Save 后，解析器应读到更高 seq（活动槽 B）
    let Some(path) = ensure_fixture("basic.mcomic") else {
        return;
    };
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../.tmp/fs");
    std::fs::create_dir_all(&dir).unwrap();
    let copy = dir.join("edit.mcomic");
    std::fs::copy(&path, &copy).unwrap();
    let cli = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../packages/cli/dist/mcomic.js");
    let out = Command::new("node")
        .arg(&cli)
        .arg("edit")
        .arg(&copy)
        .arg("--remove")
        .arg("1")
        .arg("--save")
        .output()
        .expect("cli");
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));

    let mut doc = Doc::open(&copy).unwrap();
    assert_eq!(doc.page_count(), 4);
    assert_eq!(doc.header.seq, 2);
    assert!(doc.cover().is_some());
    let (w, h) = doc.page_size(0).unwrap();
    assert_eq!((w, h), (200, 300));
}

#[test]
fn preview_pages_are_decodable() {
    let Some(path) = ensure_fixture("basic.mcomic") else {
        return;
    };
    let mut doc = Doc::open(&path).unwrap();
    let pages = doc.preview_pages(3);
    assert_eq!(pages.len(), 3);
    for p in pages {
        let img = image::load_from_memory(&p).expect("decode");
        assert_eq!((img.width(), img.height()), (200, 300));
    }
}

fn ensure_dir() {
    let _ = std::fs::create_dir_all(fixtures());
}
