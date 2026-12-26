package com.jc.lector;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.graphics.Color;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.OpenableColumns;
import android.speech.tts.TextToSpeech;
import android.speech.tts.Voice;
import android.util.Base64;
import android.util.Log;
import android.view.Display;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;

/** Funciones de Android para el Lector: ventana, teclas, brillo, archivos, voz y vibración. */
@CapacitorPlugin(name = "LectorNativo")
public class LectorNativo extends Plugin {
    static LectorNativo yo;
    static TextToSpeech tts;
    static boolean ttsListo = false;
    private static final List<Runnable> esperan = new ArrayList<>();

    private boolean volumen = false;
    private JSObject bordes = null;
    private String accion = null;
    private final List<JSObject> entrada = new ArrayList<>();
    private final Handler ui = new Handler(Looper.getMainLooper());

    @Override
    public void load() {
        yo = this;
        WebView w = getBridge().getWebView();
        // La app reparte la letra grande del sistema por su cuenta: así nada se corta
        w.getSettings().setTextZoom(100);
        w.setBackgroundColor(Color.BLACK);
        w.setOverScrollMode(View.OVER_SCROLL_NEVER);
        w.addJavascriptInterface(new Sis(), "LectorSis");
    }

    /** Datos que la página necesita antes de dibujarse. */
    class Sis {
        @JavascriptInterface
        public String info() {
            JSObject o = new JSObject();
            o.put("escala", getContext().getResources().getConfiguration().fontScale);
            o.put("sdk", Build.VERSION.SDK_INT);
            o.put("marca", Build.MANUFACTURER);
            o.put("modelo", Build.MODEL);
            if (bordes != null) o.put("bordes", bordes);
            return o.toString();
        }
    }

    /* ---------------- Ventana ---------------- */
    void prepararVentana() {
        final Activity a = getActivity();
        final Window v = a.getWindow();
        WindowCompat.setDecorFitsSystemWindows(v, false);
        v.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        v.setStatusBarColor(Color.TRANSPARENT);
        v.setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= 29) {
            v.setStatusBarContrastEnforced(false);
            v.setNavigationBarContrastEnforced(false);
        }
        v.getDecorView().setBackgroundColor(Color.BLACK);
        WindowManager.LayoutParams p = v.getAttributes();
        if (Build.VERSION.SDK_INT >= 28) p.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        v.setAttributes(p);
        fluidez(v);
        colorBarras(false);

