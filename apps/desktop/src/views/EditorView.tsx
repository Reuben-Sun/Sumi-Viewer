import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type DragEvent } from 'react';
import { IMAGE_EXT, type Editor, type EditorPage, type Metadata, type PageSource, type ReadingDirection } from '@sumi/core';
import { useApp } from '../context';
import { library, useLibrary } from '../lib/library';
import { makeCover, makeThumb, encodePage } from '../lib/encode';
import { exportCbz, exportImages, importPaths } from '../lib/importer';
import { sumi } from '../lib/sumi';
import { blobUrl, dirname, fmtBytes, joinPath, stem, toSingleLine } from '../lib/util';
import { Ico } from '../ui/icons';
import { Menu, useMenu } from '../ui/Menu';
import { EncodeSettings } from './LibraryView';

// ───────────── 页面缩略图服务（懒加载、限流、按 PageSource 缓存） ─────────────
class ThumbService {
  private cache = new WeakMap<PageSource, Promise<string>>();
  private urls: string[] = [];
  private active = 0;
  private queue: (() => void)[] = [];
  constructor(private editor: Editor) {}
  get(src: PageSource): Promise<string> {
    let p = this.cache.get(src);
    if (!p) {
      p = new Promise<void>((res) => {
        this.queue.push(res);
        this.pump();
      })
        .then(async () => {
          try {
            const b = await this.editor.sourceBytes(src);
            const t = await makeThumb(b.bytes, b.mime, 360);
            const u = blobUrl(t, 'image/webp');
            this.urls.push(u);
            return u;
          } finally {
            this.active--;
            this.pump();
          }
        });
      this.cache.set(src, p);
      p.catch(() => this.cache.delete(src));
    }
    return p;
  }
  private pump() {
    while (this.active < 4 && this.queue.length) {
      this.active++;
      this.queue.shift()!();
    }
  }
  dispose() {
    for (const u of this.urls) URL.revokeObjectURL(u);
  }
}

function useVisible(ref: React.RefObject<HTMLElement | null>) {
  const [v, setV] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || v) return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setV(true), { rootMargin: '400px' });
    io.observe(el);
    return () => io.disconnect();
  }, [ref, v]);
  return v;
}

function PageThumb({ svc, src }: { svc: ThumbService; src: PageSource }) {
  const ref = useRef<HTMLDivElement>(null);
  const visible = useVisible(ref);
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    if (!visible) return;
    let alive = true;
    setErr(false);
    svc.get(src).then(
      (u) => alive && setUrl(u),
      () => alive && setErr(true),
    );
    return () => {
      alive = false;
    };
  }, [visible, svc, src]);
  return (
    <div ref={ref} className={`pthumb ${url ? 'loaded' : ''}`}>
      {url ? (
        <img src={url} alt="" draggable={false} />
      ) : err ? (
        <div className="pthumb-err">损坏</div>
      ) : (
        <div className="sumi-spinner small" />
      )}
    </div>
  );
}

// ───────────── 元数据字段（失焦提交，每次提交一个撤销步） ─────────────
function Field({
  label,
  value,
  onCommit,
  multiline,
  wrap,
  placeholder,
}: {
  label: string;
  value: string;
  onCommit: (v: string) => void;
  multiline?: boolean;
  /** 单行内容但自动折行显示（长标题），可下拉调整高度；回车提交而不是换行 */
  wrap?: boolean;
  placeholder?: string;
}) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const commit = () => v !== value && onCommit(v);
  const ta = useRef<HTMLTextAreaElement>(null);
  // 折行输入框：内容变长时自动长高到能完整显示，但不会比用户手动拖出来的高度更矮
  useLayoutEffect(() => {
    const el = ta.current;
    if (!wrap || !el) return;
    const need = el.scrollHeight + (el.offsetHeight - el.clientHeight);
    if (need > el.offsetHeight) el.style.height = `${need}px`;
  }, [v, wrap]);
  return (
    <label>
      {label}
      {multiline ? (
        <textarea className="input" rows={4} value={v} placeholder={placeholder} onChange={(e) => setV(e.target.value)} onBlur={commit} />
      ) : wrap ? (
        <textarea
          ref={ta}
          className="input wrap-field"
          rows={2}
          value={v}
          placeholder={placeholder}
          onChange={(e) => setV(toSingleLine(e.target.value))}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              (e.target as HTMLTextAreaElement).blur();
            }
          }}
        />
      ) : (
        <input
          className="input"
          value={v}
          placeholder={placeholder}
          onChange={(e) => setV(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
      )}
    </label>
  );
}

