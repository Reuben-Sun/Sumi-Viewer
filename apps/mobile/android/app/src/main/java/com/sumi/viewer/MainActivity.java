package com.sumi.viewer;

import android.graphics.Bitmap;
import android.graphics.drawable.BitmapDrawable;
import android.graphics.drawable.Drawable;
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
     * 开着应用锁时，让系统别给任务管理器截内容。
     *
     * 用 Activity.setRecentsScreenshotEnabled(false)（Android 13+）：系统会自己画
     * 「窗口底色 + 应用图标」的占位卡片，深/浅色跟着主题走，比我们塞一张图更稳。
     * 在 onPause 里临时插一个视图是不可靠的——那一帧还没重绘完，系统已经截过了。
     *
     * Android 13 以下没有这个接口，退回 FLAG_SECURE（内容看不到，卡片是空白）。
     */
    public void applyRecentsPolicy(boolean lockOn) {
        // 交给系统的"不截图"保证：卡片内容一律空白，绝不会泄露正在看的画面
        if (android.os.Build.VERSION.SDK_INT >= 33) {
            setRecentsScreenshotEnabled(!lockOn);
        }
        // 占位卡片的底色跟随主题（深色黑底、浅色白底）
        try {
            boolean dark = (getResources().getConfiguration().uiMode & android.content.res.Configuration.UI_MODE_NIGHT_MASK)
                    == android.content.res.Configuration.UI_MODE_NIGHT_YES;
            int bg = lockOn ? (dark ? 0xFF16181C : 0xFFFFFFFF) : 0;
            Bitmap icon = null;
            if (lockOn) {
                Drawable d = getApplicationInfo().loadIcon(getPackageManager());
                if (d instanceof BitmapDrawable) icon = ((BitmapDrawable) d).getBitmap();
            }
            setTaskDescription(new android.app.ActivityManager.TaskDescription("Sumi Viewer", icon, bg));
            if (lockOn && getWindow() != null) {
                // 任务卡片占位用的就是窗口底色：深色黑底、浅色白底
                getWindow().setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(bg));
            }
        } catch (Exception ignored) {
            // 个别 ROM 不支持，退回系统默认占位
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        applyRecentsPolicy(SumiFilesPlugin.privacyLockEnabled());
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
