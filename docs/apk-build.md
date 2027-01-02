# Build the Android APK (for Razorpay payment testing)

Razorpay uses a native module, so the Pay button cannot work in Expo Go.
It works in an installed APK build. The Razorpay config plugin
(`plugins/withRazorpay.js`, wired in `app.config.js`) and the EAS `preview`
profile (`eas.json`: internal distribution, Android `buildType: apk`,
API URL pointing at the backup server) are already set up.

## One-time setup

```powershell
npm install -g eas-cli
eas login
```

Make sure `google-services.json` is present in the project root, or set it
as an EAS file variable named `GOOGLE_SERVICES_JSON` for the preview profile.

## Build the APK

```powershell
cd D:\Rojgar2\Rojgar-backup-test
git pull
eas build --platform android --profile preview
```

EAS prints a download link/QR when the build finishes. Install the APK on
the phone, sign in, and test: worker completes task -> employer confirms ->
Pay button opens Razorpay checkout.

Notes:
- Free EAS builds can queue; no paid plan is required for this profile.
- The preview APK talks to `https://rojgar-1-xf21.onrender.com/api`
  (free backup server; first request after idle can take ~1 minute).
- For Play Store later use `eas build --platform android --profile production`
  (AAB), after pointing the API URL at the final production server.
