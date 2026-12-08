/** 极简 IndexedDB 封装：stores = items(库条目) / thumbs(封面缩略图 Blob) / files(Web 回落文件) / kv */
const DB_NAME = 'sumi';
const STORES = ['items', 'thumbs', 'files', 'kv'] as const;
type Store = (typeof STORES)[number];

let dbp: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbp;
}

function tx<T>(store: Store, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return db().then(
    (d) =>
      new Promise<T>((resolve, reject) => {
        const t = d.transaction(store, mode);
        const r = fn(t.objectStore(store));
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      }),
  );
}

export const idbGet = <T>(store: Store, key: string) => tx<T | undefined>(store, 'readonly', (s) => s.get(key));
export const idbPut = (store: Store, key: string, value: unknown) => tx(store, 'readwrite', (s) => s.put(value, key)).then(() => undefined);
export const idbDelete = (store: Store, key: string) => tx(store, 'readwrite', (s) => s.delete(key)).then(() => undefined);
export const idbAll = <T>(store: Store) => tx<T[]>(store, 'readonly', (s) => s.getAll());

export const idbClear = (store: Store) =>
  db().then(
    (d) =>
      new Promise<void>((resolve, reject) => {
        const t = d.transaction(store, 'readwrite');
        const r = t.objectStore(store).clear();
        r.onsuccess = () => resolve();
        r.onerror = () => reject(r.error);
      }),
  );
