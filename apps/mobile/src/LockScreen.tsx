import { useCallback, useEffect, useRef, useState } from 'react';
import { cooldownMs, createLock, isValidPattern, MIN_POINTS, normalizePattern, verifyLock, type LockRecord } from './lock';
import appIcon from './assets/icon.png';
import { lockStore } from './lockStore';
import { files } from './platform';
import { useT } from './i18n';

/**
 * 九点位置（百分比），画线用。
 *
 * 必须是「格子中心」而不是格线交点：命中判定按中心算距离，
 * 用 0/50/100 的话最外圈的点会画在容器边缘，手指放上去永远判不中。
 */
const DOTS = Array.from({ length: 9 }, (_, i) => ({
  i,
  x: (((i % 3) + 0.5) / 3) * 100,
  y: ((Math.floor(i / 3) + 0.5) / 3) * 100,
}));

type Mode =
  | { kind: 'unlock'; onDone: () => void; title?: string }
  | { kind: 'set'; onDone: () => void }
  | { kind: 'disable'; record: LockRecord; onDone: () => void };

export function LockScreen({ mode, onCancel }: { mode: Mode; onCancel?: () => void }) {
  const { t } = useT();
  const [path, setPath] = useState<number[]>([]);
  const [drawing, setDrawing] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const [fails, setFails] = useState(0);
  const [busy, setBusy] = useState(false);
  const [first, setFirst] = useState<number[] | null>(null);
  const [coolUntil, setCoolUntil] = useState(0);
  const [coolLeft, setCoolLeft] = useState(0);
  const gridRef = useRef<HTMLDivElement>(null);
  const pathRef = useRef<number[]>([]);
  pathRef.current = path;
  // 快笔会在同一帧里连着来 pointerdown/move，靠 state 判断“正在画”会漏事件
  const drawingRef = useRef(false);

  // 失败惩罚倒计时
  useEffect(() => {
    if (!coolUntil) return;
    const t = setInterval(() => {
      const left = Math.max(0, coolUntil - Date.now());
      setCoolLeft(Math.ceil(left / 1000));
      if (!left) clearInterval(t);
    }, 250);
    return () => clearInterval(t);
  }, [coolUntil]);

  const hit = useCallback((clientX: number, clientY: number): number | null => {
    const el = gridRef.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const cell = r.width / 3;
    const col = Math.floor((clientX - r.left) / cell);
    const row = Math.floor((clientY - r.top) / cell);
    if (col < 0 || col > 2 || row < 0 || row > 2) return null;
    const cx = r.left + (col + 0.5) * cell;
    const cy = r.top + (row + 0.5) * cell;
    // 离点太远不算命中，避免滑过空隙也连上
    if (Math.hypot(clientX - cx, clientY - cy) > cell * 0.5) return null;
    return row * 3 + col;
  }, []);

  const addPoint = (p: number | null) => {
    if (p === null) return;
    const prev = pathRef.current;
    if (prev.includes(p)) return;
    const next = normalizePattern([...prev, p]);
    pathRef.current = next;
    setPath(next);
  };

  const onDown = (e: React.PointerEvent) => {
    if (busy || coolLeft > 0) return;
    try {
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    } catch {
      // 合成事件没有真实指针，忽略
    }
    drawingRef.current = true;
    pathRef.current = [];
    setDrawing(true);
    setError(false);
    setMsg(null);
    setPath([]);
    addPoint(hit(e.clientX, e.clientY));
  };
  const onMove = (e: React.PointerEvent) => {
    if (!drawingRef.current) return;
    addPoint(hit(e.clientX, e.clientY));
  };
  const onUp = () => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    setDrawing(false);
    const pts = pathRef.current;
    if (!pts.length) return;
    void finish(pts);
  };

  const finish = async (pts: number[]) => {
    const code = normalizePattern(pts);
    if (!isValidPattern(code)) {
      setMsg(t('m.patternMin', { n: MIN_POINTS }));
      setError(true);
      setPath([]);
      return;
    }
    if (mode.kind === 'set') {
      if (!first) {
        setFirst(code);
        setMsg(t('m.patternRepeat'));
        setPath([]);
        return;
      }
      if (code.join('-') !== first.join('-')) {
        setFirst(null);
        setMsg(t('m.patternMismatch'));
        setError(true);
        setPath([]);
        return;
      }
      setBusy(true);
      try {
        await lockStore.save(await createLock(code));
        mode.onDone();
      } catch (e) {
        setMsg(t('m.patternSaveFailed', { error: (e as Error).message }));
        setError(true);
      } finally {
        setBusy(false);
      }
      return;
    }

    // unlock / disable 都要校验
    const rec = mode.kind === 'disable' ? mode.record : lockStore.get().record;
    if (!rec) {
      setMsg(t('m.patternNone'));
      setError(true);
      return;
    }
    setBusy(true);
    const ok = await verifyLock(rec, code).catch(() => false);
    setBusy(false);
    if (!ok) {
      const n = fails + 1;
      setFails(n);
      setMsg(t('m.patternWrong'));
      setError(true);
      setPath([]);
      const wait = cooldownMs(n);
      if (wait) setCoolUntil(Date.now() + wait);
      void files.haptic('medium');
      return;
    }
    // 成功：清屏再回调
    setPath([]);
    setMsg(null);
    setError(false);
    mode.onDone();
  };

  // SVG 的 points 只认数字（用户坐标），不能带 %；viewBox 是 0..100，正好对应百分比数值
  const linePts = path.map((i) => `${DOTS[i].x},${DOTS[i].y}`).join(' ');
  const title =
    mode.kind === 'set'
      ? first
        ? t('m.patternRepeat')
        : t('m.patternSetTitle')
      : mode.kind === 'disable'
        ? t('m.patternToDisable')
        : (mode.title ?? t('m.unlock'));

  return (
    <div className="m-lock">
      <div className="m-lock-head">
        <img className="m-mark big" src={appIcon} alt="" width={56} height={56} />
        <div className="m-lock-title">{title}</div>
        <div className={`m-lock-msg ${error ? 'err' : ''}`}>
          {coolLeft > 0 ? t('m.patternWait', { n: coolLeft }) : (msg ?? (mode.kind === 'set' ? t('m.patternMin', { n: MIN_POINTS }) : ' '))}
        </div>
      </div>

      <div
        ref={gridRef}
        className={`m-lock-grid ${error ? 'shake' : ''} ${drawing ? 'drawing' : ''}`}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onContextMenu={(e) => e.preventDefault()}
      >
        <svg className="m-lock-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <polyline
            className={`m-lock-line ${error ? 'err' : ''}`}
            points={linePts}
            fill="none"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        {DOTS.map((d) => (
          <div key={d.i} className={`m-lock-dot ${path.includes(d.i) ? 'on' : ''}`} style={{ left: `${d.x}%`, top: `${d.y}%` }}>
            <span />
          </div>
        ))}
      </div>

      <div className="m-lock-foot">
        {mode.kind === 'unlock' && t('m.patternUnlockNote')}
        {mode.kind === 'set' && (first ? t('m.patternSetFirst') : t('m.patternSetSecond'))}
        {mode.kind === 'disable' && t('m.patternDisableNote')}
      </div>
      {onCancel && (
        <button className="m-lock-cancel" onClick={onCancel}>
          {t('common.cancel')}
        </button>
      )}
    </div>
  );
}
