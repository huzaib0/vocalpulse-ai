package com.voxcraft.voicestudio;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(VocalPulsePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
