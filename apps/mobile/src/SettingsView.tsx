import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { App as CapApp } from '@capacitor/app';
import { brightnessToPercent, percentToBrightness, MIN_BRIGHTNESS_PERCENT } from './brightness';
import { errText } from './err';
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

const MODE_LABEL: Record<string, string> = { auto: '自动', single: '单页', double: '双页', scroll: '条漫' };
const SORT_LABEL: Record<SortKey, string> = { recent: '最近', added: '添加', title: '标题' };

type Page = 'root' | 'appearance' | 'reading' | 'privacy' | 'library' | 'storage' | 'about';

const TITLES: Record<Page, string> = {
  root: '设置',
  appearance: '外观',
  reading: '阅读',
  privacy: '隐私',
  library: '资料库',
  storage: '存储占用',
  about: '关于',
};

const THEME_LABEL: Record<ThemePref, { title: string; sub: string }> = {
  system: { title: '跟随系统', sub: '系统换深色就跟着换' },
  light: { title: '浅色', sub: '白底，白天用' },
  dark: { title: '深色', sub: '黑底，夜里不刺眼' },
};

function Chevron() {
  return (
    <svg className="m-set-chevron" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}

function Back({ onClick }: { onClick: () => void }) {
  return (
    <button className="m-icon m-back" aria-label="返回" onClick={onClick}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M15 5l-7 7 7 7" />
      </svg>
    </button>
  );
}

/** 可点的一行：标题 + 副标题 + 右侧摘要 + 箭头 */
function LinkRow({ title, sub, value, onClick }: { title: string; sub?: string; value?: string; onClick: () => void }) {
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
      onChanged(`统计失败：${errText(e)}`);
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
    setBusy('清理中…');
    try {
      const freed = await clearThumbs();
      onChanged(freed.count ? `已清理 ${freed.count} 张封面，释放 ${fmtBytes(freed.bytes)}` : '没有缓存可清理');
      await refresh();
    } catch (e) {
      onChanged(`清理失败：${errText(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const prune = async () => {
    setBusy('清理中…');
    try {
      const keep = lib.items.filter((i) => i.ref.uri.startsWith('file://')).map((i) => i.ref.uri);
      const r = await files.pruneCopies(keep);
      onChanged(r.count ? `清掉 ${r.count} 份无用拷贝，释放 ${fmtBytes(r.bytes)}` : '没有无用拷贝');
      await refresh();
    } catch (e) {
      onChanged(`清理失败：${errText(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const persist = async () => {
    const ok = await requestPersist();
    onChanged(ok ? '已申请持久化存储' : '系统没有授予持久化（空间紧张时可能被清理）');
    await refresh();
  };

  const removeProfile = async (id: string) => {
    await smbProfiles.remove(id);
    files.smbSyncProfiles(smbProfiles.get());
    setProfiles(smbProfiles.get());
    onChanged('已删除该服务器配置');
  };

  const readCount = lib.items.filter((i) => i.progress).length;
  const localNote = usage?.local.count ? `${usage.local.count} 本 · ${fmtBytes(usage.local.bytes)}` : undefined;

  return (
    <div className="m-settings">
      <header className="m-header m-set-header">
        {page === 'root' ? (
          <button className="m-icon m-back" aria-label="返回书架" onClick={onClose}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M15 5l-7 7 7 7" />
            </svg>
          </button>
        ) : (
          <Back onClick={() => setPage('root')} />
        )}
        <div className="m-brand m-set-title">{TITLES[page]}</div>
      </header>

      <div className="m-main m-set-main">
        {page === 'root' && (
          <>
            <div className="m-set-section">偏好</div>
            <Card>
              <LinkRow
                title="外观"
                sub="深浅色主题"
                value={THEME_LABEL[lib.theme].title}
                onClick={go('appearance')}
              />
              <LinkRow
                title="阅读"
                sub="亮度、翻页方式、按键"
                value={MODE_LABEL[lib.readerSettings.mode ?? 'auto']}
                onClick={go('reading')}
              />
              <LinkRow title="资料库" sub="排序、SMB 服务器" value={`${usage?.books ?? lib.items.length} 本`} onClick={go('library')} />
            </Card>

            <div className="m-set-section">隐私</div>
            <Card>
              <LinkRow
                title="手势密码"
                sub={lock.enabled ? '离开应用后需要重新画手势' : '未开启'}
                value={lock.enabled ? '已开启' : '关闭'}
                onClick={go('privacy')}
              />
            </Card>

            <div className="m-set-section">存储</div>
            <Card>
              <LinkRow title="存储占用" sub="拷贝的书、封面缓存、配置" value={usage ? fmtBytes(usage.totalBytes) : '统计中…'} onClick={go('storage')} />
            </Card>

            <div className="m-set-section">其他</div>
            <Card>
              <LinkRow title="关于" sub="墨 Sumi Viewer" value={info.version} onClick={go('about')} />
            </Card>

            <p className="m-set-foot">墨 · Sumi Viewer {info.version}</p>
          </>
        )}

        {page === 'appearance' && (
          <>
            <div className="m-set-section">主题</div>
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
                    <span className="m-set-item-title">{THEME_LABEL[k].title}</span>
                    <span className="m-set-item-sub">{THEME_LABEL[k].sub}</span>
                  </span>
                  {lib.theme === k && (
                    <svg className="m-set-check" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M4 12.5l5 5 11-11" />
                    </svg>
                  )}
                </button>
              ))}
            </Card>
            <p className="m-set-foot">阅读器的底色、设置页和书架会一起换。</p>
          </>
        )}

        {page === 'reading' && (
          <>
            <div className="m-set-section">亮度</div>
            <Card>
              <Row title="阅读亮度" sub={lib.brightness < 0 ? '跟随系统' : `${brightnessToPercent(lib.brightness)}%`}>
                <button className="m-set-action" onClick={() => setBrightness(-1)} disabled={lib.brightness < 0}>
                  自动
                </button>
              </Row>
              <div className="m-set-slider">
                <input
                  type="range"
                  min={MIN_BRIGHTNESS_PERCENT}
                  max={100}
                  value={brightnessToPercent(lib.brightness) ?? 70}
                  aria-label="阅读亮度"
                  onChange={(e) => setBrightness(percentToBrightness(Number(e.target.value)))}
                />
              </div>
            </Card>

            <div className="m-set-section">翻页</div>
            <Card>
              <Row title="默认翻页方式" sub="打开新书时用">
                <select className="m-select" value={lib.readerSettings.mode ?? 'auto'} onChange={(e) => setReaderMode(e.target.value as 'auto' | 'single' | 'double' | 'scroll')}>
                  {(['auto', 'single', 'double', 'scroll'] as const).map((m) => (
                    <option key={m} value={m}>
                      {MODE_LABEL[m]}
                    </option>
                  ))}
                </select>
              </Row>
              <Row title="音量键翻页">
                <Switch on={lib.volumeKeys} onChange={(v) => mobileLibrary.saveSettings({ volumeKeys: v })} label="音量键翻页" />
              </Row>
              <Row title="阅读时常亮">
                <Switch on={lib.keepAwake} onChange={(v) => mobileLibrary.saveSettings({ keepAwake: v })} label="阅读时常亮" />
              </Row>
            </Card>
            <p className="m-set-foot">亮度只影响阅读器；退出阅读后恢复系统亮度。</p>
          </>
        )}

        {page === 'privacy' && (
          <>
            <div className="m-set-section">应用锁</div>
            <Card>
              <Row
                title="手势密码"
                sub={lock.enabled ? '每次离开应用再回来都要画一次' : '开启后别人拿到手机也看不到内容'}
              >
                <Switch on={lock.enabled} onChange={(v) => setLockFlow(v ? 'set' : 'disable')} label="手势密码" />
              </Row>
              {lock.enabled && (
                <button className="m-set-item" onClick={() => setLockFlow('set')}>
                  <span className="m-set-item-main">
                    <span className="m-set-item-title">修改手势</span>
                    <span className="m-set-item-sub">重新画两次覆盖原来的</span>
                  </span>
                  <Chevron />
                </button>
              )}
            </Card>
            <p className="m-set-foot">
              手势只保存加盐派生值，不保存原图；忘记手势只能在系统里清除应用数据（资料会一起没）。
            </p>
          </>
        )}

        {page === 'library' && (
          <>
            <div className="m-set-section">书架</div>
            <Card>
              <Row title="排序">
                <select className="m-select" value={lib.sort} onChange={(e) => mobileLibrary.saveSettings({ sort: e.target.value as SortKey })}>
                  {(Object.keys(SORT_LABEL) as SortKey[]).map((k) => (
                    <option key={k} value={k}>
                      {SORT_LABEL[k]}
                    </option>
                  ))}
                </select>
              </Row>
              <LinkRow title="回收站" sub="删除先放这里，可恢复" value={trashCount ? `${trashCount} 本` : '空'} onClick={onOpenTrash} />
              <Row title="藏书" sub={`${readCount} 本有阅读进度`}>
                <span className="m-set-item-value">{usage?.books ?? lib.items.length} 本</span>
              </Row>
            </Card>

            <div className="m-set-section">
              SMB 服务器
              <button className="m-set-section-action" onClick={onOpenSmb}>
                添加
              </button>
            </div>
            <Card>
              {profiles.length === 0 ? (
                <button className="m-set-item" onClick={onOpenSmb}>
                  <span className="m-set-item-main">
                    <span className="m-set-item-title">还没有服务器</span>
                    <span className="m-set-item-sub">局域网里自动找，或手输地址</span>
                  </span>
                  <Chevron />
                </button>
              ) : (
                profiles.map((p) => (
                  <div key={p.id} className="m-set-item">
                    <span className="m-set-item-main">
                      <span className="m-set-item-title">{`${p.host}${p.port !== 445 ? `:${p.port}` : ''}/${p.share}`}</span>
                      <span className="m-set-item-sub">
                        {p.user || '匿名'}
                        {p.pass ? ' · 已存密码' : ' · 需输入密码'}
                      </span>
                    </span>
                    <button className="m-set-action danger" onClick={() => void removeProfile(p.id)}>
                      删除
                    </button>
                  </div>
                ))
              )}
            </Card>
            <p className="m-set-foot">导入时会拷一份到应用目录，断网也能看；从书架移除会删掉拷贝。</p>
          </>
        )}

        {page === 'storage' && (
          <>
            <div className="m-set-section">合计</div>
            <Card>
              <div className="m-set-usage-head">
                <span className="m-usage-total">{fmtBytes(usage?.totalBytes ?? 0)}</span>
                {usage?.quota ? <span className="m-dim small">可用配额 {fmtBytes(usage.quota)}</span> : null}
              </div>
              <div className="m-usage-bar" role="img" aria-label="占用比例">
                {usage &&
                  (['local', 'thumbs', 'meta', 'files', 'kv'] as const).map((k) => {
                    const pct = usage.totalBytes ? (usage[k].bytes / usage.totalBytes) * 100 : 0;
                    return pct > 0 ? <span key={k} className={`m-usage-seg ${k}`} style={{ width: `${pct}%` }} /> : null;
                  })}
              </div>
              <ul className="m-usage-list">
                {usage?.local.count ? (
                  <li>
                    <span className="m-usage-dot local" /> 拷进本机的书
                    <span className="m-dim">
                      {usage.local.count} 本 · {fmtBytes(usage.local.bytes)}
                    </span>
                  </li>
                ) : null}
                <li>
                  <span className="m-usage-dot thumbs" /> 封面缩略图
                  <span className="m-dim">
                    {usage?.thumbs.count ?? 0} 张 · {fmtBytes(usage?.thumbs.bytes ?? 0)}
                  </span>
                </li>
                <li>
                  <span className="m-usage-dot meta" /> 书籍信息与进度
                  <span className="m-dim">
                    {usage?.meta.count ?? 0} 条 · {fmtBytes(usage?.meta.bytes ?? 0)}
                  </span>
                </li>
                {usage?.files.count ? (
                  <li>
                    <span className="m-usage-dot files" /> 文件副本
                    <span className="m-dim">
                      {usage.files.count} 个 · {fmtBytes(usage.files.bytes)}
                    </span>
                  </li>
                ) : null}
                <li>
                  <span className="m-usage-dot kv" /> 设置与服务器配置
                  <span className="m-dim">{fmtBytes(usage?.kv.bytes ?? 0)}</span>
                </li>
              </ul>
            </Card>

            <div className="m-set-section">清理</div>
            <Card>
              <button className="m-set-item" onClick={() => void cleanThumbs()} disabled={!!busy || !usage?.thumbs.count}>
                <span className="m-set-item-main">
                  <span className="m-set-item-title">清理封面缓存</span>
                  <span className="m-set-item-sub">下次浏览时自动重建，不影响进度</span>
                </span>
                <span className="m-set-item-value">{busy ?? fmtBytes(usage?.thumbs.bytes ?? 0)}</span>
              </button>
              <button className="m-set-item" onClick={() => void prune()} disabled={!!busy || !usage?.local.count}>
                <span className="m-set-item-main">
                  <span className="m-set-item-title">清理无用拷贝</span>
                  <span className="m-set-item-sub">已从书架移除、但文件还在的</span>
                </span>
                <Chevron />
              </button>
              <button className="m-set-item" onClick={() => void persist()} disabled={usage?.persisted}>
                <span className="m-set-item-main">
                  <span className="m-set-item-title">防止被系统清理</span>
                  <span className="m-set-item-sub">申请持久化存储，空间紧张时不回收</span>
                </span>
                <span className="m-set-item-value">{usage?.persisted ? '已开启' : '去申请'}</span>
              </button>
            </Card>
            <p className="m-set-foot">
              手机存储、SD 卡、SMB 上原处的书不占这份空间（{localNote ? `里头的 ${localNote} 是拷进来的副本` : '资料库只记位置与进度'}）。
            </p>
          </>
        )}

        {page === 'about' && (
          <>
            <div className="m-set-about-head">
              <div className="m-mark big">墨</div>
              <div>
                <div className="m-set-about-name">墨 · Sumi Viewer</div>
                <div className="m-set-item-sub">
                  {info.version}
                  {info.build ? ` · 构建 ${info.build}` : ''}
                </div>
              </div>
            </div>
            <Card>
              <Row title="版本" sub={info.build ? `构建 ${info.build}` : undefined}>
                <span className="m-set-item-value">{info.version}</span>
              </Row>
              <Row title="平台">
                <span className="m-set-item-value">{info.platform}</span>
              </Row>
              <Row title="支持格式" sub=".mcomic · PDF · CBZ · 单图" />
              <Row title="开源协议">
                <span className="m-set-item-value">MIT</span>
              </Row>
              <button
                className="m-set-item"
                onClick={() => window.open('https://github.com/Reuben-Sun/Sumi-Viewer', '_blank', 'noreferrer')}
              >
                <span className="m-set-item-main">
                  <span className="m-set-item-title">项目主页</span>
                  <span className="m-set-item-sub">github.com/Reuben-Sun/Sumi-Viewer</span>
                </span>
                <Chevron />
              </button>
            </Card>
            <p className="m-set-foot">MCOMIC 由 Sumi 读写；PDF 走 pdf.js；SMB 用 jcifs-ng。</p>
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
              onChanged(lock.enabled ? '已更新手势密码' : '已开启手势密码');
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
              onChanged('已关闭手势密码');
            },
          }}
          onCancel={() => setLockFlow(null)}
        />
      )}
    </div>
  );
}
