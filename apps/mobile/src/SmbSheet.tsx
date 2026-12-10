import { useCallback, useEffect, useRef, useState } from 'react';
import { errText } from './err';
import { mobileLibrary } from './library';
import { files } from './platform';
import {
  joinPath,
  normalizePath,
  parentPath,
  pickBooks,
  serverLabel,
  type SmbDiscovered,
  type SmbEntry,
  type SmbProfile,
} from './smb';
import { profileId, smbProfiles } from './smbStore';
import { useT } from './i18n';

function fmtSize(n: number): string {
  if (!n) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

type Login = { user: string; pass: string; remember: boolean };

const emptyLogin: Login = { user: '', pass: '', remember: true };

/** 面板的三个界面：发现 → 登录 → 浏览 */
type View = 'discover' | 'login' | 'browse';

export function SmbSheet({ onClose, onImported }: { onClose: () => void; onImported: (count: number) => void }) {
  const { t } = useT();
  const [view, setView] = useState<View>('discover');
  const [saved, setSaved] = useState<SmbProfile[]>(smbProfiles.get());
  const [found, setFound] = useState<SmbDiscovered[]>([]);
  const [scanning, setScanning] = useState(false);
  const [host, setHost] = useState<SmbDiscovered | null>(null);
  const [manual, setManual] = useState('');
  const [login, setLogin] = useState<Login>(emptyLogin);
  const [domain, setDomain] = useState('');
  const [profile, setProfile] = useState<SmbProfile | null>(null);
  const [path, setPath] = useState('');
  const [entries, setEntries] = useState<SmbEntry[]>([]);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => () => void (alive.current = false), []);

  /** 扫描局域网 */
  const scan = useCallback(async () => {
    setScanning(true);
    setError(null);
    try {
      const list = await files.smbDiscover(2600);
      if (!alive.current) return;
      // 已保存过的排前面，反正用户多半是常去那台
      const known = new Set(smbProfiles.get().map((p) => `${p.host}:${p.port}`));
      list.sort((a, b) => Number(known.has(`${b.host}:${b.port}`)) - Number(known.has(`${a.host}:${a.port}`)));
      setFound(list);
    } catch (e) {
      if (alive.current) setError(errText(e));
    } finally {
      if (alive.current) setScanning(false);
    }
  }, []);

  useEffect(() => {
    void scan();
  }, [scan]);

  /** 列目录（首次连接、进子目录、返回上级） */
  const browse = useCallback(async (p: SmbProfile, dir: string) => {
    setBusy(t('m.smbReadingDir'));
    setError(null);
    try {
      const list = await files.smbList(p, dir);
      if (!alive.current) return;
      setEntries(list);
      setPath(normalizePath(dir));
      setSel(new Set());
      setProfile(p);
      setView('browse');
      void smbProfiles.rememberPath(p.id, normalizePath(dir));
    } catch (e) {
      if (alive.current) setError(errText(e));
    } finally {
      if (alive.current) setBusy(null);
    }
  }, []);

  /** 只给账号密码 → 自动探共享 + 目录 → 直接进浏览 */
  const signIn = async () => {
    const target = host ?? parseManual(manual);
    if (!target) {
      setError(t('m.smbPickServer'));
      return;
    }
    setBusy(t('m.smbLoggingIn'));
    setError(null);
    try {
      const hit = await files.smbAutoConfig(target.host, target.port, domain.trim(), login.user.trim(), login.pass);
      const p: SmbProfile = {
        id: profileId(target.host, target.port, hit.share),
        host: target.host,
        port: target.port,
        share: hit.share,
        path: '',
        domain: domain.trim(),
        user: login.user.trim(),
        pass: login.remember ? login.pass : '',
        lastPath: '',
      };
      // 本次会话内也要能用（没勾记住密码时凭据只在内存里）
      files.smbSyncProfiles([...smbProfiles.get().filter((x) => x.id !== p.id), { ...p, pass: login.pass }]);
      await smbProfiles.add(p);
      setSaved(smbProfiles.get());
      await browse(p, '');
      if (alive.current) setBusy(null);
    } catch (e) {
      if (!alive.current) return;
      setBusy(null);
      setError(errText(e));
    }
  };

  const useSaved = (p: SmbProfile) => {
    setHost({ name: p.share, host: p.host, port: p.port, source: 'saved' });
    setDomain(p.domain);
    setLogin({ user: p.user, pass: p.pass, remember: !!p.pass });
    setError(null);
    if (p.pass) {
      files.smbSyncProfiles([...smbProfiles.get().filter((x) => x.id !== p.id), p]);
      void browse(p, p.lastPath ?? '');
    } else {
      setView('login'); // 没存密码：只补密码
    }
  };

  const pickServer = (s: SmbDiscovered) => {
    setHost(s);
    setLogin(emptyLogin);
    setDomain('');
    setError(null);
    setView('login');
  };

  /**
   * 导入 = 先把文件拷进应用私有目录，再按本地文件入库。
   * 拷贝后断网也能看，读性能和本地书一样；不再是 smb:// 引用。
   */
  const importSelected = async () => {
    if (!profile) return;
    const picked = pickBooks(entries).filter((e) => sel.has(e.name));
    if (!picked.length) return;
    const refs: { uri: string; name: string; size: number }[] = [];
    const failed: string[] = [];
    try {
      for (const [i, e] of picked.entries()) {
        setBusy(
          t('m.smbCopying', {
            done: i + 1,
            total: picked.length,
            name: picked.length > 1 ? ` · ${e.name}` : '',
          }),
        );
        try {
          const local = await files.smbDownload(profile, joinPath(path, e.name), e.name);
          refs.push(local);
        } catch (err) {
          failed.push(`${e.name}：${errText(err)}`);
        }
      }
      if (!refs.length) {
        setError(t('m.smbCopyFailed', { list: failed.join('\n') }));
        return;
      }
      setBusy(t('m.smbReadingBooks', { n: refs.length }));
      const items = await mobileLibrary.importPicked(refs);
      const ok = items.filter((i) => !i.error).length;
      onImported(ok);
      onClose();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(null);
    }
  };

  const books = pickBooks(entries);
  const allSelected = books.length > 0 && books.every((b) => sel.has(b.name));
  const target = host ?? parseManual(manual);

  const back = () => {
    setError(null);
    if (view === 'login' && profile) setView('browse');
    else if (view === 'login') setView('discover');
  };

  return (
    <div className="m-sheet-bg" onClick={onClose}>
      <div className="m-smb" onClick={(e) => e.stopPropagation()}>
        <div className="m-smb-head">
          <div className="m-smb-title">
            {view === 'discover' ? t('m.smbNearby') : view === 'login' ? target && serverLabel(target) : profile?.share}
          </div>
          <button className="m-icon" onClick={onClose} aria-label={t('common.close')}>
            ✕
          </button>
        </div>

        {view === 'discover' && (
          <>
            <div className="m-smb-list">
              {saved.length > 0 && (
                <>
                  <div className="m-dim">{scanning ? t('m.smbSavedScanning') : t('m.smbSaved')}</div>
                  {saved.map((p) => (
                    <button key={p.id} className="m-smb-item" onClick={() => useSaved(p)}>
                      <span className="m-smb-icon">🔌</span>
                      <span className="m-smb-name">
                        {p.user ? `${p.user}@` : ''}
                        {p.host}
                        {p.port !== 445 ? `:${p.port}` : ''}/{p.share}
                      </span>
                      <span className="m-dim small">{p.pass ? '' : t('m.smbNeedsPass')}</span>
                    </button>
                  ))}
                </>
              )}

              <div className="m-dim">
                {scanning ? t('m.smbScanning') : found.length ? t('m.smbFound') : t('m.smbNotFound')}
              </div>
              {found.map((s) => (
                <button key={`${s.host}:${s.port}`} className="m-smb-item" onClick={() => pickServer(s)}>
                  <span className="m-smb-icon">🖥</span>
                  <span className="m-smb-name">{serverLabel(s)}</span>
                  <span className="m-dim small">{s.source === 'mdns' ? 'Bonjour' : s.source === 'netbios' ? 'NetBIOS' : ''}</span>
                </button>
              ))}
            </div>

            <div className="m-smb-row">
              <input
                className="m-input"
                placeholder={t('m.smbAddressPlaceholder')}
                value={manual}
                onChange={(e) => setManual(e.target.value)}
                autoCapitalize="off"
                autoCorrect="off"
              />
              <button className="m-btn ghost" onClick={() => void scan()} disabled={scanning}>
                {scanning ? '…' : t('m.smbRescan')}
              </button>
            </div>
            {error && <div className="m-smb-error">{error}</div>}
            <div className="m-smb-actions">
              <button
                className="m-btn"
                onClick={() => {
                  setHost(null);
                  setLogin(emptyLogin);
                  setDomain('');
                  setError(null);
                  setView('login');
                }}
              >
                {t('m.smbNext')}
              </button>
            </div>
          </>
        )}

        {view === 'login' && (
          <>
            <div className="m-smb-row">
              <input
                className="m-input"
                placeholder={t('m.smbUserPlaceholder')}
                value={login.user}
                onChange={(e) => setLogin({ ...login, user: e.target.value })}
                autoCapitalize="off"
                autoCorrect="off"
              />
            </div>
            <div className="m-smb-row">
              <input
                className="m-input"
                placeholder={t('m.smbPassPlaceholder')}
                type="password"
                value={login.pass}
                onChange={(e) => setLogin({ ...login, pass: e.target.value })}
              />
            </div>
            <label className="m-smb-remember">
              <input
                type="checkbox"
                checked={login.remember}
                onChange={(e) => setLogin({ ...login, remember: e.target.checked })}
              />
              {t('m.smbRemember')}
            </label>
            <details className="m-smb-advanced">
              <summary>{t('m.smbAdvanced')}</summary>
              <div className="m-smb-row">
                <input
                  className="m-input"
                  placeholder={t('m.smbDomainPlaceholder')}
                  value={domain}
                  onChange={(e) => setDomain(e.target.value)}
                  autoCapitalize="off"
                  autoCorrect="off"
                />
              </div>
            </details>
            {error && <div className="m-smb-error">{error}</div>}
            <div className="m-smb-actions">
              <button className="m-btn" onClick={() => void signIn()} disabled={!!busy}>
                {busy ?? t('m.smbLogin')}
              </button>
              <button className="m-btn ghost" onClick={back}>
                {profile ? t('m.smbBackToDir') : t('m.smbOtherServer')}
              </button>
            </div>
          </>
        )}

        {view === 'browse' && (
          <>
            <div className="m-smb-path">
              <button className="m-smb-up" onClick={() => profile && void browse(profile, parentPath(path))} disabled={!path || !!busy}>
                ↑
              </button>
              <span className="m-smb-cwd">{path || '/'}</span>
              <button className="m-icon" title={t('m.smbSwitchAccount')} onClick={() => setView('login')}>
                ⚙
              </button>
            </div>

            <div className="m-smb-list">
              {entries.length === 0 && !busy && <div className="m-smb-empty">{t('m.smbDirEmpty')}</div>}
              {entries.map((e) => {
                const isBook = !e.dir && books.some((b) => b.name === e.name);
                const on = sel.has(e.name);
                return (
                  <button
                    key={e.name}
                    className={`m-smb-item ${e.dir ? 'dir' : ''} ${on ? 'on' : ''} ${!e.dir && !isBook ? 'dim' : ''}`}
                    onClick={() => {
                      if (e.dir) {
                        if (profile) void browse(profile, joinPath(path, e.name));
                        return;
                      }
                      if (!isBook) return;
                      setSel((s) => {
                        const n = new Set(s);
                        if (n.has(e.name)) n.delete(e.name);
                        else n.add(e.name);
                        return n;
                      });
                    }}
                  >
                    <span className="m-smb-icon">{e.dir ? '📁' : on ? '✓' : '📄'}</span>
                    <span className="m-smb-name">{e.name}</span>
                    <span className="m-dim small">{e.dir ? '' : fmtSize(e.size)}</span>
                  </button>
                );
              })}
            </div>

            {error && <div className="m-smb-error">{error}</div>}

            <div className="m-smb-actions">
              <button
                className="m-btn ghost"
                onClick={() => setSel(new Set(allSelected ? [] : books.map((b) => b.name)))}
                disabled={!books.length}
              >
                {allSelected ? t('m.smbDeselectAll') : t('m.smbSelectAll', { n: books.length })}
              </button>
              <button className="m-btn" onClick={() => void importSelected()} disabled={!sel.size || !!busy}>
                {busy ?? (sel.size ? t('m.smbImportN', { n: sel.size }) : t('m.smbPickBooks'))}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** 手动输入：支持 "192.168.1.10"、"nas:1445"、"smb://nas/share" */
function parseManual(input: string): SmbDiscovered | null {
  let s = input.trim();
  if (!s) return null;
  s = s.replace(/^smb:\/\//i, '');
  s = s.replace(/\/.*$/, '');
  if (!s) return null;
  const port = s.includes(':') && !s.includes(']') ? s.split(':') : [s];
  const host = (port.length === 2 ? port[0] : s).replace(/^\[|\]$/g, '');
  const p = port.length === 2 ? Number(port[1]) || 445 : 445;
  return { name: '', host, port: p, source: 'manual' };
}
