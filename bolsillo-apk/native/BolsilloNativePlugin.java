package com.jc.bolsillo;

import android.content.Intent;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Puente nativo de Bolsillo: notificaciones de pagos y huella. */
@CapacitorPlugin(name = "BolsilloNative")
public class BolsilloNativePlugin extends Plugin {
    static final int AUTH = BiometricManager.Authenticators.BIOMETRIC_WEAK | BiometricManager.Authenticators.DEVICE_CREDENTIAL;

    @PluginMethod
    public void status(PluginCall call) {
        JSObject r = new JSObject();
        r.put("listener", NotifListener.activo(getContext()));
        r.put("biometric", BiometricManager.from(getContext()).canAuthenticate(AUTH) == BiometricManager.BIOMETRIC_SUCCESS);
        call.resolve(r);
    }

    @PluginMethod
    public void openListenerSettings(PluginCall call) {
        Intent i = new Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS");
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    @PluginMethod
    public void take(PluginCall call) {
        JSObject r = new JSObject();
        r.put("items", NotifListener.tomarTodo(getContext()));
        call.resolve(r);
    }

    @PluginMethod
    public void biometric(PluginCall call) {
        final String reason = call.getString("reason", "Desbloquea Bolsillo");
        getActivity().runOnUiThread(() -> {
            try {
                BiometricPrompt p = new BiometricPrompt((FragmentActivity) getActivity(), ContextCompat.getMainExecutor(getContext()),
                        new BiometricPrompt.AuthenticationCallback() {
                            @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) { call.resolve(); }
                            @Override public void onAuthenticationError(int code, CharSequence msg) { call.reject(String.valueOf(msg), String.valueOf(code)); }
                        });
                BiometricPrompt.PromptInfo info = new BiometricPrompt.PromptInfo.Builder()
                        .setTitle("Bolsillo").setSubtitle(reason).setAllowedAuthenticators(AUTH).build();
                p.authenticate(info);
            } catch (Exception e) { call.reject(e.getMessage()); }
        });
    }
}
