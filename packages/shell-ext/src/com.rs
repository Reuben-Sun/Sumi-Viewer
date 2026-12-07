//! Windows Shell 集成（设计文档 §7.2）
//!
//! - `IThumbnailProvider`：资源管理器大图标/超大图标视图缩略图；同时实现
//!   `IInitializeWithStream`（网盘占位文件）与 `IInitializeWithFile`
//! - `IPreviewHandler`：预览窗格，轻量浏览（封面 + 前 3 页 + 页数）
//! - `IPropertyStore`：System.Title / Author / Keywords / Subject / Comment / PageCount
//!
//! 线程模型：Explorer 在 dllhost.exe 内多线程并发调用，因此**不使用全局可变业务状态**；
//! 每个 COM 对象自带数据，绘制数据以窗口句柄为键存放，资源在 Drop/Unload 时释放。

#![allow(non_snake_case)]

use std::path::PathBuf;
use std::sync::{Mutex, Once};

use windows::core::{implement, Interface, Ref, Result as WinResult, GUID, PCWSTR};
use windows::Win32::Foundation::{
    COLORREF, E_FAIL, E_NOTIMPL, E_POINTER, HWND, LPARAM, LRESULT, PROPERTYKEY, RECT, S_FALSE, S_OK,
    WPARAM, CLASS_E_NOAGGREGATION, E_INVALIDARG, HINSTANCE,
};
use windows::Win32::Graphics::Gdi::{
    BeginPaint, BitBlt, CreateCompatibleDC, CreateDIBSection, CreateFontW, CreateSolidBrush, DeleteDC,
    DeleteObject, EndPaint, FillRect, GetDC, InvalidateRect, ReleaseDC, SelectObject, SetBkMode,
    SetStretchBltMode, SetTextColor, StretchBlt, TextOutW, UpdateWindow, BITMAPINFO, BI_RGB,
    CLEARTYPE_QUALITY, DEFAULT_CHARSET, DIB_RGB_COLORS, FW_SEMIBOLD, HBITMAP, HDC, HFONT, HGDIOBJ,
    HALFTONE, PAINTSTRUCT, SRCCOPY, TRANSPARENT,
};
use windows::Win32::System::Com::StructuredStorage::PROPVARIANT;
use windows::Win32::System::Variant::VARIANT;
use windows::Win32::System::Com::{IClassFactory, IClassFactory_Impl, IStream, STATFLAG_NONAME, STATSTG, STREAM_SEEK_SET};
use windows::Win32::System::Ole::IOleWindow;
use windows::Win32::UI::Shell::PropertiesSystem::{
    IInitializeWithFile, IInitializeWithFile_Impl, IInitializeWithStream, IInitializeWithStream_Impl,
    IPropertyStore, IPropertyStore_Impl,
};
use windows::Win32::UI::Shell::{
    IPreviewHandler, IPreviewHandler_Impl, IThumbnailProvider, IThumbnailProvider_Impl, SHStrDupW,
    WTSAT_ARGB, WTS_ALPHATYPE,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DestroyWindow, GetClientRect, MoveWindow, RegisterClassW, CS_HREDRAW,
    CS_VREDRAW, MSG, WM_ERASEBKGND, WM_PAINT, WM_SIZE, WNDCLASSW, WS_CHILD, WS_VISIBLE,
};

use crate::Doc;

// ───────────────────────── 数据源 ─────────────────────────

#[derive(Clone)]
enum Src {
    Path(PathBuf),
    Bytes(Vec<u8>),
}

impl Src {
    fn doc(&self) -> Option<Doc> {
        match self {
            Src::Path(p) => Doc::open(p),
            Src::Bytes(b) => Doc::open_bytes(b.clone()),
        }
    }
}

