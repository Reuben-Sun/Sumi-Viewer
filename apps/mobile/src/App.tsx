import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { initCore, naturalCompare } from '@sumi/core';
import { configurePdf, externalNav, Icon, nextInSeries, openBook, Reader, type BookSource, type NextBook } from '@sumi/reader';
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { App as CapApp } from '@capacitor/app';
import { brightnessToPercent, percentToBrightness, MIN_BRIGHTNESS_PERCENT } from './brightness';
import { SettingsView } from './SettingsView';
import { SmbSheet } from './SmbSheet';
import { errText } from './err';
import { files, type BookRef } from './platform';
import { mobileLibrary, seriesPath, thumbUrl, useMobileLibrary, type MobileItem, type SortKey } from './library';
import { smbProfiles } from './smbStore';
import { applyTheme, watchSystemTheme } from './theme';

configurePdf({ workerSrc: pdfWorkerUrl, assetsBase: new URL('./pdfjs/', document.baseURI).toString() });

function Cover({ item }: { item: MobileItem }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void thumbUrl(item.id).then((u) => alive && setUrl(u));
    return () => {
      alive = false;
    };
  }, [item.id, item.pageCount]);
  return (
    <div className="m-cover">
      {url ? <img src={url} alt="" draggable={false} /> : <div className="m-cover-ph">{item.kind.toUpperCase()}</div>}
      {item.kind !== 'mcomic' && <span className="m-kind">{item.kind.toUpperCase()}</span>}
    </div>
  );
}

function useToast() {
  const [msg, setMsg] = useState<string | null>(null);
  const t = useRef<number | null>(null);
  const show = useCallback((m: string) => {
    setMsg(m);
    if (t.current) clearTimeout(t.current);
    t.current = window.setTimeout(() => setMsg(null), 3000);
  }, []);
  return { msg, show };
}

interface Opened {
  item: MobileItem;
  source: BookSource;
  initialPage: number;
}

