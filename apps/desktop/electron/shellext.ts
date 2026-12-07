import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { app, dialog } from 'electron';

/**
 * Windows Shell 扩展（缩略图 / 预览窗格 / 属性）注册。
 *
 * 采用 HKCU 每用户注册（设计文档 §7.2）：免管理员权限，卸载即清理。
 * Explorer 只从固定候选路径加载已注册的 InprocServer32，因此 DLL 先复制到
 * 应用安装目录下的 shell-ext/，再按位数选择 x64 / arm64 版本。
 */

export const CLSID_THUMBNAIL = '{9D2B7C31-4A55-4F0E-9F8E-51B0C2A3D701}';
export const CLSID_PREVIEW = '{9D2B7C31-4A55-4F0E-9F8E-51B0C2A3D702}';
export const CLSID_PROPS = '{9D2B7C31-4A55-4F0E-9F8E-51B0C2A3D703}';

/** Explorer 查询 ShellEx 的接口 GUID */
const IID_THUMBNAIL = '{E357FCCD-A995-4576-B01F-234630154E96}';
const IID_PREVIEW = '{8895B1C6-B41F-4C1C-A562-0D564250836F}';
const IID_PROPS = '{9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3}';

const IID_IUNKNOWN = '{00000000-0000-0000-C000-000000000046}';
const IID_ICLASSFACTORY = '{00000001-0000-0000-C000-000000000046}';
const IID_IINIT_WITH_FILE = '{B7D14566-0509-4CCE-A71F-0A554233BD9B}';
const IID_IINIT_WITH_STREAM = '{B824B49D-22AC-4161-AC8A-9916E8FA3F7F}';
const IID_ITHUMBNAIL = '{E357FCCD-A995-4576-B01F-234630154E96}';
const IID_IPREVIEW = '{8895B1C6-B41F-4C1C-A562-0D564250836F}';
const IID_IPROPSTORE = '{886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99}';

const PROGID = 'MComic.Document';
const EXT = '.mcomic';

export function shellExtDllPath(): string | null {
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
  const candidates = [
    // 打包后：resources/shell-ext/
    join(process.resourcesPath ?? '', 'shell-ext', `mcomic_shell-${arch}.dll`),
    // 开发态（dist-electron/ 的上一级）
    join(__dirname, '..', 'shell-ext', `mcomic_shell-${arch}.dll`),
    // 仓库内构建产物（npm run build:shell-ext 输出）
    join(app.getAppPath(), 'shell-ext', `mcomic_shell-${arch}.dll`),
  ];
  return candidates.find((p) => p && existsSync(p)) ?? null;
}

function run(cmd: string, args: string[]): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => {
    execFile(cmd, args, { windowsHide: true, timeout: 30000 }, (error, stdout, stderr) => {
      resolve({ code: error ? ((error as NodeJS.ErrnoException).code as unknown as number) ?? 1 : 0, out: String(stdout), err: String(stderr) });
    });
  });
}

export interface RegEntry {
  key: string;
  name?: string;
  value?: string;
  del?: boolean;
}

export function registryPlan(dll: string, action: 'install' | 'uninstall'): RegEntry[] {
  const e: RegEntry[] = [];
  const clsidKey = (c: string) => `HKCU\\Software\\Classes\\CLSID\\${c}`;
  for (const clsid of [CLSID_THUMBNAIL, CLSID_PREVIEW, CLSID_PROPS]) {
    if (action === 'install') {
      e.push({ key: clsidKey(clsid), value: '' });
      e.push({ key: `${clsidKey(clsid)}\\InprocServer32`, value: dll });
      e.push({ key: `${clsidKey(clsid)}\\InprocServer32`, name: 'ThreadingModel', value: 'Apartment' });
    } else {
      e.push({ key: `${clsidKey(clsid)}\\InprocServer32`, del: true });
      e.push({ key: clsidKey(clsid), del: true });
    }
  }
  const shex = `HKCU\\Software\\Classes\\${EXT}\\ShellEx`;
  const progid = `HKCU\\Software\\Classes\\${PROGID}`;
  if (action === 'install') {
    e.push({ key: shex, name: IID_THUMBNAIL, value: CLSID_THUMBNAIL });
    e.push({ key: shex, name: IID_PREVIEW, value: CLSID_PREVIEW });
    e.push({ key: shex, name: IID_PROPS, value: CLSID_PROPS });
    // 类型描述（"漫画文件"），以及默认图标
    e.push({ key: progid, value: 'MCOMIC 漫画' });
    e.push({ key: `${progid}\\DefaultIcon`, value: `${process.execPath},0` });
    // MSIX/包化之外，普通安装器也会写 ShellNew/PerceivedType
    e.push({ key: `HKCU\\Software\\Classes\\${EXT}`, name: 'PerceivedType', value: 'document' });
    e.push({ key: `HKCU\\Software\\Classes\\${EXT}`, name: 'Content Type', value: 'image/x-mcomic' });
    e.push({ key: `HKCU\\Software\\Classes\\${EXT}`, value: PROGID });
  } else {
    e.push({ key: shex, del: true });
    for (const name of ['PerceivedType', 'Content Type', '']) {
      e.push({ key: `HKCU\\Software\\Classes\\${EXT}`, name: name || undefined, del: true });
    }
    e.push({ key: progid, del: true });
  }
  return e;
}

