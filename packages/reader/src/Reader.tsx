import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { PageCache, type CachedPage } from './cache';
import { addBookmark, isBookmarked, removeBookmark, toggleBookmark } from './bookmarks';
import { setExternalNav } from './external';
import { parsePageInput } from './jump';
import type { BookSource, PageSize } from './sources';
import { Icon } from './icons';
import { t } from './i18n';

export type ReaderMode = 'auto' | 'single' | 'double' | 'scroll';
export type ReaderFit = 'contain' | 'width';

export interface ReaderSettings {
  mode: ReaderMode;
  /** null = 跟随书籍元数据 */
  direction: 'ltr' | 'rtl' | null;
  fit: ReaderFit;
  /** 双页模式封面单独成页 */
  coverAlone: boolean;
  /** 条漫模式列宽缩放 */
  scrollZoom: number;
  scrollGap: number;
  cacheMB: number;
}

export const DEFAULT_SETTINGS: ReaderSettings = {
  mode: 'auto',
  direction: null,
  fit: 'contain',
  coverAlone: true,
  scrollZoom: 1,
  scrollGap: 4,
  cacheMB: 256,
};

export interface ReaderProps {
  source: BookSource;
  initialPage?: number;
  settings?: Partial<ReaderSettings>;
  onSettingsChange?: (s: ReaderSettings) => void;
  onProgress?: (page: number, pageId: string, pageCount: number) => void;
  onClose?: () => void;
  /** 书签页 ID 列表（page_id，重排后仍有效）；不传则不显示书签按钮 */
  bookmarks?: string[];
  onBookmarksChange?: (ids: string[]) => void;
  /** 顶栏额外按钮（如桌面端"编辑"） */
  actions?: ReactNode;
  /** 自定义全屏（移动端隐藏系统栏） */
  onToggleFullscreen?: () => void;
  /** UI 显隐变化（移动端联动系统栏） */
  onUiVisibleChange?: (v: boolean) => void;
  /**
   * 同系列的下一卷。读到最后一页再翻页时出现“读完了 · 下一卷”卡片，
   * 再翻一次（或点按钮）才打开——两步确认，避免连按翻页冲进下一本。
   */
  nextBook?: NextBook;
}

export interface NextBook {
  title: string;
  /** 如“第 2 卷 · 海边的夏天” */
  subtitle?: string;
  /** 封面图地址（可选） */
  cover?: string | null;
  open: () => void;
}

type EdgeState = { kind: 'start' | 'end'; at: number } | null;
/** 边界提示自动消失的时长；带“下一卷”的卡片不自动消失 */
const EDGE_HINT_MS = 1600;

const DEFAULT_ASPECT = 1.414;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

function useElementSize<T extends HTMLElement>(ref: React.RefObject<T | null>) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

function sizeOf(source: BookSource, cache: PageCache, i: number): PageSize {
  const s = source.pageSize(i);
  if (s) return s;
  const c = cache.peek(i);
  if (c && c.width) return { width: c.width, height: c.height };
  return { width: 1000, height: 1000 * DEFAULT_ASPECT };
}

export function buildSpreads(n: number, size: (i: number) => PageSize, double: boolean, coverAlone: boolean): number[][] {
  if (!double) return Array.from({ length: n }, (_, i) => [i]);
  const out: number[][] = [];
  const wide = (i: number) => {
    const s = size(i);
    return s.width > s.height * 1.05;
  };
  let i = 0;
  if (coverAlone && n > 0) {
    out.push([0]);
    i = 1;
  }
  while (i < n) {
    if (wide(i) || i + 1 >= n || wide(i + 1)) {
      out.push([i]);
      i++;
    } else {
      out.push([i, i + 1]);
      i += 2;
    }
  }
  return out;
}

// ───────────────────────── 单页图像 ─────────────────────────
function PageImage({ cache, index, target, style }: { cache: PageCache; index: number; target: number; style?: React.CSSProperties }) {
  const [state, setState] = useState<CachedPage | 'error' | null>(() => cache.peek(index) ?? null);
  useEffect(() => {
    let alive = true;
    const cur = cache.peek(index);
    if (cur) setState(cur);
    cache.get(index, target).then(
      (v) => alive && setState(v),
      (e) => {
        console.warn('page load failed', index, e);
        if (alive) setState('error');
      },
    );
    return () => {
      alive = false;
    };
  }, [cache, index, target]);
  if (state === 'error')
    return (
      <div className="sumi-page sumi-page-error" style={style}>
        <span>{t('reader.brokenPage', { n: index + 1 })}</span>
      </div>
    );
  if (!state)
    return (
      <div className="sumi-page sumi-page-loading" style={style}>
        <div className="sumi-spinner" />
      </div>
    );
  // 已预解码的页同步绘制：与旧页在同一帧替换，避免中间闪一帧底色
  return (
    <img
      className="sumi-page"
      src={state.url}
      style={style}
      draggable={false}
      decoding={state.decoded ? 'sync' : 'async'}
      alt=""
    />
  );
}

