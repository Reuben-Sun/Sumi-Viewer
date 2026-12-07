package com.sumi.viewer;

import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;

import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;

import java.io.ByteArrayInputStream;
import java.util.HashMap;
import java.util.Map;

/**
 * 二进制快速通道：GET /_sumi/read?h=&o=&l= 直接返回文件区间字节，
 * 避免插件桥接的 base64 编码开销（大页面图像翻页更快）。
 */
public class SumiWebViewClient extends BridgeWebViewClient {
    public SumiWebViewClient(Bridge bridge) {
        super(bridge);
    }

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        Uri u = request.getUrl();
        if ("/_sumi/read".equals(u.getPath()) && "localhost".equals(u.getHost())) {
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-store");
            headers.put("Access-Control-Allow-Origin", "*");
            try {
                int h = Integer.parseInt(u.getQueryParameter("h"));
                long o = Long.parseLong(u.getQueryParameter("o"));
                int l = Integer.parseInt(u.getQueryParameter("l"));
                byte[] data = FileHandles.read(h, o, l);
                return new WebResourceResponse("application/octet-stream", null, 200, "OK", headers, new ByteArrayInputStream(data));
            } catch (Exception e) {
                return new WebResourceResponse("text/plain", "utf-8", 500, "Error", headers, new ByteArrayInputStream(new byte[0]));
            }
        }
        return super.shouldInterceptRequest(view, request);
    }
}
