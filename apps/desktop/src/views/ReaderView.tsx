import { useCallback, useEffect, useMemo, useState } from 'react';
import { Icon, Reader, nextInSeries, openBook, openImageList, type BookSource, type NextBook } from '@sumi/reader';
import { useApp } from '../context';
import { library, thumbUrl, useLibrary } from '../lib/library';
import { IpcFile } from '../lib/sumi';
import { basename } from '../lib/util';
import { useT } from '../lib/i18n';

export function ReaderView({ path, paths, title }: { path?: string; paths?: string[]; title?: string }) {
  const app = useApp();
  const { t } = useT();
  const [source, setSource] = useState<BookSource | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [initialPage, setInitialPage] = useState(0);
  /** 多张图片 / 文件夹作为一本书阅读时的来源 */
  const imageList = paths && paths.length > 0;

  useEffect(() => {
    let src: BookSource | null = null;
    let alive = true;
    (async () => {
      if (imageList) {
        src = openImageList(paths!, (p) => IpcFile.open(p, 'r'), title);
        if (alive) setSource(src);
        return;
      }
      const file = path!;
      const f = await IpcFile.open(file, 'r');
      try {
        src = await openBook(f, basename(file));
      } catch (e) {
        await f.close();
        throw e;
      }
      if (!alive) {
        await src.close();
        return;
      }
      const item = path ? library.byPath(path) : undefined;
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, imageList]);

  const item = path ? library.byPath(path) : undefined;
  // 书签改动要立刻反映到顶栏图标，故本地留一份状态，切书时从库同步
  const [bookmarks, setBookmarks] = useState<string[]>(item?.bookmarks ?? []);
  useEffect(() => {
    setBookmarks((path ? library.byPath(path)?.bookmarks : undefined) ?? []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  // 同系列下一卷（资料库变化时重新推断）
  const data = useLibrary();
  const nextItem = useMemo(() => {
    const cur = path ? data.items.find((i) => i.path.toLowerCase() === path.toLowerCase()) : undefined;
    return cur ? nextInSeries(data.items, cur) : null;
  }, [data.items, path]);
  const [nextCover, setNextCover] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setNextCover(null);
    if (nextItem) void thumbUrl(nextItem.quickHash).then((u) => alive && setNextCover(u));
    return () => {
      alive = false;
    };
  }, [nextItem]);
  const nextBook: NextBook | undefined = nextItem
    ? {
        title: nextItem.title,
        subtitle: [
          nextItem.volume != null ? t('reader.volumeN', { n: nextItem.volume }) : null,
          nextItem.series,
          t('lib.pageCount', { n: nextItem.pageCount }),
        ]
          .filter(Boolean)
          .join(' · '),
        cover: nextCover,
        open: () => app.openReader(nextItem.path),
      }
    : undefined;

  /** 多张图片的场景：给出“转成 MCOMIC 收藏”的入口 */
  const convert = paths?.length ? () => void app.newFromPaths(paths) : undefined;

  const onProgress = useCallback(
    (page: number, pageId: string, pageCount: number) => {
      const item = path ? library.byPath(path) : undefined;
      if (item) library.setProgress(item.id, { page, pageId, pageCount, updatedAt: Date.now() });
    },
    [path],
  );

  if (error)
    return (
      <div className="center-msg">
        <div>{t('rd.cannotOpen', { error })}</div>
        <button className="btn" onClick={app.goLibrary}>
          {t('rd.backToLibrary')}
        </button>
      </div>
    );
  if (!source) return <div className="center-msg">{t('rd.opening')}</div>;

  const isMcomic = source.kind === 'mcomic';
  return (
    <div className="reader-host">
      <Reader
        source={source}
        initialPage={initialPage}
        settings={library.data.readerSettings}
        onSettingsChange={(s) => library.update((d) => ({ ...d, readerSettings: s }))}
        onProgress={onProgress}
        bookmarks={bookmarks}
        onBookmarksChange={(ids) => {
          setBookmarks(ids);
          if (item) library.setBookmarks(item.id, ids);
        }}
        onClose={app.goLibrary}
        nextBook={nextBook}
        actions={
          <button
            className="sumi-btn"
            title={isMcomic ? t('lib.edit') : t('rd.convertToMcomic')}
            onClick={() => {
              if (isMcomic) void app.openEditor(path!);
              else if (imageList) convert?.();
              else void app.newFromPaths([path!]);
            }}
          >
            {Icon.edit}
            <span>{isMcomic ? t('lib.edit') : t('rd.convert')}</span>
          </button>
        }
      />
    </div>
  );
}
