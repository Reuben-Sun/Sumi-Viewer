//! C ABI 导出：给非 Rust 宿主使用（macOS Quick Look 扩展的 Swift 侧、调试用的 C 程序）。
//!
//! 约定：
//! - 失败一律返回 NULL / -1，不把 panic 抛给宿主（crate 是 `panic = "abort"`）
//! - 返回的字节由调用方通过 `mcomic_free_bytes` 释放，`len` 必须原样传回
//! - 路径按 UTF-8 C 字符串解释

use std::ffi::c_char;
use std::os::raw::c_int;
use std::path::Path;

use crate::Doc;

fn empty(out_len: *mut usize) -> *mut u8 {
    if !out_len.is_null() {
        unsafe { *out_len = 0 };
    }
    std::ptr::null_mut()
}

fn export_vec(v: Vec<u8>, out_len: *mut usize) -> *mut u8 {
    if v.is_empty() {
        return empty(out_len);
    }
    let boxed = v.into_boxed_slice();
    let len = boxed.len();
    let ptr = Box::into_raw(boxed) as *mut u8;
    if !out_len.is_null() {
        unsafe { *out_len = len };
    }
    ptr
}

fn open_doc(path: *const c_char) -> Option<Doc> {
    if path.is_null() {
        return None;
    }
    let s = unsafe { std::ffi::CStr::from_ptr(path) }.to_str().ok()?;
    Doc::open(Path::new(s))
}

/// 封面图像字节（已是 WebP/PNG/JPEG 等可解码格式；无内联封面时回落第 1 页）。
/// 加密文件返回 NULL。
#[no_mangle]
pub extern "C" fn mcomic_cover_bytes(path: *const c_char, out_len: *mut usize) -> *mut u8 {
    match open_doc(path).and_then(|mut d| d.cover()) {
        Some(c) => export_vec(c.bytes, out_len),
        None => empty(out_len),
    }
}

/// 第 `index` 页（0 基）的图像字节
#[no_mangle]
pub extern "C" fn mcomic_page_bytes(path: *const c_char, index: u32, out_len: *mut usize) -> *mut u8 {
    match open_doc(path).and_then(|mut d| d.page_bytes(index as usize)) {
        Some(b) => export_vec(b, out_len),
        None => empty(out_len),
    }
}

/// 页数；打不开返回 -1
#[no_mangle]
pub extern "C" fn mcomic_page_count(path: *const c_char) -> c_int {
    match open_doc(path) {
        Some(d) => d.page_count() as c_int,
        None => -1,
    }
}

/// 释放 `mcomic_*_bytes` 返回的缓冲区
#[no_mangle]
pub extern "C" fn mcomic_free_bytes(ptr: *mut u8, len: usize) {
    if ptr.is_null() || len == 0 {
        return;
    }
    unsafe {
        drop(Vec::from_raw_parts(ptr, len, len));
    }
}

// 注意：不要给这些导出函数加 #[used] 静态表 —— 函数指针不是 Sync，共享静态装不下。
// 静态库用 Cargo 的 quicklook profile（lto = false）构建，符号本来就会保留。