const splitList = (s: string) =>
  s
    .split(/[,，、;；]/)
    .map((x) => x.trim())
    .filter(Boolean);

function MetaPanel({ editor }: { editor: Editor }) {
  const m = editor.meta;
  const set = (p: Partial<Metadata>) => editor.setMeta(p);
  return (
    <div className="form">
      <Field label="标题" wrap value={m.title ?? ''} onCommit={(title) => set({ title })} />
      <Field label="排序标题" wrap value={m.titleSort ?? ''} placeholder="可选：罗马字 / 假名" onCommit={(titleSort) => set({ titleSort: titleSort || undefined })} />
      <Field label="作者（逗号分隔）" value={(m.author ?? []).join(', ')} onCommit={(v) => set({ author: splitList(v) })} />
      <div className="row2">
        <Field label="系列" value={m.series ?? ''} onCommit={(series) => set({ series: series || undefined })} />
        <Field label="卷" value={m.volume != null ? String(m.volume) : ''} onCommit={(v) => set({ volume: v ? Number(v) || null : null })} />
      </div>
      <div className="row2">
        <Field label="话 / 章节" value={m.chapter ?? ''} onCommit={(chapter) => set({ chapter: chapter || undefined })} />
        <Field label="语言" value={m.language ?? ''} placeholder="zh-Hans" onCommit={(language) => set({ language: language || undefined })} />
      </div>
      <label>
        阅读方向
        <div className="seg">
          {(
            [
              ['ltr', '左→右'],
              ['rtl', '右→左'],
              ['ttb', '条漫'],
            ] as [ReadingDirection, string][]
          ).map(([k, l]) => (
            <button key={k} className={m.readingDirection === k ? 'active' : ''} onClick={() => set({ readingDirection: k })}>
              {l}
            </button>
          ))}
        </div>
      </label>
      <Field label="标签（逗号分隔）" value={(m.tags ?? []).join(', ')} onCommit={(v) => set({ tags: splitList(v) })} />
      <Field label="简介" multiline value={m.description ?? ''} onCommit={(description) => set({ description })} />
    </div>
  );
}

function CoverPanel({ editor, selected, onPickImage }: { editor: Editor; selected: number[]; onPickImage: () => void }) {
  const app = useApp();
  const [url, setUrl] = useState<string | null>(null);
  const [info, setInfo] = useState('');
  const cover = editor.state.cover;
  useEffect(() => {
    let u: string | null = null;
    let alive = true;
    void editor.coverBytes().then((b) => {
      if (!alive || !b) return;
      u = blobUrl(b.bytes, b.mime);
      setUrl(u);
      setInfo(`${cover.kind === 'none' ? '回落第 1 页' : '内联封面'} · ${fmtBytes(b.bytes.length)}`);
    });
    return () => {
      alive = false;
      if (u) URL.revokeObjectURL(u);
    };
  }, [editor, cover, editor.pages[0]]); // eslint-disable-line react-hooks/exhaustive-deps

  const fromSelected = async () => {
    const i = selected[0] ?? 0;
    if (!editor.pages[i]) return;
    const b = await editor.pageBytes(i);
    editor.setCover(await makeCover(b.bytes, b.mime), editor.pages[i].pageId);
    app.toast(`已用第 ${i + 1} 页生成封面`, 'ok');
  };

  return (
    <div className="form">
      <div className="cover-preview">{url ? <img src={url} alt="" /> : <div className="cover-ph">无封面</div>}</div>
      <div className="dim small center">{info}</div>
      <button className="btn" onClick={fromSelected} disabled={!editor.pages.length}>
        {Ico.cover} 用{selected.length ? `第 ${selected[0] + 1} 页` : '第 1 页'}生成封面
      </button>
      <button className="btn" onClick={onPickImage}>
        {Ico.image} 选择图片…
      </button>
      <button className="btn" onClick={() => editor.setCover(null)} disabled={cover.kind === 'none'}>
        移除内联封面（回落第 1 页）
      </button>
      <p className="dim small">封面独立存储、最长边 ≤512px，供系统缩略图与资料库快速读取。</p>
    </div>
  );
}

