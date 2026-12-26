package com.jc.lector;

import android.os.Bundle;
import android.view.KeyEvent;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle estado) {
        registerPlugin(LectorNativo.class);
        super.onCreate(estado);
        if (LectorNativo.yo != null) LectorNativo.yo.prepararVentana();
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent e) {
        if (LectorNativo.yo != null && LectorNativo.yo.tecla(e)) return true;
        return super.dispatchKeyEvent(e);
    }
}
