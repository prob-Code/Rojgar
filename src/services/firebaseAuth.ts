import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { FirebaseError, getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { TurboModuleRegistry } from 'react-native';
import {
  createUserWithEmailAndPassword,
  getAuth,
  getReactNativePersistence,
  GoogleAuthProvider,
  initializeAuth,
  onAuthStateChanged,
  signInWithCredential,
  signInWithEmailAndPassword,
  signOut,
} from '@firebase/auth';

type FirebaseClientConfig = {
  apiKey: string;
  appId: string;
  authDomain: string;
  projectId: string;
  googleWebClientId?: string;
  googleAndroidClientId?: string;
  databaseURL?: string;
};

const firebaseConfig = Constants.expoConfig?.extra?.firebase as FirebaseClientConfig | null | undefined;
const isConfigured = Boolean(firebaseConfig?.apiKey && firebaseConfig.appId && firebaseConfig.projectId);

function createAuth() {
  if (!isConfigured || !firebaseConfig) return null;

  try {
    const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
    try {
      return initializeAuth(app, {
        persistence: getReactNativePersistence(AsyncStorage),
      });
    } catch (error) {
      if (error instanceof FirebaseError && error.code === 'auth/already-initialized') {
        return getAuth(app);
      }
      console.warn('Firebase initializeAuth failed, falling back to getAuth:', error);
      return getAuth(app);
    }
  } catch (error) {
    console.warn('Unable to initialize Firebase Auth at startup:', error);
    return null;
  }
}

const auth = createAuth();
let googleSignInModule: typeof import('@react-native-google-signin/google-signin') | null = null;
let googleSignInConfigured = false;

export class GoogleSignInSetupError extends Error {}

export class GoogleSignInDevelopmentBuildError extends Error {}

export function getFirebaseApp(): FirebaseApp | null {
  if (!isConfigured || !firebaseConfig) return null;
  return getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
}

export function isFirebaseConfigured(): boolean {
  return isConfigured;
}

export async function signInWithGoogle() {
  if (!auth || !firebaseConfig) throw new Error('Firebase is not configured.');
  if (!firebaseConfig.googleWebClientId || !firebaseConfig.googleAndroidClientId) {
    throw new GoogleSignInSetupError('Google OAuth clients are missing from the Firebase configuration.');
  }

  if (
    Constants.appOwnership === 'expo'
    || Boolean(Constants.expoVersion)
    || !TurboModuleRegistry.get('RNGoogleSignin')
  ) {
    throw new GoogleSignInDevelopmentBuildError('Google sign-in requires an installed development build.');
  }

  try {
    googleSignInModule ??= require('@react-native-google-signin/google-signin') as typeof import('@react-native-google-signin/google-signin');
  } catch (error) {
    if (error instanceof Error && /native module|RNGoogleSignin|TurboModuleRegistry/i.test(error.message)) {
      throw new GoogleSignInDevelopmentBuildError('Google sign-in requires an installed development build.');
    }
    throw error;
  }

  if (!googleSignInConfigured) {
    googleSignInModule.GoogleSignin.configure({ webClientId: firebaseConfig.googleWebClientId });
    googleSignInConfigured = true;
  }
  await googleSignInModule.GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });

  const response = await googleSignInModule.GoogleSignin.signIn();
  if (googleSignInModule.isCancelledResponse(response)) return null;
  if (!response.data.idToken) {
    throw new GoogleSignInSetupError('Google did not return an ID token.');
  }

  const credential = GoogleAuthProvider.credential(response.data.idToken);
  return signInWithCredential(auth, credential);
}

export function subscribeToAuth(
  onChange: (uid: string | null) => void,
  onError: (error: Error) => void,
) {
  if (!auth) {
    onChange(null);
    return () => {};
  }
  return onAuthStateChanged(auth, (user) => onChange(user?.uid ?? null), onError);
}

export async function createEmailAccount(email: string, password: string) {
  if (!auth) throw new Error('Firebase is not configured.');
  return createUserWithEmailAndPassword(auth, email.trim(), password);
}

export async function signInWithEmail(email: string, password: string) {
  if (!auth) throw new Error('Firebase is not configured.');
  return signInWithEmailAndPassword(auth, email.trim(), password);
}

export class FirebaseEmailRateLimitError extends Error {}
export class FirebaseEmailPasswordMismatchError extends Error {}

function normalizeFirebaseEmailError(error: unknown): never {
  if (error instanceof FirebaseError && error.code === 'auth/too-many-requests') {
    throw new FirebaseEmailRateLimitError('Firebase temporarily blocked sign-in attempts.');
  }
  throw error;
}

export async function ensureFirebaseEmailSession(email: string, password: string) {
  if (!auth) throw new Error('Firebase is not configured.');
  const normalizedEmail = email.trim();
  try {
    return await signInWithEmailAndPassword(auth, normalizedEmail, password);
  } catch (signInError) {
    if (signInError instanceof FirebaseError && signInError.code === 'auth/too-many-requests') {
      normalizeFirebaseEmailError(signInError);
    }
    if (
      !(signInError instanceof FirebaseError)
      || (signInError.code !== 'auth/user-not-found' && signInError.code !== 'auth/invalid-credential')
    ) {
      throw signInError;
    }

    try {
      return await createUserWithEmailAndPassword(auth, normalizedEmail, password);
    } catch (createError) {
      if (createError instanceof FirebaseError && createError.code === 'auth/too-many-requests') {
        normalizeFirebaseEmailError(createError);
      }
      if (createError instanceof FirebaseError && createError.code === 'auth/email-already-in-use') {
        throw new FirebaseEmailPasswordMismatchError('The Firebase account already exists with a different password.');
      }
      throw createError;
    }
  }
}
export async function signOutUser(): Promise<void> {
  if (googleSignInModule) await googleSignInModule.GoogleSignin.signOut();
  if (auth) await signOut(auth);
}

export async function getFirebaseIdToken(forceRefresh = false): Promise<string | null> {
  if (!auth?.currentUser) return null;
  try {
    return await auth.currentUser.getIdToken(forceRefresh);
  } catch {
    return null;
  }
}

export function getCurrentFirebaseUid(): string | null {
  return auth?.currentUser?.uid ?? null;
}
