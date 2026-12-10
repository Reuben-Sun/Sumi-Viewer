import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { naturalCompare } from '@sumi/core';
import { useApp } from '../context';
import { library, thumbUrl, useLibrary, type LibraryItem, type SortKey } from '../lib/library';
import { folderCounts, matchesFilter, ratingCounts, sortByRating, STARS, type Star } from '../lib/libraryFilter';
import { needsWriteBack } from '../lib/writeback';
import { parseTagInput, tagSuggestions } from '../lib/tags';
import { sumi } from '../lib/sumi';
import { DEFAULT_ENCODE, QUALITY_PRESETS, presetOf, type EncodeOptions, type QualityPreset } from '../lib/encode';
import { basename, fmtBytes, fmtDate } from '../lib/util';
import { Ico } from '../ui/icons';
import { Menu, useMenu } from '../ui/Menu';
import { ShellExtPanel } from './ShellExtPanel';
import { useTheme, theme, type ThemeMode } from '../lib/theme';
import {
  loadCollapsed,
  sameFilter,
  saveCollapsed,
  sectionRows,
  toggleSection,
  validFilter,
  viewState,
  type Filter,
  type SectionKey,
} from '../lib/viewState';

export function Cover({ item, className, progress }: { item: LibraryItem; className?: string; progress?: number }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void thumbUrl(item.quickHash).then((u) => alive && setUrl(u));
    return () => {
      alive = false;
    };
  }, [item.quickHash]);
  return (
    <div className={`cover ${className ?? ''}`}>
      {url ? <img src={url} alt="" draggable={false} /> : <div className="cover-ph">{item.kind.toUpperCase()}</div>}
      <span className={`kind-badge kind-${item.kind}`}>
        {item.kind === 'mcomic' ? 'MC' : item.kind === 'image' ? 'IMG' : item.kind.toUpperCase()}
      </span>
      {item.missing && <span className="missing-badge">文件缺失</span>}
      {progress !== undefined && progress > 0 && (
        <div className={`cover-progress ${progress >= 1 ? 'done' : ''}`}>
          <div style={{ width: `${Math.min(1, progress) * 100}%` }} />
        </div>
      )}
    </div>
  );
}

/** 星级筛选：侧栏与详情都能用 */
const starsOf = (n?: number) => (n && n >= 1 && n <= 5 ? n : 0);

/**
 * 1–5 星评分。可点（点同一颗星再次点击＝清除，所以 1 星也能取消），
 * 悬停时整组亮到指针那一颗，便于预判；只读态用于卡片上的小星条。
 */
export function Stars({
  value,
  onChange,
  size = 'md',
  readOnly = false,
  title,
}: {
  value?: number;
  onChange?: (v: number) => void;
  size?: 'sm' | 'md' | 'lg';
  readOnly?: boolean;
  title?: string;
}) {
  const [hover, setHover] = useState(0);
  const v = starsOf(value);
  const shown = hover || v;
  return (
    <div
      className={`stars ${size} ${readOnly ? 'readonly' : ''}`}
      role={readOnly ? 'img' : 'radiogroup'}
      aria-label={title ?? '评分'}
      title={title ?? (v ? `${v} 星` : '未评分')}
    >
      {STARS.map((n) => (
        <button
          key={n}
          type="button"
          className={`star ${n <= shown ? 'on' : ''}`}
          disabled={readOnly}
          tabIndex={readOnly ? -1 : 0}
          role={readOnly ? undefined : 'radio'}
          aria-checked={readOnly ? undefined : v === n}
          aria-label={`${n} 星`}
          onMouseEnter={() => !readOnly && setHover(n)}
          onMouseLeave={() => !readOnly && setHover(0)}
          onClick={(e) => {
            e.stopPropagation();
            if (readOnly) return;
            onChange?.(v === n ? 0 : n);
          }}
          onKeyDown={(e) => {
            if (readOnly) return;
            if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
              e.preventDefault();
              onChange?.(Math.min(5, v + 1));
            } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
              e.preventDefault();
              onChange?.(Math.max(0, v - 1));
            }
          }}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z" />
          </svg>
        </button>
      ))}
    </div>
  );
}

function sortItems(items: LibraryItem[], key: SortKey, filter: Filter) {
  const s = [...items];
  if (filter.k === 'recent') return s.sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0));
  switch (key) {
    case 'title':
      return s.sort((a, b) => naturalCompare(a.title, b.title));
    case 'opened':
      return s.sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0));
    case 'series':
      return s.sort((a, b) => naturalCompare(a.series ?? '\uffff', b.series ?? '\uffff') || (a.volume ?? 0) - (b.volume ?? 0) || naturalCompare(a.title, b.title));
    case 'size':
      return s.sort((a, b) => b.size - a.size);
    case 'rating':
      return sortByRating(s);
    default:
      return s.sort((a, b) => b.addedAt - a.addedAt);
  }
}

