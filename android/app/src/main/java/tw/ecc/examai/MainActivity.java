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
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

public class MainActivity extends Activity {
    private static final int REQ_FILE = 1, REQ_CAM_PERM = 2, REQ_EXPORT = 3;
    private WebView web;
    private ValueCallback<Uri[]> pending;
    private Uri photoUri;
    private WebChromeClient.FileChooserParams pendingParams;
    private android.webkit.PermissionRequest pendingPerm;
    private LocalServer server;
    private String pendingExportJson;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        web = new WebView(this);
        setContentView(web);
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
            @Override public boolean onJsConfirm(WebView v, String url, String msg, android.webkit.JsResult res) {
                if (isFinishing() || isDestroyed()) { res.cancel(); return true; }
                final boolean[] handled = {false};
                try {
                    new android.app.AlertDialog.Builder(MainActivity.this)
                        .setMessage(msg)
                        .setPositiveButton("確定", (d, w) -> { if (!handled[0]) { handled[0] = true; res.confirm(); } })
                        .setNegativeButton("取消", (d, w) -> { if (!handled[0]) { handled[0] = true; res.cancel(); } })
                        .setOnDismissListener(d -> { if (!handled[0]) { handled[0] = true; res.cancel(); } })
                        .show();
                } catch (Exception e) {
                    if (!handled[0]) { handled[0] = true; res.cancel(); }
                }
                return true;
            }
            @Override public boolean onJsAlert(WebView v, String url, String msg, android.webkit.JsResult res) {
                if (!isFinishing() && !isDestroyed()) Toast.makeText(MainActivity.this, msg, Toast.LENGTH_LONG).show();
                res.confirm();
                return true;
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
        if (b != null) {
            pendingExportJson = b.getString("pendingExportJson");
            web.restoreState(b);
        } else {
            web.loadUrl("file:///android_asset/index.html");
        }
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
                boolean wantsJson = false;
                String[] accept = p.getAcceptTypes();
                if (accept != null) {
                    for (String t : accept) {
                        if (t != null && t.toLowerCase(Locale.ROOT).contains("json")) { wantsJson = true; break; }
                    }
                }
                Intent i = new Intent(Intent.ACTION_GET_CONTENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("*/*");
                if (!wantsJson) {
                    i.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"image/*", "application/pdf"});
                    i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                }
                startActivityForResult(Intent.createChooser(i, wantsJson ? "選擇設定檔" : "選擇題目照片或 PDF"), REQ_FILE);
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
        if (req == REQ_EXPORT) {
            String payload = pendingExportJson;
            pendingExportJson = null;
            if (result == RESULT_OK && data != null && data.getData() != null) {
                if (payload == null) {
                    Toast.makeText(this, "請重新匯出", Toast.LENGTH_SHORT).show();
                    return;
                }
                final Uri uri = data.getData();
                final String content = payload;
                new Thread(() -> {
                    try (OutputStream out = getContentResolver().openOutputStream(uri)) {
                        if (out == null) throw new IllegalStateException("無法寫入檔案");
                        out.write(content.getBytes(StandardCharsets.UTF_8));
                        runOnUiThread(() -> Toast.makeText(MainActivity.this, "已匯出設定檔（含 API keys，請妥善保管）", Toast.LENGTH_SHORT).show());
                    } catch (Exception e) {
                        runOnUiThread(() -> Toast.makeText(MainActivity.this, "匯出失敗：" + e.getMessage(), Toast.LENGTH_LONG).show());
                    }
                }).start();
            }
            return;
        }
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

    @Override protected void onDestroy() { if (server != null) server.stop(); super.onDestroy(); }

    @Override protected void onSaveInstanceState(Bundle o) {
        super.onSaveInstanceState(o);
        if (pendingExportJson != null) o.putString("pendingExportJson", pendingExportJson);
        web.saveState(o);
    }

    @Override public void onBackPressed() { if (web.canGoBack()) web.goBack(); else moveTaskToBack(true); }

    class Bridge {
        @JavascriptInterface public void publish(String json) { if (server != null) server.publish(json); }
        @JavascriptInterface public String serverInfo() { return server != null ? server.infoJson() : "{}"; }
        @JavascriptInterface public void copy(String t) {
            runOnUiThread(() -> {
                ((ClipboardManager) getSystemService(CLIPBOARD_SERVICE)).setPrimaryClip(ClipData.newPlainText("answers", t));
                Toast.makeText(MainActivity.this, "已複製", Toast.LENGTH_SHORT).show();
            });
        }
        @JavascriptInterface public void exportSettings(String filename, String json) {
            final String name = (filename != null && !filename.isEmpty()) ? filename : "exam-ai-settings.json";
            final String payload = json != null ? json : "";
            runOnUiThread(() -> {
                try {
                    pendingExportJson = payload;
                    Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                    i.addCategory(Intent.CATEGORY_OPENABLE);
                    i.setType("application/json");
                    i.putExtra(Intent.EXTRA_TITLE, name);
                    startActivityForResult(i, REQ_EXPORT);
                } catch (Exception e) {
                    pendingExportJson = null;
                    Toast.makeText(MainActivity.this, "無法匯出：" + e.getMessage(), Toast.LENGTH_LONG).show();
                }
            });
        }
    }
}