// ───────────────────────── 双缓冲 ─────────────────────────
/** 新页还没加载好时继续显示旧页，超过这个时长才切过去显示加载态（让用户知道在加载） */
const SETTLE_TIMEOUT_MS = 250;

/**
 * 跳页（拖进度条、点书签）时，目标页通常不在预取范围内。
 * 直接切换会让旧页立刻消失、闪出加载转圈；这里改为：
 *  - 目标页都已解码 → 同一帧直接切换（常规翻页走这条，零延迟）
 *  - 否则先继续显示旧页，目标页解码好立即切换；超过 SETTLE_TIMEOUT_MS 仍未好才切过去显示加载态
 * 页码与进度条由外层按“请求的页”即时更新，所以操作反馈不受影响。
 */
function useSettledSpread(cache: PageCache, spread: number[], key: number, target: number) {
  const [shown, setShown] = useState({ spread, key });
  const latest = useRef(key);
  useLayoutEffect(() => {
    latest.current = key;
    if (key === shown.key) return;
    if (spread.every((i) => cache.peek(i)?.decoded)) {
      setShown({ spread, key });
      return;
    }
    let done = false;
    const commit = () => {
      if (done || latest.current !== key) return;
      done = true;
      setShown({ spread, key });
    };
    void Promise.all(spread.map((i) => cache.get(i, target).catch(() => undefined))).then(commit);
    const t = window.setTimeout(commit, SETTLE_TIMEOUT_MS);
    return () => {
      done = true;
      clearTimeout(t);
    };
    // spread 由 key 唯一确定
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, cache, target]);
  return shown;
}

// ───────────────────────── 翻页视图 ─────────────────────────
interface PagedProps {
  source: BookSource;
  cache: PageCache;
  spread: number[];
  spreadKey: number;
  rtl: boolean;
  fit: ReaderFit;
  navigate: (delta: number) => void;
  toggleUi: () => void;
  enterFromEnd: boolean;
  zoomCmd: { n: number; factor: number };
  sizeVersion: number;
}

