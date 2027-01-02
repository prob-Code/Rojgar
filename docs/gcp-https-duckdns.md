# HTTPS for the GCP free VM with DuckDNS (free subdomain)

Goal: `https://<sub>.duckdns.org/api` instead of plain HTTP by IP, so the
app and Razorpay webhooks get a real HTTPS address. Cost: ₹0. DuckDNS gives
a free subdomain; Caddy gets a free Let's Encrypt certificate automatically.

Current state before this: Caddy load balancer on the GCP e2-micro VM serves
plain HTTP at `http://<VM_EXTERNAL_IP>/api/health/ready`, with api1 + api2 +
worker behind it, Neon Postgres and Upstash Redis external.

Do the steps in order. The domain must point at the VM **before** Caddy first
starts with `API_DOMAIN` set, or certificate issue fails and retries.

## 1. Reserve the VM IP so it never changes (GCP console)

The VM external IP is ephemeral: it can change if the VM stops/starts, which
would break the DuckDNS record and the HTTPS certificate.

1. Google Cloud Console -> **VPC network -> IP addresses**.
2. Find the row for `rojgar-server` (type Ephemeral, in use by the VM).
3. Click the **⋮** menu on that row -> **Promote to static IP address**.
4. Name it e.g. `rojgar-ip`, confirm **Reserve**.

Note: a static IP attached to a running VM in a free-tier region is free;
Google charges for a reserved static IP only while it is **not** attached to
a running instance. Do not stop the VM for long periods with the IP reserved,
and release the IP if you ever delete the VM.

Write down the static IP. It is the same number the VM already has.

## 2. Create the DuckDNS subdomain

1. Go to **https://www.duckdns.org** and sign in with **GitHub** or
   **Google** (same account you use for the project; no card, no password
   to invent).
2. In **domains**, type the subdomain you want, e.g. `rojgar-satthii`,
   and click **add domain**. Pick something you will keep; the app will
   ship with this address until a paid domain replaces it.
3. On the new domain row, set **current ip** to the static IP from step 1
   and click **update ip**. Leave IPv6 empty.
4. Wait 1-2 minutes, then check from your laptop:

   ```bash
   nslookup <sub>.duckdns.org
   ```

   It must return the static IP. Do not continue until it does.

## 3. Set API_DOMAIN on the VM, then pull and restart

Open SSH from the GCP console (Compute Engine -> VM instances ->
`rojgar-server` -> **SSH**), then:

```bash
cd ~/Rojgar/Rojgar   # folder that contains docker-compose.gcp.yml
nano .env
```

Add this line (your real subdomain, no `https://`, no trailing slash):

```text
API_DOMAIN=<sub>.duckdns.org
```

Save: `Ctrl+O`, Enter, `Ctrl+X`. Then update code and restart:

```bash
git pull
docker compose -f docker-compose.gcp.yml up -d --build
docker compose -f docker-compose.gcp.yml ps
docker compose -f docker-compose.gcp.yml logs caddy --tail=50
```

What happens: `docker-compose.gcp.yml` passes `API_DOMAIN` to Caddy and
publishes ports 80 and 443. `deploy/Caddyfile.gcp` serves `{$API_DOMAIN}`,
so Caddy requests a Let's Encrypt certificate for the subdomain (needs port
80 reachable, which the allow-HTTP firewall rule already gives) and then
serves HTTPS on 443, redirecting HTTP to HTTPS. First certificate can take
under a minute; watch the caddy logs for `certificate obtained successfully`.

If `API_DOMAIN` is not set, compose passes `:80` as fallback and plain HTTP
by IP keeps working exactly as before. So set `API_DOMAIN` **before**
`git pull` + compose up if you want HTTPS on that first start; setting it
afterwards also works, just run compose up again.

## 4. Verify HTTPS

From the VM:

```bash
curl https://<sub>.duckdns.org/api/health/ready
curl -I http://<sub>.duckdns.org/api/health/ready
```

Expected: first returns
`{"success":true,"data":{"status":"ready","redis":true}}`;
second returns a `308` redirect to the `https://` address.

Also open `https://<sub>.duckdns.org/api/health/ready` in your phone/laptop
browser: padlock, no warning, same JSON.

Troubleshooting:
- Certificate error in caddy logs: DNS not pointing at the VM yet, or port
  80 blocked. Recheck step 2 `nslookup`, and VM firewall rules allow HTTP
  (80) and HTTPS (443). Then `docker compose -f docker-compose.gcp.yml restart caddy`.
- `API_DOMAIN` typo: must be exactly `<sub>.duckdns.org`, one line in `.env`,
  no quotes, no `https://`.

## 5. Point the app at the HTTPS address

In the app root `.env` on your laptop (not backend, not Render):

```text
EXPO_PUBLIC_API_URL=https://<sub>.duckdns.org/api
```

Then restart Expo with cache clear: `npx expo start -c`. Log in and confirm
the app works against the GCP server over HTTPS.

After the subdomain is confirmed working, update the baked-in default API
URL in `app.config.js` and `eas.json` from the Render backup address to
`https://<sub>.duckdns.org/api` (code change, done in the branch once the
real subdomain is known), and set the Razorpay webhook URL in the Razorpay
dashboard to `https://<sub>.duckdns.org/api/payments/webhook`.

## Limits to remember

- DuckDNS is a free subdomain, fine for launch testing; a paid domain +
  Cloudflare replaces it later without code changes (only `API_DOMAIN` and
  the app URL change).
- One e2-micro VM is still a single point of failure, US region latency for
  India, Neon/Upstash free limits. Oracle Mumbai remains the final home
  when capacity opens; same Caddy setup moves there.
- Keep the static IP attached to the running VM; release it if the VM is
  deleted so Google does not bill an unused reserved IP.