fn read_stream(stream: &IStream) -> Option<Vec<u8>> {
    unsafe {
        let mut stat = STATSTG::default();
        if stream.Stat(&mut stat, STATFLAG_NONAME).is_err() {
            return None;
        }
        let size = stat.cbSize as usize;
        if size == 0 || size > 512 * 1024 * 1024 {
            return None;
        }
        if stream.Seek(0, STREAM_SEEK_SET, None).is_err() {
            return None;
        }
        let mut out = vec![0u8; size];
        let mut read = 0usize;
        while read < size {
            let mut n = 0u32;
            if stream
                .Read(out[read..].as_mut_ptr() as *mut _, (size - read) as u32, Some(&mut n))
                .is_err()
            {
                break;
            }
            if n == 0 {
                break;
            }
            read += n as usize;
        }
        out.truncate(read);
        (!out.is_empty()).then_some(out)
    }
}

/// IInitializeWithStream + IInitializeWithFile 的公共实现
struct Init {
    src: Mutex<Option<Src>>,
}

impl Init {
    fn new() -> Self {
        Self {
            src: Mutex::new(None),
        }
    }
    fn set_stream(&self, s: Ref<IStream>) -> WinResult<()> {
        let stream = s.ok()?.clone();
        let bytes = read_stream(&stream).ok_or_else(|| windows::core::Error::from(E_FAIL))?;
        *self.src.lock().unwrap() = Some(Src::Bytes(bytes));
        Ok(())
    }
    fn set_file(&self, p: &PCWSTR) -> WinResult<()> {
        let path = unsafe { p.to_string() }.map_err(|_| windows::core::Error::from(E_INVALIDARG))?;
        *self.src.lock().unwrap() = Some(Src::Path(PathBuf::from(path)));
        Ok(())
    }
    fn peek(&self) -> Option<Src> {
        self.src.lock().ok()?.clone()
    }
}

// ───────────────────────── 位图工具 ─────────────────────────

#[derive(Clone)]
pub(crate) struct Bitmap32 {
    pub width: i32,
    pub height: i32,
    /// BGRA，自顶向下
    pub pixels: Vec<u8>,
}

pub(crate) fn decode_to_bitmap(bytes: &[u8]) -> Option<Bitmap32> {
    let img = image::load_from_memory(bytes).ok()?.to_rgba8();
    let (width, height) = (img.width() as i32, img.height() as i32);
    let mut pixels = img.into_raw();
    for px in pixels.chunks_exact_mut(4) {
        px.swap(0, 2); // RGBA → BGRA
    }
    Some(Bitmap32 {
        width,
        height,
        pixels,
    })
}

pub(crate) fn fit_size(w: i32, h: i32, max_w: i32, max_h: i32) -> (i32, i32) {
    if w <= 0 || h <= 0 || max_w <= 0 || max_h <= 0 {
        return (w.max(1), h.max(1));
    }
    let s = (max_w as f32 / w as f32).min(max_h as f32 / h as f32);
    if s >= 1.0 {
        return (w, h);
    }
    (
        ((w as f32 * s).round() as i32).max(1),
        ((h as f32 * s).round() as i32).max(1),
    )
}

pub(crate) fn resize_bgra(src: &Bitmap32, w: i32, h: i32) -> Bitmap32 {
    if src.width == w && src.height == h {
        return src.clone();
    }
    let mut out = vec![0u8; (w * h * 4) as usize];
    let (sw, sh) = (src.width as f32, src.height as f32);
    for y in 0..h {
        let sy = ((y as f32 + 0.5) * sh / h as f32).floor().min(sh - 1.0) as i32;
        for x in 0..w {
            let sx = ((x as f32 + 0.5) * sw / w as f32).floor().min(sw - 1.0) as i32;
            let si = ((sy * src.width + sx) * 4) as usize;
            let di = ((y * w + x) * 4) as usize;
            out[di..di + 4].copy_from_slice(&src.pixels[si..si + 4]);
        }
    }
    Bitmap32 {
        width: w,
        height: h,
        pixels: out,
    }
}