function PagedView({ source, cache, spread, spreadKey, rtl, fit, navigate, toggleUi, enterFromEnd, zoomCmd, sizeVersion }: PagedProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const { width: W, height: H } = useElementSize(stageRef);
  const [view, setView] = useState({ z: 1, px: 0, py: 0 });
  const viewRef = useRef(view);
  viewRef.current = view;

  const sizes = spread.map((i) => sizeOf(source, cache, i));
  void sizeVersion;
  const aspectSum = sizes.reduce((a, s) => a + s.width / s.height, 0) || 1 / DEFAULT_ASPECT;
  let ch = fit === 'width' ? W / aspectSum : Math.min(H, W / aspectSum);
  if (!isFinite(ch) || ch <= 0) ch = H;
  const cw = ch * aspectSum;

  const clampView = useCallback(
    (v: { z: number; px: number; py: number }) => {
      const z = clamp(v.z, 1, 8);
      const mx = Math.max(0, (cw * z - W) / 2);
      const my = Math.max(0, (ch * z - H) / 2);
      return { z, px: clamp(v.px, -mx, mx), py: clamp(v.py, -my, my) };
    },
    [cw, ch, W, H],
  );

  // 换页时复位；fit=width 时贴顶（后退时贴底）
  useLayoutEffect(() => {
    const my = Math.max(0, (ch - H) / 2);
    setView({ z: 1, px: 0, py: enterFromEnd ? -my : my });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spreadKey, fit]);

  useEffect(() => {
    setView((v) => clampView(v));
  }, [clampView]);

  const zoomAt = useCallback(
    (factor: number, fx?: number, fy?: number) => {
      setView((v) => {
        const z2 = clamp(v.z * factor, 1, 8);
        const cx = fx ?? W / 2;
        const cy = fy ?? H / 2;
        const left = (W - cw * v.z) / 2 + v.px;
        const top = (H - ch * v.z) / 2 + v.py;
        const ux = (cx - left) / v.z;
        const uy = (cy - top) / v.z;
        const left2 = cx - ux * z2;
        const top2 = cy - uy * z2;
        return clampView({ z: z2, px: left2 - (W - cw * z2) / 2, py: top2 - (H - ch * z2) / 2 });
      });
    },
    [W, H, cw, ch, clampView],
  );

  useEffect(() => {
    if (zoomCmd.n === 0) return;
    if (zoomCmd.factor === 0) setView(clampView({ z: 1, px: 0, py: Math.max(0, (ch - H) / 2) }));
    else zoomAt(zoomCmd.factor);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoomCmd.n]);

  // 滚轮：ctrl=缩放；可滚动时平移，到边界后翻页
  const wheelAcc = useRef({ acc: 0, last: 0 });
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) {
        zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX - rect.left, e.clientY - rect.top);
        return;
      }
      const v = viewRef.current;
      const my = Math.max(0, (ch * v.z - H) / 2);
      const dy = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY;
      if (my > 0) {
        const py2 = clamp(v.py - dy, -my, my);
        if (py2 !== v.py) {
          setView({ ...v, py: py2 });
          wheelAcc.current.acc = 0;
          return;
        }
      }
      const now = Date.now();
      if (now - wheelAcc.current.last < 350) return;
      wheelAcc.current.acc += dy;
      if (Math.abs(wheelAcc.current.acc) > 60) {
        navigate(wheelAcc.current.acc > 0 ? 1 : -1);
        wheelAcc.current = { acc: 0, last: now };
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt, navigate, ch, H]);

  // 指针：拖动平移 / 双指缩放 / 滑动翻页 / 点击区
  const ptrs = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{
    sx: number;
    sy: number;
    t: number;
    moved: number;
    v0: { z: number; px: number; py: number };
    pinch?: { d0: number; mx: number; my: number };
  } | null>(null);
  const tapTimer = useRef<number | null>(null);
  const lastTap = useRef(0);

  // 长按连续翻页：按住左/右区域自动翻，松手停
  const navRef = useRef(navigate);
  navRef.current = navigate;
  const hold = useRef<{ t: number | null; i: number | null; fired: boolean }>({ t: null, i: null, fired: false });
  const stopHold = useCallback(() => {
    if (hold.current.t) {
      clearTimeout(hold.current.t);
      hold.current.t = null;
    }
    if (hold.current.i) {
      clearInterval(hold.current.i);
      hold.current.i = null;
    }
  }, []);
  useEffect(() => stopHold, [stopHold]);

  const startHold = (clientX: number) => {
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = (clientX - rect.left) / Math.max(1, rect.width);
    const dir = x < 0.3 ? (rtl ? 1 : -1) : x > 0.7 ? (rtl ? -1 : 1) : 0;
    if (!dir || viewRef.current.z > 1.01) return;
    stopHold();
    hold.current = {
      fired: false,
      i: null,
      t: window.setTimeout(() => {
        hold.current.t = null;
        hold.current.fired = true;
        navigator.vibrate?.(8);
        navRef.current(dir);
        hold.current.i = window.setInterval(() => navRef.current(dir), 320);
      }, 480),
    };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    try {
      (e.target as Element).setPointerCapture?.(e.pointerId);
    } catch {
      // 合成事件 / 指针已释放时浏览器会抛 NotFoundError，不影响后续手势
    }
    ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const v = viewRef.current;
    if (ptrs.current.size === 2) {
      const [a, b] = [...ptrs.current.values()];
      gesture.current = {
        sx: 0,
        sy: 0,
        t: Date.now(),
        moved: 99,
        v0: v,
        pinch: { d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 },
      };
    } else if (ptrs.current.size === 1) {
      gesture.current = { sx: e.clientX, sy: e.clientY, t: Date.now(), moved: 0, v0: v };
      startHold(e.clientX);
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!ptrs.current.has(e.pointerId)) return;
    ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    if (!g) return;
    const rect = stageRef.current!.getBoundingClientRect();
    if (g.pinch && ptrs.current.size >= 2) {
      stopHold();
      const [a, b] = [...ptrs.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      const z2 = clamp(g.v0.z * (d / g.pinch.d0), 1, 8);
      const fx = g.pinch.mx - rect.left;
      const fy = g.pinch.my - rect.top;
      const left = (W - cw * g.v0.z) / 2 + g.v0.px;
      const top = (H - ch * g.v0.z) / 2 + g.v0.py;
      const ux = (fx - left) / g.v0.z;
      const uy = (fy - top) / g.v0.z;
      const left2 = fx + (mx - g.pinch.mx) - ux * z2;
      const top2 = fy + (my - g.pinch.my) - uy * z2;
      setView(clampView({ z: z2, px: left2 - (W - cw * z2) / 2, py: top2 - (H - ch * z2) / 2 }));
      return;
    }
    const dx = e.clientX - g.sx;
    const dy = e.clientY - g.sy;
    g.moved = Math.max(g.moved, Math.hypot(dx, dy));
    if (g.moved > 10) stopHold();
    const canPan = g.v0.z > 1.01 || ch > H + 1 || cw > W + 1;
    if (canPan) setView(clampView({ z: g.v0.z, px: g.v0.px + dx, py: g.v0.py + dy }));
  };

  const onPointerUp = (e: React.PointerEvent) => {
    if (!ptrs.current.has(e.pointerId)) return;
    ptrs.current.delete(e.pointerId);
    const g = gesture.current;
    if (!g) return;
    if (g.pinch) {
      if (ptrs.current.size === 0) gesture.current = null;
      return;
    }
    gesture.current = null;
    const held = hold.current.fired;
    hold.current.fired = false;
    stopHold();
    if (held) return; // 长按已经在连续翻页，不再当成点击
    const dx = e.clientX - g.sx;
    const dy = e.clientY - g.sy;
    const dt = Date.now() - g.t;
    const zoomed = g.v0.z > 1.01;
    // 滑动翻页（未缩放、水平不可平移时）
    if (!zoomed && cw <= W + 1 && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5 && dt < 800) {
      const forward = dx < 0 !== rtl; // LTR 左滑下一页；RTL 右滑下一页
      navigate(forward ? 1 : -1);
      return;
    }
    if (g.moved > 10 || dt > 500) return;
    const rect = stageRef.current!.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    const fx = e.clientX - rect.left;
    const fy = e.clientY - rect.top;
    const now = Date.now();
    const isDouble = now - lastTap.current < 280;
    lastTap.current = now;
    if (isDouble) {
      if (tapTimer.current) clearTimeout(tapTimer.current);
      tapTimer.current = null;
      if (viewRef.current.z > 1.01) setView(clampView({ z: 1, px: 0, py: viewRef.current.py }));
      else zoomAt(2.5, fx, fy);
      return;
    }
    if (x < 0.3 || x > 0.7) {
      if (zoomed) return;
      const leftSide = x < 0.3;
      navigate(leftSide !== rtl ? -1 : 1);
      return;
    }
    tapTimer.current = window.setTimeout(() => {
      tapTimer.current = null;
      toggleUi();
    }, 280);
  };

  const left = (W - cw * view.z) / 2 + view.px;
  const top = (H - ch * view.z) / 2 + view.py;
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  const ordered = rtl ? [...spread].reverse() : spread;
  const orderedSizes = rtl ? [...sizes].reverse() : sizes;

  return (
    <div
      ref={stageRef}
      className="sumi-stage"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      {W > 0 && (
        <div
          className="sumi-spread"
          style={{ width: cw, height: ch, transform: `translate(${left}px, ${top}px) scale(${view.z})` }}
        >
          {ordered.map((i, k) => {
            const w = (orderedSizes[k].width / orderedSizes[k].height) * ch;
            const target = Math.round(w * dpr * (view.z > 1.5 ? Math.min(view.z, 3) : 1));
            return <PageImage key={i} cache={cache} index={i} target={target} style={{ width: w, height: ch }} />;
          })}
          {ordered.length === 2 && (
            // 书脊：两页接缝处一道很淡的明暗过渡，双页不再是两张图硬拼
            <div
              className="sumi-spine"
              style={{ left: (orderedSizes[0].width / orderedSizes[0].height) * ch }}
              aria-hidden
            />
          )}
        </div>
      )}
    </div>
  );
}

