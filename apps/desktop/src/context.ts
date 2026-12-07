import { createContext, useContext } from 'react';
import type { Editor } from '@sumi/core';
import type { ImportProgress } from './lib/importer';

export interface AppActions {
  openReader: (path: string) => void;
  openEditor: (path: string) => Promise<void>;
  /** 从图片 / 文件夹 / CBZ / PDF 新建 MCOMIC */
  newFromPaths: (paths: string[]) => Promise<void>;
  openPaths: (paths: string[]) => Promise<void>;
  goLibrary: () => void;
  toast: (msg: string, kind?: 'info' | 'error' | 'ok') => void;
  busy: <T>(label: string, fn: (progress: (p: ImportProgress) => void) => Promise<T>) => Promise<T>;
  confirm: (message: string, detail?: string, buttons?: string[]) => Promise<number>;
  setEditorRef: (e: Editor | null) => void;
}

export const AppCtx = createContext<AppActions>(null as unknown as AppActions);
export const useApp = () => useContext(AppCtx);
