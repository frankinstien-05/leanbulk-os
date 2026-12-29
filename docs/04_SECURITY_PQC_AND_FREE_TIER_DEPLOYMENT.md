# 04 — Post-Quantum Security Architecture & Free-Tier Deployment Runbook

> **Target Agent:** Google Antigravity (Security Engineering, Cryptography, DevOps & Production Hosting)  
> **Security Goal:** Honest, NIST-aligned Post-Quantum Cryptography (PQC) defense-in-depth + zero-leak 2-user isolation at **₹0/month**.

---

## 1. Post-Quantum Cryptography (PQC) Defense-in-Depth Model

No vague marketing claims—every cryptographic layer below is concrete, standardized, and verifiable on free tiers:

| Security Layer | Threat Mitigated | Exact Cryptographic Control (Free Tier) | Standard / Verification |
| :--- | :--- | :--- | :--- |
| **1. Transport Layer (In-Transit)** | Harvest-Now-Decrypt-Later (HNDL) traffic interception by future quantum computers | Route custom domain (or Vercel frontend) behind **Cloudflare Free Plan** with TLS 1.3 + **Hybrid Post-Quantum Key Agreement (`X25519MLKEM768`)** enabled automatically. Enforce `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload`. | NIST FIPS 203 (ML-KEM-768) + X25519 hybrid. Verify via `curl -v` or Chrome DevTools Security tab (`Key exchange: X25519MLKEM768`). |
| **2. Application Layer (At-Rest Sensitive Fields)** | Database dump exposure & Grover's algorithm key-space halving | Encrypt sensitive fields (`encrypted_daily_note`, `athlete_biometrics_log.encrypted_notes`, `encrypted_byok_gemini_key`) server-side using **AES-256-GCM** (256-bit symmetric keys retain **128-bit post-quantum security** against Grover's algorithm) with unique 96-bit random IVs per record and AAD bound to `user_id`. | NIST SP 800-38D (AES-256-GCM). Master KEK stored strictly in Vercel Encrypted Env Vars (`APP_MASTER_KEY_256B`), rotated cleanly via `key_version` prefix (`v1:iv:tag:ct`). |
| **3. Optional Zero-Knowledge Hybrid Envelope (PQC Key Wrap)** | Server compromise of sensitive private notes/photos | Use `@noble/post-quantum` (`ml_kem768`) + WebCrypto **AES-256-GCM** for client-wrapped backup exports (`.lbos.enc`) so exported JSON backups are wrapped with a hybrid ML-KEM-768 + Argon2id passphrase key. | NIST FIPS 203 (`@noble/post-quantum` audited pure-JS library, zero native binary dependencies on Vercel). |
| **4. Authentication & Password Hashing** | Credential stuffing, brute force, unauthorized signups | **Closed 2-User Email Allowlist** enforced by PostgreSQL `BEFORE INSERT ON auth.users` trigger + Supabase public signup disabled in dashboard + **WebAuthn Passkeys (FIDO2)** primary sign-in + **Argon2id** password hashing fallback. | OWASP ASVS Level 2. |
| **5. Data Isolation (Multi-Tenant Safety)** | IDOR / horizontal privilege escalation between User A and User B | **Supabase Row-Level Security (RLS)** enabled and forced on 100% of tables and the private `meal-photos` Storage bucket (`auth.uid() = user_id`). Zero service-role key exposure to client bundles. | Automated cross-user RLS integration test suite required before deploy. |

---

## 2. Application Security & AI Coach Guardrails

1. **Strict HTTP Security Headers (`next.config.ts`):**
   - `Content-Security-Policy`: Restricts `default-src 'self'`, allows only `*.supabase.co`, `generativelanguage.googleapis.com` (server-side only—client never calls Gemini directly!), and Google Fonts.
   - `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(self), microphone=(self), geolocation=()`.
2. **Prompt Injection & Tool-Abuse Prevention:**
   - All Gemini calls run strictly in Next.js server Route Handlers (API key never leaves server).
   - Every tool handler validates arguments with **Zod** (`min/max` bounds on calories, weights, prices) and binds `user_id` exclusively from `supabase.auth.getUser()`.
   - File uploads (`/api/food/estimate-image`) validate MIME magic bytes (`image/webp`, `image/jpeg`, `image/png`) and enforce a hard `<= 512 KB` server limit to prevent DoS or storage exhaustion.
3. **Rate Limiting (Free Tier):**
   - Cloudflare Free WAF rule: max `60 req/min` per IP on `/api/*`.
   - Postgres lightweight rate-limit check on `/api/coach/*` and `/api/food/estimate-*`: max `30 AI calls/hour` per user so a runaway loop can never burn the Gemini Free Tier quota.

---

## 3. 100% Free-Tier Budget & Quota Engineering