// ───────────────────────── 条漫滚动视图 ─────────────────────────
interface ScrollProps {
  source: BookSource;
  cache: PageCache;
  page: number;
  jumpKey: number;
  zoom: number;
  gap: number;
  onPage: (p: number) => void;
  setZoom: (z: number) => void;
  toggleUi: () => void;
  sizeVersion: number;
}

function ScrollView({ source, cache, page, jumpKey, zoom, gap, onPage, setZoom, toggleUi, sizeVersion }: ScrollProps) {
  const ref = useRef<HTMLDivElement>(null);
  const { width: W, height: H } = useElementSize(ref);
  const [scrollTop, setScrollTop] = useState(0);
  const colW = Math.max(100, Math.min(W, Math.min(W, 960) * zoom));
  const n = source.pageCount;

  const offsets = useMemo(() => {
    const o = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) {
      const s = sizeOf(source, cache, i);
      o[i + 1] = o[i] + (colW * s.height) / s.width + gap;
    }
    return o;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, cache, n, colW, gap, sizeVersion]);

  const find = useCallback(
    (y: number) => {
      let lo = 0;
      let hi = n - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (offsets[mid] <= y) lo = mid;
        else hi = mid - 1;
      }
      return Math.max(0, lo);
    },
    [offsets, n],
  );

  // 锚点：保持当前页在尺寸/缩放变化时位置不变
  const anchor = useRef({ page, frac: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !W) return;
    const a = anchor.current;
    const h = offsets[a.page + 1] - offsets[a.page];
    el.scrollTop = offsets[a.page] + a.frac * h;
    setScrollTop(el.scrollTop);
  }, [offsets, W]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    anchor.current = { page, frac: 0 };
    el.scrollTop = offsets[page] ?? 0;
    setScrollTop(el.scrollTop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jumpKey]);

  const raf = useRef(0);
  const onScroll = () => {
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(() => {
      const el = ref.current;
      if (!el) return;
      const st = el.scrollTop;
      setScrollTop(st);
      const p = find(st + el.clientHeight * 0.3);
      const top = find(st);
      const h = offsets[top + 1] - offsets[top] || 1;
      anchor.current = { page: top, frac: (st - offsets[top]) / h };
      onPage(p);
    });
  };

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      setZoom(clamp(zoom * Math.exp(-e.deltaY * 0.01), 0.3, 3));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoom, setZoom]);

  // 双指缩放列宽
  const ptrs = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d0: number; z0: number } | null>(null);
  const tap = useRef<{ x: number; y: number; t: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.current.size === 2) {
      const [a, b] = [...ptrs.current.values()];
      pinch.current = { d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, z0: zoom };
      tap.current = null;
    } else tap.current = { x: e.clientX, y: e.clientY, t: Date.now() };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!ptrs.current.has(e.pointerId)) return;
    ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch.current && ptrs.current.size >= 2) {
      const [a, b] = [...ptrs.current.values()];
      setZoom(clamp(pinch.current.z0 * (Math.hypot(a.x - b.x, a.y - b.y) / pinch.current.d0), 0.3, 3));
    }
  };
  const onPointerUp = (e: React.PointerEvent) => {
    ptrs.current.delete(e.pointerId);
    if (ptrs.current.size < 2) pinch.current = null;
    const t = tap.current;
    tap.current = null;
    if (t && Date.now() - t.t < 300 && Math.hypot(e.clientX - t.x, e.clientY - t.y) < 10) toggleUi();
  };

  const first = Math.max(0, find(scrollTop) - 2);
  const last = Math.min(n - 1, find(scrollTop + H) + 3);
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  useEffect(() => {
    cache.pinned = new Set(Array.from({ length: last - first + 1 }, (_, k) => first + k));
  }, [cache, first, last]);

  const items: ReactNode[] = [];
  if (W > 0)
    for (let i = first; i <= last; i++) {
      const h = offsets[i + 1] - offsets[i] - gap;
      items.push(
        <div key={i} className="sumi-scroll-item" style={{ top: offsets[i], height: h, width: colW, left: (W - colW) / 2 }}>
          <PageImage cache={cache} index={i} target={Math.round(colW * dpr)} style={{ width: colW, height: h }} />
        </div>,
      );
    }

  return (
    <div
      ref={ref}
      className="sumi-scroll"
      onScroll={onScroll}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <div style={{ height: offsets[n], position: 'relative' }}>{items}</div>
    </div>
  );
}

