import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Editor, initCore } from '@sumi/core';
import { configurePdf } from '@sumi/reader';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { AppCtx, type AppActions } from './context';
import { library } from './lib/library';
import { installIpcZstd, ipcFS, statPath, sumi } from './lib/sumi';
import { importPaths, type ImportProgress } from './lib/importer';
import { writeBackTags as writeBackToFiles } from './lib/writeback';
import { makeCover } from './lib/encode';
import { basename, bookKindOfPath, fmtBytes, joinPath, stem } from './lib/util';
import { reserveUnique } from './lib/naming';
import { concurrencyCap, initialConcurrency, runAdaptive } from './lib/parallel';
import { encoderParallelism } from './lib/encode';
import { LibraryView } from './views/LibraryView';
import { ReaderView } from './views/ReaderView';
import { EditorView } from './views/EditorView';

type Route =
  | { view: 'library' }
  | { view: 'reader'; path: string; key: number }
  /** 多张图片 / 文件夹作为一本书直接阅读（不落盘） */
  | { view: 'reader-images'; paths: string[]; title?: string; key: number }
  | { view: 'editor'; editor: Editor; key: number };

configurePdf({ workerSrc: pdfWorkerUrl, assetsBase: new URL('./pdfjs/', document.baseURI).toString() });

interface Toast {
  id: number;
  msg: string;
  kind: 'info' | 'error' | 'ok';
}

