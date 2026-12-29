import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { decryptField, encryptField } from '@/lib/crypto/aes-gcm';
import { unwrapBackupPqc, wrapBackupPqc } from '@/lib/crypto/pqc-envelope';
import { AdjustNutritionArgsSchema } from '@/lib/gemini/tools';
import { FoodEstimationSchema } from '@/lib/gemini/food-vision';

describe('AES-256-GCM Field Encryption & Cross-User AAD Isolation', () => {
  const testKey = randomBytes(32);

  it('encrypts to v1:iv:tag:ct ciphertext and decrypts only for matching user_id AAD', () => {
    const userA = '11111111-1111-1111-1111-111111111111';
    const userB = '22222222-2222-2222-2222-222222222222';
    const secret = 'BYOK-AIzaSy-Secret-Note';

    const ct = encryptField(secret, userA, testKey);
    expect(ct.startsWith('v1:')).toBe(true);
    expect(ct).not.toContain('Secret');

    expect(decryptField(ct, userA, testKey)).toBe(secret);
    // Cross-tenant AAD attack must fail
    expect(() => decryptField(ct, userB, testKey)).toThrow();
  });
});

describe('Post-Quantum ML-KEM-768 Backup Envelope', () => {
  it('wraps and unwraps backup JSON using ML-KEM-768 + AES-256-GCM', () => {
    const sample = { weight_kg: 61.8, xp: 790 };
    const env = wrapBackupPqc(sample, 'strong-athlete-passphrase');
    expect(env.version).toBe('lbos-pqc-v1');
    expect(env.kem).toBe('ML-KEM-768');

    const restored = unwrapBackupPqc<typeof sample>(env, 'strong-athlete-passphrase');
    expect(restored).toEqual(sample);

    expect(() => unwrapBackupPqc(env, 'wrong-passphrase')).toThrow();
  });
});

describe('Database Schema, Allowlist, RLS & Strict Exclusion Audit', () => {
  const root = process.cwd();
  const schemaSql = fs.readFileSync(
    path.join(root, 'supabase/migrations/001_initial_schema.sql'),
    'utf8'
  );
  const rlsSql = fs.readFileSync(
    path.join(root, 'supabase/migrations/002_rls_policies.sql'),
    'utf8'
  );
  const storageSql = fs.readFileSync(
    path.join(root, 'supabase/migrations/003_storage_and_cron.sql'),
    'utf8'
  );

  it('enforces closed 2-user allowlist trigger before insert on auth.users', () => {
    expect(schemaSql).toContain('trg_enforce_allowlist');
    expect(schemaSql).toContain('before insert on auth.users');
    expect(schemaSql).toContain('enforce_email_allowlist()');
  });

  it('enables & forces RLS on every domain table and private meal-photos bucket', () => {
    const requiredTables = [
      'user_preferences',
      'athlete_biometrics_log',
      'habits',
      'daily_checkins',
      'habit_completions',
      'workout_days',
      'workout_exercises',
      'workout_sessions',
      'workout_sets',
      'weekly_milestones',
      'meal_schedule_blocks',
      'meal_block_completions',
      'extra_food_logs',
      'budget_settings',
      'budget_items',
      'gear_checklist_items',
      'push_subscriptions',
      'notification_schedules',
      'ai_messages',
      'ai_action_audit_log',
      'ai_rate_limits',
    ];
    for (const tbl of requiredTables) {
      expect(rlsSql).toContain(`'${tbl}'`);
    }
    expect(rlsSql).toContain('enable row level security');
    expect(rlsSql).toContain('force row level security');
    expect(rlsSql).toContain('auth.uid() = user_id');
    expect(storageSql).toContain("bucket_id = 'meal-photos'");
    expect(storageSql).toContain('(storage.foldername(name))[1] = auth.uid()::text');
  });

  it('strictly excludes any gym shortlist or gym directory tables/routes', () => {
    expect(schemaSql.toLowerCase()).not.toContain('gym_shortlist');
    expect(schemaSql.toLowerCase()).not.toContain('gym_directory');
    expect(fs.existsSync(path.join(root, 'src/app/(dashboard)/gyms'))).toBe(false);
  });

  it('rejects malformed Zod payloads on AI Coach & Food tools', () => {
    expect(() =>
      AdjustNutritionArgsSchema.parse({
        daily_calorie_target: 99999,
        daily_protein_target_g: 125,
        reason: 'bad',
      })
    ).toThrow();

    expect(() =>
      FoodEstimationSchema.parse({
        items: [],
        total_kcal: -5,
        total_protein_g: 0,
        total_carbs_g: 0,
        total_fat_g: 0,
        confidence: 'high',
      })
    ).toThrow();
  });

  it('removes partner pulse endpoint and unauthenticated API calls reject with 401 when configured', async () => {
    expect(fs.existsSync(path.join(root, 'src/app/api/partner/route.ts'))).toBe(false);

    vi.doMock('@/lib/supabase/server', () => ({
      isSupabaseConfigured: () => true,
      getAuthenticatedUser: async () => null,
      createClient: async () => {
        throw new Error('Should not create client when unauthenticated');
      },
    }));

    const { POST: chatPost } = await import('@/app/api/coach/chat/route');
    const { POST: ttsPost } = await import('@/app/api/coach/tts/route');
    const { POST: eqPost } = await import('@/app/api/coach/equipment-plan/route');
    const { POST: textPost } = await import('@/app/api/food/estimate-text/route');
    const { POST: imgPost } = await import('@/app/api/food/estimate-image/route');
    const { POST: backupPost } = await import('@/app/api/backup/export/route');

    const chatRes = await chatPost(
      new Request('http://localhost/api/coach/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'hi' }),
      })
    );
    expect(chatRes.status).toBe(401);

    const ttsRes = await ttsPost(
      new Request('http://localhost/api/coach/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'hello' }),
      })
    );
    expect(ttsRes.status).toBe(401);

    const textRes = await textPost(
      new Request('http://localhost/api/food/estimate-text', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: '2 boiled eggs' }),
      })
    );
    expect(textRes.status).toBe(401);

    const fdImg = new FormData();
    fdImg.append('image', new File([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0])], 'meal.png', { type: 'image/png' }));
    const imgRes = await imgPost(
      new Request('http://localhost/api/food/estimate-image', {
        method: 'POST',
        body: fdImg,
      })
    );
    expect(imgRes.status).toBe(401);

    const fdEq = new FormData();
    fdEq.append('image', new File([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0])], 'gym.png', { type: 'image/png' }));
    const eqRes = await eqPost(
      new Request('http://localhost/api/coach/equipment-plan', {
        method: 'POST',
        body: fdEq,
      })
    );
    expect(eqRes.status).toBe(401);

    const backupRes = await backupPost(
      new Request('http://localhost/api/backup/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passphrase: 'strong-passphrase', snapshot: {} }),
      })
    );
    expect(backupRes.status).toBe(401);

    vi.doUnmock('@/lib/supabase/server');
    vi.resetModules();
  });
});
