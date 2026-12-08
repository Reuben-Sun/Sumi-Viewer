## 下载

| 系统 | 文件 |
|---|---|
| macOS · Apple 芯片（M1 及以后） | `SumiViewer-{{VERSION}}-mac-arm64.dmg` |
| macOS · Intel | `SumiViewer-{{VERSION}}-mac-x64.dmg` |
| Windows · x64（绝大多数电脑） | `SumiViewer-Setup-{{VERSION}}-x64.exe` |
| Windows · ARM（如 Surface Pro X / 骁龙笔记本） | `SumiViewer-Setup-{{VERSION}}-arm64.exe` |
| Android 8.0+ | `SumiViewer-{{VERSION}}-android.apk`（如有） |

macOS 需要 13（Ventura）或更高版本。校验和见 `SHA256SUMS.txt`。

## 安装

**macOS**：打开 DMG，把 Sumi Viewer 拖进「应用程序」。安装包未经 Apple 公证，第一次打开需要在「应用程序」里**右键 → 打开**，再点「打开」；之后正常双击即可。仍被拦下时可在终端执行：

```bash
xattr -dr com.apple.quarantine "/Applications/Sumi Viewer.app"
```

**Windows**：运行安装程序。安装包未做代码签名，SmartScreen 可能提示「Windows 已保护你的电脑」，点**更多信息 → 仍要运行**。安装后资源管理器会显示 `.mcomic` 的封面缩略图（若未出现，重启资源管理器或重新登录）。

**Android**：下载 APK 后在手机上打开安装，系统会要求允许「安装未知应用」。
