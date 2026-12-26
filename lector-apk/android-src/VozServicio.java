package com.jc.lector;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioTrack;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import android.util.Base64;
import android.util.Log;
import java.util.Locale;

/** Lee el libro en voz alta aunque la pantalla esté apagada, con controles en la pantalla de bloqueo y en los audífonos. */
public class VozServicio extends Service {
    static class Cola {
        String[] t = {}; int k = 0; int[] caps = {}; String[] nombres = {};
        float vel = 1f; String voz = "", lang = "es-MX", libro = "", portada = null;
        int parar = -1; long dormir = 0;
    }

    static volatile VozServicio yo;
    static volatile boolean suena = false;
    static volatile Cola cola;
    private static final String CANAL = "voz";
    private static final int ID = 71;

    private Cola q;
    private int ficha = 0;               // cambia con cada orden: los avisos de una orden anterior se ignoran
    private boolean porLlamada = false;  // la pausa la causó otra app y se puede reanudar sola
    private MediaSession sesion;
    private AudioManager audio;
    private AudioFocusRequest foco;
    private PowerManager.WakeLock despierto;
    private Bitmap arte;
    private int capAviso = -2;
    private final Handler h = new Handler(Looper.getMainLooper());

    private final AudioManager.OnAudioFocusChangeListener oido = c -> h.post(() -> {
        if (c == AudioManager.AUDIOFOCUS_GAIN) { if (porLlamada) { porLlamada = false; seguir(); } }
        else if (c == AudioManager.AUDIOFOCUS_LOSS) { porLlamada = false; pausar(false); }
        else if (suena) { pausar(false); porLlamada = true; }
    });
    private final BroadcastReceiver ruido = new BroadcastReceiver() {
        @Override public void onReceive(Context c, Intent i) { porLlamada = false; pausar(true); }   // se desconectaron los audífonos
    };
    private final Runnable cerrarSolo = this::terminar;

    int k() { return q == null ? 0 : q.k; }

    @Override public IBinder onBind(Intent i) { return null; }

