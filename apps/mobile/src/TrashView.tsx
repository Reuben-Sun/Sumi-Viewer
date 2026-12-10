import { useMemo } from 'react';
import { mobileLibrary, useMobileLibrary, type MobileItem } from './library';
import appIcon from './assets/icon.png';
import { sortTrashed, splitTrash } from './tagfilter';
import { useT } from './i18n';

/**
 * 回收站：删除先到这里，文件与进度都还在；
 * 只有在这里「彻底删除」（或清空）才真的删掉文件与记录。
 */
export function TrashView({ onClose }: { onClose: () => void }) {
  const { t } = useT();
  const lib = useMobileLibrary();
  const trashed = useMemo(() => sortTrashed(splitTrash(lib.items).trashed), [lib.items]);

  const purgeOne = (it: MobileItem) => {
    if (!confirm(`彻底删除「${it.title}」？\n` + (it.ref.uri.startsWith('file://') ? '拷进本机的文件也会一并删除，无法恢复。' : '无法恢复。'))) return;
    void mobileLibrary.purge(it.id);
  };

  const empty = () => {
    if (!trashed.length) return;
    if (!confirm(t('m.emptyTrashConfirm', { n: trashed.length }))) return;
    void mobileLibrary.emptyTrash();
  };

  return (
    <div className="m-settings m-trash">
      <header className="m-header m-set-header">
        <button className="m-icon m-back" aria-label={t('common.back')} onClick={onClose}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M15 5l-7 7 7 7" />
          </svg>
        </button>
        <div className="m-brand m-set-title">{t('m.trash')}</div>
        {trashed.length > 0 && (
          <button className="m-set-action danger" onClick={empty}>
            {t('m.emptyTrash')}
          </button>
        )}
      </header>

      <div className="m-main m-set-main">
        {trashed.length === 0 ? (
          <div className="m-empty">
            <img className="m-empty-mark" src={appIcon} alt="" width={64} height={64} />
            <p>{t('m.trashEmpty')}</p>
            <p className="m-dim">{t('m.trashEmptyHint')}</p>
          </div>
        ) : (
          <ul className="m-trash-list">
            {trashed.map((it) => (
              <li key={it.id}>
                <div className="m-trash-main">
                  <div className="m-trash-title">{it.title}</div>
                  <div className="m-dim small">
                    {it.kind.toUpperCase()} · {t('lib.pageCount', { n: it.pageCount })}
                    {it.deletedAt ? ` · ${t('m.deletedOn', { date: new Date(it.deletedAt).toLocaleDateString() })}` : ''}
                  </div>
                </div>
                <button className="m-btn ghost" onClick={() => mobileLibrary.restore(it.id)}>
                  {t('m.restore')}
                </button>
                <button className="m-btn ghost danger" onClick={() => purgeOne(it)}>
                  {t('m.deleteForever')}
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="m-set-foot">{t('m.trashNote')}</p>
      </div>
    </div>
  );
}
