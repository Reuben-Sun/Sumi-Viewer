import { createContext, useContext } from 'react';
import type { Editor } from '@sumi/core';
import type { ImportProgress } from './lib/importer';
import type { LibraryItem } from './lib/library';

export interface AppActions {
  openReader: (path: string) => void;
  openEditor: (path: string) => Promise<void>;
  /** 从图片 / 文件夹 / CBZ / PDF 新建 MCOMIC */
  newFromPaths: (paths: string[]) => Promise<void>;
  /**
   * 打开/拖入一批路径；convertArchives=false 时 .cbz/.zip 直接入库不转换（Shift 拖入）。
   * outputDir：当前在某个文件夹页面里时，转换出的 .mcomic 放进这个文件夹。
   */
  openPaths: (paths: string[], opts?: { convertArchives?: boolean; outputDir?: string }) => Promise<void>;
  goLibrary: () => void;
  toast: (msg: string, kind?: 'info' | 'error' | 'ok') => void;
  busy: <T>(label: string, fn: (progress: (p: ImportProgress) => void) => Promise<T>) => Promise<T>;
  confirm: (message: string, detail?: string, buttons?: string[]) => Promise<number>;
  setEditorRef: (e: Editor | null) => void;
  /** 当前编辑器里打开的文件路径（写回标签时要避开它，避免和未保存的修改打架） */
  editorPath: () => string | null | undefined;
  /** 把资料库标签写回文件（MCOMIC → meta.tags，其他 → 同目录 .sumi.json） */
  writeBackTags: (items: LibraryItem[]) => Promise<void>;
}

export const AppCtx = createContext<AppActions>(null as unknown as AppActions);
export const useApp = () => useContext(AppCtx);
