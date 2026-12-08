package com.sumi.viewer;

import android.content.Context;
import android.net.wifi.WifiManager;
import android.util.Log;

import java.io.ByteArrayOutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/**
 * 局域网 SMB 服务器发现。
 *
 * 两条路一起走，谁先出结果都能用：
 *   1. mDNS（Bonjour/Avahi）找 `_smb._tcp` —— 群晖、威联通、TrueNAS、macOS 都广播
 *   2. NetBIOS 名字查询（UDP 137 广播）—— 老 Windows / Samba 不开 mDNS 时靠它
 *
 * 发现结果只给 主机 + 端口 + 名字；共享名和目录由 Smb.autoConfig 用凭据去探。
 */
public final class SmbDiscover {
    private static final String TAG = "SumiSmbDiscover";

    public static final class Found {
        public final String name;
        public final String host;
        public final int port;
        /** mdns / netbios */
        public final String source;

        Found(String name, String host, int port, String source) {
            this.name = name;
            this.host = host;
            this.port = port;
            this.source = source;
        }
    }

    private SmbDiscover() {}

    /** 同时跑 mDNS 与 NetBIOS，最多等 timeoutMs */
    public static List<Found> discover(Context ctx, int timeoutMs) {
        Map<String, Found> out = new LinkedHashMap<>();
        CountDownLatch done = new CountDownLatch(2);
        long deadline = System.currentTimeMillis() + Math.max(1000, timeoutMs);

        Thread mdns = new Thread(() -> {
            try {
                merge(out, mdns(ctx, deadline));
            } catch (Exception e) {
                Log.w(TAG, "mdns failed: " + e.getMessage());
            } finally {
                done.countDown();
            }
        }, "smb-mdns");
        Thread nb = new Thread(() -> {
            try {
                merge(out, netbios(deadline));
            } catch (Exception e) {
                Log.w(TAG, "netbios failed: " + e.getMessage());
            } finally {
                done.countDown();
            }
        }, "smb-nbns");

        mdns.start();
        nb.start();
        try {
            // 两条路都等到截止时间，再多给一点收尾时间：
            // 只等其中一条会让另一条的结果来不及合并进返回值。
            done.await(Math.max(1200, timeoutMs) + 500, TimeUnit.MILLISECONDS);
        } catch (InterruptedException ignored) {
            Thread.currentThread().interrupt();
        }
        synchronized (out) {
            return new ArrayList<>(out.values());
        }
    }

    private static void merge(Map<String, Found> out, List<Found> list) {
        synchronized (out) {
            for (Found f : list) out.putIfAbsent(f.host + ":" + f.port, f);
        }
    }

    // ── mDNS ─────────────────────────────────────────────────
    /**
     * 自己发 mDNS 查询（PTR `_smb._tcp.local`）再解析应答。
     *
     * 不用 android.net.nsd.NsdManager：它在不少国内 ROM 上收不到组播、或者
     * resolve 一直回调失败。手写一个 UDP 收发的解析器体积不大，行为可预期。
     */
    private static List<Found> mdns(Context ctx, long deadline) {
        List<Found> out = new ArrayList<>();
        WifiManager wifi = (WifiManager) ctx.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        WifiManager.MulticastLock lock = wifi == null ? null : wifi.createMulticastLock("sumi-smb");
        if (lock != null) {
            lock.setReferenceCounted(false);
            lock.acquire();
        }
        java.net.MulticastSocket socket = null;
        try {
            InetAddress group = InetAddress.getByName("224.0.0.251");
            // 应答固定发到组播组:5353，所以必须绑在 5353 上并加入组，否则一个包都收不到。
            // 5353 可能被系统 mdnsd 占着，靠 SO_REUSEADDR 共享；实在绑不上就退到
            // "临时端口 + QU 位（请求单播应答）"。
            boolean shared = true;
            try {
                socket = new java.net.MulticastSocket(null);
                socket.setReuseAddress(true);
                socket.bind(new java.net.InetSocketAddress(5353));
                socket.joinGroup(group);
            } catch (Exception bindFail) {
                Log.w(TAG, "mdns bind 5353 failed, using unicast query: " + bindFail.getMessage());
                shared = false;
                if (socket != null) socket.close();
                socket = new java.net.MulticastSocket();
                socket.setReuseAddress(true);
            }
            socket.setTimeToLive(255);
            socket.setSoTimeout(400);
            byte[] query = buildQuery(!shared);
            socket.send(new DatagramPacket(query, query.length, group, 5353));

            // name → (host, port)，PTR/SRV/A 可能分散在不同包里，先攒着
            Map<String, String[]> srv = new LinkedHashMap<>();   // instance → {target, port}
            Map<String, String> hosts = new LinkedHashMap<>();   // hostname → ip
            List<String> instances = new ArrayList<>();

            byte[] buf = new byte[9000];
            boolean resent = false;
            while (System.currentTimeMillis() < deadline) {
                DatagramPacket resp = new DatagramPacket(buf, buf.length);
                try {
                    socket.receive(resp);
                } catch (Exception timeout) {
                    if (!resent && System.currentTimeMillis() < deadline - 200) {
                        try {
                            socket.send(new DatagramPacket(query, query.length, group, 5353));
                        } catch (Exception ignored) {
                        }
                        resent = true;
                    }
                    continue;
                }
                parseMdns(resp.getData(), resp.getLength(), instances, srv, hosts);
            }

            Log.d(TAG, "mdns: " + instances.size() + " instance(s)");
            for (String inst : instances) {
                // SRV/A 的键统一小写（DNS 名字大小写不敏感），查的时候也要转
                String[] sr = srv.get(inst.toLowerCase());
                if (sr == null) continue;
                String ip = hosts.get(sr[0].toLowerCase());
                if (ip == null) continue;
                out.add(new Found(instanceLabel(inst), ip, Integer.parseInt(sr[1]), "mdns"));
            }
        } catch (Exception e) {
            Log.w(TAG, "mdns: " + e.getMessage());
        } finally {
            if (socket != null) socket.close();
            if (lock != null && lock.isHeld()) lock.release();
        }
        synchronized (out) {
            return new ArrayList<>(out);
        }
    }

