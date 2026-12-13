package tw.ecc.examai;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.provider.MediaStore;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.Toast;

import java.io.File;

public class MainActivity extends Activity {
    private static final int REQ_FILE = 1, REQ_CAM_PERM = 2;
    private WebView web;
    private ValueCallback<Uri[]> pending;
    private Uri photoUri;
    private WebChromeClient.FileChooserParams pendingParams;
    private android.webkit.PermissionRequest pendingPerm;
    private LocalServer server;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        web = new WebView(this);
        // Android 15 draws apps edge to edge: keep the page out from under the status bar,
        // the navigation bar and the keyboard.
        android.widget.FrameLayout root = new android.widget.FrameLayout(this);
        root.setBackgroundColor(0xFF0B0D11);
        root.addView(web);
        root.setOnApplyWindowInsetsListener((v, in) -> {
            int l, t, r, btm;
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets i = in.getInsets(android.view.WindowInsets.Type.systemBars()
                    | android.view.WindowInsets.Type.displayCutout() | android.view.WindowInsets.Type.ime());
                l = i.left; t = i.top; r = i.right; btm = i.bottom;
            } else {
                l = in.getSystemWindowInsetLeft(); t = in.getSystemWindowInsetTop();
                r = in.getSystemWindowInsetRight(); btm = in.getSystemWindowInsetBottom();
            }
            v.setPadding(l, t, r, btm);
            return in;
        });
        setContentView(root);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(true);
        s.setAllowUniversalAccessFromFileURLs(true); // lets the local page call api.anthropic.com
        web.addJavascriptInterface(new Bridge(), "AndroidBridge");
        // read-only answer viewer for a computer on this phone's hotspot (http://<phone-ip>:8080)
        server = new LocalServer(this, cmd -> runOnUiThread(() ->
            web.evaluateJavascript("window.remoteCmd && window.remoteCmd(" + org.json.JSONObject.quote(cmd) + ")", null)));
        server.start();
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(android.webkit.PermissionRequest req) {
                // in-page camera (getUserMedia) for the shutter button
                if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) req.grant(req.getResources());
                else { pendingPerm = req; requestPermissions(new String[]{Manifest.permission.CAMERA}, REQ_CAM_PERM); }
            }
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (pending != null) pending.onReceiveValue(null);
                pending = cb; pendingParams = p;
                if (p.isCaptureEnabled() && checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                    requestPermissions(new String[]{Manifest.permission.CAMERA}, REQ_CAM_PERM);
                    return true;
                }
                openChooser(p);
                return true;
            }
        });
        if (b != null) web.restoreState(b); else web.loadUrl("file:///android_asset/index.html");
    }

    private void openChooser(WebChromeClient.FileChooserParams p) {
        try {
            if (p.isCaptureEnabled()) {
                File dir = new File(getCacheDir(), "photos"); dir.mkdirs();
                File f = new File(dir, "p" + System.currentTimeMillis() + ".jpg");
                photoUri = Uri.parse("content://tw.ecc.examai.files/" + f.getName());
                Intent cam = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
                cam.putExtra(MediaStore.EXTRA_OUTPUT, photoUri);
                cam.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                startActivityForResult(cam, REQ_FILE);
            } else {
                photoUri = null;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("*/*");
                boolean json = String.join(",", p.getAcceptTypes()).contains("json");   // settings import
                if (json) {
                    i.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"application/json", "text/plain", "application/octet-stream"});
                } else {
                    i.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"image/*", "application/pdf"});
                    i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                }
                startActivityForResult(Intent.createChooser(i, json ? "選擇設定檔" : "選擇題目照片或 PDF"), REQ_FILE);
            }
        } catch (Exception e) {
            Toast.makeText(this, "無法開啟：" + e.getMessage(), Toast.LENGTH_LONG).show();
            if (pending != null) { pending.onReceiveValue(null); pending = null; }
        }
    }

    @Override public void onRequestPermissionsResult(int code, String[] perms, int[] res) {
        if (code == REQ_CAM_PERM && pendingPerm != null) {
            if (res.length > 0 && res[0] == PackageManager.PERMISSION_GRANTED) pendingPerm.grant(pendingPerm.getResources()); else pendingPerm.deny();
            pendingPerm = null; return;
        }
        if (code == REQ_CAM_PERM && pendingParams != null) {
            if (res.length > 0 && res[0] == PackageManager.PERMISSION_GRANTED) openChooser(pendingParams);
            else { Toast.makeText(this, "需要相機權限", Toast.LENGTH_SHORT).show(); if (pending != null) { pending.onReceiveValue(null); pending = null; } }
        }
    }

    @Override protected void onActivityResult(int req, int result, Intent data) {
        if (req != REQ_FILE || pending == null) { super.onActivityResult(req, result, data); return; }
        Uri[] out = null;
        if (result == RESULT_OK) {
            if (photoUri != null) out = new Uri[]{photoUri};
            else if (data != null) {
                ClipData cd = data.getClipData();
                if (cd != null) { out = new Uri[cd.getItemCount()]; for (int i = 0; i < out.length; i++) out[i] = cd.getItemAt(i).getUri(); }
                else if (data.getData() != null) out = new Uri[]{data.getData()};
            }
        }
        pending.onReceiveValue(out); pending = null;
    }

    @Override protected void onDestroy() { if (server != null) server.stop(); stopService(new Intent(this, KeepAlive.class)); super.onDestroy(); }

    @Override protected void onSaveInstanceState(Bundle o) { super.onSaveInstanceState(o); web.saveState(o); }

    @Override public void onBackPressed() { if (web.canGoBack()) web.goBack(); else moveTaskToBack(true); }

    /** Which interfaces belong to networks the phone itself is on (mobile data, Wi-Fi client, VPN). Hotspot/USB tethering are not among them. */
    private java.util.Map<String, String> netKinds() {
        java.util.Map<String, String> m = new java.util.HashMap<>();
        try {
            android.net.ConnectivityManager cm = (android.net.ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
            for (android.net.Network n : cm.getAllNetworks()) {
                android.net.NetworkCapabilities c = cm.getNetworkCapabilities(n);
                android.net.LinkProperties lp = cm.getLinkProperties(n);
                if (c == null || lp == null || lp.getInterfaceName() == null) continue;
                String k = c.hasTransport(android.net.NetworkCapabilities.TRANSPORT_VPN) ? "vpn"
                    : c.hasTransport(android.net.NetworkCapabilities.TRANSPORT_CELLULAR) ? "cell"
                    // Android 15+ registers the phone's own hotspot as a local-only Wi-Fi network:
                    // NET_CAPABILITY_LOCAL_NETWORK (36), and no INTERNET (12) capability
                    : c.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI) ? (c.hasCapability(36) || !c.hasCapability(12) ? "ap" : "wifi")
                    : c.hasTransport(android.net.NetworkCapabilities.TRANSPORT_ETHERNET) ? "eth" : "other";
                m.put(lp.getInterfaceName(), k);
                for (android.net.LinkProperties st : stacked(lp)) if (st.getInterfaceName() != null) m.put(st.getInterfaceName(), k);
            }
        } catch (Exception ignored) { }
        return m;
    }

    @SuppressWarnings("unchecked")
    private static java.util.List<android.net.LinkProperties> stacked(android.net.LinkProperties lp) {
        try { return (java.util.List<android.net.LinkProperties>) lp.getClass().getMethod("getStackedLinks").invoke(lp); }
        catch (Exception e) { return java.util.Collections.emptyList(); }
    }

    class Bridge {
        @JavascriptInterface public void publish(String json) { if (server != null) server.publish(json); }
        @JavascriptInterface public String serverInfo() {
            if (server == null) return "{}";
            server.netKinds = netKinds();
            return server.infoJson();
        }
        @JavascriptInterface public void busy(boolean on) {
            Intent i = new Intent(MainActivity.this, KeepAlive.class);
            try { if (on) startForegroundService(i); else stopService(i); } catch (Exception ignored) { }
        }
        @JavascriptInterface public void copy(String t) {
            runOnUiThread(() -> {
                ((ClipboardManager) getSystemService(CLIPBOARD_SERVICE)).setPrimaryClip(ClipData.newPlainText("answers", t));
                Toast.makeText(MainActivity.this, "已複製", Toast.LENGTH_SHORT).show();
            });
        }
    }
}
