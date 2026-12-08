import { useCallback, useEffect, useRef, useState } from 'react';
import { cooldownMs, createLock, isValidPattern, MIN_POINTS, normalizePattern, verifyLock, type LockRecord } from './lock';
import { lockStore } from './lockStore';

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
      setMsg(`至少连接 ${MIN_POINTS} 个点`);
      setError(true);
      setPath([]);
      return;
    }
    if (mode.kind === 'set') {
      if (!first) {
        setFirst(code);
        setMsg('再画一次确认');
        setPath([]);
        return;
      }
      if (code.join('-') !== first.join('-')) {
        setFirst(null);
        setMsg('两次不一致，重新设置');
        setError(true);
        setPath([]);
        return;
      }
      setBusy(true);
      try {
        await lockStore.save(await createLock(code));
        mode.onDone();
      } catch (e) {
        setMsg(`保存失败：${(e as Error).message}`);
        setError(true);
      } finally {
        setBusy(false);
      }
      return;
    }

    // unlock / disable 都要校验
    const rec = mode.kind === 'disable' ? mode.record : lockStore.get().record;
    if (!rec) {
      setMsg('没有设置手势密码');
      setError(true);
      return;
    }
    setBusy(true);
    const ok = await verifyLock(rec, code).catch(() => false);
    setBusy(false);
    if (!ok) {
      const n = fails + 1;
      setFails(n);
      setMsg('手势不对');
      setError(true);
      setPath([]);
      const wait = cooldownMs(n);
      if (wait) setCoolUntil(Date.now() + wait);
      try {
        navigator.vibrate?.(40);
      } catch {
        /* 不支持震动就算了 */
      }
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
        ? '再画一次确认'
        : '设置手势密码'
      : mode.kind === 'disable'
        ? '验证手势以关闭'
        : (mode.title ?? '解锁');

  return (
    <div className="m-lock">
      <div className="m-lock-head">
        <div className="m-mark big">墨</div>
        <div className="m-lock-title">{title}</div>
        <div className={`m-lock-msg ${error ? 'err' : ''}`}>
          {coolLeft > 0 ? `请 ${coolLeft} 秒后再试` : (msg ?? (mode.kind === 'set' ? `至少连接 ${MIN_POINTS} 个点` : ' '))}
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
        {mode.kind === 'unlock' && '开启后离开应用再回来需要重新画出手势'}
        {mode.kind === 'set' && (first ? '两次一致才会生效' : '建议跳过太简单的形状')}
        {mode.kind === 'disable' && '验证通过后将关闭手势密码'}
      </div>
      {onCancel && (
        <button className="m-lock-cancel" onClick={onCancel}>
          取消
        </button>
      )}
    </div>
  );
}
