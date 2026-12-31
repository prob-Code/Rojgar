'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHmac, randomUUID, timingSafeEqual } = require('node:crypto');
const { applicationDefault, cert, getApps, initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getDatabase } = require('firebase-admin/database');

class PaymentApiError extends Error {
  constructor(status, message, code = 'payment-error') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

let adminReady = false;
function firebaseServices() {
  const googleServicesPath = path.join(__dirname, '..', 'google-services.json');
  let androidConfig = {};
  try {
    androidConfig = JSON.parse(fs.readFileSync(googleServicesPath, 'utf8')).project_info || {};
  } catch {}
  const projectId = process.env.FIREBASE_PROJECT_ID || process.env.GCLOUD_PROJECT || androidConfig.project_id;
  const databaseURL = process.env.FIREBASE_DATABASE_URL
    || process.env.EXPO_PUBLIC_FIREBASE_DATABASE_URL
    || androidConfig.firebase_url;
  if (!projectId || !databaseURL) {
    throw new PaymentApiError(503, 'Firebase Admin project and Realtime Database URL are not configured.', 'firebase-admin-not-configured');
  }
  if (!adminReady) {
    if (getApps().length === 0) {
      try {
        let credential = applicationDefault();
        const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
        if (serviceAccountJson) {
          const serviceAccount = JSON.parse(serviceAccountJson);
          credential = cert({ ...serviceAccount, projectId: serviceAccount.project_id || projectId });
        }
        initializeApp({ projectId, databaseURL, credential });
      } catch (error) {
        console.error('Unable to initialize Firebase Admin for payment routes', error);
        throw new PaymentApiError(503, 'Firebase Admin credentials are not configured correctly for the Node backend.', 'firebase-admin-credentials-missing');
      }
    }
    adminReady = true;
  }
  return { auth: getAuth(), database: getDatabase() };
}

async function authenticatedUid(req) {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
  if (!token) throw new PaymentApiError(401, 'Sign in with Firebase before using payments.', 'unauthenticated');
  const { auth } = firebaseServices();
  try {
    const decoded = await auth.verifyIdToken(token);
    return decoded.uid;
  } catch {
    throw new PaymentApiError(401, 'Your Firebase session is invalid or expired. Sign in again.', 'unauthenticated');
  }
}

function razorpayCredentials() {
  const keyId = process.env.RAZORPAY_KEY_ID?.trim();
  const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim();
  if (!keyId || !keySecret || !isRazorpayKeyId(keyId)) {
    throw new PaymentApiError(503, 'Razorpay credentials are not configured on the Node backend.', 'razorpay-not-configured');
  }
  return { keyId, keySecret };
}

function isRazorpayKeyId(keyId) {
  return /^rzp_(test|live)_[A-Za-z0-9]+$/.test(keyId);
}

function validGigId(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) {
    throw new PaymentApiError(400, 'A valid gig id is required.', 'invalid-argument');
  }
  return value;
}

async function readRawBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1_000_000) throw new PaymentApiError(413, 'Payment request is too large.', 'payload-too-large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJsonBody(req) {
  const raw = await readRawBody(req);
  if (!raw.length) return {};
  try { return JSON.parse(raw.toString('utf8')); } catch { throw new PaymentApiError(400, 'Request body must be valid JSON.', 'invalid-argument'); }
}

function send(res, status, data, success = true) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Razorpay-Signature',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  });
  res.end(JSON.stringify(success ? { success, data } : { success, error: data }));
}

function signatureMatches(value, expected) {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/i.test(value)) return false;
  const submitted = Buffer.from(value, 'hex');
  const calculated = Buffer.from(expected, 'hex');
  return submitted.length === calculated.length && timingSafeEqual(submitted, calculated);
}

function paymentSignatureValid(orderId, paymentId, signature, keySecret) {
  const expected = createHmac('sha256', keySecret).update(`${orderId}|${paymentId}`).digest('hex');
  return signatureMatches(signature, expected);
}

