package tj.bobojon.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.webkit.CookieManager;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends Activity {
    private static final String PREFS = "bobojon_prefs";
    private static final String KEY_URL = "server_url";
    private static final String NTFY_TOPIC = "bobojon_tunnel_koujikin_7ddabd8718f5";
    private static final String REGISTRY = "https://bobojon-koujikin.mia0.amvera.tech";

    private WebView webView;
    private LinearLayout loadingOverlay;
    private TextView statusText;
    private Button retryBtn;
    private Button manualBtn;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private String activeBaseUrl = "";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        requestWindowFeature(Window.FEATURE_NO_TITLE);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#0f172a"));

        webView = new WebView(this);
        setupWebView();
        root.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT));

        loadingOverlay = new LinearLayout(this);
        loadingOverlay.setOrientation(LinearLayout.VERTICAL);
        loadingOverlay.setGravity(Gravity.CENTER);
        loadingOverlay.setPadding(64, 64, 64, 64);
        loadingOverlay.setBackgroundColor(Color.parseColor("#0f172a"));

        TextView title = new TextView(this);
        title.setText("БОБОЧОН");
        title.setTextColor(Color.parseColor("#38bdf8"));
        title.setTextSize(28);
        title.setGravity(Gravity.CENTER);
        loadingOverlay.addView(title);

        TextView subtitle = new TextView(this);
        subtitle.setText("Касса · Склад · Бухгалтерия");
        subtitle.setTextColor(Color.parseColor("#94a3b8"));
        subtitle.setTextSize(14);
        subtitle.setGravity(Gravity.CENTER);
        subtitle.setPadding(0, 8, 0, 40);
        loadingOverlay.addView(subtitle);

        ProgressBar spinner = new ProgressBar(this);
        loadingOverlay.addView(spinner, new LinearLayout.LayoutParams(120, 120));

        statusText = new TextView(this);
        statusText.setText("Подключение к серверу ноутбука владельца через интернет…");
        statusText.setTextColor(Color.parseColor("#e2e8f0"));
        statusText.setTextSize(15);
        statusText.setGravity(Gravity.CENTER);
        statusText.setPadding(0, 32, 0, 24);
        loadingOverlay.addView(statusText);

        retryBtn = new Button(this);
        retryBtn.setText("Повторить подключение");
        retryBtn.setVisibility(View.GONE);
        retryBtn.setOnClickListener(v -> resolveAndConnect());
        loadingOverlay.addView(retryBtn);

        manualBtn = new Button(this);
        manualBtn.setText("Указать адрес сервера вручную");
        manualBtn.setVisibility(View.GONE);
        manualBtn.setOnClickListener(v -> showManualUrlDialog());
        loadingOverlay.addView(manualBtn);

        root.addView(loadingOverlay, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT));

        setContentView(root);
        resolveAndConnect();
    }

    private void setupWebView() {
        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);

        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(webView, true);

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                mainHandler.post(() -> request.grant(request.getResources()));
            }

            @Override
            public boolean onShowFileChooser(WebView wv, ValueCallback<Uri[]> cb, FileChooserParams params) {
                return false;
            }
        });

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                loadingOverlay.setVisibility(View.GONE);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request != null && request.isForMainFrame()) {
                    loadingOverlay.setVisibility(View.VISIBLE);
                    statusText.setText("Связь с сервером обновилась. Ищем новую интернет-ссылку ноутбука владельца…");
                    retryBtn.setVisibility(View.VISIBLE);
                    manualBtn.setVisibility(View.VISIBLE);
                }
            }
        });
    }

    private void resolveAndConnect() {
        loadingOverlay.setVisibility(View.VISIBLE);
        retryBtn.setVisibility(View.GONE);
        manualBtn.setVisibility(View.GONE);
        statusText.setText("Поиск интернет-сервера Бобочон…");

        new Thread(() -> {
            SharedPreferences prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            String saved = prefs.getString(KEY_URL, "");

            List<String> candidates = new ArrayList<>();

            // 1. Check ntfy.sh and ntfy.envs.net for the latest laptop server URL
            String[] relays = new String[] {
                "https://ntfy.sh/" + NTFY_TOPIC + "/json?poll=1&since=48h",
                "https://ntfy.envs.net/" + NTFY_TOPIC + "/json?poll=1&since=48h"
            };
            for (String relayUrl : relays) {
                try {
                    String body = httpGet(relayUrl, 5000);
                    String[] lines = body.split("\n");
                    for (int i = lines.length - 1; i >= 0; i--) {
                        String line = lines[i].trim();
                        if (line.isEmpty()) continue;
                        JSONObject ev = new JSONObject(line);
                        String msg = ev.optString("message", "");
                        if (msg.startsWith("{")) {
                            JSONObject p = new JSONObject(msg);
                            String t = p.optString("tunnelUrl", "");
                            String w = p.optString("wanUrl", "");
                            String l = p.optString("lanUrl", "");
                            if (!t.isEmpty() && !candidates.contains(t)) candidates.add(t);
                            if (!w.isEmpty() && !candidates.contains(w)) candidates.add(w);
                            if (!l.isEmpty() && !candidates.contains(l)) candidates.add(l);
                        }
                    }
                } catch (Exception ignored) {}
            }

            // 2. Check Amvera registry for /api/system/tunnel and /server-redirect
            try {
                String regJson = httpGet(REGISTRY + "/api/system/tunnel", 4500);
                JSONObject reg = new JSONObject(regJson);
                String t = reg.optString("tunnelUrl", "");
                String w = reg.optString("wanUrl", "");
                String l = reg.optString("lanUrl", "");
                if (!t.isEmpty() && !candidates.contains(t)) candidates.add(t);
                if (!w.isEmpty() && !candidates.contains(w)) candidates.add(w);
                if (!l.isEmpty() && !candidates.contains(l)) candidates.add(l);
            } catch (Exception ignored) {}

            try {
                String redirJson = httpGet(REGISTRY + "/server-redirect", 4500);
                JSONObject redir = new JSONObject(redirJson);
                String t = redir.optString("tunnelUrl", "");
                String u = redir.optString("url", "");
                if (!t.isEmpty() && !candidates.contains(t)) candidates.add(t);
                if (!u.isEmpty() && !candidates.contains(u)) candidates.add(u);
            } catch (Exception ignored) {}

            if (!saved.isEmpty() && !candidates.contains(saved)) {
                candidates.add(saved);
            }

            String bestUrl = "";
            for (String c : candidates) {
                if (probeHealth(c + "/health")) {
                    bestUrl = c;
                    break;
                }
            }

            // Fallback to Amvera cloud if laptop server is not yet active
            if (bestUrl.isEmpty() && probeHealth(REGISTRY + "/health")) {
                bestUrl = REGISTRY;
            }

            final String finalUrl = bestUrl;
            mainHandler.post(() -> {
                if (!finalUrl.isEmpty()) {
                    if (!finalUrl.equals(REGISTRY)) {
                        prefs.edit().putString(KEY_URL, finalUrl).apply();
                    }
                    activeBaseUrl = finalUrl;
                    statusText.setText("Открываем " + finalUrl + " …");
                    webView.loadUrl(finalUrl);
                } else {
                    statusText.setText("Не удалось связаться с сервером.\nУбедитесь, что ноутбук владельца включён и подключён к интернету.");
                    retryBtn.setVisibility(View.VISIBLE);
                    manualBtn.setVisibility(View.VISIBLE);
                }
            });
        }).start();
    }

    private void showManualUrlDialog() {
        SharedPreferences prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        EditText input = new EditText(this);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        input.setHint("https://xxx.trycloudflare.com или http://192.168.1.10:3851");
        input.setText(prefs.getString(KEY_URL, activeBaseUrl));

        new AlertDialog.Builder(this)
                .setTitle("Адрес сервера Бобочон")
                .setMessage("При обычной работе адрес находится сам через интернет. Введите вручную только при необходимости:")
                .setView(input)
                .setPositiveButton("Подключиться", (d, w) -> {
                    String u = input.getText().toString().trim().replaceAll("/+$", "");
                    if (!u.isEmpty()) {
                        if (!u.startsWith("http://") && !u.startsWith("https://")) {
                            u = "http://" + u;
                        }
                        prefs.edit().putString(KEY_URL, u).apply();
                        activeBaseUrl = u;
                        loadingOverlay.setVisibility(View.GONE);
                        webView.loadUrl(u);
                    }
                })
                .setNegativeButton("Отмена", null)
                .show();
    }

    private static boolean probeHealth(String urlStr) {
        try {
            String res = httpGet(urlStr, 3500);
            return res.contains("\"ok\":true") || res.contains("\"status\":\"ok\"");
        } catch (Exception e) {
            return false;
        }
    }

    private static String httpGet(String urlStr, int timeoutMs) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setConnectTimeout(timeoutMs);
        conn.setReadTimeout(timeoutMs);
        conn.setRequestProperty("Accept", "application/json");
        conn.setRequestProperty("Bypass-Tunnel-Reminder", "true");
        int code = conn.getResponseCode();
        if (code < 200 || code >= 300) {
            conn.disconnect();
            throw new Exception("HTTP " + code);
        }
        BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream()));
        StringBuilder sb = new StringBuilder();
        String line;
        while ((line = br.readLine()) != null) {
            sb.append(line).append("\n");
        }
        br.close();
        conn.disconnect();
        return sb.toString();
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }
}
