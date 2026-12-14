// Supabase Deno Edge Function: dispatch-reminders
// Invoked every 15 minutes by pg_cron to send VAPID Web Push reminders.
// Uses native WebCrypto (RFC 8291 aes128gcm + RFC 8292 VAPID ES256) for full
// Deno Edge Runtime compatibility and deduplicates via push_delivery_log.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '').trim();
const LEGACY_SERVICE_ROLE_KEY = (Deno.env.get('LEGACY_SERVICE_ROLE_KEY') ?? '').trim();
const DISPATCH_CRON_SECRET = (Deno.env.get('DISPATCH_CRON_SECRET') ?? '').trim();
const VAPID_PUBLIC_KEY = (Deno.env.get('VAPID_PUBLIC_KEY') ?? '').trim();
const VAPID_PRIVATE_KEY = (Deno.env.get('VAPID_PRIVATE_KEY') ?? '').trim();
const VAPID_SUBJECT = (Deno.env.get('VAPID_SUBJECT') ?? 'mailto:owner@leanbulk.local').trim();

const textEncoder = new TextEncoder();

const WEEKDAY_TO_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

function base64UrlToUint8(b64u: string): Uint8Array {
  const clean = b64u.trim();
  const padding = '='.repeat((4 - (clean.length % 4)) % 4);
  const b64 = (clean + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) {
    out[i] = raw.charCodeAt(i);
  }
  return out;
}

function uint8ToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

async function importVapidSigningKey(
  publicKeyB64u: string,
  privateKeyB64u: string
): Promise<CryptoKey> {
  const pub = base64UrlToUint8(publicKeyB64u);
  if (pub.length !== 65 || pub[0] !== 0x04) {
    throw new Error('Invalid VAPID public key format (expected 65-byte uncompressed P-256 point).');
  }
  const privRaw = base64UrlToUint8(privateKeyB64u);
  const priv = new Uint8Array(32);
  if (privRaw.length > 32) {
    priv.set(privRaw.slice(privRaw.length - 32));
  } else {
    priv.set(privRaw, 32 - privRaw.length);
  }

  const jwk: JsonWebKey = {
    kty: 'EC',
    crv: 'P-256',
    x: uint8ToBase64Url(pub.slice(1, 33)),
    y: uint8ToBase64Url(pub.slice(33, 65)),
    d: uint8ToBase64Url(priv),
  };

  return crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );
}

async function createVapidAuthorizationHeader(
  endpoint: string,
  subject: string,
  publicKeyB64u: string,
  signingKey: CryptoKey
): Promise<string> {
  const audience = new URL(endpoint).origin;
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
  const headerB64u = uint8ToBase64Url(
    textEncoder.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))
  );
  const claimsB64u = uint8ToBase64Url(
    textEncoder.encode(JSON.stringify({ aud: audience, exp, sub: subject }))
  );
  const signingInput = `${headerB64u}.${claimsB64u}`;
  const sigBuf = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    signingKey,
    textEncoder.encode(signingInput)
  );
  const jwt = `${signingInput}.${uint8ToBase64Url(new Uint8Array(sigBuf))}`;
  return `vapid t=${jwt}, k=${publicKeyB64u}`;
}

