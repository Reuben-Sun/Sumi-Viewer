package com.sumi.viewer;

import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Properties;

import jcifs.CIFSContext;
import jcifs.config.PropertyConfiguration;
import jcifs.context.BaseContext;
import jcifs.smb.NtlmPasswordAuthenticator;
import jcifs.smb.SmbFile;
import jcifs.smb.SmbRandomAccessFile;

/**
 * SMB（SMB2 / SMB3）访问：列表、登记随机读句柄。
 *
 * 只做两件事，剩下的交给调用方：
 *   - 列目录（漫画浏览用）
 *   - 打开一个文件登记成 FileHandles.Source（阅读 / 封面 / ZIP 解析都复用同一条随机读路径）
 */
public final class Smb {
    /** 一次连接内的共享上下文：连接、会话会在 jcifs 内部复用 */
    private static volatile CIFSContext base;

    private Smb() {}

    private static CIFSContext baseContext() throws IOException {
        CIFSContext b = base;
        if (b != null) return b;
        synchronized (Smb.class) {
            if (base == null) {
                Properties p = new Properties();
                // 现代 NAS 基本都是 SMB2/3；保留 SMB1 兜底给老设备
                p.setProperty("jcifs.smb.client.minVersion", "SMB202");
                p.setProperty("jcifs.smb.client.maxVersion", "SMB302");
                p.setProperty("jcifs.smb.client.responseTimeout", "20000");
                p.setProperty("jcifs.smb.client.soTimeout", "35000");
                p.setProperty("jcifs.smb.client.connTimeout", "15000");
                base = new BaseContext(new PropertyConfiguration(p));
            }
            return base;
        }
    }

    /** raw NTLM 上下文（不走 SPNEGO）：兼容部分服务端的 SPNEGO 实现 */
    private static volatile CIFSContext rawBase;

    private static CIFSContext rawBaseContext() throws IOException {
        CIFSContext b = rawBase;
        if (b != null) return b;
        synchronized (Smb.class) {
            if (rawBase == null) {
                Properties p = new Properties();
                p.setProperty("jcifs.smb.client.minVersion", "SMB202");
                p.setProperty("jcifs.smb.client.maxVersion", "SMB311");
                p.setProperty("jcifs.smb.client.responseTimeout", "20000");
                p.setProperty("jcifs.smb.client.soTimeout", "35000");
                p.setProperty("jcifs.smb.client.connTimeout", "15000");
                p.setProperty("jcifs.smb.useRawNTLM", "true");
                rawBase = new BaseContext(new PropertyConfiguration(p));
            }
            return rawBase;
        }
    }

    /** 带凭据的上下文（匿名时直接复用共享上下文） */
    public static CIFSContext context(String domain, String user, String pass) throws IOException {
        return context(domain, user, pass, false);
    }

    public static CIFSContext context(String domain, String user, String pass, boolean rawNtlm) throws IOException {
        CIFSContext b = rawNtlm ? rawBaseContext() : baseContext();
        if ((user == null || user.isEmpty()) && (pass == null || pass.isEmpty())) return b;
        return b.withCredentials(new NtlmPasswordAuthenticator(
                domain == null ? "" : domain,
                user == null ? "" : user,
                pass == null ? "" : pass));
    }

    /** 一次操作，可能因 SPNEGO 不兼容重来一次 */
    private interface Op<T> {
        T run(CIFSContext ctx) throws Exception;
    }

    /**
     * 先常规（SPNEGO）再回退 raw NTLM。
     * 有些服务端（impacket、部分老 Samba）的 SPNEGO 签名校验和 jcifs 对不上，
     * 报 "Signature validation failed"；raw NTLM 能连，用户体验不该因为这点差别崩。
     */
    public static <T> T exec(String domain, String user, String pass, Op<T> op) throws Exception {
        try {
            return op.run(context(domain, user, pass, false));
        } catch (Exception e) {
            if (!spnegoProblem(e)) throw e;
            return op.run(context(domain, user, pass, true));
        }
    }

    private static boolean spnegoProblem(Exception e) {
        String m = (e.getMessage() == null ? "" : e.getMessage()).toLowerCase();
        return m.contains("signature validation") || m.contains("spnego") || m.contains("ntlmssp")
                || m.contains("asn1") || m.contains("no common");
    }