/// 32bpp 自顶向下 DIB（调用方 DeleteObject 释放）
pub(crate) fn to_hbitmap(img: &Bitmap32) -> Option<HBITMAP> {
    unsafe {
        let mut bmi = BITMAPINFO::default();
        bmi.bmiHeader.biSize = std::mem::size_of::<windows::Win32::Graphics::Gdi::BITMAPINFOHEADER>() as u32;
        bmi.bmiHeader.biWidth = img.width;
        bmi.bmiHeader.biHeight = -img.height;
        bmi.bmiHeader.biPlanes = 1;
        bmi.bmiHeader.biBitCount = 32;
        bmi.bmiHeader.biCompression = BI_RGB.0;
        let screen = GetDC(None);
        let dc = CreateCompatibleDC(Some(screen));
        let mut bits: *mut core::ffi::c_void = std::ptr::null_mut();
        let bmp = CreateDIBSection(Some(dc), &bmi, DIB_RGB_COLORS, &mut bits, None, 0).ok()?;
        if !bits.is_null() {
            std::ptr::copy_nonoverlapping(img.pixels.as_ptr(), bits as *mut u8, img.pixels.len());
        }
        let _ = DeleteDC(dc);
        ReleaseDC(None, screen);
        Some(bmp)
    }
}

// ───────────────────────── IThumbnailProvider ─────────────────────────

#[implement(IThumbnailProvider, IInitializeWithStream, IInitializeWithFile)]
pub struct ThumbnailProvider {
    init: Init,
}

impl ThumbnailProvider {
    pub fn new() -> Self {
        Self { init: Init::new() }
    }
}

impl Default for ThumbnailProvider {
    fn default() -> Self {
        Self::new()
    }
}

impl IInitializeWithStream_Impl for ThumbnailProvider_Impl {
    fn Initialize(&self, pstream: Ref<IStream>, _grfmode: u32) -> WinResult<()> {
        self.init.set_stream(pstream)
    }
}

impl IInitializeWithFile_Impl for ThumbnailProvider_Impl {
    fn Initialize(&self, pszfilepath: &PCWSTR, _grfmode: u32) -> WinResult<()> {
        self.init.set_file(pszfilepath)
    }
}

impl IThumbnailProvider_Impl for ThumbnailProvider_Impl {
    fn GetThumbnail(&self, cx: u32, phbmp: *mut HBITMAP, pdwalpha: *mut WTS_ALPHATYPE) -> WinResult<()> {
        if phbmp.is_null() || pdwalpha.is_null() {
            return Err(E_POINTER.into());
        }
        let fail = || windows::core::Error::from(E_FAIL);
        let Some(mut doc) = self.init.peek().and_then(|s| s.doc()) else {
            return Err(fail());
        };
        let Some(cover) = doc.cover() else {
            return Err(fail());
        };
        let Some(img) = decode_to_bitmap(&cover.bytes) else {
            return Err(fail());
        };
        let side = (cx.max(16)) as i32;
        let (w, h) = fit_size(img.width, img.height, side, side);
        let scaled = resize_bgra(&img, w, h);
        let Some(bmp) = to_hbitmap(&scaled) else {
            return Err(fail());
        };
        unsafe {
            *phbmp = bmp;
            *pdwalpha = WTSAT_ARGB;
        }
        Ok(())
    }
}

// ───────────────────────── IPropertyStore ─────────────────────────

const FMTID_SUMMARY: GUID = GUID::from_u128(0xf29f85e0_4ff9_1068_ab91_08002b27b3d9);
const FMTID_CORE: GUID = GUID::from_u128(0x28636aa6_953d_11d2_b5d6_00c04fd918d0);
const FMTID_SHARED: GUID = GUID::from_u128(0xb725f130_47ef_101a_a5f1_02608c9eebac);

