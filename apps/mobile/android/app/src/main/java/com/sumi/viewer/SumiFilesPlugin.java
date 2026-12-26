package com.sumi.viewer;

import android.app.Activity;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Intent;
import android.net.Uri;
import android.database.Cursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.view.WindowManager;

import androidx.activity.result.ActivityResult;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.PermissionState;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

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
@CapacitorPlugin(
        name = "SumiFiles",
        permissions = {
            @Permission(
                alias = "localNetwork",
                strings = { "android.permission.ACCESS_LOCAL_NETWORK" }
            )
        }
)
public class SumiFilesPlugin extends Plugin {
    /**
     * 开着手势密码时置位：MainActivity 在 onPause 给窗口加 FLAG_SECURE，
     * 系统在任务管理器里就截不到内容（只显示空白卡片）。
     * 用静态字段是因为 onPause 拿不到 WebView 的状态，必须提前同步过来。
     */
    private static volatile boolean privacyLock = false;

    public static boolean privacyLockEnabled() {
        return privacyLock;
    }

    /** 由 Web 侧在手势密码开启/关闭时同步 */
    @PluginMethod
    public void setPrivacyLock(PluginCall call) {
        privacyLock = Boolean.TRUE.equals(call.getBoolean("on", false));
        // 立刻应用到当前窗口，不用等下一次 onResume
        if (getActivity() instanceof MainActivity) {
            ((MainActivity) getActivity()).applyRecentsPolicy(privacyLock);
        }
        JSObject ret = new JSObject();
        ret.put("on", privacyLock);
        call.resolve(ret);
    }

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

