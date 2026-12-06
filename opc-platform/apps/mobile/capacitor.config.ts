import type { CapacitorConfig } from '@capacitor/cli';
import { KeyboardResize } from '@capacitor/keyboard';

const config: CapacitorConfig = {
  appId: 'com.buddy.android',
  appName: 'Buddy',
  webDir: 'dist',
  android: {
    // Allow HTTP LAN connections to desktop Buddy on local Wi-Fi (E2EE is enforced at application layer).
    allowMixedContent: true,
  },
  server: {
    // Use https scheme on Android WebView so `crypto.subtle` (Web Crypto E2EE) is ALWAYS in a secure context!
    androidScheme: 'https',
    cleartext: true,
  },
  plugins: {
    Keyboard: {
      resize: KeyboardResize.None,
      resizeOnFullScreen: false,
    },
    LocalNotifications: {
      smallIcon: 'ic_stat_buddy',
      iconColor: '#168352',
    },
  },
};

export default config;
