import { getAuth } from '@firebase/auth';
import { equalTo, get, getDatabase, onValue, orderByChild, query, ref, remove, runTransaction, set } from 'firebase/database';
import { Gig, LocationPoint } from '../locales/data/gigs';
import { API_BASE_URL } from './api';
import { getFirebaseApp } from './firebaseAuth';

export type GigPaymentStatus = 'unpaid' | 'pending' | 'paid';

type GigPaymentRecord = {
  status?: string;
  paymentId?: string;
};

type CreateOrderResponse = {
  keyId: string;
  orderId: string;
  amount: number;
  currency: 'INR';
  gigId: string;
};

type VerifyPaymentRequest = {
  gigId: string;
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
};

const PAYMENT_REQUEST_TIMEOUT_MS = 120_000;
const ORDER_CREATION_RETRY_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 8_000];
const ORDER_NETWORK_RETRY_DELAYS_MS = [1_500, 3_000, 6_000];

export function getFirebaseServices() {
  const app = getFirebaseApp();
  if (!app) throw new Error('Firebase is not configured.');
  const user = getAuth(app).currentUser;
  if (!user) throw new Error('Sign in with Firebase before using gig payments.');
  return { app, database: getDatabase(app), uid: user.uid };
}

export function getFirebaseAuthUid(): string | null {
  const app = getFirebaseApp();
  return app ? getAuth(app).currentUser?.uid ?? null : null;
}

function validateGigId(gigId: string) {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(gigId)) {
    throw new Error('This gig cannot be synchronized with Firebase because its id is invalid.');
  }
}

export async function createPaymentGigRecord(gigInput: {
  id: string;
  title: string;
  description: string;
  payout: number;
  area: string;
  category: Gig['category'];
  customer: string;
  employerId?: string;
  employerUserId?: string;
  latitude: number;
  longitude: number;
}) {
  const { database, uid } = getFirebaseServices();
  validateGigId(gigInput.id);
  await set(ref(database, `gigs/${gigInput.id}`), {
    id: gigInput.id,
    title: gigInput.title,
    customer: gigInput.customer,
    customerUid: uid,
    ...(gigInput.employerId ? { employerId: gigInput.employerId } : {}),
    ...(gigInput.employerUserId ? { employerUserId: gigInput.employerUserId } : {}),
    description: gigInput.description,
    area: gigInput.area,
    payout: gigInput.payout,
    category: gigInput.category,
    latitude: gigInput.latitude,
    longitude: gigInput.longitude,
    distanceKm: 0,
    etaMinutes: 45,
    status: 'open',
    createdAt: new Date().toISOString(),
  });
}
export async function acceptGigPaymentRecord(gigId: string, workerName?: string) {
  const { database, uid } = getFirebaseServices();
  validateGigId(gigId);
  const gigRef = ref(database, `gigs/${gigId}`);
  let result;
  try {
    result = await runTransaction(gigRef, (current: Record<string, unknown> | null) => {
      if (!current || current.status !== 'open' || current.customerUid === uid || current.workerUid) return;
      return {
        ...current,
        status: 'accepted',
        workerUid: uid,
        ...(workerName ? { workerId: workerName } : {}),
        acceptedAt: Date.now(),
      };
    }, { applyLocally: false });
  } catch (error) {
    if (isFirebasePermissionDenied(error)) throw firebaseRulesError();
    throw error;
  }
  const current = result.snapshot.val() as Record<string, unknown> | null;
  if (!result.committed && current?.status === 'accepted' && current.workerUid === uid) return;
  if (!result.committed && !current) throw new Error('This task is missing from Firebase Realtime Database. Refresh the task list; older API-only tasks cannot be accepted through the live gig flow.');
  if (!result.committed && current?.customerUid === uid) throw new Error('You cannot accept your own task.');
  if (!result.committed) throw new Error('This task has already been accepted or is no longer available.');
}

