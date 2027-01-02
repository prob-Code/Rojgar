'use strict';

// Stateless API. No users, sessions, gigs, payments, or files live in this
// process. Any copy can handle any request:
//   Firebase Auth = identity, Postgres = truth, Redis = disposable state.

const http = require('node:http');
const { createHmac, randomUUID, timingSafeEqual } = require('node:crypto');
const { URL } = require('node:url');
const config = require('./config');
const db = require('./db');
const redis = require('./redis');
const { verifyToken, AuthError } = require('./auth');
const { presignPutUrl } = require('./storage');

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// ---------- HTTP helpers ----------

function send(res, status, data, success = true) {
  if (res.writableEnded) return;
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': config.corsOrigin,
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Idempotency-Key, X-Razorpay-Signature',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  });
  res.end(status === 204 ? undefined : JSON.stringify(success ? { success, data } : { success, error: data }));
}

async function readRaw(req, limit = 1_000_000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new ApiError(413, 'Request body is too large.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJson(req) {
  const raw = await readRaw(req);
  if (!raw.length) return {};
  try { return JSON.parse(raw.toString('utf8')); }
  catch { throw new ApiError(400, 'Request body must be valid JSON.'); }
}

function bearer(req) {
  return req.headers.authorization?.replace(/^Bearer\s+/i, '') || null;
}

function clientIp(req) {
  return (req.headers['x-forwarded-for']?.split(',')[0] || req.socket.remoteAddress || 'unknown').trim();
}

async function enforceRateLimit(req, group, limit, windowSeconds = 60) {
  const allowed = await redis.rateLimit(`rl:${group}:${clientIp(req)}`, limit, windowSeconds);
  if (!allowed) throw new ApiError(429, 'Too many requests. Please wait and try again.');
}

// ---------- Users ----------

async function requireUser(req) {
  const identity = await verifyToken(bearer(req));
  const { rows } = await db.query(
    `INSERT INTO users (firebase_uid, full_name, email, phone)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (firebase_uid) DO UPDATE
       SET email = COALESCE(EXCLUDED.email, users.email),
           phone = COALESCE(EXCLUDED.phone, users.phone),
           full_name = CASE WHEN users.full_name = '' THEN EXCLUDED.full_name ELSE users.full_name END,
           updated_at = now()
     RETURNING *`,
    [identity.uid, identity.name || '', identity.email, identity.phone],
  );
  const user = rows[0];
  if (!user.is_active) throw new ApiError(403, 'This account is disabled.');
  return user;
}

function publicUser(user) {
  return {
    _id: user.id,
    id: user.id,
    firebaseUid: user.firebase_uid,
    fullName: user.full_name,
    email: user.email,
    phone: user.phone,
    role: user.active_role,
    roles: user.roles,
    preferredLanguage: user.preferred_language,
    isVerified: user.is_verified,
    isActive: user.is_active,
    createdAt: user.created_at,
  };
}

// ---------- Gigs ----------

const GIG_SELECT = `
  SELECT g.*, c.slug AS category_slug, c.name AS category_name,
         cu.full_name AS customer_name, cu.firebase_uid AS customer_firebase_uid,
         wu.full_name AS worker_name, wu.firebase_uid AS worker_firebase_uid,
         p.status AS payment_status, po.status AS payout_status
  FROM gigs g
  JOIN service_categories c ON c.id = g.category_id
  JOIN users cu ON cu.id = g.customer_id
  LEFT JOIN users wu ON wu.id = g.worker_id
  LEFT JOIN LATERAL (
    SELECT status FROM payments WHERE gig_id = g.id ORDER BY created_at DESC LIMIT 1
  ) p ON TRUE
  LEFT JOIN payouts po ON po.gig_id = g.id`;

function serializeGig(row, { legacy = false } = {}) {
  const payoutRupees = Number(row.payout_paise) / 100;
  const status = legacy && row.status === 'accepted' ? 'assigned' : row.status;
  return {
    _id: row.id,
    id: row.id,
    title: row.title,
    customer: row.customer_name || '',
    customerName: row.customer_name || '',
    description: row.description,
    area: row.area || row.city,
    city: row.city,
    address: row.address || undefined,
    payout: payoutRupees,
    payoutPaise: Number(row.payout_paise),
    budget: { min: payoutRupees, max: payoutRupees, currency: 'INR', period: 'daily' },
    category: row.category_slug,
    categorySlug: row.category_slug,
    categoryName: row.category_name,
    serviceCategoryId: row.category_id,
    latitude: row.latitude ?? 0,
    longitude: row.longitude ?? 0,
    distanceKm: 0,
    etaMinutes: 0,
    status,
    employerId: row.customer_id,
    employerUserId: row.customer_id,
    workerUserId: row.worker_id,
    workerId: row.worker_id,
    workerName: row.worker_name || null,
    customerUid: row.customer_firebase_uid,
    workerUid: row.worker_firebase_uid,
    paymentStatus: row.payment_status === 'paid' ? 'paid' : 'pending',
    payoutStatus: row.payout_status || 'pending',
    arrivedAt: row.arrived_at,
    completionConfirmedAt: row.customer_confirmed_at
      ? new Date(row.customer_confirmed_at).getTime() : undefined,
    workLocation: {
      address: row.address || row.area || row.city,
      city: row.city,
      latitude: row.latitude ?? undefined,
      longitude: row.longitude ?? undefined,
    },
    createdAt: row.created_at,
  };
}

async function getGigRow(client, gigId) {
  const { rows } = await (client || db).query(`${GIG_SELECT} WHERE g.id = $1`, [gigId]);
  return rows[0] || null;
}

function parseLimit(url, fallback = 30) {
  const limit = Number(url.searchParams.get('limit') || fallback);
  if (!Number.isFinite(limit) || limit < 1) return fallback;
  return Math.min(Math.floor(limit), 50);
}

function encodeCursor(row) {
  return Buffer.from(JSON.stringify({ c: row.created_at, i: row.id })).toString('base64url');
}

function decodeCursor(raw) {
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (parsed.c && parsed.i) return parsed;
  } catch {}
  throw new ApiError(400, 'Invalid pagination cursor.');
}

