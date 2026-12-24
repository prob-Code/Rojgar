import { getAuth } from '@firebase/auth';
import { get, getDatabase, ref, set, update } from 'firebase/database';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { Gig } from '../locales/data/gigs';
import { getFirebaseApp } from './firebaseAuth';

export type GigPaymentStatus = 'unpaid' | 'pending' | 'paid';

type GigPaymentRecord = {
  status?: string;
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

export function getFirebaseServices() {
  const app = getFirebaseApp();
  if (!app) throw new Error('Firebase is not configured.');
  const user = getAuth(app).currentUser;
  if (!user) throw new Error('Sign in with Firebase before using gig payments.');
  return { app, database: getDatabase(app), uid: user.uid };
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
  latitude: number;
  longitude: number;
}) {
  const { database, uid } = getFirebaseServices();
  validateGigId(gigInput.id);
  await set(ref(database, `gigs/${gigInput.id}`), {
    id: gigInput.id,
    title: gigInput.title,
    customer: 'Customer',
    customerUid: uid,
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
  await update(ref(database, `gigs/${gigId}`), {
    status: 'accepted',
    workerUid: uid,
    ...(workerName ? { workerId: workerName } : {}),
  });
}

export async function completeGigPaymentRecord(gigId: string) {
  const { database, uid } = getFirebaseServices();
  validateGigId(gigId);
  const gigRef = ref(database, `gigs/${gigId}`);
  const snapshot = await get(gigRef);
  if (!snapshot.exists() || snapshot.child('workerUid').val() !== uid) {
    throw new Error('Only the assigned worker can complete this task.');
  }
  if (snapshot.child('status').val() === 'completed') return;
  if (snapshot.child('status').val() !== 'accepted') {
    throw new Error('Only an accepted task can be marked complete.');
  }
  await update(gigRef, { status: 'completed' });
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
  const { app } = getFirebaseServices();
  validateGigId(gigId);
  const createOrder = httpsCallable<{ gigId: string }, CreateOrderResponse>(
    getFunctions(app, 'asia-south1'),
    'createGigPaymentOrder',
  );
  const response = await createOrder({ gigId });
  return response.data;
}

export async function verifyGigPayment(params: VerifyPaymentRequest) {
  const { app } = getFirebaseServices();
  validateGigId(params.gigId);
  const verify = httpsCallable<VerifyPaymentRequest, { paid: boolean; paymentId: string }>(
    getFunctions(app, 'asia-south1'),
    'verifyGigPayment',
  );
  const response = await verify(params);
  return response.data;
}