const PKEY_TITLE: PROPERTYKEY = PROPERTYKEY { fmtid: FMTID_SUMMARY, pid: 2 };
const PKEY_SUBJECT: PROPERTYKEY = PROPERTYKEY { fmtid: FMTID_SUMMARY, pid: 3 };
const PKEY_AUTHOR: PROPERTYKEY = PROPERTYKEY { fmtid: FMTID_SUMMARY, pid: 4 };
const PKEY_KEYWORDS: PROPERTYKEY = PROPERTYKEY { fmtid: FMTID_SUMMARY, pid: 5 };
const PKEY_COMMENT: PROPERTYKEY = PROPERTYKEY { fmtid: FMTID_SUMMARY, pid: 6 };
const PKEY_PAGE_COUNT: PROPERTYKEY = PROPERTYKEY { fmtid: FMTID_SHARED, pid: 24 };
const PKEY_ITEM_TYPE_TEXT: PROPERTYKEY = PROPERTYKEY { fmtid: FMTID_CORE, pid: 4 };

enum Val {
    Str(String),
    Int(i32),
}

fn to_propvariant(v: &Val) -> WinResult<PROPVARIANT> {
    let mut out = PROPVARIANT::default();
    unsafe {
        match v {
            Val::Str(s) => {
                let wide: Vec<u16> = s.encode_utf16().chain(std::iter::once(0)).collect();
                let p = SHStrDupW(PCWSTR(wide.as_ptr()))?;
                let inner = &mut *(&mut out as *mut PROPVARIANT as *mut VARIANT);
                std::ptr::write(
                    &mut inner.Anonymous,
                    windows::Win32::System::Variant::VARIANT_0 {
                        Anonymous: std::mem::ManuallyDrop::new(
                            windows::Win32::System::Variant::VARIANT_0_0 {
                                vt: windows::Win32::System::Variant::VT_LPWSTR,
                                wReserved1: 0,
                                wReserved2: 0,
                                wReserved3: 0,
                                Anonymous: windows::Win32::System::Variant::VARIANT_0_0_0 { llVal: p.0 as i64 },
                            },
                        ),
                    },
                );
            }
            Val::Int(i) => {
                let inner = &mut *(&mut out as *mut PROPVARIANT as *mut VARIANT);
                std::ptr::write(
                    &mut inner.Anonymous,
                    windows::Win32::System::Variant::VARIANT_0 {
                        Anonymous: std::mem::ManuallyDrop::new(
                            windows::Win32::System::Variant::VARIANT_0_0 {
                                vt: windows::Win32::System::Variant::VT_I4,
                                wReserved1: 0,
                                wReserved2: 0,
                                wReserved3: 0,
                                Anonymous: windows::Win32::System::Variant::VARIANT_0_0_0 { lVal: *i },
                            },
                        ),
                    },
                );
            }
        }
    }
    Ok(out)
}

#[implement(IPropertyStore, IInitializeWithStream, IInitializeWithFile)]
pub struct MetaStore {
    init: Init,
    values: Mutex<Vec<(PROPERTYKEY, Val)>>,
    loaded: Mutex<bool>,
}

impl MetaStore {
    pub fn new() -> Self {
        Self {
            init: Init::new(),
            values: Mutex::new(Vec::new()),
            loaded: Mutex::new(false),
        }
    }

    fn ensure(&self) {
        let mut loaded = self.loaded.lock().unwrap();
        if *loaded {
            return;
        }
        *loaded = true;
        let Some(mut doc) = self.init.peek().and_then(|s| s.doc()) else {
            return;
        };
        let m = doc.meta().clone();
        let count = doc.page_count();
        let mut v = Vec::new();
        if let Some(t) = m.title {
            v.push((PKEY_TITLE, Val::Str(t)));
        }
        if !m.authors.is_empty() {
            v.push((PKEY_AUTHOR, Val::Str(m.authors.join("; "))));
        }
        if !m.tags.is_empty() {
            v.push((PKEY_KEYWORDS, Val::Str(m.tags.join("; "))));
        }
        if let Some(s) = m.series {
            v.push((PKEY_SUBJECT, Val::Str(s)));
        }
        if let Some(d) = m.description {
            v.push((PKEY_COMMENT, Val::Str(d)));
        }
        v.push((PKEY_ITEM_TYPE_TEXT, Val::Str("漫画".into())));
        v.push((PKEY_PAGE_COUNT, Val::Int(count as i32)));
        *self.values.lock().unwrap() = v;
    }
}

