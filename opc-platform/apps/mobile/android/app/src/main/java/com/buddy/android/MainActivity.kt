package com.buddy.android

import android.content.Intent
import android.os.Bundle
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        // Custom Capacitor plugins MUST be registered before super.onCreate(savedInstanceState).
        registerPlugin(BuddyNativePlugin::class.java)
        super.onCreate(savedInstanceState)
        BuddyNativePlugin.handleIncomingIntent(this, intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        BuddyNativePlugin.handleIncomingIntent(this, intent)
    }
}
