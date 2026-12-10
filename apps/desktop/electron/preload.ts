import { contextBridge, ipcRenderer, webUtils } from 'electron';

const inv = (ch: string, ...a: unknown[]) => ipcRenderer.invoke(ch, ...a);

const api = {
  fs: {
    open: (p: string, mode: 'r' | 'rw' | 'w') => inv('fs:open', p, mode) as Promise<number>,
    read: (id: number, off: number, len: number) => inv('fs:read', id, off, len) as Promise<Uint8Array>,
    write: (id: number, off: number, data: Uint8Array) => inv('fs:write', id, off, data) as Promise<void>,
    size: (id: number) => inv('fs:size', id) as Promise<number>,
    sync: (id: number) => inv('fs:sync', id) as Promise<void>,
    truncate: (id: number, len: number) => inv('fs:truncate', id, len) as Promise<void>,
    close: (id: number) => inv('fs:close', id) as Promise<void>,
    rename: (a: string, b: string) => inv('fs:rename', a, b) as Promise<void>,
    remove: (p: string) => inv('fs:remove', p) as Promise<void>,
    exists: (p: string) => inv('fs:exists', p) as Promise<boolean>,
    stat: (p: string) => inv('fs:stat', p),
    readFile: (p: string) => inv('fs:readFile', p) as Promise<Uint8Array>,
    writeFile: (p: string, d: Uint8Array | string) => inv('fs:writeFile', p, d) as Promise<void>,
    mkdir: (p: string) => inv('fs:mkdir', p) as Promise<void>,
    readDir: (p: string) => inv('fs:readDir', p),
    walk: (root: string, exts: string[], maxDepth?: number) => inv('fs:walk', root, exts, maxDepth),
  },
  zstd: {
    available: () => inv('zstd:available') as Promise<boolean>,
    compress: (d: Uint8Array, level: number) => inv('zstd:compress', d, level) as Promise<Uint8Array>,
  },
  dialog: {
    open: (o: object) => inv('dialog:open', o) as Promise<string[]>,
    save: (o: object) => inv('dialog:save', o) as Promise<string | null>,
    message: (o: object) => inv('dialog:message', o) as Promise<number>,
  },
  shell: {
    show: (p: string) => inv('shell:show', p),
    open: (p: string) => inv('shell:open', p),
    external: (url: string) => inv('shell:external', url),
  },
  lib: {
    load: () => inv('lib:load') as Promise<string | null>,
    save: (json: string) => inv('lib:save', json) as Promise<void>,
  },
  thumb: {
    get: (k: string) => inv('thumb:get', k) as Promise<Uint8Array | null>,
    put: (k: string, d: Uint8Array) => inv('thumb:put', k, d) as Promise<void>,
    remove: (k: string) => inv('thumb:remove', k) as Promise<void>,
  },
  app: {
    initialFiles: () => inv('app:initial-files') as Promise<string[]>,
    info: () => inv('app:info') as Promise<{ version: string; platform: string; userData: string }>,
    onOpenFiles: (cb: (files: string[]) => void) => {
      const h = (_: unknown, f: string[]) => cb(f);
      ipcRenderer.on('app:open-files', h);
      return () => {
        ipcRenderer.off('app:open-files', h);
      };
    },
    onCloseRequest: (cb: () => void) => {
      const h = () => cb();
      ipcRenderer.on('app:close-request', h);
      return () => {
        ipcRenderer.off('app:close-request', h);
      };
    },
    confirmClose: () => ipcRenderer.send('app:close-confirmed'),
    setTitle: (t: string) => inv('win:title', t),
  },
  menu: {
    /** 界面语言变化时通知主进程重建菜单 */
    setLang: (lang: string) => inv('menu:lang', lang),
    /** 菜单项：偏好设置 / 打开 / 新建 / 添加文件夹 */
    onCommand: (cb: (cmd: 'preferences' | 'open' | 'new-comic' | 'add-folder') => void) => {
      const h = (_: unknown, cmd: 'preferences' | 'open' | 'new-comic' | 'add-folder') => cb(cmd);
      ipcRenderer.on('menu:command', h);
      return () => {
        ipcRenderer.off('menu:command', h);
      };
    },
  },
  shellExt: {
    status: () => inv('shellext:status') as Promise<{ platform: string; dll: string | null; registered: boolean }>,
    register: () => inv('shellext:register') as Promise<{ ok: boolean; message: string }>,
    unregister: () => inv('shellext:unregister') as Promise<void>,
    selftest: () => inv('shellext:selftest') as Promise<{ ok: boolean; message: string }>,
  },
  /** 拖拽进来的 File → 本地路径 */
  pathForFile: (f: File) => webUtils.getPathForFile(f),
};

contextBridge.exposeInMainWorld('sumi', api);
export type SumiApi = typeof api;