export async function startGigPaymentRecord(gigId: string) {
  return transitionGig(gigId, (current, uid) => {
    if (current.status !== 'accepted' || current.workerUid !== uid) return;
    return { ...current, status: 'in_progress', startedAt: Date.now() };
  }, (current, uid) => current.status === 'in_progress' && current.workerUid === uid);
}

export async function completeGigPaymentRecord(gigId: string) {
  await transitionGig(gigId, (current, uid) => {
    if (current.status !== 'in_progress' || current.workerUid !== uid) return;
    return { ...current, status: 'completion_pending', completionSubmittedAt: Date.now() };
  }, (current, uid) => current.status === 'completion_pending' && current.workerUid === uid);
  const { database } = getFirebaseServices();
  await remove(ref(database, `gigLocations/${gigId}`));
}

export async function confirmGigPaymentCompletion(gigId: string) {
  return transitionGig(gigId, (current, uid) => {
    if (current.status !== 'completion_pending' || current.customerUid !== uid) return;
    const customerConfirmedAt = Date.now();
    return {
      ...current,
      status: 'completed',
      customerConfirmedAt,
      completedAt: customerConfirmedAt,
      completionConfirmedAt: customerConfirmedAt,
      payoutRecord: { status: 'pending', createdAt: customerConfirmedAt },
    };
  }, (current, uid) => current.status === 'completed' && current.customerUid === uid);
}

export async function publishGigWorkerLocation(gigId: string, latitude: number, longitude: number, accuracy?: number | null) {
  const { database, uid } = getFirebaseServices();
  validateGigId(gigId);
  await set(ref(database, `gigLocations/${gigId}`), {
    latitude,
    longitude,
    ...(typeof accuracy === 'number' ? { accuracy } : {}),
    workerUid: uid,
    updatedAt: Date.now(),
  });
}

export function subscribeToGigWorkerLocation(
  gigId: string,
  onChange: (location: (LocationPoint & { workerUid: string; updatedAt: number }) | null) => void,
  onError: (error: Error) => void,
) {
  validateGigId(gigId);
  const { database } = getFirebaseServices();
  return onValue(ref(database, `gigLocations/${gigId}`), (snapshot) => {
    if (!snapshot.exists()) {
      onChange(null);
      return;
    }
    const value = snapshot.val() as Record<string, unknown>;
    if (typeof value.latitude !== 'number' || typeof value.longitude !== 'number'
      || typeof value.workerUid !== 'string' || typeof value.updatedAt !== 'number') {
      onError(new Error('The worker location record is incomplete.'));
      return;
    }
    onChange({
      latitude: value.latitude,
      longitude: value.longitude,
      workerUid: value.workerUid,
      updatedAt: value.updatedAt,
      accuracy: typeof value.accuracy === 'number' ? value.accuracy : null,
    });
  }, (error) => onError(new Error(error.message)));
}

async function transitionGig(
  gigId: string,
  transition: (current: Record<string, unknown>, uid: string) => Record<string, unknown> | undefined,
  alreadyApplied: (current: Record<string, unknown>, uid: string) => boolean,
): Promise<void> {
  const { database, uid } = getFirebaseServices();
  validateGigId(gigId);
  let result;
  try {
    result = await runTransaction(ref(database, `gigs/${gigId}`), (raw: Record<string, unknown> | null) => {
      if (!raw) return;
      return transition(raw, uid);
    }, { applyLocally: false });
  } catch (error) {
    if (isFirebasePermissionDenied(error)) throw firebaseRulesError();
    throw error;
  }
  const current = result.snapshot.val() as Record<string, unknown> | null;
  if (!result.committed && current && alreadyApplied(current, uid)) return;
  if (!result.committed && !current) throw new Error('This task is missing from Firebase Realtime Database. Refresh the task list and ask the customer to repost it if it remains unavailable.');
  if (!result.committed) throw new Error('Task status changed or this account is not allowed to perform that action.');
}