async function listGigs(url, { legacy = false } = {}) {
  const limit = parseLimit(url);
  const where = [`g.status = 'open'`];
  const params = [];
  const city = url.searchParams.get('city');
  const category = url.searchParams.get('category');
  if (city) { params.push(city); where.push(`g.city = $${params.length}`); }
  if (category) {
    params.push(category);
    where.push(`(c.slug = $${params.length} OR g.category_id = $${params.length})`);
  }
  const cursorRaw = url.searchParams.get('cursor');
  if (cursorRaw) {
    const cursor = decodeCursor(cursorRaw);
    params.push(cursor.c, cursor.i);
    where.push(`(g.created_at, g.id) < ($${params.length - 1}, $${params.length})`);
  }
  params.push(limit + 1);
  const { rows } = await db.readQuery(
    `${GIG_SELECT} WHERE ${where.join(' AND ')}
     ORDER BY g.created_at DESC, g.id DESC LIMIT $${params.length}`,
    params,
  );
  const page = rows.slice(0, limit);
  const nextCursor = rows.length > limit ? encodeCursor(page[page.length - 1]) : null;
  const items = page.map((row) => serializeGig(row, { legacy }));
  return legacy ? items : { items, nextCursor };
}

async function notify(client, userId, type, title, body, data = {}) {
  await client.query(
    `INSERT INTO outbox_events (type, payload) VALUES ('send_push', $1)`,
    [JSON.stringify({ userId, type, title, body, data })],
  );
}

async function createGig(req, user, { legacy = false } = {}) {
  const input = await readJson(req);
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  const description = typeof input.description === 'string' ? input.description.trim() : '';
  const categoryRef = input.serviceCategoryId || input.category || input.categorySlug || 'other';
  const payoutRupees = input.payout ?? input.budget?.max ?? input.budget?.min;
  const payoutPaise = Math.round(Number(payoutRupees) * 100);
  if (!title || title.length > 160) throw new ApiError(400, 'Enter a task title up to 160 characters.');
  if (!description) throw new ApiError(400, 'Enter a task description.');
  if (!Number.isSafeInteger(payoutPaise) || payoutPaise <= 0) {
    throw new ApiError(400, 'Enter a valid payout amount.');
  }
  const location = input.workLocation || {};
  const gig = await db.tx(async (client) => {
    const cat = await client.query(
      'SELECT id FROM service_categories WHERE id = $1 OR slug = $1 LIMIT 1', [categoryRef],
    );
    if (!cat.rowCount) throw new ApiError(400, 'Choose a valid service category.');
    const { rows } = await client.query(
      `INSERT INTO gigs (customer_id, category_id, title, description, payout_paise,
                          city, area, address, latitude, longitude, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, now() + interval '7 days')
       RETURNING id`,
      [
        user.id, cat.rows[0].id, title, description, payoutPaise,
        input.city || location.city || 'Nagpur',
        input.area || location.address || '',
        input.address || location.address || null,
        Number.isFinite(Number(input.latitude ?? location.latitude)) ? Number(input.latitude ?? location.latitude) : null,
        Number.isFinite(Number(input.longitude ?? location.longitude)) ? Number(input.longitude ?? location.longitude) : null,
      ],
    );
    return getGigRow(client, rows[0].id);
  });
  return serializeGig(gig, { legacy });
}

async function gigAction(req, user, gigId, action, { legacy = false } = {}) {
  const result = await db.tx(async (client) => {
    let row;
    if (action === 'accept') {
      // Atomic: exactly one worker wins, even across API copies.
      const { rows } = await client.query(
        `UPDATE gigs SET worker_id = $1, status = 'accepted', accepted_at = now(),
                         version = version + 1, updated_at = now()
         WHERE id = $2 AND status = 'open' AND worker_id IS NULL AND customer_id <> $1
         RETURNING id, customer_id`,
        [user.id, gigId],
      );
      if (!rows.length) {
        const existing = await getGigRow(client, gigId);
        if (!existing) throw new ApiError(404, 'Task not found.');
        if (existing.customer_id === user.id) throw new ApiError(409, 'You cannot accept your own task.');
        throw new ApiError(409, 'This task is no longer available.');
      }
      await notify(client, rows[0].customer_id, 'gig_accepted', 'Worker found',
        'A worker accepted your task.', { gigId });
      row = await getGigRow(client, gigId);
    } else if (action === 'confirm-completion') {
      const existing = await getGigRow(client, gigId);
      if (!existing) throw new ApiError(404, 'Task not found.');
      if (existing.customer_id !== user.id) {
        throw new ApiError(403, 'Only the customer who posted this task can confirm it.');
      }
      if (existing.status === 'completed') return existing;
      if (existing.status !== 'completion_pending') {
        throw new ApiError(409, 'The worker has not submitted completion yet.');
      }
      await client.query(
        `UPDATE gigs SET status = 'completed', customer_confirmed_at = now(),
                         completed_at = now(), version = version + 1, updated_at = now()
         WHERE id = $1 AND status = 'completion_pending'`,
        [gigId],
      );
      await client.query(
        `INSERT INTO payouts (gig_id, worker_id, amount_paise)
         VALUES ($1, $2, $3) ON CONFLICT (gig_id) DO NOTHING`,
        [gigId, existing.worker_id, existing.payout_paise],
      );
      await notify(client, existing.worker_id, 'gig_completed', 'Work confirmed',
        'The customer confirmed completion. Payment is next.', { gigId });
      row = await getGigRow(client, gigId);
    } else if (action === 'cancel') {
      const { rows } = await client.query(
        `UPDATE gigs SET status = 'cancelled', cancelled_at = now(),
                         version = version + 1, updated_at = now()
         WHERE id = $1 AND customer_id = $2 AND status IN ('open','accepted')
         RETURNING id`,
        [gigId, user.id],
      );
      if (!rows.length) throw new ApiError(409, 'This task cannot be cancelled now.');
      row = await getGigRow(client, gigId);
    } else {
      // start | arrive | complete — assigned worker only.
      const existing = await getGigRow(client, gigId);
      if (!existing) throw new ApiError(404, 'Task not found.');
      if (existing.worker_id !== user.id) {
        throw new ApiError(403, 'Only the assigned worker can update this task.');
      }
      const transitions = {
        start: { from: 'accepted', to: 'in_progress', stamp: 'started_at' },
        arrive: { from: 'in_progress', to: 'in_progress', stamp: 'arrived_at' },
        complete: { from: 'in_progress', to: 'completion_pending', stamp: 'completion_submitted_at' },
      };
      const t = transitions[action];
      if (!t) throw new ApiError(400, 'Unknown gig action.');
      if (existing.status === t.to && action !== 'arrive') return existing;
      if (existing.status !== t.from) {
        throw new ApiError(409, `Cannot ${action} a task that is ${existing.status}.`);
      }
      await client.query(
        `UPDATE gigs SET status = $1, ${t.stamp} = now(), version = version + 1, updated_at = now()
         WHERE id = $2 AND worker_id = $3 AND status = $4`,
        [t.to, gigId, user.id, t.from],
      );
      if (action === 'complete') {
        await notify(client, existing.customer_id, 'completion_pending', 'Work submitted',
          'The worker marked the task complete. Please confirm.', { gigId });
      }
      row = await getGigRow(client, gigId);
    }
    return row;
  });
  const gig = serializeGig(result, { legacy });
  return legacy ? { workRequest: gig } : gig;
}

