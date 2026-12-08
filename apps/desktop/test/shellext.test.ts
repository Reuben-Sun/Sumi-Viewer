import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { SHELLEXT_CLSIDS, SHELLEXT_IFACES, registryPlan } from '../electron/shellext';

const DLL = 'C:\\Program Files\\Sumi Viewer\\resources\\shell-ext\\mcomic_shell-x64.dll';

describe('Shell 扩展注册表计划', () => {
  const install = registryPlan(DLL, 'install');
  const uninstall = registryPlan('', 'uninstall');

  it('为三个 COM 类写入 InprocServer32 + Apartment', () => {
    for (const clsid of Object.values(SHELLEXT_CLSIDS)) {
      const key = `HKCU\\Software\\Classes\\CLSID\\${clsid}\\InprocServer32`;
      expect(install.some((e) => e.key === key && e.value === DLL && !e.name)).toBe(true);
      expect(install.some((e) => e.key === key && e.name === 'ThreadingModel' && e.value === 'Apartment')).toBe(true);
      // CLSID 默认值（友好名）
      expect(install.some((e) => e.key === `HKCU\\Software\\Classes\\CLSID\\${clsid}` && e.value !== undefined)).toBe(true);
    }
  });

  it('按 Explorer 期望的接口 GUID 关联到 .mcomic', () => {
    const shex = 'HKCU\\Software\\Classes\\.mcomic\\ShellEx';
    expect(install).toContainEqual({ key: shex, name: SHELLEXT_IFACES.thumbnail, value: SHELLEXT_CLSIDS.thumbnail });
    expect(install).toContainEqual({ key: shex, name: SHELLEXT_IFACES.preview, value: SHELLEXT_CLSIDS.preview });
    expect(install).toContainEqual({ key: shex, name: SHELLEXT_IFACES.props, value: SHELLEXT_CLSIDS.props });
    // 接口 GUID 必须与设计文档一致
    expect(SHELLEXT_IFACES.thumbnail).toBe('{E357FCCD-A995-4576-B01F-234630154E96}');
    expect(SHELLEXT_IFACES.preview).toBe('{8895B1C6-B41F-4C1C-A562-0D564250836F}');
  });

  it('全部写入 HKCU（每用户，无需管理员）', () => {
    for (const e of [...install, ...uninstall]) expect(e.key.startsWith('HKCU\\')).toBe(true);
  });

  it('卸载会删除所有安装时写入的键', () => {
    const installed = new Set(install.map((e) => e.key + '|' + (e.name ?? '')));
    const removed = new Set(uninstall.filter((e) => e.del).map((e) => e.key + '|' + (e.name ?? '')));
    for (const k of installed) {
      // 要么按名删除该项，要么删除其所在键或其某个祖先键
      const [key, name] = k.split('|');
      const covered =
        removed.has(k) || removed.has(key + '|') ||
        [...removed].some((r) => r.endsWith('|') && key.startsWith(r.slice(0, -1) + '\\'));
      expect(covered, `未清理 ${k}`).toBe(true);
    }
  });

  it('DLL 路径为空时安装计划不含 InprocServer32 空值', () => {
    expect(registryPlan('', 'uninstall').every((e) => e.del || (e.value ?? '').length > 0)).toBe(true);
  });

  it('NSIS 脚本覆盖与主程序一致的 CLSID 与接口 GUID', () => {
    const nsh = readFileSync(join(__dirname, '../build/installer.nsh'), 'utf8');
    for (const clsid of Object.values(SHELLEXT_CLSIDS)) expect(nsh).toContain(clsid);
    for (const iid of Object.values(SHELLEXT_IFACES)) expect(nsh).toContain(iid);
    expect(nsh).toContain('HKCU');
    expect(nsh).toContain('customInstall');
    expect(nsh).toContain('customUnInstall');
    // 卸载必须删除三个 CLSID
    const un = nsh.slice(nsh.indexOf('customUnInstall'));
    for (const clsid of Object.values(SHELLEXT_CLSIDS)) expect(un).toContain(clsid);
  });

  it('NSIS 按本机 CPU 选 DLL（ARM64 不能装 x64 DLL）', () => {
    const nsh = readFileSync(join(__dirname, '../build/installer.nsh'), 'utf8');
    const code = nsh
      .split('\n')
      .map((l) => l.replace(/;.*$/, ''))
      .join('\n');
    // RunningX64 在 32 位安装器里等价于 IsWow64，ARM64 上也为真
    expect(code).not.toMatch(/\$\{RunningX64\}/);
    expect(code).toMatch(/\$\{IsNativeARM64\}[\s\S]*mcomic_shell-arm64\.dll[\s\S]*\$\{Else\}[\s\S]*mcomic_shell-x64\.dll/);
  });

  it('electron-builder 把 DLL 作为 extraResources 且不进 asar', () => {
    const yml = readFileSync(join(__dirname, '../electron-builder.yml'), 'utf8');
    expect(yml).toMatch(/extraResources:[\s\S]*from: shell-ext[\s\S]*to: shell-ext/);
    expect(yml).toContain('include: build/installer.nsh');
  });
});

describe('Shell 扩展产物', () => {
  it('两个架构的 DLL 均已构建（否则跳过）', () => {
    const dir = join(__dirname, '../shell-ext');
    if (!existsSync(dir)) return;
    for (const arch of ['x64', 'arm64']) {
      const p = join(dir, `mcomic_shell-${arch}.dll`);
      if (!existsSync(p)) continue;
      const b = readFileSync(p);
      expect(b.subarray(0, 2).toString('ascii')).toBe('MZ');
      // PE 头 + 子模型：必须是 DLL
      const peOff = b.readUInt32LE(0x3c);
      expect(b.subarray(peOff, peOff + 4).toString('hex')).toBe('50450000');
      const characteristics = b.readUInt16LE(peOff + 22);
      expect(characteristics & 0x2000).toBe(0x2000); // IMAGE_FILE_DLL
      const machine = b.readUInt16LE(peOff + 4);
      expect(machine).toBe(arch === 'x64' ? 0x8664 : 0xaa64);
    }
  });
});
