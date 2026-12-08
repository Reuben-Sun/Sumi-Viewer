import { useMemo } from 'react';
import { mobileLibrary, useMobileLibrary, type MobileItem } from './library';
import { sortTrashed, splitTrash } from './tagfilter';

/**
 * 回收站：删除先到这里，文件与进度都还在；
 * 只有在这里「彻底删除」（或清空）才真的删掉文件与记录。
 */
export function TrashView({ onClose }: { onClose: () => void }) {
  const lib = useMobileLibrary();
  const trashed = useMemo(() => sortTrashed(splitTrash(lib.items).trashed), [lib.items]);

  const purgeOne = (it: MobileItem) => {
    if (!confirm(`彻底删除「${it.title}」？\n` + (it.ref.uri.startsWith('file://') ? '拷进本机的文件也会一并删除，无法恢复。' : '无法恢复。'))) return;
    void mobileLibrary.purge(it.id);
  };

  const empty = () => {
    if (!trashed.length) return;
    if (!confirm(`清空回收站？\n共 ${trashed.length} 本，拷进本机的文件会被删除，无法恢复。`)) return;
    void mobileLibrary.emptyTrash();
  };

  return (
    <div className="m-settings m-trash">
      <header className="m-header m-set-header">
        <button className="m-icon m-back" aria-label="返回" onClick={onClose}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M15 5l-7 7 7 7" />
          </svg>
        </button>
        <div className="m-brand m-set-title">回收站</div>
        {trashed.length > 0 && (
          <button className="m-set-action danger" onClick={empty}>
            清空
          </button>
        )}
      </header>

      <div className="m-main m-set-main">
        {trashed.length === 0 ? (
          <div className="m-empty">
            <div className="m-empty-mark">墨</div>
            <p>回收站是空的</p>
            <p className="m-dim">长按书架上的书 → 移入回收站</p>
          </div>
        ) : (
          <ul className="m-trash-list">
            {trashed.map((it) => (
              <li key={it.id}>
                <div className="m-trash-main">
                  <div className="m-trash-title">{it.title}</div>
                  <div className="m-dim small">
                    {it.kind.toUpperCase()} · {it.pageCount} 页
                    {it.deletedAt ? ` · ${new Date(it.deletedAt).toLocaleDateString()} 删除` : ''}
                  </div>
                </div>
                <button className="m-btn ghost" onClick={() => mobileLibrary.restore(it.id)}>
                  恢复
                </button>
                <button className="m-btn ghost danger" onClick={() => purgeOne(it)}>
                  彻底删除
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="m-set-foot">在这里彻底删除前，书和阅读进度都还在；回收站不会计入书架。</p>
      </div>
    </div>
  );
}
