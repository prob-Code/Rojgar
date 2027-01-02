import Constants from 'expo-constants';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { createEmailAccount, getFirebaseIdToken, signInWithEmail } from './firebaseAuth';

export type LocationPoint = {
  latitude: number;
  longitude: number;
};

export type ApiJob = {
  _id: string;
  [key: string]: unknown;
};

// Import the more specific ApiWorkRequest type from the locales data
// This ensures consistency between API responses and frontend models
import type { ApiWorkRequest as LocalApiWorkRequest } from '../locales/data/gigs';

export type ApiWorkRequest = {
  _id: string;
  employerId: string;
  employerUserId?: string | null;
  serviceCategoryId: string;
  categorySlug?: string;
  categoryName?: string;
  customerName?: string;
  assignedWorkerProfileId?: string | null;
  workerUserId?: string | null;
  workerName?: string | null;
  arrivedAt?: string | null;
  title: string;
  description?: string | null;
  budget?: { min?: number; max?: number; currency?: string; period?: string } | null;
  workLocation?: {
    address?: string;
    city?: string;
    state?: string;
    country?: string;
    postalCode?: string;
  } | null;
};

const TOKEN_STORAGE_KEY = 'rojgar_saathi_auth_token_v1';

function resolveApiBaseUrl(): string {
  const runtimeApiUrl = Constants.expoConfig?.extra?.apiBaseUrl;
  const explicit = (typeof runtimeApiUrl === 'string' ? runtimeApiUrl.trim() : '')
    || process.env.EXPO_PUBLIC_API_URL?.trim();
  if (explicit) {
    return explicit.replace(/\/+$/, '');
  }

  const hostUri =
    Constants.expoConfig?.hostUri
    || (Constants as unknown as { manifest2?: { extra?: { expoGo?: { debuggerHost?: string } } } })
      .manifest2?.extra?.expoGo?.debuggerHost;

  if (hostUri && Platform.OS !== 'web') {
    const host = hostUri.split(':')[0];
    if (host) {
      return `http://${host}:3001/api`;
    }
  }

  if (Platform.OS === 'android') {
    return 'http://10.0.2.2:3001/api';
  }
  return 'http://localhost:3001/api';
}

export const API_BASE_URL = resolveApiBaseUrl();

let lastWarmUpAt = 0;
let warmUpInFlight: Promise<boolean> | null = null;
const WARM_UP_THROTTLE_MS = 4 * 60_000;
const WARM_UP_TIMEOUT_MS = 75_000;

// Wake a sleeping free-tier API server before the user needs it (payment,
// sign-in). Non-blocking and throttled; failure is diagnostic only.
export function warmUpApiServer(options: { force?: boolean } = {}): Promise<boolean> {
  const now = Date.now();
  if (warmUpInFlight) return warmUpInFlight;
  if (!options.force && now - lastWarmUpAt < WARM_UP_THROTTLE_MS) {
    return Promise.resolve(true);
  }
  lastWarmUpAt = now;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), WARM_UP_TIMEOUT_MS);
  warmUpInFlight = fetch(`${API_BASE_URL}/health`, { method: 'GET', signal: controller.signal })
    .then((response) => response.ok)
    .catch((error) => {
      console.warn('API warm-up did not complete', error);
      return false;
    })
    .finally(() => {
      clearTimeout(timeout);
      warmUpInFlight = null;
    });
  return warmUpInFlight;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function getStoredToken(): Promise<string | null> {
  return getFirebaseIdToken();
}

export async function setStoredToken(_token: string | null): Promise<void> {
  // No backend session token exists anymore. Firebase Auth owns the session;
  // the API verifies the Firebase ID token on every request.
}

async function apiRequest<T>(
  path: string,
  options: { method?: string; token?: string | null; body?: unknown } = {},
  retriedAfterRefresh = false,
): Promise<T> {
  const token = options.token !== undefined ? options.token : await getStoredToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'Could not reach the server. Check your internet connection and try again.');
  }

  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.success) {
    // A stale/expired ID token is common right after sign-in or long idle:
    // force-refresh once and retry instead of showing a raw 401.
    if (response.status === 401 && options.token === undefined && !retriedAfterRefresh) {
      const freshToken = await getFirebaseIdToken(true);
      if (freshToken && freshToken !== token) {
        return apiRequest<T>(path, { ...options, token: freshToken }, true);
      }
    }
    const message = response.status === 401
      ? 'Your sign-in session could not be verified. Please sign in again.'
      : payload?.error || 'Something went wrong. Please try again.';
    throw new ApiError(response.status, message);
  }
  return payload.data as T;
}

export type ApiUser = {
  _id: string;
  fullName: string;
  email: string;
  phone?: string | null;
  role: string | string[];
  roles?: string[];
  preferredLanguage?: string;
  isVerified: boolean;
  isActive: boolean;
};

export type ApiWorkerProfile = {
  _id: string;
  userId: string;
  skills: string[];
  experienceYears: number;
  dailyWage: number | null;
  availability: 'available' | 'unavailable';
  serviceRadiusKm: number;
  locationId: string | null;
  verificationStatus: string;
};