export function App() {
  const lib = useMobileLibrary();
  const [opened, setOpened] = useState<Opened | null>(null);
  const [opening, setOpening] = useState(false);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [sheet, setSheet] = useState<MobileItem | null>(null);
  const [brightnessOpen, setBrightnessOpen] = useState(false);
  const [smbOpen, setSmbOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** 设置页里的系统返回键信号：设置页自己决定是回上一级还是关掉 */
  const [settingsBack, setSettingsBack] = useState(0);
  const toast = useToast();
  const openedRef = useRef<Opened | null>(null);
  openedRef.current = opened;

  // 主题：用户选的立刻生效；跟随系统时监听系统切换
  useEffect(() => {
    applyTheme(lib.theme);
    return watchSystemTheme(() => undefined);
  }, [lib.theme]);

  const closeReader = useCallback(async () => {
    const o = openedRef.current;
    setOpened(null);
    setBrightnessOpen(false);
    void files.setImmersive(false);
    void files.keepScreenOn(false);
    void files.setVolumeKeys(false);
    void files.setBrightness(-1);
    await o?.source.close().catch(() => undefined);
  }, []);

  const openItem = useCallback(
    async (item: MobileItem) => {
      if (opening) return;
      setOpening(true);
      // 从一卷直接连到下一卷：保留阅读会话（沉浸、常亮、音量键、亮度），只换书，不闪回书架
      // 新书打开成功后才关旧书：打开失败时用户仍停留在原来那本
      const prev = openedRef.current;
      try {
        const reader = await files.open(item.ref);
        let source: BookSource;
        try {
          source = await openBook(reader, item.ref.name);
        } catch (e) {
          // 打开失败要释放句柄，否则书架反复试错会杀掉 FD
          await reader.close?.().catch(() => undefined);
          throw e;
        }
        let initialPage = 0;
        if (item.progress) {
          const idx = source.pageIds.indexOf(item.progress.pageId);
          initialPage = idx >= 0 ? idx : Math.min(item.progress.page, source.pageCount - 1);
        }
        mobileLibrary.patch(item.id, { lastOpenedAt: Date.now(), missing: false, error: undefined });
        setOpened({ item, source, initialPage });
        if (prev) await prev.source.close().catch(() => undefined);
        const prefs = mobileLibrary.state;
        void files.keepScreenOn(prefs.keepAwake);
        void files.setVolumeKeys(prefs.volumeKeys);
        void files.setBrightness(mobileLibrary.state.brightness ?? -1);
      } catch (e) {
        console.error('[sumi] open failed', e);
        toast.show(`无法打开：${errText(e)}`);
        mobileLibrary.patch(item.id, { error: errText(e) });
      } finally {
        setOpening(false);
      }
    },
    [opening, closeReader, toast],
  );

  // 同系列下一卷：读到末页再翻时由阅读器展示卡片（两步确认）
  const nextItem = useMemo(() => {
    if (!opened) return null;
    const cur = lib.items.find((i) => i.id === opened.item.id);
    if (!cur) return null;
    const view = (it: MobileItem) => ({ ...it, path: seriesPath(it) });
    const next = nextInSeries(lib.items.map(view), view(cur));
    return next ? (lib.items.find((i) => i.id === next.id) ?? null) : null;
  }, [lib.items, opened]);
  const [nextCover, setNextCover] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setNextCover(null);
    if (nextItem) void thumbUrl(nextItem.id).then((u) => alive && setNextCover(u));
    return () => {
      alive = false;
    };
  }, [nextItem]);
  const nextBook: NextBook | undefined = nextItem
    ? {
        title: nextItem.title,
        subtitle: [nextItem.volume != null ? `第 ${nextItem.volume} 卷` : null, nextItem.series, `${nextItem.pageCount} 页`]
          .filter(Boolean)
          .join(' · '),
        cover: nextCover,
        open: () => void openItem(nextItem),
      }
    : undefined;

  const openRef = useCallback(
    async (ref: BookRef) => {
      const it = mobileLibrary.byUri(ref.uri) ?? (await mobileLibrary.add(ref));
      await openItem(it);
    },
    [openItem],
  );

  // 初始化
  useEffect(() => {
    let off: (() => void) | undefined;
    let offKey: (() => void) | undefined;
    (async () => {
      await initCore();
      await mobileLibrary.load();
      await smbProfiles.load();
      files.smbSyncProfiles(smbProfiles.get());
      const launch = await files.launchFile();
      if (launch) await openRef(launch);
      off = await files.onOpenFile((ref) => void openRef(ref));
      // 音量键 / 遥控器翻页（只在阅读器打开时收到事件）
      offKey = await files.onHardwareKey(({ key }) => externalNav(key === 'down' ? 1 : -1));
      void mobileLibrary.checkMissing();
    })().catch((e) => toast.show(errText(e)));
    return () => {
      off?.();
      offKey?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Android 返回键
  useEffect(() => {
    if (!files.native) return;
    const h = CapApp.addListener('backButton', () => {
      if (openedRef.current) void closeReader();
      else if (settingsOpen) setSettingsBack((n) => n + 1);
      else if (smbOpen) setSmbOpen(false);
      else if (sheet) setSheet(null);
      else if (searching) {
        setSearching(false);
        setQuery('');
      } else void CapApp.minimizeApp();
    });
    return () => {
      void h.then((x) => x.remove());
    };
  }, [closeReader, sheet, searching, smbOpen, settingsOpen]);

  const pick = async (folder = false) => {
    try {
      const refs = folder ? await files.pickFolder() : await files.pick();
      if (!refs.length) {
        if (folder) toast.show('这个文件夹里没有找到书');
        return;
      }
      const items = await mobileLibrary.importPicked(refs);
      if (items.length === 1 && !items[0].error) await openItem(items[0]);
      else toast.show(`已添加 ${items.length} 本`);
    } catch (e) {
      toast.show(`导入失败：${errText(e)}`);
    }
  };

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = lib.items.filter(
      (i) => !q || i.title.toLowerCase().includes(q) || i.author.some((a) => a.toLowerCase().includes(q)) || (i.series ?? '').toLowerCase().includes(q),
    );
    switch (lib.sort) {
      case 'title':
        return list.sort((a, b) => naturalCompare(a.title, b.title));
      case 'added':
        return list.sort((a, b) => b.addedAt - a.addedAt);
      default:
        return list.sort((a, b) => (b.lastOpenedAt ?? b.addedAt) - (a.lastOpenedAt ?? a.addedAt));
    }
  }, [lib.items, lib.sort, query]);

  const continueItem = useMemo(
    () =>
      lib.items
        .filter((i) => i.lastOpenedAt && i.progress && i.progress.page < i.progress.pageCount - 1 && !i.missing)
        .sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0))[0],
    [lib.items],
  );

  const longPress = useRef<number | null>(null);
  const pressStart = (it: MobileItem) => {
    longPress.current = window.setTimeout(() => {
      longPress.current = null;
      navigator.vibrate?.(15);
      setSheet(it);
    }, 450);
  };
  const pressEnd = () => {
    if (longPress.current) clearTimeout(longPress.current);
  };

  if (opened)
    return (
      <div className="m-reader">
        <Reader
          key={opened.item.id}
          source={opened.source}
          initialPage={opened.initialPage}
          settings={lib.readerSettings}
          bookmarks={opened.item.bookmarks}
          onBookmarksChange={(ids) => {
            mobileLibrary.patch(opened.item.id, { bookmarks: ids });
            setOpened((o) => (o ? { ...o, item: { ...o.item, bookmarks: ids } } : o));
          }}
          actions={
            <button className={`sumi-btn ${brightnessOpen ? 'active' : ''}`} title="阅读亮度" onClick={() => setBrightnessOpen((o) => !o)}>
              {Icon.sun}
            </button>
          }
          onSettingsChange={(s) => mobileLibrary.saveSettings({ readerSettings: s })}
          onProgress={(page, pageId, pageCount) => mobileLibrary.patch(opened.item.id, { progress: { page, pageId, pageCount }, lastOpenedAt: Date.now() })}
          onClose={() => void closeReader()}
          onUiVisibleChange={(v) => void files.setImmersive(!v)}
          onToggleFullscreen={() => void files.setImmersive(true)}
          nextBook={nextBook}
        />
        {brightnessOpen && (
          <div className="m-brightness" onPointerDown={(e) => e.stopPropagation()}>
            <div className="m-brightness-head">
              <span>{lib.brightness < 0 ? '跟随系统' : `${brightnessToPercent(lib.brightness)}%`}</span>
              <button
                className="m-brightness-reset"
                onClick={() => {
                  mobileLibrary.saveSettings({ brightness: -1 });
                  void files.setBrightness(-1);
                }}
              >
                自动
              </button>
            </div>
            <input
              className="m-brightness-slider"
              type="range"
              min={MIN_BRIGHTNESS_PERCENT}
              max={100}
              value={brightnessToPercent(lib.brightness) ?? 70}
              onChange={(e) => {
                const v = percentToBrightness(Number(e.target.value));
                mobileLibrary.saveSettings({ brightness: v });
                void files.setBrightness(v);
              }}
            />
          </div>
        )}
      </div>
    );

  return (
    <div className="m-app">
      <header className="m-header">
        {searching ? (
          <>
            <input className="m-search" autoFocus placeholder="搜索标题、作者、系列" value={query} onChange={(e) => setQuery(e.target.value)} />
            <button
              className="m-icon"
              onClick={() => {
                setSearching(false);
                setQuery('');
              }}
            >
              取消
            </button>
          </>
        ) : (
          <>
            <button className="m-brand m-brand-btn" aria-label="设置" onClick={() => setSettingsOpen(true)}>
              <span className="m-mark">墨</span>书架
            </button>
            <button className="m-icon" aria-label="搜索" onClick={() => setSearching(true)}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="11" cy="11" r="7" />
                <path d="M20 20l-4-4" />
              </svg>
            </button>
            <select className="m-sort" value={lib.sort} onChange={(e) => mobileLibrary.saveSettings({ sort: e.target.value as SortKey })}>
              <option value="recent">最近</option>
              <option value="added">添加</option>
              <option value="title">标题</option>
            </select>
          </>
        )}
      </header>

      <main className="m-main">
        {continueItem && !query && (
          <div className="m-continue" onClick={() => void openItem(continueItem)}>
            <Cover item={continueItem} />
            <div className="m-continue-info">
              <div className="m-dim">继续阅读</div>
              <div className="m-continue-title">{continueItem.title}</div>
              <div className="m-bar">
                <div style={{ width: `${((continueItem.progress!.page + 1) / continueItem.progress!.pageCount) * 100}%` }} />
              </div>
              <div className="m-dim">
                {continueItem.progress!.page + 1} / {continueItem.progress!.pageCount}
              </div>
            </div>
          </div>
        )}

        {lib.loaded && items.length === 0 ? (
          <div className="m-empty">
            <div className="m-empty-mark">墨</div>
            <p>{lib.items.length ? '没有匹配的漫画' : '书架是空的'}</p>
            <p className="m-dim">支持 .mcomic · PDF · CBZ</p>
            {!lib.items.length && (
              <div className="m-empty-actions">
                <button className="m-btn" onClick={() => void pick()}>
                  导入文件
                </button>
                <button className="m-btn ghost" onClick={() => void pick(true)}>
                  导入文件夹
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="m-grid">
            {items.map((it) => {
              const pr = it.progress ? (it.progress.page + 1) / it.progress.pageCount : 0;
              return (
                <div
                  key={it.id}
                  className={`m-card ${it.missing || it.error ? 'dim' : ''}`}
                  onClick={() => void openItem(it)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setSheet(it);
                  }}
                  onTouchStart={() => pressStart(it)}
                  onTouchEnd={pressEnd}
                  onTouchMove={pressEnd}
                >
                  <Cover item={it} />
                  {pr > 0 && (
                    <div className="m-bar">
                      <div style={{ width: `${pr * 100}%` }} />
                    </div>
                  )}
                  <div className="m-title">{it.title}</div>
                  <div className="m-sub">{it.error ? '无法读取' : it.missing ? '文件已失效' : `${it.pageCount} 页`}</div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      <div className="m-fabs">
        <button
          className="m-fab ghost"
          aria-label="从 SMB 导入"
          title="从 SMB 导入"
          onClick={() => setSmbOpen(true)}
        >
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="4" width="18" height="6" rx="1.5" />
            <rect x="3" y="14" width="18" height="6" rx="1.5" />
            <path d="M6.5 7h.01M6.5 17h.01" />
          </svg>
        </button>
        <button className="m-fab ghost" aria-label="导入文件夹" title="导入文件夹" onClick={() => void pick(true)}>
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 7.5A1.5 1.5 0 014.5 6h4l2 2.5h7A1.5 1.5 0 0119 10v7.5A1.5 1.5 0 0117.5 19h-13A1.5 1.5 0 013 17.5z" />
          </svg>
        </button>
        <button className="m-fab" aria-label="导入" onClick={() => void pick()}>
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
      </div>

      {settingsOpen && (
        <SettingsView
          onClose={() => setSettingsOpen(false)}
          onChanged={(m) => toast.show(m)}
          onOpenSmb={() => {
            setSettingsOpen(false);
            setSmbOpen(true);
          }}
          backSignal={settingsBack}
        />
      )}

      {smbOpen && (
        <SmbSheet
          onClose={() => setSmbOpen(false)}
          onImported={(n) => toast.show(n ? `已从 SMB 导入 ${n} 本` : '没有导入成功')}
        />
      )}

      {sheet && (
        <div className="m-sheet-bg" onClick={() => setSheet(null)}>
          <div className="m-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="m-sheet-head">
              <Cover item={sheet} />
              <div>
                <div className="m-continue-title">{sheet.title}</div>
                {sheet.author.length > 0 && <div className="m-dim">{sheet.author.join(', ')}</div>}
                <div className="m-dim">
                  {sheet.kind.toUpperCase()} · {sheet.pageCount} 页 · {sheet.direction === 'rtl' ? '右→左' : sheet.direction === 'ttb' ? '条漫' : '左→右'}
                </div>
                <div className="m-dim small">{sheet.ref.name}</div>
              </div>
            </div>
            <button className="m-sheet-btn" onClick={() => (setSheet(null), void openItem(sheet))}>
              阅读
            </button>
            {sheet.progress && (
              <button className="m-sheet-btn" onClick={() => (mobileLibrary.patch(sheet.id, { progress: undefined }), setSheet(null))}>
                清除阅读进度
              </button>
            )}
            <button className="m-sheet-btn" onClick={() => (setSheet(null), void mobileLibrary.add(sheet.ref))}>
              重新读取信息
            </button>
            <button className="m-sheet-btn danger" onClick={() => (setSheet(null), void mobileLibrary.remove(sheet.id))}>
              从书架移除
            </button>
          </div>
        </div>
      )}

      {(opening || lib.importing) && (
        <div className="m-loading">
          <div className="sumi-spinner" />
          <span>{lib.importing ? `正在导入 ${lib.importing.done}/${lib.importing.total}` : '正在打开…'}</span>
        </div>
      )}
      {toast.msg && <div className="m-toast">{toast.msg}</div>}
    </div>
  );
}