function FilePanel({ editor, onCompact, onVerify, onUndoSave }: { editor: Editor; onCompact: () => void; onVerify: () => void; onUndoSave: () => void }) {
  const st = editor.stats();
  const a = editor.archive;
  return (
    <div className="form">
      <table className="kv">
        <tbody>
          <tr>
            <th>路径</th>
            <td className="path" onClick={() => editor.path && void sumi.shell.show(editor.path)}>
              {editor.path ?? '（未保存）'}
            </td>
          </tr>
          <tr>
            <th>页数</th>
            <td>{editor.pages.length}</td>
          </tr>
          <tr>
            <th>未落盘</th>
            <td>{fmtBytes(editor.pendingBytes())}</td>
          </tr>
          {st && (
            <>
              <tr>
                <th>文件大小</th>
                <td>{fmtBytes(st.physicalSize)}</td>
              </tr>
              <tr>
                <th>有效数据</th>
                <td>{fmtBytes(st.reachableBytes)}</td>
              </tr>
              <tr>
                <th>可整理</th>
                <td className={st.garbageRatio > 0.25 ? 'warn' : ''}>
                  {fmtBytes(st.garbageBytes)} ({(st.garbageRatio * 100).toFixed(1)}%)
                </td>
              </tr>
            </>
          )}
          {a && (
            <>
              <tr>
                <th>版本序号</th>
                <td>
                  seq {a.header.seq.toString()} · 槽 {a.activeSlot === 0 ? 'A' : 'B'}
                </td>
              </tr>
              <tr>
                <th>上一版本</th>
                <td>{a.slots[a.activeSlot === 0 ? 1 : 0].status === 'ok' ? '可回滚' : '无'}</td>
              </tr>
            </>
          )}
        </tbody>
      </table>
      <button className="btn" onClick={onCompact} disabled={!editor.path}>
        {Ico.compact} 整理空间{st && st.garbageBytes ? `（回收 ${fmtBytes(st.garbageBytes)}）` : ''}
      </button>
      <button className="btn" onClick={onVerify} disabled={!editor.archive}>
        {Ico.shield} 校验文件
      </button>
      <button className="btn" onClick={onUndoSave} disabled={!a || a.slots[a.activeSlot === 0 ? 1 : 0].status !== 'ok'}>
        {Ico.undo} 回滚到上次保存前
      </button>
      <p className="dim small">保存只追加新目录并轮换头部槽（Fast Save），断电也能恢复到上一完整版本。“整理空间”会重写文件丢弃历史数据。</p>
    </div>
  );
}

type Tab = 'meta' | 'cover' | 'encode' | 'file';