impl Default for MetaStore {
    fn default() -> Self {
        Self::new()
    }
}

impl IInitializeWithStream_Impl for MetaStore_Impl {
    fn Initialize(&self, pstream: Ref<IStream>, _grfmode: u32) -> WinResult<()> {
        self.init.set_stream(pstream)
    }
}

impl IInitializeWithFile_Impl for MetaStore_Impl {
    fn Initialize(&self, pszfilepath: &PCWSTR, _grfmode: u32) -> WinResult<()> {
        self.init.set_file(pszfilepath)
    }
}

impl IPropertyStore_Impl for MetaStore_Impl {
    fn GetCount(&self) -> WinResult<u32> {
        self.ensure();
        Ok(self.values.lock().unwrap().len() as u32)
    }

    fn GetAt(&self, iprop: u32, pkey: *mut PROPERTYKEY) -> WinResult<()> {
        if pkey.is_null() {
            return Err(E_POINTER.into());
        }
        self.ensure();
        let v = self.values.lock().unwrap();
        match v.get(iprop as usize) {
            Some((k, _)) => {
                unsafe { *pkey = *k };
                Ok(())
            }
            None => Err(E_INVALIDARG.into()),
        }
    }

    fn GetValue(&self, key: *const PROPERTYKEY) -> WinResult<PROPVARIANT> {
        if key.is_null() {
            return Err(E_POINTER.into());
        }
        self.ensure();
        let k = unsafe { *key };
        let v = self.values.lock().unwrap();
        for (pk, val) in v.iter() {
            if pk.fmtid == k.fmtid && pk.pid == k.pid {
                return to_propvariant(val);
            }
        }
        Err(E_FAIL.into())
    }

    fn SetValue(&self, _key: *const PROPERTYKEY, _propvar: *const PROPVARIANT) -> WinResult<()> {
        Err(E_NOTIMPL.into())
    }

    fn Commit(&self) -> WinResult<()> {
        Err(E_NOTIMPL.into())
    }
}

// ───────────────────────── IPreviewHandler ─────────────────────────

struct PreviewState {
    child: HWND,
    snap: Snapshot,
}

#[derive(Clone, Default)]
struct Snapshot {
    pages: Vec<Bitmap32>,
    title: String,
    page_count: u32,
}

#[implement(IPreviewHandler, IInitializeWithStream, IInitializeWithFile, IOleWindow)]
pub struct PreviewHandler {
    init: Init,
    state: Mutex<Option<PreviewState>>,
}

impl PreviewHandler {
    pub fn new() -> Self {
        Self {
            init: Init::new(),
            state: Mutex::new(None),
        }
    }
}

impl Default for PreviewHandler {
    fn default() -> Self {
        Self::new()
    }
}

impl IInitializeWithStream_Impl for PreviewHandler_Impl {
    fn Initialize(&self, pstream: Ref<IStream>, _grfmode: u32) -> WinResult<()> {
        self.init.set_stream(pstream)
    }
}

impl IInitializeWithFile_Impl for PreviewHandler_Impl {
    fn Initialize(&self, pszfilepath: &PCWSTR, _grfmode: u32) -> WinResult<()> {
        self.init.set_file(pszfilepath)
    }
}

impl windows::Win32::System::Ole::IOleWindow_Impl for PreviewHandler_Impl {
    fn GetWindow(&self) -> WinResult<HWND> {
        Ok(self
            .state
            .lock()
            .unwrap()
            .as_ref()
            .map(|s| s.child)
            .unwrap_or_default())
    }
    fn ContextSensitiveHelp(&self, _fenter: windows::core::BOOL) -> WinResult<()> {
        Err(E_NOTIMPL.into())
    }
}

