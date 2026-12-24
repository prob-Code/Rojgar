import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { initializeI18n } from '../i18n';
import {
  Gig,
  GigCategory,
  JobListing,
  LocationPoint,
  mapApiJobToListing,
  mapWorkRequestToGig,
} from '../locales/data/gigs';
import {
  addSavedBookmark,
  acceptLocalGig,
  ApiApplication,
  ApiError,
  ApiEmployerProfile,
  ApiNotification,
  ApiUser,
  ApiWorkHistory,
  ApiWorkerProfile,
  applyToJob as apiApplyToJob,
  CatalogItem,
  completeLocalGig,
  createJobListing as apiCreateJobListing,
  fetchActiveJobs,
  fetchCurrentUser,
  fetchEmployerProfile,
  fetchJobCategories,
  fetchLocationsCatalog,
  fetchMyApplications,
  fetchMyEmployerGigs,
  fetchMyEmployerJobs,
  fetchMyWorkerGigs,
  fetchNotifications,
  fetchOpenLocalGigs,
  fetchSavedBookmarks,
  fetchServiceCategories,
  fetchSkillsCatalog,
  fetchWorkHistory,
  fetchWorkerProfile,
  getStoredToken,
  markLocalGigArrived,
  markNotificationRead as apiMarkNotificationRead,
  publishLocalGig,
  removeSavedBookmark,
  setStoredToken,
  submitReport as apiSubmitReport,
  submitReview as apiSubmitReview,
  switchUserRole,
  updatePreferences,
  updateWorkerProfile,
  withdrawJobApplication as apiWithdrawJobApplication,
} from '../services/api';
import {
  acceptGigPaymentRecord,
  createPaymentGigRecord,
  completeGigPaymentRecord,
} from '../services/gigPayments';
import { signOutUser } from '../services/firebaseAuth';

export type UserRole = 'worker' | 'employer';
export type Language = 'en' | 'hi' | 'mr';
export type SkillCategory = GigCategory;

type UiPrefs = {
  activeRole?: UserRole;
  language?: Language;
};

type AppState = {
  isReady: boolean;
  isSyncing: boolean;
  authUid: string | null;
  currentUser: ApiUser | null;
  workerProfile: ApiWorkerProfile | null;
  employerProfile: ApiEmployerProfile | null;
  role: UserRole | null;
  pendingRole: UserRole | null;
  language: Language;
  savedIds: string[];
  gigs: Gig[];
  jobs: JobListing[];
  applications: ApiApplication[];
  serviceCategories: CatalogItem[];
  jobCategories: CatalogItem[];
  locationsCatalog: { _id: string; city: string; state: string }[];
  skillsCatalog: CatalogItem[];
  notifications: ApiNotification[];
  workHistory: ApiWorkHistory[];
  workerSkill: SkillCategory;
  workerLocation: LocationPoint | null;
  locationSharingLive: boolean;
  setPendingRole: (role: UserRole) => void;
  setRole: (role: UserRole | null) => Promise<void>;
  completeAuthSession: (user: ApiUser, token: string, activeRole: UserRole) => Promise<void>;
  setLanguage: (language: Language) => void;
  setWorkerSkill: (skill: SkillCategory) => void;
  setWorkerLocation: (location: LocationPoint) => void;
  setLocationSharingLive: (isLive: boolean) => void;
  refreshData: () => Promise<void>;
  toggleSaved: (itemId: string) => Promise<void>;
  acceptGig: (gigId: string) => Promise<boolean>;
  completeGig: (gigId: string) => Promise<void>;
  publishGig: (gig: {
    title: string;
    description: string;
    area: string;
    payout: number;
    category: GigCategory;
    latitude: number;
    longitude: number;
  }) => Promise<string>;
  publishJobListing: (job: {
    title: string;
    description: string;
    salaryMin: number;
    salaryMax: number;
    workMode?: 'remote' | 'hybrid' | 'onsite';
    jobType?: 'full-time' | 'part-time' | 'contract' | 'internship';
  }) => Promise<JobListing>;
  applyToJobListing: (jobId: string, coverLetter?: string) => Promise<void>;
  withdrawJobApplication: (applicationId: string) => Promise<void>;
  markArrived: (gigId: string, location: LocationPoint) => Promise<void>;
  markNotificationRead: (id: string) => Promise<void>;
  submitReview: (params: {
    revieweeId: string;
    workRequestId?: string;
    rating: number;
    comment?: string;
  }) => Promise<void>;
  submitReport: (params: {
    reportedJobId?: string;
    reportedUserId?: string;
    reason: string;
    description?: string;
  }) => Promise<void>;
  logout: () => Promise<void>;
};

