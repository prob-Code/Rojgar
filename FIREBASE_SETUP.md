# Firebase and live-map setup

Email/password authentication and Realtime Database task sharing use the Firebase JavaScript SDK and work in Expo Go. Native location sharing and other native Firebase features require a development build.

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
