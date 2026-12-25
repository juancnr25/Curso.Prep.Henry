package com.jc.david;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Parcelable;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.provider.OpenableColumns;
import android.webkit.MimeTypeMap;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.ArrayList;

/**
 * Lo que la web no puede hacer sola:
 *  - take(): entrega a David lo que llegó con «Compartir» desde otra app o desde un acceso directo del ícono.
 *  - print(): abre la impresión de Android, que guarda la conversación como PDF con ecuaciones y diagramas.
 */
@CapacitorPlugin(name = "DavidNative")
public class DavidNativePlugin extends Plugin {
    private static final long MAX_BYTES = 80L * 1024 * 1024;
    private Intent pending;

    @Override
    public void load() {
        // savedInstanceState no se conoce aquí: el intent se vacía al entregarlo para no repetirlo si Android recrea la pantalla.
        keep(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        if (keep(intent)) notifyListeners("incoming", new JSObject());
    }

    private synchronized boolean keep(Intent i) {
        if (i == null || i.getAction() == null) return false;
        if ((i.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return false;
        String a = i.getAction();
        boolean mine = Intent.ACTION_SEND.equals(a) || Intent.ACTION_SEND_MULTIPLE.equals(a)
            || (Intent.ACTION_VIEW.equals(a) && i.getData() != null && "david".equals(i.getData().getScheme()));
        if (mine) pending = i;
        return mine;
    }

    @PluginMethod
    public void take(PluginCall call) {
        Intent i;
        synchronized (this) { i = pending; pending = null; }
        JSObject out = new JSObject();
        if (i == null) { call.resolve(out); return; }
        if (getActivity() != null) getActivity().setIntent(new Intent(Intent.ACTION_MAIN));
        if (Intent.ACTION_VIEW.equals(i.getAction())) { out.put("go", i.getData().getHost()); call.resolve(out); return; }

        CharSequence text = i.getCharSequenceExtra(Intent.EXTRA_TEXT);
        if (text != null) out.put("text", text.toString());
        ArrayList<Uri> uris = new ArrayList<>();
        try {
            if (Intent.ACTION_SEND_MULTIPLE.equals(i.getAction())) {
                ArrayList<Parcelable> l = i.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
                if (l != null) for (Parcelable p : l) if (p instanceof Uri) uris.add((Uri) p);
            } else {
                Parcelable p = i.getParcelableExtra(Intent.EXTRA_STREAM);
                if (p instanceof Uri) uris.add((Uri) p);
            }
        } catch (Exception ignored) { }
        File dir = new File(getContext().getCacheDir(), "compartido");
        File[] old = dir.listFiles();
        if (old != null) for (File f : old) f.delete();
        dir.mkdirs();
        JSArray files = new JSArray();
        int n = 0;
        for (Uri u : uris) {
            if (n >= 20) break;
            // Solo contenido que otra app comparte; nunca rutas de archivos internas.
            if (!ContentResolver.SCHEME_CONTENT.equals(u.getScheme()) || (getContext().getPackageName() + ".fileprovider").equals(u.getAuthority())) { out.put("failed", true); continue; }
            JSObject f = copy(u, new File(dir, "f" + n), i.getType());
            if (f == null) { out.put("failed", true); continue; }
            files.put(f);
            n++;
        }
        out.put("files", files);
        call.resolve(out);
    }

    private JSObject copy(Uri u, File dest, String fallbackMime) {
        ContentResolver cr = getContext().getContentResolver();
        try (InputStream in = cr.openInputStream(u); FileOutputStream os = new FileOutputStream(dest)) {
            if (in == null) return null;
            byte[] buf = new byte[65536];
            long total = 0;
            int r;
            while ((r = in.read(buf)) > 0) {
                total += r;
                if (total > MAX_BYTES) { dest.delete(); return null; }
                os.write(buf, 0, r);
            }
            String mime = cr.getType(u);
            if (mime == null) mime = fallbackMime == null ? "" : fallbackMime;
            String name = null;
            try (Cursor c = cr.query(u, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
                if (c != null && c.moveToFirst()) name = c.getString(0);
            } catch (Exception ignored) { }
            if (name == null || name.isEmpty()) name = "archivo";
            String ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime);
            if (name.indexOf('.') < 0 && ext != null) name = name + "." + ext;
            JSObject o = new JSObject();
            o.put("path", dest.getAbsolutePath());
            o.put("name", name);
            o.put("mime", mime);
            return o;
        } catch (Exception e) {
            dest.delete();
            return null;
        }
    }

    @PluginMethod
    public void print(PluginCall call) {
        final String name = call.getString("name", "David");
        getActivity().runOnUiThread(() -> {
            try {
                PrintManager pm = (PrintManager) getActivity().getSystemService(Context.PRINT_SERVICE);
                PrintAttributes at = new PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4).build();
                pm.print(name, getBridge().getWebView().createPrintDocumentAdapter(name), at);
                call.resolve();
            } catch (Exception e) {
                call.reject("No se pudo abrir la impresión");
            }
        });
    }
}
