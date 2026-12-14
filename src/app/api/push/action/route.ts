import { NextResponse } from 'next/server';
import webpush from 'web-push';
import { z } from 'zod';
import { computeDailyCheckinScore } from '@/lib/scoring';
import { getAuthenticatedUser } from '@/lib/supabase/server';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const PushActionSchema = z.object({
  action: z.enum(['done', 'hydrate_500', 'snooze']),
  category: z.enum(['meal', 'hydration', 'workout', 'sleep', 'weigh_in']).nullable().optional(),
  scheduleId: z.string().min(1).max(120).nullable().optional(),
  checkinDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

function getLocalDateForTimezone(timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  }
}

function getVapidConfig() {
  const publicKey = (
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ??
    process.env.VAPID_PUBLIC_KEY ??
    ''
  ).trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY ?? '').trim();
  const subject = (process.env.VAPID_SUBJECT ?? 'mailto:owner@leanbulk.local').trim();

  if (
    !publicKey ||
    !privateKey ||
    publicKey.startsWith('your-') ||
    privateKey.startsWith('your-')
  ) {
    return null;
  }
  return { publicKey, privateKey, subject };
}

function parseTimeToMins(timeStr: string): number | null {
  const parts = String(timeStr).split(':').map(Number);
  if (parts.length < 2 || Number.isNaN(parts[0]) || Number.isNaN(parts[1])) return null;
  return parts[0] * 60 + parts[1];
}

