# Rojgar — Free Plan Without a Credit Card

OJAS has an HDFC Mastercard **debit** card, no credit card (confirmed 2 Jan 2027).
Oracle may reject it. This is the backup plan that needs **no card at all**.
The architecture (load balancer → stateless servers → primary/replica Postgres)
does not change; only the hosting boxes change, and the same code moves later.

## Plan A — Try Oracle first (best free server)

1. HDFC app → card settings → turn ON **international transactions** and
   **online/e-commerce transactions**. Keep at least ₹500 balance.
2. Sign up at oracle.com/cloud/free on normal home/mobile internet, no VPN.
3. Country India, exact name/address as in HDFC records.
4. Home region: **India South (Hyderabad)** preferred, or India West (Mumbai).
   Permanent — cannot change later.
5. Add the HDFC Mastercard debit card for verification. Small temporary hold
   (~$1) is reversed by the bank in about 3–5 days. No charge unless you
   upgrade the account yourself.
6. If it fails: stop. Do not retry many times. Use Plan B.

## Plan B — No card anywhere (launch fallback)

| Job | Service | Free limit / catch |
|---|---|---|
| API server (1 copy) | Render Free web service | No card. Sleeps after 15 min idle, ~1 min wake. 750 hrs/month, 512 MB RAM, 5 GB bandwidth. |
| Primary database | Neon Free Postgres | No card. 1 GB storage, 100 CU-hours/month, scales to zero after 5 idle min. |
| Read replica | Neon read replica (same free allowance) | Counts toward CU-hours; use only if reads grow. |
| Redis | Upstash Free | No card. 250 MB, 500k commands/month, 10 GB bandwidth. |
| Worker | Inside API (`RUN_WORKER_IN_API=true`, already coded) | Runs only while API is awake; jobs wait safely in Postgres outbox. |
| Login / push | Firebase Auth + FCM | Free tier. |
| Payments | Razorpay | Per-transaction fee only. |
| Files/photos | Supabase Storage Free (1 GB) or Firebase Storage | Cloudflare R2 needs a payment method to activate, so skip R2 until a card exists. |
| Domain/HTTPS/WAF | Cloudflare Free (account needs no card) | Domain itself costs money if bought; Render subdomain is free meanwhile. |
| Errors | Sentry Free | 5k errors/month. |
| Keep-alive ping | cron-job.org free ping every 10 min | Reduces sleep during day; uses Render free hours. Not a real fix. |

Honest limits of Plan B: one small sleeping server, database compute cap,
Redis command cap. Good for launch/testing and early users. Not 10,000 DAU
production and not million-user scale.

## Moving up later (no rewrite)

When revenue or a credit card arrives:
Render → Oracle VM / cloud servers behind Caddy or Cloudflare LB;
Neon free → Neon paid or self-hosted Postgres with replicas;
Upstash free → Redis in Docker/managed; files → Cloudflare R2.
Only environment variables change: `DATABASE_URL`, `DATABASE_READ_URL`,
`REDIS_URL`, storage keys.
