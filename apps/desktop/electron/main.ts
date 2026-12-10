import { app, BrowserWindow, dialog, ipcMain, net, protocol, shell } from 'electron';
import { mkdir, open, readdir, readFile, rename, rm, stat, writeFile, type FileHandle } from 'node:fs/promises';
import { existsSync, statSync } from 'node:fs';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as zlib from 'node:zlib';
import {
  isShellExtRegistered,
  refreshExplorer,
  registerShellExt,
  selfTestDll,
  shellExtDllPath,
  unregisterShellExt,
} from './shellext';
import { buildMenu, setMenuLang } from './menu';

const DEV_URL = process.env.VITE_DEV_SERVER_URL;
const BOOK_EXTS = new Set(['.mcomic', '.pdf', '.cbz', '.zip', '.png', '.jpg', '.jpeg', '.webp', '.avif', '.gif', '.bmp']);
const RENDERER_DIR = join(__dirname, '..', 'dist');

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

let win: BrowserWindow | null = null;
let allowClose = false;
const pendingFiles: string[] = [];

function filesFromArgv(argv: string[]): string[] {
  return argv
    .slice(app.isPackaged ? 1 : 2)
    .filter((a) => {
      if (a.startsWith('-') || !existsSync(a)) return false;
      try {
        return statSync(a).isDirectory() ? a !== '.' && resolve(a) !== resolve(app.getAppPath()) : BOOK_EXTS.has(extname(a).toLowerCase());
      } catch {
        return false;
      }
    })
    .map((a) => resolve(a));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  pendingFiles.push(...filesFromArgv(process.argv));
  app.on('second-instance', (_e, argv) => {
    const files = filesFromArgv(argv);
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
      if (files.length) win.webContents.send('app:open-files', files);
    }
  });
}

// macOS 双击文件
app.on('open-file', (e, path) => {
  e.preventDefault();
  if (win) win.webContents.send('app:open-files', [path]);
  else pendingFiles.push(path);
});