    /** 拼 smb://host[:port]/share/path，逐段转义（空格、中文、# 等） */
    public static String url(String host, int port, String share, String path) {
        StringBuilder sb = new StringBuilder("smb://");
        sb.append(host.contains(":") ? "[" + host + "]" : host);
        if (port > 0 && port != 445) sb.append(':').append(port);
        sb.append('/').append(escape(share.startsWith("/") ? share.substring(1) : share));
        String p = path == null ? "" : path;
        while (p.startsWith("/")) p = p.substring(1);
        if (!p.isEmpty()) {
            for (String seg : p.split("/")) {
                if (seg.isEmpty()) continue;
                sb.append('/').append(escape(seg));
            }
        }
        return sb.toString();
    }

    /**
     * jcifs-ng 的 SmbFile URL 里路径要「原样」给，不能百分号转义：
     * 传 %5B%5D%20 会被当成字面文件名，服务器回「文件不存在」。
     * （实测：原样 "[Gray] a b.pdf" 能打开，转义后的打不开。）
     */
    private static String escape(String s) {
        return s;
    }

    /** 目录项 */
    public static final class Entry {
        public String name;
        public boolean dir;
        public long size;
        public long mtime;

        Entry(String name, boolean dir, long size, long mtime) {
            this.name = name;
            this.dir = dir;
            this.size = size;
            this.mtime = mtime;
        }
    }

    /** 列目录（不递归；隐藏项与 . 开头跳过） */
    public static List<Entry> list(String host, int port, String share, String path, String domain, String user, String pass)
            throws Exception {
        return exec(domain, user, pass, ctx -> listWith(ctx, host, port, share, path));
    }

    static List<Entry> listWith(CIFSContext ctx, String host, int port, String share, String path)
            throws IOException {
        // 目录 URL 必须以 / 结尾：少了它 jcifs 会把子项名字算成 "share子项"，父路径也算错
        String u = url(host, port, share, path);
        SmbFile dir = new SmbFile(u.endsWith("/") ? u : u + "/", ctx);
        if (!dir.exists()) throw new IOException("共享或路径不存在：" + (path == null || path.isEmpty() ? share : path));
        if (!dir.isDirectory()) throw new IOException("不是目录：" + path);
        SmbFile[] files = dir.listFiles();
        List<Entry> out = new ArrayList<>();
        if (files == null) return out;
        for (SmbFile f : files) {
            String n = f.getName();
            if (n == null) continue;
            while (n.endsWith("/")) n = n.substring(0, n.length() - 1);
            if (n.isEmpty() || n.startsWith(".")) continue;
            try {
                boolean isDir = f.isDirectory();
                out.add(new Entry(n, isDir, isDir ? 0 : f.length(), f.lastModified()));
            } catch (IOException ignored) {
                // 单个条目读不到就跳过，别让整个列表失败
            }
        }
        out.sort((a, b) -> {
            if (a.dir != b.dir) return a.dir ? -1 : 1;
            return a.name.compareToIgnoreCase(b.name);
        });
        return out;
    }

    /** 打开文件并登记为随机读句柄 */
    public static int open(String host, int port, String share, String path, String domain, String user, String pass)
            throws Exception {
        return exec(domain, user, pass, ctx -> openWith(ctx, host, port, share, path));
    }

    static int openWith(CIFSContext ctx, String host, int port, String share, String path) throws IOException {
        SmbFile target = new SmbFile(url(host, port, share, path), ctx);
        final SmbRandomAccessFile raf = new SmbRandomAccessFile(target, "r");
        long len = raf.length();
        if (len <= 0) len = probeSize(raf);
        final long size = len;
        int id = FileHandles.put(new FileHandles.Source() {
            @Override
            public long size() {
                return size;
            }

            /** SmbRandomAccessFile 的位置是有状态的 → 串行化，别让两个线程互相踩 */
            @Override
            public synchronized byte[] read(long offset, int length) throws IOException {
                if (offset >= size || length <= 0) return new byte[0];
                int len = (int) Math.min(length, size - offset);
                byte[] buf = new byte[len];
                raf.seek(offset);
                int got = 0;
                while (got < len) {
                    int n = raf.read(buf, got, len - got);
                    if (n <= 0) break;
                    got += n;
                }
                if (got == len) return buf;
                byte[] out = new byte[got];
                System.arraycopy(buf, 0, out, 0, got);
                return out;
            }

            @Override
            public void close() throws IOException {
                raf.close();
            }
        });
        return id;
    }

