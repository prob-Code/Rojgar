'use strict';

// Two-copy stateless proof test.
// Requires: TEST_DATABASE_URL (a throwaway Postgres), optional REDIS_URL.
//   TEST_DATABASE_URL=postgres://rojgar:rojgar@localhost:5432/rojgar_test npm test

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { createHmac } = require('node:crypto');
const path = require('node:path');

const TEST_DB = process.env.TEST_DATABASE_URL;
const KEY_SECRET = 'test_secret';
const WEBHOOK_SECRET = 'webhook_secret';

let api1;
let api2;
let razorpayMock;
const children = [];

function startApi(port) {
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: {
      ...process.env,
      NODE_ENV: 'test',
      AUTH_MODE: 'dev',
      PORT: String(port),
      DATABASE_URL: TEST_DB,
      REDIS_URL: process.env.REDIS_URL || '',
      RAZORPAY_KEY_ID: 'rzp_test_123',
      RAZORPAY_KEY_SECRET: KEY_SECRET,
      RAZORPAY_WEBHOOK_SECRET: WEBHOOK_SECRET,
      RAZORPAY_API_BASE: 'http://127.0.0.1:3199/v1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stderr.on('data', (d) => process.stderr.write(`[api${port}] ${d}`));
  children.push(child);
  return child;
}

async function waitReady(port) {
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health/ready`);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`API on ${port} did not become ready`);
}

async function call(port, method, pathname, { token, body, headers = {} } = {}) {
  const res = await fetch(`http://127.0.0.1:${port}${pathname}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await res.json().catch(() => null);
  return { status: res.status, payload };
}

const customer = 'dev:customer1:customer@test.local:Customer One';
const workerA = 'dev:workerA:workera@test.local:Worker A';
const workerB = 'dev:workerB:workerb@test.local:Worker B';
let gigId;
let orderId;

before(async () => {
  if (!TEST_DB) return;
  // Mock Razorpay
  razorpayMock = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (req.url === '/v1/orders' && req.method === 'POST') {
      const body = JSON.parse(raw || '{}');
      return res.end(JSON.stringify({ id: 'order_test_1', amount: body.amount, currency: 'INR' }));
    }
    if (req.url === '/v1/payments/pay_test_1') {
      return res.end(JSON.stringify({
        id: 'pay_test_1', order_id: 'order_test_1', amount: 50000, status: 'captured',
      }));
    }
    return res.end(JSON.stringify({ items: [] }));
  });
  await new Promise((r) => razorpayMock.listen(3199, r));

  // Clean slate
  const { Client } = require('pg');
  const client = new Client({ connectionString: TEST_DB });
  await client.connect();
  await client.query(`DROP TABLE IF EXISTS schema_migrations, media_assets, outbox_events,
    notifications, device_tokens, reviews, reports, ledger_entries, payouts,
    payment_events, payments, gigs, service_categories, employer_profiles,
    worker_profiles, users CASCADE`);
  await client.end();

  api1 = startApi(3101);
  await waitReady(3101);
  api2 = startApi(3102);
  await waitReady(3102);
});

after(() => {
  for (const child of children) child.kill('SIGKILL');
  razorpayMock?.close();
});