impl IPreviewHandler_Impl for PreviewHandler_Impl {
    fn SetWindow(&self, hwnd: HWND, prc: *const RECT) -> WinResult<()> {
        ensure_class();
        unsafe {
            let child = CreateWindowExW(
                Default::default(),
                PCWSTR(CLASS_NAME.as_ptr()),
                PCWSTR::null(),
                WS_CHILD | WS_VISIBLE,
                0,
                0,
                100,
                100,
                Some(hwnd),
                None,
                None,
                None,
            )?;
            let mut st = self.state.lock().unwrap();
            if let Some(old) = st.as_ref() {
                if !old.child.is_invalid() {
                    let _ = DestroyWindow(old.child);
                }
            }
            *st = Some(PreviewState {
                child,
                snap: Snapshot::default(),
            });
            if !prc.is_null() {
                let r = *prc;
                let _ = MoveWindow(
                    child,
                    0,
                    0,
                    (r.right - r.left).max(1),
                    (r.bottom - r.top).max(1),
                    true,
                );
            }
        }
        Ok(())
    }

    fn SetRect(&self, prc: *const RECT) -> WinResult<()> {
        if prc.is_null() {
            return Ok(());
        }
        if let Some(st) = self.state.lock().unwrap().as_ref() {
            let r = unsafe { *prc };
            unsafe {
                let _ = MoveWindow(
                    st.child,
                    0,
                    0,
                    (r.right - r.left).max(1),
                    (r.bottom - r.top).max(1),
                    true,
                );
            }
        }
        Ok(())
    }

    fn DoPreview(&self) -> WinResult<()> {
        let src = self.init.peek().ok_or_else(|| windows::core::Error::from(E_FAIL))?;
        let mut doc = src.doc().ok_or_else(|| windows::core::Error::from(E_FAIL))?;
        let title = doc.meta().title.clone().unwrap_or_default();
        let page_count = doc.page_count();
        let mut pages = Vec::new();
        if let Some(c) = doc.cover() {
            if let Some(b) = decode_to_bitmap(&c.bytes) {
                pages.push(b);
            }
        }
        for raw in doc.preview_pages(3) {
            if let Some(b) = decode_to_bitmap(&raw) {
                pages.push(b);
            }
        }
        let mut guard = self.state.lock().unwrap();
        let Some(st) = guard.as_mut() else {
            return Ok(());
        };
        st.snap = Snapshot {
            pages,
            title,
            page_count,
        };
        store_snapshot(st.child, st.snap.clone());
        unsafe {
            let _ = InvalidateRect(Some(st.child), None, true);
            let _ = UpdateWindow(st.child);
        }
        Ok(())
    }

    fn Unload(&self) -> WinResult<()> {
        let mut g = self.state.lock().unwrap();
        if let Some(st) = g.take() {
            unsafe {
                let _ = DestroyWindow(st.child);
            }
        }
        Ok(())
    }

    fn SetFocus(&self) -> WinResult<()> {
        Ok(())
    }
    fn QueryFocus(&self) -> WinResult<HWND> {
        Err(E_NOTIMPL.into())
    }
    fn TranslateAccelerator(&self, _pmsg: *const MSG) -> WinResult<()> {
        Err(S_FALSE.into())
    }
}

// ───────────────────────── 预览子窗口 ─────────────────────────

const CLASS_NAME: [u16; 22] = {
    let s = b"SumiMComicPreview";
    let mut buf = [0u16; 22];
    let mut i = 0;
    while i < s.len() {
        buf[i] = s[i] as u16;
        i += 1;
    }
    buf
};

static CLASS_REG: Once = Once::new();

fn ensure_class() {
    CLASS_REG.call_once(|| unsafe {
        let mut wc = WNDCLASSW::default();
        wc.style = CS_HREDRAW | CS_VREDRAW;
        wc.lpfnWndProc = Some(preview_proc);
        wc.hInstance = HINSTANCE::default();
        wc.lpszClassName = PCWSTR(CLASS_NAME.as_ptr());
        wc.hbrBackground = CreateSolidBrush(COLORREF(0x00141414));
        RegisterClassW(&wc);
    });
}

/// 窗口 → 预览数据（以窗口句柄为键；多实例并发安全）
static SNAPSHOTS: Mutex<Vec<(usize, Snapshot)>> = Mutex::new(Vec::new());

