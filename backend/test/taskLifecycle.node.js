const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const path = require('node:path');
const test = require('node:test');

test('local task lifecycle reserves one worker and requires start before completion', { timeout: 15_000 }, async (t) => {
  const port = 20_000 + Math.floor(Math.random() * 20_000);
  const server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(port) },
    stdio: 'ignore',
  });
  t.after(() => { if (!server.killed) server.kill(); });
  const base = `http://127.0.0.1:${port}/api`;
  const request = async (route, method = 'GET', token, body) => {
    const response = await fetch(`${base}${route}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, body: await response.json() };
  };
  let ready = false;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try { if ((await request('/health')).status === 200) { ready = true; break; } } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(ready, true, 'local API server starts');

  const register = async (email, role) => {
    const result = await request('/auth/register', 'POST', undefined, {
      email, password: 'test-password-123', fullName: email.split('@')[0], role,
    });
    assert.equal(result.status, 201);
    return result.body.data.token;
  };
  const customer = await register('customer@example.test', 'employer');
  const workerA = await register('worker-a@example.test', 'worker');
  const workerB = await register('worker-b@example.test', 'worker');
  const posted = await request('/local-work/requests', 'POST', customer, {
    serviceCategoryId: 'service-other', title: 'Leakage', description: 'Repair the kitchen leak.',
    budget: { min: 900, max: 900 }, workLocation: { address: 'Dharampeth', latitude: 21.14, longitude: 79.08 },
  });
  assert.equal(posted.status, 201);
  const gigId = posted.body.data._id;
  const report = await request('/reports', 'POST', workerA, {
    reportedJobId: gigId,
    reportedUserId: posted.body.data.employerUserId,
    reason: 'Unsafe work instructions',
    description: 'The task description asks for unsafe electrical work.',
  });
  assert.equal(report.status, 201);
  assert.equal(report.body.data.reportedJobId, gigId);
  assert.ok(report.body.data.reporterId);
  assert.ok(report.body.data.createdAt);
  assert.equal((await request('/reports', 'POST', undefined, { reportedJobId: gigId, reason: 'Test' })).status, 401);
  assert.equal((await request('/reports', 'POST', workerA, { reportedJobId: gigId, reason: '' })).status, 400);
  assert.equal((await request(`/local-work/requests/${gigId}/accept`, 'POST', customer)).status, 403);

  const attempts = await Promise.all([
    request(`/local-work/requests/${gigId}/accept`, 'POST', workerA),
    request(`/local-work/requests/${gigId}/accept`, 'POST', workerB),
  ]);
  assert.equal(attempts.filter((item) => item.status === 200).length, 1);
  assert.equal(attempts.filter((item) => item.status === 409).length, 1);
  const winnerToken = attempts[0].status === 200 ? workerA : workerB;
  assert.equal((await request(`/local-work/requests/${gigId}/complete`, 'POST', winnerToken)).status, 409);
  assert.equal((await request(`/local-work/requests/${gigId}/start`, 'POST', winnerToken)).status, 200);
  assert.equal((await request(`/local-work/requests/${gigId}/complete`, 'POST', winnerToken)).status, 200);
  const confirmed = await request(`/local-work/requests/${gigId}/confirm-completion`, 'POST', customer);
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.body.data.workRequest.status, 'completed');
  assert.ok(confirmed.body.data.workRequest.customerConfirmedAt);
});