test('two stateless copies share Postgres state', { skip: !TEST_DB && 'TEST_DATABASE_URL not set' }, async () => {
  // Profile created through copy 1 is visible through copy 2.
  const me1 = await call(3101, 'GET', '/api/users/me', { token: customer });
  assert.equal(me1.status, 200);
  const me2 = await call(3102, 'GET', '/api/users/me', { token: customer });
  assert.equal(me2.payload.data._id, me1.payload.data._id);

  // Gig created on copy 1 appears in copy 2 feed.
  const created = await call(3101, 'POST', '/api/v1/gigs', {
    token: customer,
    body: {
      title: 'Fix leaking tap', description: 'Kitchen tap leaks',
      category: 'plumbing', payout: 500, city: 'Nagpur', area: 'Sitabuldi',
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.payload));
  gigId = created.payload.data.id;
  const feed = await call(3102, 'GET', '/api/v1/gigs?city=Nagpur&category=plumbing&limit=30');
  assert.ok(feed.payload.data.items.some((g) => g.id === gigId));

  // Accept race across copies: exactly one winner.
  await call(3101, 'GET', '/api/users/me', { token: workerA });
  await call(3102, 'GET', '/api/users/me', { token: workerB });
  const [a, b] = await Promise.all([
    call(3101, 'POST', `/api/v1/gigs/${gigId}/accept`, { token: workerA, body: {} }),
    call(3102, 'POST', `/api/v1/gigs/${gigId}/accept`, { token: workerB, body: {} }),
  ]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  const winner = a.status === 200 ? workerA : workerB;
  const winnerPort = a.status === 200 ? 3102 : 3101; // continue on the other copy

  // Lifecycle across copies.
  assert.equal((await call(winnerPort, 'POST', `/api/v1/gigs/${gigId}/start`, { token: winner, body: {} })).status, 200);
  assert.equal((await call(winnerPort, 'PUT', `/api/v1/gigs/${gigId}/location`, {
    token: winner, body: { latitude: 21.14, longitude: 79.08 },
  })).status, 200);
  assert.equal((await call(winnerPort, 'POST', `/api/v1/gigs/${gigId}/complete`, { token: winner, body: {} })).status, 200);
  assert.equal((await call(3101, 'POST', `/api/v1/gigs/${gigId}/confirm-completion`, { token: customer, body: {} })).status, 200);

  // Payment: create order is idempotent, verify settles, webhook repeat is a no-op.
  const order1 = await call(3101, 'POST', '/api/payments/create-order', {
    token: customer, body: { gigId }, headers: { 'Idempotency-Key': `gig-${gigId}` },
  });
  assert.equal(order1.status, 200, JSON.stringify(order1.payload));
  orderId = order1.payload.data.orderId;
  assert.equal(order1.payload.data.amount, 50000);
  const order2 = await call(3102, 'POST', '/api/payments/create-order', {
    token: customer, body: { gigId }, headers: { 'Idempotency-Key': `gig-${gigId}` },
  });
  assert.equal(order2.payload.data.orderId, orderId);

  const signature = createHmac('sha256', KEY_SECRET)
    .update(`${orderId}|pay_test_1`).digest('hex');
  const verified = await call(3102, 'POST', '/api/payments/verify', {
    token: customer,
    body: {
      gigId, razorpayOrderId: orderId,
      razorpayPaymentId: 'pay_test_1', razorpaySignature: signature,
    },
  });
  assert.equal(verified.status, 200, JSON.stringify(verified.payload));

  const webhookBody = JSON.stringify({
    event: 'payment.captured',
    payload: { payment: { entity: { id: 'pay_test_1', order_id: orderId, amount: 50000 } } },
  });
  const webhookSig = createHmac('sha256', WEBHOOK_SECRET).update(webhookBody).digest('hex');
  for (let i = 0; i < 2; i += 1) {
    const res = await fetch('http://127.0.0.1:3101/api/payments/webhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Razorpay-Signature': webhookSig,
        'X-Razorpay-Event-Id': 'evt_test_1',
      },
      body: webhookBody,
    });
    assert.equal(res.status, 200);
  }

  const status = await call(3102, 'GET', `/api/payments/status/${gigId}`, { token: customer });
  assert.equal(status.payload.data.status, 'paid');

  // Report persists in Postgres.
  const report = await call(3102, 'POST', '/api/reports', {
    token: customer,
    body: { reportedJobId: gigId, reason: 'Late arrival', description: 'Arrived 2 hours late' },
  });
  assert.equal(report.status, 201);

  // Restart copy 1: nothing is lost.
  api1.kill('SIGKILL');
  await new Promise((r) => setTimeout(r, 500));
  api1 = startApi(3101);
  await waitReady(3101);
  const afterRestart = await call(3101, 'GET', `/api/v1/gigs/${gigId}`, { token: customer });
  assert.equal(afterRestart.payload.data.status, 'completed');
  assert.equal(afterRestart.payload.data.paymentStatus, 'paid');

  // Worker drains the outbox into in-app notifications.
  process.env.DATABASE_URL = TEST_DB;
  process.env.AUTH_MODE = 'dev';
  delete require.cache[require.resolve('../src/config')];
  const worker = require('../src/worker');
  await worker.runOnce();
  const notifications = await call(3101, 'GET', '/api/notifications', { token: winner });
  assert.ok(notifications.payload.data.length >= 1);
});