fn with_snapshot<R>(hwnd: HWND, f: impl FnOnce(Option<&Snapshot>) -> R) -> R {
    match SNAPSHOTS.lock() {
        Ok(g) => {
            let s = g.iter().find(|(h, _)| *h == hwnd.0 as usize).map(|(_, s)| s);
            f(s)
        }
        Err(_) => f(None),
    }
}

fn store_snapshot(hwnd: HWND, snap: Snapshot) {
    if let Ok(mut g) = SNAPSHOTS.lock() {
        g.retain(|(h, _)| *h != hwnd.0 as usize);
        g.push((hwnd.0 as usize, snap));
        // 防御：最多保留 16 个（正常只有 1 个预览窗格）
        while g.len() > 16 {
            g.remove(0);
        }
    }
}

extern "system" fn preview_proc(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    unsafe {
        match msg {
            WM_PAINT => {
                let mut ps = PAINTSTRUCT::default();
                let hdc = BeginPaint(hwnd, &mut ps);
                paint(hwnd, hdc);
                let _ = EndPaint(hwnd, &ps);
                LRESULT(0)
            }
            WM_ERASEBKGND => LRESULT(1),
            WM_SIZE => {
                let _ = InvalidateRect(Some(hwnd), None, true);
                LRESULT(0)
            }
            _ => DefWindowProcW(hwnd, msg, w, l),
        }
    }
}

unsafe fn paint(hwnd: HWND, hdc: HDC) {
    let mut rc = RECT::default();
    let _ = GetClientRect(hwnd, &mut rc);
    let w = (rc.right - rc.left).max(1);
    let h = (rc.bottom - rc.top).max(1);
    let bg = CreateSolidBrush(COLORREF(0x00141414));
    FillRect(hdc, &rc, bg);
    let _ = DeleteObject(bg.into());

    let snap = with_snapshot(hwnd, |s| s.cloned());
    let Some(snap) = snap else {
        text(hdc, 16, h / 2 - 12, "MCOMIC", 22, true);
        return;
    };
    if snap.pages.is_empty() {
        text(hdc, 16, h / 2 - 12, "无法读取预览", 20, false);
        return;
    }

    let pad = 16;
    let info_h = 34;
    let area_h = (h - pad * 2 - info_h).max(40);
    let hero_w = (((w - pad * 4) as f32) * 0.58).max(40.0) as i32;
    let col_w = (w - pad * 3 - hero_w).max(40);

    let hero = &snap.pages[0];
    let (hw_, hh_) = fit_size(hero.width, hero.height, hero_w.max(20), area_h);
    blit(hdc, hero, pad + (hero_w - hw_) / 2, pad + (area_h - hh_) / 2, hw_, hh_);

    let thumbs: Vec<&Bitmap32> = snap.pages.iter().skip(1).take(3).collect();
    let n = thumbs.len() as i32;
    if n > 0 {
        let slot_h = ((area_h - 8 * (n - 1)) / n).max(20);
        for (i, t) in thumbs.iter().enumerate() {
            let y = pad + i as i32 * (slot_h + 8);
            let (tw, th) = fit_size(t.width, t.height, col_w, slot_h);
            blit(hdc, t, pad * 2 + hero_w, y + (slot_h - th) / 2, tw, th);
        }
    }

    let info = if snap.page_count > 0 {
        format!("{}  ·  {} 页", snap.title, snap.page_count)
    } else {
        snap.title.clone()
    };
    text(hdc, pad, h - info_h + 8, &info, 20, true);
}

unsafe fn blit(hdc: HDC, img: &Bitmap32, x: i32, y: i32, w: i32, h: i32) {
    let Some(bmp) = to_hbitmap(img) else {
        return;
    };
    let mem = CreateCompatibleDC(Some(hdc));
    let old = SelectObject(mem, bmp.into());
    SetStretchBltMode(hdc, HALFTONE);
    let _ = StretchBlt(
        hdc,
        x,
        y,
        w,
        h,
        Some(mem),
        0,
        0,
        img.width,
        img.height,
        SRCCOPY,
    );
    let _ = BitBlt(hdc, x, y, w, h, Some(mem), 0, 0, SRCCOPY);
    SelectObject(mem, old);
    let _ = DeleteDC(mem);
    let _ = DeleteObject(bmp.into());
}

