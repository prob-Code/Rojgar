# Rojgar Satthii — Backend Architecture (Load Balancer + Servers + Primary/Replica Databases)

**Version:** 2.0 · 1 January 2027
**Based on:** OJAS's diagram — millions of users → load balancer → Server 1 / Server 2 → writes to one database, reads from database copies.
**Status:** Core already built in local branch `feat/stateless-postgres`. Read-replica support added in this update. Not pushed/deployed yet.

---

## 1. Your diagram, corrected and completed

Your diagram is the right idea. It is called **primary–replica (master–slave) database replication**:

- Both servers **write** to one **primary** database.
- The primary copies every change to **read replicas** (the bottom databases in your drawing).
- Servers **read** heavy lists (gig feed, catalog) from replicas.
- This works because in a marketplace, reads are many more than writes.

What your diagram was missing, and I have added:

1. **Cloudflare** in front (domain, HTTPS, security, CDN cache).
2. **Redis cache** before the database (most feed reads should not reach Postgres at all).
3. **Connection pooling (PgBouncer / app pools)** between servers and databases.
4. **Background worker + outbox queue** (notifications, payouts, reconciliation).
5. **Object storage** for photos/documents (never in the database, never on server disk).
6. **Auth service** (Firebase Auth) and **payments** (Razorpay).
7. **Monitoring, backups, and failover** rules.
8. A rule for **which reads must still go to the primary** (money and read-your-own-write).

### Final architecture

```text
                         Millions of users (mobile app)
                                    │
                              Cloudflare
                    DNS · HTTPS · WAF · CDN · Rate limits
                                    │
                            Load Balancer
                     Caddy now → Cloudflare LB / cloud LB later
                          ┌─────────┴─────────┐
                      Server 1            Server 2        (add Server 3, 4... anytime)
                      API copy            API copy        Stateless Node.js
                          └─────────┬─────────┘
                                    │
              ┌─────────────────────┼──────────────────────┐
              ▼                     ▼                      ▼
           Redis               PgBouncer /            Background Worker
        cache · limits       connection pools        push · payout · reconcile
        live location              │
                          ┌────────┴─────────────────────────────┐
                          │ WRITE + critical reads               │ READ (lists/feed)
                          ▼                                      ▼
                   Postgres PRIMARY ──replication──► Postgres Read Replica 1
                   (source of truth)                  Postgres Read Replica 2
                          │
                          ▼
                   Encrypted backups → Cloudflare R2

        Firebase Auth = login        FCM = push notifications
        Razorpay = payments          Cloudflare R2 = photos/documents/backups
        Sentry = error tracking      GitHub = code
```

### Mermaid version

```mermaid
flowchart TB
    Users[Millions of users<br/>Mobile app] --> CF[Cloudflare<br/>DNS HTTPS WAF CDN]
    CF --> LB[Load Balancer<br/>Caddy / Cloudflare LB]
    LB --> S1[Server 1<br/>Stateless API]
    LB --> S2[Server 2<br/>Stateless API]
    S1 --> Redis[(Redis<br/>Cache Limits Location)]
    S2 --> Redis
    S1 --> Pool[PgBouncer / App Pools]
    S2 --> Pool
    Pool -->|Writes + critical reads| Primary[(Postgres Primary)]
    Pool -->|Feed and list reads| R1[(Read Replica 1)]
    Pool -->|Feed and list reads| R2[(Read Replica 2)]
    Primary -->|Streaming replication| R1
    Primary -->|Streaming replication| R2
    Worker[Background Worker<br/>Outbox queue] --> Primary
    Primary --> Backup[Encrypted backups<br/>Cloudflare R2]
```

---

## 2. Which service for which job (exact answer)

**Short answer to "Supabase or Cloudflare for database?": Neither for launch.**
Cloudflare is not a Postgres database provider for us. Supabase is a managed Postgres, but its free tier is too small and its read replicas are paid. For free launch we run **PostgreSQL ourselves in Docker on the Oracle free VM**. When revenue starts, we move the same Postgres to a managed provider — then Supabase or Neon becomes the database service, with no code rewrite.

