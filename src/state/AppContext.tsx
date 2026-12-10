import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { initializeI18n } from '../i18n';
import { Gig, GigStatus, LocationPoint, seedGigs } from '../data/gigs';
import { signOutUser, subscribeToAuth } from '../services/firebaseAuth';
import { acceptSharedGig, completeSharedGig, publishSharedGig, subscribeToGigs } from '../services/gigsRealtime';

export type UserRole = 'worker' | 'employer';
export type Language = 'en' | 'hi' | 'mr';
export type SkillCategory = Gig['category'];

type PersistedState = {
  role: UserRole | null;
  language: Language;
  savedIds: string[];
  gigs: Gig[];
  workerSkill: SkillCategory;
};

type AppState = PersistedState & {
  isReady: boolean;
  authUid: string | null;
  pendingRole: UserRole | null;
  workerLocation: LocationPoint | null;
  locationSharingLive: boolean;
  setPendingRole: (role: UserRole) => void;
  setRole: (role: UserRole | null) => void;
  setLanguage: (language: Language) => void;
  setWorkerSkill: (skill: SkillCategory) => void;
  setWorkerLocation: (location: LocationPoint) => void;
  setLocationSharingLive: (isLive: boolean) => void;
  toggleSaved: (gigId: string) => void;
  acceptGig: (gigId: string) => Promise<boolean>;
  completeGig: (gigId: string) => Promise<void>;
  publishGig: (gig: Omit<Gig, 'id' | 'status' | 'createdAt' | 'customer' | 'customerUid' | 'workerUid' | 'workerId'>) => Promise<void>;
  logout: () => Promise<void>;
};

const STORAGE_KEY = 'rogar-saathi:marketplace:v2';
const AppContext = createContext<AppState | null>(null);