function isFirebasePermissionDenied(error: unknown) {
  const code = (error as { code?: unknown } | null)?.code;
  const message = error instanceof Error ? error.message : '';
  return code === 'PERMISSION_DENIED' || code === 'database/permission-denied' || /permission_denied/i.test(message);
}

function firebaseRulesError() {
  return new Error('Firebase rejected this task update. Deploy the current database.rules.json to the same Firebase project used by this app, then confirm the signed-in Firebase account matches the task participant.');
}

export async function fetchFirebaseGigs(): Promise<Gig[]> {
  const { database, uid } = getFirebaseServices();
  const gigsRef = ref(database, 'gigs');
  const snapshots = await Promise.all([
    get(query(gigsRef, orderByChild('status'), equalTo('open'))),
    get(query(gigsRef, orderByChild('customerUid'), equalTo(uid))),
    get(query(gigsRef, orderByChild('workerUid'), equalTo(uid))),
  ]);
  const records = new Map<string, Record<string, unknown>>();
  for (const snapshot of snapshots) {
    snapshot.forEach((child) => {
      const record = child.val() as Record<string, unknown>;
      records.set(child.key!, { ...record, id: record.id ?? child.key });
    });
  }
  return [...records.values()].map((record) => {
    const location = typeof record.area === 'string' ? record.area : 'Nagpur';
    const payment = record.payment as GigPaymentRecord | undefined;
    const payoutRecord = record.payoutRecord as { status?: Gig['payoutStatus'] } | undefined;
    const rawStatus = record.status;
    const status: Gig['status'] = rawStatus === 'accepted' || rawStatus === 'in_progress' || rawStatus === 'completion_pending' || rawStatus === 'completed' ? rawStatus : 'open';
    return {
      id: String(record.id),
      title: String(record.title ?? 'Task'),
      customer: String(record.customer ?? 'Customer'),
      description: String(record.description ?? ''),
      area: location,
      address: location,
      payout: typeof record.payout === 'number' ? record.payout : 0,
      category: (record.category as Gig['category']) ?? 'other',
      latitude: typeof record.latitude === 'number' ? record.latitude : 21.1458,
      longitude: typeof record.longitude === 'number' ? record.longitude : 79.0882,
      distanceKm: 0,
      etaMinutes: typeof record.etaMinutes === 'number' ? record.etaMinutes : 45,
      status,
      employerUserId: typeof record.employerUserId === 'string' ? record.employerUserId : undefined,
      employerId: typeof record.employerId === 'string' ? record.employerId : undefined,
      customerUid: typeof record.customerUid === 'string' ? record.customerUid : undefined,
      workerUserId: typeof record.workerUid === 'string' ? record.workerUid : undefined,
      workerId: typeof record.workerId === 'string' ? record.workerId : undefined,
      paymentStatus: payment?.status === 'paid' ? 'paid' : payment?.status === 'pending' ? 'pending' : undefined,
      paymentReference: payment?.paymentId,
      payoutStatus: payoutRecord?.status,
      completionConfirmedAt: typeof record.completionConfirmedAt === 'number' ? record.completionConfirmedAt : undefined,
      createdAt: String(record.createdAt ?? new Date().toISOString()),
    } satisfies Gig;
  });
}

export function subscribeToFirebaseGigs(onChange: (gigs: Gig[]) => void, onError: (error: Error) => void) {
  const { database, uid } = getFirebaseServices();
  const gigsRef = ref(database, 'gigs');
  let refreshInFlight = false;
  let refreshAgain = false;
  const refresh = async () => {
    if (refreshInFlight) {
      refreshAgain = true;
      return;
    }
    refreshInFlight = true;
    try {
      onChange(await fetchFirebaseGigs());
    } catch (error) {
      onError(error instanceof Error ? error : new Error('Unable to refresh task updates.'));
    } finally {
      refreshInFlight = false;
      if (refreshAgain) {
        refreshAgain = false;
        void refresh();
      }
    }
  };
  const subscriptions = [
    query(gigsRef, orderByChild('status'), equalTo('open')),
    query(gigsRef, orderByChild('customerUid'), equalTo(uid)),
    query(gigsRef, orderByChild('workerUid'), equalTo(uid)),
  ].map((taskQuery) => onValue(taskQuery, () => { void refresh(); }, onError));
  return () => subscriptions.forEach((unsubscribe) => unsubscribe());
}