export async function POST(req: Request) {
  try {
    const rawBody = await req.json().catch(() => null);
    const parsed = PushActionSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid push action payload' },
        { status: 400 }
      );
    }

    const auth = await getAuthenticatedUser();
    if (!auth) {
      return NextResponse.json({ ok: false, error: 'Unauthenticated' }, { status: 401 });
    }

    const { user, supabase } = auth;
    const { action, category: inputCategory, scheduleId, checkinDate } = parsed.data;

    const [{ data: profile }, scheduleRes] = await Promise.all([
      supabase.from('profiles').select('timezone').eq('id', user.id).maybeSingle(),
      scheduleId && UUID_RE.test(scheduleId)
        ? supabase
            .from('notification_schedules')
            .select('id, category, label, trigger_time')
            .eq('id', scheduleId)
            .eq('user_id', user.id)
            .maybeSingle()
        : Promise.resolve({ data: null }),
    ]);

    const schedule = scheduleRes?.data ?? null;
    const resolvedCategory = inputCategory ?? schedule?.category ?? null;
    const todayDate = checkinDate ?? getLocalDateForTimezone(profile?.timezone ?? 'Asia/Kolkata');

    if (action === 'snooze') {
      const snoozedUntil = new Date(Date.now() + 15 * 60_000).toISOString();
      const vapid = getVapidConfig();
      let pushSent = 0;

      if (vapid) {
        const { data: subs } = await supabase
          .from('push_subscriptions')
          .select('id, endpoint, p256dh, auth_secret')
          .eq('user_id', user.id);

        if (subs && subs.length > 0) {
          webpush.setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey);
          const snoozeLabel = schedule?.label ? `"${schedule.label}"` : 'Reminder';
          const payload = JSON.stringify({
            title: 'LeanBulk OS • SNOOZED 15M',
            body: `${snoozeLabel} snoozed for 15 minutes. Tap to open when ready.`,
            url:
              resolvedCategory === 'workout'
                ? '/workout'
                : resolvedCategory === 'meal'
                  ? '/fuel'
                  : resolvedCategory === 'weigh_in'
                    ? '/body'
                    : '/',
            category: resolvedCategory,
            scheduleId: schedule?.id ?? scheduleId ?? null,
            actions: [],
          });

          const results = await Promise.allSettled(
            subs.map(async (sub) => {
              try {
                await webpush.sendNotification(
                  {
                    endpoint: sub.endpoint,
                    keys: { p256dh: sub.p256dh, auth: sub.auth_secret },
                  },
                  payload,
                  { TTL: 900, urgency: 'normal' }
                );
                return true;
              } catch (err) {
                const statusCode =
                  typeof err === 'object' && err !== null && 'statusCode' in err
                    ? Number((err as { statusCode?: number }).statusCode)
                    : undefined;
                if (statusCode === 404 || statusCode === 410) {
                  await supabase
                    .from('push_subscriptions')
                    .delete()
                    .eq('id', sub.id)
                    .eq('user_id', user.id);
                }
                return false;
              }
            })
          );
          pushSent = results.filter((r) => r.status === 'fulfilled' && r.value).length;
        }
      }

      return NextResponse.json({
        ok: true,
        action: 'snooze',
        category: resolvedCategory,
        scheduleId: schedule?.id ?? scheduleId ?? null,
        snoozedUntil,
        pushSent,
      });
    }

    const [{ data: habits }, { data: existingCheckin }, { data: existingCompletions }] =
      await Promise.all([
        supabase
          .from('habits')
          .select('id, slug, title, xp_value, habit_type, target_numeric, is_active')
          .eq('user_id', user.id),
        supabase
          .from('daily_checkins')
          .select('hydration_ml')
          .eq('user_id', user.id)
          .eq('checkin_date', todayDate)
          .maybeSingle(),
        supabase
          .from('habit_completions')
          .select('habit_id')
          .eq('user_id', user.id)
          .eq('checkin_date', todayDate)
          .eq('status', 'done'),
      ]);

    const habitList = habits ?? [];
    const completedSet = new Set((existingCompletions ?? []).map((c) => c.habit_id));
    const nowIso = new Date().toISOString();

    async function markHabitDone(habit: (typeof habitList)[number] | undefined) {
      if (!habit) return false;
      await supabase.from('habit_completions').upsert(
        {
          user_id: user.id,
          checkin_date: todayDate,
          habit_id: habit.id,
          status: 'done',
          xp_awarded: habit.xp_value,
          updated_at: nowIso,
        },
        { onConflict: 'user_id,checkin_date,habit_id' }
      );
      completedSet.add(habit.id);
      return true;
    }

    if (action === 'hydrate_500') {
      const nextHydrationMl = Math.min(10000, (existingCheckin?.hydration_ml ?? 0) + 500);
      const hydrationHabit = habitList.find(
        (h) => h.is_active && (h.habit_type === 'hydration' || h.slug === 'hydration')
      );
      const hydrationTarget = Number(hydrationHabit?.target_numeric ?? 3000);
      if (hydrationHabit && nextHydrationMl >= hydrationTarget) {
        await markHabitDone(hydrationHabit);
      }

      const score = computeDailyCheckinScore(habitList, completedSet);
      await supabase.from('daily_checkins').upsert(
        {
          user_id: user.id,
          checkin_date: todayDate,
          hydration_ml: nextHydrationMl,
          total_xp: score.totalXp,
          completion_pct: score.completionPct,
          day_rank: score.dayRank,
          updated_at: nowIso,
        },
        { onConflict: 'user_id,checkin_date' }
      );

      return NextResponse.json({
        ok: true,
        action: 'hydrate_500',
        checkinDate: todayDate,
        hydrationMl: nextHydrationMl,
        hydrationTarget,
        ...score,
      });
    }

    // action === 'done'
    let completedMealBlockId: string | null = null;

    if (resolvedCategory === 'workout') {
      const workoutHabit = habitList.find(
        (h) => h.is_active && (h.habit_type === 'workout_auto' || h.slug === 'workout')
      );
      await markHabitDone(workoutHabit);
    } else if (resolvedCategory === 'sleep') {
      const sleepHabit = habitList.find(
        (h) => h.is_active && (h.slug === 'sleep' || /sleep/i.test(h.title))
      );
      await markHabitDone(sleepHabit);
    } else if (resolvedCategory === 'hydration') {
      const hydrationHabit = habitList.find(
        (h) => h.is_active && (h.habit_type === 'hydration' || h.slug === 'hydration')
      );
      await markHabitDone(hydrationHabit);
    } else if (resolvedCategory === 'meal') {
      const label = schedule?.label ?? '';
      const schedMins = schedule?.trigger_time ? parseTimeToMins(schedule.trigger_time) : null;

      const [{ data: mealBlocks }, { data: extraLogs }, { data: bio }] = await Promise.all([
        supabase
          .from('meal_schedule_blocks')
          .select('id, block_time, title, estimated_kcal, estimated_protein_g')
          .eq('user_id', user.id)
          .eq('is_active', true),
        supabase
          .from('extra_food_logs')
          .select('total_kcal, total_protein_g')
          .eq('user_id', user.id)
          .eq('log_date', todayDate),
        supabase
          .from('athlete_biometrics_log')
          .select('daily_calorie_target, daily_protein_target_g')
          .eq('user_id', user.id)
          .order('recorded_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);

      const blocks = mealBlocks ?? [];
      const matchedBlock =
        blocks.find((b) => {
          if (label && b.title.toLowerCase().includes(label.split(':')[0].trim().toLowerCase())) {
            return true;
          }
          if (schedMins !== null) {
            const blockMins = parseTimeToMins(b.block_time);
            if (blockMins !== null && Math.abs(blockMins - schedMins) <= 30) return true;
          }
          return false;
        }) ?? null;

      if (matchedBlock) {
        completedMealBlockId = matchedBlock.id;
        await supabase.from('meal_block_completions').upsert(
          {
            user_id: user.id,
            log_date: todayDate,
            block_id: matchedBlock.id,
            completed: true,
          },
          { onConflict: 'user_id,log_date,block_id' }
        );
      }

      let markedSpecificHabit = false;
      if (/egg|breakfast/i.test(label)) {
        markedSpecificHabit = await markHabitDone(
          habitList.find((h) => h.is_active && h.slug === 'eggs_milk')
        );
      } else if (/snack|pre-gym/i.test(label)) {
        markedSpecificHabit = await markHabitDone(
          habitList.find((h) => h.is_active && h.slug === 'pre_gym_snack')
        );
      } else if (/milk|peanut/i.test(label)) {
        markedSpecificHabit = await markHabitDone(
          habitList.find((h) => h.is_active && h.slug === 'eggs_milk')
        );
      }

      const { data: mealCompletions } = await supabase
        .from('meal_block_completions')
        .select('block_id')
        .eq('user_id', user.id)
        .eq('log_date', todayDate)
        .eq('completed', true);

      const completedBlockIds = new Set((mealCompletions ?? []).map((c) => c.block_id));
      const plannedKcal = blocks
        .filter((b) => completedBlockIds.has(b.id))
        .reduce((s, b) => s + (b.estimated_kcal ?? 0), 0);
      const plannedPro = blocks
        .filter((b) => completedBlockIds.has(b.id))
        .reduce((s, b) => s + Number(b.estimated_protein_g ?? 0), 0);
      const extraKcal = (extraLogs ?? []).reduce((s, l) => s + (l.total_kcal ?? 0), 0);
      const extraPro = (extraLogs ?? []).reduce((s, l) => s + Number(l.total_protein_g ?? 0), 0);

      const calTarget = bio?.daily_calorie_target ?? 2850;
      const proTarget = bio?.daily_protein_target_g ?? 125;

      const surplusHabit = habitList.find((h) => h.is_active && h.habit_type === 'calorie_auto');
      const proteinHabit = habitList.find((h) => h.is_active && h.habit_type === 'protein_auto');

      if (surplusHabit && plannedKcal + extraKcal >= calTarget * 0.95) {
        await markHabitDone(surplusHabit);
        markedSpecificHabit = true;
      }
      if (proteinHabit && plannedPro + extraPro >= proTarget * 0.95) {
        await markHabitDone(proteinHabit);
        markedSpecificHabit = true;
      }

      if (!markedSpecificHabit && !completedMealBlockId) {
        const fallbackMealHabit =
          habitList.find((h) => h.is_active && h.slug === 'eggs_milk' && !completedSet.has(h.id)) ??
          habitList.find((h) => h.is_active && h.slug === 'pre_gym_snack' && !completedSet.has(h.id)) ??
          habitList.find(
            (h) =>
              h.is_active &&
              (h.habit_type === 'protein_auto' || h.habit_type === 'calorie_auto') &&
              !completedSet.has(h.id)
          );
        await markHabitDone(fallbackMealHabit);
      }
    }

    const score = computeDailyCheckinScore(habitList, completedSet);
    await supabase.from('daily_checkins').upsert(
      {
        user_id: user.id,
        checkin_date: todayDate,
        total_xp: score.totalXp,
        completion_pct: score.completionPct,
        day_rank: score.dayRank,
        updated_at: nowIso,
      },
      { onConflict: 'user_id,checkin_date' }
    );

    return NextResponse.json({
      ok: true,
      action: 'done',
      category: resolvedCategory,
      checkinDate: todayDate,
      completedMealBlockId,
      ...score,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Push action failed';
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
