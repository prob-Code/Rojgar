import { randomUUID } from 'node:crypto';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getDatabase } from 'firebase-admin/database';
import { defineSecret } from 'firebase-functions/params';
import { HttpsError, onCall, onRequest } from 'firebase-functions/v2/https';
import { verifyRazorpaySignature, verifyRazorpayWebhookSignature } from './razorpaySecurity.js';

const googleRoutesApiKey = defineSecret('GOOGLE_ROUTES_API_KEY');
const groqApiKey = defineSecret('GROQ_API_KEY');
const razorpayKeyId = defineSecret('RAZORPAY_KEY_ID');
const razorpayKeySecret = defineSecret('RAZORPAY_KEY_SECRET');
const razorpayWebhookSecret = defineSecret('RAZORPAY_WEBHOOK_SECRET');
const functionsRegion = 'asia-south1';
const groqModel = 'openai/gpt-oss-20b';

if (getApps().length === 0) initializeApp();

type AssistantMessage = {
  role: 'user' | 'assistant';
  content: string;
};

type GroqChatResponse = {
  choices?: Array<{
    message?: { content?: unknown };
  }>;
};

type GigRecord = {
  status?: string;
  customerUid?: string;
  workerUid?: string;
  payout?: number;
  latitude?: number;
  longitude?: number;
  acceptedAt?: number;
  startedAt?: number;
  completedAt?: number;
  completionSubmittedAt?: number;
  customerConfirmedAt?: number;
  completionConfirmedAt?: number;
  payment?: GigPayment;
  payoutRecord?: { status: 'pending' | 'payout_ready' | 'eligible' | 'paid'; createdAt?: number; eligibleAt?: number };
};

type GigPayment = {
  status?: 'creating' | 'pending' | 'paid';
  orderId?: string;
  paymentId?: string;
  amountPaise?: number;
  currency?: string;
  createdAt?: number;
  paidAt?: number;
  requestId?: string;
};

type RazorpayOrderResponse = {
  id?: unknown;
  amount?: unknown;
  currency?: unknown;
};

type RazorpayPaymentResponse = {
  id?: unknown;
  order_id?: unknown;
  amount?: unknown;
  currency?: unknown;
  status?: unknown;
};

type WorkerLocation = {
  workerUid?: string;
  latitude?: number;
  longitude?: number;
  updatedAt?: number;
};

type RoutesApiResponse = {
  routes?: Array<{
    duration?: string;
    distanceMeters?: number;
    polyline?: { encodedPolyline?: string };
  }>;
};

function validateGigId(gigId: unknown): asserts gigId is string {
  if (typeof gigId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(gigId)) {
    throw new HttpsError('invalid-argument', 'A valid gig id is required.');
  }
}

