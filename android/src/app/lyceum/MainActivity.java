package app.lyceum;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ServiceWorkerClient;
import android.webkit.ServiceWorkerController;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Lyceum on the phone: the same web app as on the computer, from a copy inside the APK.
 *
 * The page lives at https://lyceum.internal, an address that exists only here: every request
 * to it is answered by this class. App files come from the APK, and /api/ requests go to the
 * paired computer. Being an https address, it gets the browser storage and service worker
 * that make downloaded courses work offline. Nothing else can be loaded into the page.
 */
public final class MainActivity extends Activity {
    private static final String HOST = "lyceum.internal";
    private static final String HOME = "https://" + HOST + "/";
    private static final int ASK_CAMERA = 1;
    private static final int PICK_FILE = 2;
    private static final int SAVE_FILE = 3;

    private WebView web;
    private Computer computer;
    private final ExecutorService work = Executors.newFixedThreadPool(3);
    private PermissionRequest cameraRequest;
    private ValueCallback<Uri[]> fileCallback;
    /** A pairing code another app opened, until the page has shown it. */
    private volatile String openedLink;
    private String saveId;
    private String saveText;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        computer = new Computer(this);
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);

        FrameLayout frame = new FrameLayout(this);
        web = new WebView(this);
        frame.addView(web);
        // Keep the page clear of the status bar, the navigation bar and the keyboard.
        frame.setOnApplyWindowInsetsListener((v, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                Insets i = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(i.left, i.top, i.right, i.bottom);
            } else {
                v.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(), insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            }
            return insets;
        });
        setContentView(frame);
        if (Build.VERSION.SDK_INT >= 30) getWindow().setDecorFitsSystemWindows(false);
        if (Build.VERSION.SDK_INT >= 29) getWindow().setNavigationBarContrastEnforced(false);
        colorBars(night(getResources().getConfiguration()));

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        web.addJavascriptInterface(new Bridge(), "LyceumAndroid");
        web.setWebViewClient(new Pages());
        web.setWebChromeClient(new Chrome());
        ServiceWorkerController.getInstance().setServiceWorkerClient(new ServiceWorkerClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebResourceRequest request) {
                return answer(request);
            }
        });
        String url = saved == null ? null : saved.getString("url");
        boolean linked = saved == null && takeLink(getIntent());
        web.loadUrl(linked ? HOME + "settings" : url != null && url.startsWith(HOME) ? url : HOME);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (takeLink(intent)) web.loadUrl(HOME + "settings");
    }

    /** Any app or web page can open such a link, so it is only shown: the learner decides. */
    private boolean takeLink(Intent intent) {
        if (!Intent.ACTION_VIEW.equals(intent.getAction()) || (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return false;
        String link = intent.getDataString();
        if (link == null || link.length() > 500 || !link.startsWith("lyceum://pair?")) return false;
        openedLink = link;
        return true;
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        out.putString("url", web.getUrl());
    }

    @Override
    protected void onDestroy() {
        work.shutdown();
        web.destroy();
        super.onDestroy();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    private static boolean night(Configuration c) {
        return (c.uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
    }

    /** Match the area behind the system bars to the page. Values follow --page in styles.css. */
    @SuppressWarnings("deprecation")
    private void colorBars(boolean dark) {
        int page = dark ? 0xFF151816 : 0xFFFBF9F4;
        ((View) web.getParent()).setBackgroundColor(page);
        web.setBackgroundColor(page);
        // Android 15 no longer paints this color, but still picks light or dark buttons by it.
        getWindow().setNavigationBarColor(page);
        if (Build.VERSION.SDK_INT >= 30 && getWindow().getInsetsController() != null) {
            int light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            getWindow().getInsetsController().setSystemBarsAppearance(dark ? 0 : light, light);
        }
    }

    // ---- Requests from the page ----

    private WebResourceResponse answer(WebResourceRequest request) {
        Uri url = request.getUrl();
        if ("blob".equals(url.getScheme()) || "data".equals(url.getScheme())) return null;
        if (!"https".equals(url.getScheme()) || !HOST.equals(url.getHost())) return reply(403, "Blocked", "text/plain", "Not allowed.", null);
        String path = url.getPath() == null ? "/" : url.getPath();
        if (path.startsWith("/api/")) {
            // POSTs come through the bridge, because their body is not visible here.
            if (!"GET".equals(request.getMethod())) return reply(405, "Not allowed", "text/plain", "Use the bridge.", null);
            return fromComputer(url);
        }
        return fromApp(path);
    }

    private WebResourceResponse fromComputer(Uri url) {
        String path = url.getEncodedPath() + (url.getEncodedQuery() == null ? "" : "?" + url.getEncodedQuery());
        try {
            Computer.Answer a = computer.request("GET", path, null);
            String type = a.contentType == null ? "application/octet-stream" : a.contentType;
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-store");
            headers.put("Content-Type", type);
            // Android can't pass on redirects; the computer never sends any.
            int status = a.status >= 300 && a.status < 400 ? 502 : a.status;
            return new WebResourceResponse(type.split(";")[0].trim(), type.contains("utf-8") ? "utf-8" : null, status, status == 200 ? "OK" : "Error", headers, a.body);
        } catch (IOException e) {
            return reply(503, "Unreachable", "application/json", "{\"error\":\"Your computer isn't reachable.\"}", "x-lyceum-offline");
        }
    }

    private WebResourceResponse fromApp(String path) {
        String file = path.equals("/") ? "index.html" : path.substring(1);
        InputStream in;
        try {
            in = getAssets().open("web/" + file);
        } catch (IOException e) {
            // A page of the app, such as /course/x: always index.html.
            if (file.startsWith("assets/") || file.matches(".*\\.(js|mjs|css|map|woff2|png|svg|webmanifest)")) return reply(404, "Not found", "text/plain", "Not found.", null);
            try {
                in = getAssets().open("web/index.html");
                file = "index.html";
            } catch (IOException missing) {
                return reply(500, "Error", "text/plain", "The app is damaged. Install it again.", null);
            }
        }
        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "no-cache");
        return new WebResourceResponse(typeOf(file), "utf-8", 200, "OK", headers, in);
    }

    private static String typeOf(String file) {
        switch (file.substring(file.lastIndexOf('.') + 1)) {
            case "html": return "text/html";
            case "js":
            case "mjs": return "text/javascript";
            case "css": return "text/css";
            case "svg": return "image/svg+xml";
            case "png": return "image/png";
            case "woff2": return "font/woff2";
            case "webmanifest": return "application/manifest+json";
            case "json": return "application/json";
            default: return "application/octet-stream";
        }
    }

    private static WebResourceResponse reply(int status, String reason, String type, String text, String flag) {
        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "no-store");
        if (flag != null) headers.put(flag, "1");
        return new WebResourceResponse(type, "utf-8", status, reason, headers, new ByteArrayInputStream(text.getBytes(StandardCharsets.UTF_8)));
    }

    private final class Pages extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            return answer(request);
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            if ("https".equals(url.getScheme()) && HOST.equals(url.getHost())) return url.getPath() != null && url.getPath().startsWith("/api/");
            // Papers and videos open in the phone's browser, and only after a tap.
            if (("https".equals(url.getScheme()) || "http".equals(url.getScheme())) && request.hasGesture()) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, url));
                } catch (ActivityNotFoundException e) {
                    // No browser on this phone.
                }
            }
            return true;
        }
    }

    private final class Chrome extends WebChromeClient {
        @Override
        public void onPermissionRequest(PermissionRequest request) {
            String[] wants = request.getResources();
            if (!HOST.equals(request.getOrigin().getHost()) || wants.length != 1 || !PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(wants[0])) {
                request.deny();
            } else if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                request.grant(wants);
            } else {
                cameraRequest = request;
                requestPermissions(new String[] {Manifest.permission.CAMERA}, ASK_CAMERA);
            }
        }

        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (fileCallback != null) fileCallback.onReceiveValue(null);
            fileCallback = callback;
            Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
            try {
                startActivityForResult(pick, PICK_FILE);
                return true;
            } catch (ActivityNotFoundException e) {
                fileCallback = null;
                return false;
            }
        }
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        if (code != ASK_CAMERA || cameraRequest == null) return;
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) cameraRequest.grant(new String[] {PermissionRequest.RESOURCE_VIDEO_CAPTURE});
        else cameraRequest.deny();
        cameraRequest = null;
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        Uri uri = result == RESULT_OK && data != null ? data.getData() : null;
        if (code == PICK_FILE && fileCallback != null) {
            fileCallback.onReceiveValue(uri == null ? null : new Uri[] {uri});
            fileCallback = null;
        } else if (code == SAVE_FILE && saveId != null) {
            String id = saveId;
            String text = saveText;
            saveId = null;
            saveText = null;
            if (uri == null) tell(id, 0, "");
            else work.execute(() -> {
                try (OutputStream out = getContentResolver().openOutputStream(uri, "wt")) {
                    out.write(text.getBytes(StandardCharsets.UTF_8));
                    tell(id, 200, "");
                } catch (IOException | RuntimeException e) {
                    tell(id, 0, "");
                }
            });
        }
    }

    // ---- The bridge (packages/web/src/native.ts) ----

    private void tell(String id, int status, String body) {
        // The page that asked may be gone by now.
        String js = "window.lyceumReply&&window.lyceumReply(" + JSONObject.quote(id) + "," + status + "," + JSONObject.quote(body) + ")";
        runOnUiThread(() -> web.evaluateJavascript(js, null));
    }

    private final class Bridge {
        @JavascriptInterface
        public String info() throws JSONException {
            String version = "";
            try {
                version = getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            } catch (PackageManager.NameNotFoundException e) {
                // Can't happen: this is our own package.
            }
            return new JSONObject().put("paired", computer.paired()).put("computer", computer.address() == null ? JSONObject.NULL : computer.address()).put("version", version).toString();
        }

        @JavascriptInterface
        public void post(String id, String path, String body) {
            work.execute(() -> {
                if (!path.startsWith("/api/")) {
                    tell(id, 404, "{}");
                    return;
                }
                try {
                    Computer.Answer a = computer.request("POST", path, body);
                    tell(id, a.status, a.text());
                } catch (IOException e) {
                    tell(id, 0, "");
                }
            });
        }

        @JavascriptInterface
        public void pair(String id, String link) {
            work.execute(() -> {
                String problem = computer.pair(link);
                tell(id, problem == null ? 200 : 400, problem == null ? "" : problem);
            });
        }

        /** The pairing code another app opened, once, or an empty string. */
        @JavascriptInterface
        public String openedLink() {
            String link = openedLink;
            openedLink = null;
            return link == null ? "" : link;
        }

        /** The page's theme changed: match the system bars. */
        @JavascriptInterface
        public void theme(boolean dark) {
            runOnUiThread(() -> colorBars(dark));
        }

        @JavascriptInterface
        public void unpair() {
            computer.unpair();
        }

        @JavascriptInterface
        public void saveFile(String id, String name, String text) {
            runOnUiThread(() -> {
                if (saveId != null) tell(saveId, 0, "");
                saveId = id;
                saveText = text;
                try {
                    startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/json").putExtra(Intent.EXTRA_TITLE, name), SAVE_FILE);
                } catch (ActivityNotFoundException e) {
                    saveId = null;
                    saveText = null;
                    tell(id, 0, "");
                }
            });
        }
    }
}
