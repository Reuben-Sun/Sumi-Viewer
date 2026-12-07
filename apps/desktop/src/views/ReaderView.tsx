import { useCallback, useEffect, useState } from 'react';
import { Icon, Reader, openBook, type BookSource } from '@sumi/reader';
import { useApp } from '../context';
import { library } from '../lib/library';
import { IpcFile } from '../lib/sumi';
import { basename } from '../lib/util';

export function ReaderView({ path }: { path: string }) {
  const app = useApp();
  const [source, setSource] = useState<BookSource | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [initialPage, setInitialPage] = useState(0);

  useEffect(() => {
    let src: BookSource | null = null;
    let alive = true;
    (async () => {
      const f = await IpcFile.open(path, 'r');
      try {
        src = await openBook(f, basename(path));
      } catch (e) {
        await f.close();
        throw e;
      }
      if (!alive) {
        await src.close();
        return;
      }
      const item = library.byPath(path);
      const prog = item?.progress;
      if (prog) {
        // 以 page_id 定位（重排后仍指向同一张图），回落页码
        const idx = src.pageIds.indexOf(prog.pageId);
        setInitialPage(idx >= 0 ? idx : Math.min(prog.page, src.pageCount - 1));
      }
      if (item) library.patchItem(item.id, { lastOpenedAt: Date.now() });
      setSource(src);
    })().catch((e) => setError(String((e as Error).message ?? e)));
    return () => {
      alive = false;
      void src?.close();
    };
  }, [path]);

  const onProgress = useCallback(
    (page: number, pageId: string, pageCount: number) => {
      const item = library.byPath(path);
      if (item) library.setProgress(item.id, { page, pageId, pageCount, updatedAt: Date.now() });
    },
    [path],
  );

  if (error)
    return (
      <div className="center-msg">
        <div>无法打开：{error}</div>
        <button className="btn" onClick={app.goLibrary}>
          返回资料库
        </button>
      </div>
    );
  if (!source) return <div className="center-msg">正在打开…</div>;

  const isMcomic = source.kind === 'mcomic';
  return (
    <div className="reader-host">
      <Reader
        source={source}
        initialPage={initialPage}
        settings={library.data.readerSettings}
        onSettingsChange={(s) => library.update((d) => ({ ...d, readerSettings: s }))}
        onProgress={onProgress}
        onClose={app.goLibrary}
        actions={
          <button
            className="sumi-btn"
            title={isMcomic ? '编辑' : '转换为 MCOMIC'}
            onClick={() => (isMcomic ? void app.openEditor(path) : void app.newFromPaths([path]))}
          >
            {Icon.edit}
            <span>{isMcomic ? '编辑' : '转换'}</span>
          </button>
        }
      />
    </div>
  );
}