        final View raiz = a.findViewById(android.R.id.content);
        ViewCompat.setOnApplyWindowInsetsListener(raiz, (vista, ins) -> {
            Insets s = ins.getInsetsIgnoringVisibility(WindowInsetsCompat.Type.systemBars());
            Insets c = ins.getInsets(WindowInsetsCompat.Type.displayCutout());
            boolean tecl = ins.isVisible(WindowInsetsCompat.Type.ime());
            int alto = tecl ? ins.getInsets(WindowInsetsCompat.Type.ime()).bottom : 0;
            View w = getBridge().getWebView();
            if (w.getLayoutParams() instanceof ViewGroup.MarginLayoutParams) {
                ViewGroup.MarginLayoutParams m = (ViewGroup.MarginLayoutParams) w.getLayoutParams();
                if (m.bottomMargin != alto) { m.bottomMargin = alto; w.setLayoutParams(m); }
            }
            float d = a.getResources().getDisplayMetrics().density;
            JSObject o = new JSObject();
            o.put("st", s.top / d); o.put("sb", tecl ? 0 : s.bottom / d); o.put("sl", s.left / d); o.put("sr", s.right / d);
            o.put("ct", c.top / d); o.put("cb", c.bottom / d); o.put("cl", c.left / d); o.put("cr", c.right / d);
            o.put("teclado", tecl);
            if (bordes == null || !bordes.toString().equals(o.toString())) { bordes = o; notifyListeners("bordes", o, true); }
            return WindowInsetsCompat.CONSUMED;
        });
        ViewCompat.requestApplyInsets(raiz);
    }

    /** Pide la frecuencia más alta que la pantalla ofrece a la misma resolución (120 Hz en el Xiaomi 12). */
    private void fluidez(Window v) {
        if (Build.VERSION.SDK_INT < 23) return;
        try {
            Display d = getActivity().getWindowManager().getDefaultDisplay();
            Display.Mode hoy = d.getMode(), mejor = hoy;
            for (Display.Mode m : d.getSupportedModes()) {
                if (m.getPhysicalWidth() == hoy.getPhysicalWidth() && m.getPhysicalHeight() == hoy.getPhysicalHeight() && m.getRefreshRate() > mejor.getRefreshRate() + .5f) mejor = m;
            }
            WindowManager.LayoutParams p = v.getAttributes();
            p.preferredDisplayModeId = mejor.getModeId();
            v.setAttributes(p);
        } catch (Exception e) { Log.w("Lector", "fluidez", e); }
    }

    private WindowInsetsControllerCompat control() {
        Window v = getActivity().getWindow();
        return WindowCompat.getInsetsController(v, v.getDecorView());
    }

    private void colorBarras(boolean claro) {
        WindowInsetsControllerCompat c = control();
        c.setAppearanceLightStatusBars(claro);
        c.setAppearanceLightNavigationBars(claro);
    }

    @PluginMethod
    public void barras(PluginCall call) {
        final boolean ocultas = Boolean.TRUE.equals(call.getBoolean("ocultas", false)), claro = Boolean.TRUE.equals(call.getBoolean("claro", false));
        final String fondo = call.getString("fondo", "#000000");
        ui.post(() -> {
            try {
                colorBarras(claro);
                int c = Color.parseColor(fondo);
                getActivity().getWindow().getDecorView().setBackgroundColor(c);
                getBridge().getWebView().setBackgroundColor(c);
                WindowInsetsControllerCompat k = control();
                k.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                if (ocultas) k.hide(WindowInsetsCompat.Type.systemBars()); else k.show(WindowInsetsCompat.Type.systemBars());
            } catch (Exception e) { Log.w("Lector", "barras", e); }
            call.resolve();
        });
    }

    @PluginMethod
    public void brillo(PluginCall call) {
        final double x = call.getDouble("v", -1.0);
        ui.post(() -> {
            Window v = getActivity().getWindow();
            WindowManager.LayoutParams p = v.getAttributes();
            p.screenBrightness = x < 0 ? WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE : (float) Math.max(0.004, Math.min(1, x));
            v.setAttributes(p);
            call.resolve();
        });
    }

    @PluginMethod
    public void pantalla(PluginCall call) {
        final boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        ui.post(() -> {
            Window v = getActivity().getWindow();
            if (on) v.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); else v.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            call.resolve();
        });
    }

    /* ---------------- Botones de volumen ---------------- */
    @PluginMethod
    public void teclas(PluginCall call) { volumen = Boolean.TRUE.equals(call.getBoolean("on", false)); call.resolve(); }

    boolean tecla(KeyEvent e) {
        int k = e.getKeyCode();
        // Con audífonos de cable las órdenes llegan a la ventana y la página se las quedaba
        VozServicio s = VozServicio.yo;
        if (s != null && (k == KeyEvent.KEYCODE_HEADSETHOOK || k == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE || k == KeyEvent.KEYCODE_MEDIA_PLAY || k == KeyEvent.KEYCODE_MEDIA_PAUSE || k == KeyEvent.KEYCODE_MEDIA_NEXT || k == KeyEvent.KEYCODE_MEDIA_PREVIOUS)) {
            if (e.getAction() == KeyEvent.ACTION_DOWN && e.getRepeatCount() == 0) {
                if (k == KeyEvent.KEYCODE_MEDIA_NEXT) s.capitulo(1);
                else if (k == KeyEvent.KEYCODE_MEDIA_PREVIOUS) s.capitulo(-1);
                else if (k == KeyEvent.KEYCODE_MEDIA_PLAY || (k != KeyEvent.KEYCODE_MEDIA_PAUSE && !VozServicio.suena)) s.seguir();
                else s.pausar(true);
            }
            return true;
        }
        if (!volumen || (k != KeyEvent.KEYCODE_VOLUME_UP && k != KeyEvent.KEYCODE_VOLUME_DOWN)) return false;
        AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        if (VozServicio.suena || (am != null && am.isMusicActive())) return false;   // con música o voz, los botones siguen siendo de volumen
        if (e.getAction() == KeyEvent.ACTION_DOWN && e.getRepeatCount() == 0) {
            JSObject o = new JSObject(); o.put("d", k == KeyEvent.KEYCODE_VOLUME_DOWN ? 1 : -1);
            notifyListeners("volumen", o);
        }
        return true;
    }

    /* ---------------- Vibración corta y precisa ---------------- */
    @PluginMethod
    public void toque(PluginCall call) {
        int t = call.getInt("t", 0);
        try {
            Vibrator v = (Vibrator) getContext().getSystemService(Context.VIBRATOR_SERVICE);
            if (v != null && v.hasVibrator()) {
                if (Build.VERSION.SDK_INT >= 29) v.vibrate(VibrationEffect.createPredefined(t == 0 ? VibrationEffect.EFFECT_TICK : t == 1 ? VibrationEffect.EFFECT_CLICK : VibrationEffect.EFFECT_HEAVY_CLICK));
                else v.vibrate(t == 0 ? 6 : t == 1 ? 14 : 30);
            }
        } catch (Exception e) { Log.w("Lector", "toque", e); }
        call.resolve();
    }

    /* ---------------- Abrir libros desde otras apps y accesos directos ---------------- */
    @Override
    protected void handleOnNewIntent(Intent i) {
        super.handleOnNewIntent(i);
        if (i == null || i.getBooleanExtra("lector_visto", false) || (i.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
        final String a = i.getAction();
        final Uri d = i.getData();
        if (d != null && "lector".equals(d.getScheme())) {
            accion = d.getHost(); i.putExtra("lector_visto", true);
            JSObject o = new JSObject(); o.put("a", accion); notifyListeners("accion", o);
            return;
        }
        final List<Uri> l = new ArrayList<>();
        if (Intent.ACTION_VIEW.equals(a) && d != null) l.add(d);
        else if (Intent.ACTION_SEND.equals(a)) { Uri u = i.getParcelableExtra(Intent.EXTRA_STREAM); if (u != null) l.add(u); }
        else if (Intent.ACTION_SEND_MULTIPLE.equals(a)) { ArrayList<Uri> m = i.getParcelableArrayListExtra(Intent.EXTRA_STREAM); if (m != null) l.addAll(m); }
        if (l.isEmpty()) return;
        i.putExtra("lector_visto", true);
        final Context c = getContext();
        new Thread(() -> {
            int n = 0;
            for (Uri u : l) {
                try {
                    File dir = new File(c.getCacheDir(), "entrada/" + System.currentTimeMillis() + "-" + (n++)); dir.mkdirs();
                    File f = new File(dir, nombre(c, u));
                    try (InputStream in = c.getContentResolver().openInputStream(u); OutputStream out = new FileOutputStream(f)) {
                        byte[] b = new byte[65536]; int r; while (in != null && (r = in.read(b)) > 0) out.write(b, 0, r);
                    }
                    JSObject o = new JSObject(); o.put("nombre", f.getName()); o.put("ruta", Uri.fromFile(f).toString()); o.put("bytes", f.length());
                    synchronized (entrada) { entrada.add(o); }
                } catch (Exception e) { Log.w("Lector", "archivo", e); JSObject o = new JSObject(); o.put("nombre", String.valueOf(u.getLastPathSegment())); o.put("error", String.valueOf(e.getMessage())); synchronized (entrada) { entrada.add(o); } }
            }
            notifyListeners("archivos", new JSObject());
        }).start();
    }

    private static String nombre(Context c, Uri u) {
        String s = null;
        if ("content".equals(u.getScheme())) try (Cursor q = c.getContentResolver().query(u, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) { if (q != null && q.moveToFirst()) s = q.getString(0); } catch (Exception e) { /* sin nombre */ }
        if (s == null) s = u.getLastPathSegment();
        if (s == null) s = "documento";
        s = s.replaceAll("[/\\\\:*?\"<>|\\p{Cntrl}]", "_");
        if (!s.matches("(?i).*\\.(epub|pdf|docx|txt|md|markdown|html?|xhtml|json)$")) {
            String t = c.getContentResolver().getType(u); t = t == null ? "" : t;
            s += t.contains("epub") ? ".epub" : t.contains("pdf") ? ".pdf" : t.contains("wordprocessingml") ? ".docx" : t.contains("html") ? ".html" : t.contains("markdown") ? ".md" : t.startsWith("text/") ? ".txt" : "";
        }
        return s.length() > 120 ? s.substring(s.length() - 120) : s;
    }

    @PluginMethod
    public void archivos(PluginCall call) {
        JSArray a = new JSArray();
        synchronized (entrada) { for (JSObject o : entrada) a.put(o); entrada.clear(); }
        JSObject r = new JSObject(); r.put("lista", a); if (accion != null) { r.put("accion", accion); accion = null; }
        call.resolve(r);
    }

    @PluginMethod
    public void limpiar(PluginCall call) { borrar(new File(getContext().getCacheDir(), "entrada")); call.resolve(); }

    private static void borrar(File f) { File[] l = f.listFiles(); if (l != null) for (File x : l) borrar(x); f.delete(); }

    /* ---------------- Compartir y abrir enlaces ---------------- */
    @PluginMethod
    public void compartir(PluginCall call) {
        try {
            String texto = call.getString("texto"), datos = call.getString("datos"), titulo = call.getString("titulo", "Compartir");
            Intent i = new Intent(Intent.ACTION_SEND);
            if (datos != null) {
                File dir = new File(getContext().getCacheDir(), "compartir"); borrar(dir); dir.mkdirs();
                File f = new File(dir, call.getString("nombre", "lector"));
                try (OutputStream o = new FileOutputStream(f)) { o.write(Base64.decode(datos, Base64.DEFAULT)); }
                Uri u = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
                i.setType(call.getString("tipo", "application/octet-stream")); i.putExtra(Intent.EXTRA_STREAM, u);
                i.setClipData(ClipData.newRawUri("", u)); i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            } else i.setType("text/plain");
            if (texto != null) i.putExtra(Intent.EXTRA_TEXT, texto);
            Intent e = Intent.createChooser(i, titulo); e.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getActivity().startActivity(e);
            call.resolve();
        } catch (Exception e) { call.reject(String.valueOf(e.getMessage())); }
    }

    @PluginMethod
    public void abrir(PluginCall call) {
        try { getActivity().startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(call.getString("url", "")))); call.resolve(); }
        catch (ActivityNotFoundException e) { call.reject("No hay una app para abrir el enlace"); }
    }

    /* ---------------- Voz ---------------- */
    static void conVoz(final Context c, final Runnable r) {
        new Handler(Looper.getMainLooper()).post(() -> {
            if (tts != null && ttsListo) { r.run(); return; }
            esperan.add(r);
            if (tts != null) return;
            tts = new TextToSpeech(c.getApplicationContext(), estado -> new Handler(Looper.getMainLooper()).post(() -> {
                ttsListo = estado == TextToSpeech.SUCCESS;
                List<Runnable> l = new ArrayList<>(esperan); esperan.clear();
                if (!ttsListo) tts = null;
                for (Runnable x : l) x.run();
            }));
        });
    }

    @PluginMethod
    public void voces(PluginCall call) {
        conVoz(getContext(), () -> {
            JSArray a = new JSArray();
            if (tts != null) try {
                for (Voice v : tts.getVoices()) {
                    if (v.getFeatures() != null && v.getFeatures().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED)) continue;
                    JSObject o = new JSObject();
                    o.put("id", v.getName()); o.put("lang", v.getLocale().toLanguageTag()); o.put("local", !v.isNetworkConnectionRequired()); o.put("calidad", v.getQuality());
                    a.put(o);
                }
            } catch (Exception e) { Log.w("Lector", "voces", e); }
            JSObject r = new JSObject(); r.put("voces", a); r.put("motor", tts != null); call.resolve(r);
        });
    }

    @PluginMethod
    public void vozIniciar(PluginCall call) {
        try {
            VozServicio.Cola q = new VozServicio.Cola();
            JSONArray f = call.getArray("frases");
            q.t = new String[f.length()]; for (int i = 0; i < q.t.length; i++) q.t[i] = f.getString(i);
            JSONArray c = call.getArray("caps", new JSArray()); q.caps = new int[c.length()]; for (int i = 0; i < q.caps.length; i++) q.caps[i] = c.getInt(i);
            JSONArray n = call.getArray("nombres", new JSArray()); q.nombres = new String[n.length()]; for (int i = 0; i < q.nombres.length; i++) q.nombres[i] = n.getString(i);
            q.k = call.getInt("k", 0); q.vel = call.getFloat("vel", 1f); q.voz = call.getString("voz", ""); q.lang = call.getString("lang", "es-MX");
            q.libro = call.getString("libro", "Lector"); q.portada = call.getString("portada");
            q.parar = call.getInt("parar", -1); q.dormir = call.getData().optLong("dormir", 0);
            VozServicio.cola = q;
            ContextCompat.startForegroundService(getContext(), new Intent(getContext(), VozServicio.class).setAction("iniciar"));
            call.resolve();
        } catch (Exception e) { Log.w("Lector", "vozIniciar", e); call.reject(String.valueOf(e.getMessage())); }
    }

    /** que: pausa | sigue | ir | vel | dormir | fin */
    @PluginMethod
    public void vozOrden(PluginCall call) {
        final String q = call.getString("que", "");
        ui.post(() -> {
            VozServicio s = VozServicio.yo;
            if (s == null) { call.resolve(new JSObject().put("viva", false)); return; }
            switch (q) {
                case "pausa": s.pausar(true); break;
                case "sigue": s.seguir(); break;
                case "ir": s.ir(call.getInt("k", s.k()), Boolean.TRUE.equals(call.getBoolean("sonar", true))); break;
                case "ajustar": s.ajustar(call.getFloat("vel", 1f), call.getString("voz", ""), call.getString("lang", "es-MX")); break;
                case "dormir": s.dormir(call.getData().optLong("hasta", 0), call.getInt("parar", -1)); break;
                case "fin": s.terminar(); break;
                default: break;
            }
            call.resolve(new JSObject().put("viva", true));
        });
    }

    @PluginMethod
    public void vozEstado(PluginCall call) {
        JSObject o = new JSObject(); VozServicio s = VozServicio.yo;
        o.put("viva", s != null); o.put("suena", VozServicio.suena); if (s != null) o.put("k", s.k());
        call.resolve(o);
    }

    static void evento(String e, int k, int c) {
        LectorNativo p = yo; if (p == null) return;
        JSObject o = new JSObject(); o.put("e", e); o.put("k", k); if (c >= 0) o.put("c", c);
        p.notifyListeners("voz", o);
    }

    @Override
    protected void handleOnDestroy() {
        if (VozServicio.yo != null) VozServicio.yo.terminar();
        if (tts != null) { try { tts.shutdown(); } catch (Exception e) { /* ya cerrado */ } tts = null; ttsListo = false; }
        if (yo == this) yo = null;
    }
}
