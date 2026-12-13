package com.zhixuedali.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.content.res.Configuration;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.text.InputType;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * 整个应用就是一个 WebView：
 * - 默认打开线上的智学达理服务器，登录、小理老师、班级这些需要后端的功能就能用；
 * - 连不上时可以选「离线使用」，打开打包在安装包里的网页（首页、实验、模型、目录）；
 * - 设置里也可以换成别的服务器地址。
 */
public class MainActivity extends Activity {

    private static final String ASSET_HOST = "appassets.androidplatform.net";
    private static final String HOME = "https://" + ASSET_HOST + "/";
    private static final String DEFAULT_SERVER = "https://tokennext.top/dali";
    private static final String PREFS = "zhixuedali";
    private static final String KEY_SERVER = "server";
    private static final int REQ_FILE = 1001;
    private static final int REQ_SHOT = 1002;

    private static final String ERROR_PAGE =
        "<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\">"
        + "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
        + "<title>连不上服务器</title><style>"
        + "body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f1eee6;color:#15141a;"
        + "font-family:'Noto Sans SC','PingFang SC','Microsoft YaHei',sans-serif;}"
        + ".box{width:min(84vw,420px);padding:26px 22px;border:2px solid #15141a;border-radius:6px;background:#fffdf8;"
        + "box-shadow:4px 4px 0 #15141a;text-align:center;box-sizing:border-box;}"
        + "h1{margin:0 0 12px;font-size:22px}p{margin:0 0 18px;line-height:1.7;color:#3a3843;font-size:16px}"
        + "button{display:block;width:100%;margin-top:12px;padding:13px;border:2px solid #15141a;border-radius:4px;"
        + "background:#ffd43b;font-size:16px;font-weight:700;}"
        + "button.ghost{background:#fffdf8}"
        + "</style></head><body><div class=\"box\"><h1>连不上服务器</h1>"
        + "<p>网络没连上，或者服务器暂时打不开。</p>"
        + "<button onclick=\"ZxNative.retry()\">重试</button>"
        + "<button class=\"ghost\" onclick=\"ZxNative.openSettings()\">改服务器地址</button>"
        + "<button class=\"ghost\" onclick=\"ZxNative.useOffline()\">先离线使用</button>"
        + "</div></body></html>";