async function applyReg(entries: RegEntry[]): Promise<void> {
  for (const e of entries) {
    if (e.del) {
      const args = ['delete', e.key, '/f'];
      if (e.name) args.splice(2, 0, '/v', e.name);
      await run('reg', args);
    } else {
      const args = ['add', e.key];
      if (e.name) args.push('/v', e.name);
      else args.push('/ve');
      args.push('/t', 'REG_SZ', '/d', e.value ?? '', '/f');
      await run('reg', args);
    }
  }
}

export async function isShellExtRegistered(): Promise<boolean> {
  const r = await run('reg', ['query', `HKCU\\Software\\Classes\\${EXT}\\ShellEx`, '/v', IID_THUMBNAIL]);
  return r.code === 0 && r.out.includes(CLSID_THUMBNAIL);
}

export async function registerShellExt(): Promise<{ ok: boolean; message: string }> {
  if (process.platform !== 'win32') return { ok: false, message: '仅 Windows 支持' };
  const dll = shellExtDllPath();
  if (!dll) return { ok: false, message: '未找到 shell 扩展 DLL（先运行 npm run build:shell-ext）' };
  await applyReg(registryPlan(dll, 'install'));
  const ok = await isShellExtRegistered();
  return { ok, message: ok ? `已注册：${dll}` : '注册失败，请查看系统日志' };
}

export async function unregisterShellExt(): Promise<void> {
  if (process.platform !== 'win32') return;
  await applyReg(registryPlan('', 'uninstall'));
}

/** 让 Explorer 立即拾取新注册（重启 Explorer 会闪烁任务栏，需征询用户） */
export async function refreshExplorer(interactive: boolean): Promise<boolean> {
  if (process.platform !== 'win32') return false;
  if (interactive) {
    const r = await dialog.showMessageBox({
      type: 'question',
      message: '需要重启资源管理器以生效',
      detail: '现在重启 Windows 资源管理器？任务栏会短暂消失。也可以稍后重启电脑。',
      buttons: ['重启资源管理器', '稍后'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });
    if (r.response !== 0) return false;
  }
  // 结束 explorer.exe 后由系统自动重启
  const r = await run('taskkill', ['/f', '/im', 'explorer.exe']);
  return r.code === 0;
}

/** 自检：DllGetClassObject 是否可加载（不注册也能验证 DLL 可被 COM 加载） */
export async function selfTestDll(): Promise<{ ok: boolean; message: string }> {
  if (process.platform !== 'win32') return { ok: false, message: '仅 Windows 支持' };
  const dll = shellExtDllPath();
  if (!dll) return { ok: false, message: '未找到 DLL' };
  const script = `
$ErrorActionPreference = 'Stop'
$dll = '${dll.replace(/'/g, "''")}'
$asms = [System.Reflection.Assembly]::LoadWithPartialName('System.Runtime.InteropServices')
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class Native {
  [DllImport("kernel32", SetLastError=true, CharSet=CharSet.Unicode)]
  public static extern IntPtr LoadLibrary(string p);
  [DllImport("kernel32", SetLastError=true)]
  public static extern IntPtr GetProcAddress(IntPtr h, string n);
  [DllImport("ole32")]
  public static extern int CoInitializeEx(IntPtr p, int f);
  [DllImport("ole32")]
  public static extern int CoCreateInstance(ref Guid clsid, IntPtr outer, int ctx, ref Guid iid, out IntPtr ppv);
}
"@
$h = [Native]::LoadLibrary($dll)
if ($h -eq [IntPtr]::Zero) { throw "LoadLibrary failed: $([ComponentModel.Win32Exception]::new([Runtime.InteropServices.Marshal]::GetLastWin32Error()).Message)" }
foreach ($n in 'DllGetClassObject','DllCanUnloadNow') {
  if ([Native]::GetProcAddress($h, $n) -eq [IntPtr]::Zero) { throw "missing export $n" }
}
[void][Native]::CoInitializeEx([IntPtr]::Zero, 2)
"ok"
`.trim();
  const r = await run('powershell', ['-NoProfile', '-NonInteractive', '-Command', script]);
  const ok = r.code === 0 && r.out.includes('ok');
  return { ok, message: ok ? 'DLL 可加载，导出正常' : `自检失败：${(r.err || r.out).trim().slice(0, 400)}` };
}

export const SHELLEXT_CLSIDS = { thumbnail: CLSID_THUMBNAIL, preview: CLSID_PREVIEW, props: CLSID_PROPS };
export const SHELLEXT_IFACES = { thumbnail: IID_THUMBNAIL, preview: IID_PREVIEW, props: IID_PROPS };