function mergeGigs(current: Gig[], incoming: Gig[]): Gig[] {
  const merged = new Map(current.map((gig) => [gig.id, gig]));
  for (const gig of incoming) merged.set(gig.id, gig);
  return [...merged.values()];
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [storageReady, setStorageReady] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [authUid, setAuthUid] = useState<string | null>(null);
  const [role, setRoleState] = useState<UserRole | null>(null);
  const [pendingRole, setPendingRole] = useState<UserRole | null>(null);
  const [language, setLanguageState] = useState<Language>('en');
  const [savedIds, setSavedIds] = useState<string[]>([]);
  const [gigs, setGigs] = useState<Gig[]>(seedGigs);
  const gigsRef = useRef<Gig[]>(seedGigs);
  const [workerSkill, setWorkerSkill] = useState<SkillCategory>('plumbing');
  const [workerLocation, setWorkerLocation] = useState<LocationPoint | null>(null);
  const [locationSharingLive, setLocationSharingLive] = useState(false);

  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(STORAGE_KEY)
      .then((stored) => {
        if (!active) return;
        if (stored) {
          const parsed = JSON.parse(stored) as Partial<PersistedState>;
          const restoredRole = parsed.role === 'worker' || parsed.role === 'employer' ? parsed.role : null;
          const restoredLanguage = parsed.language === 'en' || parsed.language === 'hi' || parsed.language === 'mr' ? parsed.language : 'en';
          const restoredSavedIds = Array.isArray(parsed.savedIds) ? parsed.savedIds.filter((id): id is string => typeof id === 'string') : [];
          const restoredGigs = Array.isArray(parsed.gigs) && parsed.gigs.length > 0
            ? parsed.gigs.filter((gig) => Boolean(gig && typeof gig.id === 'string' && !gig.customerUid))
            : seedGigs;
          const validSkills: SkillCategory[] = ['plumbing', 'electrical', 'carpentry', 'cleaning', 'delivery', 'other'];
          const restoredSkill = parsed.workerSkill && validSkills.includes(parsed.workerSkill) ? parsed.workerSkill : 'plumbing';

          setRoleState(restoredRole);
          setLanguageState(restoredLanguage);
          setSavedIds(restoredSavedIds);
          gigsRef.current = restoredGigs;
          setGigs(restoredGigs);
          setWorkerSkill(restoredSkill);
          setLocationSharingLive(false);
          initializeI18n(restoredLanguage);
        }
        setStorageReady(true);
      })
      .catch((error: unknown) => {
        console.error('Unable to load saved app state', error);
        setStorageReady(true);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => subscribeToAuth(
    (uid) => {
      setAuthUid(uid);
      setAuthReady(true);
    },
    () => {
      setAuthUid(null);
      setAuthReady(true);
    },
  ), []);

  useEffect(() => {
    if (!storageReady || !authUid) return;
    return subscribeToGigs(authUid, (sharedGigs) => {
      const localGigs = gigsRef.current.filter((gig) => !gig.customerUid);
      const next = mergeGigs(localGigs, sharedGigs);
      gigsRef.current = next;
      setGigs(next);
    }, (error) => {
      console.error('Unable to sync shared tasks from Firebase', error);
    });
  }, [authUid, storageReady]);

  const isReady = storageReady && authReady;

  useEffect(() => {
    if (!isReady) return;
    const state: PersistedState = {
      role,
      language,
      savedIds,
      gigs: gigs.filter((gig) => !gig.customerUid),
      workerSkill,
    };
    AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(state)).catch((error: unknown) => {
      console.error('Unable to save app state', error);
    });
  }, [isReady, role, language, savedIds, gigs, workerSkill]);

  const value = useMemo<AppState>(() => ({
    isReady,
    authUid,
    role,
    pendingRole,
    language,
    savedIds,
    gigs,
    workerSkill,
    workerLocation,
    locationSharingLive,
    setPendingRole,
    setRole: (nextRole) => setRoleState(nextRole),
    setLanguage: (nextLanguage) => {
      setLanguageState(nextLanguage);
      initializeI18n(nextLanguage);
    },
    setWorkerSkill,
    setWorkerLocation,
    setLocationSharingLive,
    toggleSaved: (gigId) => setSavedIds((current) => current.includes(gigId) ? current.filter((id) => id !== gigId) : [...current, gigId]),
    acceptGig: async (gigId) => {
      const current = gigsRef.current;
      const gig = current.find((item) => item.id === gigId);
      if (!gig || gig.status !== 'open') return false;
      if (gig.customerUid) {
        if (!authUid) return false;
        const acceptedGig = await acceptSharedGig(gigId, authUid);
        if (!acceptedGig) return false;
        const next = current.map((item) => item.id === gigId ? acceptedGig : item);
        gigsRef.current = next;
        setGigs(next);
        setWorkerLocation(null);
        setLocationSharingLive(false);
        return true;
      }
      const acceptedGig: Gig = {
        ...gig,
        status: 'accepted' as GigStatus,
        workerId: 'Ojas · Gig worker',
      };
      const next = current.map((item) => item.id === gigId ? acceptedGig : item);
      gigsRef.current = next;
      setGigs(next);
      if (role === 'worker') {
        setWorkerLocation(null);
        setLocationSharingLive(false);
      }
      return true;
    },
    completeGig: async (gigId) => {
      const gig = gigsRef.current.find((item) => item.id === gigId);
      if (!gig || gig.status !== 'accepted') return;
      if (gig.customerUid) {
        if (!authUid) throw new Error('Sign in before completing this task.');
        const completedGig = await completeSharedGig(gigId, authUid);
        if (!completedGig) return;
        const next = gigsRef.current.map((item) => item.id === gigId ? completedGig : item);
        gigsRef.current = next;
        setGigs(next);
        setLocationSharingLive(false);
        return;
      }
      const next: Gig[] = gigsRef.current.map((item) => {
        if (item.id === gigId) {
          return { ...item, status: 'completed' as GigStatus };
        }
        return item;
      });
      gigsRef.current = next;
      setGigs(next);
      setLocationSharingLive(false);
    },
    publishGig: async (gig) => {
      if (!authUid) throw new Error('Sign in before posting a task.');
      const sharedGig = await publishSharedGig(authUid, {
        ...gig,
        distanceKm: gig.distanceKm > 0 ? gig.distanceKm : 0.8,
      });
      const next = mergeGigs(gigsRef.current, [sharedGig]);
      gigsRef.current = next;
      setGigs(next);
    },
    logout: async () => {
      await signOutUser();
      setPendingRole(null);
      setRoleState(null);
      setWorkerLocation(null);
      setLocationSharingLive(false);
      gigsRef.current = seedGigs;
      setGigs(seedGigs);
    },
  }), [isReady, authUid, role, pendingRole, language, savedIds, gigs, workerSkill, workerLocation, locationSharingLive]);

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useAppState() {
  const context = useContext(AppContext);
  if (!context) throw new Error('useAppState must be used within AppProvider');
  return context;
}