| Job | Use now (free launch) | Use at scale (paid, later) | Why |
|---|---|---|---|
| Domain, DNS, HTTPS, WAF, CDN | **Cloudflare Free** | Cloudflare Pro | Front gate + security + cache. Not a database. |
| Load balancer | **Caddy** in Docker on Oracle VM (already coded) | **Cloudflare Load Balancing** ($5/month for 2 origins) or cloud LB | Caddy is free and already in `docker-compose.yml`. Cloudflare LB is a paid add-on, not free. |
| Servers (API copies) | **Oracle Cloud Always Free VM** (2 OCPU / 12 GB), Docker containers api1 + api2 | 2+ separate VMs/containers in different zones, autoscaling | Stateless copies; add more behind the LB. Oracle needs card verification. |
| **Primary database** | **PostgreSQL 16 in Docker** on Oracle VM | **Managed Postgres**: Neon Launch/Scale or Supabase Pro or AWS RDS / Google Cloud SQL | One writer = simple, correct money/gig transactions. |
| **Read replica databases** | Optional Docker replica on same VM (`--profile replicas`, already coded) | Managed read replicas (Neon/Supabase/RDS) on separate machines | Feed/list reads scale without touching the primary. |
| Connection pooling | App pools (5 per API copy) | **PgBouncer** / provider pooler | Thousands of users must not open thousands of DB connections. |
| Cache, rate limits, live location | **Redis in Docker** on Oracle VM | Managed Redis (Upstash paid / Redis Cloud / ElastiCache) | Disposable state only. Upstash free (500k commands/month) is too small for production. |
| Queue / background jobs | **Postgres outbox + worker container** (already coded) | Same, more workers; later SQS/Cloud Tasks if needed | No extra service to pay for; jobs cannot be lost. |
| Photos, documents, backups | **Cloudflare R2** (10 GB free, free egress) | R2 paid usage | Files never go in Postgres or on server disk. |
| Login | **Firebase Auth** | Firebase Auth (Blaze if quotas hit) | Already integrated; backend only verifies tokens. |
| Push notifications | **Firebase Cloud Messaging** | Same | Free and standard on Android. |
| Payments | **Razorpay** | Razorpay + Route/RazorpayX for worker payouts (decision pending) | Already integrated; webhook + reconciliation built. |
| Error tracking / uptime | **Sentry Free** | Sentry Team | Know about crashes before users complain. |
| Code + CI | **GitHub** | GitHub Actions paid minutes if needed | Existing repo. |
| Search (later, only if needed) | Postgres indexes + city/category filters | PostGIS / OpenSearch | Do not add until measured. |

### Supabase vs Neon vs self-hosted Postgres

| Option | Free limit / catch | Read replicas | Verdict for Rojgar |
|---|---|---|---|
| **Self-hosted Postgres on Oracle (chosen now)** | Free, no compute cap; we manage backups/updates; one VM = single point of failure | Docker replica profile included; real benefit only on separate machines | Best free launch. |
| Supabase Free | 500 MB DB, pauses after ~1 week low activity, no automatic backups | Paid: replica runs same compute size as primary, disk 1.25×, not covered by spend cap. Example: Pro + Small + 1 replica ≈ $46.25/month | Good managed option later; not free production now. |
| Neon Free | 1 GB storage, 100 CU-hours/month, scales to zero after 5 idle minutes | Up to 3 read replicas on Free, but they consume the same CU-hours | Great for dev/staging; production compute cap is the risk. Paid Launch is usage-based with no monthly minimum. |
| Cloudflare D1 | SQLite, not Postgres | Different model | **Not used.** Our data/transactions are Postgres-shaped. Cloudflare = edge + R2 files only. |

---

## 3. Read/write routing rules (important)

Replicas copy the primary with a small delay (**replication lag**, usually milliseconds, sometimes seconds). So not every read can use a replica.

| Operation | Goes to | Reason |
|---|---|---|
| Create/accept/start/complete/confirm gig | Primary (write) | Exactly one worker must win; transaction. |
| Payment create/verify/webhook, payout, ledger | Primary | Money correctness. |
| Login profile load, gig detail after action | Primary | Read-your-own-write: user must see their change immediately. |
| Gig feed, catalog, my-gigs lists, notifications list | **Read replica** (fallback to primary) | Heavy reads; tiny lag is acceptable. |
| Worker live location, rate limits, hot cache | Redis | Disposable, expires in seconds/minutes. |
| Photos/documents | Cloudflare R2 | Files are not database rows. |

