package com.jc.david;

import android.os.Bundle;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;

/**
 * MIUI agranda mucho las letras del WebView según el tamaño de fuente del sistema.
 * David tiene su propio control de tamaño en Ajustes, así que aquí se fija el zoom de texto en 100 %.
 */
public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(DavidNativePlugin.class);
        super.onCreate(savedInstanceState);
        WebView w = getBridge() == null ? null : getBridge().getWebView();
        if (w != null) w.getSettings().setTextZoom(100);
    }

    @Override
    public void onResume() {
        super.onResume();
        // Si cambias el tamaño de fuente del sistema con la app abierta, se vuelve a fijar.
        WebView w = getBridge() == null ? null : getBridge().getWebView();
        if (w != null) w.getSettings().setTextZoom(100);
    }
}
