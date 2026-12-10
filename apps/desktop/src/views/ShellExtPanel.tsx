import { useEffect, useState } from 'react';
import { useApp } from '../context';
import { sumi } from '../lib/sumi';
import { Ico } from '../ui/icons';
import { useT } from '../lib/i18n';

interface Status {
  platform: string;
  dll: string | null;
  registered: boolean;
}

/** Windows 系统集成：缩略图 / 预览窗格 / 属性 */
export function ShellExtPanel() {
  const app = useApp();
  const { t } = useT();
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [test, setTest] = useState<{ ok: boolean; message: string } | null>(null);

  const refresh = () => void sumi.shellExt.status().then(setStatus);
  useEffect(refresh, []);

  if (!status) return null;
  if (status.platform !== 'win32')
    return (
      <>
        <div className="dialog-section">{t('sext.section')}</div>
        <p className="dim small">{t('sext.notWindows')}</p>
      </>
    );

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      refresh();
    } catch (e) {
      app.toast(String((e as Error).message ?? e), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="shellex panel-box">
      <div className="dialog-section">
        {t('sext.section')}
        <span className={`pill ${status.registered ? 'ok' : ''}`}>
          {status.registered ? t('sext.enabled') : t('sext.disabled')}
        </span>
      </div>
      <p className="dim small">{t('sext.desc')}</p>
      <table className="kv compact">
        <tbody>
          <tr>
            <th>{t('sext.dll')}</th>
            <td className="path mono">{status.dll ?? t('sext.dllMissing')}</td>
          </tr>
          <tr>
            <th>{t('sext.type')}</th>
            <td>{t('sext.typeValue')}</td>
          </tr>
        </tbody>
      </table>
      <div className="row">
        {status.registered ? (
          <button className="btn" disabled={busy} onClick={() => void run(() => sumi.shellExt.unregister())}>
            {t('sext.disable')}
          </button>
        ) : (
          <button
            className="btn primary"
            disabled={busy || !status.dll}
            onClick={() =>
              void run(async () => {
                const r = await sumi.shellExt.register();
                app.toast(r.message, r.ok ? 'ok' : 'error');
              })
            }
          >
            {Ico.check} {t('sext.enable')}
          </button>
        )}
        <button
          className="btn"
          disabled={busy || !status.dll}
          onClick={() =>
            void run(async () => {
              const r = await sumi.shellExt.selftest();
              setTest(r);
            })
          }
        >
          {Ico.shield} {t('sext.selftest')}
        </button>
      </div>
      {test && <p className={test.ok ? 'small ok-text' : 'small err'}>{test.message}</p>}
      <p className="dim small">{t('sext.warn')}</p>
    </div>
  );
}
