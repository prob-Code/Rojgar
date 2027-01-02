# Rojgar Satthii — FINAL Backend Architecture

**Locked:** 2 January 2027
**Card status:** OJAS added their HDFC Mastercard debit card to Oracle. No credit card.
**Code:** branch `feat/stateless-postgres`, commit `ab07027`, in Muse's local copy. Not pushed/deployed yet.
**Budget rule:** Free only. No paid plan, no upgrade, without OJAS explicitly saying yes.

---

## 1. Final diagram

```text
                         Rojgar mobile app (users)
                                    │
                              Cloudflare Free
                       DNS · HTTPS · WAF · CDN cache
                                    │
                    ┌───────────────────────────────────┐
                    │   Oracle Always Free VM           │
                    │   2 OCPU · 12 GB RAM · Docker     │
                    │                                   │
                    │   Caddy = LOAD BALANCER           │
                    │      ┌────────┴────────┐          │
                    │   Server 1          Server 2      │
                    │   API copy          API copy      │
                    │      └────────┬────────┘          │
                    │        ┌──────┼──────────┐        │
                    │        ▼      ▼          ▼        │
                    │     Redis   Worker   Postgres     │
                    │     cache   jobs     PRIMARY      │
                    │                      │  ▲         │
                    │              replication│         │
                    │                      ▼  │ reads   │
                    │                 Read Replica      │
                    └───────────────────────────────────┘
                                    │
              ┌─────────────────────┼─────────────────────┐
              ▼                     ▼                     ▼
       Firebase Auth/FCM        Razorpay           Cloudflare R2
       login + push             payments           files + backups
```

Your original drawing is preserved: load balancer → Server 1/Server 2 →
writes to one database → database copies for reads. Added around it:
Cloudflare, Redis, worker, file storage, auth, payments, backups, monitoring.

## 2. Locked decisions

1. **One Oracle Always Free VM** runs everything at launch in Docker.
2. **Caddy is the load balancer.** It is a file in the code
   (`deploy/Caddyfile` + `docker-compose.yml`), started by one Docker command.
   It is not created on any website.
3. **Two stateless API copies** (Server 1, Server 2). Any copy can handle any
   user. Add Server 3/4 later behind the same load balancer.
4. **Postgres PRIMARY takes all writes** and critical reads (login profile,
   gig detail, payments). Exactly one worker can accept a gig.
5. **Read replica takes heavy list reads** (gig feed, catalog, my gigs,
   notifications) with automatic fallback to primary. Replica reads can be
   a moment stale; money never reads from replica.
6. **Redis is disposable only**: cache, rate limits, live worker location.
7. **One background worker** runs notifications, payout records, payment
   reconciliation, gig expiry from the Postgres outbox queue.
8. **Files never in database/disk**: Cloudflare R2 signed uploads.
9. **Firebase Auth only for login, FCM for push. Razorpay for payments.**
10. **Daily encrypted backup outside the VM** (R2). A replica is not a backup.

## 3. Every box: service, where created, where it runs, copies

| Box | Service | Where created | Where it runs | Copies |
|---|---|---|---|---|
| Front gate | Cloudflare Free | cloudflare.com dashboard (OJAS) | Cloudflare edge | Global |
| Load balancer | Caddy | Code files already written | Docker on Oracle VM | 1 |
| Server 1 / Server 2 | Node.js API (our code) | Code already written | Docker on Oracle VM | 2 |
| Primary database | PostgreSQL 16 | Docker Compose file | Docker on Oracle VM | 1 writer |
| Read replica | PostgreSQL 16 replica | `docker compose --profile replicas` | Docker on Oracle VM now; separate machine later | 1 now, 2+ later |
| Cache/limits/location | Redis 7 | Docker Compose file | Docker on Oracle VM | 1 |
| Background worker | Node.js worker (our code) | Code already written | Docker on Oracle VM | 1 |
| Files/backups | Cloudflare R2 | Cloudflare dashboard (OJAS) | Cloudflare | 10 GB free |
| Login | Firebase Auth | Firebase console (exists) | Google | — |
| Push | Firebase Cloud Messaging | Firebase console (exists) | Google | — |
| Payments | Razorpay | Razorpay dashboard (exists) | Razorpay | — |
| Errors | Sentry Free | sentry.io (OJAS) | Sentry cloud | — |
| Code | GitHub prob-Code/Rojgar | Exists | GitHub | — |

Database answer, final: **PostgreSQL self-hosted on Oracle** — not Supabase,
not Cloudflare. Supabase/Neon remain later managed options; Cloudflare does
DNS/HTTPS/WAF/CDN and R2 files only.