function getRazorpayCredentials() {
  const keyId = razorpayKeyId.value();
  const keySecret = razorpayKeySecret.value();
  if (!keyId || !keySecret || !keyId.startsWith('rzp_test_')) {
    throw new HttpsError('failed-precondition', 'Configure Razorpay test credentials on the server before accepting payments.');
  }
  return {
    keyId,
    authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`,
    keySecret,
  };
}

async function razorpayRequest<T>(
  path: string,
  authorization: string,
  options: { method?: string; body?: unknown } = {},
): Promise<T> {
  const response = await fetch(`https://api.razorpay.com/v1${path}`, {
    method: options.method ?? 'GET',
    headers: {
      Authorization: authorization,
      'Content-Type': 'application/json',
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  if (!response.ok) {
    console.error('Razorpay API request failed with status', response.status);
    throw new HttpsError('unavailable', 'Razorpay is temporarily unavailable. Please try again.');
  }
  return response.json() as Promise<T>;
}

async function getPayableGig(gigId: string, customerUid: string) {
  const snapshot = await getDatabase().ref(`gigs/${gigId}`).get();
  if (!snapshot.exists()) throw new HttpsError('not-found', 'Gig not found.');
  const gig = snapshot.val() as GigRecord;
  if (gig.customerUid !== customerUid) {
    throw new HttpsError('permission-denied', 'Only the task customer can pay for this gig.');
  }
  if (gig.status !== 'completed' || typeof gig.customerConfirmedAt !== 'number') {
    throw new HttpsError('failed-precondition', 'Payment is available after the customer confirms task completion.');
  }
  if (typeof gig.payout !== 'number' || !Number.isFinite(gig.payout) || gig.payout <= 0) {
    throw new HttpsError('failed-precondition', 'This gig does not have a valid payout amount.');
  }
  const amountPaise = Math.round(gig.payout * 100);
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
    throw new HttpsError('failed-precondition', 'This gig has an invalid payout amount.');
  }
  return { gig, amountPaise, gigRef: getDatabase().ref(`gigs/${gigId}`) };
}

export const createGigPaymentOrder = onCall(
  {
    region: functionsRegion,
    secrets: [razorpayKeyId, razorpayKeySecret],
    maxInstances: 5,
  },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in before paying for a task.');
    const gigId = request.data?.gigId;
    validateGigId(gigId);

    const { amountPaise, gigRef } = await getPayableGig(gigId, uid);
    const credentials = getRazorpayCredentials();
    const paymentRef = gigRef.child('payment');
    const requestId = randomUUID();
    const reservation = await paymentRef.transaction((current: GigPayment | null) => {
      if (current?.status === 'paid') return;
      if (
        current?.status === 'pending'
        && typeof current.orderId === 'string'
        && current.amountPaise === amountPaise
      ) {
        return current;
      }
      if (
        current?.status === 'creating'
        && typeof current.createdAt === 'number'
        && Date.now() - current.createdAt < 5 * 60_000
      ) {
        return;
      }
      return { status: 'creating', amountPaise, createdAt: Date.now(), requestId };
    });
    const currentPayment = reservation.snapshot.val() as GigPayment | null;
    if (!reservation.committed) {
      if (currentPayment?.status === 'paid') {
        throw new HttpsError('already-exists', 'This gig has already been paid.');
      }
      if (currentPayment?.status === 'pending' && currentPayment.orderId) {
        return {
          keyId: credentials.keyId,
          orderId: currentPayment.orderId,
          amount: amountPaise,
          currency: currentPayment.currency ?? 'INR',
          gigId,
        };
      }
      throw new HttpsError('resource-exhausted', 'A payment order is already being created. Please try again shortly.');
    }
    if (currentPayment?.status === 'pending' && currentPayment.orderId) {
      return {
        keyId: credentials.keyId,
        orderId: currentPayment.orderId,
        amount: amountPaise,
        currency: currentPayment.currency ?? 'INR',
        gigId,
      };
    }

    try {
      const receipt = `gig_${requestId.replace(/-/g, '')}`;
      const order = await razorpayRequest<RazorpayOrderResponse>('/orders', credentials.authorization, {
        method: 'POST',
        body: {
          amount: amountPaise,
          currency: 'INR',
          receipt,
          notes: { gigId },
        },
      });
      if (
        typeof order.id !== 'string'
        || order.amount !== amountPaise
        || order.currency !== 'INR'
      ) {
        throw new HttpsError('unavailable', 'Razorpay returned an invalid payment order.');
      }

      const savedOrder = await paymentRef.transaction((current: GigPayment | null) => {
        if (current?.status !== 'creating' || current.requestId !== requestId) return;
        return {
          status: 'pending',
          orderId: order.id,
          amountPaise,
          currency: 'INR',
          createdAt: Date.now(),
        };
      });
      if (!savedOrder.committed) {
        throw new HttpsError('aborted', 'The payment order could not be saved. Please try again.');
      }
      return { keyId: credentials.keyId, orderId: order.id, amount: amountPaise, currency: 'INR', gigId };
    } catch (error) {
      await paymentRef.transaction((current: GigPayment | null) => {
        if (current?.status === 'creating' && current.requestId === requestId) return null;
        return current;
      });
      if (error instanceof HttpsError) throw error;
      console.error('Unable to create Razorpay order', error);
      throw new HttpsError('unavailable', 'Could not create the payment order. Please try again.');
    }
  },
);

