'use strict';

const isProduction = process.env.NODE_ENV === 'production';

function requiredInProduction(name) {
  const value = process.env[name]?.trim();
  if (isProduction && !value) {
    throw new Error(`${name} is required in production. Refusing to start with in-memory state.`);
  }
  return value || '';
}

const authMode = process.env.AUTH_MODE || 'firebase';
if (isProduction && authMode === 'dev') {
  throw new Error('AUTH_MODE=dev is forbidden in production.');
}

module.exports = {
  isProduction,
  port: Number(process.env.PORT || 3001),
  databaseUrl: requiredInProduction('DATABASE_URL')
    || 'postgres://rojgar:rojgar@localhost:5432/rojgar',
  dbPoolMax: Number(process.env.DB_POOL_MAX || 5),
  // Optional comma-separated read replica URLs. Writes always use DATABASE_URL.
  databaseReadUrls: (process.env.DATABASE_READ_URL || '').split(',').map((u) => u.trim()).filter(Boolean),
  redisUrl: process.env.REDIS_URL?.trim() || '',
  authMode,
  firebaseProjectId: process.env.FIREBASE_PROJECT_ID?.trim() || '',
  firebaseServiceAccountJson: process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim() || '',
  razorpayKeyId: process.env.RAZORPAY_KEY_ID?.trim() || '',
  razorpayKeySecret: process.env.RAZORPAY_KEY_SECRET?.trim() || '',
  razorpayWebhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET?.trim() || '',
  razorpayApiBase: (process.env.RAZORPAY_API_BASE || 'https://api.razorpay.com/v1').replace(/\/+$/, ''),
  corsOrigin: process.env.CORS_ALLOWED_ORIGINS?.trim() || '*',
  r2: {
    accountId: process.env.R2_ACCOUNT_ID?.trim() || '',
    accessKeyId: process.env.R2_ACCESS_KEY_ID?.trim() || '',
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY?.trim() || '',
    bucket: process.env.R2_BUCKET?.trim() || '',
    publicBaseUrl: (process.env.R2_PUBLIC_BASE_URL || '').replace(/\/+$/, ''),
  },
  logLevel: process.env.LOG_LEVEL || 'info',
};