## 4. Oracle VM to create (exact spec)

In Oracle console → Compute → Instances → Create instance:

- Name: `rojgar-server`
- Image: **Ubuntu 24.04** (ARM/aarch64)
- Shape: **VM.Standard.A1.Flex** — **2 OCPU, 12 GB RAM** (Always Free size)
- Boot volume: 50 GB (within 200 GB Always Free total)
- Networking: public IPv4, create new VCN/subnet if asked
- SSH keys: generate/download private key, keep it safe, never share it
- Home region: the region chosen at signup (Hyderabad or Mumbai). Free
  compute only works in home region.

Then open ports in **two** places:
1. Oracle console → VCN → Security List → ingress rules: TCP 80, TCP 443
   from 0.0.0.0/0. (SSH 22 already there.)
2. On the VM, `deploy/oracle-setup.sh` opens the OS firewall.

If "Out of host capacity" appears: retry later or at different hours.
Do not upgrade to paid to fix it.

## 5. Deploy commands (on the VM, after code is there)

```bash
bash deploy/oracle-setup.sh        # installs Docker, opens 80/443
cp .env.example .env               # fill secrets: DB password, Firebase,
                                   # Razorpay, R2 keys, API_DOMAIN
docker compose up -d --build       # LB + Server1 + Server2 + worker
                                   # + Postgres primary + Redis
docker compose --profile replicas up -d   # optional read replica
curl http://localhost/api/health/ready
```

Set `DATABASE_READ_URL=postgres://rojgar:PASSWORD@postgres-replica:5432/rojgar`
in `.env` when the replica runs, then restart API copies.

## 6. Request flow examples

**Worker opens gig feed:** App → Cloudflare → Caddy → Server 1 or 2 →
Redis cache → read replica → response. Primary untouched.

**Worker accepts gig:** App → Caddy → any server → PRIMARY transaction
`UPDATE ... WHERE status='open'` → exactly one winner, other gets 409 →
replica copies the change → feed updates.

**Customer pays:** App → server reads amount from PRIMARY gig row →
Razorpay order (idempotency key) → verify signature + Razorpay fetch →
PRIMARY ledger entry → worker queues payout + push notification.
Duplicate webhook = no-op.

## 7. Scale path (same architecture, bigger boxes)

| Stage | Change | Cost |
|---|---|---|
| Launch, ~10k daily users | This document: 1 Oracle free VM, all Docker | ₹0 |
| Growth, ~100k daily users | API copies on 2+ servers, managed Postgres + replica on separate machines, managed Redis, Cloudflare Load Balancing | Paid, from revenue |
| Large, ~1M daily users | Autoscaling API fleet, strong primary + 2+ replicas, PgBouncer, cache-first feed, worker fleet, CDN media | Paid infrastructure |
| Writes become bottleneck | Bigger primary → partition old data → shard only if proven | Later decision |

Read replicas scale reads only. Writes always go to one primary.

## 8. Failure rules

- Server 1 or 2 crashes → Caddy sends everyone to the other.
- Replica crashes/lags → reads fall back to primary automatically.
- Redis crashes → cache/location degrade; gigs/payments keep working.
- Worker crashes → jobs wait in Postgres; restart resumes, no duplicates.
- VM dies → restore from R2 backup on a new VM. This is the free-tier
  single point of failure; backups are compulsory, restore must be tested.
- Never click Oracle "Upgrade" / Pay As You Go without deciding first:
  Always Free stays ₹0 only while we stay inside free shapes.

## 9. Remaining steps, in order

1. OJAS: create the Oracle VM (spec above), send Muse the public IP
   (never the SSH private key or card details).
2. OJAS: install Muse GitHub App on Rojgar (Contents read/write) so the
   branch can be pushed and verified in the repo.
3. Cloudflare: add domain (or start on VM IP + Caddy HTTPS later),
   create R2 bucket + keys for files/backups.
4. Deploy Docker stack, set secrets, health check.
5. Test: login, gig create/accept race, Razorpay test payment + webhook,
   push notification, backup + restore.
6. Load test 100/300/1,000 req/s. Fix, then Play Store build.
7. Decide: worker payout provider (Route/RazorpayX/manual), job listings
   in first launch or hidden.

## 10. One-line summary

**Cloudflare → Caddy load balancer → 2 stateless servers → Postgres primary
for writes + replica for reads, with Redis, worker, R2, Firebase, Razorpay —
all free on one Oracle VM at launch, same design scaled up later.**
