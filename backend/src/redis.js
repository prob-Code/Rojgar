'use strict';

// Redis holds only disposable state: rate limits, cache, live location.
// Losing Redis must never lose a user, gig, or payment, so every helper
// degrades to a no-op (with a warning) instead of failing the request.

const config = require('./config');

let client = null;
let warned = false;

function warnOnce(message) {
  if (!warned) {
    console.warn(`Redis unavailable, degrading gracefully: ${message}`);
    warned = true;
  }
}

async function getClient() {
  if (!config.redisUrl) return null;
  if (client?.isReady) return client;
  try {
    if (!client) {
      const { createClient } = require('redis');
      client = createClient({ url: config.redisUrl, socket: { connectTimeout: 3000 } });
      client.on('error', (error) => warnOnce(error.message));
    }
    if (!client.isOpen) await client.connect();
    return client;
  } catch (error) {
    warnOnce(error.message);
    return null;
  }
}

async function cacheGet(key) {
  const redis = await getClient();
  if (!redis) return null;
  try { return await redis.get(key); } catch { return null; }
}

async function cacheSet(key, value, ttlSeconds) {
  const redis = await getClient();
  if (!redis) return false;
  try { await redis.set(key, value, { EX: ttlSeconds }); return true; } catch { return false; }
}

// Returns true when the request is allowed.
async function rateLimit(key, limit, windowSeconds) {
  const redis = await getClient();
  if (!redis) return true;
  try {
    const count = await redis.incr(key);
    if (count === 1) await redis.expire(key, windowSeconds);
    return count <= limit;
  } catch {
    return true;
  }
}

async function ping() {
  const redis = await getClient();
  if (!redis) return false;
  try { return (await redis.ping()) === 'PONG'; } catch { return false; }
}

async function close() {
  if (client?.isOpen) await client.quit().catch(() => {});
  client = null;
}

module.exports = { getClient, cacheGet, cacheSet, rateLimit, ping, close };