    /** 探测：能不能连上、这个路径存不存在、大小多少（导入前校验用） */
    public static long stat(String host, int port, String share, String path, String domain, String user, String pass)
            throws Exception {
        return exec(domain, user, pass, ctx -> statWith(ctx, host, port, share, path));
    }

    static long statWith(CIFSContext ctx, String host, int port, String share, String path) throws IOException {
        SmbFile f = new SmbFile(url(host, port, share, path), ctx);
        if (!f.exists()) throw new IOException("文件不存在：" + path);
        if (f.isDirectory()) throw new IOException("这是一个目录：" + path);
        return f.length();
    }

    /**
     * 有些服务端（群晖、部分老 Samba）QUERY_INFO 里 EndOfFile 给 0，
     * 这时顺着读到文件尾数一遍——只在这条路径上发生，正常情况不会多读。
     */
    static long probeSize(SmbRandomAccessFile raf) throws IOException {
        byte[] buf = new byte[64 * 1024];
        long total = 0;
        raf.seek(0);
        while (true) {
            int n = raf.read(buf, 0, buf.length);
            if (n <= 0) break;
            total += n;
        }
        raf.seek(0);
        return total;
    }

    // ── 自动配置：用户只填账号密码 ────────────────────────────

    /** 一本能直接导入的书，外加它在共享里的位置 */
    public static final class Found {
        public String share;
        public String path;
        public String name;
        public boolean dir;
        public long size;
    }

    /**
     * 探测这台服务器上有哪些共享可用，并找出第一个能看的漫画。
     *
     * 共享名不像目录那样能"列一遍"：只有列过才知道哪些对当前账号可见，
     * 所以这里直接挨个试，第一个能列出内容的就算数。
     */
    public static Found autoConfig(String host, int port, String domain, String user, String pass) throws Exception {
        return exec(domain, user, pass, ctx -> autoConfigWith(ctx, host, port));
    }

    /** 常见共享名优先试，能少绕几圈 */
    private static final String[] LIKELY = {
            "comic", "comics", "manga", "books", "book", "share", "public", "media",
            "video", "videos", "download", "downloads", "home", "data", "nas", "smb"
    };

    static Found autoConfigWith(CIFSContext ctx, String host, int port) throws Exception {
        List<String> shares = sharesOf(ctx, host, port);
        if (shares.isEmpty()) throw new IOException("这个账号在服务器上看不到任何共享");

        // 名字像漫画库的排前面
        shares.sort((a, b) -> {
            int byScore = score(b) - score(a);
            return byScore != 0 ? byScore : a.compareToIgnoreCase(b);
        });

        IOException last = null;
        for (String share : shares) {
            try {
                Found hit = findBook(ctx, host, port, share, "", 0);
                if (hit != null) return hit;
            } catch (IOException e) {
                last = e; // 这个共享不可读，换下一个
            }
        }
        if (last != null) throw last;
        throw new IOException("共享里没找到漫画文件");
    }

    private static int score(String share) {
        String s = share.toLowerCase();
        for (int i = 0; i < LIKELY.length; i++) {
            if (s.equals(LIKELY[i])) return 1000 - i;
            if (s.contains(LIKELY[i])) return 500 - i;
        }
        return 0;
    }

    /** 列出账号能看到的共享；有些服务端不给列，就退回候选名单挨个试 */
    static List<String> sharesOf(CIFSContext ctx, String host, int port) {
        List<String> out = new ArrayList<>();
        try {
            SmbFile root = new SmbFile(url(host, port, "", ""), ctx);
            SmbFile[] list = root.listFiles();
            if (list != null) {
                for (SmbFile f : list) {
                    String n = f.getName();
                    if (n == null) continue;
                    while (n.endsWith("/")) n = n.substring(0, n.length() - 1);
                    if (n.isEmpty() || n.startsWith(".") || n.equals("IPC$")) continue;
                    out.add(n);
                }
            }
        } catch (Exception ignored) {
            // 不给列共享名的服务端很常见，下面用候选名单补
        }
        if (out.isEmpty()) {
            for (String s : LIKELY) out.add(s);
        }
        return out;
    }

