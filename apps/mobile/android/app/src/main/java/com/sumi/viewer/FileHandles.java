package com.sumi.viewer;

import android.os.ParcelFileDescriptor;

import java.io.Closeable;
import java.io.FileInputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * 打开的书籍文件句柄表：插件与 WebView 拦截路由共享，支持多线程定位读取。
 *
 * 两种来源共用一套 handle：
 *   - 本地（SAF content:// 或应用私有文件）：FileChannel 定位读
 *   - SMB：SmbRandomAccessFile 定位读（随机访问直接映射成网络读，不落盘）
 * 这样阅读器、封面、CBZ/PDF 解析都走同一条路径，不需要知道文件在哪。
 */
public final class FileHandles {
    private static final ConcurrentHashMap<Integer, Source> HANDLES = new ConcurrentHashMap<>();
    private static final AtomicInteger NEXT = new AtomicInteger(1);

    /** 可定位读取的数据源 */
    public interface Source extends Closeable {
        long size();

        byte[] read(long offset, int length) throws IOException;
    }

    // ── 本地文件 ─────────────────────────────────────────────
    static final class LocalSource implements Source {
        private final ParcelFileDescriptor pfd;
        private final FileInputStream stream;
        private final FileChannel channel;
        private final long size;

        LocalSource(ParcelFileDescriptor pfd) throws IOException {
            this.pfd = pfd;
            this.stream = new FileInputStream(pfd.getFileDescriptor());
            this.channel = stream.getChannel();
            long s = pfd.getStatSize();
            this.size = s >= 0 ? s : channel.size();
        }

        @Override
        public long size() {
            return size;
        }

        /** FileChannel.read(buf, pos) 线程安全，不改变通道位置 */
        @Override
        public byte[] read(long offset, int length) throws IOException {
            if (offset >= size || length <= 0) return new byte[0];
            int len = (int) Math.min(length, size - offset);
            ByteBuffer buf = ByteBuffer.allocate(len);
            long pos = offset;
            while (buf.hasRemaining()) {
                int n = channel.read(buf, pos);
                if (n <= 0) break;
                pos += n;
            }
            if (buf.position() == len) return buf.array();
            byte[] out = new byte[buf.position()];
            System.arraycopy(buf.array(), 0, out, 0, out.length);
            return out;
        }

        @Override
        public void close() {
            try {
                channel.close();
            } catch (IOException ignored) {
            }
            try {
                pfd.close();
            } catch (IOException ignored) {
            }
        }
    }

    private FileHandles() {}

    public static int put(Source source) {
        int id = NEXT.getAndIncrement();
        HANDLES.put(id, source);
        return id;
    }

    public static int put(ParcelFileDescriptor pfd) throws IOException {
        return put(new LocalSource(pfd));
    }

    public static long size(int id) throws IOException {
        Source e = HANDLES.get(id);
        if (e == null) throw new IOException("bad handle " + id);
        return e.size();
    }

    public static byte[] read(int id, long offset, int length) throws IOException {
        Source e = HANDLES.get(id);
        if (e == null) throw new IOException("bad handle " + id);
        return e.read(offset, length);
    }

    public static void close(int id) {
        Source e = HANDLES.remove(id);
        if (e == null) return;
        try {
            e.close();
        } catch (Exception ignored) {
        }
    }
}