export type ApiEmployerProfile = {
  _id: string;
  userId: string;
  companyName: string;
  companyDescription: string | null;
  industry: string | null;
  verificationStatus: string;
};

export type CatalogItem = {
  _id: string;
  name: string;
  description?: string | null;
  code?: string;
  category?: string;
};

export type ApiApplication = {
  _id: string;
  jobId: string;
  applicantId: string;
  resumeId?: string | null;
  coverLetter?: string | null;
  status: 'applied' | 'shortlisted' | 'rejected' | 'hired' | 'withdrawn';
  appliedAt: string;
  updatedAt: string;
};

export type ApiNotification = {
  _id: string;
  userId: string;
  title: string;
  message: string;
  type: string;
  isRead: boolean;
  createdAt: string;
};

export type ApiWorkHistory = {
  _id: string;
  workerId: string;
  workRequestId: string;
  startDate: string;
  endDate: string | null;
  amountPaid: number | null;
  status: string;
};

export type ApiAiSession = {
  _id: string;
  userId: string;
  sessionType: string;
  messages: { role: 'user' | 'assistant'; content: string; timestamp: string }[];
  createdAt: string;
};

export async function registerAccount(params: {
  fullName: string;
  email: string;
  password: string;
  phone?: string;
  role: 'worker' | 'employer';
  preferredLanguage?: string;
}) {
  const credential = await createEmailAccount(params.email, params.password);
  const token = await credential.user.getIdToken();
  await apiRequest<ApiUser>('/users/me', {
    method: 'PATCH',
    token,
    body: {
      fullName: params.fullName,
      phone: params.phone,
      preferredLanguage: params.preferredLanguage,
    },
  });
  const switched = await switchUserRole(params.role, token);
  return { user: switched.user, token };
}

export async function loginAccount(params: { email: string; password: string }) {
  const credential = await signInWithEmail(params.email, params.password);
  const token = await credential.user.getIdToken();
  const user = await fetchCurrentUser(token);
  return { user, token };
}

export async function fetchCurrentUser(token?: string | null) {
  return apiRequest<ApiUser>('/users/me', { token });
}

export async function switchUserRole(targetRole: 'worker' | 'employer', token?: string) {
  return apiRequest<{ user: ApiUser; activeRole: 'worker' | 'employer'; token: string }>(
    '/users/me/switch-role',
    {
      method: 'POST',
      ...(token ? { token } : {}),
      body: { targetRole },
    },
  );
}

export async function fetchServiceCategories() {
  return apiRequest<CatalogItem[]>('/catalog/service-categories', { token: null });
}

export async function fetchJobCategories() {
  return apiRequest<CatalogItem[]>('/catalog/categories', { token: null });
}

export async function fetchSkillsCatalog() {
  return apiRequest<CatalogItem[]>('/catalog/skills', { token: null });
}

export async function fetchLocationsCatalog() {
  return apiRequest<({ _id: string; city: string; state: string })[]>('/catalog/locations', {
    token: null,
  });
}

export async function fetchWorkerProfile() {
  return apiRequest<ApiWorkerProfile>('/workers/profile');
}

export async function updateWorkerProfile(updates: {
  skills?: string[];
  dailyWage?: number | null;
  experienceYears?: number;
  availability?: 'available' | 'unavailable';
  serviceRadiusKm?: number;
}) {
  return apiRequest<ApiWorkerProfile>('/workers/profile', {
    method: 'PUT',
    body: updates,
  });
}

export async function fetchEmployerProfile() {
  return apiRequest<ApiEmployerProfile>('/employers/profile');
}

export async function fetchOpenLocalGigs() {
  return apiRequest<ApiWorkRequest[]>('/local-work/requests?status=open&limit=50', { token: null });
}

export async function fetchMyEmployerGigs() {
  return apiRequest<ApiWorkRequest[]>('/local-work/my-requests?limit=50');
}

export async function fetchMyWorkerGigs() {
  return apiRequest<ApiWorkRequest[]>('/local-work/my-gigs?limit=50');
}

export async function fetchActiveJobs() {
  return apiRequest<ApiJob[]>('/jobs?status=active&limit=50', { token: null });
}

export async function fetchMyEmployerJobs() {
  return apiRequest<ApiJob[]>('/jobs/mine?limit=50');
}

export async function createJobListing(params: {
  title: string;
  description: string;
  salaryMin: number;
  salaryMax: number;
  categoryId?: string | null;
  locationId?: string | null;
  workMode?: 'remote' | 'hybrid' | 'onsite';
  jobType?: 'full-time' | 'part-time' | 'contract' | 'internship';
  status?: 'draft' | 'active';
}) {
  return apiRequest<ApiJob>('/jobs', {
    method: 'POST',
    body: {
      title: params.title,
      description: params.description,
      categoryId: params.categoryId ?? null,
      locationId: params.locationId ?? null,
      salary: {
        min: params.salaryMin,
        max: params.salaryMax,
        currency: 'INR',
        period: 'monthly',
      },
      workMode: params.workMode ?? 'onsite',
      jobType: params.jobType ?? 'full-time',
      status: params.status ?? 'draft',
    },
  });
}