// ---------- Payments (Razorpay) ----------

function razorpayCredentials() {
  if (!config.razorpayKeyId || !config.razorpayKeySecret) {
    throw new ApiError(503, 'Razorpay is not configured on the server.');
  }
  return { keyId: config.razorpayKeyId, keySecret: config.razorpayKeySecret };
}

async function razorpayRequest(pathname, method = 'GET', body) {
  const { keyId, keySecret } = razorpayCredentials();
  const response = await fetch(`${config.razorpayApiBase}${pathname}`, {
    method,
    headers: {
      Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`,
      'Content-Type': 'application/json',
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(20_000),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    console.error('Razorpay request failed', { pathname, status: response.status });
    throw new ApiError(502, 'Razorpay could not process this request. Try again.');
  }
  return data;
}

function signatureMatches(value, expectedHex) {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/i.test(value)) return false;
  const submitted = Buffer.from(value, 'hex');
  const calculated = Buffer.from(expectedHex, 'hex');
  return submitted.length === calculated.length && timingSafeEqual(submitted, calculated);
}

async function markPaymentPaid(client, payment, razorpayPaymentId) {
  const { rows } = await client.query(
    `UPDATE payments SET status = 'paid', razorpay_payment_id = $1, paid_at = now(), updated_at = now()
     WHERE id = $2 AND status <> 'paid' RETURNING *`,
    [razorpayPaymentId, payment.id],
  );
  if (!rows.length) return false; // already paid: idempotent no-op
  const paid = rows[0];
  await client.query(
    `INSERT INTO ledger_entries (gig_id, payment_id, entry_type, amount_paise)
     VALUES ($1, $2, 'customer_payment', $3)`,
    [paid.gig_id, paid.id, paid.amount_paise],
  );
  await client.query(
    'UPDATE payouts SET payment_id = $1, updated_at = now() WHERE gig_id = $2',
    [paid.id, paid.gig_id],
  );
  const gig = await getGigRow(client, paid.gig_id);
  if (gig?.worker_id) {
    await notify(client, gig.worker_id, 'payment_received', 'Payment received',
      'The customer paid for your completed task.', { gigId: paid.gig_id });
    await client.query(
      `INSERT INTO outbox_events (type, payload) VALUES ('payout_process', $1)`,
      [JSON.stringify({ gigId: paid.gig_id })],
    );
  }
  return true;
}

async function createPaymentOrder(req, user) {
  await enforceRateLimit(req, 'payment', 30);
  const input = await readJson(req);
  const gigId = input.gigId;
  if (!gigId) throw new ApiError(400, 'A gig id is required.');
  const idempotencyKey = req.headers['idempotency-key'] || input.idempotencyKey || null;
  const { keyId } = razorpayCredentials();

  const reservation = await db.tx(async (client) => {
    const gig = await getGigRow(client, gigId);
    if (!gig) throw new ApiError(404, 'Task not found.');
    if (gig.customer_id !== user.id) throw new ApiError(403, 'Only the task customer can pay for this gig.');
    if (gig.status !== 'completed' || !gig.customer_confirmed_at) {
      throw new ApiError(409, 'Payment becomes available after customer confirmation.');
    }
    const existing = await client.query(
      `SELECT * FROM payments WHERE gig_id = $1 AND status IN ('creating','pending','paid')
       ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
      [gigId],
    );
    if (existing.rows.length) {
      const payment = existing.rows[0];
      if (payment.status === 'paid') throw new ApiError(409, 'This gig has already been paid.');
      if (payment.status === 'pending' && payment.razorpay_order_id) return { payment, reuse: true };
      if (payment.status === 'creating'
          && Date.now() - new Date(payment.created_at).getTime() < 5 * 60_000) {
        throw new ApiError(409, 'A payment order is already being created. Retry shortly.');
      }
      await client.query(`UPDATE payments SET status = 'failed', updated_at = now() WHERE id = $1`, [payment.id]);
    }
    const { rows } = await client.query(
      `INSERT INTO payments (gig_id, customer_id, amount_paise, idempotency_key)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [gigId, user.id, gig.payout_paise, idempotencyKey],
    );
    return { payment: rows[0], reuse: false };
  });

  if (reservation.reuse) {
    const p = reservation.payment;
    return { keyId, orderId: p.razorpay_order_id, amount: Number(p.amount_paise), currency: p.currency, gigId };
  }

  const payment = reservation.payment;
  try {
    const order = await razorpayRequest('/orders', 'POST', {
      amount: Number(payment.amount_paise),
      currency: 'INR',
      receipt: `gig_${gigId}`.slice(0, 40),
      notes: { gigId, paymentId: payment.id },
    });
    await db.query(
      `UPDATE payments SET status = 'pending', razorpay_order_id = $1, updated_at = now() WHERE id = $2`,
      [order.id, payment.id],
    );
    return { keyId, orderId: order.id, amount: Number(payment.amount_paise), currency: 'INR', gigId };
  } catch (error) {
    await db.query(`UPDATE payments SET status = 'failed', updated_at = now() WHERE id = $1`, [payment.id])
      .catch(() => {});
    throw error;
  }
}

async function verifyPayment(req, user) {
  await enforceRateLimit(req, 'payment', 30);
  const input = await readJson(req);
  const { gigId, razorpayOrderId, razorpayPaymentId, razorpaySignature } = input;
  if (!gigId || !razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
    throw new ApiError(400, 'Payment verification details are incomplete.');
  }
  const { keySecret } = razorpayCredentials();
  const expected = createHmac('sha256', keySecret)
    .update(`${razorpayOrderId}|${razorpayPaymentId}`).digest('hex');
  if (!signatureMatches(razorpaySignature, expected)) {
    throw new ApiError(400, 'Payment signature verification failed.');
  }
  const { rows } = await db.query(
    'SELECT * FROM payments WHERE razorpay_order_id = $1 AND gig_id = $2',
    [razorpayOrderId, gigId],
  );
  const payment = rows[0];
  if (!payment) throw new ApiError(404, 'Payment order not found.');
  if (payment.customer_id !== user.id) throw new ApiError(403, 'Only the task customer can verify this payment.');
  if (payment.status === 'paid') return { status: 'paid', gigId, paid: true };

  const remote = await razorpayRequest(`/payments/${razorpayPaymentId}`);
  if (remote.order_id !== razorpayOrderId
      || Number(remote.amount) !== Number(payment.amount_paise)
      || !['captured', 'authorized'].includes(remote.status)) {
    throw new ApiError(409, 'Razorpay has not captured this payment yet.');
  }
  await db.tx((client) => markPaymentPaid(client, payment, razorpayPaymentId));
  return { status: 'paid', gigId, paid: true };
}

async function paymentWebhook(req, res) {
  const raw = await readRaw(req);
  if (!config.razorpayWebhookSecret) throw new ApiError(503, 'Webhook secret is not configured.');
  const expected = createHmac('sha256', config.razorpayWebhookSecret).update(raw).digest('hex');
  if (!signatureMatches(req.headers['x-razorpay-signature'], expected)) {
    throw new ApiError(400, 'Invalid webhook signature.');
  }
  let payload;
  try { payload = JSON.parse(raw.toString('utf8')); }
  catch { throw new ApiError(400, 'Webhook body must be valid JSON.'); }

  const eventId = req.headers['x-razorpay-event-id']
    || createHmac('sha256', 'event').update(raw).digest('hex');
  const entity = payload?.payload?.payment?.entity;
  await db.tx(async (client) => {
    const inserted = await client.query(
      `INSERT INTO payment_events (provider_event_id, event_type, payload)
       VALUES ($1, $2, $3) ON CONFLICT (provider, provider_event_id) DO NOTHING RETURNING id`,
      [eventId, payload.event || 'unknown', JSON.stringify(payload)],
    );
    if (!inserted.rows.length) return; // duplicate webhook: no-op
    if (['payment.captured', 'order.paid'].includes(payload.event) && entity?.order_id) {
      const { rows } = await client.query(
        'SELECT * FROM payments WHERE razorpay_order_id = $1 FOR UPDATE', [entity.order_id],
      );
      const payment = rows[0];
      if (payment && Number(entity.amount) === Number(payment.amount_paise)) {
        await markPaymentPaid(client, payment, entity.id);
      }
    }
    await client.query('UPDATE payment_events SET processed_at = now() WHERE id = $1', [inserted.rows[0].id]);
  });
  return send(res, 200, { received: true });
}

async function paymentStatus(user, gigId) {
  const gig = await getGigRow(null, gigId);
  if (!gig) throw new ApiError(404, 'Task not found.');
  if (gig.customer_id !== user.id && gig.worker_id !== user.id) {
    throw new ApiError(403, 'You cannot view payment status for this task.');
  }
  const { rows } = await db.query(
    'SELECT * FROM payments WHERE gig_id = $1 ORDER BY created_at DESC LIMIT 1', [gigId],
  );
  const payment = rows[0];
  return {
    status: payment?.status || 'unpaid',
    orderId: payment?.razorpay_order_id || null,
    paymentId: payment?.razorpay_payment_id || null,
    amountPaise: payment ? Number(payment.amount_paise) : null,
    currency: payment?.currency || 'INR',
    paidAt: payment?.paid_at || null,
  };
}


// ---------- Jobs, applications, saved, preferences, AI ----------

function serializeJob(row) {
  return {
    _id: row.id, id: row.id, employerId: row.employer_id, employerUserId: row.employer_id,
    title: row.title, description: row.description,
    categoryId: row.category_id, locationId: row.location_id,
    salary: {
      min: row.salary_min_paise == null ? null : Number(row.salary_min_paise) / 100,
      max: row.salary_max_paise == null ? null : Number(row.salary_max_paise) / 100,
      currency: row.currency, period: row.salary_period,
    },
    workMode: row.work_mode, jobType: row.job_type, status: row.status,
    createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

function serializeApplication(row) {
  return {
    _id: row.id, id: row.id, jobId: row.job_id, applicantId: row.applicant_id,
    coverLetter: row.cover_letter, status: row.status,
    appliedAt: row.created_at, createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

function serializeAiSession(row) {
  return {
    _id: row.id, id: row.id, userId: row.user_id, sessionType: row.session_type,
    messages: Array.isArray(row.messages) ? row.messages : [],
    createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

function haversineMeters(a, b) {
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLng = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return Math.round(6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h)));
}

// ---------- Router ----------

async function handle(req, res) {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = req.method;

  if (method === 'OPTIONS') return send(res, 204, {});

  // Health
  if (method === 'GET' && ['/api/health', '/api/health/live'].includes(path)) {
    return send(res, 200, { status: 'ok' });
  }
  if (method === 'GET' && path === '/api/health/ready') {
    await db.ping();
    return send(res, 200, { status: 'ready', redis: await redis.ping() });
  }

  // Catalog (public, cached in Redis)
  if (method === 'GET' && path === '/api/catalog/service-categories') {
    const cached = await redis.cacheGet('cache:catalog:categories');
    if (cached) return send(res, 200, JSON.parse(cached));
    const { rows } = await db.readQuery(
      'SELECT id, slug AS code, name FROM service_categories WHERE is_active ORDER BY sort_order',
    );
    const data = rows.map((r) => ({ _id: r.id, code: r.code, name: r.name }));
    await redis.cacheSet('cache:catalog:categories', JSON.stringify(data), 300);
    return send(res, 200, data);
  }
  if (method === 'GET' && ['/api/catalog/categories', '/api/catalog/skills'].includes(path)) {
    return send(res, 200, []);
  }
  if (method === 'GET' && path === '/api/catalog/locations') {
    return send(res, 200, [{ _id: 'location-nagpur', city: 'Nagpur', state: 'Maharashtra' }]);
  }

  // Public gig feed
  if (method === 'GET' && path === '/api/v1/gigs') {
    await enforceRateLimit(req, 'feed', 600);
    return send(res, 200, await listGigs(url));
  }
  if (method === 'GET' && path === '/api/local-work/requests') {
    await enforceRateLimit(req, 'feed', 600);
    return send(res, 200, await listGigs(url, { legacy: true }));
  }

  // Public job listings (bounded, newest first).
  if (method === 'GET' && path === '/api/jobs') {
    await enforceRateLimit(req, 'feed', 600);
    const status = ['active', 'draft', 'closed'].includes(url.searchParams.get('status'))
      ? url.searchParams.get('status') : 'active';
    const { rows } = await db.readQuery(
      'SELECT * FROM jobs WHERE status = $1 ORDER BY created_at DESC LIMIT $2',
      [status, parseLimit(url, 50)],
    );
    return send(res, 200, rows.map(serializeJob));
  }

  // Webhook has its own signature auth.
  if (method === 'POST' && ['/api/payments/webhook', '/api/v1/payments/webhook'].includes(path)) {
    return paymentWebhook(req, res);
  }

  // Everything below needs a signed-in user.
  await enforceRateLimit(req, 'api', 600);
  const user = await requireUser(req);

  if (method === 'GET' && ['/api/users/me', '/api/v1/users/me'].includes(path)) {
    return send(res, 200, publicUser(user));
  }
  if (method === 'PATCH' && ['/api/users/me', '/api/v1/users/me'].includes(path)) {
    const input = await readJson(req);
    const { rows } = await db.query(
      `UPDATE users SET
         full_name = COALESCE($1, full_name),
         phone = COALESCE($2, phone),
         preferred_language = COALESCE($3, preferred_language),
         updated_at = now()
       WHERE id = $4 RETURNING *`,
      [
        typeof input.fullName === 'string' ? input.fullName.trim().slice(0, 120) : null,
        typeof input.phone === 'string' ? input.phone.trim().slice(0, 20) : null,
        ['en', 'hi', 'mr'].includes(input.preferredLanguage) ? input.preferredLanguage : null,
        user.id,
      ],
    );
    return send(res, 200, publicUser(rows[0]));
  }
  if (method === 'POST' && path === '/api/users/me/switch-role') {
    const input = await readJson(req);
    const role = input.targetRole === 'employer' ? 'employer' : 'worker';
    const { rows } = await db.query(
      `UPDATE users SET active_role = $1,
         roles = CASE WHEN $1 = ANY(roles) THEN roles ELSE roles || $1 END,
         updated_at = now()
       WHERE id = $2 RETURNING *`,
      [role, user.id],
    );
    return send(res, 200, { user: publicUser(rows[0]), activeRole: role, token: bearer(req) });
  }

  if (path === '/api/workers/profile' && method === 'GET') {
    const { rows } = await db.query('SELECT * FROM worker_profiles WHERE user_id = $1', [user.id]);
    const p = rows[0];
    return send(res, 200, {
      _id: user.id, userId: user.id, skills: p?.skills || [],
      dailyWage: p?.daily_wage_paise ? Number(p.daily_wage_paise) / 100 : null,
      experienceYears: p?.experience_years || 0,
      availability: p?.availability || 'available',
      serviceRadiusKm: p?.service_radius_km || 10,
      sessionType: 'profile', messages: [], createdAt: p?.created_at || user.created_at,
    });
  }
  if (path === '/api/workers/profile' && method === 'PUT') {
    const input = await readJson(req);
    const { rows } = await db.query(
      `INSERT INTO worker_profiles (user_id, skills, daily_wage_paise, experience_years, availability, service_radius_km)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (user_id) DO UPDATE SET
         skills = EXCLUDED.skills, daily_wage_paise = EXCLUDED.daily_wage_paise,
         experience_years = EXCLUDED.experience_years, availability = EXCLUDED.availability,
         service_radius_km = EXCLUDED.service_radius_km, updated_at = now()
       RETURNING *`,
      [
        user.id,
        Array.isArray(input.skills) ? input.skills.slice(0, 30).map(String) : [],
        input.dailyWage == null ? null : Math.round(Number(input.dailyWage) * 100),
        Math.max(0, Number(input.experienceYears) || 0),
        input.availability === 'unavailable' ? 'unavailable' : 'available',
        Math.min(100, Math.max(1, Number(input.serviceRadiusKm) || 10)),
      ],
    );
    const p = rows[0];
    return send(res, 200, {
      _id: user.id, userId: user.id, skills: p.skills,
      dailyWage: p.daily_wage_paise ? Number(p.daily_wage_paise) / 100 : null,
      experienceYears: p.experience_years, availability: p.availability,
      serviceRadiusKm: p.service_radius_km, sessionType: 'profile', messages: [],
      createdAt: p.created_at,
    });
  }
  if (path === '/api/employers/profile' && method === 'GET') {
    const { rows } = await db.query('SELECT * FROM employer_profiles WHERE user_id = $1', [user.id]);
    return send(res, 200, {
      _id: user.id, userId: user.id, companyName: rows[0]?.company_name || null,
      createdAt: rows[0]?.created_at || user.created_at,
    });
  }

  // Gigs
  if (method === 'POST' && path === '/api/v1/gigs') {
    return send(res, 201, await createGig(req, user));
  }
  if (method === 'POST' && path === '/api/local-work/requests') {
    return send(res, 201, await createGig(req, user, { legacy: true }));
  }
  if (method === 'GET' && path === '/api/v1/gigs/mine') {
    const role = url.searchParams.get('role') === 'worker' ? 'worker_id' : 'customer_id';
    const { rows } = await db.readQuery(
      `${GIG_SELECT} WHERE g.${role} = $1 ORDER BY g.created_at DESC LIMIT $2`,
      [user.id, parseLimit(url, 50)],
    );
    return send(res, 200, { items: rows.map((r) => serializeGig(r)), nextCursor: null });
  }
  if (method === 'GET' && ['/api/local-work/my-requests', '/api/local-work/my-gigs'].includes(path)) {
    const column = path.endsWith('my-gigs') ? 'worker_id' : 'customer_id';
    const { rows } = await db.readQuery(
      `${GIG_SELECT} WHERE g.${column} = $1 ORDER BY g.created_at DESC LIMIT $2`,
      [user.id, parseLimit(url, 50)],
    );
    return send(res, 200, rows.map((r) => serializeGig(r, { legacy: true })));
  }

  const gigMatch = path.match(/^\/api\/v1\/gigs\/([0-9a-f-]{36})(?:\/(accept|start|arrive|complete|confirm-completion|cancel|location))?$/i);
  if (gigMatch) {
    const [, gigId, action] = gigMatch;
    if (method === 'GET' && !action) {
      const row = await getGigRow(null, gigId);
      if (!row) throw new ApiError(404, 'Task not found.');
      return send(res, 200, serializeGig(row));
    }
    if (method === 'POST' && action && action !== 'location') {
      await readJson(req).catch(() => ({}));
      return send(res, 200, await gigAction(req, user, gigId, action));
    }
    if (action === 'location' && method === 'PUT') {
      await enforceRateLimit(req, 'location', 120);
      const input = await readJson(req);
      const row = await getGigRow(null, gigId);
      if (!row) throw new ApiError(404, 'Task not found.');
      if (row.worker_id !== user.id) throw new ApiError(403, 'Only the assigned worker can share location.');
      const point = {
        latitude: Number(input.latitude), longitude: Number(input.longitude),
        accuracy: input.accuracy ?? null, updatedAt: Date.now(),
      };
      if (!Number.isFinite(point.latitude) || !Number.isFinite(point.longitude)) {
        throw new ApiError(400, 'Valid latitude and longitude are required.');
      }
      await redis.cacheSet(`gig-location:${gigId}`, JSON.stringify(point), 120);
      return send(res, 200, point);
    }
    if (action === 'location' && method === 'GET') {
      const row = await getGigRow(null, gigId);
      if (!row) throw new ApiError(404, 'Task not found.');
      if (row.customer_id !== user.id && row.worker_id !== user.id) {
        throw new ApiError(403, 'Only task participants can view location.');
      }
      const cached = await redis.cacheGet(`gig-location:${gigId}`);
      return send(res, 200, cached ? JSON.parse(cached) : null);
    }
  }

  const legacyAction = path.match(/^\/api\/local-work\/requests\/([0-9a-f-]{36})\/(accept|start|complete|confirm-completion|arrive)$/i);
  if (method === 'POST' && legacyAction) {
    await readJson(req).catch(() => ({}));
    return send(res, 200, await gigAction(req, user, legacyAction[1], legacyAction[2], { legacy: true }));
  }

  // Payments
  if (method === 'POST' && ['/api/payments/create-order', '/api/v1/payments/create-order'].includes(path)) {
    return send(res, 200, await createPaymentOrder(req, user));
  }
  if (method === 'POST' && ['/api/payments/verify', '/api/v1/payments/verify'].includes(path)) {
    return send(res, 200, await verifyPayment(req, user));
  }
  const statusMatch = path.match(/^\/api\/(?:v1\/)?payments\/status\/([0-9a-f-]{36})$/i);
  if (method === 'GET' && statusMatch) {
    return send(res, 200, await paymentStatus(user, statusMatch[1]));
  }

  // Reports and reviews
  if (method === 'POST' && ['/api/reports', '/api/v1/reports'].includes(path)) {
    const input = await readJson(req);
    const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
    const description = typeof input.description === 'string' ? input.description.trim() : '';
    if (!reason || reason.length > 160) throw new ApiError(400, 'Enter a report reason up to 160 characters.');
    if (description.length > 2000) throw new ApiError(400, 'Report details must be 2,000 characters or fewer.');
    const gigId = /^[0-9a-f-]{36}$/i.test(input.reportedJobId || input.gigId || '')
      ? (input.reportedJobId || input.gigId) : null;
    const reportedUserId = /^[0-9a-f-]{36}$/i.test(input.reportedUserId || '')
      ? input.reportedUserId : null;
    const reportedRef = String(input.reportedJobId || input.reportedUserId || '').slice(0, 160) || null;
    if (!gigId && !reportedUserId && !reportedRef) throw new ApiError(400, 'Choose a task or user to report.');
    const { rows } = await db.query(
      `INSERT INTO reports (reporter_id, gig_id, reported_user_id, reported_ref, reason, description)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [user.id, gigId, reportedUserId, reportedRef, reason, description],
    );
    const r = rows[0];
    return send(res, 201, {
      _id: r.id, reporterId: r.reporter_id, reportedJobId: r.gig_id || r.reported_ref,
      reportedUserId: r.reported_user_id, reason: r.reason, description: r.description,
      status: r.status, createdAt: r.created_at,
    });
  }
  if (method === 'POST' && ['/api/reviews', '/api/v1/reviews'].includes(path)) {
    const input = await readJson(req);
    const gig = await getGigRow(null, input.gigId || input.workRequestId || '');
    if (!gig) throw new ApiError(404, 'Task not found.');
    if (gig.status !== 'completed') throw new ApiError(409, 'Reviews open after task completion.');
    const revieweeId = gig.customer_id === user.id ? gig.worker_id
      : gig.worker_id === user.id ? gig.customer_id : null;
    if (!revieweeId) throw new ApiError(403, 'Only task participants can review this task.');
    const rating = Number(input.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      throw new ApiError(400, 'Rating must be between 1 and 5.');
    }
    const { rows } = await db.query(
      `INSERT INTO reviews (gig_id, reviewer_id, reviewee_id, rating, comment)
       VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (gig_id, reviewer_id) DO UPDATE SET rating = EXCLUDED.rating, comment = EXCLUDED.comment
       RETURNING *`,
      [gig.id, user.id, revieweeId, rating, String(input.comment || '').slice(0, 1000)],
    );
    return send(res, 201, rows[0]);
  }

  // Devices and notifications
  if (method === 'POST' && ['/api/devices', '/api/v1/devices'].includes(path)) {
    const input = await readJson(req);
    if (!input.token || typeof input.token !== 'string') throw new ApiError(400, 'A device token is required.');
    await db.query(
      `INSERT INTO device_tokens (user_id, token, platform) VALUES ($1,$2,$3)
       ON CONFLICT (token) DO UPDATE SET user_id = EXCLUDED.user_id,
         platform = EXCLUDED.platform, last_seen_at = now()`,
      [user.id, input.token.slice(0, 512), input.platform || 'android'],
    );
    return send(res, 200, { registered: true });
  }
  if (method === 'GET' && ['/api/notifications', '/api/v1/notifications'].includes(path)) {
    const { rows } = await db.readQuery(
      'SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2',
      [user.id, parseLimit(url, 50)],
    );
    return send(res, 200, rows.map((n) => ({
      _id: n.id, type: n.type, title: n.title, message: n.body, body: n.body,
      data: n.data, isRead: Boolean(n.read_at), createdAt: n.created_at,
    })));
  }
  const readMatch = path.match(/^\/api\/(?:v1\/)?notifications\/([0-9a-f-]{36})\/read$/i);
  if (['POST', 'PATCH'].includes(method) && readMatch) {
    await db.query(
      'UPDATE notifications SET read_at = now() WHERE id = $1 AND user_id = $2',
      [readMatch[1], user.id],
    );
    return send(res, 200, { read: true });
  }

  // Media uploads go directly to Cloudflare R2 with a signed URL.
  if (method === 'POST' && path === '/api/v1/media/upload-url') {
    const input = await readJson(req);
    const contentType = String(input.contentType || '');
    if (!/^(image\/(jpeg|png|webp)|application\/pdf)$/.test(contentType)) {
      throw new ApiError(400, 'Only JPEG, PNG, WebP, or PDF uploads are allowed.');
    }
    const ext = contentType.split('/')[1].replace('jpeg', 'jpg');
    const key = `${input.purpose || 'uploads'}/${user.id}/${randomUUID()}.${ext}`;
    const uploadUrl = presignPutUrl(key, contentType);
    const { rows } = await db.query(
      `INSERT INTO media_assets (owner_id, purpose, storage_key, content_type, size_bytes)
       VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [user.id, String(input.purpose || 'uploads').slice(0, 60), key, contentType,
       Number.isFinite(Number(input.sizeBytes)) ? Number(input.sizeBytes) : null],
    );
    return send(res, 200, {
      mediaId: rows[0].id, uploadUrl, storageKey: key,
      publicUrl: config.r2.publicBaseUrl ? `${config.r2.publicBaseUrl}/${key}` : null,
    });
  }
  const mediaMatch = path.match(/^\/api\/v1\/media\/([0-9a-f-]{36})\/confirm$/i);
  if (method === 'POST' && mediaMatch) {
    const { rows } = await db.query(
      `UPDATE media_assets SET status = 'ready', updated_at = now()
       WHERE id = $1 AND owner_id = $2 RETURNING id, storage_key`,
      [mediaMatch[1], user.id],
    );
    if (!rows.length) throw new ApiError(404, 'Media asset not found.');
    return send(res, 200, { mediaId: rows[0].id, storageKey: rows[0].storage_key, status: 'ready' });
  }


  // Job listings owned by the signed-in employer.
  if (method === 'GET' && path === '/api/jobs/mine') {
    const { rows } = await db.readQuery(
      'SELECT * FROM jobs WHERE employer_id = $1 ORDER BY created_at DESC LIMIT $2',
      [user.id, parseLimit(url, 50)],
    );
    return send(res, 200, rows.map(serializeJob));
  }
  if (method === 'POST' && path === '/api/jobs') {
    const input = await readJson(req);
    const title = String(input.title || '').trim().slice(0, 160);
    if (!title) throw new ApiError(400, 'Enter a job title.');
    const salary = input.salary || {};
    const toPaise = (v) => (v == null || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 100));
    const { rows } = await db.query(
      `INSERT INTO jobs (employer_id, title, description, category_id, location_id,
         salary_min_paise, salary_max_paise, currency, salary_period, work_mode, job_type, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
      [user.id, title, String(input.description || '').slice(0, 4000),
       input.categoryId ? String(input.categoryId).slice(0, 80) : null,
       input.locationId ? String(input.locationId).slice(0, 80) : null,
       toPaise(salary.min), toPaise(salary.max),
       String(salary.currency || 'INR').slice(0, 8), String(salary.period || 'monthly').slice(0, 20),
       ['remote', 'hybrid', 'onsite'].includes(input.workMode) ? input.workMode : 'onsite',
       ['full-time', 'part-time', 'contract', 'internship'].includes(input.jobType) ? input.jobType : 'full-time',
       input.status === 'active' ? 'active' : 'draft'],
    );
    return send(res, 201, serializeJob(rows[0]));
  }

  // Applications
  if (method === 'GET' && path === '/api/applications') {
    const { rows } = await db.readQuery(
      'SELECT * FROM applications WHERE applicant_id = $1 ORDER BY created_at DESC LIMIT $2',
      [user.id, parseLimit(url, 50)],
    );
    return send(res, 200, rows.map(serializeApplication));
  }
  if (method === 'POST' && path === '/api/applications') {
    const input = await readJson(req);
    if (!/^[0-9a-f-]{36}$/i.test(input.jobId || '')) throw new ApiError(400, 'Choose a job to apply to.');
    const job = await db.query('SELECT id, employer_id, status FROM jobs WHERE id = $1', [input.jobId]);
    if (!job.rows.length) throw new ApiError(404, 'Job not found.');
    if (job.rows[0].employer_id === user.id) throw new ApiError(400, 'You cannot apply to your own job.');
    const { rows } = await db.query(
      `INSERT INTO applications (job_id, applicant_id, cover_letter) VALUES ($1,$2,$3)
       ON CONFLICT (job_id, applicant_id) DO UPDATE
         SET cover_letter = EXCLUDED.cover_letter, status = 'applied', updated_at = now()
       RETURNING *`,
      [input.jobId, user.id, input.coverLetter ? String(input.coverLetter).slice(0, 2000) : null],
    );
    return send(res, 201, serializeApplication(rows[0]));
  }
  const applicationMatch = path.match(/^\/api\/applications\/([0-9a-f-]{36})\/status$/i);
  if (method === 'PATCH' && applicationMatch) {
    const input = await readJson(req);
    const status = ['applied', 'shortlisted', 'rejected', 'hired', 'withdrawn'].includes(input.status)
      ? input.status : null;
    if (!status) throw new ApiError(400, 'Choose a valid application status.');
    // Applicant may withdraw; employer may shortlist/reject/hire.
    const { rows } = await db.query(
      `UPDATE applications a SET status = $1, updated_at = now()
       FROM jobs j
       WHERE a.id = $2 AND a.job_id = j.id
         AND (($1 = 'withdrawn' AND a.applicant_id = $3) OR ($1 <> 'withdrawn' AND j.employer_id = $3))
       RETURNING a.*`,
      [status, applicationMatch[1], user.id],
    );
    if (!rows.length) throw new ApiError(404, 'Application not found.');
    return send(res, 200, serializeApplication(rows[0]));
  }

  // Saved bookmarks (jobs and gigs)
  if (method === 'GET' && path === '/api/saved-jobs') {
    const { rows } = await db.readQuery(
      'SELECT * FROM saved_jobs WHERE user_id = $1 ORDER BY saved_at DESC LIMIT $2',
      [user.id, parseLimit(url, 100)],
    );
    return send(res, 200, rows.map((r) => ({
      _id: `${r.user_id}:${r.job_id}`, jobId: r.job_id, itemType: r.item_type, savedAt: r.saved_at,
    })));
  }
  if (method === 'POST' && path === '/api/saved-jobs') {
    const input = await readJson(req);
    const jobId = String(input.jobId || input.itemId || '').slice(0, 120);
    if (!jobId) throw new ApiError(400, 'Choose an item to save.');
    await db.query(
      `INSERT INTO saved_jobs (user_id, job_id, item_type) VALUES ($1,$2,$3)
       ON CONFLICT (user_id, job_id) DO NOTHING`,
      [user.id, jobId, input.itemType === 'gig' ? 'gig' : 'job'],
    );
    return send(res, 201, { jobId, saved: true });
  }
  const savedMatch = path.match(/^\/api\/saved-jobs\/(.+)$/);
  if (method === 'DELETE' && savedMatch) {
    await db.query('DELETE FROM saved_jobs WHERE user_id = $1 AND job_id = $2',
      [user.id, decodeURIComponent(savedMatch[1]).slice(0, 120)]);
    return send(res, 200, { removed: true });
  }

  // Preferences
  if (method === 'GET' && path === '/api/preferences') {
    return send(res, 200, {
      languageCode: user.preferred_language || 'en',
      jobAlertEnabled: user.job_alert_enabled !== false,
    });
  }
  if (method === 'PUT' && path === '/api/preferences') {
    const input = await readJson(req);
    const { rows } = await db.query(
      `UPDATE users SET
         preferred_language = COALESCE($1, preferred_language),
         job_alert_enabled = COALESCE($2, job_alert_enabled),
         updated_at = now()
       WHERE id = $3 RETURNING preferred_language, job_alert_enabled`,
      [['en', 'hi', 'mr'].includes(input.languageCode) ? input.languageCode : null,
       typeof input.jobAlertEnabled === 'boolean' ? input.jobAlertEnabled : null,
       user.id],
    );
    return send(res, 200, {
      languageCode: rows[0].preferred_language || 'en',
      jobAlertEnabled: rows[0].job_alert_enabled !== false,
    });
  }

  // Work history = completed gigs where the user was the worker.
  if (method === 'GET' && path === '/api/work-history') {
    const { rows } = await db.readQuery(
      `SELECT g.id, g.worker_id, g.payout_paise, g.status, g.created_at, g.updated_at,
              p.status AS payment_status
       FROM gigs g
       LEFT JOIN LATERAL (
         SELECT status FROM payments WHERE gig_id = g.id ORDER BY created_at DESC LIMIT 1
       ) p ON TRUE
       WHERE g.worker_id = $1 AND g.status = 'completed'
       ORDER BY g.updated_at DESC LIMIT $2`,
      [user.id, parseLimit(url, 50)],
    );
    return send(res, 200, rows.map((r) => ({
      _id: r.id, workerId: r.worker_id, workRequestId: r.id,
      startDate: r.created_at, endDate: r.updated_at,
      amountPaid: r.payment_status === 'paid' ? Number(r.payout_paise) / 100 : null,
      status: r.status,
    })));
  }

  // AI assistant sessions. Replies are stored in Postgres; until an AI
  // provider is connected the assistant answers with a helpful canned reply
  // instead of erroring, so the screen never breaks.
  if (method === 'GET' && path === '/api/ai/sessions') {
    const { rows } = await db.readQuery(
      'SELECT * FROM ai_sessions WHERE user_id = $1 ORDER BY updated_at DESC LIMIT $2',
      [user.id, parseLimit(url, 20)],
    );
    return send(res, 200, rows.map(serializeAiSession));
  }
  if (method === 'POST' && path === '/api/ai/sessions/message') {
    const input = await readJson(req);
    const message = String(input.message || '').trim().slice(0, 2000);
    if (!message) throw new ApiError(400, 'Type a message first.');
    const now = new Date().toISOString();
    const reply = 'I can help you find nearby work, post a task, or understand payments. '
      + 'Try the Nearby tab for open tasks, or tell me what work you are looking for.';
    const additions = [
      { role: 'user', content: message, timestamp: now },
      { role: 'assistant', content: reply, timestamp: now },
    ];
    let row;
    if (/^[0-9a-f-]{36}$/i.test(input.sessionId || '')) {
      const updated = await db.query(
        `UPDATE ai_sessions SET messages = messages || $1::jsonb, updated_at = now()
         WHERE id = $2 AND user_id = $3 RETURNING *`,
        [JSON.stringify(additions), input.sessionId, user.id],
      );
      row = updated.rows[0];
    }
    if (!row) {
      const inserted = await db.query(
        'INSERT INTO ai_sessions (user_id, messages) VALUES ($1, $2::jsonb) RETURNING *',
        [user.id, JSON.stringify(additions)],
      );
      row = inserted.rows[0];
    }
    return send(res, 200, serializeAiSession(row));
  }

  // Straight-line route estimate (no external maps key needed). The app
  // treats an empty polyline as "no line to draw" and still shows distance.
  const routeMatch = path.match(/^\/api\/local-work\/requests\/([0-9a-f-]{36})\/route$/i);
  if (method === 'GET' && routeMatch) {
    const gig = await getGigRow(null, routeMatch[1]);
    if (!gig) throw new ApiError(404, 'Task not found.');
    const origin = {
      latitude: Number(url.searchParams.get('originLat')),
      longitude: Number(url.searchParams.get('originLng')),
    };
    const destination = { latitude: Number(gig.latitude), longitude: Number(gig.longitude) };
    const valid = [origin.latitude, origin.longitude, destination.latitude, destination.longitude]
      .every(Number.isFinite);
    const distanceMeters = valid ? haversineMeters(origin, destination) : 0;
    return send(res, 200, {
      workRequestId: gig.id,
      encodedPolyline: '',
      distanceMeters,
      // Rough city estimate at ~25 km/h.
      durationSeconds: Math.round(distanceMeters / 7),
    });
  }

  throw new ApiError(404, `No API route for ${method} ${path}.`);
}

function createServer() {
  return http.createServer(async (req, res) => {
    const started = Date.now();
    try {
      await handle(req, res);
    } catch (error) {
      const status = error instanceof ApiError || error instanceof AuthError ? error.status : 500;
      if (status >= 500) console.error('API request failed', { path: req.url, error: error.message });
      send(res, status, status >= 500 ? 'Something went wrong. Please try again.' : error.message, false);
    } finally {
      if (config.logLevel === 'debug') {
        console.log(`${req.method} ${req.url} ${Date.now() - started}ms`);
      }
    }
  });
}

module.exports = { createServer, ApiError, markPaymentPaid, razorpayRequest };
