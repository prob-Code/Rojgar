import { coordinatesForArea, Gig, LocationPoint } from '../locales/data/gigs';
import { API_BASE_URL } from './api';
import { getCurrentFirebaseUid, getFirebaseIdToken } from './firebaseAuth';

// Gigs and payments now live in Postgres behind the stateless API.
// Firebase is used only for login identity (ID token) and push (FCM).
// The exported function names are kept so existing screens keep working.

export type GigPaymentStatus = 'unpaid' | 'pending' | 'paid';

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

export function getFirebaseAuthUid(): string | null {
  return getCurrentFirebaseUid();
}

async function api<T>(path: string, options: { method?: string; body?: unknown; timeoutMs?: number } = {}): Promise<T> {
  const token = await getFirebaseIdToken();
  if (!token) throw new Error('Sign in before using gigs and payments.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 30_000);
  try {
    const response = await fetch(`${API_BASE_URL}${path}`, {
      method: options.method ?? 'GET',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload?.success) {
      throw new Error(payload?.error || `Request failed (${response.status}).`);
    }
    return payload.data as T;
  } finally {
    clearTimeout(timer);
  }
}

// The gig row is created by publishLocalGig() in Postgres. This step used to
// mirror it into Firebase; now it only verifies the server record exists.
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
  await api<Gig>(`/v1/gigs/${gigInput.id}`);
}

export async function acceptGigPaymentRecord(gigId: string, _workerName?: string) {
  await api<Gig>(`/v1/gigs/${gigId}/accept`, { method: 'POST', body: {} });
}

export async function startGigPaymentRecord(gigId: string) {
  await api<Gig>(`/v1/gigs/${gigId}/start`, { method: 'POST', body: {} });
}

export async function completeGigPaymentRecord(gigId: string) {
  await api<Gig>(`/v1/gigs/${gigId}/complete`, { method: 'POST', body: {} });
}

export async function confirmGigPaymentCompletion(gigId: string) {
  await api<Gig>(`/v1/gigs/${gigId}/confirm-completion`, { method: 'POST', body: {} });
}

export async function publishGigWorkerLocation(
  gigId: string,
  latitude: number,
  longitude: number,
  accuracy?: number | null,
) {
  await api(`/v1/gigs/${gigId}/location`, {
    method: 'PUT',
    body: { latitude, longitude, accuracy: accuracy ?? null },
  });
}

export function subscribeToGigWorkerLocation(
  gigId: string,
  onChange: (location: (LocationPoint & { workerUid: string; updatedAt: number }) | null) => void,
  onError: (error: Error) => void,
) {
  let stopped = false;
  const poll = async () => {
    try {
      const point = await api<(LocationPoint & { updatedAt: number }) | null>(
        `/v1/gigs/${gigId}/location`,
      );
      if (stopped) return;
      onChange(point ? { ...point, workerUid: '' } : null);
    } catch (error) {
      if (!stopped) onError(error instanceof Error ? error : new Error('Location update failed.'));
    }
  };
  void poll();
  const timer = setInterval(poll, 5_000);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

// Paginated feed + my gigs from Postgres (never downloads all gigs).
export async function fetchFirebaseGigs(): Promise<Gig[]> {
  const [feed, mineCustomer, mineWorker] = await Promise.all([
    api<{ items: Gig[] }>('/v1/gigs?limit=30'),
    api<{ items: Gig[] }>('/v1/gigs/mine?role=customer&limit=50').catch(() => ({ items: [] as Gig[] })),
    api<{ items: Gig[] }>('/v1/gigs/mine?role=worker&limit=50').catch(() => ({ items: [] as Gig[] })),
  ]);
  const byId = new Map<string, Gig>();
  for (const gig of [...feed.items, ...mineCustomer.items, ...mineWorker.items]) {
    // Backend stores 0,0 when a gig has no pin; fall back to the area centre
    // so the map never centres on the ocean off Africa.
    const hasPin = Number.isFinite(gig.latitude) && Number.isFinite(gig.longitude)
      && !(gig.latitude === 0 && gig.longitude === 0);
    byId.set(gig.id, hasPin ? gig : { ...gig, ...coordinatesForArea(gig.area || gig.address || 'Nagpur') });
  }
  return [...byId.values()];
}

export function subscribeToFirebaseGigs(
  onChange: (gigs: Gig[]) => void,
  onError: (error: Error) => void,
) {
  let stopped = false;
  const poll = async () => {
    try {
      const gigs = await fetchFirebaseGigs();
      if (!stopped) onChange(gigs);
    } catch (error) {
      if (!stopped) onError(error instanceof Error ? error : new Error('Task updates failed.'));
    }
  };
  void poll();
  const timer = setInterval(poll, 15_000);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

export async function fetchGigPaymentStatus(gigId: string): Promise<GigPaymentStatus> {
  const data = await api<{ status: string }>(`/payments/status/${gigId}`);
  if (data.status === 'paid') return 'paid';
  if (data.status === 'pending' || data.status === 'creating') return 'pending';
  return 'unpaid';
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function createGigPaymentOrder(gigId: string): Promise<CreateOrderResponse> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt <= ORDER_CREATION_RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      return await api<CreateOrderResponse>('/payments/create-order', {
        method: 'POST',
        body: { gigId, idempotencyKey: `gig-${gigId}` },
        timeoutMs: PAYMENT_REQUEST_TIMEOUT_MS,
      });
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message : '';
      const retryable = /already being created|network|fetch|abort/i.test(message);
      if (!retryable || attempt === ORDER_CREATION_RETRY_DELAYS_MS.length) break;
      await sleep(
        ORDER_NETWORK_RETRY_DELAYS_MS[attempt] ?? ORDER_CREATION_RETRY_DELAYS_MS[attempt],
      );
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Could not create the payment order.');
}

export async function verifyGigPayment(params: VerifyPaymentRequest) {
  return api<{ status: string; gigId: string; paid: boolean }>('/payments/verify', {
    method: 'POST',
    body: {
      gigId: params.gigId,
      razorpayOrderId: params.razorpay_order_id,
      razorpayPaymentId: params.razorpay_payment_id,
      razorpaySignature: params.razorpay_signature,
    },
    timeoutMs: PAYMENT_REQUEST_TIMEOUT_MS,
  });
}
