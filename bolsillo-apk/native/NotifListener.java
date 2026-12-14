package com.jc.bolsillo;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import androidx.core.app.NotificationCompat;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;

/** Lee las notificaciones de Yape, Plin y bancos que traen un monto, y las guarda para que Bolsillo las registre. */
public class NotifListener extends NotificationListenerService {
    static final String PREF = "bolsillo_capturas";
    static final Pattern PKG = Pattern.compile("yape|bcp|bbva|interbank|scotiabank|banbif|pichincha|nacion|caja|banco|bank|plin|tunki|bim|agora|izipay|niubiz|ligo|mibanco|falabella|ripley", Pattern.CASE_INSENSITIVE);
    static final Pattern MONEY = Pattern.compile("(S/\\.?|S\\.\\s?|US\\$|PEN|USD)\\s*\\d", Pattern.CASE_INSENSITIVE);

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        try {
            String pkg = sbn.getPackageName();
            if (pkg == null || pkg.equals(getPackageName()) || !PKG.matcher(pkg).find()) return;
            Notification n = sbn.getNotification();
            if ((n.flags & Notification.FLAG_GROUP_SUMMARY) != 0) return;
            Bundle ex = n.extras;
            CharSequence t = ex.getCharSequence(Notification.EXTRA_TITLE);
            CharSequence x = ex.getCharSequence(Notification.EXTRA_BIG_TEXT);
            if (x == null) x = ex.getCharSequence(Notification.EXTRA_TEXT);
            String title = t == null ? "" : t.toString();
            String text = x == null ? "" : x.toString();
            if (!MONEY.matcher(title + " " + text).find()) return;
            String key = sbn.getKey() + "|" + (title + "|" + text).hashCode();
            if (!guardar(this, key, pkg, title, text, sbn.getPostTime())) return;
            avisar(text.isEmpty() ? title : text, key.hashCode());
        } catch (Exception ignored) { }
    }

    static synchronized boolean guardar(Context c, String key, String pkg, String title, String text, long time) throws Exception {
        SharedPreferences p = c.getSharedPreferences(PREF, MODE_PRIVATE);
        JSONArray a = new JSONArray(p.getString("items", "[]"));
        for (int i = 0; i < a.length(); i++) if (key.equals(a.getJSONObject(i).optString("key"))) return false;
        String seen = p.getString("seen", "");
        if (seen.contains("[" + key + "]")) return false;
        JSONObject o = new JSONObject();
        o.put("key", key); o.put("pkg", pkg); o.put("title", title); o.put("text", text); o.put("time", time);
        a.put(o);
        while (a.length() > 100) a.remove(0);
        String s2 = seen + "[" + key + "]";
        if (s2.length() > 20000) s2 = s2.substring(s2.length() - 15000);
        p.edit().putString("items", a.toString()).putString("seen", s2).apply();
        return true;
    }

    static synchronized JSONArray tomarTodo(Context c) {
        SharedPreferences p = c.getSharedPreferences(PREF, MODE_PRIVATE);
        JSONArray a;
        try { a = new JSONArray(p.getString("items", "[]")); } catch (Exception e) { a = new JSONArray(); }
        p.edit().putString("items", "[]").apply();
        return a;
    }

    static boolean activo(Context c) {
        String s = Settings.Secure.getString(c.getContentResolver(), "enabled_notification_listeners");
        return s != null && s.contains(c.getPackageName());
    }

    private void avisar(String texto, int id) {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        if (Build.VERSION.SDK_INT >= 26) {
            nm.createNotificationChannel(new NotificationChannel("capturas", "Pagos detectados", NotificationManager.IMPORTANCE_DEFAULT));
        }
        Intent i = new Intent(this, MainActivity.class).putExtra("go", "capturas")
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, 7, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder b = new NotificationCompat.Builder(this, "capturas")
                .setSmallIcon(getApplicationInfo().icon)
                .setContentTitle("Pago detectado: toca para registrarlo")
                .setContentText(texto)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(texto))
                .setAutoCancel(true)
                .setContentIntent(pi);
        try { nm.notify(id, b.build()); } catch (SecurityException ignored) { }
    }
}