async function encryptWebPushPayload(
  p256dhB64u: string,
  authB64u: string,
  payloadText: string
): Promise<Uint8Array> {
  const uaPublicBytes = base64UrlToUint8(p256dhB64u);
  const authSecretBytes = base64UrlToUint8(authB64u);

  const asKeyPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );
  const asPublicBytes = new Uint8Array(
    await crypto.subtle.exportKey('raw', asKeyPair.publicKey)
  );

  const uaPublicKey = await crypto.subtle.importKey(
    'raw',
    uaPublicBytes,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );
  const sharedSecret = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: uaPublicKey },
    asKeyPair.privateKey,
    256
  );

  const keyInfo = concatBytes(
    textEncoder.encode('WebPush: info\0'),
    uaPublicBytes,
    asPublicBytes
  );
  const ikmBaseKey = await crypto.subtle.importKey('raw', sharedSecret, 'HKDF', false, [
    'deriveBits',
  ]);
  const ikm = await crypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: authSecretBytes,
      info: keyInfo,
    },
    ikmBaseKey,
    256
  );

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prkBaseKey = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const cekBits = await crypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt,
      info: textEncoder.encode('Content-Encoding: aes128gcm\0'),
    },
    prkBaseKey,
    128
  );
  const nonceBits = await crypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt,
      info: textEncoder.encode('Content-Encoding: nonce\0'),
    },
    prkBaseKey,
    96
  );

  const cekKey = await crypto.subtle.importKey('raw', cekBits, { name: 'AES-GCM' }, false, [
    'encrypt',
  ]);
  const paddedPlaintext = concatBytes(textEncoder.encode(payloadText), new Uint8Array([0x02]));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: new Uint8Array(nonceBits), tagLength: 128 },
      cekKey,
      paddedPlaintext
    )
  );

  const header = new Uint8Array(21 + asPublicBytes.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096, false);
  header[20] = asPublicBytes.length;
  header.set(asPublicBytes, 21);

  return concatBytes(header, ciphertext);
}

async function sendWebPushNotification(
  sub: { endpoint: string; p256dh: string; auth_secret: string },
  payloadText: string,
  vapidSigningKey: CryptoKey
): Promise<{ ok: boolean; status: number; bodyText?: string }> {
  const [authorization, body] = await Promise.all([
    createVapidAuthorizationHeader(
      sub.endpoint,
      VAPID_SUBJECT,
      VAPID_PUBLIC_KEY,
      vapidSigningKey
    ),
    encryptWebPushPayload(sub.p256dh, sub.auth_secret, payloadText),
  ]);

  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: authorization,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '86400',
      Urgency: 'high',
    },
    body,
  });

  if (res.ok) {
    return { ok: true, status: res.status };
  }
  const bodyText = await res.text().catch(() => '');
  return { ok: false, status: res.status, bodyText };
}

function getLocalClock(now: Date, timeZone: string): {
  localDate: string;
  localDow: number;
  curMins: number;
} {
  let tz = timeZone || 'Asia/Kolkata';
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
  } catch {
    tz = 'Asia/Kolkata';
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
  }

  const parts = formatter.formatToParts(now);
  const map: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== 'literal') map[part.type] = part.value;
  }

  const localDate = `${map.year}-${map.month}-${map.day}`;
  const localDow = WEEKDAY_TO_INDEX[map.weekday ?? 'Sun'] ?? 0;
  const curHour = Number(map.hour ?? '0') % 24;
  const curMin = Number(map.minute ?? '0');

  return {
    localDate,
    localDow,
    curMins: curHour * 60 + curMin,
  };
}

function resolveNotificationUrl(category: string): string {
  if (category === 'workout') return '/workout';
  if (category === 'meal') return '/fuel';
  if (category === 'weigh_in') return '/body';
  return '/';
}

interface AdaptiveUserContext {
  smartAdaptive: boolean;
  hydrationMl: number;
  doneHabitIds: Set<string>;
  habits: Array<{
    id: string;
    slug: string;
    title: string;
    habit_type: string;
    target_numeric: number | null;
  }>;
  calorieTarget: number;
  proteinTarget: number;
  totalKcal: number;
  totalProtein: number;
}

