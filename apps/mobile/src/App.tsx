import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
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
import { collectTags, fitCount, hasTag, splitTrash, tagbarBudget } from './tagfilter';
import { placeOf } from './location';
import appIcon from './assets/icon.png';
import { TrashView } from './TrashView';
import { LockScreen } from './LockScreen';
import { lockStore, useLock } from './lockStore';
import { visibleScreen } from './lock';
import { refreshTheme, watchSystemTheme } from './theme';
import { t, useT } from './i18n';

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

/** 订阅媒体查询（屏幕旋转、分屏时宽度会变） */
function useMedia(q: string): boolean {
  const [m, setM] = useState(() => typeof matchMedia === 'function' && matchMedia(q).matches);
  useEffect(() => {
    const mq = matchMedia(q);
    const on = () => setM(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [q]);
  return m;
}

export function App() {
  const { t } = useT();
  const lib = useMobileLibrary();
  const lock = useLock();
  /** 锁定中：盖住一切内容（书架 / 阅读器 / 设置） */
  const [locked, setLocked] = useState(false);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [opening, setOpening] = useState(false);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [sheet, setSheet] = useState<MobileItem | null>(null);
  const [brightnessOpen, setBrightnessOpen] = useState(false);
  const [smbOpen, setSmbOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  /** 标签筛选：null = 不筛 */
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [tagPicker, setTagPicker] = useState(false);
  // 手机竖屏：悬浮按钮收成一个「+」，点开再展开三项（平板宽度直接平铺）
  const narrow = useMedia('(max-width: 599px)');
  const [fabOpen, setFabOpen] = useState(false);
  /** 展开面板贴着标签条下沿，从上方往下展开 */
  const [tagPanelTop, setTagPanelTop] = useState(0);
  const tagbarRef = useRef<HTMLDivElement>(null);
  /** 单行里实际显示几个（按可用宽度量出来，不是写死） */
  const [tagShown, setTagShown] = useState(4);
  const openTagPicker = () => {
    const r = tagbarRef.current?.getBoundingClientRect();
    setTagPanelTop((r?.bottom ?? 96) + 6);
    setTagPicker(true);
  };
  /** 长按卡片后贴在卡片旁边的菜单 */
  const [pop, setPop] = useState<{ item: MobileItem; x: number; y: number; w: number } | null>(null);
  /** 设置页里的系统返回键信号：设置页自己决定是回上一级还是关掉 */
  const [settingsBack, setSettingsBack] = useState(0);
  const toast = useToast();
  const openedRef = useRef<Opened | null>(null);
  openedRef.current = opened;

  // 主题：用户选的立刻生效；跟随系统时以原生 uiMode 为准
  useEffect(() => {
    void refreshTheme(lib.theme);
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

  /** 分享 / 导出：把文件交给系统面板（分享给别的应用，或另存到某个文件夹） */
  const shareItem = useCallback(
    async (it: MobileItem) => {
      try {
        await files.share(it.ref);
      } catch (e) {
        toast.show(errText(e));
      }
    },
    [toast],
  );
  const exportItem = useCallback(
    async (it: MobileItem) => {
      try {
        const r = await files.exportTo(it.ref);
        if (r.saved) toast.show(t('m.exported', { name: it.ref.name }));
        else if (r.error) toast.show(t('m.exportFailed', { error: r.error }));
      } catch (e) {
        toast.show(errText(e));
      }
    },
    [toast],
  );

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
        toast.show(t('rd.cannotOpen', { error: errText(e) }));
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
        subtitle: [
          nextItem.volume != null ? t('reader.volumeN', { n: nextItem.volume }) : null,
          nextItem.series,
          t('lib.pageCount', { n: nextItem.pageCount }),
        ]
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
      await lockStore.load();
      if (lockStore.get().record) setLocked(true);
      // 告诉原生：开着手势密码时，退到后台要屏蔽任务管理器的缩略图
      void files.setPrivacyLock(!!lockStore.get().record);
      // 老版本入库时没存文件内标签：后台补一遍（只改 tags，不动其他字段）
      void mobileLibrary.backfillTags().then((n) => {
        if (n) toast.show(t('m.tagsRead', { n }));
      });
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
      if (locked && lock.enabled) {
        void CapApp.minimizeApp();
        return;
      }
      if (fabOpen) setFabOpen(false);
      else if (tagPicker) setTagPicker(false);
      else if (pop) setPop(null);
      else if (openedRef.current) void closeReader();
      else if (trashOpen) setTrashOpen(false);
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
  }, [closeReader, sheet, searching, smbOpen, settingsOpen, trashOpen, pop, tagPicker, fabOpen, locked, lock.enabled]);

  // 离开应用 → 上锁；回来必须重新画手势（严格：不留宽限期）
  useEffect(() => {
    let handle: { remove: () => void } | null = null;
    void CapApp.addListener('appStateChange', ({ isActive }) => {
      if (!isActive && lockStore.get().record) setLocked(true);
    }).then((h) => {
      handle = h;
    });
    const onVis = () => {
      if (document.visibilityState === 'hidden' && lockStore.get().record) setLocked(true);
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      handle?.remove();
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  const pick = async (folder = false) => {
    try {
      const refs = folder ? await files.pickFolder() : await files.pick();
      if (!refs.length) {
        if (folder) toast.show(t('m.folderEmpty'));
        return;
      }
      const items = await mobileLibrary.importPicked(refs);
      if (items.length === 1 && !items[0].error) await openItem(items[0]);
      else toast.show(t('m.added', { n: items.length }));
    } catch (e) {
      toast.show(t('app.importFailed', { error: errText(e) }));
    }
  };

  const { active, trashed } = useMemo(() => splitTrash(lib.items), [lib.items]);
  const allTags = useMemo(() => collectTags(active), [active]);

  useLayoutEffect(() => {
    const bar = tagbarRef.current;
    if (!bar) return;
    let cancelled = false;
    let raf = 0;
    let tries = 0;

    const measure = () => {
      if (cancelled) return;
      const ghost = bar.querySelector<HTMLElement>('.m-tagbar-ghost');
      const widths = ghost ? [...ghost.children].map((c) => (c as HTMLElement).offsetWidth) : [];
      // 刚挂载（例如从阅读器回到书架）时还没布局，量出来全是 0。
      // 这时不要退回保守值，等下一帧再量，最多试 6 帧。
      if (!widths.length || widths.every((w) => w === 0)) {
        if (tries++ < 6) raf = requestAnimationFrame(measure);
        return;
      }
      const cs = getComputedStyle(bar);
      const gap = parseFloat(cs.columnGap) || 4;
      const more = bar.querySelector<HTMLElement>('.m-tagmore')?.offsetWidth ?? 56;
      const all = (bar.firstElementChild as HTMLElement | null)?.offsetWidth ?? 44;
      const budget = tagbarBudget({
        client: bar.clientWidth,
        padL: parseFloat(cs.paddingLeft) || 0,
        padR: parseFloat(cs.paddingRight) || 0,
        fixed: [all, more],
        gap,
      });
      setTagShown(Math.max(1, Math.min(allTags.length, fitCount(widths, budget, gap))));
    };

    measure();
    const ro = new ResizeObserver(() => {
      tries = 0;
      measure();
    });
    ro.observe(bar);
    // 字体加载完宽度会变，再量一次
    void document.fonts?.ready.then(() => {
      tries = 0;
      measure();
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [allTags, tagFilter]);

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = active.filter(
      (i) =>
        (!q ||
          i.title.toLowerCase().includes(q) ||
          i.author.some((a) => a.toLowerCase().includes(q)) ||
          (i.series ?? '').toLowerCase().includes(q) ||
          (i.tags ?? []).some((t) => t.toLowerCase().includes(q))) &&
        (!tagFilter || hasTag(i, tagFilter)),
    );
    switch (lib.sort) {
      case 'title':
        return list.sort((a, b) => naturalCompare(a.title, b.title));
      case 'added':
        return list.sort((a, b) => b.addedAt - a.addedAt);
      default:
        return list.sort((a, b) => (b.lastOpenedAt ?? b.addedAt) - (a.lastOpenedAt ?? a.addedAt));
    }
  }, [active, lib.sort, query, tagFilter]);

  const continueItem = useMemo(
    () =>
      active
        .filter((i) => i.lastOpenedAt && i.progress && i.progress.page < i.progress.pageCount - 1 && !i.missing)
        .sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0))[0],
    [active],
  );

  const longPress = useRef<number | null>(null);
  const pressEnd = () => {
    if (longPress.current) clearTimeout(longPress.current);
  };
  /** 长按 → 在卡片旁边弹出菜单（不是铺满底部的面板） */
  const pressStart = (it: MobileItem, el: HTMLElement) => {
    pressEnd();
    longPress.current = window.setTimeout(() => {
      longPress.current = null;
      void files.haptic('light');
      const r = el.getBoundingClientRect();
      setPop({ item: it, x: r.left, y: r.top, w: r.width });
    }, 450);
  };

  // 锁优先于阅读器：正在看书时切后台再回来，先看手势盘。
  // 阅读器不卸载（只是被锁屏盖住），解锁后还在原来那一页，不会跳回打开时的页。
  const screen = visibleScreen(locked, lock.enabled, !!opened);
  const lockView =
    screen === 'lock' ? <LockScreen mode={{ kind: 'unlock', onDone: () => setLocked(false) }} /> : null;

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
            <button className={`sumi-btn ${brightnessOpen ? 'active' : ''}`} title={t('m.brightness')} onClick={() => setBrightnessOpen((o) => !o)}>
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
              <span>{lib.brightness < 0 ? t('m.followSystem') : `${brightnessToPercent(lib.brightness)}%`}</span>
              <button
                className="m-brightness-reset"
                onClick={() => {
                  mobileLibrary.saveSettings({ brightness: -1 });
                  void files.setBrightness(-1);
                }}
              >
                {t('reader.auto')}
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
        {lockView}
      </div>
    );

  if (lockView) return <div className="m-app">{lockView}</div>;

  return (
    <div className="m-app">
      <header className="m-header">
        {searching ? (
          <>
            <input className="m-search" autoFocus placeholder={t('m.searchPlaceholder')} value={query} onChange={(e) => setQuery(e.target.value)} />
            <button
              className="m-icon"
              onClick={() => {
                setSearching(false);
                setQuery('');
              }}
            >
              {t('common.cancel')}
            </button>
          </>
        ) : (
          <>
            <button className="m-brand m-brand-btn" aria-label={t('lib.settings')} onClick={() => setSettingsOpen(true)}>
              <img className="m-mark" src={appIcon} alt="" width={26} height={26} />{t('m.shelf')}
            </button>
            <button className="m-icon m-trash-btn" aria-label={t('m.trash')} onClick={() => setTrashOpen(true)}>
              <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                <path d="M4 7h16M9 7V5h6v2M6 7l1 12h10l1-12M10 11v5M14 11v5" />
              </svg>
              {trashed.length > 0 && <span className="m-badge">{trashed.length}</span>}
            </button>
            <button className="m-icon" aria-label={t('m.search')} onClick={() => setSearching(true)}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="11" cy="11" r="7" />
                <path d="M20 20l-4-4" />
              </svg>
            </button>
            <select className="m-sort" value={lib.sort} onChange={(e) => mobileLibrary.saveSettings({ sort: e.target.value as SortKey })}>
              <option value="recent">{t('m.sortRecent')}</option>
              <option value="added">{t('m.sortAdded')}</option>
              <option value="title">{t('lib.sortTitle')}</option>
            </select>
          </>
        )}
      </header>

      {allTags.length > 0 && !searching && (
        <div className="m-tagbar" ref={tagbarRef}>
          <button className={`m-tagchip ${tagFilter === null ? 'on' : ''}`} onClick={() => setTagFilter(null)}>
            {t('lib.all')}
          </button>
          {/* 只留一行：按可用宽度尽量多放，放不下的收进右侧"展开"里 */}
          {allTags.slice(0, Math.max(1, tagShown)).map((t) => (
            <button
              key={t.tag}
              className={`m-tagchip ${tagFilter && tagFilter.toLowerCase() === t.tag.toLowerCase() ? 'on' : ''}`}
              onClick={() => setTagFilter((cur) => (cur && cur.toLowerCase() === t.tag.toLowerCase() ? null : t.tag))}
            >
              <span className="m-tagname">{t.tag}</span>
              <span className="m-tagcount">{t.count}</span>
            </button>
          ))}
          <button className="m-tagmore" aria-label={t('m.expandTags')} onClick={openTagPicker}>
            <span>{allTags.length > tagShown ? `+${allTags.length - tagShown}` : ''}</span>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M6 9l6 6 6-6" />
            </svg>
          </button>
          <div className="m-tagbar-ghost" aria-hidden="true">
            {allTags.map((t) => (
              <span key={t.tag} className="m-tagchip">
                <span className="m-tagname">{t.tag}</span>
                <span className="m-tagcount">{t.count}</span>
              </span>
            ))}
          </div>
        </div>
      )}

      <main className="m-main">
        {continueItem && !query && (
          <div className="m-continue" onClick={() => void openItem(continueItem)}>
            <Cover item={continueItem} />
            <div className="m-continue-info">
              <div className="m-dim">{t('reader.continueReading')}</div>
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
            <img className="m-empty-mark" src={appIcon} alt="" width={64} height={64} />
            <p>{lib.items.length ? t('m.noMatch') : t('m.shelfEmpty')}</p>
            <p className="m-dim">{t('m.supported')}</p>
            {!lib.items.length && (
              <div className="m-empty-actions">
                <button className="m-btn" onClick={() => void pick()}>
                  {t('m.importFiles')}
                </button>
                <button className="m-btn ghost" onClick={() => void pick(true)}>
                  {t('m.importFolder')}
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
                  onTouchStart={(e) => pressStart(it, e.currentTarget)}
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
                  <div className="m-sub">
                    {it.error ? t('lib.unreadable') : it.missing ? t('m.fileGone') : t('lib.pageCount', { n: it.pageCount })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      {!(searching || pop || tagPicker || sheet || smbOpen || settingsOpen || trashOpen) && (
        <>
          {narrow && fabOpen && <div className="m-fab-scrim" onClick={() => setFabOpen(false)} />}
          <div className={`m-fabs ${narrow ? 'dial' : ''} ${narrow && fabOpen ? 'open' : ''}`}>
            {(!narrow || fabOpen) && (
              <>
                <button
                  className="m-fab ghost"
                  aria-label={t('m.fromSmb')}
                  title={t('m.fromSmb')}
                  onClick={() => {
                    setFabOpen(false);
                    setSmbOpen(true);
                  }}
                >
                  {narrow && <span className="m-fab-label">{t('m.fromSmb')}</span>}
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="4" width="18" height="6" rx="1.5" />
                    <rect x="3" y="14" width="18" height="6" rx="1.5" />
                    <path d="M6.5 7h.01M6.5 17h.01" />
                  </svg>
                </button>
                <button
                  className="m-fab ghost"
                  aria-label={t('m.importFolder')}
                  title={t('m.importFolder')}
                  onClick={() => {
                    setFabOpen(false);
                    void pick(true);
                  }}
                >
                  {narrow && <span className="m-fab-label">{t('m.importFolder')}</span>}
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M3 7.5A1.5 1.5 0 014.5 6h4l2 2.5h7A1.5 1.5 0 0119 10v7.5A1.5 1.5 0 0117.5 19h-13A1.5 1.5 0 013 17.5z" />
                  </svg>
                </button>
                {narrow && (
                  <button
                    className="m-fab ghost"
                    aria-label={t('m.importFiles')}
                    onClick={() => {
                      setFabOpen(false);
                      void pick();
                    }}
                  >
                    <span className="m-fab-label">{t('m.importFiles')}</span>
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8z" />
                      <path d="M14 3v5h5M12 12v6M9 15h6" />
                    </svg>
                  </button>
                )}
              </>
            )}
            <button
              className={`m-fab ${narrow && fabOpen ? 'turned' : ''}`}
              aria-label={narrow && fabOpen ? t('common.collapse') : t('m.import')}
              aria-expanded={narrow ? fabOpen : undefined}
              onClick={() => (narrow ? setFabOpen((o) => !o) : void pick())}
            >
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
                <path d="M12 5v14M5 12h14" />
              </svg>
            </button>
          </div>
        </>
      )}

      {settingsOpen && (
        <SettingsView
          onClose={() => setSettingsOpen(false)}
          onChanged={(m) => toast.show(m)}
          onOpenSmb={() => {
            setSettingsOpen(false);
            setSmbOpen(true);
          }}
          onOpenTrash={() => {
            setSettingsOpen(false);
            setTrashOpen(true);
          }}
          trashCount={trashed.length}
          backSignal={settingsBack}
        />
      )}

      {tagPicker && (
        <>
          <div className="m-tagpanel-scrim" onClick={() => setTagPicker(false)} />
          <div className="m-tagpanel down" style={{ top: tagPanelTop }} onClick={(e) => e.stopPropagation()}>
            <div className="m-tagpanel-head">
              <div className="m-smb-title">{t('m.allTags')}</div>
              <span className="m-dim small">{t('m.tagTotal', { n: allTags.length })}</span>
              <button className="m-icon" onClick={() => setTagPicker(false)} aria-label={t('common.close')}>
                ✕
              </button>
            </div>
            <div className="m-tagpanel-grid">
              <button className={`m-tagchip ${tagFilter === null ? 'on' : ''}`} onClick={() => { setTagFilter(null); setTagPicker(false); }}>
                {t('lib.all')}
              </button>
              {allTags.map((t) => (
                <button
                  key={t.tag}
                  className={`m-tagchip ${tagFilter && tagFilter.toLowerCase() === t.tag.toLowerCase() ? 'on' : ''}`}
                  onClick={() => {
                    setTagFilter(t.tag);
                    setTagPicker(false);
                  }}
                >
                  {t.tag}
                  <span className="m-tagcount">{t.count}</span>
                </button>
              ))}
            </div>
          </div>
        </>
      )}

      {pop && (
        <>
          <div className="m-pop-bg" onClick={() => setPop(null)} />
          <div
            className="m-pop"
            style={{
              left: Math.min(Math.max(8, pop.x + pop.w + 8), window.innerWidth - 196),
              top: Math.min(Math.max(8, pop.y), window.innerHeight - 220),
            }}
          >
            <button
              className="m-pop-item"
              onClick={() => {
                const it = pop.item;
                setPop(null);
                void openItem(it);
              }}
            >
              {t('lib.read')}
            </button>
            <button
              className="m-pop-item"
              onClick={() => {
                const it = pop.item;
                setPop(null);
                setSheet(it);
              }}
            >
              {t('m.details')}
            </button>
            <button
              className="m-pop-item"
              onClick={() => {
                const it = pop.item;
                setPop(null);
                void shareItem(it);
              }}
            >
              {t('m.share')}
            </button>
            <button
              className="m-pop-item"
              onClick={() => {
                const it = pop.item;
                setPop(null);
                void exportItem(it);
              }}
            >
              {t('m.exportToFolder')}
            </button>
            <button
              className="m-pop-item danger"
              onClick={() => {
                const it = pop.item;
                setPop(null);
                mobileLibrary.trash(it.id);
                toast.show(t('m.movedToTrash'));
              }}
            >
              {t('m.moveToTrash')}
            </button>
          </div>
        </>
      )}

      {trashOpen && <TrashView onClose={() => setTrashOpen(false)} />}

      {smbOpen && (
        <SmbSheet
          onClose={() => setSmbOpen(false)}
          onImported={(n) => toast.show(n ? t('m.smbImported', { n }) : t('m.smbNothing'))}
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
                  {sheet.kind.toUpperCase()} · {t('lib.pageCount', { n: sheet.pageCount })} ·{' '}
                  {sheet.direction === 'rtl' ? t('lib.directionRtl') : sheet.direction === 'ttb' ? t('lib.directionTtb') : t('lib.directionLtr')}
                </div>
                <div className="m-dim small">{sheet.ref.name}</div>
              </div>
            </div>
            {(() => {
              const where = placeOf(sheet.ref);
              return (
                <div className="m-loc">
                  <div className="m-loc-row">
                    <span className="m-loc-badge">{where.label}</span>
                    <span className="m-loc-dir" title={where.dir ? `${where.dir}/${where.name}` : where.name}>
                      {where.dir ? `${where.dir}/` : ''}
                      <b>{where.name}</b>
                    </span>
                  </div>
                  <div className="m-loc-hint">{where.hint}</div>
                </div>
              );
            })()}
            {(sheet.tags?.length ?? 0) > 0 && (
              <>
                <div className="m-dim small">{t('lib.tagInFile')}</div>
                <div className="m-sheet-tags">
                  {sheet.tags!.map((t) => (
                    <button
                      key={t}
                      className="m-tagchip"
                      onClick={() => {
                        setSheet(null);
                        setTagFilter(t);
                      }}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </>
            )}
            <button className="m-sheet-btn" onClick={() => (setSheet(null), void openItem(sheet))}>
              {t('lib.read')}
            </button>
            {sheet.progress && (
              <button className="m-sheet-btn" onClick={() => (mobileLibrary.patch(sheet.id, { progress: undefined }), setSheet(null))}>
                {t('m.clearProgress')}
              </button>
            )}
            <button className="m-sheet-btn" onClick={() => (setSheet(null), void mobileLibrary.add(sheet.ref))}>
              {t('m.rereadInfo')}
            </button>
            <button className="m-sheet-btn" onClick={() => void shareItem(sheet)}>
              {t('m.share')}
            </button>
            <button className="m-sheet-btn" onClick={() => void exportItem(sheet)}>
              {t('m.exportToFolder')}
            </button>
            <button
              className="m-sheet-btn danger"
              onClick={() => {
                const id = sheet.id;
                setSheet(null);
                mobileLibrary.trash(id);
                toast.show(t('m.movedToTrash'));
              }}
            >
              {t('m.moveToTrash')}
            </button>
          </div>
        </div>
      )}

      {(opening || lib.importing) && (
        <div className="m-loading">
          <div className="sumi-spinner" />
          <span>
            {lib.importing
              ? `${t('app.importing')} ${lib.importing.done}/${lib.importing.total}`
              : t('rd.opening')}
          </span>
        </div>
      )}
      {toast.msg && <div className="m-toast">{toast.msg}</div>}
    </div>
  );
}