    /** 这些扩展名当漫画处理（Smb.findBook 也要用，故包内可见） */
    static boolean isBookName(String name) {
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


    /**
     * Android 17（API 37）起访问局域网需要运行时权限 ACCESS_LOCAL_NETWORK：
     * 没有授权时系统直接把发往 192.168.x.x 的连接丢包，jcifs 只会报
     * "Failed to connect"（等 15 秒超时），看起来像服务器坏了。
     * 老系统没有这个权限，直接放行。
     */
    private boolean ensureLocalNetwork(PluginCall call) {
        if (android.os.Build.VERSION.SDK_INT < 37) return true;
        if (getPermissionState("localNetwork") == PermissionState.GRANTED) return true;
        requestPermissionForAlias("localNetwork", call, "localNetworkResult");
        return false;
    }

    @PermissionCallback
    private void localNetworkResult(PluginCall call) {
        if (getPermissionState("localNetwork") != PermissionState.GRANTED) {
            call.reject("需要「本地网络」权限才能访问 SMB 服务器，请在系统设置里允许", "ELOCALNET");
            return;
        }
        // 权限回调在主线程上，网络请求不能在这儿做，丢回 io 线程池
        final String method = call.getMethodName();
        io.execute(() -> {
            switch (method) {
                case "smbList": smbList(call); break;
                case "smbOpen": smbOpen(call); break;
                case "smbStat": smbStat(call); break;
                case "smbDownload": smbDownload(call); break;
                case "smbDiscover": smbDiscover(call); break;
                case "smbAutoConfig": smbAutoConfig(call); break;
                default: call.reject("未知的 SMB 操作");
            }
        });
    }

    // ───────────────────────── SMB ─────────────────────────
    /** 列 SMB 目录：漫画浏览用，返回目录项 + 是否能连上 */
    @PluginMethod
    public void smbList(PluginCall call) {
        if (!ensureLocalNetwork(call)) return;
        String host = call.getString("host");
        String share = call.getString("share");
        if (host == null || host.isEmpty() || share == null || share.isEmpty()) {
            call.reject("需要主机与共享名");
            return;
        }
        int port = call.getInt("port", 445);
        String path = call.getString("path", "");
        String domain = call.getString("domain", "");
        String user = call.getString("user", "");
        String pass = call.getString("pass", "");
        try {
            java.util.List<Smb.Entry> entries = Smb.list(host, port, share, path, domain, user, pass);
            JSArray arr = new JSArray();
            for (Smb.Entry e : entries) {
                JSObject o = new JSObject();
                o.put("name", e.name);
                o.put("dir", e.dir);
                o.put("size", e.size);
                o.put("mtime", e.mtime);
                arr.put(o);
            }
            JSObject ret = new JSObject();
            ret.put("entries", arr);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(smbMessage(e), "ESMB", e);
        }
    }

    /** 打开 SMB 文件 → 句柄（随机读，与本地文件共用同一套 handle 与 /_sumi/read 快通道） */
    @PluginMethod
    public void smbOpen(PluginCall call) {
        if (!ensureLocalNetwork(call)) return;
        String host = call.getString("host");
        String share = call.getString("share");
        String path = call.getString("path");
        if (host == null || share == null || path == null) {
            call.reject("参数不全");
            return;
        }
        int port = call.getInt("port", 445);
        String domain = call.getString("domain", "");
        String user = call.getString("user", "");
        String pass = call.getString("pass", "");
        try {
            int h = Smb.open(host, port, share, path, domain, user, pass);
            JSObject ret = new JSObject();
            ret.put("handle", h);
            ret.put("size", FileHandles.size(h));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(smbMessage(e), "ESMB", e);
        }
    }

    /** 探测单个文件（导入前校验存在性与大小） */
    @PluginMethod
    public void smbStat(PluginCall call) {
        if (!ensureLocalNetwork(call)) return;
        String host = call.getString("host");
        String share = call.getString("share");
        String path = call.getString("path");
        if (host == null || share == null || path == null) {
            call.reject("参数不全");
            return;
        }
        try {
            long size = Smb.stat(host, call.getInt("port", 445), share, path,
                    call.getString("domain", ""), call.getString("user", ""), call.getString("pass", ""));
            JSObject ret = new JSObject();
            ret.put("exists", true);
            ret.put("size", size);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(smbMessage(e), "ESMB", e);
        }
    }

    /**
     * 把 SMB 上的文件拷贝进应用私有目录，返回 file:// URI。
     *
     * 导入走拷贝而不是存 smb:// 引用：拷完就是本地文件，断网能看，
     * 也不会因为服务器在盘里改了大小而打不开。同名同大小视为已拷过，直接复用。
     */
    @PluginMethod
    public void smbDownload(PluginCall call) {
        if (!ensureLocalNetwork(call)) return;
        String host = call.getString("host");
        String share = call.getString("share");
        String path = call.getString("path");
        String name = call.getString("name");
        if (host == null || share == null || path == null || name == null) {
            call.reject("参数不全");
            return;
        }
        int port = call.getInt("port", 445);
        String domain = call.getString("domain", "");
        String user = call.getString("user", "");
        String pass = call.getString("pass", "");
        // 只取文件名，别让 path 里的 .. 之类跑出目录
        String safe = name.replace('/', '_').replace('\\', '_');
        if (safe.isEmpty() || safe.startsWith(".")) {
            call.reject("文件名不可用：" + name);
            return;
        }
        File target = new File(booksDir(), safe);
        try {
            long size;
            if (target.exists() && target.length() > 0) {
                size = target.length();
            } else {
                size = Smb.copyTo(host, port, share, path, domain, user, pass, target);
            }
            JSObject ret = new JSObject();
            ret.put("uri", Uri.fromFile(target).toString());
            ret.put("name", safe);
            ret.put("size", size);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(smbMessage(e), "ESMB", e);
        }
    }

    /**
     * 应用私有目录里拷贝进来的书占多少。
     *
     * IndexedDB 的配额统计看不到这块（那是系统文件，不是浏览器存储），
     * 而从 SMB / 外部选择器拷进来的书都在这儿，得单独数。
     */
    @PluginMethod
    public void localUsage(PluginCall call) {
        long bytes = 0;
        int count = 0;
        File[] files = booksDir().listFiles();
        if (files != null) {
            for (File f : files) {
                if (f.isFile() && !f.getName().endsWith(".part")) {
                    bytes += f.length();
                    count++;
                }
            }
        }
        JSObject ret = new JSObject();
        ret.put("booksBytes", bytes);
        ret.put("booksCount", count);
        call.resolve(ret);
    }

    /**
     * 删掉应用目录里已经不在书架上的拷贝（换版本、导入失败、重复导入都会留下）。
     * keep 传书架里在用的 file:// URI。
     */
    @PluginMethod
    public void pruneCopies(PluginCall call) {
        JSArray keepUris = call.getArray("keep");
        java.util.Set<String> keep = new java.util.HashSet<>();
        if (keepUris != null) {
            try {
                for (int i = 0; i < keepUris.length(); i++) {
                    String u = keepUris.getString(i);
                    if (u == null) continue;
                    keep.add(new File(Uri.parse(u).getPath()).getAbsolutePath());
                }
            } catch (Exception ignored) {
            }
        }
        long bytes = 0;
        int count = 0;
        File[] files = booksDir().listFiles();
        if (files != null) {
            for (File f : files) {
                if (!f.isFile()) continue;
                if (f.getName().endsWith(".part") || !keep.contains(f.getAbsolutePath())) {
                    long len = f.length();
                    if (f.delete()) {
                        bytes += len;
                        count++;
                    }
                }
            }
        }
        JSObject ret = new JSObject();
        ret.put("bytes", bytes);
        ret.put("count", count);
        call.resolve(ret);
    }

    /**
     * 触感反馈（长按、删除等）。
     *
     * 走原生 Vibrator 而不是 navigator.vibrate：后者依赖 WebView 的震动通道，
     * 权限缺失或机型定制时会静默失败；这里用系统预置的 CLICK 效果，比裸震动更像"按到了"。
     */
    @PluginMethod
    public void haptic(PluginCall call) {
        String kind = call.getString("kind", "light");
        try {
            android.os.Vibrator v = null;
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.S) {
                android.os.VibratorManager vm = (android.os.VibratorManager) getContext().getSystemService(android.content.Context.VIBRATOR_MANAGER_SERVICE);
                if (vm != null) v = vm.getDefaultVibrator();
            } else {
                v = (android.os.Vibrator) getContext().getSystemService(android.content.Context.VIBRATOR_SERVICE);
            }
            if (v == null || !v.hasVibrator()) {
                call.resolve();
                return;
            }
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.Q) {
                int effect = "medium".equals(kind)
                        ? android.os.VibrationEffect.EFFECT_HEAVY_CLICK
                        : android.os.VibrationEffect.EFFECT_CLICK;
                v.vibrate(android.os.VibrationEffect.createPredefined(effect));
            } else {
                v.vibrate(android.os.VibrationEffect.createOneShot("medium".equals(kind) ? 24 : 12, android.os.VibrationEffect.DEFAULT_AMPLITUDE));
            }
        } catch (Exception e) {
            // 没权限或机型不支持：别让触感影响主流程
        }
        call.resolve();
    }

    /**
     * 系统当前是不是深色。WebView 的 prefers-color-scheme 在系统切换后会滞后
     * 甚至一直返回旧值，所以要一个权威回答去问 uiMode。
     */
    @PluginMethod
    public void systemTheme(PluginCall call) {
        int mode = getContext().getResources().getConfiguration().uiMode & android.content.res.Configuration.UI_MODE_NIGHT_MASK;
        JSObject ret = new JSObject();
        ret.put("dark", mode == android.content.res.Configuration.UI_MODE_NIGHT_YES);
        call.resolve(ret);
    }

    /** 局域网里自动找 SMB 服务器（mDNS + NetBIOS 广播） */
    @PluginMethod
    public void smbDiscover(PluginCall call) {
        if (!ensureLocalNetwork(call)) return;
        int timeout = call.getInt("timeoutMs", 3000);
        try {
            java.util.List<SmbDiscover.Found> found = SmbDiscover.discover(getContext(), timeout);
            JSArray arr = new JSArray();
            for (SmbDiscover.Found f : found) {
                JSObject o = new JSObject();
                o.put("name", f.name);
                o.put("host", f.host);
                o.put("port", f.port);
                o.put("source", f.source);
                arr.put(o);
            }
            JSObject ret = new JSObject();
            ret.put("servers", arr);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(smbMessage(e), "ESMB", e);
        }
    }

    /** 给好凭据后自动配好共享与目录：用户只需要记账号密码 */
    @PluginMethod
    public void smbAutoConfig(PluginCall call) {
        if (!ensureLocalNetwork(call)) return;
        String host = call.getString("host");
        if (host == null || host.isEmpty()) {
            call.reject("需要服务器地址");
            return;
        }
        int port = call.getInt("port", 445);
        String domain = call.getString("domain", "");
        String user = call.getString("user", "");
        String pass = call.getString("pass", "");
        try {
            Smb.Found f = Smb.autoConfig(host, port, domain, user, pass);
            JSObject ret = new JSObject();
            ret.put("share", f.share);
            ret.put("path", f.path);
            ret.put("name", f.name);
            ret.put("size", f.size);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(smbMessage(e), "ESMB", e);
        }
    }

    /** 把常见 SMB 异常翻成能看懂的话 */
    private static String smbMessage(Exception e) {
        String m = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
        String lower = m.toLowerCase();
        if (lower.contains("logon failure") || lower.contains("access denied") || lower.contains("status_logon"))
            return "用户名或密码不对";
        if (lower.contains("signature validation"))
            return "无法和服务器协商加密方式（已尝试兼容模式），请检查服务器设置";
        if (lower.contains("unknown host") || lower.contains("no route") || lower.contains("timed out")
                || lower.contains("connection refused") || lower.contains("connect exception"))
            return "连不上服务器：" + m;
        if (lower.contains("status_object_name_not_found") || lower.contains("not exist"))
            return "路径不存在：" + m;
        return "SMB 错误：" + m;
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

    /**
     * 分享 / 导出时拿到"对方能读"的 URI：
     *   file://…（拷贝进私有目录的书）→ FileProvider 的 content://
     *   content://…（系统选择器选的）  → 原样用，配合 FLAG_GRANT_READ_URI_PERMISSION
     */
    private Uri shareableUri(String raw) {
        Uri uri = Uri.parse(raw);
        if (ContentResolver.SCHEME_FILE.equals(uri.getScheme())) {
            return FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", new File(uri.getPath()));
        }
        return uri;
    }

    private static String mimeOf(String name) {
        String n = name == null ? "" : name.toLowerCase();
        if (n.endsWith(".mcomic")) return "application/x-mcomic";
        if (n.endsWith(".pdf")) return "application/pdf";
        if (n.endsWith(".cbz") || n.endsWith(".zip")) return "application/vnd.comicbook+zip";
        if (n.endsWith(".png")) return "image/png";
        if (n.endsWith(".jpg") || n.endsWith(".jpeg")) return "image/jpeg";
        if (n.endsWith(".webp")) return "image/webp";
        if (n.endsWith(".gif")) return "image/gif";
        if (n.endsWith(".avif")) return "image/avif";
        return "application/octet-stream";
    }

    /** 分享出去：调系统分享面板，接收方拿到的是只读授权 */
    @PluginMethod
    public void share(PluginCall call) {
        String raw = call.getString("uri");
        String name = call.getString("name", "book");
        if (raw == null) {
            call.reject("缺少 uri");
            return;
        }
        Activity act = getActivity();
        if (act == null) {
            call.reject("没有界面");
            return;
        }
        try {
            Uri uri = shareableUri(raw);
            String mime = call.getString("mime", mimeOf(name));
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType(mime);
            send.putExtra(Intent.EXTRA_STREAM, uri);
            send.putExtra(Intent.EXTRA_TITLE, name);
            send.setClipData(ClipData.newRawUri(name, uri));
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            act.startActivity(Intent.createChooser(send, name));
            call.resolve();
        } catch (Exception e) {
            call.reject("分享失败：" + e.getMessage());
        }
    }

    /** 导出到文件夹：系统"保存到"面板选目标，再把字节流写过去 */
    @PluginMethod
    public void exportTo(PluginCall call) {
        String raw = call.getString("uri");
        String name = call.getString("name", "book");
        if (raw == null) {
            call.reject("缺少 uri");
            return;
        }
        Intent create = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        create.addCategory(Intent.CATEGORY_OPENABLE);
        create.setType(call.getString("mime", mimeOf(name)));
        create.putExtra(Intent.EXTRA_TITLE, name);
        startActivityForResult(call, create, "exportResult");
    }

    @ActivityCallback
    private void exportResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null || data.getData() == null) {
            JSObject ret = new JSObject();
            ret.put("saved", false);
            call.resolve(ret);
            return;
        }
        final Uri target = data.getData();
        final String raw = call.getString("uri");
        io.execute(() -> {
            JSObject ret = new JSObject();
            try (InputStream in = openStream(raw); OutputStream out = getContext().getContentResolver().openOutputStream(target)) {
                if (in == null || out == null) throw new Exception("打不开文件");
                byte[] buf = new byte[1 << 16];
                long total = 0;
                int n;
                while ((n = in.read(buf)) > 0) {
                    out.write(buf, 0, n);
                    total += n;
                }
                out.flush();
                ret.put("saved", true);
                ret.put("bytes", total);
            } catch (Exception e) {
                ret.put("saved", false);
                ret.put("error", String.valueOf(e.getMessage()));
            }
            Activity act = getActivity();
            if (act != null) act.runOnUiThread(() -> call.resolve(ret));
        });
    }

    /** 统一的开流方式：私有文件走 FileInputStream，content:// 走 ContentResolver */
    private InputStream openStream(String raw) throws Exception {
        Uri uri = Uri.parse(raw);
        if (ContentResolver.SCHEME_FILE.equals(uri.getScheme())) {
            File f = new File(uri.getPath());
            if (f.getPath().startsWith(getContext().getFilesDir().getPath())) {
                return new java.io.FileInputStream(f);
            }
            // 私有目录以外的 file:// 不能直读，交给 ContentResolver 兜底
            return getContext().getContentResolver().openInputStream(uri);
        }
        return getContext().getContentResolver().openInputStream(uri);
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
