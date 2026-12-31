package com.cncfeso.selfstudyquiz;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import java.io.*;
import java.net.HttpURLConnection;
import java.net.Proxy;
import java.net.URL;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class MainActivity extends Activity {
    // This pure renderer only transforms browser events to UI descriptions.
    // It has no file, system, account or networking methods.
    private static native String renderPage(long generation, String event);
    private static final java.util.concurrent.atomic.AtomicLong nextGeneration =
        new java.util.concurrent.atomic.AtomicLong();
    private static final class Renderer {
        private final long generation = nextGeneration.incrementAndGet();
        @JavascriptInterface public String render(String event) {
            return renderPage(generation, event);
        }
    }

    private static final int PICK = 400, SAVE = 401;
    private LearningHost host;
    private WebView web;
    private FrameLayout root;
    private ValueCallback<Uri[]> pendingFile;
    private String pendingDownload;
    private boolean debug;
    private boolean failed;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        debug = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.WHITE);
        setContentView(root);
        setupInsets();
        LinearLayout splash = new LinearLayout(this);
        splash.setOrientation(LinearLayout.VERTICAL);
        splash.setGravity(Gravity.CENTER);
        ImageView mark = new ImageView(this);
        mark.setImageResource(R.drawable.mark);
        int size = (int)(110 * getResources().getDisplayMetrics().density);
        splash.addView(mark, size, size);
        TextView title = new TextView(this);
        title.setText("正在打开自主刷题…");
        title.setTextSize(16);
        title.setGravity(Gravity.CENTER);
        title.setTextColor(0xff354461);
        splash.addView(title);
        root.addView(splash, new FrameLayout.LayoutParams(-1, -1));
        if (saved != null) pendingDownload = saved.getString("download");
        LearningHost.start(this).whenComplete((state, error) -> runOnUiThread(() -> {
            if (isFinishing() || isDestroyed()) return;
            if (error != null) {
                if (debug) Log.e("QuizHost", "Initialization", error);
                showError("无法加载本机题库。请确认存储空间充足，关闭应用后重新打开。");
                return;
            }
            host = state;
            try { openBrowser(splash); }
            catch (RuntimeException unavailable) {
                if (debug) Log.e("QuizHost", "WebView", unavailable);
                showError("系统网页组件不可用，请检查 Android System WebView 后重新打开。");
            }
        }));
    }

    private void setupInsets() {
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            getWindow().setStatusBarColor(Color.TRANSPARENT);
            getWindow().setNavigationBarColor(Color.TRANSPARENT);
            root.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets edges = insets.getInsets(WindowInsets.Type.systemBars()
                    | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(edges.left, edges.top, edges.right, edges.bottom);
                return WindowInsets.CONSUMED;
            });
            WindowInsetsController controller = getWindow().getInsetsController();
            int light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                      | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            if (controller != null) controller.setSystemBarsAppearance(light, light);
            root.requestApplyInsets();
        }
        if (Build.VERSION.SDK_INT >= 33)
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::navigateBack);
    }

    private boolean trusted(String url) {
        return host != null && url != null && url.startsWith(host.origin + "/");
    }

    @android.annotation.SuppressLint("SetJavaScriptEnabled")
    private void openBrowser(View splash) {
        WebView.setWebContentsDebuggingEnabled(debug);
        web = new WebView(this);
        root.addView(web, 0, new FrameLayout.LayoutParams(-1, -1));
        WebSettings settings = web.getSettings();
        // Old WebView GPU compositors can display stale tiles after the route changes.
        Matcher engine = Pattern.compile("\\bChrome/(\\d{1,3})\\.").matcher(settings.getUserAgentString());
        if (engine.find() && Integer.parseInt(engine.group(1)) < 75)
            web.setLayerType(View.LAYER_TYPE_SOFTWARE, null);
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        web.addJavascriptInterface(new Renderer(), "QuizRenderer");
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setSupportMultipleWindows(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setTextZoom(100);
        web.setOverScrollMode(View.OVER_SCROLL_IF_CONTENT_SCROLLS);
        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptThirdPartyCookies(web, false);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !trusted(request.getUrl().toString());
            }
            @Override public void onPageFinished(WebView view, String url) {
                if (trusted(url)) {
                    root.removeView(splash);
                    if (debug) Log.i("QuizHost", "Document loaded");
                }
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError error) {
                if (req.isForMainFrame()) showError("无法打开本机学习页面，请重新启动应用。");
            }
            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail reason) {
                root.removeView(view);
                view.destroy();
                web = null;
                recreate();
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                                       FileChooserParams params) {
                if (!trusted(view.getUrl()) || pendingFile != null) return false;
                pendingFile = callback;
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE);
                String accepts = String.join(",", params.getAcceptTypes()).toLowerCase(Locale.ROOT);
                i.setType(accepts.contains("image/") ? "image/*" : "*/*");
                i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, false);
                try { startActivityForResult(i, PICK); }
                catch (RuntimeException error) {
                    pendingFile = null;
                    callback.onReceiveValue(null);
                    toast("无法打开系统文件选择器");
                }
                return true;
            }
            @Override public boolean onConsoleMessage(ConsoleMessage message) {
                if (debug && message.messageLevel() == ConsoleMessage.MessageLevel.ERROR)
                    Log.e("QuizPage", message.message().substring(0, Math.min(250, message.message().length())));
                return true;
            }
        });
        web.setDownloadListener((url, ua, disposition, mime, bytes) -> {
            if (!trusted(url) || !url.startsWith(host.origin + "/api/v1/") || pendingDownload != null) return;
            String name = URLUtil.guessFileName(url, disposition, mime);
            if (disposition != null && disposition.contains("filename*=UTF-8''"))
                name = Uri.decode(disposition.substring(disposition.indexOf("filename*=UTF-8''") + 17));
            name = name.replaceAll("[\\\\/\\p{Cntrl}:*?\"<>|]", "_");
            if (name.length() > 160) name = name.substring(name.length() - 160);
            pendingDownload = url;
            Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE);
            i.setType(mime == null ? "application/octet-stream" : mime.split(";")[0]);
            i.putExtra(Intent.EXTRA_TITLE, name);
            try { startActivityForResult(i, SAVE); }
            catch (RuntimeException error) {
                pendingDownload = null;
                toast("系统无法保存文件，请检查文件管理器");
            }
        });
        cookies.setCookie(host.origin + "/", "quiz_device=" + host.key + "; Path=/; HttpOnly; SameSite=Lax", ok -> {
            if (web == null || isDestroyed()) return;
            if (!ok) { showError("无法建立本机学习会话。"); return; }
            web.loadUrl(host.origin + "/");
        });
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        if (pendingDownload != null) state.putString("download", pendingDownload);
    }

    @Override protected void onActivityResult(int request, int result, Intent input) {
        super.onActivityResult(request, result, input);
        Uri uri = result == RESULT_OK && input != null ? input.getData() : null;
        if (uri != null && !"content".equals(uri.getScheme())) uri = null;
        if (request == PICK && pendingFile != null) {
            ValueCallback<Uri[]> cb = pendingFile;
            pendingFile = null;
            cb.onReceiveValue(uri == null ? null : new Uri[]{uri});
        } else if (request == SAVE) {
            String url = pendingDownload;
            pendingDownload = null;
            if (uri != null && trusted(url) && url.startsWith(host.origin + "/api/v1/")) save(url, uri);
        }
    }

    private void save(String url, Uri target) {
        String cookie = CookieManager.getInstance().getCookie(url);
        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection)new URL(url).openConnection(Proxy.NO_PROXY);
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(10000);
                conn.setReadTimeout(120000);
                conn.setRequestProperty("Cookie", cookie);
                if (conn.getResponseCode() != 200) throw new IOException("Download failed");
                try (InputStream input = conn.getInputStream();
                     OutputStream out = getContentResolver().openOutputStream(target, "wt")) {
                    if (out == null) throw new IOException("No writable file");
                    byte[] buffer = new byte[65536];
                    for (int n; (n = input.read(buffer)) != -1;) out.write(buffer, 0, n);
                }
                runOnUiThread(() -> toast("已保存到所选位置"));
            } catch (Exception error) {
                if (debug) Log.w("QuizHost", "File export", error);
                runOnUiThread(() -> toast("保存失败，请检查可用空间后重试"));
            } finally { if (conn != null) conn.disconnect(); }
        }, "QuizSave").start();
    }

    private void showError(String text) {
        if (failed || isFinishing() || isDestroyed()) return;
        failed = true;
        new AlertDialog.Builder(this).setTitle("自主刷题").setMessage(text).setCancelable(false)
            .setPositiveButton("关闭", (d, w) -> {
                finishAndRemoveTask();
                android.os.Process.killProcess(android.os.Process.myPid());
            }).show();
    }
    private void toast(String text) { Toast.makeText(this, text, Toast.LENGTH_SHORT).show(); }

    @SuppressWarnings("deprecation")
    @Override public void onBackPressed() { navigateBack(); }

    private void navigateBack() {
        if (web == null || !trusted(web.getUrl())) { moveTaskToBack(true); return; }
        // Invoke the same save / confirm flow as the visible controls.
        web.evaluateJavascript("(()=>{"
                + "if(document.querySelector('[role=dialog]')){window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));return true}"
                + "const quit=document.querySelector('.focus-header button');if(quit){quit.click();return true}"
                + "if(location.pathname==='/')return false;"
                + "if(history.state&&history.state.idx>0){history.back();return true}"
                + "const home=document.querySelector('nav a[href=\"/\"]');if(home){home.click();return true}"
                + "return false})()", value -> {
            if ("false".equals(value)) moveTaskToBack(true);
        });
    }
    @Override protected void onPause() {
        if (web != null) { web.onPause(); CookieManager.getInstance().flush(); }
        super.onPause();
    }
    @Override protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
    }
    @Override protected void onDestroy() {
        if (pendingFile != null) { pendingFile.onReceiveValue(null); pendingFile = null; }
        if (web != null) { root.removeView(web); web.destroy(); web = null; }
        super.onDestroy();
    }
}
