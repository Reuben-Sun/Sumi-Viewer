/**
 * 菜单命令的中转：主进程菜单 → App（必要时先回到资料库）→ LibraryView 执行。
 *
 * 偏好设置、打开文件这些动作都住在资料库页里。用户在阅读器/编辑器里按 ⌘, 时，
 * App 先切回资料库（编辑器有未保存修改会照常询问），LibraryView 挂载后再领走排队的命令。
 */
export type MenuCommand = 'preferences' | 'open' | 'new-comic' | 'add-folder';

let pending: MenuCommand | null = null;
const listeners = new Set<(cmd: MenuCommand) => void>();

export const menuCommands = {
  /** 有人在听（资料库已挂载）就直接交给它，否则先排队 */
  dispatch(cmd: MenuCommand) {
    if (listeners.size) listeners.forEach((l) => l(cmd));
    else pending = cmd;
  },
  /** LibraryView 挂载时订阅；会立刻领走排队中的命令 */
  subscribe(l: (cmd: MenuCommand) => void) {
    listeners.add(l);
    if (pending) {
      const cmd = pending;
      pending = null;
      queueMicrotask(() => l(cmd));
    }
    return () => {
      listeners.delete(l);
    };
  },
};