export async function fetchGigPaymentStatus(gigId: string): Promise<GigPaymentStatus> {
  const { database } = getFirebaseServices();
  validateGigId(gigId);
  const snapshot = await get(ref(database, `gigs/${gigId}/payment`));
  if (!snapshot.exists()) return 'unpaid';
  const payment = snapshot.val() as GigPaymentRecord;
  return payment.status === 'paid' ? 'paid' : 'pending';
}

export async function createGigPaymentOrder(gigId: string) {
  validateGigId(gigId);
  const createOrder = async (attempt = 0, networkAttempt = 0): Promise<CreateOrderResponse> => {
    try {
      return await paymentApiRequest<CreateOrderResponse>('/payments/create-order', 'POST', { gigId });
    } catch (error) {
      const code = String((error as { code?: unknown } | null)?.code ?? '');
      if (code === 'order-in-progress' && attempt < ORDER_CREATION_RETRY_DELAYS_MS.length) {
        await new Promise((resolve) => setTimeout(resolve, ORDER_CREATION_RETRY_DELAYS_MS[attempt]));
        return createOrder(attempt + 1, networkAttempt);
      }
      // A native fetch can be cancelled after the server has already saved the order.
      // Repeating the same gig request is safe: the backend returns its pending order.
      if (code === 'payment-api-unreachable' && networkAttempt < ORDER_NETWORK_RETRY_DELAYS_MS.length) {
        await new Promise((resolve) => setTimeout(resolve, ORDER_NETWORK_RETRY_DELAYS_MS[networkAttempt]));
        return createOrder(attempt, networkAttempt + 1);
      }
      throw error;
    }
  };
  return createOrder();
}

export async function verifyGigPayment(params: VerifyPaymentRequest) {
  validateGigId(params.gigId);
  return paymentApiRequest<{ paid: boolean; paymentId: string }>('/payments/verify', 'POST', params);
}

async function paymentApiRequest<T>(path: string, method: 'GET' | 'POST', body?: unknown): Promise<T> {
  const { app } = getFirebaseServices();
  const user = getAuth(app).currentUser;
  if (!user) throw new Error('Sign in with Firebase before using payments.');
  const token = await user.getIdToken();
  const controller = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, PAYMENT_REQUEST_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: controller.signal,
    });
  } catch (cause) {
    const causeMessage = cause instanceof Error ? cause.message : String(cause ?? 'network request failed');
    const requestTimedOut = timedOut || /timed? ?out/i.test(causeMessage);
    const error = new Error(
      requestTimedOut
        ? `The payment server did not respond in time: ${API_BASE_URL}${path}. Check payment status before retrying.`
        : `Unable to reach ${API_BASE_URL}${path}: ${causeMessage}`,
    ) as Error & { code?: string };
    error.code = requestTimedOut ? 'payment-api-timeout' : 'payment-api-unreachable';
    throw error;
  } finally {
    clearTimeout(timeout);
  }
  const payload = await response.json().catch(() => null) as {
    success?: boolean;
    data?: T;
    error?: string | { code?: string; message?: string };
  } | null;
  if (!response.ok || !payload?.success || payload.data === undefined) {
    const errorCode = typeof payload?.error === 'object' ? payload.error.code : undefined;
    const message = typeof payload?.error === 'string'
      ? payload.error
      : payload?.error?.message || `Payment API request failed (${response.status}).`;
    const error = new Error(message) as Error & { code?: string };
    error.code = errorCode || (response.status === 404 ? 'not-found' : `http-${response.status}`);
    throw error;
  }
  return payload.data;
}