function createWindow() {
  allowClose = false;
  win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#16171a',
    title: 'Sumi Viewer',
    icon: join(__dirname, '..', 'build', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  win.on('close', (e) => {
    if (allowClose) return;
    e.preventDefault();
    win?.webContents.send('app:close-request');
  });
  win.on('closed', () => {
    win = null;
  });
  // 外链用系统浏览器打开
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  if (DEV_URL) {
    void win.loadURL(DEV_URL);
    win.webContents.openDevTools({ mode: 'detach' });
  } else {
    void win.loadURL('app://bundle/index.html');
  }
}

// ───────────── 文件句柄桥接（渲染进程 RandomAccessFile） ─────────────
const handles = new Map<number, FileHandle>();
let nextHandle = 1;
function fh(id: number): FileHandle {
  const h = handles.get(id);
  if (!h) throw new Error(`bad file handle ${id}`);
  return h;
}

function registerIpc() {
  ipcMain.handle('fs:open', async (_e, path: string, mode: 'r' | 'rw' | 'w') => {
    if (mode === 'w') await mkdir(dirname(path), { recursive: true });
    const h = await open(path, mode === 'r' ? 'r' : mode === 'rw' ? 'r+' : 'w+');
    const id = nextHandle++;
    handles.set(id, h);
    return id;
  });
  ipcMain.handle('fs:read', async (_e, id: number, off: number, len: number) => {
    const buf = Buffer.allocUnsafe(len);
    let got = 0;
    while (got < len) {
      const { bytesRead } = await fh(id).read(buf, got, len - got, off + got);
      if (!bytesRead) break;
      got += bytesRead;
    }
    return new Uint8Array(buf.buffer, buf.byteOffset, got);
  });
  ipcMain.handle('fs:write', async (_e, id: number, off: number, data: Uint8Array) => {
    let done = 0;
    while (done < data.length) {
      const { bytesWritten } = await fh(id).write(data, done, data.length - done, off + done);
      done += bytesWritten;
    }
  });
  ipcMain.handle('fs:size', async (_e, id: number) => (await fh(id).stat()).size);
  ipcMain.handle('fs:sync', async (_e, id: number) => fh(id).datasync());
  ipcMain.handle('fs:truncate', async (_e, id: number, len: number) => fh(id).truncate(len));
  ipcMain.handle('fs:close', async (_e, id: number) => {
    const h = handles.get(id);
    handles.delete(id);
    await h?.close();
  });
  ipcMain.handle('fs:rename', async (_e, a: string, b: string) => {
    // Windows: 目标存在时 rename 会失败 → 先删除
    try {
      await rename(a, b);
    } catch (err) {
      if (process.platform === 'win32') {
        await rm(b, { force: true });
        await rename(a, b);
      } else throw err;
    }
  });
  ipcMain.handle('fs:remove', async (_e, p: string) => rm(p, { force: true, recursive: true }));
  ipcMain.handle('fs:exists', async (_e, p: string) => existsSync(p));
  ipcMain.handle('fs:stat', async (_e, p: string) => {
    try {
      const s = await stat(p);
      return { size: s.size, mtime: s.mtimeMs, isDir: s.isDirectory(), ino: String(s.ino) };
    } catch {
      return null;
    }
  });
  ipcMain.handle('fs:readFile', async (_e, p: string) => {
    const b = await readFile(p);
    return new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
  });
  ipcMain.handle('fs:writeFile', async (_e, p: string, data: Uint8Array | string) => {
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, data);
  });
  ipcMain.handle('fs:mkdir', async (_e, p: string) => mkdir(p, { recursive: true }));
  ipcMain.handle('fs:readDir', async (_e, p: string) => {
    const out: { name: string; path: string; isDir: boolean; size: number; mtime: number }[] = [];
    for (const d of await readdir(p, { withFileTypes: true })) {
      if (d.name.startsWith('.')) continue;
      const full = join(p, d.name);
      try {
        const s = await stat(full);
        out.push({ name: d.name, path: full, isDir: s.isDirectory(), size: s.size, mtime: s.mtimeMs });
      } catch {
        /* skip */
      }
    }
    return out;
  });
  /** 递归列出文件（扩展名过滤），用于库扫描与图片文件夹导入 */
  ipcMain.handle('fs:walk', async (_e, root: string, exts: string[], maxDepth = 12) => {
    const want = new Set(exts.map((x) => x.toLowerCase()));
    const out: { path: string; rel: string; size: number; mtime: number; ino: string }[] = [];
    const walk = async (d: string, rel: string, depth: number) => {
      let ents;
      try {
        ents = await readdir(d, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of ents) {
        if (e.name.startsWith('.') || e.name === '__MACOSX' || e.name === 'node_modules') continue;
        const full = join(d, e.name);
        if (e.isDirectory()) {
          if (depth < maxDepth) await walk(full, rel + e.name + '/', depth + 1);
        } else if (want.has(extname(e.name).toLowerCase())) {
          try {
            const s = await stat(full);
            out.push({ path: full, rel: rel + e.name, size: s.size, mtime: s.mtimeMs, ino: String(s.ino) });
          } catch {
            /* skip */
          }
        }
      }
    };
    await walk(root, '', 0);
    return out;
  });

  // zstd（Node 24 内置）
  const z = zlib as unknown as { zstdCompressSync?: (b: Uint8Array, o?: object) => Buffer; constants: Record<string, number> };
  ipcMain.handle('zstd:available', () => typeof z.zstdCompressSync === 'function');
  ipcMain.handle('zstd:compress', (_e, data: Uint8Array, level: number) => {
    const out = z.zstdCompressSync!(data, { params: { [z.constants.ZSTD_c_compressionLevel]: level } });
    return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
  });

  // 对话框
  ipcMain.handle('dialog:open', async (_e, o: Electron.OpenDialogOptions) => {
    const r = await dialog.showOpenDialog(win!, o);
    return r.canceled ? [] : r.filePaths;
  });
  ipcMain.handle('dialog:save', async (_e, o: Electron.SaveDialogOptions) => {
    const r = await dialog.showSaveDialog(win!, o);
    return r.canceled ? null : r.filePath;
  });
  ipcMain.handle('dialog:message', async (_e, o: Electron.MessageBoxOptions) => (await dialog.showMessageBox(win!, o)).response);
  ipcMain.handle('shell:show', (_e, p: string) => shell.showItemInFolder(p));
  // 只用系统浏览器打开文档站 / 邮件 / Issues 这类固定外链（渲染进程不能自由发起导航）
  ipcMain.handle('shell:external', async (_e, url: string) => {
    if (!/^(https:\/\/|mailto:)/.test(url)) throw new Error(`拒绝打开：${url}`);
    await shell.openExternal(url);
  });
  ipcMain.handle('shell:open', (_e, p: string) => shell.openPath(p));

  // 库与缩略图缓存（userData）
  const userData = app.getPath('userData');
  const libPath = join(userData, 'library.json');
  const thumbDir = join(userData, 'thumbs');
  ipcMain.handle('lib:load', async () => {
    try {
      return await readFile(libPath, 'utf8');
    } catch {
      return null;
    }
  });
  ipcMain.handle('lib:save', async (_e, json: string) => {
    await mkdir(userData, { recursive: true });
    const tmp = `${libPath}.tmp`;
    await writeFile(tmp, json, 'utf8');
    await rename(tmp, libPath);
  });
  const thumbPath = (key: string) => join(thumbDir, `${key.replace(/[^a-zA-Z0-9_-]/g, '_')}.img`);
  ipcMain.handle('thumb:get', async (_e, key: string) => {
    try {
      const b = await readFile(thumbPath(key));
      return new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
    } catch {
      return null;
    }
  });
  ipcMain.handle('thumb:put', async (_e, key: string, data: Uint8Array) => {
    await mkdir(thumbDir, { recursive: true });
    await writeFile(thumbPath(key), data);
  });
  ipcMain.handle('thumb:remove', async (_e, key: string) => rm(thumbPath(key), { force: true }));

  // Windows Shell 扩展（缩略图 / 预览窗格 / 属性）
  ipcMain.handle('shellext:status', async () => ({
    platform: process.platform,
    dll: shellExtDllPath(),
    registered: process.platform === 'win32' ? await isShellExtRegistered() : false,
  }));
  ipcMain.handle('shellext:register', async () => {
    const r = await registerShellExt();
    if (r.ok) void refreshExplorer(true);
    return r;
  });
  ipcMain.handle('shellext:unregister', async () => {
    await unregisterShellExt();
    void refreshExplorer(true);
  });
  ipcMain.handle('shellext:selftest', () => selfTestDll());

  ipcMain.handle('app:initial-files', () => pendingFiles.splice(0));
  ipcMain.handle('app:info', () => ({ version: app.getVersion(), platform: process.platform, userData }));
  ipcMain.on('app:close-confirmed', () => {
    allowClose = true;
    win?.close();
  });
  ipcMain.handle('win:title', (_e, t: string) => win?.setTitle(t));
  // 渲染层的界面语言变了：菜单跟着换（菜单语言与界面一致，而不是跟系统）
  ipcMain.handle('menu:lang', (_e, lang: string) => setMenuLang(lang));
}

app.whenReady().then(() => {
  protocol.handle('app', (req) => {
    const url = new URL(req.url);
    const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    const full = normalize(join(RENDERER_DIR, rel || 'index.html'));
    if (!full.startsWith(RENDERER_DIR + sep) && full !== RENDERER_DIR) return new Response('forbidden', { status: 403 });
    return net.fetch(pathToFileURL(full).toString()).then((res) => {
      if (!full.endsWith('.html')) return res;
      const headers = new Headers(res.headers);
      headers.set(
        'Content-Security-Policy',
        "default-src 'self' blob: data:; img-src 'self' blob: data:; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; connect-src 'self' blob: data:",
      );
      return new Response(res.body, { status: res.status, headers });
    });
  });
  // macOS 顶部菜单栏（关于 / 偏好设置 / 帮助 / 隐私…）；Windows 隐藏菜单栏，但快捷键仍可用
  buildMenu();
  registerIpc();
  createWindow();
  app.on('activate', () => {
    if (!win) createWindow();
  });
});

app.on('window-all-closed', () => {
  for (const h of handles.values()) void h.close();
  handles.clear();
  app.quit();
});
