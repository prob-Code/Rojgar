import type { Persistence } from '@firebase/auth';
import type AsyncStorage from '@react-native-async-storage/async-storage';

// Firebase's React Native runtime exports this helper, but its shared types omit it.
declare module '@firebase/auth' {
  export function getReactNativePersistence(storage: typeof AsyncStorage): Persistence;
}
