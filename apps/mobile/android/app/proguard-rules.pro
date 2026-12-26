# Sumi Viewer Android 的 R8/ProGuard 规则
#
# Capacitor 通过注解（@CapacitorPlugin / @PluginMethod）在运行时反射注册插件与桥接方法，
# 名字被改写或注解被剥离后 JS 侧会调不到原生方法，所以必须保留。

-keepattributes *Annotation*, Signature, InnerClasses, EnclosingMethod

-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keep public class * extends com.getcapacitor.Plugin { *; }
-keepclassmembers class * {
    @com.getcapacitor.PluginMethod <methods>;
}
-keepclassmembers class * {
    @com.getcapacitor.annotation.ActivityCallback <methods>;
}
-keepclassmembers class * {
    @com.getcapacitor.annotation.PermissionCallback <methods>;
}

# 本应用的原生插件与拦截路由（FileHandles 被 WebView 客户端直接引用，保险起见整体保留）
-keep class com.sumi.viewer.SumiFilesPlugin { *; }
-keep class com.sumi.viewer.FileHandles { *; }
-keep class com.sumi.viewer.SumiWebViewClient { *; }

# Capacitor 的 BridgeWebViewClient / WebView 回调走反射与 JS 接口
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

# 保留行号，便于线上崩溃定位
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

# SMB：jcifs-ng 的 NTLM 认证要 MD4，由 BouncyCastle 提供。BC 按类名字符串注册算法
# （如 org.bouncycastle.jcajce.provider.digest.MD4$Digest），R8 看不出这些类被用到会直接裁掉，
# 正式包里就报 "no such algorithm: MD4 for provider BC"。调试包不压缩，所以只有 release 出问题。
-keep class org.bouncycastle.** { *; }
-dontwarn org.bouncycastle.**
# jcifs-ng 自己也靠反射加载协议实现与配置项
-keep class jcifs.** { *; }
-dontwarn jcifs.**
-dontwarn javax.servlet.**
-dontwarn org.slf4j.**
