# 1-Step Production Rollback Runbook

If anything goes wrong with the `fix/qa-failures-and-motion` release on `https://leanbulk-os.vercel.app`, you can restore the previous working production state (`96cf74e` / `dpl_4cu2AtvsWs26k2ewGfLM98fD81My`) in one step per layer:

## 1. Instant App Rollback on Vercel (Zero Rebuild, ~5s)

Either run one CLI command:
```bash
npx vercel rollback dpl_4cu2AtvsWs26k2ewGfLM98fD81My
```
Or open **Vercel Dashboard → `leanbulk-os` → Deployments → `4cu2AtvsWs` (`96cf74e`) → `...` → Instant Rollback**.

> **Note:** After rolling back in Vercel, remember that Vercel disables automatic production pushes until you re-promote a new build or revert `main`.

## 2. Database Schema Rollback (`013_remove_partner_pulse.sql`)

Paste and run [`supabase/rollbacks/013_rollback_partner_pulse.sql`](./supabase/rollbacks/013_rollback_partner_pulse.sql) in the **Supabase SQL Editor** (`Project LB`) — it atomically recreates `user_preferences.partner_nudge_enabled`, `public.partner_nudges` (with forced RLS), and the `get_partner_pulse()` / `send_partner_nudge(text)` RPCs inside a single `BEGIN ... COMMIT` transaction.

## 3. Git Branch Rollback (`main`)

Pre-merge tag **`pre-qa-merge-2026-12-29`** points directly to the prior working `main` commit (`96cf74e7ecb34bbd801325980448a6c86648bfa4`):

```bash
git checkout main
git revert -m 1 HEAD
git push origin main
```
