package com.sumi.viewer;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.view.WindowManager;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 书籍文件访问：
 * - pick: SAF 多选，取得持久读取授权（文件留在原处，库只是索引）
 * - open/read/close: 随机读（MCOMIC 只读头部+目录+单页，PDF 按区间读取）
 * - VIEW intent（"用其他应用打开"）：能持久授权则直接引用，否则复制到应用私有目录
 */
@CapacitorPlugin(name = "SumiFiles")
public class SumiFilesPlugin extends Plugin {
    private static final String[] MIME_TYPES = {
        "application/pdf",
        "application/zip",
        "application/x-cbz",
        "application/vnd.comicbook+zip",
        "application/x-mcomic",
        "image/x-mcomic",
        "image/jpeg",
        "image/png",
        "image/webp",
        "image/avif",
        "image/gif",
        "image/bmp",
        "application/octet-stream",
    };

    private final ExecutorService io = Executors.newFixedThreadPool(2);
    private JSObject pendingLaunch;
    private Intent lastHandledIntent;

    private static volatile boolean volumeKeys = false;
    private static volatile SumiFilesPlugin instance;

    @Override
    public void load() {
        instance = this;
        Activity act = getActivity();
        if (act != null) handleIntent(act.getIntent(), false);
    }

    /** 阅读器是否占用音量键（MainActivity.dispatchKeyEvent 同步查询，不能阻塞） */
    static boolean volumeKeysAsPageTurn() {
        return volumeKeys;
    }

    /** 在主线程把硬件按键事件推给 Web 侧 */
    static void emitHardwareKey(String key) {
        SumiFilesPlugin p = instance;
        if (p == null) return;
        JSObject o = new JSObject();
        o.put("key", key);
        p.notifyListeners("hardwareKey", o);
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        handleIntent(intent, true);
    }

    @Override
    protected void handleOnDestroy() {
        if (instance == this) instance = null;
        volumeKeys = false;
        io.shutdown();
        super.handleOnDestroy();
    }

    // ───────────────────────── 选择文件 ─────────────────────────
    @PluginMethod
    public void pick(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.putExtra(Intent.EXTRA_MIME_TYPES, MIME_TYPES);
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        startActivityForResult(call, intent, "pickResult");
    }

