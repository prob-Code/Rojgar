const fs = require('node:fs');

module.exports = ({ config }) => {
  const android = { ...config.android };
  const ios = { ...config.ios };
  const plugins = [...(config.plugins ?? [])];
  let firebaseConfig = null;

  if (fs.existsSync('./google-services.json')) {
    const googleServices = JSON.parse(fs.readFileSync('./google-services.json', 'utf8'));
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

    android.googleServicesFile = './google-services.json';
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

  const androidMapsKey = process.env.GOOGLE_MAPS_ANDROID_API_KEY;
  const iosMapsKey = process.env.GOOGLE_MAPS_IOS_API_KEY;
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
    extra: { ...config.extra, firebase: firebaseConfig },
  };
};
