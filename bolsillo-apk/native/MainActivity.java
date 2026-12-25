package com.jc.bolsillo;

import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.ArrayList;

/** Recibe uno o varios vouchers desde "Compartir" (Yape, Plin, Galería) y los accesos directos del ícono. */
public class MainActivity extends BridgeActivity {
    private final Handler handler = new Handler(Looper.getMainLooper());

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(BolsilloNativePlugin.class);
        super.onCreate(savedInstanceState);
        // Respeta la letra grande del sistema, pero con tope de 115 % para que el diseño no se rompa
        WebView w = getBridge() == null ? null : getBridge().getWebView();
        if (w != null) {
            int zoom = Math.round(getResources().getConfiguration().fontScale * 100);
            w.getSettings().setTextZoom(Math.max(85, Math.min(zoom, 115)));
        }
        handle(getIntent(), true);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handle(intent, false);
    }

    private void handle(Intent intent, boolean coldStart) {
        if (intent == null) return;
        String js = null;
        String type = intent.getType();
        if (Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction()) && type != null && type.startsWith("image/")) {
            final ArrayList<Uri> uris = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (uris == null || uris.isEmpty()) return;
            final int total = Math.min(uris.size(), 30);
            // Fuera del hilo principal: reducir muchas fotos toma varios segundos
            new Thread(() -> {
                ArrayList<String> imgs = new ArrayList<>();
                for (int i = 0; i < total; i++) { String b = encode(uris.get(i)); if (b != null) imgs.add(b); }
                for (int i = 0; i < imgs.size(); i++) send("window.__bolsilloShare&&(window.__bolsilloShare('" + imgs.get(i) + "'," + imgs.size() + "),'ok')", (coldStart ? 900 : 200) + i * 60L, 0);
            }).start();
            return;
        }
        if (Intent.ACTION_SEND.equals(intent.getAction()) && type != null && type.startsWith("image/")) {
            Uri uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            String b64 = uri == null ? null : encode(uri);
            if (b64 != null) js = "window.__bolsilloShare&&(window.__bolsilloShare('" + b64 + "'),'ok')";
        } else if (intent.getStringExtra("go") != null) {
            String go = intent.getStringExtra("go").replaceAll("[^a-z]", "");
            js = "window.__bolsilloGo&&(window.__bolsilloGo('" + go + "'),'ok')";
        }
        if (js != null) send(js, coldStart ? 900 : 200, 0);
    }

    /** Reintenta hasta que la app web termine de cargar. */
    private void send(final String js, long delay, final int tries) {
        handler.postDelayed(() -> {
            WebView w = getBridge() == null ? null : getBridge().getWebView();
            if (w == null) {
                if (tries < 20) send(js, 500, tries + 1);
                return;
            }
            w.evaluateJavascript(js, r -> {
                if (!"\"ok\"".equals(r) && tries < 20) send(js, 500, tries + 1);
            });
        }, delay);
    }

    /** Reduce la imagen a 1600 px como máximo y la devuelve en JPEG base64. */
    private String encode(Uri uri) {
        try {
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            try (InputStream s = getContentResolver().openInputStream(uri)) { BitmapFactory.decodeStream(s, null, bounds); }
            int max = Math.max(bounds.outWidth, bounds.outHeight), k = 1;
            while (max / (k * 2) >= 1600) k *= 2;
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inSampleSize = k;
            Bitmap bmp;
            try (InputStream s = getContentResolver().openInputStream(uri)) { bmp = BitmapFactory.decodeStream(s, null, opts); }
            if (bmp == null) return null;
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            bmp.compress(Bitmap.CompressFormat.JPEG, 85, out);
            return Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
        } catch (Exception e) {
            return null;
        }
    }
}
