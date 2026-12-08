package com.sumi.viewer;

import android.os.Bundle;
import android.view.KeyEvent;
import android.view.WindowManager;

import androidx.activity.EdgeToEdge;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(SumiFilesPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        if (bridge != null) bridge.setWebViewClient(new SumiWebViewClient(bridge));
    }

    /**
     * 切到后台前给窗口打上 FLAG_SECURE：任务管理器里的缩略图会变成空白，
     * 不会泄露正在看的画面。回到前台立刻撤掉，免得影响自己截图。
     */
    @Override
    public void onPause() {
        if (SumiFilesPlugin.privacyLockEnabled() && getWindow() != null) {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        }
        super.onPause();
    }

    @Override
    public void onResume() {
        super.onResume();
        if (getWindow() != null) {
            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
        }
    }

    /**
     * 阅读时把音量键变成翻页键（单手阅读很常用）；不在阅读器里就交回系统调音量。
     * 开关由 Web 侧在打开/关闭阅读器时通过 setVolumeKeys 控制，避免影响其他界面。
     */
    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (SumiFilesPlugin.volumeKeysAsPageTurn()) {
            int code = event.getKeyCode();
            boolean vol = code == KeyEvent.KEYCODE_VOLUME_DOWN || code == KeyEvent.KEYCODE_VOLUME_UP;
            if (vol) {
                if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
                    SumiFilesPlugin.emitHardwareKey(code == KeyEvent.KEYCODE_VOLUME_DOWN ? "down" : "up");
                }
                return true;
            }
        }
        return super.dispatchKeyEvent(event);
    }
}