export function App() {
  const [ready, setReady] = useState(false);
  const [route, setRoute] = useState<Route>({ view: 'library' });
  const [progress, setProgress] = useState<{ label: string; p: ImportProgress | null } | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const editorRef = useRef<Editor | null>(null);
  const keyRef = useRef(1);

  const toast = useCallback((msg: string, kind: Toast['kind'] = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, msg, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 7000 : 3500);
  }, []);

  const busy = useCallback(async <T,>(label: string, fn: (p: (p: ImportProgress) => void) => Promise<T>) => {
    setProgress({ label, p: null });
    try {
      return await fn((p) => setProgress({ label, p }));
    } finally {
      setProgress(null);
    }
  }, []);

  const confirm = useCallback(
    (message: string, detail?: string, buttons = ['确定', '取消']) =>
      sumi.dialog.message({ type: 'question', message, detail, buttons, defaultId: 0, cancelId: buttons.length - 1, noLink: true }),
    [],
  );

  /** 离开编辑器前确认未保存内容；返回 false 表示取消 */
  const leaveEditor = useCallback(async (): Promise<boolean> => {
    const ed = editorRef.current;
    if (!ed || !ed.dirty) return true;
    const r = await confirm('有未保存的修改', `“${ed.meta.title || '未命名'}”的修改尚未保存。`, ['保存', '不保存', '取消']);
    if (r === 2) return false;
    if (r === 0) {
      try {
        if (ed.path) await ed.saveFast();
        else {
          const p = await sumi.dialog.save({ defaultPath: `${ed.meta.title || '未命名'}.mcomic`, filters: [{ name: 'MCOMIC', extensions: ['mcomic'] }] });
          if (!p) return false;
          await ed.saveAs(p);
          await library.addFiles([p]);
        }
        if (ed.path) void library.refresh(ed.path);
      } catch (e) {
        toast(`保存失败：${(e as Error).message}`, 'error');
        return false;
      }
    }
    return true;
  }, [confirm, toast]);

  const closeEditor = useCallback(async () => {
    const ed = editorRef.current;
    if (ed) await ed.close();
    editorRef.current = null;
  }, []);

  const goLibrary = useCallback(async () => {
    if (!(await leaveEditor())) return;
    await closeEditor();
    setRoute({ view: 'library' });
  }, [leaveEditor, closeEditor]);

  const openReader = useCallback(
    async (path: string) => {
      if (!(await leaveEditor())) return;
      await closeEditor();
      setRoute({ view: 'reader', path, key: keyRef.current++ });
    },
    [leaveEditor, closeEditor],
  );

  const openImages = useCallback(
    async (paths: string[], title?: string) => {
      if (!paths.length) return;
      if (!(await leaveEditor())) return;
      await closeEditor();
      setRoute({ view: 'reader-images', paths, title, key: keyRef.current++ });
    },
    [leaveEditor, closeEditor],
  );

  const openEditor = useCallback(
    async (path: string) => {
      if (!(await leaveEditor())) return;
      await closeEditor();
      try {
        const ed = await Editor.open(ipcFS, path);
        editorRef.current = ed;
        setRoute({ view: 'editor', editor: ed, key: keyRef.current++ });
        if (ed.readOnly) toast('此文件标记为只读归档，保存时需确认', 'info');
      } catch (e) {
        toast(`无法打开编辑：${(e as Error).message}`, 'error');
      }
    },
    [leaveEditor, closeEditor, toast],
  );

  const newFromPaths = useCallback(
    async (paths: string[]) => {
      if (!paths.length) return;
      if (!(await leaveEditor())) return;
      try {
        const r = await busy('正在导入', (p) => importPaths(paths, library.data.encode, p));
        if (!r.pages.length) {
          toast(`没有可导入的图片${r.errors.length ? '：' + r.errors[0] : ''}`, 'error');
          return;
        }
        await closeEditor();
        const ed = Editor.create({ title: r.title, ...r.meta }, ipcFS);
        ed.insert(0, r.pages);
        const first = r.pages[0];
        try {
          ed.setCover(await makeCover(first.bytes), ed.pages[0].pageId);
        } catch {
          /* 无封面时回落页 0 */
        }
        // 新建内容视为一个整体，清掉中间的撤销步骤
        ed.clearHistory();
        editorRef.current = ed;
        setRoute({ view: 'editor', editor: ed, key: keyRef.current++ });
        const enc = library.data.encode;
        const q = enc.codec === 'original' ? '原图' : enc.quality >= 100 ? '无损' : `q${enc.quality}`;
        toast(
          `已导入 ${r.pages.length} 页（${enc.codec === 'original' ? '原图' : enc.codec.toUpperCase()} · ${q}）${r.errors.length ? `，${r.errors.length} 个错误` : ''}`,
          r.errors.length ? 'error' : 'ok',
        );
        if (r.errors.length) console.warn(r.errors);
      } catch (e) {
        toast(`导入失败：${(e as Error).message}`, 'error');
      }
    },
    [busy, closeEditor, leaveEditor, toast],
  );

  /** 同一目录里并行转换时预占名字，避免两本同名各写一份 */
  const reserved = useRef(new Map<string, Set<string>>());

  const reserveName = async (dir: string, base: string, ext: string): Promise<string> => {
    let set = reserved.current.get(dir);
    if (!set) {
      const names = new Set<string>((await sumi.fs.readDir(dir)).map((e: { name: string }) => e.name));
      set = names;
      reserved.current.set(dir, set);
    }
    return reserveUnique(set, base, ext);
  };

  /**
   * 一个路径组 → 一个 .mcomic（目录/图片集合成一本，压缩包单独转）。
   *
   * targetDir 指定产物落在哪个文件夹（在"文件夹"页面导入时用它）；
   * 不指定就放在源文件旁边。report 由调用方传入时不再自己弹进度框，
   * 这样批量并行转换可以合成一个总进度。
   */
  const convertOne = useCallback(
    async (paths: string[], open: boolean, opts: { targetDir?: string; report?: (p: ImportProgress) => void } = {}) => {
      // 自己弹进度框时结束必须收掉，否则遮罩层会一直盖着界面
      const own = !opts.report;
      const report = opts.report ?? ((p: ImportProgress) => setProgress({ label: '正在转换为 MCOMIC', p }));
      const step = async <T,>(label: string, fn: () => Promise<T>): Promise<T> => {
        report({ stage: label, done: 0, total: 0 });
        return fn();
      };
      try {
        const r = await step('正在分析', () => importPaths(paths, library.data.encode, opts.report));
        if (!r.pages.length) {
          toast(`没有可转换的图片${r.errors.length ? '：' + r.errors[0] : ''}`, 'error');
          return null;
        }
        const src = paths[0];
        const dir = opts.targetDir || src.replace(/[\\/][^\\/]+$/, '') || src;
        const name = await reserveName(dir, stem(src), '.mcomic');
        const target = joinPath(dir, name);
        const ed = Editor.create({ ...r.meta, title: r.meta.title || stem(src) }, ipcFS);
        ed.insert(0, r.pages);
        try {
          ed.setCover(await makeCover(r.pages[0].bytes), ed.pages[0].pageId);
        } catch {
          /* 无封面时回落第 1 页 */
        }
        const saved = await step('正在写入 MCOMIC', () => ed.saveAs(target));
        await ed.close();
        await library.addFiles([target]);
        const enc = library.data.encode;
        const q = enc.codec === 'original' ? '原图' : enc.quality >= 100 ? '无损' : `q${enc.quality}`;
        toast(
          `已转为 ${basename(target)}：${r.pages.length} 页 · ${fmtBytes(saved.after)}（${enc.codec === 'original' ? '原图' : enc.codec.toUpperCase()} · ${q}）${r.errors.length ? `，${r.errors.length} 个错误` : ''}`,
          r.errors.length ? 'error' : 'ok',
        );
        if (open) await openReader(target);
        return target;
      } finally {
        if (own) setProgress(null);
      }
    },
    [openReader, toast],
  );

  /**
   * 拖入/打开的 .zip、.cbz 默认转成 MCOMIC 落盘：
   * 解码 → 按当前编码设置转码（默认 WebP q92，黑白择优）→ 写成 `原名.mcomic`。
   * 原压缩包保持不动；同名已存在则用 `原名 (1).mcomic`。
   * 多个压缩包各自转成一本；目录 / 图片集合仍然合成一本。
   */
  const convertArchives = useCallback(
    async (paths: string[], targetDir?: string) => {
      if (!paths.length) return;
      const archives = paths.filter((p) => /\.(cbz|zip)$/i.test(p));
      const rest = paths.filter((p) => !archives.includes(p));
      const single = archives.length + rest.length === 1;
      try {
        if (archives.length === 1) {
          await convertOne([archives[0]], single, { targetDir });
        } else if (archives.length > 1) {
          // 多本并行：起点按核数/编码池估，跑起来按单本耗时自适应加减
          const cores = navigator.hardwareConcurrency || 4;
          const start = initialConcurrency({ cores, count: archives.length, encoders: encoderParallelism() });
          const cap = concurrencyCap(cores);
          let finished = 0;
          let conc = start;
          // 进度框只显示 stage（p 存在时 label 不展示），所以并行度要拼进 stage
          const report = (stage: string, done: number, total: number, c = conc) => {
            conc = c;
            setProgress({
              label: '正在转换',
              p: {
                stage: `正在并行转换 ${archives.length} 本${c > 1 ? `（并行 ${c}）` : ''}${stage ? ` · ${stage}` : ''}`,
                done,
                total,
              },
            });
          };
          report('排队中', 0, archives.length);
          try {
            await runAdaptive(archives, {
              start,
              cap,
              adapt: true,
              fn: (a) =>
                convertOne([a], false, {
                  targetDir,
                  report: (p) => {
                    const now = p.total ? `${basename(a)} ${p.stage} ${p.done}/${p.total}` : `${basename(a)} ${p.stage}`;
                    report(now, finished, archives.length);
                  },
                }).finally(() => {
                  finished++;
                }),
              onDone: (d, c) => report('转换中', d, archives.length, c),
            });
          } finally {
            setProgress(null);
          }
          toast(`已转换 ${archives.length} 本为 MCOMIC${targetDir ? `（放进 ${basename(targetDir)}）` : ''}`, 'ok');
        }
        if (rest.length) {
          await busy('正在转换为 MCOMIC', () => convertOne(rest, archives.length === 0, { targetDir }));
        }
      } catch (e) {
        setProgress(null);
        toast(`转换失败：${(e as Error).message}`, 'error');
      }
    },
    [busy, convertOne, toast],
  );

  const openPaths = useCallback(
    async (paths: string[], opts: { convertArchives?: boolean; outputDir?: string } = {}) => {
      const convert = opts.convertArchives !== false;
      const books: string[] = [];
      const images: string[] = [];
      const imports: string[] = [];
      for (const p of paths) {
        const st = await statPath(p);
        if (!st) continue;
        const kind = st.isDir ? null : bookKindOfPath(p);
        if (kind === 'image') images.push(p);
        // .cbz / .zip 默认转成 MCOMIC（转换后才是完整体验：快存、书签、稳定页 ID）；
        // Shift 拖入可以跳过转换，把压缩包直接当书入库
        else if (kind === 'mcomic' || kind === 'pdf' || !convert) books.push(p);
        else imports.push(p);
      }
      if (books.length) {
        await library.addFiles(books);
        if (books.length === 1) await openReader(books[0]);
        else toast(`已添加 ${books.length} 本到资料库`, 'ok');
      }
      // 单张图片直接读；多张图片按自然顺序作为一本临时“书”读
      if (images.length === 1) await openReader(images[0]);
      else if (images.length > 1) await openImages(images);
      if (imports.length) await convertArchives(imports, opts.outputDir);
    },
    [convertArchives, openReader, openImages, toast],
  );

  useEffect(() => {
    (async () => {
      await initCore();
      await installIpcZstd();
      await library.load();
      setReady(true);
      const initial = await sumi.app.initialFiles();
      if (initial.length) await openPaths(initial);
      if (library.data.folders.length) void library.scan();
    })().catch((e) => toast(String(e), 'error'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => sumi.app.onOpenFiles((f) => void openPaths(f)), [openPaths]);
  useEffect(
    () =>
      sumi.app.onCloseRequest(async () => {
        if (!(await leaveEditor())) return;
        await closeEditor();
        await library.flush();
        sumi.app.confirmClose();
      }),
    [leaveEditor, closeEditor],
  );

  useEffect(() => {
    const t =
      route.view === 'editor'
        ? `${route.editor.meta.title || stem(route.editor.path ?? '未命名')} — 编辑 — Sumi Viewer`
        : route.view === 'reader'
          ? `${stem(route.path)} — Sumi Viewer`
          : route.view === 'reader-images'
            ? `${route.title ?? stem(route.paths[0])} — Sumi Viewer`
            : 'Sumi Viewer';
    void sumi.app.setTitle(t);
  }, [route]);

  const actions: AppActions = useMemo(
    () => ({
      openReader: (p) => void openReader(p),
      openEditor,
      newFromPaths,
      openPaths,
      goLibrary: () => void goLibrary(),
      toast,
      busy,
      confirm,
      setEditorRef: (e) => {
        editorRef.current = e;
      },
      editorPath: () => editorRef.current?.path,
      writeBackTags: async (items) => {
        if (!items.length) return;
        try {
          const r = await busy('正在写回标签', () => writeBackToFiles(items, editorRef.current?.path ?? undefined));
          await Promise.all(items.map((it) => library.refresh(it.path)));
          const parts = [`MCOMIC ${r.mcomic} 本`, `随行 JSON ${r.sidecar} 本`];
          if (r.unchanged) parts.push(`已在文件里 ${r.unchanged} 本`);
          toast(
            r.errors.length
              ? `写回完成（${parts.join(' · ')}），${r.errors.length} 本失败：${r.errors[0]}`
              : `已写回：${parts.join(' · ')}`,
            r.errors.length ? 'error' : 'ok',
          );
        } catch (e) {
          toast(`写回失败：${(e as Error).message}`, 'error');
        }
      },
    }),
    [openReader, openEditor, newFromPaths, openPaths, goLibrary, toast, busy, confirm],
  );

  return (
    <AppCtx.Provider value={actions}>
      <div className="app">
        {!ready ? (
          <div className="splash">墨 Sumi</div>
        ) : route.view === 'library' ? (
          <LibraryView />
        ) : route.view === 'reader' ? (
          <ReaderView key={route.key} path={route.path} />
        ) : route.view === 'reader-images' ? (
          <ReaderView key={route.key} paths={route.paths} title={route.title} />
        ) : (
          <EditorView key={route.key} editor={route.editor} />
        )}
        {progress && (
          <div className="modal-backdrop">
            <div className="progress-card">
              <div className="progress-title">{progress.p?.stage ?? progress.label}</div>
              <div className="progress-bar">
                <div
                  className={`progress-fill ${progress.p?.total ? '' : 'indeterminate'}`}
                  style={{ width: progress.p?.total ? `${(progress.p.done / progress.p.total) * 100}%` : undefined }}
                />
              </div>
              <div className="progress-sub">{progress.p?.total ? `${progress.p.done} / ${progress.p.total}` : '请稍候…'}</div>
            </div>
          </div>
        )}
        <div className="toasts">
          {toasts.map((t) => (
            <div key={t.id} className={`toast toast-${t.kind}`}>
              {t.msg}
            </div>
          ))}
        </div>
      </div>
    </AppCtx.Provider>
  );
}