// ───────────────────────── 主组件 ─────────────────────────
export function Reader(props: ReaderProps) {
  const { source, onClose, onProgress, actions } = props;
  const [settings, setSettingsState] = useState<ReaderSettings>({ ...DEFAULT_SETTINGS, ...props.settings });
  const setSettings = (patch: Partial<ReaderSettings>) => {
    setSettingsState((s) => {
      const n = { ...s, ...patch };
      props.onSettingsChange?.(n);
      return n;
    });
  };
  const rootRef = useRef<HTMLDivElement>(null);
  const { width: RW, height: RH } = useElementSize(rootRef);
  const cache = useMemo(() => new PageCache(source, settings.cacheMB * 1024 * 1024), [source]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => cache.destroy(), [cache]);

  const [sizeVersion, bumpSize] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    let t: number | null = null;
    source.onSizeChange = () => {
      if (t) return;
      t = window.setTimeout(() => {
        t = null;
        bumpSize();
      }, 120);
    };
    return () => {
      source.onSizeChange = undefined;
      if (t) clearTimeout(t);
    };
  }, [source]);

  const n = source.pageCount;
  const [page, setPageState] = useState(() => clamp(props.initialPage ?? 0, 0, Math.max(0, n - 1)));
  const [jumpKey, setJumpKey] = useState(0);
  const [enterFromEnd, setEnterFromEnd] = useState(false);
  const [ui, setUiState] = useState(true);
  const [zoomCmd, setZoomCmd] = useState({ n: 0, factor: 1 });
  const setUi = useCallback(
    (v: boolean | ((x: boolean) => boolean)) => {
      setUiState((old) => {
        const nv = typeof v === 'function' ? v(old) : v;
        if (nv !== old) props.onUiVisibleChange?.(nv);
        return nv;
      });
    },
    [props],
  );

  const rtl = (settings.direction ?? (source.direction === 'rtl' ? 'rtl' : 'ltr')) === 'rtl';
  const landscape = RW > RH * 1.1 && RW >= 700;
  const compact = RW > 0 && RW < 560;
  // 手机竖屏：顶栏只放图标，把位置让给标题
  const tiny = RW > 0 && RW < 430;
  const mode: Exclude<ReaderMode, 'auto'> =
    settings.mode === 'auto' ? (source.direction === 'ttb' ? 'scroll' : landscape ? 'double' : 'single') : settings.mode;

  const spreads = useMemo(
    () => buildSpreads(n, (i) => sizeOf(source, cache, i), mode === 'double', settings.coverAlone),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [n, source, cache, mode, settings.coverAlone, sizeVersion],
  );
  const spreadIdx = useMemo(() => {
    const k = spreads.findIndex((s) => s.includes(page));
    return k < 0 ? 0 : k;
  }, [spreads, page]);

  /** 取页时的目标像素宽度（PDF 按它决定栅格化分辨率）；预取与双缓冲共用，避免同一页按两种分辨率各渲染一次 */
  const loadTarget = useMemo(() => {
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const per = mode === 'double' ? RW / 2 : RW;
    return Math.round(Math.min(per, (RH / DEFAULT_ASPECT) * 1.5) * dpr);
  }, [mode, RW, RH]);

  const requestedSpread = spreads[spreadIdx] ?? [0];
  const requestedKey = spreadIdx * 100000 + (spreads[spreadIdx]?.[0] ?? 0);
  const shown = useSettledSpread(cache, requestedSpread, requestedKey, loadTarget);

  // 预取 + 固定
  useEffect(() => {
    if (mode === 'scroll' || !RW) return;
    const want = [spreadIdx, spreadIdx + 1, spreadIdx - 1, spreadIdx + 2].filter((k) => k >= 0 && k < spreads.length);
    const pages = want.flatMap((k) => spreads[k]);
    cache.pinned = new Set(pages);
    const t = window.setTimeout(() => {
      for (const p of pages) cache.get(p, loadTarget).catch(() => undefined);
    }, 50);
    return () => clearTimeout(t);
  }, [cache, spreads, spreadIdx, mode, RW, loadTarget]);

  // 进度回调（防抖）
  useEffect(() => {
    if (!n) return;
    const t = setTimeout(() => onProgress?.(page, source.pageIds[page], n), 300);
    return () => clearTimeout(t);
  }, [page, n, source, onProgress]);

  const [edge, setEdge] = useState<EdgeState>(null);
  const edgeRef = useRef<EdgeState>(null);
  edgeRef.current = edge;
  const nextBookRef = useRef(props.nextBook);
  nextBookRef.current = props.nextBook;

  const navigate = useCallback(
    (delta: number) => {
      const k = clamp(spreadIdx + delta, 0, spreads.length - 1);
      if (k === spreadIdx) {
        if (!spreads.length) return;
        const kind = delta > 0 ? 'end' : 'start';
        // 末页卡片已展开时再往后翻 → 打开下一卷（第二步）
        if (kind === 'end' && edgeRef.current?.kind === 'end' && nextBookRef.current) {
          setEdge(null);
          nextBookRef.current.open();
          return;
        }
        setEdge({ kind, at: Date.now() });
        return;
      }
      setEdge(null);
      setEnterFromEnd(delta < 0);
      setPageState(spreads[k][0]);
    },
    [spreadIdx, spreads],
  );

  // 普通边界提示自动消失；“下一卷”卡片保留到用户翻回去或关掉
  useEffect(() => {
    if (!edge) return;
    if (edge.kind === 'end' && props.nextBook) return;
    const t = window.setTimeout(() => setEdge((e) => (e === edge ? null : e)), EDGE_HINT_MS);
    return () => clearTimeout(t);
  }, [edge, props.nextBook]);

  const jumpTo = useCallback(
    (p: number) => {
      setEdge(null);
      setEnterFromEnd(false);
      setPageState(clamp(p, 0, n - 1));
      setJumpKey((k) => k + 1);
    },
    [n],
  );

  // 外部翻页（Android 音量键、遥控器、蓝牙翻页器等）
  useEffect(() => {
    setExternalNav((delta) => {
      if (mode === 'scroll') jumpTo(page + delta);
      else navigate(delta);
    });
    return () => setExternalNav(null);
  }, [mode, navigate, jumpTo, page]);

  const toggleFullscreen = useCallback(() => {
    if (props.onToggleFullscreen) return props.onToggleFullscreen();
    if (document.fullscreenElement) void document.exitFullscreen();
    else void rootRef.current?.requestFullscreen?.();
  }, [props]);

  // 键盘
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable) && (t as HTMLInputElement).type !== 'range') return;
      const k = e.key;
      // 全局快捷键先处理：分页模式的箭键分支里有 else return，
      // 放在后面会被它吞掉（曾经导致分页模式下 Esc 关不掉阅读器）
      if (k === 'f' || k === 'F11') {
        toggleFullscreen();
        e.preventDefault();
        return;
      }
      if (k === 'Escape') {
        if (edgeRef.current) setEdge(null);
        else if (document.fullscreenElement) void document.exitFullscreen();
        else onClose?.();
        e.preventDefault();
        return;
      }
      if (k === 'Tab') {
        setUi((u) => !u);
        e.preventDefault();
        return;
      }
      if (mode === 'scroll') {
        if (k === 'Home') jumpTo(0);
        else if (k === 'End') jumpTo(n - 1);
        else return;
      } else {
        if (k === 'ArrowRight') navigate(rtl ? -1 : 1);
        else if (k === 'ArrowLeft') navigate(rtl ? 1 : -1);
        else if (k === 'PageDown' || k === ' ' || k === 'ArrowDown') navigate(e.shiftKey && k === ' ' ? -1 : 1);
        else if (k === 'PageUp' || k === 'ArrowUp') navigate(-1);
        else if (k === 'Home') jumpTo(0);
        else if (k === 'End') jumpTo(n - 1);
        else if (k === '+' || k === '=') setZoomCmd((z) => ({ n: z.n + 1, factor: 1.25 }));
        else if (k === '-') setZoomCmd((z) => ({ n: z.n + 1, factor: 0.8 }));
        else if (k === '0') setZoomCmd((z) => ({ n: z.n + 1, factor: 0 }));
        else return;
      }
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate, jumpTo, rtl, n, mode, onClose, toggleFullscreen, setUi]);

  // 跳页输入
  const [jumpOpen, setJumpOpen] = useState(false);
  const [jumpDraft, setJumpDraft] = useState('');
  // 书签面板
  const [marksOpen, setMarksOpen] = useState(false);

  const toggleUi = useCallback(() => {
    setMarksOpen(false);
    setUi((u) => !u);
  }, [setUi]);

  const commitJump = () => {
    const idx = parsePageInput(jumpDraft, n);
    if (idx !== null) jumpTo(idx);
    setJumpOpen(false);
  };

  // 书签（以 page_id 为键）
  const bookmarks = props.bookmarks;
  const onBookmarksChange = props.onBookmarksChange;
  const currentId = source.pageIds[page] ?? '';
  const marked = isBookmarked(bookmarks, currentId);
  const editMarks = (fn: (list: readonly string[]) => string[]) => onBookmarksChange?.(fn(bookmarks ?? []));

  const pageLabel =
    mode === 'double' && spreads[spreadIdx]?.length === 2
      ? `${spreads[spreadIdx][0] + 1}-${spreads[spreadIdx][1] + 1}`
      : `${page + 1}`;

  const modes: { k: ReaderMode; label: string; icon: keyof typeof Icon }[] = [
    { k: 'auto', label: t('reader.auto'), icon: 'auto' },
    { k: 'single', label: t('reader.single'), icon: 'single' },
    { k: 'double', label: t('reader.double'), icon: 'double' },
    { k: 'scroll', label: t('reader.scroll'), icon: 'scroll' },
  ];

  return (
    <div ref={rootRef} className={`sumi-reader ${ui ? 'ui-on' : 'ui-off'} ${tiny ? 'tiny' : ''}`}>
      {n === 0 ? (
        <div className="sumi-empty">{t('reader.noPages')}</div>
      ) : mode === 'scroll' ? (
        <ScrollView
          source={source}
          cache={cache}
          page={page}
          jumpKey={jumpKey}
          zoom={settings.scrollZoom}
          gap={settings.scrollGap}
          onPage={setPageState}
          setZoom={(z) => setSettings({ scrollZoom: z })}
          toggleUi={toggleUi}
          sizeVersion={sizeVersion}
        />
      ) : (
        <PagedView
          source={source}
          cache={cache}
          spread={shown.spread}
          spreadKey={shown.key}
          rtl={rtl}
          fit={settings.fit}
          navigate={navigate}
          toggleUi={toggleUi}
          enterFromEnd={enterFromEnd}
          zoomCmd={zoomCmd}
          sizeVersion={sizeVersion}
        />
      )}

      <div className="sumi-topbar" onPointerDown={(e) => e.stopPropagation()}>
        {onClose && (
          <button className="sumi-btn" title={t('reader.back')} onClick={onClose}>
            {Icon.back}
          </button>
        )}
        <div className="sumi-title" title={source.title}>
          {source.title}
        </div>
        <div className="sumi-tools">
          {compact ? (
            <button
              className="sumi-btn"
              title={t('reader.switchMode')}
              onClick={() => setSettings({ mode: modes[(modes.findIndex((m) => m.k === settings.mode) + 1) % modes.length].k })}
            >
              {Icon[modes.find((m) => m.k === settings.mode)!.icon]}
              {!tiny && <span>{modes.find((m) => m.k === settings.mode)!.label}</span>}
            </button>
          ) : (
            <div className="sumi-seg">
              {modes.map((m) => (
                <button
                  key={m.k}
                  className={`sumi-btn ${settings.mode === m.k ? 'active' : ''}`}
                  title={m.label}
                  onClick={() => setSettings({ mode: m.k })}
                >
                  {Icon[m.icon]}
                </button>
              ))}
            </div>
          )}
          <button
            className="sumi-btn sumi-dir"
            title={rtl ? t('reader.rtlJune') : t('reader.ltr')}
            onClick={() => setSettings({ direction: rtl ? 'ltr' : 'rtl' })}
          >
            {rtl ? t('reader.rtl') : t('reader.ltr')}
          </button>
          {mode !== 'scroll' && (
            <button
              className={`sumi-btn ${settings.fit === 'width' ? 'active' : ''}`}
              title={settings.fit === 'width' ? t('reader.fitWidth') : t('reader.fitPage')}
              onClick={() => setSettings({ fit: settings.fit === 'width' ? 'contain' : 'width' })}
            >
              {settings.fit === 'width' ? Icon.fitWidth : Icon.fitPage}
            </button>
          )}
          {onBookmarksChange && (
            <button
              className={`sumi-btn ${marked ? 'active' : ''}`}
              title={marked ? t('reader.bookmarked') : t('reader.bookmark')}
              onClick={() => setMarksOpen((o) => !o)}
            >
              {marked ? Icon.bookmarkOn : Icon.bookmark}
            </button>
          )}
          {actions}
          {!compact && (
            <button className="sumi-btn" title={t('reader.fullscreen')} onClick={toggleFullscreen}>
              {Icon.fullscreen}
            </button>
          )}
        </div>
      </div>

      {edge && (edge.kind === 'start' || !props.nextBook) && (
        <div className="sumi-edge-hint" role="status" key={edge.at}>
          {edge.kind === 'end' ? t('reader.lastPage') : t('reader.firstPage')}
        </div>
      )}
      {edge?.kind === 'end' && props.nextBook && (
        <div className="sumi-next" role="dialog" aria-label={t('reader.nextVolume')} onPointerDown={(e) => e.stopPropagation()}>
          {props.nextBook.cover ? (
            <img className="sumi-next-cover" src={props.nextBook.cover} alt="" draggable={false} />
          ) : (
            <div className="sumi-next-cover sumi-next-cover-ph" />
          )}
          <div className="sumi-next-body">
            <div className="sumi-next-eyebrow">{t('reader.finished')}</div>
            <div className="sumi-next-title" title={props.nextBook.title}>
              {props.nextBook.title}
            </div>
            {props.nextBook.subtitle && <div className="sumi-next-sub">{props.nextBook.subtitle}</div>}
          </div>
          <div className="sumi-next-actions">
            <button
              className="sumi-next-go"
              onClick={() => {
                setEdge(null);
                props.nextBook?.open();
              }}
            >
              {t('reader.continueReading')}
            </button>
            <button className="sumi-next-dismiss" title={t('reader.close')} onClick={() => setEdge(null)}>
              ×
            </button>
          </div>
        </div>
      )}

      <div className="sumi-bottombar" onPointerDown={(e) => e.stopPropagation()}>
        {jumpOpen ? (
          <input
            className="sumi-jump"
            autoFocus
            inputMode="numeric"
            enterKeyHint="go"
            value={jumpDraft}
            aria-label={t('reader.jumpToPage')}
            onChange={(e) => setJumpDraft(e.target.value)}
            onFocus={(e) => e.target.select()}
            onBlur={() => setJumpOpen(false)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') commitJump();
              else if (e.key === 'Escape') setJumpOpen(false);
            }}
          />
        ) : (
          <button
            className="sumi-pageno"
            title={t('reader.pageInputHint')}
            onClick={() => {
              setJumpDraft(String(page + 1));
              setJumpOpen(true);
            }}
          >
            {pageLabel} / {n}
          </button>
        )}
        <input
          className="sumi-slider"
          type="range"
          min={0}
          max={Math.max(0, n - 1)}
          value={page}
          dir={rtl ? 'rtl' : 'ltr'}
          // 已读段填充：RTL 书从右往左填
          style={{ '--sumi-fill': `${n > 1 ? (page / (n - 1)) * 100 : 100}%` } as React.CSSProperties}
          onChange={(e) => jumpTo(Number(e.target.value))}
        />
      </div>

      {marksOpen && onBookmarksChange && (
        <div className="sumi-panel" onPointerDown={(e) => e.stopPropagation()}>
          <div className="sumi-panel-title">{t('reader.bookmarks')}</div>
          <button
            className="sumi-panel-row primary"
            onClick={() => editMarks((list) => toggleBookmark(list, currentId))}
          >
            {marked ? t('reader.removeBookmark') : t('reader.addBookmark', { n: page + 1 })}
          </button>
          {(bookmarks ?? []).length === 0 ? (
            <div className="sumi-panel-empty">{t('reader.noBookmarks')}</div>
          ) : (
            (bookmarks ?? []).map((id) => {
              const idx = source.pageIds.indexOf(id);
              return (
                <div key={id} className="sumi-panel-row">
                  <button
                    className="sumi-panel-row sumi-panel-page"
                    style={{ background: 'transparent', padding: 0 }}
                    title={idx < 0 ? t('reader.goneFromFile') : t('reader.jumpToN', { n: idx + 1 })}
                    onClick={() => {
                      if (idx < 0) return;
                      jumpTo(idx);
                      setMarksOpen(false);
                    }}
                  >
                    {idx < 0 ? t('reader.invalid') : t('reader.pageN', { n: idx + 1 })}
                  </button>
                  <button
                    className="sumi-panel-del"
                    title={t('reader.deleteBookmark')}
                    style={{ border: 0, background: 'transparent' }}
                    onClick={() => editMarks((list) => removeBookmark(list, id))}
                  >
                    ✕
                  </button>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
