'use strict';

const http = require('node:http');
const { randomBytes, randomUUID, scryptSync, timingSafeEqual } = require('node:crypto');
const { URL } = require('node:url');
const { handlePaymentRoutes } = require('./paymentApi');
const port = Number(process.env.PORT || 3001);
const categories = [
  ['service-plumbing', 'Plumbing', 'plumbing'], ['service-electrical', 'Electrical', 'electrical'],
  ['service-carpentry', 'Carpentry', 'carpentry'], ['service-cleaning', 'Cleaning', 'cleaning'],
  ['service-delivery', 'Delivery', 'delivery'], ['service-other', 'Other', 'other'],
].map(([id, name, code]) => ({ _id: id, name, code }));
const users = new Map();
const usersById = new Map();
const tokens = new Map();
const gigs = new Map();
const reports = new Map();

function send(res, status, data, success = true) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Razorpay-Signature',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  });
  res.end(JSON.stringify(success ? { success, data } : { success, error: data }));
}
function ok(res, data, status = 200) { send(res, status, data); }
function fail(res, status, message) { send(res, status, message, false); }
async function bodyOf(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 1_000_000) throw new Error('Request body too large.');
  }
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { throw new Error('Request body must be valid JSON.'); }
}
function userFor(req) {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
  const id = token && tokens.get(token);
  return id ? usersById.get(id) : null;
}
function publicUser(user) {
  const { passwordHash, salt, ...safe } = user;
  return safe;
}
function newUser(input) {
  const salt = randomBytes(16);
  const user = {
    _id: randomUUID().replace(/-/g, ''),
    fullName: input.fullName || input.email.split('@')[0],
    email: input.email,
    phone: input.phone || null,
    role: input.role === 'employer' ? 'employer' : 'worker',
    roles: [input.role === 'employer' ? 'employer' : 'worker'],
    preferredLanguage: ['en', 'hi', 'mr'].includes(input.preferredLanguage) ? input.preferredLanguage : 'en',
    isVerified: false,
    isActive: true,
    salt,
    passwordHash: scryptSync(input.password, salt, 64),
  };
  users.set(user.email.toLowerCase(), user);
  usersById.set(user._id, user);
  return user;
}
function session(user) {
  const token = randomBytes(32).toString('hex');
  tokens.set(token, user._id);
  return { user: publicUser(user), token };
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') return send(res, 204, {});
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const path = url.pathname;
  try {
    if (req.method === 'GET' && path === '/api/health') return ok(res, { status: 'ok' });
    if (await handlePaymentRoutes(req, res, path)) return;
    if (req.method === 'GET' && path === '/api/catalog/service-categories') return ok(res, categories);
    if (req.method === 'GET' && ['/api/catalog/categories', '/api/catalog/skills'].includes(path)) return ok(res, []);
    if (req.method === 'GET' && path === '/api/catalog/locations') return ok(res, [{ _id: 'location-nagpur', city: 'Nagpur', state: 'Maharashtra' }]);

    if (req.method === 'POST' && ['/api/auth/register', '/api/auth/login'].includes(path)) {
      const input = await bodyOf(req);
      const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
      if (!email || typeof input.password !== 'string' || !input.password) return fail(res, 400, 'Enter your email and password.');
      let user = users.get(email);
      if (path.endsWith('/register')) {
        if (user) return fail(res, 409, 'An account already exists for this email.');
        user = newUser({ ...input, email });
      } else if (!user) {
        // Keep the local mock usable for existing test logins after a server restart.
        user = newUser({ ...input, email, role: 'worker' });
      } else {
        const candidate = scryptSync(input.password, user.salt, 64);
        if (!timingSafeEqual(candidate, user.passwordHash)) return fail(res, 401, 'The email or password is incorrect.');
      }
      return ok(res, session(user), path.endsWith('/register') ? 201 : 200);
    }
    if (req.method === 'GET' && path === '/api/users/me') {
      const user = userFor(req);
      return user ? ok(res, publicUser(user)) : fail(res, 401, 'Sign in to continue.');
    }
    if (req.method === 'POST' && path === '/api/reports') {
      const reporter = userFor(req);
      if (!reporter) return fail(res, 401, 'Sign in before reporting a task.');
      const input = await bodyOf(req);
      const reportedJobId = typeof input.reportedJobId === 'string' ? input.reportedJobId.trim() : '';
      const reportedUserId = typeof input.reportedUserId === 'string' ? input.reportedUserId.trim() : '';
      const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
      const description = typeof input.description === 'string' ? input.description.trim() : '';
      if (!reportedJobId && !reportedUserId) return fail(res, 400, 'Choose a task or user to report.');
      if (!reason || reason.length > 160) return fail(res, 400, 'Enter a report reason up to 160 characters.');
      if (description.length > 2000) return fail(res, 400, 'Report details must be 2,000 characters or fewer.');
      // IDs may come from the Firebase task store, which is separate from this
      // lightweight API process. Keep a valid reference without requiring the
      // same task/user to also exist in the local mock maps.
      if (reportedJobId.length > 160 || reportedUserId.length > 160) return fail(res, 400, 'Task and user IDs must be 160 characters or fewer.');
      const report = {
        _id: randomUUID().replace(/-/g, ''),
        reporterId: reporter._id,
        ...(reportedJobId ? { reportedJobId } : {}),
        ...(reportedUserId ? { reportedUserId } : {}),
        reason,
        ...(description ? { description } : {}),
        status: 'open',
        createdAt: new Date().toISOString(),
      };
      reports.set(report._id, report);
      return ok(res, report, 201);
    }
    if (req.method === 'GET' && path === '/api/local-work/requests') {
      return ok(res, [...gigs.values()].filter((gig) => gig.status === 'open'));
    }

    const user = userFor(req);
    if (path.startsWith('/api/local-work/') && !user) return fail(res, 401, 'Sign in to continue.');
    if (req.method === 'GET' && path === '/api/local-work/my-requests') return ok(res, [...gigs.values()].filter((gig) => gig.employerUserId === user._id));
    if (req.method === 'GET' && path === '/api/local-work/my-gigs') return ok(res, [...gigs.values()].filter((gig) => gig.workerUserId === user._id));
    if (req.method === 'POST' && path === '/api/local-work/requests') {
      const input = await bodyOf(req);
      const category = categories.find((item) => item._id === input.serviceCategoryId);
      const payout = input.budget?.max ?? input.budget?.min;
      if (!category || !input.title?.trim() || !input.description?.trim() || !Number.isSafeInteger(payout) || payout < 1) {
        return fail(res, 400, 'A valid service category, title, description, and payout are required.');
      }
      const gig = {
        _id: randomUUID().replace(/-/g, ''), employerId: user._id, employerUserId: user._id,
        customerName: user.fullName, serviceCategoryId: category._id, categorySlug: category.code,
        categoryName: category.name, title: input.title.trim(), description: input.description.trim(),
        budget: { min: payout, max: payout, currency: 'INR', period: 'daily' },
        workLocation: input.workLocation || { address: 'Nagpur' }, status: 'open', createdAt: new Date().toISOString(),
      };
      gigs.set(gig._id, gig);
      return ok(res, gig, 201);
    }
    const action = path.match(/^\/api\/local-work\/requests\/([A-Za-z0-9_-]+)\/(accept|start|complete|confirm-completion|arrive)$/);
    if (req.method === 'POST' && action) {
      const gig = gigs.get(action[1]);
      if (!gig) return fail(res, 404, 'Task not found.');
      if (action[2] === 'accept') {
        if (user.role !== 'worker') return fail(res, 403, 'Only gig workers can accept tasks.');
        if (gig.status !== 'open' || gig.employerUserId === user._id) return fail(res, 409, 'This task is no longer available.');
        gig.status = 'assigned'; gig.workerUserId = user._id; gig.workerName = user.fullName;
        return ok(res, { workRequest: gig });
      }
      if (action[2] === 'confirm-completion') {
        if (gig.employerUserId !== user._id) return fail(res, 403, 'Only the customer who posted this task can confirm it.');
        if (gig.status === 'completed') return ok(res, { workRequest: gig });
        if (gig.status !== 'completion_pending') return fail(res, 409, 'The worker has not submitted completion yet.');
        gig.status = 'completed';
        gig.customerConfirmedAt = new Date().toISOString();
        gig.completedAt = gig.customerConfirmedAt;
        return ok(res, { workRequest: gig });
      }
      if (gig.workerUserId !== user._id) return fail(res, 403, 'Only the assigned worker can update this task.');
      if (action[2] === 'start') {
        if (gig.status === 'in_progress') return ok(res, { workRequest: gig });
        if (gig.status !== 'assigned') return fail(res, 409, 'The task must be accepted before it can start.');
        gig.status = 'in_progress'; gig.startedAt = new Date().toISOString();
        return ok(res, { workRequest: gig });
      }
      if (action[2] === 'complete') {
        if (gig.status === 'completion_pending') return ok(res, { workRequest: gig });
        if (gig.status !== 'in_progress') return fail(res, 409, 'Only a started task can be completed.');
        gig.status = 'completion_pending';
        gig.completionSubmittedAt = new Date().toISOString();
        return ok(res, { workRequest: gig });
      }
      if (gig.status !== 'in_progress') return fail(res, 409, 'The worker must start this task before arriving.');
      const location = await bodyOf(req);
      gig.arrivedAt = new Date().toISOString();
      return ok(res, { arrivedAt: gig.arrivedAt, arrivalLocation: location });
    }
    return fail(res, 404, `No API route for ${req.method} ${path}.`);
  } catch (error) {
    console.error('Local API mock request failed', error);
    return fail(res, 400, error instanceof Error ? error.message : 'Request failed.');
  }
});

server.listen(port, '0.0.0.0', () => {
  console.log(`Local API mock listening on port ${port}`);
  console.log(`Health: GET http://localhost:${port}/api/health`);
  console.log(`Service categories: GET http://localhost:${port}/api/catalog/service-categories`);
});
module.exports = server;