export const verifyGigPayment = onCall(
  {
    region: functionsRegion,
    secrets: [razorpayKeyId, razorpayKeySecret],
    maxInstances: 5,
  },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in before verifying a payment.');
    const gigId = request.data?.gigId;
    validateGigId(gigId);
    const orderId = request.data?.razorpay_order_id;
    const paymentId = request.data?.razorpay_payment_id;
    const signature = request.data?.razorpay_signature;
    if (
      typeof orderId !== 'string'
      || typeof paymentId !== 'string'
      || typeof signature !== 'string'
      || !/^order_[A-Za-z0-9]+$/.test(orderId)
      || !/^pay_[A-Za-z0-9]+$/.test(paymentId)
      || !/^[A-Fa-f0-9]{64}$/.test(signature)
    ) {
      throw new HttpsError('invalid-argument', 'The Razorpay payment details are invalid.');
    }

    const { gig, amountPaise, gigRef } = await getPayableGig(gigId, uid);
    const savedPayment = gig.payment;
    if (
      savedPayment?.status !== 'pending'
      || savedPayment.orderId !== orderId
      || savedPayment.amountPaise !== amountPaise
    ) {
      if (savedPayment?.status === 'paid' && savedPayment.paymentId === paymentId) {
        await gigRef.child(`paymentTransactions/${paymentId}`).set({
          taskId: gigId, orderId, paymentId, amountPaise, currency: 'INR', status: 'captured', verifiedAt: savedPayment.paidAt ?? Date.now(),
        });
        return { paid: true, paymentId };
      }
      throw new HttpsError('failed-precondition', 'This payment order is no longer valid.');
    }

    const credentials = getRazorpayCredentials();
    if (!verifyRazorpaySignature(orderId, paymentId, signature, credentials.keySecret)) {
      throw new HttpsError('permission-denied', 'Razorpay payment signature verification failed.');
    }

    let payment: RazorpayPaymentResponse;
    try {
      payment = await razorpayRequest<RazorpayPaymentResponse>(
        `/payments/${encodeURIComponent(paymentId)}`,
        credentials.authorization,
      );
      if (
        payment.id !== paymentId
        || payment.order_id !== orderId
        || payment.amount !== amountPaise
        || payment.currency !== 'INR'
      ) {
        throw new HttpsError('permission-denied', 'The Razorpay payment does not match this gig.');
      }
      if (payment.status === 'authorized') {
        payment = await razorpayRequest<RazorpayPaymentResponse>(
          `/payments/${encodeURIComponent(paymentId)}/capture`,
          credentials.authorization,
          { method: 'POST', body: { amount: amountPaise, currency: 'INR' } },
        );
      }
    } catch (error) {
      if (error instanceof HttpsError) throw error;
      console.error('Unable to verify Razorpay payment with the provider', error);
      throw new HttpsError('unavailable', 'Could not verify the payment with Razorpay. Please try again.');
    }
    if (payment.status !== 'captured') {
      throw new HttpsError('failed-precondition', 'Razorpay has not captured this payment yet.');
    }

    const result = await gigRef.child('payment').transaction((current: GigPayment | null) => {
      if (
        current?.status === 'paid'
        && current.orderId === orderId
        && current.paymentId === paymentId
      ) {
        return current;
      }
      if (current?.status !== 'pending' || current.orderId !== orderId) return;
      return { ...current, status: 'paid', paymentId, paidAt: Date.now() };
    });
    const finalPayment = result.snapshot.val() as GigPayment | null;
    if (finalPayment?.status !== 'paid' || finalPayment.paymentId !== paymentId) {
      throw new HttpsError('aborted', 'The payment could not be recorded. Contact support with your Razorpay payment ID.');
    }
    await gigRef.child(`paymentTransactions/${paymentId}`).set({
      taskId: gigId, orderId, paymentId, amountPaise, currency: 'INR', status: 'captured', verifiedAt: finalPayment.paidAt ?? Date.now(),
    });
    return { paid: true, paymentId };
  },
);

