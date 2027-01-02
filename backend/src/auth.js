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

function getFirebaseAuth() {
  if (firebaseAuth) return firebaseAuth;
  const { applicationDefault, cert, getApps, initializeApp } = require('firebase-admin/app');
  const { getAuth } = require('firebase-admin/auth');
  if (getApps().length === 0) {
    let credential = applicationDefault();
    if (config.firebaseServiceAccountJson) {
      const serviceAccount = JSON.parse(config.firebaseServiceAccountJson);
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
  if (!token) throw new AuthError(401, 'Sign in to continue.');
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
    throw new AuthError(401, 'Your session is invalid or expired. Sign in again.');
  }
}

module.exports = { verifyToken, getFirebaseAuth, getFirebaseMessaging, AuthError };
