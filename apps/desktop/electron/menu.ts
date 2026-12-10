/**
 * 应用菜单（macOS 顶部菜单栏；Windows/Linux 隐藏菜单栏，但快捷键照样生效）。
 *
 * 按 Apple 的菜单规范组织：
 *   Sumi Viewer：关于、偏好设置…（⌘,）、服务、隐藏/显示、退出
 *   文件 / 编辑 / 显示 / 窗口：系统标准项
 *   帮助：Sumi Viewer 帮助、隐私说明、联系我们、报告问题、项目主页
 *
 * 菜单文字跟随渲染层的界面语言（用户在设置里选的那个，而不是系统语言），
 * 渲染层切换语言时发 `menu:lang` 过来，这里重建一次。
 */
import { app, BrowserWindow, dialog, Menu, shell, type MenuItemConstructorOptions } from 'electron';
import {
  HELP_EMAIL,
  ISSUES_URL,
  MAILTO_URL,
  REPO_URL,
  helpUrl,
  isLangPref,
  privacyUrl,
  resolveLang,
  translate,
  type Lang,
  type MessageKey,
} from '@sumi/i18n';

/** 菜单发给渲染层的命令 */
export type MenuCommand = 'preferences' | 'open' | 'new-comic' | 'add-folder';

let lang: Lang = resolveLang('system', [app.getLocale(), ...app.getPreferredSystemLanguages()]);

export function setMenuLang(next: string) {
  // 渲染层传来的是已解析的具体语言；容错：传偏好值也能处理
  const resolved = isLangPref(next) ? resolveLang(next, [app.getLocale(), ...app.getPreferredSystemLanguages()]) : lang;
  if (resolved === lang) return;
  lang = resolved;
  buildMenu();
}

const t = (key: MessageKey, params?: Record<string, string | number>) => translate(lang, key, params);

function send(cmd: MenuCommand) {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
  win.webContents.send('menu:command', cmd);
}

const open = (url: string) => () => void shell.openExternal(url);

function showAbout() {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  if (process.platform === 'darwin') {
    app.showAboutPanel();
    return;
  }
  const opts = {
    type: 'none' as const,
    title: t('menu.about'),
    message: `Sumi Viewer ${app.getVersion()}`,
    detail: `${t('menu.aboutDetail')}\n\n${HELP_EMAIL}\n${REPO_URL.replace('https://', '')}`,
    buttons: [t('common.ok')],
  };
  void (win ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts));
}

export function buildMenu() {
  const mac = process.platform === 'darwin';

  app.setAboutPanelOptions({
    applicationName: 'Sumi Viewer',
    applicationVersion: app.getVersion(),
    version: '',
    credits: `${t('menu.aboutDetail')}\n${HELP_EMAIL}`,
    website: REPO_URL,
    copyright: 'Copyright © 2026 Sumi',
  });

  const template: MenuItemConstructorOptions[] = [
    ...(mac
      ? ([
          {
            label: 'Sumi Viewer',
            submenu: [
              { label: t('menu.about'), click: showAbout },
              { type: 'separator' },
              { label: t('menu.preferences'), accelerator: 'Cmd+,', click: () => send('preferences') },
              { type: 'separator' },
              { label: t('menu.services'), role: 'services' },
              { type: 'separator' },
              { label: t('menu.hide'), role: 'hide' },
              { label: t('menu.hideOthers'), role: 'hideOthers' },
              { label: t('menu.showAll'), role: 'unhide' },
              { type: 'separator' },
              { label: t('menu.quit'), role: 'quit' },
            ],
          },
        ] as MenuItemConstructorOptions[])
      : []),
    {
      label: t('menu.file'),
      submenu: [
        { label: t('menu.open'), accelerator: 'CmdOrCtrl+O', click: () => send('open') },
        { label: t('menu.newComic'), accelerator: 'CmdOrCtrl+N', click: () => send('new-comic') },
        { label: t('menu.addFolder'), accelerator: 'CmdOrCtrl+Shift+O', click: () => send('add-folder') },
        { type: 'separator' },
        // Windows 没有"应用菜单"，偏好设置放在文件菜单里（Ctrl+,）
        ...(mac
          ? []
          : ([
              { label: t('menu.preferences'), accelerator: 'Ctrl+,', click: () => send('preferences') },
              { type: 'separator' },
            ] as MenuItemConstructorOptions[])),
        { label: t('menu.close'), role: 'close' },
        ...(mac ? [] : ([{ label: t('menu.quit'), role: 'quit' }] as MenuItemConstructorOptions[])),
      ],
    },
    {
      label: t('menu.edit'),
      submenu: [
        { label: t('menu.undo'), role: 'undo' },
        { label: t('menu.redo'), role: 'redo' },
        { type: 'separator' },
        { label: t('menu.cut'), role: 'cut' },
        { label: t('menu.copy'), role: 'copy' },
        { label: t('menu.paste'), role: 'paste' },
        { label: t('menu.selectAll'), role: 'selectAll' },
      ],
    },
    {
      label: t('menu.view'),
      submenu: [
        { label: t('menu.actualSize'), role: 'resetZoom' },
        { label: t('menu.zoomIn'), role: 'zoomIn' },
        { label: t('menu.zoomOut'), role: 'zoomOut' },
        { type: 'separator' },
        { label: t('menu.fullscreen'), role: 'togglefullscreen' },
        ...(app.isPackaged
          ? []
          : ([
              { type: 'separator' },
              { label: t('menu.reload'), role: 'reload' },
              { label: t('menu.devtools'), role: 'toggleDevTools' },
            ] as MenuItemConstructorOptions[])),
      ],
    },
    {
      label: t('menu.window'),
      role: 'windowMenu',
      submenu: [
        { label: t('menu.minimize'), role: 'minimize' },
        { label: t('menu.zoom'), role: 'zoom' },
        ...(mac ? ([{ type: 'separator' }, { label: t('menu.front'), role: 'front' }] as MenuItemConstructorOptions[]) : []),
      ],
    },
    {
      label: t('menu.help'),
      // role: 'help' 让 macOS 在帮助菜单顶部自动加上搜索框
      role: 'help',
      submenu: [
        { label: t('menu.helpDoc'), click: open(helpUrl(lang)) },
        { label: t('menu.privacy'), click: open(privacyUrl(lang)) },
        { type: 'separator' },
        { label: t('menu.contact', { email: HELP_EMAIL }), click: open(MAILTO_URL) },
        { label: t('menu.issues'), click: open(ISSUES_URL) },
        { label: t('menu.homepage'), click: open(REPO_URL) },
        ...(mac ? [] : ([{ type: 'separator' }, { label: t('menu.about'), click: showAbout }] as MenuItemConstructorOptions[])),
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
