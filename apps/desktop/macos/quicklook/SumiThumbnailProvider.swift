// Sumi Viewer 的 macOS Quick Look 缩略图扩展。
//
// 只做一件事：把 MCOMIC 的封面（没有内联封面时回落第 1 页）交给 Finder。
// 解析交给 Rust 侧（packages/shell-ext，与 Windows Shell 扩展同一份代码），
// 这里只负责取字节 + 解码 + 等比缩放绘制。
import AppKit
import QuickLookThumbnailing

// Rust 导出（packages/shell-ext/src/ffi.rs）
@_silgen_name("mcomic_cover_bytes")
private func mcomic_cover_bytes(_ path: UnsafePointer<CChar>, _ outLen: UnsafeMutablePointer<Int>) -> UnsafeMutablePointer<UInt8>?
@_silgen_name("mcomic_free_bytes")
private func mcomic_free_bytes(_ ptr: UnsafeMutablePointer<UInt8>?, _ len: Int)

@objc(SumiThumbnailProvider)
final class SumiThumbnailProvider: QLThumbnailProvider {
    override func provideThumbnail(
        for request: QLFileThumbnailRequest,
        _ handler: @escaping (QLThumbnailReply?, Error?) -> Void
    ) {
        guard let image = coverImage(at: request.fileURL) else {
            handler(nil, Self.error("无法解析 MCOMIC 封面"))
            return
        }
        let size = request.maximumSize
        let box = CGSize(width: max(size.width, 1), height: max(size.height, 1))
        let scale = max(request.scale, 1)
        let reply = QLThumbnailReply(contextSize: box) { context -> Bool in
            // 系统给的是 scale 倍像素的上下文，但坐标系没有跟着放大：
            // 不乘 scale 的话画面只占左下角 (1/scale)²（踩过）。
            context.scaleBy(x: scale, y: scale)
            NSGraphicsContext.saveGraphicsState()
            NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: false)
            image.draw(in: Self.fitted(image.size, in: box), from: .zero, operation: .sourceOver, fraction: 1)
            NSGraphicsContext.restoreGraphicsState()
            return true
        }
        handler(reply, nil)
    }

    private func coverImage(at url: URL) -> NSImage? {
        var length = 0
        let data: Data? = url.path.withCString { cPath in
            guard let raw = mcomic_cover_bytes(cPath, &length), length > 0 else { return nil }
            defer { mcomic_free_bytes(raw, length) }
            return Data(bytes: raw, count: length)
        }
        guard let bytes = data else { return nil }
        // 页/封面是 WebP（或 PNG/JPEG），系统 ImageIO 直接能解
        guard let image = NSImage(data: bytes), image.size.width > 0, image.size.height > 0 else { return nil }
        return image
    }

    /// 等比缩放到 box 内并居中
    private static func fitted(_ src: CGSize, in box: CGSize) -> CGRect {
        guard src.width > 0, src.height > 0 else { return CGRect(origin: .zero, size: box) }
        let k = min(box.width / src.width, box.height / src.height)
        let w = src.width * k
        let h = src.height * k
        return CGRect(x: (box.width - w) / 2, y: (box.height - h) / 2, width: w, height: h)
    }

    private static func error(_ message: String) -> NSError {
        NSError(
            domain: "com.sumi.viewer.thumbnails",
            code: 1,
            userInfo: [NSLocalizedDescriptionKey: message]
        )
    }
}
