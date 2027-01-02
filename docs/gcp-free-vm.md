# Rojgar on Google Cloud free VM (e2-micro)

Always-on bridge server while Oracle Mumbai capacity is unavailable.
Architecture on this VM:

```text
App -> Caddy load balancer (:80) -> api1 + api2 (stateless) -> worker
Database = Neon Postgres (external)   Redis = Upstash (external)
Files/backups = Cloudflare R2         Login = Firebase   Payments = Razorpay
```

VM: e2-micro (1 GB RAM), us-central1, Ubuntu 24.04, 30 GB standard disk,
allow HTTP + HTTPS. External IP is ephemeral: it can change if the VM is
stopped/started. Note the current IP from the GCP console after any restart.

## 1. Open SSH in the browser

GCP Console -> Compute Engine -> VM instances -> `rojgar-server` -> **SSH**.
A terminal opens in the browser. All commands below run there.

## 2. Clone the branch and run setup (once)

```bash
git clone -b feat/stateless-postgres https://github.com/prob-Code/Rojgar.git
cd Rojgar
bash deploy/gcp-setup.sh
```

This installs Docker + git and adds a 2 GB swap file (safety net for 1 GB RAM).
Then close the SSH window and open SSH again so Docker permission applies:

```bash
cd ~/Rojgar
docker --version
docker compose version
```

## 3. Create `.env` with real values (never commit it)

```bash
nano .env
```

Paste these variable names and fill values from your private notes
(same values as the Render backup service):

```text
DATABASE_URL=
REDIS_URL=
FIREBASE_PROJECT_ID=rojgar-dd843
FIREBASE_SERVICE_ACCOUNT_JSON=
RAZORPAY_KEY_ID=
RAZORPAY_KEY_SECRET=
RAZORPAY_WEBHOOK_SECRET=
R2_ACCOUNT_ID=
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET=rojgar-files
R2_PUBLIC_BASE_URL=
CORS_ALLOWED_ORIGINS=*
```

- `DATABASE_URL` = Neon pooled connection string (Copy snippet in Neon).
- `REDIS_URL` = Upstash **TCP** URL starting `rediss://default:` ending `:6379`.
- Save in nano: `Ctrl+O`, Enter, then `Ctrl+X`.

## 4. Start the stack

```bash
docker compose -f docker-compose.gcp.yml up -d --build
docker compose -f docker-compose.gcp.yml ps
```

First build on e2-micro can take several minutes. Memory limits are set for
1 GB total: api1/api2 256 MB each, worker 192 MB, Caddy 64 MB.

## 5. Check it works

```bash
curl http://localhost/api/health/ready
```

Expected: `{"success":true,"data":{"status":"ready","redis":true}}`

From your phone/laptop browser (replace with the VM external IP):

```text
http://<VM_EXTERNAL_IP>/api/health/ready
```

## 6. Logs and restart

```bash
docker compose -f docker-compose.gcp.yml logs -f api1 api2 worker caddy
docker compose -f docker-compose.gcp.yml restart
docker compose -f docker-compose.gcp.yml down        # stop everything
free -h                                              # RAM + swap check
```

## 7. Update code later

```bash
cd ~/Rojgar
git pull
docker compose -f docker-compose.gcp.yml up -d --build
```

## 8. Point the app at this server

In the app root `.env` on your laptop (not backend, not Render):

```text
EXPO_PUBLIC_API_URL=http://<VM_EXTERNAL_IP>/api
```

Then `npx expo start -c`. Note: plain HTTP by IP is for testing. For a real
HTTPS address use the free DuckDNS subdomain flow in
`docs/gcp-https-duckdns.md` (reserve static IP, set `API_DOMAIN` in `.env`,
Caddy automatic HTTPS), and move to the Oracle Mumbai VM when capacity
opens, where Postgres primary + read replica run locally.
