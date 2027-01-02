'use strict';

// Cloudflare R2 signed upload URLs (S3-compatible SigV4).
// The phone uploads directly to R2; API copies never store files.

const { createHmac, createHash } = require('node:crypto');
const config = require('./config');

function hmac(key, data) {
  return createHmac('sha256', key).update(data).digest();
}

function presignPutUrl(storageKey, contentType, expiresSeconds = 900) {
  const { accountId, accessKeyId, secretAccessKey, bucket } = config.r2;
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) {
    const error = new Error('Object storage (Cloudflare R2) is not configured on the server.');
    error.status = 503;
    throw error;
  }
  const host = `${accountId}.r2.cloudflarestorage.com`;
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const region = 'auto';
  const scope = `${dateStamp}/${region}/s3/aws4_request`;
  const canonicalUri = `/${bucket}/${storageKey.split('/').map(encodeURIComponent).join('/')}`;
  const params = new URLSearchParams({
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${accessKeyId}/${scope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(expiresSeconds),
    'X-Amz-SignedHeaders': 'content-type;host',
  });
  const canonicalRequest = [
    'PUT', canonicalUri, params.toString(),
    `content-type:${contentType}\nhost:${host}\n`,
    'content-type;host', 'UNSIGNED-PAYLOAD',
  ].join('\n');
  const canonicalHash = createHash('sha256').update(canonicalRequest).digest('hex');
  const finalStringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, canonicalHash].join('\n');
  const kDate = hmac(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, 's3');
  const kSigning = hmac(kService, 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(finalStringToSign).digest('hex');
  params.set('X-Amz-Signature', signature);
  return `https://${host}${canonicalUri}?${params.toString()}`;
}

module.exports = { presignPutUrl };
