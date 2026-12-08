import { useSyncExternalStore } from 'react';
import { idbDelete, idbGet, idbPut } from './db';
import { isLockRecord, type LockRecord } from './lock';

/**
 * 手势密码存在 IndexedDB 的 kv 里（`lock` 键）。
 *
 * 只存 PBKDF2 派生值，卸载或清数据即失效；不需要也不能反推出原手势。
 */
const KEY = 'lock';

export interface LockState {
  record: LockRecord | null;
  loaded: boolean;
}

let state: LockState = { record: null, loaded: false };
const listeners = new Set<() => void>();
const set = (p: Partial<LockState>) => {
  state = { ...state, ...p };
  listeners.forEach((l) => l());
};

export const lockStore = {
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  get: () => state,

  async load() {
    const raw = await idbGet<unknown>('kv', KEY).catch(() => undefined);
    // 结构不对就当作没设密码，否则渲染时会崩或把自己锁死
    set({ record: isLockRecord(raw) ? raw : null, loaded: true });
  },

  async save(record: LockRecord) {
    await idbPut('kv', KEY, record);
    set({ record });
  },

  async clear() {
    await idbDelete('kv', KEY);
    set({ record: null });
  },
};

/** 是否已开启 */
export const hasLock = () => !!state.record;

/** 组件里读锁定状态（开启/关闭后自动重渲染） */
export function useLock(): { enabled: boolean; loaded: boolean; record: LockRecord | null } {
  const s = useSyncExternalStore(lockStore.subscribe, lockStore.get);
  return { enabled: !!s.record, loaded: s.loaded, record: s.record };
}