This routing is now implemented: set `DATABASE_READ_URL` (comma-separated for multiple replicas) and feed/catalog/list reads use replicas round-robin with automatic fallback to the primary. Without it, everything uses the primary, exactly as before.

---

## 4. How many users can each stage handle?

"Millions of users" must be split into registered users, daily active users (DAU), and users online at the same second. They need very different machines.

Assumption: ~50 API calls per daily user.

| Stage | Users | Load estimate | Setup | Cost |
|---|---|---|---|---|
| Launch | 10,000 DAU | ~500k calls/day, ~6 req/s avg, ~60 req/s peak | 1 Oracle free VM: Caddy + 2 API + worker + Postgres + Redis, backups to R2 | ₹0 (card verification for Oracle) |
| Growth | 100,000 DAU | ~5M calls/day, ~60 req/s avg, ~600 req/s peak | API copies on 2+ servers, managed Postgres + 1 read replica, managed Redis, Cloudflare LB | Paid; roughly tens of USD/month, measure first |
| Large | 1,000,000 DAU | ~50M calls/day, ~600 req/s avg, several thousand req/s peak | Autoscaling API fleet, strong primary + 2+ replicas, Redis cluster/cache-first feed, PgBouncer, CDN for media, separate worker fleet | Paid infrastructure; revenue must fund it. No free tier does this. |
| Extreme | 1M concurrent | ~100k req/s if polling every 10s | Multi-region, sharding/partitioning, dedicated search/realtime | Only design when data proves it. Push + cache, never polling. |

Key point: **read replicas help reads, not writes.** If writes become the bottleneck (millions of gigs/payments per day), the next steps are a stronger primary, partitioning old data, and only much later sharding. Do not shard early.

---

## 5. Failure handling

| Failure | What happens |
|---|---|
| Server 1 crashes | Load balancer health check removes it; Server 2 serves everyone. |
| Read replica crashes/lags | Reads fall back to primary automatically. |
| Redis crashes | Cache/location/rate-limit degrade; gigs and payments keep working. |
| Worker crashes | Jobs wait in Postgres outbox; restart resumes, no duplicates. |
| Primary database crashes | Writes stop. Restore from backup (free stage) or promote a replica (managed stage). This is why backups + tested restore are compulsory. |
| Whole Oracle VM fails (free stage) | Downtime until restore on a new VM. Two containers on one VM do not survive VM failure. |
| Duplicate payment webhook | Unique event constraint makes it a no-op. |
| Missed webhook | Worker reconciliation repairs payment state. |

---

## 6. What is already built vs what remains

Already built in local branch `feat/stateless-postgres`:

- Stateless API copies behind Caddy load balancer (Docker Compose).
- Postgres primary schema/migrations, atomic gig acceptance, paginated feed.
- Read-replica routing in code (`DATABASE_READ_URL`) + Docker replica profile.
- Redis rate limits/cache/location.
- Worker + outbox, Razorpay idempotency/webhook/ledger/payout records.
- R2 signed uploads, backup script, Oracle setup script.
- Two-copy proof test passed; TypeScript clean; app tests 2/2.

Remaining before public launch:

1. Push branch to GitHub (needs Muse GitHub App installed on Rojgar with write access).
2. Create Oracle VM (card verification decision) + Cloudflare domain/R2.
3. Deploy with Docker Compose, set secrets, Razorpay test-mode webhook test.
4. Test backup restore. Load test at 100/300/1,000 req/s.
5. Decide worker payout provider and job-listings launch scope.
6. Play Store build, privacy policy, account deletion, data-safety forms.

## 7. Simple summary

Your drawing is correct: **load balancer → many stateless servers → one primary database for writes → replica databases for reads.**

We only added the parts a real marketplace cannot skip: Cloudflare at the front, Redis cache, connection pooling, background worker, file storage, auth, payments, monitoring, and backups.

For now, everything runs free on one Oracle VM with Docker. The same design grows to millions of users by moving each box to its own managed service — no rewrite.
