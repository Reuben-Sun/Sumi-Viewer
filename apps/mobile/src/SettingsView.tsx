import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { App as CapApp } from '@capacitor/app';
import { brightnessToPercent, percentToBrightness, MIN_BRIGHTNESS_PERCENT } from './brightness';
import appIcon from './assets/icon.png';
import { errText } from './err';
import { i18n, LANGS, LANG_NAMES, useT, type MessageKey } from './i18n';
import { HELP_EMAIL, helpUrl, mailtoUrl, privacyUrl, REPO_URL } from './site';
import { files } from './platform';
import { mobileLibrary, useMobileLibrary, type SortKey } from './library';
import { smbProfiles } from './smbStore';
import { clearThumbs, fmtBytes, measureUsage, requestPersist, type Usage } from './usage';
import { applyTheme, type ThemePref } from './theme';
import { LockScreen } from './LockScreen';
import { lockStore, useLock } from './lockStore';

interface Info {
  version: string;
  build?: string;
  platform: string;
}

/** 从 Capacitor 拿版本号；拿不到就显示占位，不要假装知道 */
function useAppInfo(): Info {
  const [info, setInfo] = useState<Info>({ version: '—', platform: 'web' });
  useEffect(() => {
    let alive = true;
    void CapApp.getInfo()
      .then((i) => alive && setInfo({ version: i.version || '—', build: i.build, platform: 'Android' }))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  return info;
}

const MODE_KEY = { auto: 'reader.auto', single: 'reader.single', double: 'reader.double', scroll: 'reader.scroll' } as const;
const SORT_KEY = { recent: 'm.sortRecent', added: 'm.sortAdded', title: 'lib.sortTitle' } as const;

type Page = 'root' | 'appearance' | 'reading' | 'privacy' | 'library' | 'storage' | 'about';

const TITLES: Record<Page, MessageKey> = {
  root: 'set.title',
  appearance: 'set.appearance',
  reading: 'set.reading',
  privacy: 'set.privacy',
  library: 'set.librarySection',
  storage: 'set.storage',
  about: 'set.about',
};

const THEME_LABEL: Record<ThemePref, { title: MessageKey; sub: MessageKey }> = {
  system: { title: 'set.themeSystem', sub: 'set.themeSystemSub' },
  light: { title: 'set.themeLight', sub: 'set.themeLightSub' },
  dark: { title: 'set.themeDark', sub: 'set.themeDarkSub' },
};

function Chevron() {
  return (
    <svg className="m-set-chevron" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}

function Back({ onClick }: { onClick: () => void }) {
  const { t } = useT();
  return (
    <button className="m-icon m-back" aria-label={t('common.back')} onClick={onClick}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M15 5l-7 7 7 7" />
      </svg>
    </button>
  );
}

/** 可点的一行：标题 + 副标题 + 右侧摘要 + 箭头 */
function LinkRow({ title, sub, value, onClick }: { title: string; sub?: string; value?: string | null; onClick: () => void }) {
  return (
    <button className="m-set-item" onClick={onClick}>
      <span className="m-set-item-main">
        <span className="m-set-item-title">{title}</span>
        {sub && <span className="m-set-item-sub">{sub}</span>}
      </span>
      {value && <span className="m-set-item-value">{value}</span>}
      <Chevron />
    </button>
  );
}

/** 设置项：标题 + 右侧控件 */
function Row({ title, sub, children }: { title: string; sub?: string; children?: ReactNode }) {
  return (
    <div className="m-set-item">
      <span className="m-set-item-main">
        <span className="m-set-item-title">{title}</span>
        {sub && <span className="m-set-item-sub">{sub}</span>}
      </span>
      {children}
    </div>
  );
}

function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button className={`m-switch ${on ? 'on' : ''}`} role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} />;
}

function Card({ children }: { children: ReactNode }) {
  return <div className="m-set-card">{children}</div>;
}

export function SettingsView({
  onClose,
  onChanged,
  onOpenSmb,
  onOpenTrash,
  trashCount,
  backSignal,
}: {
  onClose: () => void;
  onChanged: (msg: string) => void;
  onOpenSmb: () => void;
  onOpenTrash: () => void;
  trashCount: number;
  /** 系统返回键：App 递增这个数，二级页就返回上一级，根页才关闭 */
  backSignal: number;
}) {
  const { t, lang } = useT();
  const lib = useMobileLibrary();
  const lock = useLock();
  const info = useAppInfo();
  /** 设置/关闭手势密码时的全屏流程 */
  const [lockFlow, setLockFlow] = useState<'set' | 'disable' | null>(null);
  const [page, setPage] = useState<Page>('root');
  const [usage, setUsage] = useState<Usage | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [profiles, setProfiles] = useState(smbProfiles.get());
  const pageRef = useRef<Page>('root');
  pageRef.current = page;

  const refresh = useCallback(async () => {
    try {
      const native = await files.localUsage().catch(() => undefined);
      setUsage(await measureUsage(native));
    } catch (e) {
      onChanged(t('m.usageFailed', { error: errText(e) }));
    }
  }, [onChanged]);

  useEffect(() => {
    void refresh();
    void smbProfiles.load().then(() => setProfiles(smbProfiles.get()));
  }, [refresh]);

  // 返回键：二级页先回上一级，根页才退出设置
  const signal = useRef(backSignal);
  useEffect(() => {
    if (signal.current === backSignal) return;
    signal.current = backSignal;
    if (pageRef.current !== 'root') {
      setPage('root');
      return;
    }
    onClose();
  }, [backSignal, onClose]);

  const go = (p: Page) => () => setPage(p);
  const setBrightness = (v: number) => {
    mobileLibrary.saveSettings({ brightness: v });
    void files.setBrightness(v);
  };
  const setReaderMode = (mode: 'auto' | 'single' | 'double' | 'scroll') =>
    mobileLibrary.saveSettings({ readerSettings: { ...lib.readerSettings, mode } });

  const cleanThumbs = async () => {
    setBusy(t('m.cleaning'));
    try {
      const freed = await clearThumbs();
      onChanged(
        freed.count ? t('m.coversCleaned', { n: freed.count, size: fmtBytes(freed.bytes) }) : t('m.noCoversToClean'),
      );
      await refresh();
    } catch (e) {
      onChanged(t('m.cleanFailed', { error: errText(e) }));
    } finally {
      setBusy(null);
    }
  };

  const prune = async () => {
    setBusy(t('m.cleaning'));
    try {
      const keep = lib.items.filter((i) => i.ref.uri.startsWith('file://')).map((i) => i.ref.uri);
      const r = await files.pruneCopies(keep);
      onChanged(r.count ? t('m.copiesCleaned', { n: r.count, size: fmtBytes(r.bytes) }) : t('m.noCopies'));
      await refresh();
    } catch (e) {
      onChanged(t('m.cleanFailed', { error: errText(e) }));
    } finally {
      setBusy(null);
    }
  };

  const persist = async () => {
    const ok = await requestPersist();
    onChanged(ok ? t('m.persisted') : t('m.persistDenied'));
    await refresh();
  };

  const removeProfile = async (id: string) => {
    await smbProfiles.remove(id);
    files.smbSyncProfiles(smbProfiles.get());
    setProfiles(smbProfiles.get());
    onChanged(t('m.smbRemoved'));
  };

  const readCount = lib.items.filter((i) => i.progress).length;
  const localNote = usage?.local.count
    ? `${t('lib.bookCount', { n: usage.local.count })} · ${fmtBytes(usage.local.bytes)}`
    : undefined;

  return (
    <div className="m-settings">
      <header className="m-header m-set-header">
        {page === 'root' ? (
          <button className="m-icon m-back" aria-label={t('m.backToShelf')} onClick={onClose}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M15 5l-7 7 7 7" />
            </svg>
          </button>
        ) : (
          <Back onClick={() => setPage('root')} />
        )}
        <div className="m-brand m-set-title">{t(TITLES[page])}</div>
      </header>

      <div className="m-main m-set-main">
        {page === 'root' && (
          <>
            <div className="m-set-section">{t('m.prefSection')}</div>
            <Card>
              <LinkRow
                title={t('set.appearance')}
                sub={t('m.appearanceSub')}
                value={t(THEME_LABEL[lib.theme].title)}
                onClick={go('appearance')}
              />
              <LinkRow
                title={t('set.reading')}
                sub={t('m.readingSub')}
                value={t(MODE_KEY[lib.readerSettings.mode ?? 'auto'])}
                onClick={go('reading')}
              />
              <LinkRow
                title={t('set.librarySection')}
                sub={t('m.librarySub')}
                value={t('lib.bookCount', { n: usage?.books ?? lib.items.length })}
                onClick={go('library')}
              />
            </Card>

            <div className="m-set-section">{t('set.privacy')}</div>
            <Card>
              <LinkRow
                title={t('m.lockTitle')}
                sub={lock.enabled ? t('m.lockOnSub') : t('m.lockOffSub')}
                value={lock.enabled ? t('m.lockOn') : t('m.lockOff')}
                onClick={go('privacy')}
              />
            </Card>

            <div className="m-set-section">{t('m.storageSection')}</div>
            <Card>
              <LinkRow
                title={t('set.storage')}
                sub={t('m.storageSub')}
                value={usage ? fmtBytes(usage.totalBytes) : t('m.counting')}
                onClick={go('storage')}
              />
            </Card>

            <div className="m-set-section">{t('m.otherSection')}</div>
            <Card>
              <LinkRow title={t('set.about')} sub="Sumi Viewer" value={info.version} onClick={go('about')} />
            </Card>

            <p className="m-set-foot">Sumi Viewer {info.version}</p>
          </>
        )}

        {page === 'appearance' && (
          <>
            <div className="m-set-section">{t('m.themeSection')}</div>
            <Card>
              {(Object.keys(THEME_LABEL) as ThemePref[]).map((k) => (
                <button
                  key={k}
                  className={`m-set-item ${lib.theme === k ? 'on' : ''}`}
                  onClick={() => {
                    mobileLibrary.saveSettings({ theme: k });
                    applyTheme(k);
                  }}
                >
                  <span className="m-set-item-main">
                    <span className="m-set-item-title">{t(THEME_LABEL[k].title)}</span>
                    <span className="m-set-item-sub">{t(THEME_LABEL[k].sub)}</span>
                  </span>
                  {lib.theme === k && (
                    <svg className="m-set-check" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M4 12.5l5 5 11-11" />
                    </svg>
                  )}
                </button>
              ))}
            </Card>
            <p className="m-set-foot">{t('m.themeNote')}</p>

            <div className="m-set-section">{t('set.language')}</div>
            <Card>
              {(['system', ...LANGS] as const).map((k) => (
                <button
                  key={k}
                  className={`m-set-item ${i18n.pref === k ? 'on' : ''}`}
                  onClick={() => {
                    i18n.set(k);
                    onChanged(t('m.langChanged'));
                  }}
                >
                  <span className="m-set-item-main">
                    <span className="m-set-item-title">{k === 'system' ? t('set.langSystem') : LANG_NAMES[k]}</span>
                  </span>
                  {i18n.pref === k && (
                    <svg className="m-set-check" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M4 12.5l5 5 11-11" />
                    </svg>
                  )}
                </button>
              ))}
            </Card>
            <p className="m-set-foot">{t('set.languageNote')}</p>
          </>
        )}

        {page === 'reading' && (
          <>
            <div className="m-set-section">{t('m.brightnessSection')}</div>
            <Card>
              <Row title={t('m.brightness')} sub={lib.brightness < 0 ? t('m.followSystem') : `${brightnessToPercent(lib.brightness)}%`}>
                <button className="m-set-action" onClick={() => setBrightness(-1)} disabled={lib.brightness < 0}>
                  {t('reader.auto')}
                </button>
              </Row>
              <div className="m-set-slider">
                <input
                  type="range"
                  min={MIN_BRIGHTNESS_PERCENT}
                  max={100}
                  value={brightnessToPercent(lib.brightness) ?? 70}
                  aria-label={t('m.brightness')}
                  onChange={(e) => setBrightness(percentToBrightness(Number(e.target.value)))}
                />
              </div>
            </Card>

            <div className="m-set-section">{t('m.pagingSection')}</div>
            <Card>
              <Row title={t('m.defaultMode')} sub={t('m.defaultModeSub')}>
                <select className="m-select" value={lib.readerSettings.mode ?? 'auto'} onChange={(e) => setReaderMode(e.target.value as 'auto' | 'single' | 'double' | 'scroll')}>
                  {(['auto', 'single', 'double', 'scroll'] as const).map((m) => (
                    <option key={m} value={m}>
                      {t(MODE_KEY[m])}
                    </option>
                  ))}
                </select>
              </Row>
              <Row title={t('m.volumeKeys')}>
                <Switch on={lib.volumeKeys} onChange={(v) => mobileLibrary.saveSettings({ volumeKeys: v })} label={t('m.volumeKeys')} />
              </Row>
              <Row title={t('m.keepAwake')}>
                <Switch on={lib.keepAwake} onChange={(v) => mobileLibrary.saveSettings({ keepAwake: v })} label={t('m.keepAwake')} />
              </Row>
            </Card>
            <p className="m-set-foot">{t('m.brightnessNote')}</p>
          </>
        )}

        {page === 'privacy' && (
          <>
            <div className="m-set-section">{t('m.lockSection')}</div>
            <Card>
              <Row
                title={t('m.lockTitle')}
                sub={lock.enabled ? t('m.lockPageOn') : t('m.lockPageOff')}
              >
                <Switch on={lock.enabled} onChange={(v) => setLockFlow(v ? 'set' : 'disable')} label={t('m.lockTitle')} />
              </Row>
              {lock.enabled && (
                <button className="m-set-item" onClick={() => setLockFlow('set')}>
                  <span className="m-set-item-main">
                    <span className="m-set-item-title">{t('m.changePattern')}</span>
                    <span className="m-set-item-sub">{t('m.changePatternSub')}</span>
                  </span>
                  <Chevron />
                </button>
              )}
            </Card>
            <p className="m-set-foot">{t('m.lockNote')}</p>
          </>
        )}

        {page === 'library' && (
          <>
            <div className="m-set-section">{t('m.shelfSection')}</div>
            <Card>
              <Row title={t('m.sort')}>
                <select className="m-select" value={lib.sort} onChange={(e) => mobileLibrary.saveSettings({ sort: e.target.value as SortKey })}>
                  {(Object.keys(SORT_KEY) as SortKey[]).map((k) => (
                    <option key={k} value={k}>
                      {t(SORT_KEY[k])}
                    </option>
                  ))}
                </select>
              </Row>
              <LinkRow
                title={t('m.trash')}
                sub={t('m.trashSub')}
                value={trashCount ? t('lib.bookCount', { n: trashCount }) : t('m.emptyValue')}
                onClick={onOpenTrash}
              />
              <Row title={t('m.holdings')} sub={t('m.readingCount', { n: readCount })}>
                <span className="m-set-item-value">{t('lib.bookCount', { n: usage?.books ?? lib.items.length })}</span>
              </Row>
            </Card>

            <div className="m-set-section">
              {t('m.smbServers')}
              <button className="m-set-section-action" onClick={onOpenSmb}>
                {t('m.add')}
              </button>
            </div>
            <Card>
              {profiles.length === 0 ? (
                <button className="m-set-item" onClick={onOpenSmb}>
                  <span className="m-set-item-main">
                    <span className="m-set-item-title">{t('m.noServers')}</span>
                    <span className="m-set-item-sub">{t('m.noServersSub')}</span>
                  </span>
                  <Chevron />
                </button>
              ) : (
                profiles.map((p) => (
                  <div key={p.id} className="m-set-item">
                    <span className="m-set-item-main">
                      <span className="m-set-item-title">{`${p.host}${p.port !== 445 ? `:${p.port}` : ''}/${p.share}`}</span>
                      <span className="m-set-item-sub">
                        {p.user || t('m.anonymous')}
                        {p.pass ? t('m.passSaved') : t('m.passNeeded')}
                      </span>
                    </span>
                    <button className="m-set-action danger" onClick={() => void removeProfile(p.id)}>
                      {t('common.delete')}
                    </button>
                  </div>
                ))
              )}
            </Card>
            <p className="m-set-foot">{t('m.smbNote')}</p>
          </>
        )}

        {page === 'storage' && (
          <>
            <div className="m-set-section">{t('m.totalSection')}</div>
            <Card>
              <div className="m-set-usage-head">
                <span className="m-usage-total">{fmtBytes(usage?.totalBytes ?? 0)}</span>
                {usage?.quota ? <span className="m-dim small">{t('m.quota', { size: fmtBytes(usage.quota) })}</span> : null}
              </div>
              <div className="m-usage-bar" role="img" aria-label={t('m.usageRatio')}>
                {usage &&
                  (['local', 'thumbs', 'meta', 'files', 'kv'] as const).map((k) => {
                    const pct = usage.totalBytes ? (usage[k].bytes / usage.totalBytes) * 100 : 0;
                    return pct > 0 ? <span key={k} className={`m-usage-seg ${k}`} style={{ width: `${pct}%` }} /> : null;
                  })}
              </div>
              <ul className="m-usage-list">
                {usage?.local.count ? (
                  <li>
                    <span className="m-usage-dot local" /> {t('m.usageLocal')}
                    <span className="m-dim">
                      {t('lib.bookCount', { n: usage.local.count })} · {fmtBytes(usage.local.bytes)}
                    </span>
                  </li>
                ) : null}
                <li>
                  <span className="m-usage-dot thumbs" /> {t('m.usageThumbs')}
                  <span className="m-dim">
                    {t('m.countUnit', { n: usage?.thumbs.count ?? 0 })} · {fmtBytes(usage?.thumbs.bytes ?? 0)}
                  </span>
                </li>
                <li>
                  <span className="m-usage-dot meta" /> {t('m.usageMeta')}
                  <span className="m-dim">
                    {t('m.recordUnit', { n: usage?.meta.count ?? 0 })} · {fmtBytes(usage?.meta.bytes ?? 0)}
                  </span>
                </li>
                {usage?.files.count ? (
                  <li>
                    <span className="m-usage-dot files" /> {t('m.usageFiles')}
                    <span className="m-dim">
                      {t('m.countUnit', { n: usage.files.count })} · {fmtBytes(usage.files.bytes)}
                    </span>
                  </li>
                ) : null}
                <li>
                  <span className="m-usage-dot kv" /> {t('m.usageKv')}
                  <span className="m-dim">{fmtBytes(usage?.kv.bytes ?? 0)}</span>
                </li>
              </ul>
            </Card>

            <div className="m-set-section">{t('m.cleanSection')}</div>
            <Card>
              <button className="m-set-item" onClick={() => void cleanThumbs()} disabled={!!busy || !usage?.thumbs.count}>
                <span className="m-set-item-main">
                  <span className="m-set-item-title">{t('m.cleanCovers')}</span>
                  <span className="m-set-item-sub">{t('m.cleanCoversSub')}</span>
                </span>
                <span className="m-set-item-value">{busy ?? fmtBytes(usage?.thumbs.bytes ?? 0)}</span>
              </button>
              <button className="m-set-item" onClick={() => void prune()} disabled={!!busy || !usage?.local.count}>
                <span className="m-set-item-main">
                  <span className="m-set-item-title">{t('m.pruneCopies')}</span>
                  <span className="m-set-item-sub">{t('m.pruneCopiesSub')}</span>
                </span>
                <Chevron />
              </button>
              <button className="m-set-item" onClick={() => void persist()} disabled={usage?.persisted}>
                <span className="m-set-item-main">
                  <span className="m-set-item-title">{t('m.preventCleanup')}</span>
                  <span className="m-set-item-sub">{t('m.preventCleanupSub')}</span>
                </span>
                <span className="m-set-item-value">{usage?.persisted ? t('m.lockOn') : t('m.requestIt')}</span>
              </button>
            </Card>
            <p className="m-set-foot">
              {localNote
                ? t('m.storageNoteLocal', { size: localNote })
                : t('m.storageNote')}
            </p>
          </>
        )}

        {page === 'about' && (
          <>
            <div className="m-set-about-head">
              <img className="m-mark big" src={appIcon} alt="" width={56} height={56} />
              <div>
                <div className="m-set-about-name">Sumi Viewer</div>
                <div className="m-set-item-sub">
                  {info.version}
                  {info.build ? ` · ${t('m.buildN', { n: info.build })}` : ''}
                </div>
              </div>
            </div>
            <Card>
              <Row title={t('m.version')} sub={info.build ? t('m.buildN', { n: info.build }) : undefined}>
                <span className="m-set-item-value">{info.version}</span>
              </Row>
              <Row title={t('m.platform')}>
                <span className="m-set-item-value">{info.platform}</span>
              </Row>
              <Row title={t('m.formats')} sub={t('m.formatsValue')} />
              <LinkRow
                title={t('about.help')}
                sub={t('about.helpSub')}
                value={null}
                onClick={() => window.open(helpUrl(lang), '_blank', 'noreferrer')}
              />
              <LinkRow
                title={t('about.privacy')}
                sub={t('about.privacySub')}
                value={null}
                onClick={() => window.open(privacyUrl(lang), '_blank', 'noreferrer')}
              />
              <LinkRow
                title={t('about.contact')}
                sub={HELP_EMAIL}
                value={null}
                onClick={() => window.open(mailtoUrl, '_blank', 'noreferrer')}
              />
              <Row title={t('m.license')}>
                <span className="m-set-item-value">MIT</span>
              </Row>
              <button
                className="m-set-item"
                onClick={() => window.open(REPO_URL, '_blank', 'noreferrer')}
              >
                <span className="m-set-item-main">
                  <span className="m-set-item-title">{t('about.homepage')}</span>
                  <span className="m-set-item-sub">{REPO_URL.replace('https://', '')}</span>
                </span>
                <Chevron />
              </button>
            </Card>
            <p className="m-set-foot">{t('m.aboutNote')}</p>
          </>
        )}
      </div>

      {lockFlow === 'set' && (
        <LockScreen
          mode={{
            kind: 'set',
            onDone: () => {
              setLockFlow(null);
              void files.setPrivacyLock(true);
              onChanged(lock.enabled ? t('m.lockUpdated') : t('m.lockEnabled'));
            },
          }}
          onCancel={() => setLockFlow(null)}
        />
      )}
      {lockFlow === 'disable' && lock.record && (
        <LockScreen
          mode={{
            kind: 'disable',
            record: lock.record,
            onDone: () => {
              void lockStore.clear();
              void files.setPrivacyLock(false);
              setLockFlow(null);
              onChanged(t('m.lockDisabled'));
            },
          }}
          onCancel={() => setLockFlow(null)}
        />
      )}
    </div>
  );
}
