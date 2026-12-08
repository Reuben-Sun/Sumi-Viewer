import { useCallback, useEffect, useState } from 'react';
import { App as CapApp } from '@capacitor/app';
import { brightnessToPercent, percentToBrightness, MIN_BRIGHTNESS_PERCENT } from './brightness';
import { errText } from './err';
import { files } from './platform';
import { mobileLibrary, useMobileLibrary, type SortKey } from './library';
import { smbProfiles } from './smbStore';
import { clearThumbs, fmtBytes, measureUsage, requestPersist, type Usage } from './usage';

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

function Row({ label, hint, children }: { label: string; hint?: string; children?: React.ReactNode }) {
  return (
    <div className="m-set-row">
      <div className="m-set-label">
        <span>{label}</span>
        {hint && <span className="m-dim small">{hint}</span>}
      </div>
      {children}
    </div>
  );
}

function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button className={`m-switch ${on ? 'on' : ''}`} role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} />;
}

export function SettingsView({
  onClose,
  onChanged,
  onOpenSmb,
}: {
  onClose: () => void;
  onChanged: (msg: string) => void;
  onOpenSmb: () => void;
}) {
  const lib = useMobileLibrary();
  const info = useAppInfo();
  const [usage, setUsage] = useState<Usage | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [profiles, setProfiles] = useState(smbProfiles.get());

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

  return (
    <div className="m-settings">
      <header className="m-header m-set-header">
        <button className="m-icon m-back" aria-label="返回书架" onClick={onClose}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M15 5l-7 7 7 7" />
          </svg>
        </button>
        <div className="m-brand">设置</div>
      </header>

      <div className="m-main m-set-main">
        <section className="m-set-group">
          <h2>阅读</h2>
          <Row label="阅读亮度" hint={lib.brightness < 0 ? '跟随系统' : `${brightnessToPercent(lib.brightness)}%`}>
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
              onChange={(e) => setBrightness(percentToBrightness(Number(e.target.value)))}
            />
          </div>
          <Row label="默认翻页方式" hint="打开新书时用">
            <select
              className="m-sort"
              value={lib.readerSettings.mode ?? 'auto'}
              onChange={(e) => setReaderMode(e.target.value as 'auto' | 'single' | 'double' | 'scroll')}
            >
              <option value="auto">自动</option>
              <option value="single">单页</option>
              <option value="double">双页</option>
              <option value="scroll">条漫</option>
            </select>
          </Row>
          <Row label="音量键翻页">
            <Switch on={lib.volumeKeys} onChange={(v) => mobileLibrary.saveSettings({ volumeKeys: v })} label="音量键翻页" />
          </Row>
          <Row label="阅读时常亮">
            <Switch on={lib.keepAwake} onChange={(v) => mobileLibrary.saveSettings({ keepAwake: v })} label="阅读时常亮" />
          </Row>
        </section>

        <section className="m-set-group">
          <h2>资料库</h2>
          <Row label="排序">
            <select className="m-sort" value={lib.sort} onChange={(e) => mobileLibrary.saveSettings({ sort: e.target.value as SortKey })}>
              <option value="recent">最近</option>
              <option value="added">添加</option>
              <option value="title">标题</option>
            </select>
          </Row>
          <Row label="藏书" hint={`${usage?.books ?? lib.items.length} 本 · ${readCount} 本读了一半以上`} />
          <Row label="SMB 服务器" hint={profiles.length ? `${profiles.length} 个已保存` : '还没有'}>
            <button className="m-set-action" onClick={onOpenSmb}>
              去添加
            </button>
          </Row>
          {profiles.map((p) => (
            <div key={p.id} className="m-set-profile">
              <div>
                <div>{`${p.host}${p.port !== 445 ? `:${p.port}` : ''}/${p.share}`}</div>
                <div className="m-dim small">
                  {p.user || '匿名'}
                  {p.pass ? ' · 已存密码' : ' · 需输入密码'}
                </div>
              </div>
              <button className="m-set-action danger" onClick={() => void removeProfile(p.id)}>
                删除
              </button>
            </div>
          ))}
        </section>

        <section className="m-set-group">
          <h2>存储占用</h2>
          {usage ? (
            <>
              <div className="m-usage-bar" role="img" aria-label="占用比例">
                {(['local', 'thumbs', 'meta', 'files', 'kv'] as const).map((k) => {
                  const pct = usage.totalBytes ? (usage[k].bytes / usage.totalBytes) * 100 : 0;
                  return pct > 0 ? <span key={k} className={`m-usage-seg ${k}`} style={{ width: `${pct}%` }} /> : null;
                })}
              </div>
              <div className="m-usage-total">
                <strong>{fmtBytes(usage.totalBytes)}</strong>
                {usage.quota ? <span className="m-dim small"> · 可用配额 {fmtBytes(usage.quota)}</span> : null}
              </div>
              <ul className="m-usage-list">
                {usage.local.count > 0 && (
                  <li>
                    <span className="m-usage-dot local" /> 拷进本机的书
                    <span className="m-dim">{usage.local.count} 本 · {fmtBytes(usage.local.bytes)}</span>
                  </li>
                )}
                <li>
                  <span className="m-usage-dot thumbs" /> 封面缩略图
                  <span className="m-dim">{usage.thumbs.count} 张 · {fmtBytes(usage.thumbs.bytes)}</span>
                </li>
                <li>
                  <span className="m-usage-dot meta" /> 书籍信息与进度
                  <span className="m-dim">{usage.meta.count} 条 · {fmtBytes(usage.meta.bytes)}</span>
                </li>
                {usage.files.count > 0 && (
                  <li>
                    <span className="m-usage-dot files" /> 文件副本
                    <span className="m-dim">{usage.files.count} 个 · {fmtBytes(usage.files.bytes)}</span>
                  </li>
                )}
                <li>
                  <span className="m-usage-dot kv" /> 设置与服务器配置
                  <span className="m-dim">{fmtBytes(usage.kv.bytes)}</span>
                </li>
              </ul>
              <p className="m-set-note">
                从 SMB 或外部选择器导入的书会拷一份到应用目录，所以算在这里；书留在原处的（手机存储、SD 卡）不占这份空间。
                从书架移除时会一并删掉拷贝。
              </p>
              <div className="m-set-actions">
                <button className="m-btn ghost" onClick={() => void cleanThumbs()} disabled={!!busy || !usage.thumbs.count}>
                  {busy ?? '清理封面缓存'}
                </button>
                <button className="m-btn ghost" onClick={() => void prune()} disabled={!!busy || !usage.local.count}>
                  清理无用拷贝
                </button>
                <button className="m-btn ghost" onClick={() => void persist()} disabled={usage.persisted}>
                  {usage.persisted ? '已持久化' : '防止被系统清理'}
                </button>
              </div>
            </>
          ) : (
            <div className="m-dim">正在统计…</div>
          )}
        </section>

        <section className="m-set-group">
          <h2>关于</h2>
          <Row label="版本" hint={info.build ? `构建 ${info.build}` : undefined}>
            <span className="m-dim">{info.version}</span>
          </Row>
          <Row label="平台" hint={`${info.platform} · 墨 Sumi Viewer`} />
          <Row label="支持格式" hint=".mcomic · PDF · CBZ · 单图" />
          <Row label="开源协议" hint="MIT" />
          <Row label="项目主页">
            <a className="m-set-action" href="https://github.com/Reuben-Sun/Sumi-Viewer" target="_blank" rel="noreferrer">
              GitHub
            </a>
          </Row>
        </section>
      </div>
    </div>
  );
}