export function LibraryView() {
  const app = useApp();
  const data = useLibrary();
  // 打开阅读器/编辑器会卸载本组件；从 viewState 恢复，返回时仍停在原来的文件夹/标签
  const [filter, setFilter] = useState<Filter>(() => {
    const tagSet = new Set<string>();
    const seriesSet = new Set<string>();
    for (const it of data.items) {
      for (const t of it.tags) tagSet.add(t);
      for (const t of it.fileTags) tagSet.add(t);
      if (it.series) seriesSet.add(it.series);
    }
    return validFilter(viewState.get().filter, { folders: data.folders, tags: [...tagSet], series: [...seriesSet] });
  });
  const [query, setQuery] = useState(() => viewState.get().query);
  const [sel, setSel] = useState<Set<string>>(() => new Set(viewState.get().sel));
  const [collapsed, setCollapsed] = useState<SectionKey[]>(loadCollapsed);
  const [showAll, setShowAll] = useState<SectionKey[]>([]);
  const gridRef = useRef<HTMLDivElement>(null);
  const restoredScroll = useRef(false);

  useEffect(() => viewState.set({ filter, query, sel: [...sel] }), [filter, query, sel]);
  // 正在看的文件夹被移除时退回"全部"，别停在一个侧栏里找不到的空页面
  useEffect(() => {
    if (filter.k === 'folder' && !data.folders.includes(filter.v)) setFilter({ k: 'all' });
  }, [data.folders, filter]);
  const pickFilter = (f: Filter) => {
    setFilter(f);
    viewState.set({ scrollTop: 0 });
    if (gridRef.current) gridRef.current.scrollTop = 0;
  };
  const flipSection = (k: SectionKey) =>
    setCollapsed((c) => {
      const n = toggleSection(c, k);
      saveCollapsed(n);
      return n;
    });
  const [anchor, setAnchor] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const menu = useMenu();
  const [, force] = useState(0);

  useEffect(() => {
    const un = library.subscribe(() => force((x) => x + 1));
    return () => void un();
  }, []);
  const scanning = library.scanning;

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = data.items.filter(
      (it) =>
        matchesFilter(it, filter) &&
        (!q ||
          it.title.toLowerCase().includes(q) ||
          it.author.some((a) => a.toLowerCase().includes(q)) ||
          (it.series ?? '').toLowerCase().includes(q) ||
          it.tags.some((t) => t.toLowerCase().includes(q)) ||
          it.fileTags.some((t) => t.toLowerCase().includes(q)) ||
          basename(it.path).toLowerCase().includes(q)),
    );
    return sortItems(list, data.sort, filter);
  }, [data, filter, query]);

  const series = useMemo(() => {
    const m = new Map<string, number>();
    for (const it of data.items) if (it.series) m.set(it.series, (m.get(it.series) ?? 0) + 1);
    return [...m].sort((a, b) => naturalCompare(a[0], b[0]));
  }, [data.items]);
  const tags = useMemo(() => {
    const m = new Map<string, number>();
    for (const it of data.items) for (const t of new Set([...it.tags, ...it.fileTags])) m.set(t, (m.get(t) ?? 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1] || naturalCompare(a[0], b[0]));
  }, [data.items]);
  const counts = useMemo(
    () => ({
      all: data.items.length,
      recent: data.items.filter((i) => i.lastOpenedAt).length,
      reading: data.items.filter((i) => matchesFilter(i, { k: 'reading' })).length,
      fav: data.items.filter((i) => i.favorite).length,
      missing: data.items.filter((i) => i.missing).length,
      mcomic: data.items.filter((i) => i.kind === 'mcomic').length,
      pdf: data.items.filter((i) => i.kind === 'pdf').length,
      cbz: data.items.filter((i) => i.kind === 'cbz').length,
      image: data.items.filter((i) => i.kind === 'image').length,
      rating: ratingCounts(data.items),
    }),
    [data.items],
  );
  // 侧栏文件夹行上的书数（含子文件夹），随扫描结果变化
  const folderN = useMemo(() => folderCounts(data.items, data.folders), [data.items, data.folders]);
  const ratedTotal = useMemo(() => data.items.filter((i) => starsOf(i.rating) > 0).length, [data.items]);

  useLayoutEffect(() => {
    if (restoredScroll.current || !gridRef.current) return;
    restoredScroll.current = true;
    gridRef.current.scrollTop = viewState.get().scrollTop;
  });

  const selected = items.filter((i) => sel.has(i.id));
  const one = selected.length === 1 ? selected[0] : null;

  const click = (e: React.MouseEvent, it: LibraryItem) => {
    if (e.shiftKey && anchor) {
      const a = items.findIndex((x) => x.id === anchor);
      const b = items.findIndex((x) => x.id === it.id);
      const [lo, hi] = a < b ? [a, b] : [b, a];
      setSel(new Set(items.slice(lo, hi + 1).map((x) => x.id)));
    } else if (e.ctrlKey || e.metaKey) {
      const n = new Set(sel);
      if (n.has(it.id)) n.delete(it.id);
      else n.add(it.id);
      setSel(n);
      setAnchor(it.id);
    } else {
      setSel(new Set([it.id]));
      setAnchor(it.id);
    }
  };

  const open = (it: LibraryItem) => {
    if (it.missing) return app.toast('文件已移动或删除，请重新扫描', 'error');
    app.openReader(it.path);
  };

  const removeSel = async (ids: string[]) => {
    const r = await app.confirm(`从资料库中移除 ${ids.length} 项？`, '只移除索引，不会删除文件。', ['移除', '取消']);
    if (r === 0) {
      library.removeItems(ids);
      setSel(new Set());
    }
  };

  const openFiles = async () => {
    const paths = await sumi.dialog.open({
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '漫画 / PDF / 图片', extensions: ['mcomic', 'pdf', 'cbz', 'zip', 'png', 'jpg', 'jpeg', 'webp', 'avif', 'gif', 'bmp', 'jxl'] },
      ],
    });
    if (paths.length) await app.openPaths(paths);
  };

  const importDir = async () => {
    const paths = await sumi.dialog.open({ properties: ['openDirectory'] });
    if (paths.length) await app.newFromPaths(paths);
  };
  const importFiles = async () => {
    const paths = await sumi.dialog.open({
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '图片 / CBZ / PDF', extensions: ['png', 'jpg', 'jpeg', 'webp', 'avif', 'gif', 'bmp', 'cbz', 'zip', 'pdf'] },
      ],
    });
    if (paths.length) await app.newFromPaths(paths);
  };
  const addFolder = async () => {
    const paths = await sumi.dialog.open({ properties: ['openDirectory'] });
    if (paths[0]) {
      await library.addFolder(paths[0]);
      app.toast('文件夹已加入资料库', 'ok');
    }
  };

  /**
   * 当前停在某个文件夹页面时，导入的 .zip/.cbz 转出的 .mcomic 放进这个文件夹；
   * 在"全部/标签/系列"等页面里则沿用旧行为（放在源文件旁边）。
   */
  const outputDir = filter.k === 'folder' ? filter.v : undefined;

  /** 在这个文件夹里导入：选文件 → 转换产物直接落到该文件夹 */
  const importIntoFolder = async (dir: string) => {
    const paths = await sumi.dialog.open({
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '压缩包 / 图片 / PDF', extensions: ['zip', 'cbz', 'pdf', 'png', 'jpg', 'jpeg', 'webp', 'avif', 'gif', 'bmp'] },
      ],
    });
    if (paths.length) await app.openPaths(paths, { outputDir: dir });
  };

  const onDrop = async (e: DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const paths = [...e.dataTransfer.files].map((f) => sumi.pathForFile(f)).filter(Boolean);
    if (!paths.length) return;
    // Shift 拖入：不转换 .cbz/.zip，直接当书入库
    await app.openPaths(paths, { convertArchives: !e.shiftKey, outputDir });
  };

  const contextMenu = (e: React.MouseEvent, it: LibraryItem) => {
    e.preventDefault();
    if (!sel.has(it.id)) {
      setSel(new Set([it.id]));
      setAnchor(it.id);
    }
    const ids = sel.has(it.id) ? [...sel] : [it.id];
    menu.open(e, [
      { label: '阅读', onClick: () => open(it) },
      it.kind === 'mcomic'
        ? { label: '编辑', onClick: () => void app.openEditor(it.path) }
        : { label: '转换为 MCOMIC…', onClick: () => void app.newFromPaths([it.path]) },
      { sep: true },
      { label: it.favorite ? '取消收藏' : '收藏', onClick: () => library.patchItem(it.id, { favorite: !it.favorite }) },
      // 评分：单选改这一本，多选一起打
      ...[5, 4, 3, 2, 1].map((n) => ({
        label: `${'★'.repeat(n)}${'☆'.repeat(5 - n)}${ids.length > 1 ? `　${ids.length} 项` : ''}`,
        onClick: () => library.setRating(ids, n),
      })),
      ...(it.rating ? [{ label: '清除评分', onClick: () => library.setRating(ids, 0) }] : []),
      { label: '重新读取元数据', onClick: () => void library.refresh(it.path) },
      { label: '在文件夹中显示', onClick: () => void sumi.shell.show(it.path) },
      { sep: true },
      { label: ids.length > 1 ? `从资料库移除 ${ids.length} 项` : '从资料库移除', danger: true, onClick: () => void removeSel(ids) },
    ]);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === 'INPUT' || (e.target as HTMLElement).tagName === 'TEXTAREA') return;
      if ((e.ctrlKey || e.metaKey) && e.key === 'a') {
        e.preventDefault();
        setSel(new Set(items.map((i) => i.id)));
      } else if (e.key === 'Enter' && one) open(one);
      else if (e.key === 'Delete' && sel.size) void removeSel([...sel]);
      else if (e.key === 'Escape') setSel(new Set());
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const SideItem = ({
    f,
    label,
    count,
    icon,
    fullPath,
  }: {
    f: Filter;
    label: React.ReactNode;
    count?: number;
    icon?: React.ReactNode;
    /** 只用作 hover 提示（文件夹显示完整路径） */
    fullPath?: string;
  }) => {
    const text = typeof label === 'string' ? label : undefined;
    return (
      <div
        className={`side-item ${sameFilter(f, filter) ? 'active' : ''}`}
        onClick={() => pickFilter(f)}
        title={fullPath ? `${fullPath}\n${count ?? 0} 本` : text}
      >
        {icon}
        <span className="side-label">{label}</span>
        {count !== undefined && <span className="side-count">{count}</span>}
      </div>
    );
  };

  const SectionHead = ({ k, label, count, children }: { k: SectionKey; label: string; count: number; children?: React.ReactNode }) => {
    const shut = collapsed.includes(k);
    return (
      <div className={`side-section foldable ${shut ? 'shut' : ''}`}>
        <button className="side-fold" onClick={() => flipSection(k)} aria-expanded={!shut} title={shut ? '展开' : '收起'}>
          <span className="side-chevron">{Ico.back}</span>
          {label}
          {shut && <span className="side-fold-count">{count}</span>}
        </button>
        {children}
      </div>
    );
  };
  const MoreRow = ({ k, hidden }: { k: SectionKey; hidden: number }) =>
    showAll.includes(k) ? (
      <div className="side-more" onClick={() => setShowAll((a) => a.filter((x) => x !== k))}>
        收起
      </div>
    ) : hidden > 0 && !collapsed.includes(k) ? (
      <div className="side-more" onClick={() => setShowAll((a) => [...a, k])}>
        更多 {hidden}
      </div>
    ) : null;

  const activeV = (k: Filter['k']) => (filter.k === k ? (filter as { v: string }).v : undefined);
  const kindRows = (
    [
      ['mcomic', 'MCOMIC', Ico.file],
      ['pdf', 'PDF', Ico.file],
      ['cbz', 'CBZ', Ico.file],
      ['image', '单张图片', Ico.image],
    ] as const
  ).filter(([k]) => counts[k] > 0 || (filter.k === 'kind' && filter.v === k));
  const kindView = sectionRows([...kindRows], (r) => r[0], {
    collapsed: collapsed.includes('kind'),
    showAll: true,
    limit: 99,
    active: activeV('kind'),
  });
  const folderView = sectionRows(data.folders, (f) => f, {
    collapsed: collapsed.includes('folders'),
    showAll: true,
    limit: 99,
    active: activeV('folder'),
  });
  const seriesView = sectionRows(series, (r) => r[0], {
    collapsed: collapsed.includes('series'),
    showAll: showAll.includes('series'),
    limit: 10,
    active: activeV('series'),
  });
  const tagView = sectionRows(tags, (r) => r[0], {
    collapsed: collapsed.includes('tags'),
    showAll: showAll.includes('tags'),
    limit: 15,
    active: activeV('tag'),
  });

  return (
    <div
      className={`library ${dragOver ? 'drag-over' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragOver(false);
      }}
      onDrop={onDrop}
    >
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">墨</span> Sumi Viewer
        </div>
        <div className="side-section">资料库</div>
        <SideItem f={{ k: 'all' }} label="全部" count={counts.all} icon={Ico.grid} />
        <SideItem f={{ k: 'recent' }} label="最近阅读" count={counts.recent} icon={Ico.clock} />
        <SideItem f={{ k: 'reading' }} label="阅读中" count={counts.reading} icon={Ico.book} />
        <SideItem f={{ k: 'fav' }} label="收藏" count={counts.fav} icon={Ico.star} />
        {counts.missing > 0 && <SideItem f={{ k: 'missing' }} label="文件缺失" count={counts.missing} icon={Ico.warn} />}
        <SectionHead k="folders" label="文件夹" count={data.folders.length}>
          <button className="icon-btn small" title="添加监视文件夹" onClick={addFolder}>
            {Ico.plus}
          </button>
        </SectionHead>
        {folderView.shown.map((f) => (
          <div key={f} className="side-folder">
            <SideItem f={{ k: 'folder', v: f }} label={basename(f)} icon={Ico.folder} count={folderN[f]} fullPath={f} />
            <button className="icon-btn small" title="在此文件夹导入（zip 转出的 .mcomic 放这里）" onClick={() => void importIntoFolder(f)}>
              {Ico.plus}
            </button>
            <button className="icon-btn small" title="移除文件夹（不删除文件）" onClick={() => library.removeFolder(f)}>
              {Ico.x}
            </button>
          </div>
        ))}
        {!data.folders.length && !collapsed.includes('folders') && (
          <div className="side-hint" onClick={addFolder}>
            添加文件夹后自动扫描其中的 .mcomic / .pdf / .cbz
          </div>
        )}
        {/* 只列出资料库里实际存在的格式；正在筛选的格式即使变空也保留，避免当前项凭空消失 */}
        {kindRows.length > 0 && <SectionHead k="kind" label="格式" count={kindRows.length} />}
        {kindView.shown.map(([k, label, icon]) => (
          <SideItem key={k} f={{ k: 'kind', v: k }} label={label} count={counts[k]} icon={icon} />
        ))}
        {series.length > 0 && <SectionHead k="series" label="系列" count={series.length} />}
        {seriesView.shown.map(([sv, c]) => (
          <SideItem key={sv} f={{ k: 'series', v: sv }} label={sv} count={c} icon={Ico.stack} />
        ))}
        {series.length > 0 && <MoreRow k="series" hidden={seriesView.hidden} />}
        {ratedTotal > 0 && <SectionHead k="rating" label="评分" count={ratedTotal} />}
        {ratedTotal > 0 &&
          [...STARS]
            .reverse()
            .filter((n) => counts.rating[n] > 0 || sameFilter({ k: 'rating', v: n }, filter))
            .map((n) => (
              <div key={n} className={`side-rating ${sameFilter({ k: 'rating', v: n }, filter) ? 'active' : ''}`}>
                <SideItem
                  f={{ k: 'rating', v: n }}
                  label={<Stars value={n} size="sm" readOnly />}
                  count={counts.rating[n]}
                />
              </div>
            ))}
        {tags.length > 0 && <SectionHead k="tags" label="标签" count={tags.length} />}
        {tagView.shown.map(([t, c]) => (
          <SideItem key={t} f={{ k: 'tag', v: t }} label={t} count={c} icon={<span className="tag-dot" style={{ background: data.tagColors[t] ?? '#7a7d87' }} />} />
        ))}
        {tags.length > 0 && <MoreRow k="tags" hidden={tagView.hidden} />}
      </aside>

      <main className="lib-main">
        <div className="toolbar">
          <div className="search">
            {Ico.search}
            <input placeholder="搜索标题、作者、系列、标签…" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          <select className="select" value={data.sort} onChange={(e) => library.update((d) => ({ ...d, sort: e.target.value as SortKey }))}>
            <option value="added">添加时间</option>
            <option value="opened">最近阅读</option>
            <option value="title">标题</option>
            <option value="series">系列 / 卷</option>
            <option value="size">文件大小</option>
            <option value="rating">评分</option>
          </select>
          <input
            type="range"
            className="size-slider"
            min={110}
            max={300}
            value={data.thumbSize}
            onChange={(e) => library.update((d) => ({ ...d, thumbSize: Number(e.target.value) }))}
            title="缩略图大小"
          />
          <div className="spacer" />
          {scanning && (
            <span className="scan-status">
              {scanning.label} {scanning.total ? `${scanning.done}/${scanning.total}` : '…'}
            </span>
          )}
          <button className="icon-btn" onClick={() => void library.scan()} disabled={!!scanning} title="重新扫描文件夹">
            {Ico.refresh}
          </button>
          {outputDir && (
            <span className="scan-status" title={outputDir}>
              导入到 {basename(outputDir)}
            </span>
          )}
          <button className="btn ghost" onClick={openFiles}>
            {Ico.open} 打开
          </button>
          <button
            className="btn primary"
            onClick={(e) =>
              menu.open(e, [
                { label: '从图片文件夹…', onClick: () => void importDir() },
                { label: '从图片 / CBZ / PDF 文件…', onClick: () => void importFiles() },
              ])
            }
          >
            {Ico.plus} 新建漫画
          </button>
          <button className="icon-btn" title="设置" onClick={() => setShowSettings(true)}>
            {Ico.gear}
          </button>
        </div>

        {items.length === 0 ? (
          <div className="empty">
            <div className="empty-mark">墨</div>
            <p>{data.items.length ? '没有匹配的项目' : '资料库为空'}</p>
            <p className="dim">拖入 .mcomic / PDF / CBZ 文件，或图片文件夹以新建漫画</p>
            <div className="row">
              <button className="btn" onClick={openFiles}>
                打开文件
              </button>
              <button className="btn" onClick={addFolder}>
                添加文件夹
              </button>
              <button className="btn primary" onClick={importDir}>
                从图片文件夹新建
              </button>
            </div>
          </div>
        ) : (
          <div
            ref={gridRef}
            className="grid"
            onScroll={(e) => viewState.set({ scrollTop: e.currentTarget.scrollTop })}
            style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${data.thumbSize}px, 1fr))` }}
            onClick={(e) => e.target === e.currentTarget && setSel(new Set())}
          >
            {items.map((it) => {
              const pr = it.progress && it.progress.pageCount ? (it.progress.page + 1) / it.progress.pageCount : 0;
              return (
                <div
                  key={it.id}
                  className={`card ${sel.has(it.id) ? 'selected' : ''} ${it.missing ? 'missing' : ''}`}
                  onClick={(e) => click(e, it)}
                  onDoubleClick={() => open(it)}
                  onContextMenu={(e) => contextMenu(e, it)}
                  title={it.path}
                >
                  <Cover item={it} progress={pr} />
                  <div className="card-title">
                    {it.favorite && <span className="fav">★</span>}
                    {it.title}
                  </div>
                  <div className="card-sub">
                    {data.showStars && starsOf(it.rating) > 0 && <Stars value={it.rating} size="sm" readOnly />}
                    {it.error ? <span className="err">无法读取</span> : `${it.pageCount} 页${it.author.length ? ' · ' + it.author.join(', ') : ''}`}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      <aside className="inspector">
        {one ? (
          <Inspector item={one} />
        ) : selected.length > 1 ? (
          <MultiInspector items={selected} onRemove={() => void removeSel(selected.map((s) => s.id))} />
        ) : (
          data.items.length > 0 && (
            <div className="insp-empty">
              <p>选择一本查看详情</p>
              <p className="dim">
                共 {data.items.length} 本 · {fmtBytes(data.items.reduce((a, b) => a + b.size, 0))}
              </p>
            </div>
          )
        )}
      </aside>
      {dragOver && <div className="drop-hint">松开以添加到资料库 / 新建漫画</div>}
      {showSettings && <SettingsDialog onClose={() => setShowSettings(false)} />}
      <Menu state={menu} />
    </div>
  );
}

function TagEditor({ tags, onChange }: { tags: string[]; onChange: (t: string[]) => void }) {
  const data = useLibrary();
  const [v, setV] = useState('');
  const [hi, setHi] = useState(0);
  // 输入时有匹配就给匹配，没输入就给最近用过的几个
  const sugg = useMemo(() => tagSuggestions(data.knownTags ?? [], v, tags), [data.knownTags, v, tags]);

  const commit = (picked: string[]) => {
    if (!picked.length) return;
    onChange([...new Set([...tags, ...picked])]);
    library.rememberTags(picked);
  };
  const addTyped = () => {
    const parts = parseTagInput(v);
    if (parts.length) commit(parts);
    setV('');
    setHi(0);
  };
  const take = (t: string) => {
    commit([t]);
    setV('');
    setHi(0);
  };

  return (
    <div className="tag-editor-wrap">
      <div className="tag-editor">
        {tags.map((t) => (
          <span key={t} className="chip">
            {t}
            <button onClick={() => onChange(tags.filter((x) => x !== t))}>×</button>
          </span>
        ))}
        <input
          value={v}
          placeholder="添加标签…"
          onChange={(e) => {
            setV(e.target.value);
            setHi(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' && sugg.length) {
              e.preventDefault();
              setHi((i) => (i + 1) % sugg.length);
            } else if (e.key === 'ArrowUp' && sugg.length) {
              e.preventDefault();
              setHi((i) => (i - 1 + sugg.length) % sugg.length);
            } else if ((e.key === 'Tab' || (e.key === 'Enter' && sugg[hi])) && sugg.length) {
              e.preventDefault();
              take(sugg[Math.min(hi, sugg.length - 1)]);
            } else if (e.key === 'Enter') addTyped();
            else if (e.key === 'Backspace' && !v && tags.length) onChange(tags.slice(0, -1));
            else if (e.key === 'Escape') setV('');
          }}
          onBlur={() => {
            if (sugg.length === 0) addTyped();
            else if (v === '' && tags.length === 0 && sugg.length) {
              /* 空输入时失焦不动，避免误加 */
            } else addTyped();
          }}
        />
      </div>
      {sugg.length > 0 && (
        <div className="tag-sugg">
          <span className="tag-sugg-hint">{v ? '匹配' : '最近用过'}</span>
          {sugg.map((t, i) => (
            <button
              key={t}
              className={`chip sugg ${i === hi ? 'hi' : ''}`}
              // onMouseDown 抢在 blur 之前，否则点不到
              onMouseDown={(e) => {
                e.preventDefault();
                take(t);
              }}
            >
              {t}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Inspector({ item }: { item: LibraryItem }) {
  const app = useApp();
  const [note, setNote] = useState(item.note ?? '');
  const noteRef = useRef(item.id);
  useEffect(() => {
    if (noteRef.current !== item.id) {
      noteRef.current = item.id;
      setNote(item.note ?? '');
    }
  }, [item.id, item.note]);
  const pr = item.progress;
  const readable = !item.missing && item.pageCount > 0;
  return (
    <div className="insp">
      <Cover item={item} className="insp-cover" />
      <div className="insp-title">{item.title}</div>
      <div className="insp-actions">
        <button className="btn primary" onClick={() => app.openReader(item.path)} disabled={!readable}>
          {Ico.book} 阅读
        </button>
        {item.kind === 'mcomic' ? (
          <button className="btn ghost" onClick={() => void app.openEditor(item.path)} disabled={item.missing}>
            {Ico.edit} 编辑
          </button>
        ) : (
          <button className="btn ghost" onClick={() => void app.newFromPaths([item.path])} disabled={item.missing}>
            {Ico.edit} 转换
          </button>
        )}
        <button
          className={`icon-btn ${item.favorite ? 'on' : ''}`}
          title="收藏"
          onClick={() => library.patchItem(item.id, { favorite: !item.favorite })}
        >
          {Ico.star}
        </button>
      </div>
      <div className="insp-rating">
        <Stars
          value={item.rating}
          size="lg"
          title={item.rating ? `${item.rating} 星 · 再次点击同一颗可清除` : '点击星星评分（1–5）'}
          onChange={(v) => library.setRating([item.id], v)}
        />
        <span className="insp-rating-text">{starsOf(item.rating) ? `${item.rating} 星` : '未评分'}</span>
      </div>
      <div className="insp-label">标签（资料库）</div>
      <TagEditor tags={item.tags} onChange={(tags) => library.patchItem(item.id, { tags })} />
      {item.fileTags.length > 0 && (
        <>
          <div className="insp-label">文件内标签</div>
          <div className="tag-editor readonly">
            {item.fileTags.map((t) => (
              <span key={t} className="chip dim">
                {t}
              </span>
            ))}
          </div>
        </>
      )}
      {needsWriteBack(item) && (
        <div className="sync-note">
          <span className="sync-dot" />
          <span className="sync-text">
            {item.kind === 'mcomic' ? '标签尚未写入文件' : '标签尚未写入随行文件'}
          </span>
          <button
            className="link-btn"
            title={
              item.kind === 'mcomic'
                ? '把资料库标签写进文件内的 meta.tags（快存，只追加不重写）'
                : '把资料库标签写进同目录的 .sumi.json（不改动原文件，标签随文件走）'
            }
            onClick={() => void app.writeBackTags([item])}
          >
            写回文件
          </button>
        </div>
      )}
      <div className="insp-label">备注</div>
      <textarea
        className="note"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        onBlur={() => library.patchItem(item.id, { note })}
        placeholder="写点什么…"
      />
      <table className="kv">
        <tbody>
          {item.author.length > 0 && (
            <tr>
              <th>作者</th>
              <td>{item.author.join(', ')}</td>
            </tr>
          )}
          {item.series && (
            <tr>
              <th>系列</th>
              <td>
                {item.series}
                {item.volume ? ` · 第 ${item.volume} 卷` : ''}
              </td>
            </tr>
          )}
          <tr>
            <th>格式</th>
            <td>{item.kind.toUpperCase()}</td>
          </tr>
          <tr>
            <th>页数</th>
            <td>{item.pageCount}</td>
          </tr>
          <tr>
            <th>方向</th>
            <td>{item.direction === 'rtl' ? '右→左' : item.direction === 'ttb' ? '条漫' : '左→右'}</td>
          </tr>
          <tr>
            <th>大小</th>
            <td>{fmtBytes(item.size)}</td>
          </tr>
          <tr>
            <th>进度</th>
            <td>{pr ? `${pr.page + 1} / ${pr.pageCount}` : '未读'}</td>
          </tr>
          <tr>
            <th>评分</th>
            <td>{starsOf(item.rating) ? `${item.rating} / 5` : '—'}</td>
          </tr>
          <tr>
            <th>添加</th>
            <td>{fmtDate(item.addedAt)}</td>
          </tr>
          <tr>
            <th>最近阅读</th>
            <td>{fmtDate(item.lastOpenedAt)}</td>
          </tr>
          <tr>
            <th>路径</th>
            <td className="path" onClick={() => void sumi.shell.show(item.path)} title="在文件夹中显示">
              {item.path}
            </td>
          </tr>
          {item.error && (
            <tr>
              <th>错误</th>
              <td className="err">{item.error}</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function MultiInspector({ items, onRemove }: { items: LibraryItem[]; onRemove: () => void }) {
  const app = useApp();
  const data = useLibrary();
  const [tag, setTag] = useState('');
  // 选中项评分一致时才在星星上显示出来，否则留空（避免"看着是 0 星、下面写 3 星"）
  const uniform = items.every((it) => starsOf(it.rating) === starsOf(items[0].rating));
  // 建议 = 用过的标签里，这批书还没有的那些
  const batchSugg = useMemo(() => {
    const have = new Set(items.flatMap((it) => it.tags));
    return tagSuggestions(data.knownTags ?? [], tag, [...have]);
  }, [data.knownTags, tag, items]);

  const addTag = (name?: string) => {
    const t = (name ?? tag).trim();
    if (!t) return;
    for (const it of items) if (!it.tags.includes(t)) library.patchItem(it.id, { tags: [...it.tags, t] });
    library.rememberTags([t]);
    setTag('');
  };

  return (
    <div className="insp">
      <div className="multi-covers">
        {items.slice(0, 3).map((it, i) => (
          <div key={it.id} style={{ transform: `translate(${i * 18}px, ${i * 10}px) rotate(${(i - 1) * 5}deg)` }}>
            <Cover item={it} />
          </div>
        ))}
      </div>
      <div className="insp-title">已选择 {items.length} 本</div>
      <div className="dim">{fmtBytes(items.reduce((a, b) => a + b.size, 0))}</div>
      <div className="insp-label">批量添加标签</div>
      <div className="row">
        <input
          className="input"
          value={tag}
          onChange={(e) => setTag(e.target.value)}
          placeholder="标签名"
          onKeyDown={(e) => {
            if (e.key === 'Enter') addTag();
          }}
        />
        <button className="btn" onClick={() => addTag()}>
          添加
        </button>
      </div>
      {batchSugg.length > 0 && (
        <div className="tag-sugg">
          <span className="tag-sugg-hint">{tag ? '匹配' : '最近用过'}</span>
          {batchSugg.map((t) => (
            <button key={t} className="chip sugg" onMouseDown={(e) => (e.preventDefault(), addTag(t))}>
              {t}
            </button>
          ))}
        </div>
      )}
      <div className="insp-label">批量评分</div>
      <div className="insp-rating left">
        <Stars
          value={uniform ? items[0].rating : undefined}
          size="lg"
          title={uniform ? '给选中的书一起打分' : '选中项评分不一致，点一颗即统一'}
          onChange={(v) => library.setRating(items.map((it) => it.id), v)}
        />
        <span className="insp-rating-text">
          {uniform ? (starsOf(items[0].rating) ? `${items[0].rating} 星` : '未评分') : '评分不一致'}
        </span>
      </div>
      <div className="insp-actions" style={{ marginTop: 16 }}>
        {items.some(needsWriteBack) && (
          <button
            className="btn"
            title="只写回标签与文件不一致的那几本"
            onClick={() => void app.writeBackTags(items.filter(needsWriteBack))}
          >
            写回标签（{items.filter(needsWriteBack).length}）
          </button>
        )}
        <button className="btn" onClick={() => items.forEach((it) => library.patchItem(it.id, { favorite: true }))}>
          {Ico.star} 收藏
        </button>
        <button className="btn danger" onClick={onRemove}>
          移除
        </button>
      </div>
    </div>
  );
}

export function EncodeSettings({ value, onChange }: { value: EncodeOptions; onChange: (v: EncodeOptions) => void }) {
  const set = (p: Partial<EncodeOptions>) => onChange({ ...value, ...p });
  const [advanced, setAdvanced] = useState(false);
  const preset = presetOf(value);
  const showQuality = value.codec !== 'original';
  const isLossless = value.quality >= 100;

  return (
    <div className="form">
      <label>
        图像编码
        <select className="select" value={value.codec} onChange={(e) => set({ codec: e.target.value as EncodeOptions['codec'] })}>
          <option value="webp">WebP（推荐）</option>
          <option value="jpeg">JPEG（兼容模式，旧设备）</option>
          <option value="png">PNG（无损，体积大）</option>
          <option value="original">保留原图（不转码）</option>
        </select>
      </label>

      {showQuality && (
        <div>
          <div className="field-head">
            <span>质量</span>
            <button className="link-btn" onClick={() => setAdvanced((a) => !a)}>
              {advanced ? '收起' : '高级'}
            </button>
          </div>
          <div className="preset-row">
            {(Object.keys(QUALITY_PRESETS) as QualityPreset[]).map((k) => {
              const p = QUALITY_PRESETS[k];
              const active = preset === k || (k === 'lossless' && isLossless);
              return (
                <button
                  key={k}
                  className={`preset ${active ? 'active' : ''}`}
                  title={p.hint}
                  onClick={() => set({ quality: p.lossless ? 100 : p.quality })}
                >
                  {p.label}
                  <em>{p.lossless ? '100' : p.quality}</em>
                </button>
              );
            })}
            {preset === 'custom' && (
              <span className="preset custom" title="自定义数值">
                自定义<em>{value.quality}</em>
              </span>
            )}
          </div>
          <p className="dim small">
            {preset === 'custom' ? '自定义数值：' : `${QUALITY_PRESETS[preset].label}：`}
            {preset === 'custom' ? `${value.quality}（1–99 为有损，100 为无损）` : QUALITY_PRESETS[preset].hint}
          </p>
          {advanced && (
            <label className="slider-row">
              <input
                type="range"
                min={1}
                max={100}
                value={value.quality}
                onChange={(e) => set({ quality: Number(e.target.value) })}
              />
              <span className="mono">{value.quality >= 100 ? '无损' : value.quality}</span>
            </label>
          )}
        </div>
      )}

      {value.codec === 'webp' && !isLossless && (
        <label className="check">
          <input type="checkbox" checked={value.grayLossless} onChange={(e) => set({ grayLossless: e.target.checked })} />
          黑白页自动尝试无损（与有损结果择小保存）
        </label>
      )}
      {value.codec === 'original' && (
        <p className="dim small">不转码，直接存原图字节。仅支持 WebP / PNG / JPEG / AVIF / JXL 源；GIF、BMP 会被转码。</p>
      )}

      <label>
        最长边上限
        <select className="select" value={value.maxEdge} onChange={(e) => set({ maxEdge: Number(e.target.value) })}>
          <option value={0}>不缩放</option>
          <option value={4096}>4096 px</option>
          <option value={3200}>3200 px</option>
          <option value={2400}>2400 px</option>
          <option value={1800}>1800 px</option>
        </select>
      </label>
      <label>
        PDF 导入分辨率
        <select className="select" value={value.pdfDpi} onChange={(e) => set({ pdfDpi: Number(e.target.value) })}>
          <option value={120}>120 DPI</option>
          <option value={150}>150 DPI</option>
          <option value={170}>170 DPI</option>
          <option value={200}>200 DPI</option>
          <option value={300}>300 DPI</option>
        </select>
      </label>
      <p className="dim small">已是目标格式的图片不会二次转码；转码后反而更大时保留原图。设置只影响之后导入/插入/替换的页面。</p>
    </div>
  );
}

const THEME_LABEL: Record<ThemeMode, string> = { system: '跟随系统', light: '浅色', dark: '深色' };
const THEME_SWATCH: Record<ThemeMode, [string, string, string]> = {
  system: ['#ffffff', '#8b939f', '#16181c'],
  light: ['#f7f8fa', '#c9ced6', '#ffffff'],
  dark: ['#22262c', '#4b5058', '#16181c'],
};

function SettingsDialog({ onClose }: { onClose: () => void }) {
  const data = useLibrary();
  const mode = useTheme();
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="dialog" onClick={(e) => e.stopPropagation()}>
        <div className="dialog-title">设置</div>
        <div className="dialog-section">外观</div>
        <div className="theme-pick">
          {(['system', 'light', 'dark'] as ThemeMode[]).map((m) => (
            <button key={m} className={mode === m ? 'active' : ''} onClick={() => theme.set(m)}>
              <span className="theme-swatch">
                {THEME_SWATCH[m].map((c, i) => (
                  <i key={i} style={{ background: c }} />
                ))}
              </span>
              {THEME_LABEL[m]}
            </button>
          ))}
        </div>
        <ShellExtPanel />
        <div className="dialog-section">资料库</div>
        <label className="check">
          <input
            type="checkbox"
            checked={data.showStars}
            onChange={(e) => library.update((d) => ({ ...d, showStars: e.target.checked }))}
          />
          在书封下显示星级
        </label>
        <p className="dim small">关闭时评分只在右侧详情里显示与编辑；侧栏的星级筛选不受影响。</p>
        <div className="dialog-section">导入 / 新建默认编码</div>
        <EncodeSettings value={data.encode} onChange={(encode) => library.update((d) => ({ ...d, encode }))} />
        <div className="row end">
          <button className="btn" onClick={() => library.update((d) => ({ ...d, encode: DEFAULT_ENCODE }))}>
            恢复默认
          </button>
          <button className="btn primary" onClick={onClose}>
            完成
          </button>
        </div>
      </div>
    </div>
  );
}