function evaluateSmartAdaptiveSchedule(
  sched: { category: string; label: string; trigger_time: string },
  schedMins: number,
  ctx: AdaptiveUserContext
): { skip: boolean; reason?: string; body: string } {
  if (!ctx.smartAdaptive) {
    return { skip: false, body: sched.label };
  }

  const hydrationHabit = ctx.habits.find(
    (h) => h.habit_type === 'hydration' || h.slug === 'hydration'
  );
  const workoutHabit = ctx.habits.find(
    (h) => h.habit_type === 'workout_auto' || h.slug === 'workout'
  );
  const surplusHabit = ctx.habits.find((h) => h.habit_type === 'calorie_auto');
  const proteinHabit = ctx.habits.find((h) => h.habit_type === 'protein_auto');

  if (sched.category === 'hydration') {
    const totalTarget = Number(hydrationHabit?.target_numeric ?? 3000);
    if (
      ctx.hydrationMl >= totalTarget ||
      (hydrationHabit && ctx.doneHabitIds.has(hydrationHabit.id))
    ) {
      return { skip: true, reason: 'hydration_total_met', body: sched.label };
    }
    if (schedMins >= 19 * 60 && ctx.hydrationMl >= 3000) {
      return { skip: true, reason: 'hydration_evening_met', body: sched.label };
    }
    if (schedMins >= 15 * 60 + 30 && schedMins < 19 * 60 && ctx.hydrationMl >= 2400) {
      return { skip: true, reason: 'hydration_afternoon_met', body: sched.label };
    }
    if (schedMins >= 12 * 60 + 30 && schedMins < 15 * 60 + 30 && ctx.hydrationMl >= 1750) {
      return { skip: true, reason: 'hydration_midday_met', body: sched.label };
    }
    if (schedMins >= 10 * 60 && schedMins < 12 * 60 + 30 && ctx.hydrationMl >= 1100) {
      return { skip: true, reason: 'hydration_morning_met', body: sched.label };
    }
    if (schedMins < 10 * 60 && ctx.hydrationMl >= 500) {
      return { skip: true, reason: 'hydration_wake_met', body: sched.label };
    }
  }

  if (sched.category === 'workout') {
    if (workoutHabit && ctx.doneHabitIds.has(workoutHabit.id)) {
      return { skip: true, reason: 'workout_already_done', body: sched.label };
    }
  }

  if (sched.category === 'meal') {
    const bothAutoDone =
      Boolean(surplusHabit && ctx.doneHabitIds.has(surplusHabit.id)) &&
      Boolean(proteinHabit && ctx.doneHabitIds.has(proteinHabit.id));
    if (
      bothAutoDone ||
      (ctx.totalKcal >= ctx.calorieTarget && ctx.totalProtein >= ctx.proteinTarget)
    ) {
      return { skip: true, reason: 'meal_targets_met', body: sched.label };
    }
  }

  // Enrich evening (21:45 / 22:15) notifications with exact remaining gaps
  if (schedMins >= 21 * 60 + 30) {
    const proteinLeft = Math.max(0, Math.round(ctx.proteinTarget - ctx.totalProtein));
    const kcalLeft = Math.max(0, Math.round(ctx.calorieTarget - ctx.totalKcal));
    const pendingHabits = ctx.habits.filter((h) => !ctx.doneHabitIds.has(h.id));

    if (sched.category === 'meal') {
      if (proteinLeft > 0 && kcalLeft > 0) {
        return {
          skip: false,
          body: `${proteinLeft}g protein & ${kcalLeft} kcal left today — milk + peanuts locks S-Rank`,
        };
      }
      if (proteinLeft > 0) {
        return {
          skip: false,
          body: `${proteinLeft}g protein left today — milk + peanuts locks S-Rank`,
        };
      }
      if (kcalLeft > 0) {
        return {
          skip: false,
          body: `${kcalLeft} kcal left today — ${sched.label} locks S-Rank`,
        };
      }
    }

    if (sched.category === 'sleep') {
      const gapParts: string[] = [];
      if (proteinLeft > 0) gapParts.push(`${proteinLeft}g protein`);
      if (kcalLeft > 0) gapParts.push(`${kcalLeft} kcal`);
      if (pendingHabits.length > 0) {
        gapParts.push(`${pendingHabits.length} habit${pendingHabits.length === 1 ? '' : 's'} left`);
      }
      if (gapParts.length > 0) {
        return {
          skip: false,
          body: `${sched.label} — ${gapParts.join(' · ')} to lock S-Rank before sleep`,
        };
      }
      return {
        skip: false,
        body: `${sched.label} — S-Rank locked. Get 7.5–8h recovery sleep.`,
      };
    }
  }

  return { skip: false, body: sched.label };
}