    /** "MyNAS._smb._tcp.local" → "MyNAS" */
    private static String instanceLabel(String instance) {
        int dot = instance.indexOf('.');
        return dot > 0 ? instance.substring(0, dot) : instance;
    }

    /** unicastResponse=true 时置 QU 位，让应答方单播回我们（用在绑不到 5353 的场合） */
    private static byte[] buildQuery(boolean unicastResponse) {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        b.write(0);
        b.write(0); // id
        b.write(0);
        b.write(0); // flags: 标准查询
        b.write(0);
        b.write(1); // qdcount
        for (int i = 0; i < 6; i++) b.write(0); // an/ns/ar = 0
        for (String label : new String[] { "_smb", "_tcp", "local" }) {
            b.write(label.length());
            for (int i = 0; i < label.length(); i++) b.write(label.charAt(i));
        }
        b.write(0);
        b.write(0);
        b.write(12); // PTR
        b.write(unicastResponse ? 0x80 : 0);
        b.write(1); // IN（高位置 1 = QU）
        return b.toByteArray();
    }

    /** 只取我们需要的三种记录；名字压缩指针也认 */
    private static void parseMdns(byte[] d, int len, List<String> instances,
                                  Map<String, String[]> srv, Map<String, String> hosts) {
        try {
            if (len < 12) return;
            int qd = u16(d, 4);
            int an = u16(d, 6) + u16(d, 8) + u16(d, 10);
            int p = 12;
            for (int i = 0; i < qd; i++) {
                p = skipName(d, p, len);
                p += 4;
            }
            for (int i = 0; i < an && p > 0 && p + 10 <= len; i++) {
                StringBuilder sb = new StringBuilder();
                p = readName(d, p, len, sb);
                if (p < 0 || p + 10 > len) return;
                int type = u16(d, p);
                int rdlen = u16(d, p + 8);
                int rdata = p + 10;
                if (rdata + rdlen > len) return;
                String owner = sb.toString().toLowerCase();

                if (type == 12) { // PTR
                    StringBuilder target = new StringBuilder();
                    readName(d, rdata, len, target);
                    String t = target.toString();
                    if (!instances.contains(t)) instances.add(t);
                } else if (type == 33 && rdlen >= 7) { // SRV
                    int port = u16(d, rdata + 4);
                    StringBuilder target = new StringBuilder();
                    readName(d, rdata + 6, len, target);
                    srv.put(owner, new String[] { target.toString().toLowerCase(), String.valueOf(port) });
                } else if (type == 1 && rdlen == 4) { // A
                    String ip = (d[rdata] & 0xFF) + "." + (d[rdata + 1] & 0xFF) + "."
                            + (d[rdata + 2] & 0xFF) + "." + (d[rdata + 3] & 0xFF);
                    hosts.put(owner, ip);
                } else if (type == 28 && rdlen == 16) { // AAAA
                    try {
                        byte[] raw = new byte[16];
                        System.arraycopy(d, rdata, raw, 0, 16);
                        hosts.put(owner, InetAddress.getByAddress(raw).getHostAddress());
                    } catch (Exception ignored) {
                    }
                }
                p = rdata + rdlen;
            }
        } catch (Exception e) {
            Log.w(TAG, "mdns parse: " + e.getMessage());
        }
    }

