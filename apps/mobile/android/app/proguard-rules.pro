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