async function isAuthorizedRequest(req: Request): Promise<boolean> {
  const authHeader = (req.headers.get('Authorization') ?? '').trim();
  const bearer = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const cronHeader = (req.headers.get('x-cron-secret') ?? '').trim();
  const candidates = [
    DISPATCH_CRON_SECRET,
    SUPABASE_SERVICE_ROLE_KEY,
    LEGACY_SERVICE_ROLE_KEY,
  ].filter(Boolean);

  if (
    candidates.some(
      (secret) => (bearer !== '' && bearer === secret) || (cronHeader !== '' && cronHeader === secret)
    )
  ) {
    return true;
  }

  // Supabase Edge Runtime injects sb_secret_* into SUPABASE_SERVICE_ROLE_KEY while
  // pg_cron/legacy callers may pass the project's signed JWT service_role key.
  // Verify the bearer JWT directly against Supabase Auth Admin endpoint.
  if (bearer && SUPABASE_URL) {
    try {
      const checkRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users?per_page=1`, {
        headers: {
          apikey: bearer,
          Authorization: `Bearer ${bearer}`,
        },
      });
      if (checkRes.ok) {
        return true;
      }
    } catch {
      return false;
    }
  }

  return false;
}

Deno.serve(async (req) => {
  if (!(await isAuthorizedRequest(req))) {
    return new Response(JSON.stringify({ ok: false, error: 'Unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
    return new Response(
      JSON.stringify({ ok: false, error: 'Missing VAPID_PUBLIC_KEY or VAPID_PRIVATE_KEY.' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }

  const vapidSigningKey = await importVapidSigningKey(VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  const now = new Date();
  const minLogDate = new Date(now.getTime() - 48 * 3600 * 1000).toISOString().slice(0, 10);

  // Fetch schedules, profiles, subscriptions, recent delivery logs, and adaptive state in parallel
  // (notification_schedules and profiles have no FK relationship in schema).
  const [
    { data: schedules, error: schedErr },
    { data: profiles, error: profErr },
    { data: subscriptions, error: subErr },
    { data: recentLogs, error: logErr },
    { data: userPrefs, error: prefsErr },
    { data: allHabits },
    { data: latestBios },
    { data: recentCheckins },
    { data: recentHabitCompletions },
    { data: recentExtraFoodLogs },
    { data: allMealBlocks },
    { data: recentMealCompletions },
  ] = await Promise.all([
    supabase
      .from('notification_schedules')
      .select('id, user_id, category, label, trigger_time, days_mask')
      .eq('enabled', true),
    supabase.from('profiles').select('id, timezone'),
    supabase.from('push_subscriptions').select('id, user_id, endpoint, p256dh, auth_secret'),
    supabase
      .from('push_delivery_log')
      .select('schedule_id, sent_date')
      .gte('sent_date', minLogDate),
    supabase.from('user_preferences').select('user_id, smart_adaptive_reminders'),
    supabase
      .from('habits')
      .select('id, user_id, slug, title, habit_type, target_numeric')
      .eq('is_active', true),
    supabase
      .from('athlete_biometrics_log')
      .select('user_id, daily_calorie_target, daily_protein_target_g, recorded_at')
      .order('recorded_at', { ascending: false }),
    supabase
      .from('daily_checkins')
      .select('user_id, checkin_date, hydration_ml')
      .gte('checkin_date', minLogDate),
    supabase
      .from('habit_completions')
      .select('user_id, checkin_date, habit_id')
      .gte('checkin_date', minLogDate)
      .eq('status', 'done'),
    supabase
      .from('extra_food_logs')
      .select('user_id, log_date, total_kcal, total_protein_g')
      .gte('log_date', minLogDate),
    supabase
      .from('meal_schedule_blocks')
      .select('id, user_id, estimated_kcal, estimated_protein_g')
      .eq('is_active', true),
    supabase
      .from('meal_block_completions')
      .select('user_id, log_date, block_id')
      .gte('log_date', minLogDate)
      .eq('completed', true),
  ]);

  if (schedErr || profErr || subErr || logErr) {
    return new Response(
      JSON.stringify({
        ok: false,
        error:
          schedErr?.message ??
          profErr?.message ??
          subErr?.message ??
          logErr?.message ??
          'Database read error',
      }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }

  const tzByUserId = new Map<string, string>();
  for (const p of profiles ?? []) {
    if (p.id) tzByUserId.set(p.id, p.timezone ?? 'Asia/Kolkata');
  }

  const smartPrefByUserId = new Map<string, boolean>();
  if (!prefsErr) {
    for (const pref of userPrefs ?? []) {
      smartPrefByUserId.set(pref.user_id, pref.smart_adaptive_reminders ?? true);
    }
  }

  const habitsByUserId = new Map<string, AdaptiveUserContext['habits']>();
  for (const h of allHabits ?? []) {
    const list = habitsByUserId.get(h.user_id) ?? [];
    list.push({
      id: h.id,
      slug: h.slug,
      title: h.title,
      habit_type: h.habit_type,
      target_numeric: h.target_numeric ?? null,
    });
    habitsByUserId.set(h.user_id, list);
  }

  const targetsByUserId = new Map<string, { calorieTarget: number; proteinTarget: number }>();
  for (const b of latestBios ?? []) {
    if (!targetsByUserId.has(b.user_id)) {
      targetsByUserId.set(b.user_id, {
        calorieTarget: Number(b.daily_calorie_target ?? 2850),
        proteinTarget: Number(b.daily_protein_target_g ?? 125),
      });
    }
  }

  const hydrationByUserDate = new Map<string, number>();
  for (const c of recentCheckins ?? []) {
    hydrationByUserDate.set(`${c.user_id}:${c.checkin_date}`, Number(c.hydration_ml ?? 0));
  }

  const doneHabitsByUserDate = new Map<string, Set<string>>();
  for (const hc of recentHabitCompletions ?? []) {
    const key = `${hc.user_id}:${hc.checkin_date}`;
    const set = doneHabitsByUserDate.get(key) ?? new Set<string>();
    set.add(hc.habit_id);
    doneHabitsByUserDate.set(key, set);
  }

  const mealBlockMap = new Map<string, { kcal: number; protein: number }>();
  for (const mb of allMealBlocks ?? []) {
    mealBlockMap.set(mb.id, {
      kcal: Number(mb.estimated_kcal ?? 0),
      protein: Number(mb.estimated_protein_g ?? 0),
    });
  }

  const nutritionByUserDate = new Map<string, { kcal: number; protein: number }>();
  for (const ef of recentExtraFoodLogs ?? []) {
    const key = `${ef.user_id}:${ef.log_date}`;
    const cur = nutritionByUserDate.get(key) ?? { kcal: 0, protein: 0 };
    cur.kcal += Number(ef.total_kcal ?? 0);
    cur.protein += Number(ef.total_protein_g ?? 0);
    nutritionByUserDate.set(key, cur);
  }
  for (const mc of recentMealCompletions ?? []) {
    const block = mealBlockMap.get(mc.block_id);
    if (!block) continue;
    const key = `${mc.user_id}:${mc.log_date}`;
    const cur = nutritionByUserDate.get(key) ?? { kcal: 0, protein: 0 };
    cur.kcal += block.kcal;
    cur.protein += block.protein;
    nutritionByUserDate.set(key, cur);
  }

  const subsByUserId = new Map<
    string,
    Array<{ id: string; user_id: string; endpoint: string; p256dh: string; auth_secret: string }>
  >();
  for (const s of subscriptions ?? []) {
    const list = subsByUserId.get(s.user_id) ?? [];
    list.push(s);
    subsByUserId.set(s.user_id, list);
  }

  const deliveredKeys = new Set<string>();
  for (const log of recentLogs ?? []) {
    deliveredKeys.add(`${log.schedule_id}:${log.sent_date}`);
  }

  let sentCount = 0;
  let dueSchedules = 0;
  let skippedDuplicate = 0;
  let skippedAdaptive = 0;
  let cleanedExpired = 0;

  for (const sched of schedules ?? []) {
    const tz = tzByUserId.get(sched.user_id) ?? 'Asia/Kolkata';
    const { localDate, localDow, curMins } = getLocalClock(now, tz);

    if (!Array.isArray(sched.days_mask) || !sched.days_mask.includes(localDow)) {
      continue;
    }

    const [hh, mm] = String(sched.trigger_time).split(':').map(Number);
    if (Number.isNaN(hh) || Number.isNaN(mm)) {
      continue;
    }
    const schedMins = hh * 60 + mm;
    const diffMins = Math.abs(curMins - schedMins);

    // 15-min cron window with ±8 min tolerance so no reminder is missed between ticks
    if (diffMins > 8) {
      continue;
    }
    dueSchedules += 1;

    const deliveryKey = `${sched.id}:${localDate}`;
    if (deliveredKeys.has(deliveryKey)) {
      skippedDuplicate += 1;
      continue;
    }

    const userSubs = subsByUserId.get(sched.user_id) ?? [];
    if (userSubs.length === 0) {
      continue;
    }

    const userDateKey = `${sched.user_id}:${localDate}`;
    const targets = targetsByUserId.get(sched.user_id) ?? {
      calorieTarget: 2850,
      proteinTarget: 125,
    };
    const todayNutrition = nutritionByUserDate.get(userDateKey) ?? { kcal: 0, protein: 0 };
    const adaptive = evaluateSmartAdaptiveSchedule(sched, schedMins, {
      smartAdaptive: smartPrefByUserId.get(sched.user_id) ?? true,
      hydrationMl: hydrationByUserDate.get(userDateKey) ?? 0,
      doneHabitIds: doneHabitsByUserDate.get(userDateKey) ?? new Set<string>(),
      habits: habitsByUserId.get(sched.user_id) ?? [],
      calorieTarget: targets.calorieTarget,
      proteinTarget: targets.proteinTarget,
      totalKcal: todayNutrition.kcal,
      totalProtein: todayNutrition.protein,
    });

    if (adaptive.skip) {
      skippedAdaptive += 1;
      continue;
    }

    // Atomically claim (schedule_id, sent_date) so concurrent cron ticks never double-fire
    const { error: claimErr } = await supabase.from('push_delivery_log').insert({
      schedule_id: sched.id,
      user_id: sched.user_id,
      sent_date: localDate,
    });
    if (claimErr) {
      skippedDuplicate += 1;
      continue;
    }
    deliveredKeys.add(deliveryKey);

    const payloadText = JSON.stringify({
      title: `LeanBulk OS • ${String(sched.category).toUpperCase()}`,
      body: adaptive.body,
      url: resolveNotificationUrl(sched.category),
      category: sched.category,
      scheduleId: sched.id,
    });

    let sentForSchedule = 0;
    for (const sub of userSubs) {
      try {
        const res = await sendWebPushNotification(sub, payloadText, vapidSigningKey);
        if (res.ok) {
          sentCount += 1;
          sentForSchedule += 1;
        } else if (res.status === 404 || res.status === 410) {
          await supabase.from('push_subscriptions').delete().eq('id', sub.id);
          cleanedExpired += 1;
        } else {
          console.error(
            `Push failed for schedule=${sched.id} sub=${sub.id} status=${res.status}: ${res.bodyText ?? ''}`
          );
        }
      } catch (err) {
        console.error(`Push exception for schedule=${sched.id} sub=${sub.id}:`, err);
      }
    }

    // If every attempt failed transiently (not all cleaned), release claim so next tick retries
    if (sentForSchedule === 0) {
      await supabase
        .from('push_delivery_log')
        .delete()
        .eq('schedule_id', sched.id)
        .eq('sent_date', localDate);
      deliveredKeys.delete(deliveryKey);
    }
  }

  return new Response(
    JSON.stringify({
      ok: true,
      sentCount,
      dueSchedules,
      skippedDuplicate,
      skippedAdaptive,
      cleanedExpired,
    }),
    { headers: { 'Content-Type': 'application/json' } }
  );
});