    @Override
    public void onCreate() {
        super.onCreate();
        yo = this;
        audio = (AudioManager) getSystemService(AUDIO_SERVICE);
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel c = new NotificationChannel(CANAL, "Lectura en voz alta", NotificationManager.IMPORTANCE_LOW);
            c.setShowBadge(false); c.setSound(null, null);
            ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).createNotificationChannel(c);
        }
        sesion = new MediaSession(this, "Lector");
        sesion.setCallback(new MediaSession.Callback() {
            @Override public void onPlay() { seguir(); }
            @Override public void onPause() { pausar(true); }
            @Override public void onStop() { terminar(); }
            @Override public void onSkipToNext() { capitulo(1); }
            @Override public void onSkipToPrevious() { capitulo(-1); }
            @Override public void onRewind() { ir(q.k - 3, true); }
            @Override public void onFastForward() { ir(q.k + 3, true); }
            @Override public void onCustomAction(String a, Bundle e) { if ("repetir".equals(a)) ir(q.k - 3, true); }
        }, h);
        sesion.setActive(true);
        IntentFilter f = new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(ruido, f, Context.RECEIVER_NOT_EXPORTED); else registerReceiver(ruido, f);
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        despierto = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "lector:voz"); despierto.setReferenceCounted(false);
    }

    @Override
    public int onStartCommand(Intent i, int flags, int id) {
        String a = i == null ? null : i.getAction();
        if ("iniciar".equals(a) && cola != null) {
            q = cola; cola = null; capAviso = -2; arte = null;
            if (q.portada != null) try { byte[] b = Base64.decode(q.portada, Base64.DEFAULT); arte = BitmapFactory.decodeByteArray(b, 0, b.length); } catch (Exception e) { /* sin portada */ }
            primerPlano();
            hablar();
        } else if (q == null) { primerPlano(); terminar(); }
        else if ("pp".equals(a)) { if (suena) pausar(true); else seguir(); }
        else if ("ant".equals(a)) ir(q.k - 3, true);
        else if ("sig".equals(a)) ir(q.k + 3, true);
        else if ("fin".equals(a)) terminar();
        return START_NOT_STICKY;
    }

    /* ---------------- motor ---------------- */
    private boolean pedirAudio() {
        if (audio == null) return true;
        if (Build.VERSION.SDK_INT >= 26) {
            if (foco == null) foco = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(atributos()).setWillPauseWhenDucked(true).setOnAudioFocusChangeListener(oido, h).build();
            return audio.requestAudioFocus(foco) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
        }
        return audio.requestAudioFocus(oido, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
    }

    private static AudioAttributes atributos() {
        return new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build();
    }

    // El sonido sale del motor de voz, que es otra app. Android entrega los botones de los audífonos a la app
    // que está sonando, así que el Lector mantiene una pista en silencio mientras lee.
    private AudioTrack mudo;
    private void presencia(boolean on) {
        try {
            if (on) {
                if (mudo == null) {
                    int hz = 8000; short[] z = new short[hz];
                    mudo = new AudioTrack(atributos(), new AudioFormat.Builder().setSampleRate(hz).setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build(), hz * 2, AudioTrack.MODE_STATIC, AudioManager.AUDIO_SESSION_ID_GENERATE);
                    mudo.write(z, 0, hz); mudo.setLoopPoints(0, hz, -1);
                }
                mudo.play();
            } else if (mudo != null) mudo.pause();
        } catch (Exception e) { Log.w("Lector", "pista en silencio", e); }
    }

    private void hablar() {
        if (q == null) return;
        if (q.k >= q.t.length) { LectorNativo.evento("final", q.k, -1); terminar(); return; }
        final int f = ++ficha;
        LectorNativo.conVoz(this, () -> {
            if (f != ficha || q == null || yo != this) return;
            final TextToSpeech t = LectorNativo.tts;
            if (t == null) { LectorNativo.evento("error", q.k, -1); terminar(); return; }
            if (!pedirAudio()) { suena = false; LectorNativo.evento("pausa", q.k, -1); pintar(); return; }
            t.setAudioAttributes(atributos());
            t.setSpeechRate(q.vel);
            boolean ok = false;
            if (q.voz != null && !q.voz.isEmpty()) try { for (Voice v : t.getVoices()) if (v.getName().equals(q.voz)) { ok = t.setVoice(v) == TextToSpeech.SUCCESS; break; } } catch (Exception e) { /* se usa el idioma */ }
            if (!ok) t.setLanguage(Locale.forLanguageTag(q.lang));
            t.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override public void onStart(String id) { h.post(() -> empezo(id)); }
                @Override public void onDone(String id) { h.post(() -> acabo(id)); }
                @Override public void onError(String id) { h.post(() -> fallo(id)); }
                @Override public void onError(String id, int cod) { h.post(() -> fallo(id)); }
                @Override public void onRangeStart(String id, int a, int z, int cuadro) { h.post(() -> { int n = indice(id); if (n >= 0 && q != null && n == q.k) LectorNativo.evento("rango", n, a); }); }
            });
            suena = true; presencia(true);
            h.removeCallbacks(cerrarSolo);
            if (!despierto.isHeld()) despierto.acquire(6 * 3600 * 1000L);
            int r = t.speak(q.t[q.k], TextToSpeech.QUEUE_FLUSH, null, f + ":" + q.k);
            if (r != TextToSpeech.SUCCESS) { fallo(f + ":" + q.k); return; }
            if (puede(q.k + 1)) t.speak(q.t[q.k + 1], TextToSpeech.QUEUE_ADD, null, f + ":" + (q.k + 1));
            pintar();
        });
    }

    private boolean puede(int n) { return n < q.t.length && n != q.parar; }
    private int indice(String id) { try { String[] p = id.split(":"); return Integer.parseInt(p[0]) == ficha ? Integer.parseInt(p[1]) : -1; } catch (Exception e) { return -1; } }

    private void empezo(String id) {
        int n = indice(id); if (n < 0 || q == null) return;
        q.k = n;
        if (q.dormir > 0 && System.currentTimeMillis() >= q.dormir) { q.dormir = 0; pausar(true); LectorNativo.evento("dormir", n, -1); return; }
        LectorNativo.evento("frase", n, -1);
        if (cap() != capAviso) pintar();
    }

    private void acabo(String id) {
        int n = indice(id); if (n < 0 || q == null) return;
        if (n + 1 >= q.t.length) { LectorNativo.evento("final", n, -1); terminar(); return; }
        if (n + 1 == q.parar) { q.parar = -1; q.k = n + 1; pausar(true); LectorNativo.evento("capitulo", n + 1, -1); return; }
        // la siguiente ya está en la cola; se agrega la que viene después para que no haya silencios
        if (puede(n + 2) && LectorNativo.tts != null) LectorNativo.tts.speak(q.t[n + 2], TextToSpeech.QUEUE_ADD, null, ficha + ":" + (n + 2));
    }

    private void fallo(String id) {
        int n = indice(id); if (n < 0 || q == null) return;
        Log.w("Lector", "voz: falló la frase " + n);
        LectorNativo.evento("error", n, -1); terminar();
    }

    private void callar() { ficha++; try { if (LectorNativo.tts != null) LectorNativo.tts.stop(); } catch (Exception e) { /* motor cerrado */ } }

    void pausar(boolean aviso) {
        if (!suena) { porLlamada = false; return; }
        suena = false; callar(); presencia(false);
        if (despierto.isHeld()) despierto.release();
        LectorNativo.evento("pausa", k(), -1); pintar();
        h.removeCallbacks(cerrarSolo); h.postDelayed(cerrarSolo, 30 * 60 * 1000L);
    }

    void seguir() { porLlamada = false; if (q == null || suena) return; LectorNativo.evento("sigue", q.k, -1); hablar(); }

    void ir(int n, boolean sonar) {
        if (q == null) return;
        q.k = Math.max(0, Math.min(q.t.length - 1, n));
        if (suena || sonar) hablar(); else { LectorNativo.evento("frase", q.k, -1); pintar(); }
    }

    void ajustar(float vel, String voz, String lang) { if (q == null) return; q.vel = vel; q.voz = voz; q.lang = lang; if (suena) hablar(); }
    void dormir(long hasta, int parar) {
        if (q == null) return; int s = q.k + 1; boolean rehacer = parar != q.parar && (parar == s || q.parar == s);   // la frase siguiente ya estaba en la cola, o faltaba
        q.dormir = hasta; q.parar = parar; if (suena && rehacer) hablar();
    }

    private int cap() { int c = -1; if (q != null) for (int i = 0; i < q.caps.length && q.caps[i] <= q.k; i++) c = i; return c; }
    void capitulo(int d) {
        if (q == null || q.caps.length == 0) return; int c = cap();
        if (d < 0) { if (c >= 0 && q.k - q.caps[c] > 2) ir(q.caps[c], true); else ir(c > 0 ? q.caps[c - 1] : 0, true); }
        else if (c + 1 < q.caps.length) ir(q.caps[c + 1], true);
    }

    /* ---------------- aviso con controles ---------------- */
    private PendingIntent orden(String a, int n) {
        return PendingIntent.getService(this, n, new Intent(this, VozServicio.class).setAction(a), PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0));
    }

    private Notification aviso() {
        capAviso = cap();
        String c = q != null && capAviso >= 0 && capAviso < q.nombres.length ? q.nombres[capAviso] : "Lectura en voz alta", libro = q == null ? "Lector" : q.libro;
        MediaMetadata.Builder m = new MediaMetadata.Builder().putString(MediaMetadata.METADATA_KEY_TITLE, c).putString(MediaMetadata.METADATA_KEY_ARTIST, libro);
        if (arte != null) m.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, arte);
        sesion.setMetadata(m.build());
        sesion.setPlaybackState(new PlaybackState.Builder()
            .setActions(PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_PLAY_PAUSE | PlaybackState.ACTION_STOP | PlaybackState.ACTION_SKIP_TO_NEXT | PlaybackState.ACTION_SKIP_TO_PREVIOUS | PlaybackState.ACTION_REWIND | PlaybackState.ACTION_FAST_FORWARD)
            .addCustomAction(new PlaybackState.CustomAction.Builder("repetir", "Repetir tres frases", R.drawable.ic_ant).build())
            .setState(suena ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED, PlaybackState.PLAYBACK_POSITION_UNKNOWN, 1f).build());
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CANAL) : new Notification.Builder(this);
        Intent abre = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        b.setSmallIcon(R.drawable.ic_aviso).setContentTitle(c).setContentText(libro).setShowWhen(false).setOngoing(suena)
            .setVisibility(Notification.VISIBILITY_PUBLIC).setCategory(Notification.CATEGORY_TRANSPORT)
            .setContentIntent(PendingIntent.getActivity(this, 9, abre, PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0)))
            .setDeleteIntent(orden("fin", 5))
            .addAction(new Notification.Action.Builder(R.drawable.ic_ant, "Repetir", orden("ant", 1)).build())
            .addAction(new Notification.Action.Builder(suena ? R.drawable.ic_pausa : R.drawable.ic_sigue, suena ? "Pausar" : "Seguir", orden("pp", 2)).build())
            .addAction(new Notification.Action.Builder(R.drawable.ic_sig, "Avanzar", orden("sig", 3)).build())
            .addAction(new Notification.Action.Builder(R.drawable.ic_fin, "Terminar", orden("fin", 4)).build())
            .setStyle(new Notification.MediaStyle().setMediaSession(sesion.getSessionToken()).setShowActionsInCompactView(0, 1, 2));
        if (arte != null) b.setLargeIcon(arte);
        return b.build();
    }

    private void primerPlano() {
        if (Build.VERSION.SDK_INT >= 29) startForeground(ID, aviso(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK); else startForeground(ID, aviso());
    }

    private void pintar() { if (yo == this) ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).notify(ID, aviso()); }

    void terminar() {
        boolean habia = q != null; int n = k();
        suena = false; callar(); q = null;
        if (mudo != null) { try { mudo.release(); } catch (Exception e) { /* ya liberada */ } mudo = null; }
        h.removeCallbacksAndMessages(null);
        if (despierto != null && despierto.isHeld()) despierto.release();
        if (audio != null) { if (Build.VERSION.SDK_INT >= 26) { if (foco != null) audio.abandonAudioFocusRequest(foco); } else audio.abandonAudioFocus(oido); }
        if (habia) LectorNativo.evento("fin", n, -1);
        if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_REMOVE); else stopForeground(true);
        stopSelf();
    }

    @Override public void onTaskRemoved(Intent i) { terminar(); }

    @Override
    public void onDestroy() {
        suena = false; if (yo == this) yo = null;
        try { unregisterReceiver(ruido); } catch (Exception e) { /* no registrado */ }
        if (sesion != null) { sesion.setActive(false); sesion.release(); }
        if (despierto != null && despierto.isHeld()) despierto.release();
        super.onDestroy();
    }
}