function webhookSignatureValid(rawBody, signature, webhookSecret) {
  if (!webhookSecret) return false;
  const expected = createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
  return signatureMatches(signature, expected);
}

async function razorpayRequest(pathname, credentials, method = 'GET', body) {
  const response = await fetch(`https://api.razorpay.com/v1${pathname}`, {
    method,
    headers: {
      Authorization: `Basic ${Buffer.from(`${credentials.keyId}:${credentials.keySecret}`).toString('base64')}`,
      'Content-Type': 'application/json',
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(20_000),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    console.error('Razorpay request failed', { pathname, status: response.status, providerCode: data?.error?.code });
    throw new PaymentApiError(502, 'Razorpay could not process this request. Check the server-side Razorpay credentials and try again.', 'razorpay-request-failed');
  }
  return data;
}

function paymentSummary(payment) {
  return {
    status: payment?.status || 'unpaid',
    orderId: payment?.orderId || null,
    paymentId: payment?.paymentId || null,
    amountPaise: payment?.amountPaise || null,
    currency: payment?.currency || 'INR',
    paidAt: payment?.paidAt || null,
  };
}

async function payableGig(gigId, uid) {
  const { database } = firebaseServices();
  const gigRef = database.ref(`gigs/${gigId}`);
  const snapshot = await gigRef.get();
  if (!snapshot.exists()) throw new PaymentApiError(404, 'Task not found in Firebase.', 'not-found');
  const gig = snapshot.val();
  if (gig.customerUid !== uid) throw new PaymentApiError(403, 'Only the task customer can pay for this gig.', 'permission-denied');
  if (gig.status !== 'completed' || typeof gig.customerConfirmedAt !== 'number') {
    throw new PaymentApiError(409, 'Payment becomes available after customer confirmation.', 'failed-precondition');
  }
  if (typeof gig.payout !== 'number' || !Number.isSafeInteger(Math.round(gig.payout * 100)) || gig.payout <= 0) {
    throw new PaymentApiError(409, 'This task has an invalid agreed payout.', 'failed-precondition');
  }
  return { gig, gigRef, amountPaise: Math.round(gig.payout * 100) };
}

async function createOrder(req, res) {
  const uid = await authenticatedUid(req);
  const input = await readJsonBody(req);
  const gigId = validGigId(input.gigId);
  const { gigRef, amountPaise } = await payableGig(gigId, uid);
  const credentials = razorpayCredentials();
  const paymentRef = gigRef.child('payment');
  const requestId = randomUUID();
  const reservation = await paymentRef.transaction((current) => {
    if (current?.status === 'paid') return;
    if (current?.status === 'pending' && current.orderId && current.amountPaise === amountPaise) return current;
    if (current?.status === 'creating' && Date.now() - current.createdAt < 5 * 60_000) return;
    return { status: 'creating', amountPaise, createdAt: Date.now(), requestId };
  });
  const saved = reservation.snapshot.val();
  if (saved?.status === 'paid') throw new PaymentApiError(409, 'This gig has already been paid.', 'already-paid');
  if (saved?.status === 'pending' && saved.orderId && saved.amountPaise === amountPaise) {
    await firebaseServices().database.ref(`razorpayOrders/${saved.orderId}`).set({ gigId, customerUid: uid, amountPaise, createdAt: saved.createdAt || Date.now() });
    return send(res, 200, { keyId: credentials.keyId, orderId: saved.orderId, amount: amountPaise, currency: saved.currency || 'INR', gigId });
  }
  if (!reservation.committed || saved?.requestId !== requestId) {
    throw new PaymentApiError(409, 'A payment order is already being created. Retry shortly.', 'order-in-progress');
  }

  try {
    const order = await razorpayRequest('/orders', credentials, 'POST', {
      amount: amountPaise,
      currency: 'INR',
      receipt: `gig_${requestId.replace(/-/g, '')}`,
      notes: { gigId },
    });
    if (typeof order?.id !== 'string' || order.amount !== amountPaise || order.currency !== 'INR') {
      throw new PaymentApiError(502, 'Razorpay returned an invalid order.', 'invalid-provider-response');
    }
    const orderData = { status: 'pending', orderId: order.id, amountPaise, currency: 'INR', createdAt: Date.now() };
    const savedOrder = await paymentRef.transaction((current) => current?.status === 'creating' && current.requestId === requestId ? orderData : undefined);
    if (!savedOrder.committed) {
      let current = savedOrder.snapshot.val();
      console.error('Razorpay order reservation changed before save', {
        gigId,
        currentStatus: current?.status ?? 'missing',
        currentOrderPresent: typeof current?.orderId === 'string',
        requestStillOwnsReservation: current?.status === 'creating' && current.requestId === requestId,
      });

      // A concurrent request may have already saved the shared pending order.
      // Return that order instead of leaving the customer stuck on a conflict.
      if (current?.status === 'pending' && current.orderId && current.amountPaise === amountPaise) {
        const createdAt = current.createdAt || Date.now();
        await firebaseServices().database.ref(`razorpayOrders/${current.orderId}`).set({ gigId, customerUid: uid, amountPaise, createdAt });
        return send(res, 200, { keyId: credentials.keyId, orderId: current.orderId, amount: amountPaise, currency: current.currency || 'INR', gigId });
      }
      if (current == null) {
        // Recover if the reservation disappeared between the two transactions.
        // The compare-and-set ensures concurrent callers still converge on one order.
        const recovered = await paymentRef.transaction((value) => value == null ? orderData : undefined);
        const recoveredPayment = recovered.snapshot.val();
        current = recoveredPayment;
        console.info('Razorpay missing reservation recovery result', {
          gigId,
          committed: recovered.committed,
          recoveredStatus: recoveredPayment?.status ?? 'missing',
          recoveryStillOwnedByRequest: recoveredPayment?.status === 'creating' && recoveredPayment.requestId === requestId,
          recoveredOrderMatches: recoveredPayment?.orderId === order.id,
        });
        if (recovered.committed && recoveredPayment?.status === 'pending' && recoveredPayment.orderId === order.id) {
          await firebaseServices().database.ref(`razorpayOrders/${order.id}`).set({ gigId, customerUid: uid, amountPaise, createdAt: orderData.createdAt });
          return send(res, 201, { keyId: credentials.keyId, orderId: order.id, amount: amountPaise, currency: 'INR', gigId });
        }
        if (recoveredPayment?.status === 'creating' && recoveredPayment.requestId === requestId) {
          const retriedSave = await paymentRef.transaction((value) =>
            value?.status === 'creating' && value.requestId === requestId ? orderData : undefined);
          const retriedPayment = retriedSave.snapshot.val();
          if (retriedSave.committed && retriedPayment?.status === 'pending' && retriedPayment.orderId === order.id) {
            await firebaseServices().database.ref(`razorpayOrders/${order.id}`).set({ gigId, customerUid: uid, amountPaise, createdAt: orderData.createdAt });
            return send(res, 201, { keyId: credentials.keyId, orderId: order.id, amount: amountPaise, currency: 'INR', gigId });
          }
          current = retriedPayment;
        }
        if (recoveredPayment?.status === 'pending' && recoveredPayment.orderId && recoveredPayment.amountPaise === amountPaise) {
          const createdAt = recoveredPayment.createdAt || Date.now();
          await firebaseServices().database.ref(`razorpayOrders/${recoveredPayment.orderId}`).set({ gigId, customerUid: uid, amountPaise, createdAt });
          return send(res, 200, { keyId: credentials.keyId, orderId: recoveredPayment.orderId, amount: amountPaise, currency: recoveredPayment.currency || 'INR', gigId });
        }
      }
      if (current?.status === 'paid') throw new PaymentApiError(409, 'This gig has already been paid.', 'already-paid');
      if (current?.status === 'creating') throw new PaymentApiError(409, 'A payment order is already being created. Retry shortly.', 'order-in-progress');
      throw new PaymentApiError(409, 'The payment order could not be saved. Check the payment status before retrying.', 'order-save-conflict');
    }
    await firebaseServices().database.ref(`razorpayOrders/${order.id}`).set({ gigId, customerUid: uid, amountPaise, createdAt: orderData.createdAt });
    return send(res, 201, { keyId: credentials.keyId, orderId: order.id, amount: amountPaise, currency: 'INR', gigId });
  } catch (error) {
    await paymentRef.transaction((current) => current?.status === 'creating' && current.requestId === requestId ? null : current);
    throw error;
  }
}

async function setPaymentCaptured(gigId, paymentId, orderId, amountPaise) {
  const { database } = firebaseServices();
  const gigRef = database.ref(`gigs/${gigId}`);
  const paymentRef = gigRef.child('payment');
  const result = await paymentRef.transaction((current) => {
    if (current?.status === 'paid' && current.paymentId === paymentId && current.orderId === orderId) return current;
    if (current?.status !== 'pending' || current.orderId !== orderId || current.amountPaise !== amountPaise) return;
    return { ...current, status: 'paid', paymentId, paidAt: Date.now() };
  });
  const saved = result.snapshot.val();
  if (!result.committed && !(saved?.status === 'paid' && saved.paymentId === paymentId && saved.orderId === orderId)) {
    throw new PaymentApiError(409, 'Payment state does not match this task order.', 'payment-state-conflict');
  }
  await gigRef.child(`paymentTransactions/${paymentId}`).set({ taskId: gigId, orderId, paymentId, amountPaise, currency: 'INR', status: 'captured', verifiedAt: saved.paidAt || Date.now() });
  await database.ref(`razorpayOrders/${orderId}`).update({ status: 'paid', paymentId, paidAt: saved.paidAt || Date.now() });
  return saved;
}

async function verifyPayment(req, res) {
  const uid = await authenticatedUid(req);
  const input = await readJsonBody(req);
  const gigId = validGigId(input.gigId);
  const orderId = input.razorpay_order_id;
  const paymentId = input.razorpay_payment_id;
  const signature = input.razorpay_signature;
  if (typeof orderId !== 'string' || !/^order_[A-Za-z0-9]+$/.test(orderId)
    || typeof paymentId !== 'string' || !/^pay_[A-Za-z0-9]+$/.test(paymentId)
    || typeof signature !== 'string') {
    throw new PaymentApiError(400, 'Razorpay payment details are invalid.', 'invalid-argument');
  }
  const { gig, gigRef, amountPaise } = await payableGig(gigId, uid);
  const credentials = razorpayCredentials();
  const saved = gig.payment;
  if (saved?.status === 'paid' && saved.paymentId === paymentId && saved.orderId === orderId) {
    return send(res, 200, { paid: true, paymentId });
  }
  if (saved?.status !== 'pending' || saved.orderId !== orderId || saved.amountPaise !== amountPaise) {
    throw new PaymentApiError(409, 'This payment order is no longer valid.', 'failed-precondition');
  }
  if (!paymentSignatureValid(orderId, paymentId, signature, credentials.keySecret)) {
    throw new PaymentApiError(401, 'Razorpay payment signature verification failed.', 'invalid-signature');
  }
  let payment = await razorpayRequest(`/payments/${encodeURIComponent(paymentId)}`, credentials);
  if (payment.id !== paymentId || payment.order_id !== orderId || payment.amount !== amountPaise || payment.currency !== 'INR') {
    throw new PaymentApiError(403, 'The Razorpay payment does not match this task.', 'payment-mismatch');
  }
  if (payment.status === 'authorized') {
    payment = await razorpayRequest(`/payments/${encodeURIComponent(paymentId)}/capture`, credentials, 'POST', { amount: amountPaise, currency: 'INR' });
  }
  if (payment.status !== 'captured') throw new PaymentApiError(409, 'Razorpay has not captured this payment yet.', 'payment-not-captured');
  const finalPayment = await setPaymentCaptured(gigId, paymentId, orderId, amountPaise);
  return send(res, 200, { paid: finalPayment.status === 'paid', paymentId });
}

async function paymentStatus(req, res, gigId) {
  const uid = await authenticatedUid(req);
  validGigId(gigId);
  const { database } = firebaseServices();
  const snapshot = await database.ref(`gigs/${gigId}`).get();
  if (!snapshot.exists()) throw new PaymentApiError(404, 'Task not found.', 'not-found');
  const gig = snapshot.val();
  if (gig.customerUid !== uid && gig.workerUid !== uid) throw new PaymentApiError(403, 'You are not a participant in this task.', 'permission-denied');
  return send(res, 200, { taskId: gigId, taskStatus: gig.status, payment: paymentSummary(gig.payment), payoutStatus: gig.payoutRecord?.status || 'pending' });
}

async function webhook(req, res) {
  const rawBody = await readRawBody(req);
  const signature = req.headers['x-razorpay-signature'];
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET?.trim();
  if (!webhookSecret) throw new PaymentApiError(503, 'Razorpay webhook secret is not configured on the Node backend.', 'webhook-not-configured');
  if (!webhookSignatureValid(rawBody, signature, webhookSecret)) throw new PaymentApiError(401, 'Razorpay webhook signature is invalid.', 'invalid-signature');
  let event;
  try { event = JSON.parse(rawBody.toString('utf8')); } catch { throw new PaymentApiError(400, 'Webhook body must be valid JSON.', 'invalid-argument'); }
  if (event.event !== 'payment.captured') return send(res, 200, { received: true, ignored: true });
  const payment = event.payload?.payment?.entity;
  if (typeof payment?.id !== 'string' || typeof payment.order_id !== 'string' || typeof payment.amount !== 'number' || payment.currency !== 'INR') {
    throw new PaymentApiError(400, 'Captured payment payload is invalid.', 'invalid-argument');
  }
  const { database } = firebaseServices();
  const link = await database.ref(`razorpayOrders/${payment.order_id}`).get();
  if (!link.exists()) throw new PaymentApiError(404, 'Payment order is not linked to a task.', 'not-found');
  const mapping = link.val();
  if (mapping.amountPaise !== payment.amount) throw new PaymentApiError(409, 'Webhook payment amount does not match the task order.', 'payment-mismatch');
  await setPaymentCaptured(mapping.gigId, payment.id, payment.order_id, payment.amount);
  return send(res, 200, { received: true });
}

async function handlePaymentRoutes(req, res, pathname) {
  try {
    if (req.method === 'POST' && pathname === '/api/payments/create-order') { await createOrder(req, res); return true; }
    if (req.method === 'POST' && pathname === '/api/payments/verify') { await verifyPayment(req, res); return true; }
    if (req.method === 'POST' && pathname === '/api/payments/webhook') { await webhook(req, res); return true; }
    const statusMatch = pathname.match(/^\/api\/payments\/status\/([A-Za-z0-9_-]{1,128})$/);
    if (req.method === 'GET' && statusMatch) { await paymentStatus(req, res, statusMatch[1]); return true; }
    return false;
  } catch (error) {
    if (error instanceof PaymentApiError) {
      send(res, error.status, { code: error.code, message: error.message }, false);
      return true;
    }
    console.error('Payment API request failed', error);
    send(res, 500, { code: 'internal', message: 'Payment service failed. Please try again.' }, false);
    return true;
  }
}

module.exports = { handlePaymentRoutes, isRazorpayKeyId, paymentSignatureValid, webhookSignatureValid };