export const razorpayPaymentWebhook = onRequest(
  { region: functionsRegion, secrets: [razorpayWebhookSecret], maxInstances: 10 },
  async (request, response) => {
    if (request.method !== 'POST') {
      response.status(405).send('Method not allowed');
      return;
    }
    const signature = request.get('x-razorpay-signature') ?? '';
    if (!verifyRazorpayWebhookSignature(request.rawBody, signature, razorpayWebhookSecret.value())) {
      response.status(401).send('Invalid webhook signature');
      return;
    }
    let payload: {
      event?: string;
      payload?: { payment?: { entity?: { id?: unknown; order_id?: unknown; amount?: unknown; currency?: unknown; status?: unknown } } };
    };
    try {
      payload = JSON.parse(request.rawBody.toString('utf8')) as typeof payload;
    } catch {
      response.status(400).send('Invalid webhook body');
      return;
    }
    if (payload.event !== 'payment.captured') {
      response.status(200).json({ received: true, ignored: true });
      return;
    }
    const payment = payload.payload?.payment?.entity;
    if (
      typeof payment?.id !== 'string'
      || typeof payment.order_id !== 'string'
      || typeof payment.amount !== 'number'
      || payment.currency !== 'INR'
      || payment.status !== 'captured'
    ) {
      response.status(400).send('Invalid captured payment');
      return;
    }
    const matching = await getDatabase().ref('gigs')
      .orderByChild('payment/orderId')
      .equalTo(payment.order_id)
      .limitToFirst(2)
      .get();
    const entries = Object.entries(matching.val() ?? {}) as Array<[string, GigRecord]>;
    if (entries.length !== 1) {
      response.status(entries.length ? 409 : 404).send('Payment order was not found');
      return;
    }
    const [gigId, gig] = entries[0];
    const saved = gig.payment;
    if (saved?.status === 'paid' && saved.paymentId === payment.id) {
      await getDatabase().ref(`gigs/${gigId}/paymentTransactions/${payment.id}`).set({
        taskId: gigId, orderId: payment.order_id, paymentId: payment.id,
        amountPaise: payment.amount, currency: 'INR', status: 'captured', verifiedAt: saved.paidAt ?? Date.now(),
      });
      response.status(200).json({ received: true, duplicate: true });
      return;
    }
    if (saved?.status !== 'pending' || saved.orderId !== payment.order_id || saved.amountPaise !== payment.amount) {
      response.status(409).send('Payment does not match the saved order');
      return;
    }
    const updated = await getDatabase().ref(`gigs/${gigId}/payment`).transaction((current: GigPayment | null) => {
      if (current?.status === 'paid' && current.paymentId === payment.id) return current;
      if (current?.status !== 'pending' || current.orderId !== payment.order_id || current.amountPaise !== payment.amount) return;
      return { ...current, status: 'paid', paymentId: payment.id, paidAt: Date.now() };
    });
    if (!updated.committed && (updated.snapshot.val() as GigPayment | null)?.paymentId !== payment.id) {
      response.status(409).send('Payment state changed during verification');
      return;
    }
    await getDatabase().ref(`gigs/${gigId}/paymentTransactions/${payment.id}`).set({
      taskId: gigId, orderId: payment.order_id, paymentId: payment.id,
      amountPaise: payment.amount, currency: 'INR', status: 'captured',
      verifiedAt: (updated.snapshot.val() as GigPayment | null)?.paidAt ?? Date.now(),
    });
    response.status(200).json({ received: true });
  },
);

// RTDB transactions are the authority for task assignment and lifecycle. The
// REST API is kept as a feed/profile compatibility layer for existing clients.
export const acceptGigTask = onCall({ region: functionsRegion, maxInstances: 10 }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in before accepting a task.');
  const gigId = request.data?.gigId;
  validateGigId(gigId);
  const gigRef = getDatabase().ref(`gigs/${gigId}`);
  const result = await gigRef.transaction((value: GigRecord | null) => {
    if (!value || value.status !== 'open' || value.customerUid === uid) return;
    return { ...value, status: 'accepted', workerUid: uid, acceptedAt: Date.now() };
  });
  const gig = result.snapshot.val() as GigRecord | null;
  if (!result.committed) {
    if (gig?.status === 'accepted' && gig.workerUid === uid) return { accepted: true, gig };
    if (gig?.customerUid === uid) throw new HttpsError('permission-denied', 'You cannot accept your own task.');
    throw new HttpsError('already-exists', 'This task has already been accepted or is no longer available.');
  }
  return { accepted: true, gig };
});

export const startGigTask = onCall({ region: functionsRegion, maxInstances: 10 }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in before starting a task.');
  const gigId = request.data?.gigId;
  validateGigId(gigId);
  const gigRef = getDatabase().ref(`gigs/${gigId}`);
  const result = await gigRef.transaction((value: GigRecord | null) => {
    if (!value || value.workerUid !== uid || value.status !== 'accepted') return;
    return { ...value, status: 'in_progress', startedAt: Date.now() };
  });
  const gig = result.snapshot.val() as GigRecord | null;
  if (!result.committed && !(gig?.status === 'in_progress' && gig.workerUid === uid)) {
    throw new HttpsError('failed-precondition', 'Only the assigned worker can start after customer payment is verified.');
  }
  return { started: true, gig };
});

export const completeGigTask = onCall({ region: functionsRegion, maxInstances: 10 }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in before completing a task.');
  const gigId = request.data?.gigId;
  validateGigId(gigId);
  const gigRef = getDatabase().ref(`gigs/${gigId}`);
  const result = await gigRef.transaction((value: GigRecord | null) => {
    if (!value || value.workerUid !== uid || value.status !== 'in_progress') return;
    return { ...value, status: 'completion_pending', completionSubmittedAt: Date.now() };
  });
  const gig = result.snapshot.val() as GigRecord | null;
  if (!result.committed && !(gig?.status === 'completion_pending' && gig.workerUid === uid)) {
    throw new HttpsError('failed-precondition', 'Only the assigned worker can complete a started task.');
  }
  return { completed: true, gig };
});