    @ActivityCallback
    private void pickResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSArray files = new JSArray();
        Intent data = result.getData();
        if (result.getResultCode() == Activity.RESULT_OK && data != null) {
            if (data.getClipData() != null) {
                for (int i = 0; i < data.getClipData().getItemCount(); i++) {
                    JSObject f = describe(data.getClipData().getItemAt(i).getUri(), true);
                    if (f != null) files.put(f);
                }
            } else if (data.getData() != null) {
                JSObject f = describe(data.getData(), true);
                if (f != null) files.put(f);
            }
        }
        JSObject ret = new JSObject();
        ret.put("files", files);
        call.resolve(ret);
    }

    // ───────────────────────── 选文件夹（递归扫书） ─────────────────────────
    /**
     * 有些机型（如 vivo）的选择器只列系统索引过的类型，.mcomic 根本不在列表里。
     * 选一个目录（SAF 目录树，持久授权）比逐个选文件更可靠，也方便一次导入整个合集。
     */
    @PluginMethod
    public void pickFolder(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        startActivityForResult(call, intent, "pickFolderResult");
    }

    @ActivityCallback
    private void pickFolderResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null || data.getData() == null) {
            JSObject empty = new JSObject();
            empty.put("files", new JSArray());
            call.resolve(empty);
            return;
        }
        final Uri tree = data.getData();
        try {
            getContext().getContentResolver().takePersistableUriPermission(tree, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (Exception ignored) {
        }
        io.execute(() -> {
            JSArray out = new JSArray();
            try {
                walk(tree, DocumentsContract.getTreeDocumentId(tree), out, 0);
            } catch (Exception ignored) {
            }
            JSObject ret = new JSObject();
            ret.put("files", out);
            Activity act = getActivity();
            if (act != null) act.runOnUiThread(() -> call.resolve(ret));
        });
    }

    private static final int MAX_FOLDER_DEPTH = 3;

    private void walk(Uri tree, String documentId, JSArray out, int depth) {
        if (depth > MAX_FOLDER_DEPTH) return;
        Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, documentId);
        String[] cols = { DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME, DocumentsContract.Document.COLUMN_MIME_TYPE };
        java.util.List<String> subdirs = new java.util.ArrayList<>();
        try (Cursor c = getContext().getContentResolver().query(children, cols, null, null, null)) {
            while (c != null && c.moveToNext()) {
                String id = c.getString(0);
                String name = c.getString(1);
                String mime = c.getString(2);
                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                    subdirs.add(id);
                } else if (isBookName(name)) {
                    JSObject f = describe(DocumentsContract.buildDocumentUriUsingTree(tree, id), false);
                    if (f != null) out.put(f);
                }
            }
        } catch (Exception ignored) {
        }
        for (String d : subdirs) walk(tree, d, out, depth + 1);
    }

    private static boolean isBookName(String name) {
        if (name == null) return false;
        String n = name.toLowerCase(java.util.Locale.ROOT);
        for (String ext : BOOK_EXTENSIONS) {
            if (n.endsWith(ext)) return true;
        }
        return false;
    }

    private static final String[] BOOK_EXTENSIONS = {
        ".mcomic", ".cbz", ".zip", ".pdf",
        ".jpg", ".jpeg", ".png", ".webp", ".avif", ".gif", ".bmp", ".jfif", ".jxl"
    };

    private JSObject describe(Uri uri, boolean persist) {
        ContentResolver cr = getContext().getContentResolver();
        if (persist && ContentResolver.SCHEME_CONTENT.equals(uri.getScheme())) {
            try {
                cr.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            } catch (SecurityException ignored) {
                // 某些提供方不支持持久授权；本次会话内仍可读取
            }
        }
        String name = null;
        long size = -1;
        if (ContentResolver.SCHEME_FILE.equals(uri.getScheme())) {
            File f = new File(uri.getPath());
            name = f.getName();
            size = f.length();
        } else {
            try (Cursor c = cr.query(uri, new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE }, null, null, null)) {
                if (c != null && c.moveToFirst()) {
                    int ni = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                    int si = c.getColumnIndex(OpenableColumns.SIZE);
                    if (ni >= 0) name = c.getString(ni);
                    if (si >= 0 && !c.isNull(si)) size = c.getLong(si);
                }
            } catch (Exception ignored) {}
        }
        if (name == null) name = uri.getLastPathSegment() != null ? uri.getLastPathSegment() : "book";
        JSObject o = new JSObject();
        o.put("uri", uri.toString());
        o.put("name", name);
        o.put("size", size);
        return o;
    }

    private boolean hasPersistedPermission(Uri uri) {
        for (android.content.UriPermission p : getContext().getContentResolver().getPersistedUriPermissions()) {
            if (p.getUri().equals(uri) && p.isReadPermission()) return true;
        }
        return false;
    }

    // ───────────────────────── 随机读 ─────────────────────────
    @PluginMethod
    public void open(PluginCall call) {
        String uriStr = call.getString("uri");
        if (uriStr == null) {
            call.reject("uri required");
            return;
        }
        try {
            ParcelFileDescriptor pfd = getContext().getContentResolver().openFileDescriptor(Uri.parse(uriStr), "r");
            if (pfd == null) throw new IOException("cannot open");
            int h = FileHandles.put(pfd);
            JSObject ret = new JSObject();
            ret.put("handle", h);
            ret.put("size", FileHandles.size(h));
            call.resolve(ret);
        } catch (SecurityException e) {
            call.reject("没有访问权限，请重新导入该文件", "EPERM", e);
        } catch (Exception e) {
            call.reject("无法打开文件：" + e.getMessage(), "EIO", e);
        }
    }

    @PluginMethod
    public void read(PluginCall call) {
        Integer h = call.getInt("handle");
        Double off = call.getDouble("offset");
        Integer len = call.getInt("length");
        if (h == null || off == null || len == null) {
            call.reject("bad args");
            return;
        }
        try {
            byte[] data = FileHandles.read(h, off.longValue(), Math.min(len, 16 * 1024 * 1024));
            JSObject ret = new JSObject();
            ret.put("data", Base64.encodeToString(data, Base64.NO_WRAP));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage(), "EIO", e);
        }
    }

    @PluginMethod
    public void close(PluginCall call) {
        Integer h = call.getInt("handle");
        if (h != null) FileHandles.close(h);
        call.resolve();
    }

    @PluginMethod
    public void exists(PluginCall call) {
        String uriStr = call.getString("uri");
        boolean ok = false;
        if (uriStr != null) {
            try (ParcelFileDescriptor pfd = getContext().getContentResolver().openFileDescriptor(Uri.parse(uriStr), "r")) {
                ok = pfd != null;
            } catch (Exception ignored) {}
        }
        JSObject ret = new JSObject();
        ret.put("exists", ok);
        call.resolve(ret);
    }

    /** 从书架移除：释放持久授权；若为复制进来的私有文件则删除 */
    @PluginMethod
    public void release(PluginCall call) {
        String uriStr = call.getString("uri");
        if (uriStr != null) {
            Uri uri = Uri.parse(uriStr);
            if (ContentResolver.SCHEME_FILE.equals(uri.getScheme())) {
                File f = new File(uri.getPath());
                if (f.getAbsolutePath().startsWith(booksDir().getAbsolutePath())) f.delete();
            } else {
                try {
                    getContext().getContentResolver().releasePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
                } catch (Exception ignored) {}
            }
        }
        call.resolve();
    }

    /** 阅读器打开/关闭时开关音量键翻页 */
    @PluginMethod
    public void setVolumeKeys(PluginCall call) {
        volumeKeys = Boolean.TRUE.equals(call.getBoolean("on", false));
        call.resolve();
    }

    /** 阅读亮度：-1 跟随系统，否则 0.05~1；退出阅读器时传 -1 还原 */
    @PluginMethod
    public void setBrightness(PluginCall call) {
        Double v = call.getDouble("value");
        float b = (v == null || v < 0) ? WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
                : (float) Math.min(1, Math.max(0.05, v));
        Activity act = getActivity();
        if (act != null) {
            act.runOnUiThread(() -> {
                WindowManager.LayoutParams lp = act.getWindow().getAttributes();
                lp.screenBrightness = b;
                act.getWindow().setAttributes(lp);
            });
        }
        call.resolve();
    }

    @PluginMethod
    public void keepScreenOn(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        getActivity().runOnUiThread(() -> {
            if (on) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        });
        call.resolve();
    }

    // ───────────────────────── 外部打开（VIEW intent） ─────────────────────────
    @PluginMethod
    public void getLaunchFile(PluginCall call) {
        JSObject ret = new JSObject();
        if (pendingLaunch != null) {
            ret.put("file", pendingLaunch);
            pendingLaunch = null;
        }
        call.resolve(ret);
    }

    private File booksDir() {
        File d = new File(getContext().getFilesDir(), "books");
        if (!d.exists()) d.mkdirs();
        return d;
    }

    private void handleIntent(Intent intent, boolean live) {
        if (intent == null || intent == lastHandledIntent) return;
        if (!Intent.ACTION_VIEW.equals(intent.getAction()) && !Intent.ACTION_SEND.equals(intent.getAction())) return;
        Uri uri = intent.getData();
        if (uri == null && Intent.ACTION_SEND.equals(intent.getAction())) uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
        if (uri == null) return;
        lastHandledIntent = intent;
        final Uri target = uri;
        final boolean persistable = (intent.getFlags() & Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION) != 0;
        io.execute(() -> {
            JSObject ref = resolveExternal(target, persistable);
            if (ref == null) return;
            if (live && hasListeners("openFile")) notifyListeners("openFile", ref);
            else pendingLaunch = ref;
        });
    }

    /** 能持久授权 → 引用原文件；否则复制到私有目录（临时授权在进程结束后失效） */
    private JSObject resolveExternal(Uri uri, boolean persistable) {
        if (ContentResolver.SCHEME_FILE.equals(uri.getScheme())) return describe(uri, false);
        if (persistable) {
            JSObject d = describe(uri, true);
            if (hasPersistedPermission(uri)) return d;
        }
        JSObject d = describe(uri, false);
        String name = d.getString("name", "book");
        String safe = name.replaceAll("[\\\\/:*?\"<>|]", "_");
        File out = new File(booksDir(), UUID.randomUUID().toString().substring(0, 8) + "-" + safe);
        try (InputStream in = getContext().getContentResolver().openInputStream(uri); OutputStream os = new FileOutputStream(out)) {
            if (in == null) return null;
            byte[] buf = new byte[1 << 16];
            int n;
            while ((n = in.read(buf)) > 0) os.write(buf, 0, n);
        } catch (Exception e) {
            out.delete();
            return null;
        }
        JSObject o = new JSObject();
        o.put("uri", Uri.fromFile(out).toString());
        o.put("name", name);
        o.put("size", out.length());
        return o;
    }
}
