import { useEffect, useState } from 'react';
import { useApp } from '../context';
import { sumi } from '../lib/sumi';
import { Ico } from '../ui/icons';

interface Status {
  platform: string;
  dll: string | null;
  registered: boolean;
}

/** Windows 系统集成：缩略图 / 预览窗格 / 属性 */
export function ShellExtPanel() {
  const app = useApp();
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [test, setTest] = useState<{ ok: boolean; message: string } | null>(null);

  const refresh = () => void sumi.shellExt.status().then(setStatus);
  useEffect(refresh, []);

  if (!status) return null;
  if (status.platform !== 'win32')
    return (
      <>
        <div className="dialog-section">Windows 系统集成</div>
        <p className="dim small">仅在 Windows 上可用（缩略图 / 预览窗格）。macOS 的 Quick Look 扩展尚未实现。</p>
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
        Windows 系统集成
        <span className={`pill ${status.registered ? 'ok' : ''}`}>{status.registered ? '已启用' : '未启用'}</span>
      </div>
      <p className="dim small">
        启用后，资源管理器会在文件夹中显示 .mcomic 的封面缩略图、选中时在预览窗格显示封面与前几页，并可在“详细信息”中看到标题/作者/页数。
        使用当前用户注册（HKCU），不需要管理员权限。
      </p>
      <table className="kv compact">
        <tbody>
          <tr>
            <th>扩展 DLL</th>
            <td className="path mono">{status.dll ?? '未找到（先运行 npm run build:shell-ext）'}</td>
          </tr>
          <tr>
            <th>类型</th>
            <td>.mcomic · 缩略图 / 预览窗格 / 属性</td>
          </tr>
        </tbody>
      </table>
      <div className="row">
        {status.registered ? (
          <button className="btn" disabled={busy} onClick={() => void run(() => sumi.shellExt.unregister())}>
            停用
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
            {Ico.check} 启用系统缩略图与预览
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
          {Ico.shield} 自检
        </button>
      </div>
      {test && <p className={test.ok ? 'small ok-text' : 'small err'}>{test.message}</p>}
      <p className="dim small">
        未签名的 shell 扩展在部分企业策略或杀软下会被拦下；生产环境请使用 EV 代码签名。若缩略图未出现，可重启资源管理器或重新登录。
      </p>
    </div>
  );
}