export const confirmGigCompletion = onCall({ region: functionsRegion, maxInstances: 10 }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in before confirming completion.');
  const gigId = request.data?.gigId;
  validateGigId(gigId);
  const gigRef = getDatabase().ref(`gigs/${gigId}`);
  const result = await gigRef.transaction((value: GigRecord | null) => {
    if (!value || value.customerUid !== uid || value.status !== 'completion_pending') return;
    if (value.completionConfirmedAt) return value;
    const customerConfirmedAt = Date.now();
    return { ...value, status: 'completed', customerConfirmedAt, completedAt: customerConfirmedAt, completionConfirmedAt: customerConfirmedAt, payoutRecord: { status: 'pending', createdAt: customerConfirmedAt } };
  });
  const gig = result.snapshot.val() as GigRecord | null;
  if (!result.committed && !(gig?.completionConfirmedAt && gig.customerUid === uid)) {
    throw new HttpsError('failed-precondition', 'Only the customer can confirm a completed task.');
  }
  return { confirmed: true, payoutStatus: gig?.payoutRecord?.status ?? 'eligible' };
});

export const chatWithRozgarAssistant = onCall(
  { region: functionsRegion, secrets: [groqApiKey], timeoutSeconds: 60, maxInstances: 10 },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in to chat with Rozgar AI.');

    const message = request.data?.message;
    if (typeof message !== 'string' || !message.trim() || message.length > 2000) {
      throw new HttpsError('invalid-argument', 'Enter a message up to 2,000 characters.');
    }

    const language = request.data?.language;
    const languageNames: Record<string, string> = { en: 'English', hi: 'Hindi', mr: 'Marathi' };
    if (typeof language !== 'string' || !languageNames[language]) {
      throw new HttpsError('invalid-argument', 'Choose a supported chat language.');
    }

    const submittedHistory: unknown = request.data?.history;
    if (!Array.isArray(submittedHistory) || submittedHistory.length > 10) {
      throw new HttpsError('invalid-argument', 'Chat history must contain at most 10 messages.');
    }
    const history: AssistantMessage[] = submittedHistory.map((entry: unknown) => {
      if (
        typeof entry !== 'object'
        || entry === null
        || !('role' in entry)
        || !('content' in entry)
        || (entry.role !== 'user' && entry.role !== 'assistant')
        || typeof entry.content !== 'string'
        || !entry.content.trim()
        || entry.content.length > 2000
      ) {
        throw new HttpsError('invalid-argument', 'Chat history contains an invalid message.');
      }
      return { role: entry.role, content: entry.content };
    });

    const apiKey = groqApiKey.value();
    if (!apiKey) throw new HttpsError('failed-precondition', 'The AI provider is not configured.');

    const now = Date.now();
    const rateLimit = await getDatabase().ref(`assistantRateLimits/${uid}`).transaction((value: unknown) => {
      const current = value as { windowStartedAt?: unknown; requestCount?: unknown } | null;
      if (
        !current
        || typeof current.windowStartedAt !== 'number'
        || typeof current.requestCount !== 'number'
        || now - current.windowStartedAt >= 60_000
      ) {
        return { windowStartedAt: now, requestCount: 1 };
      }
      if (current.requestCount >= 10) return;
      return { windowStartedAt: current.windowStartedAt, requestCount: current.requestCount + 1 };
    });
    if (!rateLimit.committed) {
      throw new HttpsError('resource-exhausted', 'Please wait a minute before sending more messages.');
    }

    const messages = [
      {
        role: 'system',
        content: [
          'You are Rozgar AI, a helpful career and gig-work assistant for people in India.',
          'Help with skills, job preparation, fair task pricing, and how to use a local one-time-task marketplace.',
          'Do not claim to see live tasks, user location, account details, or marketplace data; you only know what the user shares in this chat.',
          'Never promise employment, earnings, payment, or task availability. Encourage users to agree on scope and payout before work.',
          `Reply in ${languageNames[language]}. Keep answers friendly, practical, and concise.`,
        ].join(' '),
      },
      ...history,
      { role: 'user', content: message.trim() },
    ];

    let response: Response;
    try {
      response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: groqModel,
          messages,
          max_completion_tokens: 512,
        }),
      });
    } catch (error) {
      console.error('Groq assistant request failed to connect', error);
      throw new HttpsError('unavailable', 'Rozgar AI is temporarily unavailable. Please try again.');
    }

    if (response.status === 401 || response.status === 403) {
      console.error('Groq assistant rejected its configured API key with status', response.status);
      throw new HttpsError('failed-precondition', 'The AI provider key is invalid or inactive.');
    }
    if (response.status === 429) {
      throw new HttpsError('resource-exhausted', 'The AI service is busy. Please try again shortly.');
    }
    if (!response.ok) {
      console.error('Groq assistant request failed with status', response.status);
      throw new HttpsError('unavailable', 'Rozgar AI is temporarily unavailable. Please try again.');
    }

    const completion = await response.json() as GroqChatResponse;
    const reply = completion.choices?.[0]?.message?.content;
    if (typeof reply !== 'string' || !reply.trim()) {
      console.error('Groq assistant returned no text reply.');
      throw new HttpsError('unavailable', 'Rozgar AI could not create a reply. Please try again.');
    }
    return { reply: reply.trim() };
  },
);

