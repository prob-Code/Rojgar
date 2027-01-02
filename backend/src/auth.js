'use strict';

// Firebase Auth is the only login system. The app sends a Firebase ID token;
// any API copy verifies it and loads the profile from Postgres.
// AUTH_MODE=dev exists only for local tests and is forbidden in production.

const config = require('./config');

class AuthError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

let firebaseAuth = null;

// Accept the service-account JSON as pasted into hosting dashboards:
// surrounding single/double quotes, escaped newlines in private_key, and
// base64-encoded JSON are all common paste artefacts.
function parseServiceAccount(raw) {
  let text = String(raw || '').trim();
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
    text = text.slice(1, -1).trim();
  }
  if (!text.startsWith('{')) {
    try { text = Buffer.from(text, 'base64').toString('utf8').trim(); } catch { /* fall through */ }
  }
  const parsed = JSON.parse(text);
  if (typeof parsed.private_key === 'string') {
    parsed.private_key = parsed.private_key.replace(/\\n/g, '\n');
  }
  return parsed;
}

function getFirebaseAuth() {
  if (firebaseAuth) return firebaseAuth;
  const { applicationDefault, cert, getApps, initializeApp } = require('firebase-admin/app');
  const { getAuth } = require('firebase-admin/auth');
  if (getApps().length === 0) {
    let credential = applicationDefault();
    if (config.firebaseServiceAccountJson) {
      let serviceAccount;
      try {
        serviceAccount = parseServiceAccount(config.firebaseServiceAccountJson);
      } catch (error) {
        console.error('auth config error: FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON', error.message);
        throw new AuthError(500, 'Server sign-in is not configured correctly. Please try again later.');
      }
      credential = cert({
        ...serviceAccount,
        projectId: serviceAccount.project_id || config.firebaseProjectId,
      });
    }
    initializeApp({
      credential,
      projectId: config.firebaseProjectId || undefined,
    });
  }
  firebaseAuth = getAuth();
  return firebaseAuth;
}

function getFirebaseMessaging() {
  getFirebaseAuth(); // ensures the admin app is initialized
  const { getMessaging } = require('firebase-admin/messaging');
  return getMessaging();
}

async function verifyToken(token) {
  if (!token) {
    console.warn('auth failed: reason=no_token');
    throw new AuthError(401, 'Sign in to continue.');
  }
  if (config.authMode === 'dev') {
    // dev:<uid>:<email>:<name>
    const parts = token.split(':');
    if (parts[0] !== 'dev' || !parts[1]) throw new AuthError(401, 'Invalid dev token.');
    return {
      uid: parts[1],
      email: parts[2] || `${parts[1]}@dev.local`,
      name: parts.slice(3).join(':') || parts[1],
      phone: null,
    };
  }
  try {
    const decoded = await getFirebaseAuth().verifyIdToken(token);
    return {
      uid: decoded.uid,
      email: decoded.email || null,
      name: decoded.name || '',
      phone: decoded.phone_number || null,
    };
  } catch (error) {
    if (error instanceof AuthError) throw error;
    // Reason code only (e.g. auth/id-token-expired, auth/argument-error,
    // auth/project-not-found). Never log the token itself.
    console.warn(`auth failed: reason=${error.code || error.message || 'unknown'}`);
    if (String(error.code || '').startsWith('auth/') && error.code !== 'auth/id-token-expired'
        && error.code !== 'auth/id-token-revoked' && error.code !== 'auth/argument-error') {
      throw new AuthError(500, 'Server sign-in is not configured correctly. Please try again later.');
    }
    throw new AuthError(401, 'Your session is invalid or expired. Sign in again.');
  }
}

module.exports = { verifyToken, getFirebaseAuth, getFirebaseMessaging, AuthError };