export function EditorView({ editor }: { editor: Editor }) {
  const app = useApp();
  const lib = useLibrary();
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => editor.subscribe(force), [editor]);
  const svc = useMemo(() => new ThumbService(editor), [editor]);
  useEffect(() => () => svc.dispose(), [svc]);

  const [sel, setSel] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<number | null>(null);
  const [drop, setDrop] = useState<number | null>(null);
  const [tab, setTab] = useState<Tab>('meta');
  const [size, setSize] = useState(150);
  const [preview, setPreview] = useState<number | null>(null);
  const draggingInternal = useRef(false);
  const menu = useMenu();
  const pages = editor.pages;

  const selectedIdx = useMemo(() => pages.map((p, i) => (sel.has(p.pageId) ? i : -1)).filter((i) => i >= 0), [pages, sel]);
  // 清理已不存在的选择
  useEffect(() => {
    const ids = new Set(pages.map((p) => p.pageId));
    if ([...sel].some((s) => !ids.has(s))) setSel(new Set([...sel].filter((s) => ids.has(s))));
  }, [pages, sel]);

  const insertAt = selectedIdx.length ? selectedIdx[selectedIdx.length - 1] + 1 : pages.length;

  const click = (e: React.MouseEvent, i: number, p: EditorPage) => {
    if (e.shiftKey && anchor !== null) {
      const [lo, hi] = anchor < i ? [anchor, i] : [i, anchor];
      setSel(new Set(pages.slice(lo, hi + 1).map((x) => x.pageId)));
    } else if (e.ctrlKey || e.metaKey) {
      const n = new Set(sel);
      if (n.has(p.pageId)) n.delete(p.pageId);
      else n.add(p.pageId);
      setSel(n);
      setAnchor(i);
    } else {
      setSel(new Set([p.pageId]));
      setAnchor(i);
    }
  };

  // ───── 命令 ─────
  const doInsertPaths = useCallback(
    async (paths: string[], at: number) => {
      if (!paths.length) return;
      const r = await app.busy('正在导入', (p) => importPaths(paths, library.data.encode, p));
      if (r.pages.length) {
        const added = editor.insert(at, r.pages);
        setSel(new Set(added.map((a) => a.pageId)));
        app.toast(`已插入 ${added.length} 页`, 'ok');
      }
      if (r.errors.length) app.toast(r.errors.slice(0, 3).join('\n'), 'error');
    },
    [app, editor],
  );

  const pickAndInsert = async (kind: 'files' | 'dir') => {
    const paths =
      kind === 'dir'
        ? await sumi.dialog.open({ properties: ['openDirectory', 'multiSelections'] })
        : await sumi.dialog.open({
            properties: ['openFile', 'multiSelections'],
            filters: [{ name: '图片 / CBZ / PDF', extensions: ['png', 'jpg', 'jpeg', 'webp', 'avif', 'gif', 'bmp', 'cbz', 'zip', 'pdf'] }],
          });
    await doInsertPaths(paths, insertAt);
  };

  const removeSelected = () => {
    if (!selectedIdx.length) return;
    const next = pages[selectedIdx[selectedIdx.length - 1] + 1] ?? pages[selectedIdx[0] - 1];
    editor.remove(selectedIdx);
    setSel(next ? new Set([next.pageId]) : new Set());
    app.toast(`已删除 ${selectedIdx.length} 页（可撤销）`);
  };

  const replaceSelected = async () => {
    if (selectedIdx.length !== 1) return app.toast('请选择一页进行替换');
    const [path] = await sumi.dialog.open({
      properties: ['openFile'],
      filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'avif', 'gif', 'bmp'] }],
    });
    if (!path) return;
    const input = await app.busy('正在编码', async () => encodePage(await sumi.fs.readFile(path), library.data.encode));
    editor.replace(selectedIdx[0], input);
    app.toast('已替换（页面 ID 保持不变，书签与进度仍有效）', 'ok');
  };

  const setCoverFromSelected = async () => {
    const i = selectedIdx[0] ?? 0;
    if (!pages[i]) return;
    const b = await editor.pageBytes(i);
    editor.setCover(await makeCover(b.bytes, b.mime), pages[i].pageId);
    app.toast(`已用第 ${i + 1} 页生成封面`, 'ok');
  };

  const pickCoverImage = async () => {
    const [path] = await sumi.dialog.open({ properties: ['openFile'], filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'avif'] }] });
    if (!path) return;
    editor.setCover(await makeCover(await sumi.fs.readFile(path)), null);
  };

  const afterSave = async (path: string, isNew: boolean) => {
    if (isNew) await library.addFiles([path]);
    else await library.refresh(path);
  };

  const saveAs = async () => {
    const def = editor.path ?? joinPath(lib.folders[0] ?? '', `${editor.meta.title || '未命名'}.mcomic`);
    const path = await sumi.dialog.save({ defaultPath: def, filters: [{ name: 'MCOMIC 漫画', extensions: ['mcomic'] }] });
    if (!path) return false;
    try {
      const r = await app.busy('正在写入', (p) =>
        editor.saveAs(path, { onProgress: (done, total) => p({ stage: '正在写入', done, total }) }),
      );
      await afterSave(path, true);
      app.toast(`已保存：${fmtBytes(r.after)}`, 'ok');
      return true;
    } catch (e) {
      app.toast(`保存失败：${(e as Error).message}`, 'error');
      return false;
    }
  };

  const save = async () => {
    if (!editor.path) return saveAs();
    if (!editor.dirty) return true;
    try {
      let force = false;
      if (editor.readOnly) {
        const r = await app.confirm('该文件被标记为只读归档', '仍要保存修改吗？', ['保存', '取消']);
        if (r !== 0) return false;
        force = true;
      }
      const r = await editor.saveFast({ force });
      await afterSave(editor.path, false);
      app.toast(`已保存（追加 ${fmtBytes(r.bytesAppended)}，${r.ms} ms）`, 'ok');
      if (editor.archive?.shouldCompact()) app.toast(`文件中有 ${fmtBytes(editor.stats()!.garbageBytes)} 可整理空间`, 'info');
      return true;
    } catch (e) {
      app.toast(`保存失败：${(e as Error).message}`, 'error');
      return false;
    }
  };

  const compact = async () => {
    if (!editor.path) return;
    if (editor.dirty) {
      const r = await app.confirm('整理前需要保存当前修改', undefined, ['保存并整理', '取消']);
      if (r !== 0) return;
    }
    try {
      const r = await app.busy('正在整理空间', (p) => editor.compact(undefined, { onProgress: (done, total) => p({ stage: '正在整理空间', done, total }) }));
      await afterSave(editor.path, false);
      app.toast(`整理完成：${fmtBytes(r.before)} → ${fmtBytes(r.after)}${r.badPages.length ? `，发现 ${r.badPages.length} 个坏页` : ''}`, r.badPages.length ? 'error' : 'ok');
    } catch (e) {
      app.toast(`整理失败：${(e as Error).message}`, 'error');
    }
  };

  const verify = async () => {
    if (!editor.archive) return;
    const r = await app.busy('正在校验', (p) => editor.archive!.verify('full', (done, total) => p({ stage: '正在校验', done, total })));
    await app.confirm(
      r.ok ? '文件完好' : '发现问题',
      [
        `页数 ${r.pageCount}，活动槽 ${r.activeSlot === 0 ? 'A' : 'B'}`,
        `槽状态：${r.slots.map((s) => `${s.slot === 0 ? 'A' : 'B'}=${s.status}${s.seq ? `(seq ${s.seq})` : ''}`).join('  ')}`,
        ...r.errors,
        ...r.warnings,
      ].join('\n'),
      ['好'],
    );
  };

  const undoSave = async () => {
    const r = await app.confirm('回滚到上次保存前的版本？', '当前未保存的修改与最近一次保存都会被丢弃。', ['回滚', '取消']);
    if (r !== 0) return;
    if (await editor.undoLastSave()) {
      if (editor.path) await library.refresh(editor.path);
      app.toast('已回滚', 'ok');
    } else app.toast('没有可回滚的版本', 'error');
  };

  const exportAs = async (kind: 'cbz' | 'images') => {
    const base = editor.path ? stem(editor.path) : editor.meta.title || '未命名';
    if (kind === 'cbz') {
      const path = await sumi.dialog.save({
        defaultPath: editor.path ? joinPath(dirname(editor.path), `${base}.cbz`) : `${base}.cbz`,
        filters: [{ name: 'CBZ', extensions: ['cbz'] }],
      });
      if (!path) return;
      await app.busy('正在导出', (p) => exportCbz(editor, path, p));
      app.toast('CBZ 导出完成', 'ok');
    } else {
      const [dir] = await sumi.dialog.open({ properties: ['openDirectory', 'createDirectory'] });
      if (!dir) return;
      const out = joinPath(dir, base);
      await app.busy('正在导出', (p) => exportImages(editor, out, p));
      app.toast(`已导出到 ${out}`, 'ok');
      void sumi.shell.open(out);
    }
  };

  const read = async () => {
    if (editor.dirty || !editor.path) {
      const r = await app.confirm('阅读前需要保存', undefined, ['保存并阅读', '取消']);
      if (r !== 0 || !(await save())) return;
    }
    if (editor.path) app.openReader(editor.path);
  };

  // ───── 键盘 ─────
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void (e.shiftKey ? saveAs() : save());
        return;
      }
      if (typing) return;
      if (preview !== null) {
        if (e.key === 'Escape' || e.key === ' ' || e.key === 'Enter') setPreview(null);
        else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') setPreview(Math.min(pages.length - 1, preview + 1));
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') setPreview(Math.max(0, preview - 1));
        else return;
        e.preventDefault();
        return;
      }
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) editor.redo();
        else editor.undo();
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        editor.redo();
      } else if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setSel(new Set(pages.map((p) => p.pageId)));
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        removeSelected();
      } else if ((e.key === ' ' || e.key === 'Enter') && selectedIdx.length) {
        e.preventDefault();
        setPreview(selectedIdx[0]);
      } else if (e.key === 'Escape') setSel(new Set());
      else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        const cur = selectedIdx.length ? selectedIdx[selectedIdx.length - 1] : -1;
        const n = clampIdx(cur + (e.key === 'ArrowRight' ? 1 : -1), pages.length);
        if (pages[n]) {
          if (e.altKey && selectedIdx.length) {
            // Alt+方向键：移动选中页
            const to = e.key === 'ArrowRight' ? selectedIdx[selectedIdx.length - 1] + 2 : selectedIdx[0] - 1;
            editor.move(selectedIdx, Math.max(0, Math.min(pages.length, to)));
          } else {
            setSel(new Set([pages[n].pageId]));
            setAnchor(n);
          }
        }
        e.preventDefault();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ───── 拖放 ─────
  const dropIndexFromEvent = (e: DragEvent): number => {
    const card = (e.target as HTMLElement).closest('.page-card') as HTMLElement | null;
    if (!card) return pages.length;
    const i = Number(card.dataset.index);
    const r = card.getBoundingClientRect();
    return e.clientX > r.left + r.width / 2 ? i + 1 : i;
  };
  const onDragStart = (e: DragEvent, i: number, p: EditorPage) => {
    if (!sel.has(p.pageId)) {
      setSel(new Set([p.pageId]));
      setAnchor(i);
    }
    draggingInternal.current = true;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('application/x-sumi-pages', String(i));
  };
  const onDragOver = (e: DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = draggingInternal.current ? 'move' : 'copy';
    const d = dropIndexFromEvent(e);
    if (d !== drop) setDrop(d);
  };
  const onDrop = async (e: DragEvent) => {
    e.preventDefault();
    const at = dropIndexFromEvent(e);
    setDrop(null);
    if (draggingInternal.current) {
      draggingInternal.current = false;
      const idx = selectedIdx.length ? selectedIdx : [];
      if (idx.length) editor.move(idx, at);
      return;
    }
    const paths = [...e.dataTransfer.files].map((f) => sumi.pathForFile(f)).filter(Boolean);
    await doInsertPaths(paths, at);
  };

  const one = selectedIdx.length === 1 ? selectedIdx[0] : null;
  const st = editor.stats();
  const title = editor.meta.title || (editor.path ? stem(editor.path) : '未命名');

  const pageMenu = (e: React.MouseEvent, i: number, p: EditorPage) => {
    if (!sel.has(p.pageId)) {
      setSel(new Set([p.pageId]));
      setAnchor(i);
    }
    const count = sel.has(p.pageId) ? selectedIdx.length : 1;
    menu.open(e, [
      { label: '预览', shortcut: 'Space', onClick: () => setPreview(i) },
      { label: '设为封面', onClick: () => void setCoverFromSelected() },
      { label: '替换图片…', disabled: count !== 1, onClick: () => void replaceSelected() },
      { label: '在此后插入…', onClick: () => void pickAndInsert('files') },
      { sep: true },
      { label: '移到最前', onClick: () => editor.move(selectedIdx.length ? selectedIdx : [i], 0) },
      { label: '移到最后', onClick: () => editor.move(selectedIdx.length ? selectedIdx : [i], pages.length) },
      { sep: true },
      { label: `删除 ${count} 页`, shortcut: 'Del', danger: true, onClick: removeSelected },
    ]);
  };

  return (
    <div className="editor">
      <div className="toolbar">
        <button className="icon-btn" onClick={app.goLibrary} title="返回资料库">
          {Ico.back}
        </button>
        <div className="ed-title">
          {editor.dirty && <span className="dirty-dot" title="有未保存的修改" />}
          {title}
        </div>
        <div className="tb-group">
          <button className="icon-btn" onClick={() => editor.undo()} disabled={!editor.canUndo} title="撤销 (Ctrl+Z)">
            {Ico.undo}
          </button>
          <button className="icon-btn" onClick={() => editor.redo()} disabled={!editor.canRedo} title="重做 (Ctrl+Y)">
            {Ico.redo}
          </button>
        </div>
        <div className="tb-group">
          <button
            className="btn"
            onClick={(e) =>
              menu.open(e, [
                { label: '图片 / CBZ / PDF 文件…', onClick: () => void pickAndInsert('files') },
                { label: '图片文件夹…', onClick: () => void pickAndInsert('dir') },
              ])
            }
          >
            {Ico.plus} 插入
          </button>
          <button className="btn ghost" onClick={removeSelected} disabled={!selectedIdx.length} title="删除 (Del)">
            {Ico.trash} 删除
          </button>
          <button className="btn ghost" onClick={() => void replaceSelected()} disabled={one === null} title="替换图片">
            {Ico.replace} 替换
          </button>
          <button className="btn ghost" onClick={() => void setCoverFromSelected()} disabled={!pages.length} title="用选中页生成封面">
            {Ico.cover} 设为封面
          </button>
          <button className="icon-btn" onClick={() => editor.reverse()} disabled={pages.length < 2} title="反转页序">
            {Ico.reverse}
          </button>
        </div>
        <div className="spacer" />
        <input type="range" className="size-slider" min={90} max={280} value={size} onChange={(e) => setSize(Number(e.target.value))} title="缩略图大小" />
        <button className="btn ghost" onClick={() => void read()} disabled={!pages.length}>
          {Ico.book} 阅读
        </button>
        <button
          className="btn ghost"
          onClick={(e) =>
            menu.open(e, [
              { label: '导出为 CBZ…', onClick: () => void exportAs('cbz') },
              { label: '导出为图片文件夹…', onClick: () => void exportAs('images') },
              { sep: true },
              { label: '另存为 MCOMIC…', shortcut: 'Ctrl+Shift+S', onClick: () => void saveAs() },
            ])
          }
          disabled={!pages.length}
        >
          {Ico.export} 导出
        </button>
        {editor.path && !editor.dirty ? (
          <span className="saved-state" title="所有修改已保存">
            {Ico.check} 已保存
          </span>
        ) : (
          <button className="btn primary" onClick={() => void save()} title={editor.path ? '保存 (⌘S / Ctrl+S)' : '保存为 MCOMIC…'}>
            {Ico.save} {editor.path ? '保存' : '保存为…'}
          </button>
        )}
      </div>

      <div className="ed-body">
        <div
          className="page-grid"
          style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${size}px, 1fr))` }}
          onDragOver={onDragOver}
          onDragLeave={(e) => e.currentTarget === e.target && setDrop(null)}
          onDrop={(e) => void onDrop(e)}
          onDragEnd={() => {
            draggingInternal.current = false;
            setDrop(null);
          }}
          onClick={(e) => e.target === e.currentTarget && setSel(new Set())}
        >
          {pages.length === 0 && (
            <div className="empty">
              <p>还没有页面</p>
              <p className="dim">拖入图片 / 文件夹 / CBZ / PDF，或点击“插入”</p>
            </div>
          )}
          {pages.map((p, i) => {
            const s = p.src.kind === 'new' ? p.src : p.src.entry;
            const isCover = editor.state.coverSourceId === p.pageId;
            return (
              <div
                key={p.pageId}
                data-index={i}
                className={`page-card ${sel.has(p.pageId) ? 'selected' : ''} ${drop === i ? 'drop-before' : ''} ${drop === i + 1 && i === pages.length - 1 ? 'drop-after' : ''}`}
                draggable
                onDragStart={(e) => onDragStart(e, i, p)}
                onClick={(e) => click(e, i, p)}
                onDoubleClick={() => setPreview(i)}
                onContextMenu={(e) => pageMenu(e, i, p)}
              >
                <PageThumb svc={svc} src={p.src} />
                <div className="page-meta">
                  <span className="page-no">{i + 1}</span>
                  {p.src.kind === 'new' && <span className="badge new">新</span>}
                  {isCover && <span className="badge badge-cover">封面</span>}
                  <span className="page-dim">
                    {s.width}×{s.height}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        <aside className="ed-panel">
          <div className="tabs">
            {(
              [
                ['meta', '属性'],
                ['cover', '封面'],
                ['encode', '编码'],
                ['file', '文件'],
              ] as [Tab, string][]
            ).map(([k, l]) => (
              <button key={k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>
                {l}
              </button>
            ))}
          </div>
          <div className="panel-body">
            {tab === 'meta' && <MetaPanel editor={editor} />}
            {tab === 'cover' && <CoverPanel editor={editor} selected={selectedIdx} onPickImage={() => void pickCoverImage()} />}
            {tab === 'encode' && (
              <>
                <p className="dim small">用于插入、替换与新建时的新页面；已存储页面不会被重新编码。</p>
                <EncodeSettings value={lib.encode} onChange={(encode) => library.update((d) => ({ ...d, encode }))} />
              </>
            )}
            {tab === 'file' && <FilePanel editor={editor} onCompact={() => void compact()} onVerify={() => void verify()} onUndoSave={() => void undoSave()} />}
            {one !== null && pages[one] && <PageInfo editor={editor} index={one} />}
          </div>
        </aside>
      </div>

      <div className="statusbar">
        <span>{pages.length} 页</span>
        {selectedIdx.length > 0 && <span>已选 {selectedIdx.length}</span>}
        <span>阅读方向：{editor.meta.readingDirection === 'rtl' ? '右→左' : editor.meta.readingDirection === 'ttb' ? '条漫' : '左→右'}</span>
        {editor.pendingBytes() > 0 && <span>未落盘 {fmtBytes(editor.pendingBytes())}</span>}
        {st && <span>文件 {fmtBytes(st.physicalSize)}</span>}
        {st && worthCompacting(st) && (
          <span
            className={`link ${st.garbageRatio > 0.25 ? 'warn' : ''}`}
            title={`文件中有 ${(st.garbageRatio * 100).toFixed(0)}% 是历史版本数据，点击整理`}
            onClick={() => void compact()}
          >
            可整理 {fmtBytes(st.garbageBytes)}
          </span>
        )}
        <div className="spacer" />
        <span className="dim">拖动排序 · Alt+←/→ 移动 · Del 删除 · Space 预览 · Ctrl+S 保存</span>
      </div>

      {preview !== null && pages[preview] && <Preview editor={editor} index={preview} onClose={() => setPreview(null)} onNav={setPreview} />}
      <Menu state={menu} />
    </div>
  );
}

const clampIdx = (i: number, n: number) => Math.max(0, Math.min(n - 1, i));

/** 状态栏提示门槛：≥ 1 MB 或 ≥ 10% 才值得提醒（几百字节的目录残留不打扰用户） */
function worthCompacting(st: { garbageBytes: number; garbageRatio: number }) {
  return st.garbageBytes >= 1024 * 1024 || (st.garbageRatio >= 0.1 && st.garbageBytes >= 64 * 1024);
}

function PageInfo({ editor, index }: { editor: Editor; index: number }) {
  const p = editor.pages[index];
  const s = p.src.kind === 'new' ? p.src : p.src.entry;
  const bytes = p.src.kind === 'new' ? p.src.bytes.length : p.src.entry.rawLen;
  return (
    <div className="page-info">
      <div className="insp-label">第 {index + 1} 页</div>
      <table className="kv">
        <tbody>
          <tr>
            <th>尺寸</th>
            <td>
              {s.width} × {s.height}
            </td>
          </tr>
          <tr>
            <th>编码</th>
            <td>{(IMAGE_EXT[s.icodec as keyof typeof IMAGE_EXT] ?? '?').toUpperCase()}</td>
          </tr>
          <tr>
            <th>大小</th>
            <td>{fmtBytes(bytes)}</td>
          </tr>
          <tr>
            <th>状态</th>
            <td>{p.src.kind === 'new' ? '新增（未保存）' : '已存储'}</td>
          </tr>
          <tr>
            <th>页面 ID</th>
            <td className="mono">{p.pageId}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function Preview({ editor, index, onClose, onNav }: { editor: Editor; index: number; onClose: () => void; onNav: (i: number) => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let u: string | null = null;
    let alive = true;
    setErr(null);
    editor.pageBytes(index).then(
      (b) => {
        if (!alive) return;
        u = blobUrl(b.bytes, b.mime);
        setUrl(u);
      },
      (e) => alive && setErr(String(e.message ?? e)),
    );
    return () => {
      alive = false;
      if (u) URL.revokeObjectURL(u);
    };
  }, [editor, index]);
  return (
    <div className="preview" onClick={onClose}>
      {err ? <div className="center-msg">此页损坏：{err}</div> : url && <img src={url} alt="" onClick={(e) => e.stopPropagation()} />}
      <div className="preview-bar" onClick={(e) => e.stopPropagation()}>
        <button className="btn" disabled={index === 0} onClick={() => onNav(index - 1)}>
          ‹
        </button>
        <span>
          {index + 1} / {editor.pages.length}
        </span>
        <button className="btn" disabled={index >= editor.pages.length - 1} onClick={() => onNav(index + 1)}>
          ›
        </button>
        <button className="btn" onClick={onClose}>
          关闭
        </button>
      </div>
    </div>
  );
}
