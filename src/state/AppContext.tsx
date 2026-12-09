import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { initializeI18n } from '../i18n';
import { Gig, LocationPoint, seedGigs } from '../data/gigs';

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
  acceptGig: (gigId: string) => boolean;
  completeGig: (gigId: string) => void;
  publishGig: (gig: Omit<Gig, 'id' | 'status' | 'createdAt' | 'customer' | 'distanceKm'>) => void;
  logout: () => void;
};

const STORAGE_KEY = 'rogar-saathi:marketplace:v2';
const AppContext = createContext<AppState | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [isReady, setIsReady] = useState(false);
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
          setRoleState(parsed.role ?? null);
          setLanguageState(parsed.language ?? 'en');
          setSavedIds(parsed.savedIds ?? []);
          const restoredGigs = parsed.gigs?.length ? parsed.gigs : seedGigs;
          gigsRef.current = restoredGigs;
          setGigs(restoredGigs);
          setWorkerSkill(parsed.workerSkill ?? 'plumbing');
          setLocationSharingLive(false);
          initializeI18n(parsed.language ?? 'en');
        }
        setIsReady(true);
      })
      .catch((error: unknown) => {
        console.error('Unable to load saved app state', error);
        setIsReady(true);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!isReady) return;
    const state: PersistedState = { role, language, savedIds, gigs, workerSkill };
    AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(state)).catch((error: unknown) => {
      console.error('Unable to save app state', error);
    });
  }, [isReady, role, language, savedIds, gigs, workerSkill, workerLocation]);

  const value = useMemo<AppState>(() => ({
    isReady,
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
    acceptGig: (gigId) => {
      const current = gigsRef.current;
      const gig = current.find((item) => item.id === gigId);
      if (!gig || gig.status !== 'open') return false;
      const next = current.map((item) => item.id === gigId ? { ...item, status: 'accepted' as const, workerId: 'Ojas · Gig worker' } : item);
      gigsRef.current = next;
      setGigs(next);
      if (role === 'worker') {
        setWorkerLocation(null);
        setLocationSharingLive(false);
      }
      return true;
    },
    completeGig: (gigId) => {
      const next = gigsRef.current.map((item) => item.id === gigId && item.status === 'accepted' ? { ...item, status: 'completed' as const } : item);
      gigsRef.current = next;
      setGigs(next);
      setLocationSharingLive(false);
    },
    publishGig: (gig) => {
      const next = [{ ...gig, id: `gig-${Date.now()}`, status: 'open' as const, customer: 'You · Nagpur', distanceKm: 0.8, createdAt: 'just now' }, ...gigsRef.current];
      gigsRef.current = next;
      setGigs(next);
    },
    logout: () => {
      setPendingRole(null);
      setRoleState(null);
    },
  }), [isReady, role, pendingRole, language, savedIds, gigs, workerSkill, workerLocation, locationSharingLive]);

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useAppState() {
  const context = useContext(AppContext);
  if (!context) throw new Error('useAppState must be used within AppProvider');
  return context;
}
