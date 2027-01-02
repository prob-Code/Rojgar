const fs = require('node:fs');

const EXTRA_PROGUARD_RULES = [
  '# react-native-razorpay',
  '-keepattributes *Annotation*',
  '-dontwarn com.razorpay.**',
  '-keep class com.razorpay.** { *; }',
  '-optimizations !method/inlining/',
  '-keepclasseswithmembers class * {',
  '  public void onPayment*(...);',
  '}',
  '',
  '# @react-native-firebase & Firebase SDK',
  '-keep class io.invertase.firebase.** { *; }',
  '-dontwarn io.invertase.firebase.**',
  '-keep class com.google.firebase.** { *; }',
  '-dontwarn com.google.firebase.**',
  '',
  '# @react-native-google-signin/google-signin',
  '-keep class com.reactnativegooglesignin.** { *; }',
  '',
  '# react-native-maps',
  '-keep class com.rnmaps.** { *; }',
  '-keep class com.google.android.gms.maps.** { *; }',
  '-dontwarn com.google.android.gms.maps.**',
  '',
  '# AndroidX WorkManager and Room use these constructors reflectively',
  '-keep class * extends androidx.room.RoomDatabase { <init>(); }',
  '-keep class * extends androidx.work.InputMerger { <init>(); }',
].join('\n');

module.exports = ({ config }) => {
  const android = { ...config.android };
  const ios = { ...config.ios };
  const plugins = [...(config.plugins ?? [])];
  if (!plugins.includes('./plugins/withRazorpay')) plugins.push('./plugins/withRazorpay');
  const buildPropertiesIndex = plugins.findIndex(
    (entry) => entry === 'expo-build-properties' || (Array.isArray(entry) && entry[0] === 'expo-build-properties'),
  );
  if (buildPropertiesIndex === -1) {
    plugins.push([
      'expo-build-properties',
      {
        android: {
          kotlinVersion: '2.4.0',
          extraProguardRules: EXTRA_PROGUARD_RULES,
        },
      },
    ]);
  } else {
    const entry = plugins[buildPropertiesIndex];
    if (Array.isArray(entry) && entry[1] && typeof entry[1] === 'object') {
      entry[1].android = {
        ...(entry[1].android ?? {}),
        kotlinVersion: '2.4.0',
        extraProguardRules: EXTRA_PROGUARD_RULES,
      };
    }
  }
  let firebaseConfig = null;
  const googleServicesFile = process.env.GOOGLE_SERVICES_JSON || './google-services.json';

  if (process.env.EAS_BUILD_PROFILE && !fs.existsSync(googleServicesFile)) {
    throw new Error('Set GOOGLE_SERVICES_JSON as an EAS file variable for this build profile.');
  }

  if (fs.existsSync(googleServicesFile)) {
    const googleServices = JSON.parse(fs.readFileSync(googleServicesFile, 'utf8'));
    const client = googleServices.client?.find(
      (entry) => entry.client_info?.android_client_info?.package_name === android.package,
    );
    const packageName = client?.client_info?.android_client_info?.package_name;
    const projectId = googleServices.project_info?.project_id;
    const appId = client?.client_info?.mobilesdk_app_id;
    const apiKey = client?.api_key?.[0]?.current_key;
    const googleWebClientId = client?.oauth_client?.find((oauthClient) => oauthClient.client_type === 3)?.client_id
      || process.env.EXPO_PUBLIC_FIREBASE_GOOGLE_WEB_CLIENT_ID;
    const googleAndroidClientId = client?.oauth_client?.find((oauthClient) => oauthClient.client_type === 1)?.client_id;
    const databaseURL = googleServices.project_info?.firebase_url
      || process.env.EXPO_PUBLIC_FIREBASE_DATABASE_URL;

    if (packageName !== android.package || !projectId || !appId || !apiKey) {
      throw new Error('google-services.json is incomplete or does not match the Android package in app.json.');
    }

    android.googleServicesFile = googleServicesFile;
    firebaseConfig = {
      apiKey,
      appId,
      authDomain: `${projectId}.firebaseapp.com`,
      projectId,
      ...(googleWebClientId ? { googleWebClientId } : {}),
      ...(googleAndroidClientId ? { googleAndroidClientId } : {}),
      ...(databaseURL ? { databaseURL } : {}),
    };
  }
  if (fs.existsSync('./GoogleService-Info.plist')) ios.googleServicesFile = './GoogleService-Info.plist';

  const androidMapsKey = process.env.GOOGLE_MAPS_ANDROID_API_KEY?.trim();
  const iosMapsKey = process.env.GOOGLE_MAPS_IOS_API_KEY?.trim();
  const apiBaseUrl = process.env.EXPO_PUBLIC_API_URL?.trim().replace(/\/+$/, '')
    || config.extra?.apiBaseUrl
    || 'https://rojgar-satthii.duckdns.org/api';
  if (androidMapsKey) {
    android.config = {
      ...android.config,
      googleMaps: { ...android.config?.googleMaps, apiKey: androidMapsKey },
    };
  }
  if (iosMapsKey) {
    ios.config = { ...ios.config, googleMapsApiKey: iosMapsKey };
  }

  return {
    ...config,
    android,
    ios,
    plugins,
    extra: {
      ...config.extra,
      firebase: firebaseConfig,
      ...(apiBaseUrl ? { apiBaseUrl } : {}),
      googleMapsAndroidConfigured: Boolean(androidMapsKey),
    },
  };
};