export const getGigRoute = onCall(
  { region: functionsRegion, secrets: [googleRoutesApiKey] },
  async (request) => {
    const uid = request.auth?.uid;
    const gigId = request.data?.gigId;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in to view this route.');
    if (typeof gigId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(gigId)) {
      throw new HttpsError('invalid-argument', 'A valid gig id is required.');
    }

    const database = getDatabase();
    const gigSnapshot = await database.ref(`gigs/${gigId}`).get();
    if (!gigSnapshot.exists()) throw new HttpsError('not-found', 'Gig not found.');
    const gig = gigSnapshot.val() as GigRecord;
    if (gig.status !== 'in_progress' || (uid !== gig.customerUid && uid !== gig.workerUid)) {
      throw new HttpsError('permission-denied', 'Only the accepted gig participants can view this route.');
    }

    const locationSnapshot = await database.ref(`gigLocations/${gigId}`).get();
    if (!locationSnapshot.exists()) throw new HttpsError('failed-precondition', 'The worker has not shared a location yet.');
    const workerLocation = locationSnapshot.val() as WorkerLocation;
    if (
      workerLocation.workerUid !== gig.workerUid
      || typeof workerLocation.latitude !== 'number'
      || typeof workerLocation.longitude !== 'number'
      || typeof workerLocation.updatedAt !== 'number'
      || Date.now() - workerLocation.updatedAt > 120_000
    ) {
      throw new HttpsError('failed-precondition', 'The worker location is unavailable or out of date.');
    }
    if (typeof gig.latitude !== 'number' || typeof gig.longitude !== 'number') {
      throw new HttpsError('failed-precondition', 'This gig has no destination coordinates.');
    }

    const requestLimit = await database.ref(`gigRouteRateLimits/${gigId}`).transaction((lastRequestedAt: unknown) => {
      if (typeof lastRequestedAt === 'number' && Date.now() - lastRequestedAt < 15_000) return;
      return Date.now();
    });
    if (!requestLimit.committed) {
      throw new HttpsError('resource-exhausted', 'Please wait before refreshing this route.');
    }

    const response = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': googleRoutesApiKey.value(),
        'X-Goog-FieldMask': 'routes.duration,routes.distanceMeters,routes.polyline.encodedPolyline',
      },
      body: JSON.stringify({
        origin: {
          location: {
            latLng: {
              latitude: workerLocation.latitude,
              longitude: workerLocation.longitude,
            },
          },
        },
        destination: {
          location: {
            latLng: { latitude: gig.latitude, longitude: gig.longitude },
          },
        },
        travelMode: 'DRIVE',
        routingPreference: 'TRAFFIC_AWARE',
        units: 'METRIC',
      }),
    });

    if (!response.ok) {
      console.error('Google Routes API request failed with status', response.status);
      throw new HttpsError('unavailable', 'Road directions are temporarily unavailable.');
    }

    const body = await response.json() as RoutesApiResponse;
    const route = body.routes?.[0];
    const encodedPolyline = route?.polyline?.encodedPolyline;
    const distanceMeters = route?.distanceMeters;
    const durationSeconds = route?.duration ? Number.parseInt(route.duration.replace(/s$/, ''), 10) : NaN;
    if (!encodedPolyline || typeof distanceMeters !== 'number' || !Number.isFinite(durationSeconds)) {
      throw new HttpsError('not-found', 'No road route was found for this gig.');
    }
    return { encodedPolyline, distanceMeters, durationSeconds };
  },
);
