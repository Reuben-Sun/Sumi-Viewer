/**
 * 手势密码。
 *
 * 只存 PBKDF2 派生值 + 随机盐，不存手势本身；验证时现算现比。
 * 手势规则跟安卓系统一致：3×3 九点、至少 4 个点、途经未选的中间点要自动补上。
 */

export const GRID = 3;
export const MIN_POINTS = 4;
/** PBKDF2 迭代次数；测试里传小值以免拖慢 */
export const DEFAULT_ITERATIONS = 120_000;

export interface LockRecord {
  /** base64 随机盐 */
  salt: string;
  /** base64 派生值 */
  hash: string;
  iterations: number;
  createdAt: number;
}

// ── 手势规则 ─────────────────────────────────────────────

const idx = (p: number) => [p % GRID, Math.floor(p / GRID)];

/** 两个点之间是否有中间点（同一行/列/对角线跨两格） */
function between(a: number, b: number): number | null {
  const [x1, y1] = idx(a);
  const [x2, y2] = idx(b);
  const dx = x2 - x1;
  const dy = y2 - y1;
  if (Math.abs(dx) === 2 && dy === 0) return a + (dx > 0 ? 1 : -1);
  if (Math.abs(dy) === 2 && dx === 0) return a + (dy > 0 ? GRID : -GRID);
  if (Math.abs(dx) === 2 && Math.abs(dy) === 2) return a + (dx > 0 ? 1 : -1) + (dy > 0 ? GRID : -GRID);
  return null;
}

/**
 * 补齐"滑过但没点中"的中间点：0 → 2 实际等于 0 → 1 → 2。
 * 顺便去掉连续的重复点（手指抖动）。
 */
export function normalizePattern(points: readonly number[]): number[] {
  const out: number[] = [];
  for (const p of points) {
    if (p < 0 || p >= GRID * GRID) continue;
    const prev = out[out.length - 1];
    if (prev === p) continue;
    if (prev !== undefined) {
      const mid = between(prev, p);
      if (mid !== null && !out.includes(mid)) out.push(mid);
    }
    if (!out.includes(p)) out.push(p);
  }
  return out;
}

export function patternKey(points: readonly number[]): string {
  return points.join('-');
}

export function isValidPattern(points: readonly number[]): boolean {
  return points.length >= MIN_POINTS;
}

/**
 * 失败次数 → 惩罚等待。前 4 次不用等，之后 2s 起翻倍，最多 60s。
 */
export function cooldownMs(fails: number): number {
  if (fails <= 4) return 0;
  return Math.min(60_000, 2000 * 2 ** (fails - 5));
}

// ── 加密 ────────────────────────────────────────────────

const enc = new TextEncoder();

function toB64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function fromB64(s: string): Uint8Array {
  const raw = atob(s);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function derive(pattern: string, salt: Uint8Array, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(pattern), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: salt as unknown as BufferSource, iterations, hash: 'SHA-256' }, key, 256);
  return toB64(new Uint8Array(bits));
}

/** 设置手势：写入派生值 */
export async function createLock(points: readonly number[], iterations = DEFAULT_ITERATIONS): Promise<LockRecord> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(patternKey(normalizePattern(points)), salt, iterations);
  return { salt: toB64(salt), hash, iterations, createdAt: Date.now() };
}

/** 校验手势 */
export async function verifyLock(rec: LockRecord, points: readonly number[]): Promise<boolean> {
  const got = await derive(patternKey(normalizePattern(points)), fromB64(rec.salt), rec.iterations);
  // 定长比较，别提前 return
  if (got.length !== rec.hash.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ rec.hash.charCodeAt(i);
  return diff === 0;
}

/** 结构校验（读取持久化数据时用，防止脏数据把自己锁死） */
export function isLockRecord(v: unknown): v is LockRecord {
  if (!v || typeof v !== 'object') return false;
  const r = v as Partial<LockRecord>;
  return typeof r.salt === 'string' && typeof r.hash === 'string' && typeof r.iterations === 'number' && r.iterations > 0;
}

/**
 * 当前该显示哪一屏。
 *
 * 锁的优先级必须高于阅读器：正在看书时退到后台再回来，先看手势盘，
 * 而不是继续渲染阅读页（否则按一下返回才弹手势，等于没锁）。
 */
export type Screen = 'lock' | 'reader' | 'shelf';

export function visibleScreen(locked: boolean, lockEnabled: boolean, hasOpenedBook: boolean): Screen {
  if (locked && lockEnabled) return 'lock';
  if (hasOpenedBook) return 'reader';
  return 'shelf';
}
