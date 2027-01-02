'use strict';

// Stateless API entry point. Run as many copies as needed behind the load
// balancer; all state lives in Postgres/Redis/object storage.

const config = require('./src/config');
const db = require('./src/db');
const redis = require('./src/redis');
const { createServer } = require('./src/app');

async function main() {
  await db.migrate();
  const server = createServer();
  // Free no-card hosting (e.g. Render free) has no separate worker service.
  // Set RUN_WORKER_IN_API=true there to run outbox jobs in this process.
  // On the Oracle/Docker stack keep it unset: a dedicated worker container runs.
  if (process.env.RUN_WORKER_IN_API === 'true') {
    const worker = require('./src/worker');
    let tick = 0;
    const loop = async () => {
      try {
        await worker.runOnce();
        tick += 1;
        if (tick % 60 === 0) {
          await worker.reconcilePendingPayments();
          await worker.expireOldGigs();
        }
      } catch (error) {
        console.error('In-API worker error', error.message);
      }
      setTimeout(loop, 5000).unref();
    };
    loop();
    console.log('Background worker running inside API process (RUN_WORKER_IN_API=true)');
  }
  server.listen(config.port, '0.0.0.0', () => {
    console.log(`Rojgar stateless API listening on port ${config.port}`);
    console.log(`Health: GET http://localhost:${config.port}/api/health/ready`);
  });

  const shutdown = (signal) => {
    console.log(`${signal} received, shutting down gracefully`);
    server.close(async () => {
      await redis.close().catch(() => {});
      await db.closePools().catch(() => {});
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 15_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

if (require.main === module) {
  main().catch((error) => {
    console.error('API failed to start', error.message);
    process.exit(1);
  });
}

module.exports = { main };