    private WebView web;
    private SharedPreferences prefs;
    private ValueCallback<Uri[]> pendingFile;
    private Uri pendingShot; // 拍照前先建好的照片文件

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);

        web = new WebView(this);
        web.setBackgroundColor(0xFFF1EEE6);
        setContentView(web);

        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setTextZoom(100);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);
        if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true);

        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Chrome());
        web.addJavascriptInterface(new Bridge(), "ZxNative");

        if (savedInstanceState == null) web.loadUrl(startUrl());
        else web.restoreState(savedInstanceState);
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        web.saveState(outState);
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    /** 现在要连的服务器：调试地址优先，其次是用户填的，最后是默认的线上地址；选了「离线使用」就是空的。 */
    private String serverUrl() {
        String dev = BuildConfig.DEV_URL == null ? "" : BuildConfig.DEV_URL.trim();
        if (!dev.isEmpty()) return dev;
        return prefs.getString(KEY_SERVER, DEFAULT_SERVER);
    }

    private String startUrl() {
        String server = serverUrl();
        return server.isEmpty() ? HOME : server;
    }

    private static String hostOf(String url) {
        if (url == null || url.isEmpty()) return "";
        String host = Uri.parse(url).getHost();
        return host == null ? "" : host;
    }

    private boolean isOurHost(String host) {
        if (host == null || host.isEmpty()) return false;
        return ASSET_HOST.equals(host)
            || host.equals(hostOf(serverUrl()));
    }

    private void openExternally(Uri uri) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri));
        } catch (Exception ignored) {
            // 手机上没有能打开这个链接的应用时，什么都不做。
        }
    }

    // ---------- 网页资源：安装包里的离线版本 ----------

    private WebResourceResponse serveAsset(String path) {
        if (path == null || path.isEmpty() || "/".equals(path)) path = "/index.html";
        if ("/api".equals(path) || path.startsWith("/api/")) return offlineApi();

        String rel = path.startsWith("/") ? path.substring(1) : path;
        if (rel.contains("..")) return notFound();
        try {
            InputStream in = getAssets().open(rel);
            return response(mimeOf(rel), in);
        } catch (IOException missing) {
            // 没有扩展名的是站内路由（/lab/phscale 之类），交给 index.html。
            if (rel.indexOf('.') >= 0) return notFound();
            try {
                return response("text/html", getAssets().open("index.html"));
            } catch (IOException broken) {
                return notFound();
            }
        }
    }

    private static WebResourceResponse response(String mime, InputStream in) {
        String encoding = mime.startsWith("text/") || mime.equals("application/json") || mime.equals("image/svg+xml")
            ? "utf-8" : null;
        return new WebResourceResponse(mime, encoding, in);
    }

    private static WebResourceResponse notFound() {
        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "no-store");
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", headers,
            new ByteArrayInputStream(new byte[0]));
    }

    private static WebResourceResponse offlineApi() {
        String body = "{\"error\":\"手机端连不上服务器。请检查网络后重试，或在右上角的服务器按钮里改地址。\"}";
        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "no-store");
        return new WebResourceResponse("application/json", "utf-8", 503, "Service Unavailable", headers,
            new ByteArrayInputStream(body.getBytes(StandardCharsets.UTF_8)));
    }

    private static String mimeOf(String path) {
        String p = path.toLowerCase();
        if (p.endsWith(".html")) return "text/html";
        if (p.endsWith(".js") || p.endsWith(".mjs")) return "text/javascript";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".json") || p.endsWith(".webmanifest")) return "application/json";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".jpg") || p.endsWith(".jpeg")) return "image/jpeg";
        if (p.endsWith(".webp")) return "image/webp";
        if (p.endsWith(".ico")) return "image/x-icon";
        if (p.endsWith(".woff2")) return "font/woff2";
        if (p.endsWith(".woff")) return "font/woff";
        if (p.endsWith(".ttf")) return "font/ttf";
        if (p.endsWith(".wasm")) return "application/wasm";
        return "application/octet-stream";
    }

    private void showError() {
        web.loadDataWithBaseURL(HOME, ERROR_PAGE, "text/html", "utf-8", null);
    }

    // ---------- 服务器地址 ----------

    private static String normalize(String raw) {
        String s = raw == null ? "" : raw.trim();
        while (s.length() > 1 && s.endsWith("/")) s = s.substring(0, s.length() - 1);
        if (s.isEmpty()) return null;
        if (!s.startsWith("http://") && !s.startsWith("https://")) s = "http://" + s;
        Uri uri = Uri.parse(s);
        String host = uri.getHost();
        if (host == null || host.isEmpty()) return null;
        return s;
    }

    private void showSettings() {
        final EditText input = new EditText(this);
        input.setSingleLine(true);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        input.setHint("例如 http://192.168.1.10:8787");
        input.setText(prefs.getString(KEY_SERVER, DEFAULT_SERVER));

        TextView tip = new TextView(this);
        tip.setText("默认连的是智学达理的线上服务器，登录、小理老师和班级功能都能用。想换成别的服务器就填它的地址；点「离线使用」可以只用安装包里的实验和模型。");
        tip.setTextSize(15f);
        tip.setLineSpacing(0f, 1.4f);

        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        int pad = Math.round(20 * getResources().getDisplayMetrics().density);
        box.setPadding(pad, pad / 2, pad, 0);
        box.addView(tip);
        box.addView(input);

        final AlertDialog dialog = new AlertDialog.Builder(this)
            .setTitle("服务器地址")
            .setView(box)
            .setPositiveButton("保存并连接", null)
            .setNeutralButton("离线使用", null)
            .setNegativeButton("取消", null)
            .create();
        dialog.setOnShowListener(d -> {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
                String url = normalize(input.getText().toString());
                if (url == null) {
                    input.setError("请填 http:// 或 https:// 开头的地址");
                    return;
                }
                prefs.edit().putString(KEY_SERVER, url).apply();
                dialog.dismiss();
                web.loadUrl(url);
            });
            dialog.getButton(AlertDialog.BUTTON_NEUTRAL).setOnClickListener(v -> {
                prefs.edit().putString(KEY_SERVER, "").apply(); // 存成空串：下次打开就还用安装包里的网页
                dialog.dismiss();
                web.loadUrl(HOME);
            });
        });
        dialog.show();
    }

    private void toast(String message) {
        Toast.makeText(this, message, Toast.LENGTH_SHORT).show();
    }

    // ---------- 给网页用的桥 ----------

    private final class Bridge {
        @JavascriptInterface
        public String server() {
            return serverUrl();
        }

        @JavascriptInterface
        public void openSettings() {
            runOnUiThread(MainActivity.this::showSettings);
        }

        @JavascriptInterface
        public void retry() {
            runOnUiThread(() -> web.loadUrl(startUrl()));
        }

        @JavascriptInterface
        public void useOffline() {
            runOnUiThread(() -> {
                prefs.edit().putString(KEY_SERVER, "").apply();
                web.loadUrl(HOME);
            });
        }

        /** 手机横屏：把屏幕锁成横屏并铺满整屏（状态栏、导航栏都收起来）；关掉后恢复原样。 */
        @JavascriptInterface
        public void setLandscape(boolean on) {
            runOnUiThread(() -> {
                // 用传感器版的横屏：手机朝哪边横过来都行
                setRequestedOrientation(on ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE : ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
                applyImmersive(on);
            });
        }
    }

    private boolean landscapeOn;

    private void applyImmersive(boolean on) {
        landscapeOn = on;
        Window window = getWindow();
        View decor = window.getDecorView();
        if (on) {
            window.addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
            decor.setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
            decor.setSystemUiVisibility(View.SYSTEM_UI_FLAG_VISIBLE);
        }
        // 横屏时屏幕的短边上有摄像头开孔：默认模式下这一条会被留成黑边，这里让画面铺过去
        if (Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams attrs = window.getAttributes();
            attrs.layoutInDisplayCutoutMode = on
                ? WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                : WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_DEFAULT;
            window.setAttributes(attrs);
        }
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        // 转屏之后系统会把导航栏放回来，这里再收一次
        if (landscapeOn) applyImmersive(true);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (landscapeOn) applyImmersive(true);
    }

    // ---------- WebView 行为 ----------

    private final class Client extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            if (!ASSET_HOST.equals(url.getHost())) return null;
            return serveAsset(url.getPath());
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            String scheme = url.getScheme();
            if (scheme == null) return false;
            if (!"http".equals(scheme) && !"https".equals(scheme)) {
                openExternally(url);
                return true;
            }
            if (isOurHost(url.getHost())) return false;
            openExternally(url);
            return true;
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame()) showError();
        }
    }

    private final class Chrome extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (pendingFile != null) pendingFile.onReceiveValue(null);
            pendingFile = callback;

            List<String> mimes = new ArrayList<>();
            for (String accept : params.getAcceptTypes()) {
                if (accept == null) continue;
                for (String one : accept.split(",")) {
                    String type = one.trim();
                    if (!type.isEmpty() && !type.startsWith(".")) mimes.add(type);
                }
            }

            // 网页上写了 capture（拍照搜题）：直接打开相机，拍完把照片交给网页。
            if (params.isCaptureEnabled() && openCamera(mimes)) return true;

            Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
            if (mimes.size() == 1) {
                intent.setType(mimes.get(0));
            } else {
                intent.setType("*/*");
                if (!mimes.isEmpty()) intent.putExtra(Intent.EXTRA_MIME_TYPES, mimes.toArray(new String[0]));
            }
            try {
                startActivityForResult(Intent.createChooser(intent, "选择文件"), REQ_FILE);
            } catch (Exception noPicker) {
                pendingFile = null;
                toast("这台手机没有可以选文件的应用");
                return false;
            }
            return true;
        }
    }

    /** 打开相机拍照。成功打开返回 true；这台手机没有相机时返回 false，让网页改走「从相册或文件选」。 */
    private boolean openCamera(List<String> mimes) {
        for (String mime : mimes) {
            if (!mime.startsWith("image/")) return false; // 只能拍图片
        }
        Uri out = ShotProvider.newShot(this);
        if (out == null) return false;
        Intent camera = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
        camera.putExtra(MediaStore.EXTRA_OUTPUT, out);
        camera.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        if (camera.resolveActivity(getPackageManager()) == null) {
            toast("没找到相机，改为从相册或文件里选");
            return false;
        }
        try {
            pendingShot = out;
            startActivityForResult(camera, REQ_SHOT);
            return true;
        } catch (Exception noCamera) {
            pendingShot = null;
            toast("没找到相机，改为从相册或文件里选");
            return false;
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_SHOT) {
            Uri shot = pendingShot;
            pendingShot = null;
            if (pendingFile == null) return;
            boolean taken = resultCode == RESULT_OK && shot != null && ShotProvider.hasPhoto(this, shot);
            pendingFile.onReceiveValue(taken ? new Uri[]{shot} : null);
            pendingFile = null;
            return;
        }
        if (requestCode != REQ_FILE) {
            super.onActivityResult(requestCode, resultCode, data);
            return;
        }
        if (pendingFile == null) return;
        pendingFile.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
        pendingFile = null;
    }
}
