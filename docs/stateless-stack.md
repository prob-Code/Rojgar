# Rojgar Satthii — stateless stack (feat/stateless-postgres)

## Exact services

| Job | Service |
|---|---|
| DNS, HTTPS, WAF, CDN | Cloudflare Free |
| Server (API x2, worker, load balancer, Postgres, Redis) | Oracle Cloud Always Free VM, Docker, Caddy |
| Database (source of truth) | PostgreSQL in Docker on the VM |
| Cache / rate limits / live location | Redis in Docker on the VM |
| Photos, documents, DB backups | Cloudflare R2 |
| Login + push | Firebase Auth + FCM |
| Payments | Razorpay |
| Code | GitHub |
| Error tracking | Sentry Free (add DSN when account is ready) |

Cloudflare is not the database. Neon/Supabase/Upstash free tiers are for
development only; their caps are too small for 10,000 daily users in
production.

## Architecture

```text
Mobile app -> Cloudflare -> Caddy load balancer -> API copy 1
                                                -> API copy 2
API copies + worker -> Postgres (truth) / Redis (disposable) / R2 (files)
Firebase Auth = login, FCM = push, Razorpay = payments
```

Any API copy can handle any request. No sessions, gigs, payments, or files
live inside an API copy.

## Run locally (Docker)

```bash
cp .env.example .env        # fill POSTGRES_PASSWORD at minimum
docker compose up -d --build
curl http://localhost/api/health/ready
```

For local app testing without Firebase, run the backend directly:

```bash
cd backend && npm install
AUTH_MODE=dev DATABASE_URL=postgres://rojgar:rojgar@localhost:5432/rojgar npm start
# dev token format: dev:<uid>:<email>:<name>   (forbidden in production)
```

## Backend tests (two-copy proof)

```bash
cd backend
TEST_DATABASE_URL=postgres://rojgar:rojgar@localhost:5432/rojgar_test \
REDIS_URL=redis://localhost:6379 npm test
```

The test starts two API copies and proves: cross-copy profile/gig visibility,
exactly one winner in the accept race, idempotent payment order, verified
payment, duplicate webhook no-op, restart with no data loss, worker outbox
notifications.

## Deploy on Oracle Always Free

1. Create the VM: Ampere A1 `VM.Standard.A1.Flex`, 2 OCPU / 12 GB, Ubuntu,
   home region Hyderabad or Mumbai (permanent choice). Card verification is
   required by Oracle even for Always Free.
2. Open ports 80/443 in the Oracle security list.
3. Clone this branch, run `bash deploy/oracle-setup.sh`, log out/in.
4. `cp .env.example .env`, fill secrets, set `API_DOMAIN`.
5. Point the domain's DNS A record at the VM in Cloudflare (proxied).
6. `docker compose up -d --build`
7. `curl https://$API_DOMAIN/api/health/ready`
8. Configure the Razorpay webhook to `https://$API_DOMAIN/api/payments/webhook`
   (test mode first).
9. Set up daily backups: configure rclone for R2, add `BACKUP_PASSPHRASE`
   to `.env`, cron `deploy/backup.sh`, and test a restore.

## Honest limits

- Two API containers on one VM survive a container crash, not VM failure.
  External backups are compulsory; move to separate hosts + managed
  Postgres/Redis when revenue starts. No code rewrite is needed.
- Worker payout provider (Razorpay Route vs RazorpayX vs manual) is still an
  open decision. Payout records are created in Postgres as `pending` and are
  never lost; automated transfer starts once the provider is chosen.
- Job listings / applications / AI assistant endpoints are not part of this
  stateless core. Hide or implement them before public launch.
- Firebase Realtime Database gig data is not migrated by this branch. If it
  holds real users/payments, export and import before cutover; otherwise
  start clean in Postgres and tighten RTDB rules after the new build ships.
