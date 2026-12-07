package com.sumi.viewer;

import android.os.Bundle;
import android.view.KeyEvent;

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
