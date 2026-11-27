package com.swviewer.mobile;

import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import com.getcapacitor.BridgeActivity;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;

/**
 * 主 Activity：注册 AndroidFileBridge JS 接口并接收外部 App 传入的 CAD 文件 Intent。
 */
public class MainActivity extends BridgeActivity {
    private static final int MAX_FILE_BYTES = 50 * 1024 * 1024;
    private volatile String pendingFileName = null;
    private volatile String pendingFileBase64 = null;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().addJavascriptInterface(new AndroidFileBridge(), "AndroidFileBridge");
        }
        handleIncomingIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIncomingIntent(intent);
        if (pendingFileBase64 != null && getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().post(() ->
                getBridge().getWebView().evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('android-open-file'));",
                    null
                )
            );
        }
    }

    private void handleIncomingIntent(Intent intent) {
        if (intent == null || !Intent.ACTION_VIEW.equals(intent.getAction())) {
            return;
        }
        Uri uri = intent.getData();
        if (uri == null) {
            return;
        }
        try (InputStream is = getContentResolver().openInputStream(uri)) {
            if (is == null) {
                return;
            }
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            int total = 0;
            int n;
            while ((n = is.read(buf)) != -1) {
                total += n;
                if (total > MAX_FILE_BYTES) {
                    return;
                }
                out.write(buf, 0, n);
            }
            pendingFileName = resolveDisplayName(uri);
            pendingFileBase64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
        } catch (Exception ignored) {
            pendingFileName = null;
            pendingFileBase64 = null;
        }
    }

    private String resolveDisplayName(Uri uri) {
        String name = null;
        try (Cursor cursor = getContentResolver().query(uri, null, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) {
                    name = cursor.getString(idx);
                }
            }
        } catch (Exception ignored) {
        }
        if (name == null || name.isEmpty()) {
            name = uri.getLastPathSegment();
        }
        return (name == null || name.isEmpty()) ? "model.step" : name;
    }

    /** 暴露给前端 src/android/intentBridge.ts 读取待加载文件 */
    public class AndroidFileBridge {
        @JavascriptInterface
        public boolean hasPendingFile() {
            return pendingFileBase64 != null;
        }

        @JavascriptInterface
        public String consumePendingFileName() {
            String name = pendingFileName;
            pendingFileName = null;
            return name;
        }

        @JavascriptInterface
        public String consumePendingFileBase64() {
            String b64 = pendingFileBase64;
            pendingFileBase64 = null;
            return b64;
        }
    }
}
