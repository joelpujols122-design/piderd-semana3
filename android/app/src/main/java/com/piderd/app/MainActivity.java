package com.piderd.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(PideRDBluetoothPlugin.class);
        registerPlugin(PideRDLocationSettingsPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