    private static int u16(byte[] d, int i) {
        return ((d[i] & 0xFF) << 8) | (d[i + 1] & 0xFF);
    }

    private static int skipName(byte[] d, int p, int len) {
        while (p < len) {
            int l = d[p] & 0xFF;
            if (l == 0) return p + 1;
            if ((l & 0xC0) == 0xC0) return p + 2; // 压缩指针，两字节
            p += 1 + l;
        }
        return -1;
    }

    /** 读名字，处理 0xC0 压缩指针；返回下一个记录的位置 */
    private static int readName(byte[] d, int p, int len, StringBuilder out) {
        boolean jumped = false;
        int next = p;
        int guard = 0;
        while (p >= 0 && p < len && guard++ < 128) {
            int l = d[p] & 0xFF;
            if (l == 0) {
                if (!jumped) next = p + 1;
                return next;
            }
            if ((l & 0xC0) == 0xC0) {
                if (p + 1 >= len) return -1;
                int ptr = ((l & 0x3F) << 8) | (d[p + 1] & 0xFF);
                if (!jumped) next = p + 2;
                jumped = true;
                p = ptr;
                continue;
            }
            if (p + 1 + l > len) return -1;
            if (out.length() > 0) out.append('.');
            for (int i = 0; i < l; i++) out.append((char) (d[p + 1 + i] & 0xFF));
            p += 1 + l;
        }
        return jumped ? next : -1;
    }

    // ── NetBIOS ──────────────────────────────────────────────
    /** NBSTAT 查询（通配名 *），响应里带对方 NetBIOS 名；IP 取 UDP 源地址 */
    private static List<Found> netbios(long deadline) {
        List<Found> out = new ArrayList<>();
        DatagramSocket socket = null;
        try {
            socket = new DatagramSocket();
            socket.setBroadcast(true);
            socket.setSoTimeout(600);

            // 事务 ID 随机，flags=0x0110 (递归期望+广播), QDCOUNT=1
            byte[] query = new byte[] {
                    0x00, 0x01, // id
                    0x01, 0x10, // flags
                    0x00, 0x01, // qdcount
                    0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
                    0x20, // 名字长度 32
                    'C', 'K', 'A', 'A', 'A', 'A', 'A', 'A', 'A', 'A', 'A', 'A', 'A', 'A', 'A',
                    'A', 'A', 'A', 'A', 'A', 'A', 'A', 'A', 'A', 'A', 'A', 'A', 'A', 'A', 'A',
                    'A', 'A',
                    0x00, // 名结束
                    0x00, 0x21, // NBSTAT
                    0x00, 0x01 // IN
            };

            InetAddress bcast = InetAddress.getByName("255.255.255.255");
            socket.send(new DatagramPacket(query, query.length, bcast, 137));

            byte[] buf = new byte[2048];
            while (System.currentTimeMillis() < deadline) {
                DatagramPacket resp = new DatagramPacket(buf, buf.length);
                try {
                    socket.receive(resp);
                } catch (Exception timeout) {
                    // 一轮超时就再发一次广播，直到截止时间
                    if (System.currentTimeMillis() < deadline) {
                        try {
                            socket.send(new DatagramPacket(query, query.length, bcast, 137));
                        } catch (Exception ignored) {
                        }
                        continue;
                    }
                    break;
                }
                String host = resp.getAddress().getHostAddress();
                String name = parseNbstatName(resp.getData(), resp.getLength());
                if (name != null && !name.isEmpty()) {
                    synchronized (out) {
                        out.add(new Found(name, host, 445, "netbios"));
                    }
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "netbios: " + e.getMessage());
        } finally {
            if (socket != null) socket.close();
        }
        synchronized (out) {
            return new ArrayList<>(out);
        }
    }

    /** 从 NBSTAT 响应里取第一个名字（大写 ASCII，空格补位） */
    private static String parseNbstatName(byte[] d, int len) {
        try {
            if (len < 57) return null;
            int numNames = d[56] & 0xFF;
            if (numNames <= 0 || len < 57 + numNames * 18) return null;
            ByteArrayOutputStream sb = new ByteArrayOutputStream();
            for (int i = 0; i < 15; i++) {
                int c = d[57 + i] & 0xFF;
                if (c == 0x20 || c == 0) break;
                sb.write(c);
            }
            return sb.toString("US-ASCII").trim();
        } catch (Exception e) {
            return null;
        }
    }
}