export async function fetchMyApplications() {
  return apiRequest<ApiApplication[]>('/applications?limit=50');
}

export async function applyToJob(params: { jobId: string; coverLetter?: string }) {
  return apiRequest<ApiApplication>('/applications', {
    method: 'POST',
    body: params,
  });
}

export async function withdrawJobApplication(applicationId: string) {
  return apiRequest<ApiApplication>(`/applications/${encodeURIComponent(applicationId)}/status`, {
    method: 'PATCH',
    body: { status: 'withdrawn' },
  });
}

export async function publishLocalGig(params: {
  serviceCategoryId: string;
  title: string;
  description: string;
  payout: number;
  area: string;
  latitude: number;
  longitude: number;
}) {
  return apiRequest<ApiWorkRequest>('/local-work/requests', {
    method: 'POST',
    body: {
      serviceCategoryId: params.serviceCategoryId,
      title: params.title,
      description: params.description,
      budget: { min: params.payout, max: params.payout, currency: 'INR', period: 'daily' },
      workLocation: {
        address: params.area,
        latitude: params.latitude,
        longitude: params.longitude,
      },
      requiredWorkers: 1,
    },
  });
}

export async function acceptLocalGig(gigId: string) {
  return apiRequest<{ workRequest: ApiWorkRequest }>(`/local-work/requests/${encodeURIComponent(gigId)}/accept`, {
    method: 'POST',
  });
}

export async function startLocalGig(gigId: string) {
  return apiRequest<{ workRequest: ApiWorkRequest }>(`/local-work/requests/${encodeURIComponent(gigId)}/start`, {
    method: 'POST',
  });
}

export async function completeLocalGig(gigId: string) {
  return apiRequest<{ workRequest: ApiWorkRequest }>(`/local-work/requests/${encodeURIComponent(gigId)}/complete`, {
    method: 'POST',
  });
}

export async function confirmLocalGigCompletion(gigId: string) {
  return apiRequest<{ workRequest: ApiWorkRequest }>(`/local-work/requests/${encodeURIComponent(gigId)}/confirm-completion`, {
    method: 'POST',
  });
}

export async function fetchLocalGigRoute(gigId: string, origin: LocationPoint) {
  const query = `originLat=${encodeURIComponent(origin.latitude)}&originLng=${encodeURIComponent(origin.longitude)}`;
  return apiRequest<{
    workRequestId: string;
    encodedPolyline: string;
    distanceMeters: number;
    durationSeconds: number;
  }>(`/local-work/requests/${encodeURIComponent(gigId)}/route?${query}`);
}

export async function markLocalGigArrived(gigId: string, location: LocationPoint) {
  return apiRequest<{ arrivedAt: string; arrivalLocation: LocationPoint }>(
    `/local-work/requests/${encodeURIComponent(gigId)}/arrive`,
    {
      method: 'POST',
      body: location,
    },
  );
}

export async function fetchSavedBookmarks() {
  return apiRequest<{ _id: string; jobId: string; itemType?: string; savedAt: string }[]>(
    '/saved-jobs?limit=100',
  );
}

export async function addSavedBookmark(jobId: string) {
  return apiRequest('/saved-jobs', {
    method: 'POST',
    body: { jobId },
  });
}

export async function removeSavedBookmark(jobId: string) {
  return apiRequest(`/saved-jobs/${encodeURIComponent(jobId)}`, {
    method: 'DELETE',
  });
}

export async function updatePreferences(params: { languageCode?: string; jobAlertEnabled?: boolean }) {
  return apiRequest('/preferences', {
    method: 'PUT',
    body: params,
  });
}

export async function fetchNotifications() {
  return apiRequest<ApiNotification[]>('/notifications?limit=30');
}

export async function markNotificationRead(id: string) {
  return apiRequest<ApiNotification>(`/notifications/${encodeURIComponent(id)}/read`, {
    method: 'PATCH',
  });
}

export async function fetchWorkHistory() {
  return apiRequest<ApiWorkHistory[]>('/work-history');
}

export async function submitReview(params: {
  revieweeId: string;
  workRequestId?: string;
  rating: number;
  comment?: string;
}) {
  return apiRequest('/reviews', {
    method: 'POST',
    body: params,
  });
}

export async function submitReport(params: {
  reportedJobId?: string;
  reportedUserId?: string;
  reason: string;
  description?: string;
}) {
  return apiRequest('/reports', {
    method: 'POST',
    body: params,
  });
}

export async function fetchAiSessions() {
  return apiRequest<ApiAiSession[]>('/ai/sessions');
}

export async function sendAiMessage(params: { sessionId?: string | null; message: string }) {
  return apiRequest<ApiAiSession>('/ai/sessions/message', {
    method: 'POST',
    body: params,
  });
}