unsafe fn text(hdc: HDC, x: i32, y: i32, s: &str, px: i32, bold: bool) {
    SetBkMode(hdc, TRANSPARENT);
    SetTextColor(hdc, COLORREF(0x00E0E0E4));
    let font: HFONT = CreateFontW(
        -px,
        0,
        0,
        0,
        if bold { FW_SEMIBOLD.0 as i32 } else { 400 },
        0,
        0,
        0,
        DEFAULT_CHARSET,
        Default::default(),
        Default::default(),
        CLEARTYPE_QUALITY,
        Default::default(),
        PCWSTR::null(),
    );
    if font.is_invalid() {
        return;
    }
    let old: HGDIOBJ = SelectObject(hdc, font.into());
    let wide: Vec<u16> = s.encode_utf16().collect();
    let _ = TextOutW(hdc, x, y, &wide);
    SelectObject(hdc, old);
    let _ = DeleteObject(font.into());
}

// ───────────────────────── 类工厂与导出 ─────────────────────────

pub const CLSID_THUMBNAIL: GUID = GUID::from_u128(0x9d2b7c31_4a55_4f0e_9f8e_51b0c2a3d701);
pub const CLSID_PREVIEW: GUID = GUID::from_u128(0x9d2b7c31_4a55_4f0e_9f8e_51b0c2a3d702);
pub const CLSID_PROPS: GUID = GUID::from_u128(0x9d2b7c31_4a55_4f0e_9f8e_51b0c2a3d703);

enum Kind {
    Thumb,
    Preview,
    Props,
}

impl Kind {
    fn make(&self) -> windows::core::IUnknown {
        match self {
            Kind::Thumb => ThumbnailProvider::new().into(),
            Kind::Preview => PreviewHandler::new().into(),
            Kind::Props => MetaStore::new().into(),
        }
    }
}

#[implement(IClassFactory)]
pub struct Factory {
    kind: Kind,
}

impl IClassFactory_Impl for Factory_Impl {
    fn CreateInstance(
        &self,
        punkouter: Ref<windows::core::IUnknown>,
        riid: *const GUID,
        ppv: *mut *mut core::ffi::c_void,
    ) -> WinResult<()> {
        if ppv.is_null() {
            return Err(E_POINTER.into());
        }
        unsafe {
            *ppv = std::ptr::null_mut();
        }
        if punkouter.as_ref().is_some() {
            return Err(CLASS_E_NOAGGREGATION.into());
        }
        let obj = self.kind.make();
        unsafe { obj.query(riid, ppv).ok() }
    }

    fn LockServer(&self, _flock: windows::core::BOOL) -> WinResult<()> {
        Ok(())
    }
}

#[no_mangle]
pub extern "system" fn DllGetClassObject(
    rclsid: *const GUID,
    riid: *const GUID,
    ppv: *mut *mut core::ffi::c_void,
) -> windows::core::HRESULT {
    if rclsid.is_null() || ppv.is_null() {
        return E_POINTER;
    }
    let clsid = unsafe { *rclsid };
    let kind = if clsid == CLSID_THUMBNAIL {
        Kind::Thumb
    } else if clsid == CLSID_PREVIEW {
        Kind::Preview
    } else if clsid == CLSID_PROPS {
        Kind::Props
    } else {
        return windows::Win32::Foundation::CLASS_E_CLASSNOTAVAILABLE;
    };
    let factory: windows::core::IUnknown = Factory { kind }.into();
    unsafe { factory.query(riid, ppv) }
}

#[no_mangle]
pub extern "system" fn DllCanUnloadNow() -> windows::core::HRESULT {
    S_OK
}