| Service | Free Tier Allowance | Expected 2-User Usage | Engineering Guardrail |
| :--- | :--- | :--- | :--- |
| **Vercel Hobby** | 100 GB bandwidth, 100K serverless invocations/mo | ~2–5 GB bandwidth, ~8K invocations/mo | Static asset caching + IndexedDB offline reads minimize server hits. |
| **Supabase Free** | 500 MB Postgres DB, 1 GB File Storage, 50K MAU, 500K Edge Function calls/mo | ~15 MB DB/year, ~100 MB photos/year, ~3K push cron calls/mo | **Auto-compress meal photos client-side to `<=150 KB` WebP** + optional 90-day image cleanup job (keeps macro JSON forever, deletes old raw `.webp` files). Keep-alive `pg_cron` job runs daily so Supabase free project never pauses after 7 days of inactivity! |
| **Cloudflare Free** | Unlimited DNS, PQC TLS 1.3 (`X25519MLKEM768`), 5 WAF rules | 2 users | Proxy DNS (`Proxied` orange cloud) + HSTS + `/api/*` rate limit rule. |
| **Google AI Studio (Gemini Free Tier)** | `$0/mo` RPM/TPM/RPD limits on `gemini-flash-lite-latest` & `gemini-3.5-flash-lite` | ~15–40 calls/day total | Compact context payload (~800–1,200 tokens), rule-based proactive triggers (0 LLM tokens until clicked), automatic fallback from `gemini-flash-lite-latest` to `gemini-3.5-flash-lite`, max 30 calls/hr Postgres rate guard. |
| **Web Push (VAPID)** | ₹0 (standard browser Push API via `web-push`) | ~14–20 pushes/day | Self-generated VAPID keypair stored in Supabase Edge Function secrets. |

---

## 4. Environment Variables Contract

Never commit `.env.local`. Configure these in **Vercel Project Settings** and **Supabase Edge Function Secrets**:

```bash
# Public (safe for client bundle)
NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<supabase-anon-key>
NEXT_PUBLIC_VAPID_PUBLIC_KEY=<vapid-public-key>
NEXT_PUBLIC_APP_URL=https://<your-domain>

# Server-Only Secrets (NEVER prefix with NEXT_PUBLIC_)
SUPABASE_SERVICE_ROLE_KEY=<only-for-cron-and-seed-scripts>
GEMINI_API_KEY=<google-ai-studio-free-tier-key>
APP_MASTER_KEY_256B=<64-hex-char-32-byte-random-key> # openssl rand -hex 32
VAPID_PRIVATE_KEY=<vapid-private-key>
VAPID_SUBJECT=mailto:<owner-email>
```

---

## 5. Step-by-Step Free-Tier Production Deployment Runbook

1. **Supabase Setup:**
   - Create free Supabase project in `ap-south-1` (Mumbai — lowest latency for India).
   - In **Authentication → Providers → Email**, disable public signups (`Enable Sign Ups = OFF` after seeding both allowlisted accounts, or keep ON strictly gated by `trg_enforce_allowlist`).
   - Run SQL migrations `001` through `012` from `supabase/migrations/` via Supabase CLI (`supabase db push`) or SQL Editor.
   - Create private Storage bucket `meal-photos` with `512 KB` max file size and apply folder-scoped RLS.
   - Deploy `dispatch-reminders` Edge Function and schedule `pg_cron` every 15 minutes (also prevents free-tier DB auto-pause).
2. **Vercel Deployment (`leanbulk-os.vercel.app`):**
   - Connect GitHub repository (`frankinstien-05/leanbulk-os`, `main` branch auto-deploy enabled) to Vercel Hobby.
   - Add all environment variables from Section 4 (`NEXT_PUBLIC_*`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `APP_MASTER_KEY_256B`, `VAPID_*`).
   - Verify production build (`npm run build`), Service Worker cache version (`leanbulk-os-v7`), and security headers (`next.config.ts`).
3. **Cloudflare PQC TLS Layer:**
   - Point domain DNS to Cloudflare (Free Plan) with Proxied CNAME to Vercel.
   - Enable **SSL/TLS → Full (Strict)**, **Minimum TLS Version = 1.3**, **Always Use HTTPS**, and verify **Post-Quantum Cryptography (`X25519MLKEM768`)** is active in browser DevTools.
4. **Post-Deploy Smoke & Security Audit:**
   - Verify un-allowlisted email signup is rejected by Postgres trigger.
   - Verify User A JWT cannot read/modify User B's rows or signed image URLs (`403` / empty set).
   - Install PWA on Android/iOS home screen, toggle Airplane Mode, log a habit + workout set, reconnect, and verify IndexedDB queue flushes cleanly.
   - Trigger test Web Push notification and test Food Photo upload → Gemini Vision → Daily Surplus auto-update.
