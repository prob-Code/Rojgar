const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const test = require('node:test');

test('payment HTTP routes reject requests without Firebase authentication', { timeout: 15_000 }, async (t) => {
  const port = 25_000 + Math.floor(Math.random() * 15_000);
  const server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(port) },
    stdio: 'ignore',
  });
  t.after(() => { if (!server.killed) server.kill(); });
  const base = `http://127.0.0.1:${port}/api/payments`;
  let ready = false;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/api/health`)).ok) { ready = true; break; }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(ready, true, 'local API server starts');

  const order = await fetch(`${base}/create-order`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ gigId: 'gig-test' }),
  });
  assert.equal(order.status, 401);
  assert.equal((await order.json()).error.code, 'unauthenticated');
  assert.equal(order.headers.get('access-control-allow-origin'), '*');

  const preflight = await fetch(`${base}/create-order`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://app.example',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'authorization,content-type',
    },
  });
  assert.equal(preflight.status, 204);
  assert.match(preflight.headers.get('access-control-allow-methods'), /POST/);
  assert.match(preflight.headers.get('access-control-allow-headers'), /Authorization/i);

  const verify = await fetch(`${base}/verify`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ gigId: 'gig-test' }),
  });
  assert.equal(verify.status, 401);
  assert.equal((await verify.json()).error.code, 'unauthenticated');
});
