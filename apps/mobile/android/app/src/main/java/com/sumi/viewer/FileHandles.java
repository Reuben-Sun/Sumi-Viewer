package com.sumi.viewer;

import android.os.ParcelFileDescriptor;

import java.io.FileInputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

/** 打开的书籍文件句柄表：插件与 WebView 拦截路由共享，支持多线程定位读取。 */
public final class FileHandles {
    private static final ConcurrentHashMap<Integer, Entry> HANDLES = new ConcurrentHashMap<>();
    private static final AtomicInteger NEXT = new AtomicInteger(1);

    static final class Entry {
        final ParcelFileDescriptor pfd;
        final FileInputStream stream;
        final FileChannel channel;
        final long size;

        Entry(ParcelFileDescriptor pfd) throws IOException {
            this.pfd = pfd;
            this.stream = new FileInputStream(pfd.getFileDescriptor());
            this.channel = stream.getChannel();
            long s = pfd.getStatSize();
            this.size = s >= 0 ? s : channel.size();
        }
    }

    private FileHandles() {}

    public static int put(ParcelFileDescriptor pfd) throws IOException {
        int id = NEXT.getAndIncrement();
        HANDLES.put(id, new Entry(pfd));
        return id;
    }

    public static long size(int id) throws IOException {
        Entry e = HANDLES.get(id);
        if (e == null) throw new IOException("bad handle " + id);
        return e.size;
    }

    /** 定位读取（FileChannel.read(buf, pos) 线程安全，不改变通道位置） */
    public static byte[] read(int id, long offset, int length) throws IOException {
        Entry e = HANDLES.get(id);
        if (e == null) throw new IOException("bad handle " + id);
        if (offset >= e.size || length <= 0) return new byte[0];
        int len = (int) Math.min(length, e.size - offset);
        ByteBuffer buf = ByteBuffer.allocate(len);
        long pos = offset;
        while (buf.hasRemaining()) {
            int n = e.channel.read(buf, pos);
            if (n <= 0) break;
            pos += n;
        }
        if (buf.position() == len) return buf.array();
        byte[] out = new byte[buf.position()];
        System.arraycopy(buf.array(), 0, out, 0, out.length);
        return out;
    }

    public static void close(int id) {
        Entry e = HANDLES.remove(id);
        if (e == null) return;
        try {
            e.channel.close();
        } catch (IOException ignored) {}
        try {
            e.pfd.close();
        } catch (IOException ignored) {}
    }
}
