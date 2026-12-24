# Firebase and live-map setup

Email/password authentication and Realtime Database task sharing use the Firebase JavaScript SDK and work in Expo Go. Google sign-in and native location sharing require an installed development build; Google sign-in cannot run inside Expo Go.

## Configure the Firebase project

1. Create a Firebase project and register Android and iOS apps with the identifiers `com.rojgarsatthii.app`.
2. Download `google-services.json` and `GoogleService-Info.plist` into the repository root. They are intentionally gitignored.
3. Enable the Email/Password provider in Firebase Console under Authentication > Sign-in method. The app reads the Firebase client settings from `google-services.json`; keep that file local and do not commit it. The app can launch without this file, but sign-in requires it.
4. Create a Realtime Database, then select the same Firebase project in the Firebase CLI. The app reads the database URL from `google-services.json`; if that file has no `firebase_url`, set `EXPO_PUBLIC_FIREBASE_DATABASE_URL` before starting Expo. The database rules in `database.rules.json` let signed-in workers see open gigs and each participant see their own accepted/completed gigs.
5. Install the Firebase CLI if needed, authenticate, select the project, and deploy the database rules:

   ```powershell
   firebase login
   firebase use --add
   firebase deploy --only database
   ```

6. Enable the Google Routes API and billing in Google Cloud. Create a server API key restricted to the Routes API, then add it as a Firebase Functions secret and deploy:

   ```powershell
   firebase functions:secrets:set GOOGLE_ROUTES_API_KEY
   firebase deploy --only functions
   ```

   The Routes API key is used only by the Cloud Function; do not put it in the mobile app or commit it.

The Firebase Cloud Function source and its independent Node.js package live in `backend/`. Firebase CLI builds this folder before deployment.

## Configure Razorpay payments

The customer pays the fixed task payout after the assigned worker marks the task complete. Razorpay orders are created and verified by Firebase callable functions; the Key Secret is never sent to the app.

1. Enable Email/Password under Firebase Console > Authentication > Sign-in method. The app links its existing API sign-in to Firebase Auth so payment functions can verify the user.
2. In the Razorpay Dashboard, use test credentials while testing. If a key has been shared in chat, logs, or source control, revoke it and create a replacement.
3. Store the Razorpay test Key ID and Key Secret in Firebase Functions Secret Manager. Enter each value only at the CLI prompt:

   ```powershell
   firebase functions:secrets:set RAZORPAY_KEY_ID
   firebase functions:secrets:set RAZORPAY_KEY_SECRET
   firebase deploy --only functions,database
   ```

4. Install and launch a native development build. Razorpay's React Native SDK does not run in Expo Go:

   ```powershell
   npx expo run:android
   ```

   Create a new native build after adding the Razorpay SDK. The app can create an order only for a completed gig owned by the signed-in customer; Firebase records payment as paid only after the server verifies the Razorpay signature and captured payment.

## Configure Rozgar AI

Rozgar AI sends authenticated chat requests through a Firebase callable function to Groq. The Groq API key stays in Firebase Functions Secret Manager and is never included in the mobile app.

1. Create a Groq API key in the Groq console. If a key has been shared in chat, logs, or source control, revoke it and create a replacement.
2. From the repository root, store the replacement as a Firebase Functions secret and deploy the function:

   ```powershell
   firebase functions:secrets:set GROQ_API_KEY
   firebase deploy --only functions
   ```

   Enter the key only into the Firebase CLI prompt. The callable requires a signed-in user and limits each user to 10 messages per minute. It uses Groq's `openai/gpt-oss-20b` chat model. See [Groq's supported models](https://console.groq.com/docs/models).

## Configure Google sign-in

1. In Firebase Console, open Authentication > Sign-in method and enable Google.
2. Register the Android app's signing certificate SHA-1 fingerprint in Firebase project settings for `com.rojgarsatthii.app`. For a local Android build, find it with `.\gradlew signingReport` from the generated `android/` directory; for an EAS build, use the SHA-1 for that EAS build profile's signing credentials.
3. Download a fresh `google-services.json` after registering the fingerprint and replace the local root copy. Confirm it contains both an Android OAuth client and a Web OAuth client. The app reads those client IDs from the local file; if no Web client is present, set `EXPO_PUBLIC_FIREBASE_GOOGLE_WEB_CLIENT_ID` to the Firebase Web client ID.
4. Build and install the native development app from the repository root. Do not start it through Expo Go:

   ```powershell
   npx expo run:android
   ```

   For EAS, create and install a development build using the existing development profile. Rebuild whenever the Google Sign-In native plugin or Firebase Android configuration changes. Email/password sign-in remains available in Expo Go.

## Configure Google Maps and build

Create separate Android and iOS Google Maps SDK keys. Restrict each key to its platform and app identifier. Supply them as build environment variables (do not commit keys):

```powershell
$env:GOOGLE_MAPS_ANDROID_API_KEY = "your-restricted-android-key"
$env:GOOGLE_MAPS_IOS_API_KEY = "your-restricted-ios-key"
npx expo run:android
```

For iOS, use `npx expo run:ios` on macOS. For EAS builds, configure the same environment variables in the build environment before creating a development build. Rebuild the native app after adding or changing Firebase files, identifiers, native plugins, or Maps keys.

Location sharing is foreground-only: the worker must grant location permission and keep the accepted gig map open. The app removes the shared location when the worker leaves that map or the task is completed; if the app closes unexpectedly, location data older than two minutes is no longer readable. Customers can read the fresh location only for their accepted task; other authenticated users cannot read that location.

The app uses `com.rojgarsatthii.app` as its initial Android package and iOS bundle identifier. If you have already registered a different identifier, update both values in `app.json` and register matching Firebase and Maps app restrictions before building.
