const fs = require('node:fs');
const path = require('node:path');
const { withDangerousMod } = require('@expo/config-plugins');

const RAZORPAY_PROGUARD_MARKER = '# react-native-razorpay';
const RAZORPAY_PROGUARD_RULES = `${RAZORPAY_PROGUARD_MARKER}
-keepattributes *Annotation*
-dontwarn com.razorpay.**
-keep class com.razorpay.** { *; }
-optimizations !method/inlining/
-keepclasseswithmembers class * {
  public void onPayment*(...);
}
`;

// react-native-razorpay@3.x supports React Native autolinking (including New Architecture TurboModules).
// Do NOT manually add settings.gradle, app/build.gradle, or MainApplication entries, or RazorpayPackage
// gets registered twice and crashes the app on startup.
function withRazorpay(config) {
  return withDangerousMod(config, [
    'android',
    async (mod) => {
      const proguardPath = path.join(mod.modRequest.platformProjectRoot, 'app', 'proguard-rules.pro');
      if (!fs.existsSync(proguardPath)) return mod;
      const contents = await fs.promises.readFile(proguardPath, 'utf8');
      if (!contents.includes(RAZORPAY_PROGUARD_MARKER)) {
        const separator = contents.endsWith('\n') ? '\n' : '\n\n';
        await fs.promises.writeFile(proguardPath, `${contents}${separator}${RAZORPAY_PROGUARD_RULES}`, 'utf8');
      }
      return mod;
    },
  ]);
}

module.exports = withRazorpay;
