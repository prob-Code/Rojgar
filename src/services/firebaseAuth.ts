import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { FirebaseError, getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  getReactNativePersistence,
  initializeAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
} from 'firebase/auth';

type FirebaseClientConfig = {
  apiKey: string;
  appId: string;
  authDomain: string;
  projectId: string;
  databaseURL?: string;
};

const firebaseConfig = Constants.expoConfig?.extra?.firebase as FirebaseClientConfig | null | undefined;
const isConfigured = Boolean(firebaseConfig?.apiKey && firebaseConfig.appId && firebaseConfig.projectId);

function createAuth() {
  if (!isConfigured || !firebaseConfig) return null;

  const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
  try {
    return initializeAuth(app, {
      persistence: getReactNativePersistence(AsyncStorage),
    });
  } catch (error) {
    if (error instanceof FirebaseError && error.code === 'auth/already-initialized') {
      return getAuth(app);
    }
    throw error;
  }
}

const auth = createAuth();

export function getFirebaseApp(): FirebaseApp | null {
  if (!isConfigured || !firebaseConfig) return null;
  return getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
}

export function isFirebaseConfigured(): boolean {
  return isConfigured;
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

export async function signOutUser(): Promise<void> {
  if (auth) await signOut(auth);
}