const UI_PREFS_KEY = 'rojgar-saathi:ui-prefs:v1';
const AppContext = createContext<AppState | null>(null);

function mergeById<T extends { id: string }>(primary: T[], secondary: T[]): T[] {
  const merged = new Map<string, T>();
  for (const item of primary) merged.set(item.id, item);
  for (const item of secondary) merged.set(item.id, item);
  return [...merged.values()];
}

function matchCategorySlug(name: string): GigCategory {
  const lower = name.toLowerCase();
  if (lower.includes('plumb')) return 'plumbing';
  if (lower.includes('electr')) return 'electrical';
  if (lower.includes('carpent')) return 'carpentry';
  if (lower.includes('clean')) return 'cleaning';
  if (lower.includes('deliv')) return 'delivery';
  return 'other';
}

function resolveUserRoles(user: ApiUser): string[] {
  if (Array.isArray(user.roles) && user.roles.length > 0) return user.roles;
  if (Array.isArray(user.role)) return user.role;
  if (typeof user.role === 'string') return [user.role];
  return ['worker'];
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [isReady, setIsReady] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [currentUser, setCurrentUser] = useState<ApiUser | null>(null);
  const [workerProfile, setWorkerProfile] = useState<ApiWorkerProfile | null>(null);
  const [employerProfile, setEmployerProfile] = useState<ApiEmployerProfile | null>(null);
  const [role, setRoleState] = useState<UserRole | null>(null);
  const [pendingRole, setPendingRole] = useState<UserRole | null>(null);
  const [language, setLanguageState] = useState<Language>('en');
  const [savedIds, setSavedIds] = useState<string[]>([]);
  const [gigs, setGigs] = useState<Gig[]>([]);
  const gigsRef = useRef<Gig[]>([]);
  const [jobs, setJobs] = useState<JobListing[]>([]);
  const jobsRef = useRef<JobListing[]>([]);
  const [applications, setApplications] = useState<ApiApplication[]>([]);
  const [serviceCategories, setServiceCategories] = useState<CatalogItem[]>([]);
  const [jobCategories, setJobCategories] = useState<CatalogItem[]>([]);
  const [locationsCatalog, setLocationsCatalog] = useState<{ _id: string; city: string; state: string }[]>([]);
  const [skillsCatalog, setSkillsCatalog] = useState<CatalogItem[]>([]);
  const [notifications, setNotifications] = useState<ApiNotification[]>([]);
  const [workHistory, setWorkHistory] = useState<ApiWorkHistory[]>([]);
  const [workerSkill, setWorkerSkillState] = useState<SkillCategory>('plumbing');
  const [workerLocation, setWorkerLocation] = useState<LocationPoint | null>(null);
  const [locationSharingLive, setLocationSharingLive] = useState(false);

  const syncFromApi = useCallback(async (activeUser: ApiUser | null, activeRole: UserRole | null) => {
    setIsSyncing(true);
    try {
      const [categoriesRes, jobCatsRes, locsRes, skillsRes, openRes, activeJobsRes] = await Promise.all([
        fetchServiceCategories().catch(() => [] as CatalogItem[]),
        fetchJobCategories().catch(() => [] as CatalogItem[]),
        fetchLocationsCatalog().catch(() => []),
        fetchSkillsCatalog().catch(() => [] as CatalogItem[]),
        fetchOpenLocalGigs().catch(() => []),
        fetchActiveJobs().catch(() => []),
      ]);

      setServiceCategories(categoriesRes);
      setJobCategories(jobCatsRes);
      setLocationsCatalog(locsRes);
      setSkillsCatalog(skillsRes);
      const allOpenMapped = openRes.map((doc) => mapWorkRequestToGig(doc as import('../locales/data/gigs').ApiWorkRequest));
      const openMapped = activeRole === 'worker' && activeUser
        ? allOpenMapped.filter((gig) => gig.employerUserId !== activeUser._id)
        : allOpenMapped;
      const activeJobsMapped = activeJobsRes.map((doc) => mapApiJobToListing(doc as import('../locales/data/gigs').ApiJob));

      if (!activeUser || !activeRole) {
        gigsRef.current = openMapped;
        setGigs(openMapped);
        jobsRef.current = activeJobsMapped;
        setJobs(activeJobsMapped);
        return;
      }

      const [bookmarksRes, notifRes, appsRes] = await Promise.all([
        fetchSavedBookmarks().catch(() => []),
        fetchNotifications().catch(() => [] as ApiNotification[]),
        fetchMyApplications().catch(() => [] as ApiApplication[]),
      ]);
      setSavedIds(bookmarksRes.map((b) => b.jobId));
      setNotifications(notifRes);
      setApplications(appsRes);

      let mineGigsMapped: Gig[] = [];
      let mineJobsMapped: JobListing[] = [];
      if (activeRole === 'worker') {
        const [wProf, wGigs, wHistory] = await Promise.all([
          fetchWorkerProfile().catch(() => null),
          fetchMyWorkerGigs().catch(() => []),
          fetchWorkHistory().catch(() => []),
        ]);
        setWorkerProfile(wProf);
        setWorkHistory(wHistory);
        mineGigsMapped = wGigs.map((doc) => mapWorkRequestToGig(doc as import('../locales/data/gigs').ApiWorkRequest));

        if (wProf?.skills?.length && skillsRes.length) {
          const matchedSkill = skillsRes.find((s) => wProf.skills.includes(s._id));
          if (matchedSkill) {
            setWorkerSkillState(matchCategorySlug(matchedSkill.name));
          }
        }
      } else {
        const [eProf, eGigs, eJobs] = await Promise.all([
          fetchEmployerProfile().catch(() => null),
          fetchMyEmployerGigs().catch(() => []),
          fetchMyEmployerJobs().catch(() => []),
        ]);
        setEmployerProfile(eProf);
        mineGigsMapped = eGigs.map((doc) => mapWorkRequestToGig(doc as import('../locales/data/gigs').ApiWorkRequest));
        mineJobsMapped = eJobs.map((doc) => mapApiJobToListing(doc as import('../locales/data/gigs').ApiJob));
      }

      const mergedGigs = mergeById(openMapped, mineGigsMapped);
      gigsRef.current = mergedGigs;
      setGigs(mergedGigs);

      const mergedJobs = mergeById(activeJobsMapped, mineJobsMapped);
      jobsRef.current = mergedJobs;
      setJobs(mergedJobs);
    } finally {
      setIsSyncing(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [storedPrefsRaw, token] = await Promise.all([
          AsyncStorage.getItem(UI_PREFS_KEY),
          getStoredToken(),
        ]);

        const prefs = storedPrefsRaw ? (JSON.parse(storedPrefsRaw) as UiPrefs) : {};
        const restoredLanguage: Language =
          prefs.language === 'en' || prefs.language === 'hi' || prefs.language === 'mr'
            ? prefs.language
            : 'en';
        setLanguageState(restoredLanguage);
        initializeI18n(restoredLanguage);

        if (token) {
          try {
            const user = await fetchCurrentUser(token);
            if (!active) return;
            const userLang = user.preferredLanguage;
            if (userLang === 'en' || userLang === 'hi' || userLang === 'mr') {
              setLanguageState(userLang);
              initializeI18n(userLang);
            }
            const roles = resolveUserRoles(user);
            const preferredRole: UserRole =
              prefs.activeRole && roles.includes(prefs.activeRole)
                ? prefs.activeRole
                : roles.includes('employer') && !roles.includes('worker')
                  ? 'employer'
                  : 'worker';

            setCurrentUser(user);
            setRoleState(preferredRole);
            await syncFromApi(user, preferredRole);
          } catch (_) {
            await setStoredToken(null);
            if (active) {
              setCurrentUser(null);
              setRoleState(null);
              await syncFromApi(null, null);
            }
          }
        } else {
          await syncFromApi(null, null);
        }
      } catch (err) {
        console.error('Unable to bootstrap app state', err);
      } finally {
        if (active) setIsReady(true);
      }
    })();
    return () => { active = false; };
  }, [syncFromApi]);

  const persistUiPrefs = useCallback(async (next: UiPrefs) => {
    try {
      const existingRaw = await AsyncStorage.getItem(UI_PREFS_KEY);
      const existing = existingRaw ? (JSON.parse(existingRaw) as UiPrefs) : {};
      await AsyncStorage.setItem(UI_PREFS_KEY, JSON.stringify({ ...existing, ...next }));
    } catch (error) {
      console.error('Unable to persist UI prefs', error);
    }
  }, []);

  const value = useMemo<AppState>(() => ({
    isReady,
    isSyncing,
    authUid: currentUser?._id ?? null,
    currentUser,
    workerProfile,
    employerProfile,
    role,
    pendingRole,
    language,
    savedIds,
    gigs,
    jobs,
    applications,
    serviceCategories,
    jobCategories,
    locationsCatalog,
    skillsCatalog,
    notifications,
    workHistory,
    workerSkill,
    workerLocation,
    locationSharingLive,
    setPendingRole,
    completeAuthSession: async (user, token, activeRole) => {
      await setStoredToken(token);
      setCurrentUser(user);
      setRoleState(activeRole);
      await persistUiPrefs({ activeRole });
      if (user.preferredLanguage === 'en' || user.preferredLanguage === 'hi' || user.preferredLanguage === 'mr') {
        setLanguageState(user.preferredLanguage);
        initializeI18n(user.preferredLanguage);
      }
      await syncFromApi(user, activeRole);
    },
    setRole: async (nextRole) => {
      if (!nextRole) {
        setRoleState(null);
        return;
      }
      if (!currentUser) {
        setRoleState(nextRole);
        return;
      }
      const switched = await switchUserRole(nextRole);
      await setStoredToken(switched.token);
      setCurrentUser(switched.user);
      setRoleState(nextRole);
      await persistUiPrefs({ activeRole: nextRole });
      await syncFromApi(switched.user, nextRole);
    },
    setLanguage: (nextLanguage) => {
      setLanguageState(nextLanguage);
      initializeI18n(nextLanguage);
      void persistUiPrefs({ language: nextLanguage });
      if (currentUser) {
        void updatePreferences({ languageCode: nextLanguage }).catch((err) => {
          console.warn('Unable to sync language preference to Firestore', err);
        });
      }
    },
    setWorkerSkill: (nextSkill) => {
      setWorkerSkillState(nextSkill);
      if (currentUser && role === 'worker') {
        const matched = skillsCatalog.find((s) => matchCategorySlug(s.name) === nextSkill);
        if (matched) {
          void updateWorkerProfile({ skills: [matched._id] })
            .then(setWorkerProfile)
            .catch((err) => console.warn('Unable to sync worker skill to Firestore', err));
        }
      }
    },
    setWorkerLocation,
    setLocationSharingLive,
    refreshData: async () => {
      await syncFromApi(currentUser, role);
    },
    toggleSaved: async (itemId) => {
      const currentlySaved = savedIds.includes(itemId);
      setSavedIds((current) =>
        currentlySaved ? current.filter((id) => id !== itemId) : [...current, itemId],
      );
      try {
        if (currentlySaved) {
          await removeSavedBookmark(itemId);
        } else {
          await addSavedBookmark(itemId);
        }
      } catch (err) {
        setSavedIds((current) =>
          currentlySaved ? [...current, itemId] : current.filter((id) => id !== itemId),
        );
        throw err;
      }
    },
    acceptGig: async (gigId) => {
      if (!currentUser) return false;
      let res: Awaited<ReturnType<typeof acceptLocalGig>>;
      try {
        res = await acceptLocalGig(gigId);
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) {
          await syncFromApi(currentUser, role);
          return false;
        }
        throw error;
      }
      const updatedGig = mapWorkRequestToGig(res.workRequest as import('../locales/data/gigs').ApiWorkRequest);
      await acceptGigPaymentRecord(gigId, currentUser.fullName);
      const next = gigsRef.current.map((item) => (item.id === gigId ? updatedGig : item));
      gigsRef.current = next;
      setGigs(next);
      setWorkerLocation(null);
      setLocationSharingLive(false);
      return true;
    },
    completeGig: async (gigId) => {
      if (!currentUser) throw new Error('Sign in before completing this task.');
      const res = await completeLocalGig(gigId);
      const updatedGig = mapWorkRequestToGig(res.workRequest as import('../locales/data/gigs').ApiWorkRequest);
      await completeGigPaymentRecord(gigId);
      const next = gigsRef.current.map((item) => (item.id === gigId ? updatedGig : item));
      gigsRef.current = next;
      setGigs(next);
      setLocationSharingLive(false);
      await syncFromApi(currentUser, role);
    },
    publishGig: async (gigInput) => {
      if (!currentUser) throw new Error('Sign in before posting a task.');
      const matchedCat = serviceCategories.find((c) => matchCategorySlug(c.name) === gigInput.category);
      const serviceCategoryId = matchedCat?._id ?? `service-${gigInput.category}`;
      const created = await publishLocalGig({
        serviceCategoryId,
        title: gigInput.title,
        description: gigInput.description,
        payout: gigInput.payout,
        area: gigInput.area,
        latitude: gigInput.latitude,
        longitude: gigInput.longitude,
      });
      await createPaymentGigRecord({
        id: created._id,
        title: gigInput.title,
        description: gigInput.description,
        payout: gigInput.payout,
        area: gigInput.area,
        category: gigInput.category,
        latitude: gigInput.latitude,
        longitude: gigInput.longitude,
      });
      const mapped = mapWorkRequestToGig(created as import('../locales/data/gigs').ApiWorkRequest);
      const next = mergeById([mapped], gigsRef.current);
      gigsRef.current = next;
      setGigs(next);
      return created._id;
    },
    publishJobListing: async (jobInput) => {
      if (!currentUser) throw new Error('Sign in before posting a job.');
      const desiredStatus = employerProfile?.verificationStatus === 'verified' ? 'active' : 'draft';
      const created = await apiCreateJobListing({
        title: jobInput.title,
        description: jobInput.description,
        salaryMin: jobInput.salaryMin,
        salaryMax: jobInput.salaryMax,
        categoryId: jobCategories[0]?._id ?? null,
        locationId: locationsCatalog[0]?._id ?? null,
        workMode: jobInput.workMode ?? 'onsite',
        jobType: jobInput.jobType ?? 'full-time',
        status: desiredStatus,
      });
      const mapped = mapApiJobToListing(created as import('../locales/data/gigs').ApiJob);
      const next = mergeById([mapped], jobsRef.current);
      jobsRef.current = next;
      setJobs(next);
      return mapped;
    },
    applyToJobListing: async (jobId, coverLetter) => {
      if (!currentUser) throw new Error('Sign in before applying.');
      const createdApp = await apiApplyToJob({ jobId, coverLetter });
      setApplications((curr) => [createdApp, ...curr.filter((a) => a._id !== createdApp._id)]);
    },
    withdrawJobApplication: async (applicationId) => {
      const updated = await apiWithdrawJobApplication(applicationId);
      setApplications((curr) => curr.map((a) => (a._id === applicationId ? updated : a)));
    },
    markArrived: async (gigId, location) => {
      const arrival = await markLocalGigArrived(gigId, location);
      const next = gigsRef.current.map((g) =>
        g.id === gigId ? { ...g, arrivedAt: arrival.arrivedAt } : g,
      );
      gigsRef.current = next;
      setGigs(next);
    },
    markNotificationRead: async (id) => {
      const updated = await apiMarkNotificationRead(id);
      setNotifications((curr) => curr.map((n) => (n._id === id ? updated : n)));
    },
    submitReview: async (params) => {
      await apiSubmitReview(params);
    },
    submitReport: async (params) => {
      await apiSubmitReport(params);
    },
    logout: async () => {
      await setStoredToken(null);
      await signOutUser();
      setCurrentUser(null);
      setWorkerProfile(null);
      setEmployerProfile(null);
      setPendingRole(null);
      setRoleState(null);
      setSavedIds([]);
      setApplications([]);
      setNotifications([]);
      setWorkHistory([]);
      setWorkerLocation(null);
      setLocationSharingLive(false);
      await syncFromApi(null, null);
    },
  }), [
    isReady,
    isSyncing,
    currentUser,
    workerProfile,
    employerProfile,
    role,
    pendingRole,
    language,
    savedIds,
    gigs,
    jobs,
    applications,
    serviceCategories,
    jobCategories,
    locationsCatalog,
    skillsCatalog,
    notifications,
    workHistory,
    workerSkill,
    workerLocation,
    locationSharingLive,
    persistUiPrefs,
    syncFromApi,
  ]);

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useAppState() {
  const context = useContext(AppContext);
  if (!context) throw new Error('useAppState must be used within AppProvider');
  return context;
}
