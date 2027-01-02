'use strict';

// Background worker. Claims outbox jobs with FOR UPDATE SKIP LOCKED, so a
// second worker can be added later without duplicate processing.
// API copies never run scheduled jobs.

const db = require('./db');
const config = require('./config');

async function sendPush(payload) {
  const { userId, type, title, body, data } = payload;
  await db.query(
    'INSERT INTO notifications (user_id, type, title, body, data) VALUES ($1,$2,$3,$4,$5)',
    [userId, type || 'info', title || 'Rojgar Satthii', body || '', JSON.stringify(data || {})],
  );
  if (config.authMode === 'dev' || !config.firebaseProjectId) return;
  const { rows } = await db.query('SELECT token FROM device_tokens WHERE user_id = $1', [userId]);
  if (!rows.length) return;
  const { getFirebaseMessaging } = require('./auth');
  const messaging = getFirebaseMessaging();
  const result = await messaging.sendEachForMulticast({
    tokens: rows.map((r) => r.token),
    notification: { title, body },
    data: Object.fromEntries(
      Object.entries(data || {}).map(([k, v]) => [k, String(v)]),
    ),
  });
  const stale = [];
  result.responses.forEach((response, index) => {
    const code = response.error?.code || '';
    if (code.includes('registration-token-not-registered') || code.includes('invalid-argument')) {
      stale.push(rows[index].token);
    }
  });
  if (stale.length) {
    await db.query('DELETE FROM device_tokens WHERE token = ANY($1)', [stale]);
  }
}

async function processPayout(payload) {
  // Payout provider (Razorpay Route vs RazorpayX vs manual) is an open
  // product decision. Until it is chosen, the payout record stays safely in
  // Postgres as 'pending' for manual payout; nothing is lost or duplicated.
  const { rows } = await db.query(
    `SELECT po.*, u.full_name AS worker_name FROM payouts po
     JOIN users u ON u.id = po.worker_id WHERE po.gig_id = $1`,
    [payload.gigId],
  );
  const payout = rows[0];
  if (!payout || payout.status === 'paid') return;
  console.log(
    `Payout pending manual/provider processing: gig=${payload.gigId} `
    + `worker=${payout.worker_name} amountPaise=${payout.amount_paise}`,
  );
}

async function reconcilePendingPayments() {
  if (!config.razorpayKeyId || !config.razorpayKeySecret) return 0;
  const { rows } = await db.query(
    `SELECT * FROM payments
     WHERE status = 'pending' AND razorpay_order_id IS NOT NULL
       AND created_at < now() - interval '10 minutes'
     ORDER BY created_at LIMIT 20`,
  );
  if (!rows.length) return 0;
  const { razorpayRequest, markPaymentPaid } = require('./app');
  let repaired = 0;
  for (const payment of rows) {
    try {
      const remote = await razorpayRequest(`/orders/${payment.razorpay_order_id}/payments`);
      const captured = (remote.items || []).find(
        (item) => item.status === 'captured' && Number(item.amount) === Number(payment.amount_paise),
      );
      if (captured) {
        await db.tx((client) => markPaymentPaid(client, payment, captured.id));
        repaired += 1;
      }
    } catch (error) {
      console.error('Payment reconciliation failed', { paymentId: payment.id, error: error.message });
    }
  }
  return repaired;
}

async function expireOldGigs() {
  const { rowCount } = await db.query(
    `UPDATE gigs SET status = 'expired', updated_at = now()
     WHERE status = 'open' AND expires_at IS NOT NULL AND expires_at < now()`,
  );
  return rowCount;
}

const handlers = {
  send_push: sendPush,
  payout_process: processPayout,
};

async function runOnce() {
  const jobs = await db.tx(async (client) => {
    const { rows } = await client.query(
      `SELECT * FROM outbox_events
       WHERE status = 'pending' AND available_at <= now()
       ORDER BY created_at LIMIT 20
       FOR UPDATE SKIP LOCKED`,
    );
    if (rows.length) {
      await client.query(
        `UPDATE outbox_events SET status = 'processing', locked_at = now(), attempts = attempts + 1
         WHERE id = ANY($1)`,
        [rows.map((r) => r.id)],
      );
    }
    return rows;
  });

  let done = 0;
  for (const job of jobs) {
    try {
      const handler = handlers[job.type];
      if (!handler) throw new Error(`Unknown outbox job type: ${job.type}`);
      await handler(job.payload || {});
      await db.query(
        `UPDATE outbox_events SET status = 'done', processed_at = now(), last_error = NULL WHERE id = $1`,
        [job.id],
      );
      done += 1;
    } catch (error) {
      const failed = job.attempts + 1 >= 5;
      const backoffSeconds = Math.min(300, 2 ** (job.attempts + 1) * 5);
      await db.query(
        `UPDATE outbox_events SET status = $1, last_error = $2,
           available_at = now() + ($3 || ' seconds')::interval
         WHERE id = $4`,
        [failed ? 'failed' : 'pending', String(error.message).slice(0, 500), backoffSeconds, job.id],
      );
      console.error('Outbox job failed', { id: job.id, type: job.type, error: error.message });
    }
  }
  return done;
}

async function main() {
  await db.migrate();
  console.log('Rojgar worker started');
  let tick = 0;
  for (;;) {
    try {
      await runOnce();
      tick += 1;
      if (tick % 60 === 0) { // roughly every 5 minutes at a 5s poll
        await reconcilePendingPayments();
        await expireOldGigs();
      }
    } catch (error) {
      console.error('Worker loop error', error.message);
    }
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error('Worker failed to start', error);
    process.exit(1);
  });
}

module.exports = { runOnce, reconcilePendingPayments, expireOldGigs, main };