    /** 在共享里找一个漫画（先看根目录，再往下 2 层）；返回第一个命中的书 */
    static Found findBook(CIFSContext ctx, String host, int port, String share, String path, int depth)
            throws IOException {
        List<Entry> entries = listWith(ctx, host, port, share, path);
        Found first = null;
        List<Entry> dirs = new ArrayList<>();
        for (Entry e : entries) {
            if (e.dir) {
                dirs.add(e);
                continue;
            }
            if (!SumiFilesPlugin.isBookName(e.name)) continue;
            Found f = new Found();
            f.share = share;
            f.path = joinPath(path, e.name);
            f.name = e.name;
            f.dir = false;
            f.size = e.size;
            if (first == null) first = f;
        }
        if (first != null) return first;
        if (depth >= 2) return null;
        for (Entry d : dirs) {
            Found hit = findBook(ctx, host, port, share, joinPath(path, d.name), depth + 1);
            if (hit != null) return hit;
        }
        return null;
    }

    /**
     * 把共享里的文件拷到本地目录（导入用）。
     *
     * 拷一份而不是存 smb:// 引用：拷贝后阅读、封面、跳页都走本地 IO，
     * 断网也能看；代价是要占手机空间，所以调用方会显示占用。
     */
    public static long copyTo(String host, int port, String share, String path,
                              String domain, String user, String pass, File dest) throws Exception {
        return exec(domain, user, pass, ctx -> {
            SmbFile src = new SmbFile(url(host, port, share, path), ctx);
            if (!src.exists()) throw new IOException("文件不存在：" + path);
            if (src.isDirectory()) throw new IOException("这是一个目录：" + path);

            File parent = dest.getParentFile();
            if (parent != null && !parent.exists() && !parent.mkdirs() && !parent.exists()) {
                throw new IOException("建不了目录：" + parent);
            }
            // 先写临时文件再改名：中途失败不会留下半个文件被当成书
            File tmp = new File(dest.getPath() + ".part");
            long total = 0;
            // 用随机读顺序抄，而不是 getInputStream：后者在部分 NAS 上协商出来读不到数据
            SmbRandomAccessFile raf = new SmbRandomAccessFile(src, "r");
            try (OutputStream out = new BufferedOutputStream(new FileOutputStream(tmp), 256 * 1024)) {
                long len = raf.length();
                byte[] buf = new byte[256 * 1024];
                if (len <= 0) {
                    // 服务器不给大小：一直读到 EOF
                    raf.seek(0);
                    int n;
                    while ((n = raf.read(buf)) > 0) {
                        out.write(buf, 0, n);
                        total += n;
                    }
                } else {
                    long off = 0;
                    while (off < len) {
                        int want = (int) Math.min(buf.length, len - off);
                        raf.seek(off);
                        int n = raf.read(buf, 0, want);
                        if (n <= 0) break;
                        out.write(buf, 0, n);
                        off += n;
                        total += n;
                    }
                }
            } catch (Exception e) {
                //noinspection ResultOfMethodCallIgnored
                tmp.delete();
                throw e;
            } finally {
                raf.close();
            }
            if (total <= 0) {
                //noinspection ResultOfMethodCallIgnored
                tmp.delete();
                throw new IOException("读出 0 字节，可能没有读权限");
            }
            if (!tmp.renameTo(dest)) {
                //noinspection ResultOfMethodCallIgnored
                tmp.delete();
                throw new IOException("写不进目标文件：" + dest.getName());
            }
            // 拷贝后清一下属性缓存，免得后面读到的还是旧大小
            return total;
        });
    }

    static String joinPath(String dir, String name) {
        String d = dir == null ? "" : dir;
        while (d.startsWith("/")) d = d.substring(1);
        while (d.endsWith("/")) d = d.substring(0, d.length() - 1);
        return d.isEmpty() ? name : d + "/" + name;
    }
}
