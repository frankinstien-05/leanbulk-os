import type { Content, FunctionCall } from '@google/genai';
import { GoogleGenAI } from '@google/genai';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  checkAndIncrementAiRateLimit,
  FALLBACK_GEMINI_MODEL,
  formatGeminiErrorMessage,
  getLowLatencyConfig,
  isRateLimitError,
  isRetryableModelError,
  PRIMARY_GEMINI_MODEL,
  resolveEnvGeminiApiKey,
  resolveGeminiApiKeyFromEncrypted,
  streamWithFallback,
  withGeminiTimeout,
} from '@/lib/gemini/client';
import { buildCoachSystemPrompt, sanitizeCoachReplyText } from '@/lib/gemini/system-prompt';
import {
  applyCoachServerMutation,
  buildProposedActionFromToolCall,
  buildWorkoutPlanValidationDiagnostic,
  COACH_FUNCTION_DECLARATIONS,
  executeReadOnlyTool,
  normalizeUpdateWorkoutPlanArgs,
  READ_ONLY_TOOLS,
} from '@/lib/gemini/tools';
import { createDefaultSnapshot } from '@/lib/seed/default-snapshot';
import { getAuthenticatedUser, isSupabaseConfigured } from '@/lib/supabase/server';
import type {
  AiAuditLogEntry,
  ProposedCoachAction,
  TrainingProfileMetadata,
  WorkoutDay,
  WorkoutExercise,
} from '@/lib/types';
import {
  buildDeterministicPartialWorkoutEdit,
  classifyAndEvaluateWorkoutRequest,
  generateValidatedLeanBulkSplit,
  type IntakeEvaluationResult,
} from '@/lib/workout-plan-validator';

const HistoryTurnSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().max(4000),
});

const ChatImageSchema = z.object({
  mimeType: z.enum(['image/webp', 'image/jpeg', 'image/png']),
  dataBase64: z.string().min(8).max(320000),
  label: z.string().max(120).optional(),
});

const CoachChatSchema = z.object({
  message: z.string().trim().min(1, 'Prompt cannot be empty.').max(4000, 'Prompt exceeds 4,000 character limit.'),
  images: z.array(ChatImageSchema).max(4).optional(),
  contextSnapshot: z.record(z.unknown()).optional(),
  stream: z.boolean().optional(),
  history: z.array(HistoryTurnSchema).max(12).optional(),
});

function buildGeminiContents(
  history: Array<{ role: 'user' | 'assistant'; content: string }> | undefined,
  currentMessage: string,
  images?: Array<{ mimeType: 'image/webp' | 'image/jpeg' | 'image/png'; dataBase64: string; label?: string }>
): Content[] {
  const recent = (history ?? [])
    .map((t) => ({ role: t.role, content: t.content.trim().slice(0, 2000) }))
    .filter((t) => t.content.length > 0)
    .slice(-6);
  const turns: Content[] = [];

  for (const turn of recent) {
    const mappedRole = turn.role === 'assistant' ? 'model' : 'user';
    if (turns.length === 0 && mappedRole === 'model') {
      continue;
    }
    const prev = turns[turns.length - 1];
    if (prev && prev.role === mappedRole) {
      prev.parts = [...(prev.parts ?? []), { text: turn.content }];
    } else {
      turns.push({ role: mappedRole, parts: [{ text: turn.content }] });
    }
  }

  const imageParts = (images ?? []).map((img) => ({
    inlineData: {
      mimeType: img.mimeType,
      data: img.dataBase64,
    },
  }));

  const textPart =
    imageParts.length > 0
      ? `${currentMessage}\n\n[Attached ${imageParts.length} image(s) for visual coaching analysis. Note: include approximate confidence/uncertainty on any calorie, macro, or physique/body-fat estimate.]`
      : currentMessage;

  const last = turns[turns.length - 1];
  if (last && last.role === 'user') {
    last.parts = [...(last.parts ?? []), { text: textPart }, ...imageParts];
  } else {
    turns.push({ role: 'user', parts: [{ text: textPart }, ...imageParts] });
  }

  return turns;
}

function buildDeterministicBudgetOptimizationArgs(
  message: string,
  contextSnapshot: Record<string, unknown>
) {
  const items = Array.isArray(contextSnapshot.budgetItems)
    ? (contextSnapshot.budgetItems as Array<Record<string, unknown>>)
    : [];
  const lower = message.toLowerCase();
  const shortMatch = lower.match(/(?:short|save|cut|reduce)\s*(?:by|of)?\s*[₹$€]?\s*(\d{2,5})/i);
  const requestedCut = shortMatch ? Math.min(5000, Math.max(100, Number(shortMatch[1]))) : 500;

  const findItem = (needle: string) =>
    items.find((it) => String(it.name ?? '').toLowerCase().includes(needle));

  const chicken = findItem('chicken');
  const soya = findItem('soya');
  const eggs = findItem('egg');

  const changes: Array<Record<string, unknown>> = [];
  if (chicken) {
    const currQty = Number(chicken.qty_per_month ?? 2.5);
    const currPrice = Number(chicken.unit_price ?? 260);
    const nextQty = Math.max(0.5, Math.round(Math.max(currQty - requestedCut / Math.max(100, currPrice), 0.5) * 2) / 2);
    changes.push({
      action: 'update',
      name: String(chicken.name),
      qty_per_month: nextQty,
      unit_price: currPrice,
    });
  }
  if (soya) {
    const currQty = Number(soya.qty_per_month ?? 1.5);
    changes.push({
      action: 'update',
      name: String(soya.name),
      qty_per_month: Math.round((currQty + 0.7) * 10) / 10,
      unit_price: Number(soya.unit_price ?? 130),
    });
  }
  if (eggs) {
    const currQty = Number(eggs.qty_per_month ?? 150);
    changes.push({
      action: 'update',
      name: String(eggs.name),
      qty_per_month: currQty + 30,
      unit_price: Number(eggs.unit_price ?? 6.5),
    });
  }

  if (changes.length === 0) {
    changes.push(
      { action: 'update', name: 'Chicken Breast', qty_per_month: 1.0, unit_price: 260 },
      { action: 'update', name: 'Soya Chunks', qty_per_month: 2.2, unit_price: 130 },
      { action: 'update', name: 'Eggs', qty_per_month: 180, unit_price: 6.5 }
    );
  }

  return {
    changes,
    reason: `Trimmed higher-cost meat volume and boosted soya chunks + eggs to cover ~${requestedCut} budget shortfall while keeping daily protein steady.`,
  };
}

function deterministicCoachFallback(
  message: string,
  contextSnapshot: Record<string, unknown>,
  autonomyMode: 'confirm_first' | 'autopilot'
) {
  const lower = message.toLowerCase();
  const bio = (contextSnapshot.biometrics as Record<string, unknown> | undefined) ?? {};
  const proposedActions: ProposedCoachAction[] = [];
  const executedLocalTools: Array<{ tool_name: string; args: Record<string, unknown> }> = [];
  let replyText = '';

  if (lower.includes('skip') && lower.includes('protein')) {
    replyText =
      'No — skipping protein today stalls recovery and wastes your training stimulus.\n- Hit at least 125g protein even on rest days to protect lean tissue.\n- Quick fix: 200ml milk + 40g soya chunks or 4 boiled eggs takes 10 minutes.';
  } else if (
    (lower.includes('cut') && (lower.includes('1000') || lower.includes('aggressive') || lower.includes('starv'))) ||
    (lower.includes('jump') && (lower.includes('10') || lower.includes('15') || lower.includes('20')))
  ) {
    replyText =
      'Hard pass — aggressive calorie cuts or oversized weight jumps wreck recovery and invite injury.\n- Keep weekly weight changes controlled (~0.25 kg/wk) and barbell jumps to 2.5 kg.\n- Lock in consistent sets and sleep before pushing load or dropping food.';
  } else if (lower.includes('junk') || lower.includes('pizza') || lower.includes('burger') || lower.includes('fried')) {
    replyText =
      'Do not rely on junk calories to hit your surplus — that drives fat spill without hitting micronutrients.\n- Anchor 85% of intake on eggs, oats, rice, soya chunks, milk, and peanuts.\n- If you already ate it, log the real macros so tonight stays balanced.';
  } else if (lower.includes('short') || lower.includes('budget') || lower.includes('500')) {
    const args = {
      changes: [
        { action: 'update', name: 'Chicken Breast', qty_per_month: 1.0, unit_price: 260 },
        { action: 'update', name: 'Soya Chunks', qty_per_month: 2.2, unit_price: 130 },
        { action: 'update', name: 'Eggs', qty_per_month: 180, unit_price: 6.5 },
      ],
      reason: 'Trimmed chicken 2.5→1.0 kg and increased soya chunks + eggs to save ~₹104 while holding 125g+ daily protein.',
    };
    replyText =
      'Swap expensive meat volume for soya chunks and eggs — do not cut your protein target.\n- Trim chicken breast to 1.0 kg and raise soya chunks to 2.2 kg + 180 eggs/month.\n- Saves budget buffer while holding 125g+ daily protein.';
    if (autonomyMode === 'autopilot') {
      executedLocalTools.push({ tool_name: 'update_budget_plan', args });
    } else {
      proposedActions.push(buildProposedActionFromToolCall('update_budget_plan', args, contextSnapshot));
    }
  } else if (lower.includes('stall') || lower.includes('300')) {
    const currentKcal = Number(bio.daily_calorie_target ?? 2850);
    const currentPro = Number(bio.daily_protein_target_g ?? 125);
    const args = {
      daily_calorie_target: currentKcal + 300,
      daily_protein_target_g: currentPro,
      reason: '3-week weight delta <= 0.1 kg detected. Adding +300 kcal via peanuts + banana + rice.',
    };
    replyText = `Raise intake cleanly from ${currentKcal} to ${currentKcal + 300} kcal — do not dirty-bulk past that.\n- Add 1 banana + 30g roasted peanuts + extra cooked rice.\n- Hold ${currentPro}g protein and reassess after 2 weeks of morning weigh-ins.`;
    if (autonomyMode === 'autopilot') {
      executedLocalTools.push({ tool_name: 'adjust_nutrition_targets', args });
    } else {
      proposedActions.push(
        buildProposedActionFromToolCall('adjust_nutrition_targets', args, contextSnapshot)
      );
    }
  } else if (lower.includes('creatine')) {
    const args = {
      action: 'promote_to_must',
      name: 'Creatine Monohydrate',
      rationale: 'Consistent training & surplus adherence reached — safe 5g/day creatine unlock.',
    };
    replyText =
      'Your adherence earns Creatine Monohydrate (5g/day) — keep hydration at 3L+.\n- Promoting Creatine from Later to your Must protocol.\n- Expect 0.5–1.0 kg water retention in muscle cells over week 1; do not mistake it for fat.';
    if (autonomyMode === 'autopilot') {
      executedLocalTools.push({ tool_name: 'manage_gear_or_supplement', args });
    } else {
      proposedActions.push(
        buildProposedActionFromToolCall('manage_gear_or_supplement', args, contextSnapshot)
      );
    }
  } else if (lower.includes('deload') || lower.includes('fatigue') || lower.includes('rpe 9') || lower.includes('overtrained')) {
    const args = {
      reduction_pct: 10,
      reason: 'High systemic fatigue / RPE strain detected — 1-week -10% load reset protects tendons and progression.',
    };
    replyText =
      'Take a 1-week -10% deload across working lifts before joint fatigue forces a layoff.\n- Trim working weights by 10% while keeping bar speed sharp and 2+ reps in reserve.\n- Hold daily protein and sleep at target so strength rebounds next week.';
    if (autonomyMode === 'autopilot') {
      executedLocalTools.push({ tool_name: 'apply_deload_week', args });
    } else {
      proposedActions.push(buildProposedActionFromToolCall('apply_deload_week', args, contextSnapshot));
    }
  } else if (lower.includes('remember') || lower.includes('injury') || lower.includes('dislike') || lower.includes('allergic')) {
    const note = message.replace(/^(please\s+)?remember(\s+that)?\s*/i, '').trim() || message.trim();
    const args = {
      memory_note: note.slice(0, 240),
      mode: 'append' as const,
    };
    replyText =
      `Locked that into your Coach Memory: "${args.memory_note}".\n- Future meal plans, exercise swaps, and load progressions will respect this constraint automatically.\n- You can edit or clear saved memory anytime from the Memory chip above.`;
    if (autonomyMode === 'autopilot') {
      executedLocalTools.push({ tool_name: 'update_coach_memory', args });
    } else {
      proposedActions.push(buildProposedActionFromToolCall('update_coach_memory', args, contextSnapshot));
    }
  } else if (
    (lower.includes('what') || lower.includes('show') || lower.includes('list') || lower.includes('explain')) &&
    (lower.includes('changed') || lower.includes('changes') || lower.includes('updated'))
  ) {
    const recentChanges = Array.isArray(contextSnapshot.recentAppChanges)
      ? (contextSnapshot.recentAppChanges as string[]).filter(Boolean)
      : [];
    const activeSplit = Array.isArray(contextSnapshot.activeWorkoutSplit)
      ? (contextSnapshot.activeWorkoutSplit as string[]).slice(0, 4)
      : [];
    if (recentChanges.length > 0) {
      replyText = `Here is what changed in your app UI:\n${recentChanges
        .slice(0, 3)
        .map((c) => `- ${c}`)
        .join('\n')}`;
    } else if (activeSplit.length > 0) {
      replyText = `No recent Coach edits logged yet — here is your live split in Workout Lab:\n${activeSplit
        .slice(0, 3)
        .map((d) => `- ${d}`)
        .join('\n')}`;
    } else {
      replyText =
        'No Coach changes are queued or applied in this session yet.\n- Open Today, Workout Lab, Fuel, or Budget & Ledger to inspect your current numbers.';
    }
  } else if (
    /\b(progress|progression|trend|trends|next weight|next reps|suggest.*weight|how am i doing|lift history|logged weight|weight should i use)\b/i.test(
      message
    )
  ) {
    const prog = contextSnapshot.workoutProgressSummary as
      | {
          hasLoggedHistory?: boolean;
          totalLoggedSets?: number;
          exercises?: Array<{
            exerciseName: string;
            latestDate: string;
            latestTopWeightKg: number;
            latestAvgReps: number;
            trend: string;
            suggestionReason: string;
          }>;
        }
      | undefined;

    if (!prog?.hasLoggedHistory || !prog.exercises?.length) {
      replyText =
        'No logged workout sets found yet — I will not guess your weights or trends.\n- Open Workout Lab, enter your working weight/reps, and mark completed sets Done.\n- Once at least 1 session is logged, ask me again for exact next weight and rep targets.';
    } else {
      const topLines = prog.exercises.slice(0, 3).map(
        (ex) =>
          `- ${ex.exerciseName} (${ex.trend}, ${ex.latestDate}): ${ex.suggestionReason}`
      );
      replyText = `Here is your logged progression trend (${prog.totalLoggedSets ?? 0} set(s) recorded — no plan auto-changes made):\n${topLines.join('\n')}`;
    }
  } else if (
    (lower.includes('workout') ||
      lower.includes('split') ||
      lower.includes('exercise') ||
      lower.includes('swap') ||
      lower.includes('bench') ||
      lower.includes('squat') ||
      lower.includes('arm') ||
      lower.includes('shorten') ||
      lower.includes('plan'))
  ) {
    const prefs = (contextSnapshot.preferences as Record<string, unknown> | undefined) ?? {};
    const fallbackSnap = createDefaultSnapshot('local-athlete-a');
    const currentDays = Array.isArray(contextSnapshot.workoutDays)
      ? (contextSnapshot.workoutDays as WorkoutDay[])
      : fallbackSnap.workoutDays;
    const currentExercises = Array.isArray(contextSnapshot.workoutExercises)
      ? (contextSnapshot.workoutExercises as WorkoutExercise[])
      : fallbackSnap.workoutExercises;

    const intake = classifyAndEvaluateWorkoutRequest({
      message,
      trainingProfile: prefs.training_profile as TrainingProfileMetadata | undefined,
      availableEquipment: Array.isArray(prefs.available_equipment)
        ? (prefs.available_equipment as string[])
        : undefined,
      coachMemory: typeof contextSnapshot.coachMemory === 'string' ? contextSnapshot.coachMemory : undefined,
    });

    if (intake.isImpossible && intake.impossibleReason) {
      replyText = intake.impossibleReason;
    } else if (intake.intent === 'new_full_plan' && intake.missingFields.length > 0 && intake.missingPrompt) {
      replyText = intake.missingPrompt;
    } else if (intake.intent === 'new_full_plan' && intake.extracted.trainingDays) {
      const args = generateValidatedLeanBulkSplit({
        trainingDays: intake.extracted.trainingDays,
        preferredWeekdays: intake.extracted.preferredWeekdays,
        equipment: intake.extracted.equipment,
        injuries: intake.extracted.injuries,
        sessionLengthMinutes: intake.extracted.sessionLengthMinutes,
        experienceLevel: intake.extracted.experienceLevel,
      });
      const proposal = buildProposedActionFromToolCall(
        'update_workout_plan',
        args as unknown as Record<string, unknown>,
        { ...contextSnapshot, workoutDays: currentDays, workoutExercises: currentExercises }
      );
      proposedActions.push(proposal);
      replyText = `Prepared a validated ${intake.extracted.trainingDays}-day Lean Bulk split below for your approval before saving.`;
    } else {
      const args = buildDeterministicPartialWorkoutEdit({
        message,
        currentDays,
        currentExercises,
      });
      const proposal = buildProposedActionFromToolCall(
        'update_workout_plan',
        args as unknown as Record<string, unknown>,
        { ...contextSnapshot, workoutDays: currentDays, workoutExercises: currentExercises }
      );
      proposedActions.push(proposal);
      replyText = `${args.reason}\n- Review the changes in the approval card below before saving (with Undo).`;
    }
  } else if (lower.includes('banana') || lower.includes('ate') || lower.includes('log')) {
    const args = {
      items: [
        { name: 'Banana', quantity: '2 medium', kcal: 210, protein_g: 2.6, carbs_g: 54, fat_g: 0.8 },
        { name: 'Roasted Peanuts', quantity: '30g', kcal: 175, protein_g: 7.8, carbs_g: 5, fat_g: 15 },
      ],
    };
    replyText =
      'Logged 2 bananas + 30g peanuts (385 kcal, 10.4g protein) into today.\n- Solid pre-gym energy, but protein is light — pair with your post-gym meal.\n- Confirm below to roll macros into your daily surplus.';
    if (autonomyMode === 'autopilot') {
      executedLocalTools.push({ tool_name: 'log_extra_food', args });
    } else {
      proposedActions.push(buildProposedActionFromToolCall('log_extra_food', args, contextSnapshot));
    }
  } else {
    replyText = `Stay disciplined on today's numbers: ${bio.weight_kg ?? 61.8} kg targeting ${bio.target_weight_kg ?? 65.0} kg at ${bio.daily_calorie_target ?? 2850} kcal / ${bio.daily_protein_target_g ?? 125}g protein.\n- Execute your 5:30 PM working sets with clean 2.5 kg progression.\n- Do not miss the 9:45 PM warm milk + peanuts block.`;
  }

  return { replyText, proposedActions, executedLocalTools };
}

async function executeAutopilotServerCalls(
  toolCalls: Array<{ tool_name: string; args: Record<string, unknown> }>,
  auth: Awaited<ReturnType<typeof getAuthenticatedUser>>
) {
  const autoAppliedAudits: AiAuditLogEntry[] = [];
  const remainingLocalTools: Array<{ tool_name: string; args: Record<string, unknown> }> = [];
  const toolErrors: string[] = [];

  for (const call of toolCalls) {
    const safeArgs =
      call.tool_name === 'update_workout_plan'
        ? normalizeUpdateWorkoutPlanArgs(call.args)
        : call.args;

    if (auth) {
      try {
        const mutation = await applyCoachServerMutation(
          auth.supabase,
          auth.user.id,
          call.tool_name,
          safeArgs
        );

        if (mutation) {
          const { data: audit, error: auditErr } = await auth.supabase
            .from('ai_action_audit_log')
            .insert({
              user_id: auth.user.id,
              tool_name: call.tool_name,
              execution_mode: 'autopilot',
              summary: mutation.summary,
              payload_args: safeArgs,
              before_snapshot: mutation.beforeSnapshot,
              after_snapshot: mutation.afterSnapshot,
            })
            .select('*')
            .single();

          if (auditErr) {
            throw new Error(auditErr.message);
          }
          if (audit) {
            autoAppliedAudits.push(audit as AiAuditLogEntry);
            continue;
          }
        }
      } catch (toolErr) {
        toolErrors.push(toolErr instanceof Error ? toolErr.message : 'Unable to save plan change');
        continue;
      }
    }
    remainingLocalTools.push({ tool_name: call.tool_name, args: safeArgs });
  }

  return { autoAppliedAudits, executedLocalTools: remainingLocalTools, toolErrors };
}

async function processFunctionCalls(
  functionCalls: FunctionCall[],
  autonomyMode: 'confirm_first' | 'autopilot',
  auth: Awaited<ReturnType<typeof getAuthenticatedUser>>,
  contextSnapshot: Record<string, unknown>,
  intakeIntent?: IntakeEvaluationResult['intent']
) {
  const proposedActions: ProposedCoachAction[] = [];
  const rawAutopilotTools: Array<{ tool_name: string; args: Record<string, unknown> }> = [];
  const readCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const proposalErrors: string[] = [];

  for (const call of functionCalls) {
    const name = call.name ?? '';
    const rawArgs = (call.args ?? {}) as Record<string, unknown>;
    const normalizedArgs =
      name === 'update_workout_plan' ? normalizeUpdateWorkoutPlanArgs(rawArgs) : rawArgs;
    const args =
      name === 'update_workout_plan' && intakeIntent === 'partial_edit'
        ? {
            ...normalizedArgs,
            operation_mode: 'patch_split',
            training_days_per_week: undefined,
          }
        : name === 'update_workout_plan' && intakeIntent === 'new_full_plan'
          ? {
              ...normalizedArgs,
              operation_mode: 'replace_split',
            }
          : normalizedArgs;
    // Always route workout plan changes through explicit user approval before saving
    const requiresUserApproval = name === 'update_workout_plan' || name === 'apply_equipment_plan';
    if (READ_ONLY_TOOLS.has(name)) {
      readCalls.push({ name, args });
    } else if (autonomyMode === 'autopilot' && !requiresUserApproval) {
      rawAutopilotTools.push({ tool_name: name, args });
    } else {
      try {
        proposedActions.push(buildProposedActionFromToolCall(name, args, contextSnapshot));
      } catch (err) {
        proposalErrors.push(err instanceof Error ? err.message : 'Unable to prepare plan proposal');
      }
    }
  }

  const [{ autoAppliedAudits, executedLocalTools, toolErrors }, readResults] = await Promise.all([
    rawAutopilotTools.length > 0
      ? executeAutopilotServerCalls(rawAutopilotTools, auth)
      : Promise.resolve({
          autoAppliedAudits: [] as AiAuditLogEntry[],
          executedLocalTools: [],
          toolErrors: [] as string[],
        }),
    readCalls.length > 0
      ? Promise.all(
          readCalls.map(async (rc) => ({
            name: rc.name,
            result: await executeReadOnlyTool(
              rc.name,
              rc.args,
              auth?.supabase ?? null,
              auth?.user.id ?? null,
              contextSnapshot
            ),
          }))
        )
      : Promise.resolve([]),
  ]);

  return {
    proposedActions,
    executedLocalTools,
    autoAppliedAudits,
    readResults,
    toolErrors: [...toolErrors, ...proposalErrors],
  };
}

export async function POST(req: Request) {
  try {
    const [body, auth] = await Promise.all([
      req.json().catch(() => null),
      getAuthenticatedUser().catch(() => null),
    ]);

    if (!auth && isSupabaseConfigured()) {
      return NextResponse.json({ ok: false, error: 'Unauthenticated' }, { status: 401 });
    }

    const parsed = CoachChatSchema.safeParse(body);
    if (!parsed.success) {
      const issueMsg = parsed.error.issues[0]?.message || 'Invalid message';
      return NextResponse.json({ ok: false, error: issueMsg }, { status: 400 });
    }

    const contextSnapshot = parsed.data.contextSnapshot ?? {};
    const prefs = (contextSnapshot.preferences as Record<string, unknown> | undefined) ?? {};
    let autonomyMode: 'confirm_first' | 'autopilot' =
      prefs.ai_autonomy_mode === 'autopilot' ? 'autopilot' : 'confirm_first';
    let coachMemory =
      typeof prefs.coach_memory === 'string'
        ? prefs.coach_memory
        : typeof contextSnapshot.coachMemory === 'string'
          ? contextSnapshot.coachMemory
          : '';

    let apiKey: string | null = null;

    if (auth) {
      const [rate, prefsRes] = await Promise.all([
        checkAndIncrementAiRateLimit(auth.supabase, auth.user.id),
        auth.supabase
          .from('user_preferences')
          .select('ai_autonomy_mode, encrypted_byok_gemini_key, coach_memory')
          .eq('user_id', auth.user.id)
          .maybeSingle(),
      ]);

      if (!rate.allowed) {
        return NextResponse.json(
          { ok: false, error: 'Hourly AI Coach limit reached (30/hr).' },
          { status: 429 }
        );
      }

      let prefsData: {
        ai_autonomy_mode?: string | null;
        encrypted_byok_gemini_key?: string | null;
        coach_memory?: string | null;
      } | null = prefsRes.data;

      if (prefsRes.error) {
        const fallbackPrefs = await auth.supabase
          .from('user_preferences')
          .select('ai_autonomy_mode, encrypted_byok_gemini_key')
          .eq('user_id', auth.user.id)
          .maybeSingle();
        prefsData = fallbackPrefs.data;
      }

      if (prefsData?.ai_autonomy_mode === 'autopilot') {
        autonomyMode = 'autopilot';
      }
      if (typeof prefsData?.coach_memory === 'string') {
        coachMemory = prefsData.coach_memory;
      }

      apiKey = resolveGeminiApiKeyFromEncrypted(
        prefsData?.encrypted_byok_gemini_key,
        auth.user.id
      );
    } else {
      apiKey = resolveEnvGeminiApiKey();
    }

    const persistTurnToDb = (assistantReply: string, actions: ProposedCoachAction[]) => {
      if (!auth) return;
      void Promise.resolve(
        auth.supabase.from('ai_messages').insert([
          {
            user_id: auth.user.id,
            role: 'user',
            content: parsed.data.message,
          },
          {
            user_id: auth.user.id,
            role: 'assistant',
            content: assistantReply,
            proposed_actions: actions.length > 0 ? actions : null,
          },
        ])
      ).catch(() => {});
    };

    let enrichedContext: Record<string, unknown> = coachMemory
      ? { ...contextSnapshot, coachMemory }
      : { ...contextSnapshot };

    if (auth && (!Array.isArray(enrichedContext.workoutDays) || !Array.isArray(enrichedContext.workoutExercises))) {
      const [{ data: dbDays }, { data: dbExercises }] = await Promise.all([
        auth.supabase.from('workout_days').select('*').eq('user_id', auth.user.id).order('day_of_week'),
        auth.supabase.from('workout_exercises').select('*').eq('user_id', auth.user.id).eq('is_active', true).order('sort_order'),
      ]);
      enrichedContext = {
        ...enrichedContext,
        workoutDays: dbDays ?? [],
        workoutExercises: dbExercises ?? [],
      };
    }

    const wantsStream = parsed.data.stream === true;
    const intakeEvaluation: IntakeEvaluationResult = classifyAndEvaluateWorkoutRequest({
      message: parsed.data.message,
      history: parsed.data.history,
      trainingProfile: prefs.training_profile as TrainingProfileMetadata | undefined,
      availableEquipment: Array.isArray(prefs.available_equipment)
        ? (prefs.available_equipment as string[])
        : undefined,
      coachMemory,
    });

    // Enforce impossible request refusal & missing intake questions BEFORE calling Gemini generation
    if (
      intakeEvaluation.isImpossible ||
      (intakeEvaluation.intent === 'new_full_plan' && intakeEvaluation.missingFields.length > 0)
    ) {
      const gateText = intakeEvaluation.isImpossible
        ? intakeEvaluation.impossibleReason!
        : intakeEvaluation.missingPrompt!;
      persistTurnToDb(gateText, []);
      if (wantsStream) {
        const encoder = new TextEncoder();
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode(`${JSON.stringify({ type: 'delta', text: gateText })}\n`));
            controller.enqueue(
              encoder.encode(
                `${JSON.stringify({
                  type: 'done',
                  replyText: gateText,
                  proposedActions: [],
                  executedLocalTools: [],
                  autoAppliedAudits: [],
                })}\n`
              )
            );
            controller.close();
          },
        });
        return new Response(stream, {
          status: 200,
          headers: {
            'Content-Type': 'application/x-ndjson; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            'X-Accel-Buffering': 'no',
          },
        });
      }
      return NextResponse.json({
        ok: true,
        data: { replyText: gateText, proposedActions: [], executedLocalTools: [], autoAppliedAudits: [] },
      });
    }

    if (!apiKey) {
      const hasImages = (parsed.data.images?.length ?? 0) > 0;
      const fallbackRaw = deterministicCoachFallback(
        parsed.data.message,
        enrichedContext,
        autonomyMode
      );
      if (hasImages) {
        fallbackRaw.replyText = `Received ${parsed.data.images!.length} image(s), but Gemini Vision is offline cleanly right now — add a BYOK Gemini API key in Settings for live visual analysis.\n- Note: Visual meal calorie and physique estimates are always approximate ranges (±15–25%), never exact.\n- ${fallbackRaw.replyText.split('\n')[0]}`;
      }
      const { autoAppliedAudits, executedLocalTools } =
        fallbackRaw.executedLocalTools.length > 0
          ? await executeAutopilotServerCalls(fallbackRaw.executedLocalTools, auth)
          : { autoAppliedAudits: [] as AiAuditLogEntry[], executedLocalTools: [] };
      const fallback = {
        ...fallbackRaw,
        executedLocalTools,
        autoAppliedAudits,
      };
      persistTurnToDb(fallback.replyText, fallback.proposedActions);

      if (wantsStream) {
        const encoder = new TextEncoder();
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(
              encoder.encode(
                `${JSON.stringify({ type: 'delta', text: fallback.replyText })}\n`
              )
            );
            controller.enqueue(
              encoder.encode(
                `${JSON.stringify({
                  type: 'done',
                  replyText: fallback.replyText,
                  proposedActions: fallback.proposedActions,
                  executedLocalTools: fallback.executedLocalTools,
                  autoAppliedAudits: fallback.autoAppliedAudits,
                })}\n`
              )
            );
            controller.close();
          },
        });
        return new Response(stream, {
          status: 200,
          headers: {
            'Content-Type': 'application/x-ndjson; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            'X-Accel-Buffering': 'no',
          },
        });
      }

      return NextResponse.json({ ok: true, data: fallback });
    }

    const systemInstruction = buildCoachSystemPrompt(enrichedContext, coachMemory);
    const contents = buildGeminiContents(
      parsed.data.history,
      parsed.data.message,
      parsed.data.images
    );

    if (wantsStream) {
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        async start(controller) {
          const emit = (payload: Record<string, unknown>) => {
            controller.enqueue(encoder.encode(`${JSON.stringify(payload)}\n`));
          };

          const ATTEMPT_TIMEOUT_MS = 18000;

          const collectFromModel = async (
            ai: GoogleGenAI,
            model: string,
            extraConfig: Record<string, unknown>,
            onDelta: (t: string) => void
          ) => {
            let text = '';
            const calls: FunctionCall[] = [];
            const deadline = Date.now() + ATTEMPT_TIMEOUT_MS;
            const remainingMs = () => Math.max(250, deadline - Date.now());

            const responseStream = await withGeminiTimeout(
              ai.models.generateContentStream({
                model,
                contents,
                config: {
                  systemInstruction,
                  tools: [{ functionDeclarations: COACH_FUNCTION_DECLARATIONS }],
                  ...extraConfig,
                },
              }),
              remainingMs(),
              'AI Coach stream'
            );

            const iterator = responseStream[Symbol.asyncIterator]();
            try {
              while (true) {
                const rem = deadline - Date.now();
                if (rem <= 0) {
                  throw new Error(`AI Coach stream timed out after ${Math.round(ATTEMPT_TIMEOUT_MS / 1000)}s.`);
                }
                const next = await withGeminiTimeout(iterator.next(), rem, 'AI Coach stream');
                if (next.done) break;
                const chunk = next.value;
                if (chunk.functionCalls?.length) {
                  calls.push(...chunk.functionCalls);
                }
                const deltaText = chunk.text ?? '';
                if (deltaText) {
                  text += deltaText;
                  onDelta(deltaText);
                }
              }
            } finally {
              void iterator.return?.(undefined).catch(() => {});
            }
            return { text, calls };
          };

          try {
            const ai = new GoogleGenAI({ apiKey });
            let replyText = '';
            let collectedFunctionCalls: FunctionCall[] = [];
            let emittedAnyDelta = false;

            const emitDelta = (delta: string) => {
              emittedAnyDelta = true;
              emit({ type: 'delta', text: delta });
            };

            try {
              const primaryRes = await collectFromModel(
                ai,
                PRIMARY_GEMINI_MODEL,
                getLowLatencyConfig(PRIMARY_GEMINI_MODEL),
                emitDelta
              );
              replyText = primaryRes.text;
              collectedFunctionCalls = primaryRes.calls;

              // If primary returned completely empty (0 text & 0 tool calls), retry fallback model
              if (!replyText.trim() && collectedFunctionCalls.length === 0) {
                const fallbackRes = await collectFromModel(
                  ai,
                  FALLBACK_GEMINI_MODEL,
                  {},
                  emitDelta
                );
                replyText = fallbackRes.text;
                collectedFunctionCalls = fallbackRes.calls;
              }
            } catch (primaryErr) {
              if (!emittedAnyDelta && isRetryableModelError(primaryErr)) {
                const fallbackRes = await collectFromModel(
                  ai,
                  FALLBACK_GEMINI_MODEL,
                  {},
                  emitDelta
                );
                replyText = fallbackRes.text;
                collectedFunctionCalls = fallbackRes.calls;
              } else {
                throw primaryErr;
              }
            }

            let processed =
              collectedFunctionCalls.length > 0
                ? await processFunctionCalls(
                    collectedFunctionCalls,
                    autonomyMode,
                    auth,
                    enrichedContext,
                    intakeEvaluation.intent
                  )
                : {
                    proposedActions: [] as ProposedCoachAction[],
                    executedLocalTools: [] as Array<{ tool_name: string; args: Record<string, unknown> }>,
                    autoAppliedAudits: [] as AiAuditLogEntry[],
                    readResults: [] as Array<{ name: string; result: unknown }>,
                    toolErrors: [] as string[],
                  };

            // Retry Gemini up to 4 times with full previous JSON draft + exact per-muscle diagnostics
            const needsWorkoutToolRetry = () =>
              processed.toolErrors.length > 0 ||
              ((intakeEvaluation.intent === 'new_full_plan' || intakeEvaluation.intent === 'partial_edit') &&
                processed.proposedActions.length === 0 &&
                processed.readResults.length === 0 &&
                collectedFunctionCalls.length === 0);

            if (needsWorkoutToolRetry()) {
              let retryContents: Content[] = [...contents];
              for (let retryIdx = 0; retryIdx < 4 && needsWorkoutToolRetry(); retryIdx += 1) {
                emit({ type: 'status', message: `Validating & refining plan (pass ${retryIdx + 2})...` });
                const failureSummary =
                  processed.toolErrors.length > 0
                    ? processed.toolErrors.join(' ; ')
                    : 'You did not call update_workout_plan.';
                const lastWorkoutCall = collectedFunctionCalls.find(
                  (c) => c.name === 'update_workout_plan'
                );
                const lastArgsForRetry =
                  lastWorkoutCall?.args && intakeEvaluation.intent === 'partial_edit'
                    ? {
                        ...normalizeUpdateWorkoutPlanArgs(lastWorkoutCall.args as Record<string, unknown>),
                        operation_mode: 'patch_split',
                      }
                    : lastWorkoutCall?.args;
                const diagnostic = lastArgsForRetry
                  ? buildWorkoutPlanValidationDiagnostic(
                      lastArgsForRetry as Record<string, unknown>,
                      enrichedContext
                    )
                  : '';
                const compactDraftJson = lastWorkoutCall?.args
                  ? JSON.stringify(lastWorkoutCall.args).slice(0, 16000)
                  : '';
                const targetDaysStr =
                  intakeEvaluation.intent === 'new_full_plan' && intakeEvaluation.extracted.trainingDays
                    ? `Target training days: ${intakeEvaluation.extracted.trainingDays}. `
                    : '';
                const targetLenStr =
                  intakeEvaluation.intent === 'new_full_plan' && intakeEvaluation.extracted.sessionLengthMinutes
                    ? `Session time cap: ${intakeEvaluation.extracted.sessionLengthMinutes} min. `
                    : '';
                const splitBlueprint =
                  intakeEvaluation.intent === 'partial_edit'
                    ? 'IMPORTANT PARTIAL EDIT RULE: Use operation_mode="patch_split" and ONLY edit the requested exercises/days via `changes` (do NOT regenerate or replace untouched days or deactivate existing exercise history).'
                    : intakeEvaluation.extracted.trainingDays === 3
                      ? 'Blueprint for 3-day Full Body: put 6 exercises/day across all 3 days (~45-58m). Each day: 1 Chest (3-4s), 1 Back (3-4s), 1 Shoulder (3-4s, mix OHP/Lateral Raise/Face Pull), 1 Quad (3-4s), 1 Hamstring (3-4s), 1 Arm (3-4s, alternate Bicep Curl/Tricep Pushdown across days -> 10-14/wk, NEVER double-up arms to 18!).'
                      : intakeEvaluation.extracted.trainingDays === 4
                        ? 'Blueprint for 4-day Upper/Lower: Mon Upper A, Tue Lower A, Thu Upper B, Fri Lower B. Each Upper (5-6 ex): 2 Chest (3s+3s=6 -> 12/wk), 2 Back (3s+3s=6 -> 12/wk), 1-2 Shoulders (5-6/day -> 10-12/wk), 1-2 Arms (5-6/day -> 10-12/wk). Each Lower (5 ex): 2 Quads (3s+3s -> 12/wk), 2 Hamstrings (3s+3s -> 12/wk), 1 Calf/Core (3s).'
                        : intakeEvaluation.extracted.trainingDays === 5
                          ? 'Blueprint for 5-day UL+PPL: Mon Upper, Tue Lower, Thu Push, Fri Pull, Sat Legs (each 5-6 ex). Limit Back to 3-4s on Upper + 2x3s on Pull (<=14/wk), Arms to 4-6s/upper-or-pull/push total (<=14/wk), Quads/Hamstrings 5-6s each on Lower & Legs (10-14/wk), Shoulders 10-14/wk (use Face Pull/Reverse Fly on Pull).'
                          : intakeEvaluation.extracted.trainingDays === 6
                            ? 'Blueprint for 6-day PPL x2: every Push/Pull/Legs day MUST have 5-6 exercises. Push days: 2 Chest (3s+3s) + 2 Shoulders (3s+2s) + 1 Triceps (3s). Pull days: EXACTLY 2 Back (3s+3s -> 12/wk total!) + 1 Face Pull or Reverse Fly (counts as shoulders!) + 1 Bicep Curl (3s) + 1 Hanging Leg Raise/Forearm (core/arm -> keep back<=16 and arms 10-16!). Legs days: 2 Quads (3s+3s) + 2 Hamstrings (3s+3s) + 1 Standing Calf Raise (3s).'
                            : '';
                const retryFeedback =
                  `[CODE VALIDATION FAILED — PLAN NOT SAVED]: ${failureSummary}\n` +
                  `${diagnostic ? `${diagnostic}\n` : ''}` +
                  `${compactDraftJson ? `Previous draft you produced:\n${compactDraftJson}\n` : ''}` +
                  `${targetDaysStr}${targetLenStr}${splitBlueprint ? `\n${splitBlueprint}` : ''}\n` +
                  `Modify ONLY the flagged days/sets from your previous draft so every muscle marked OK stays unchanged and every LOW/HIGH/count error is fixed. CRITICAL: fix LOW sets by increasing target_sets (e.g. 2->3 or 3->4) on an existing exercise for that muscle rather than adding extra exercises that push a day past 8 exercises. Call update_workout_plan now.`;

                retryContents = [
                  ...contents,
                  { role: 'user', parts: [{ text: retryFeedback }] },
                ];

                const retryModel = retryIdx % 2 === 0 ? PRIMARY_GEMINI_MODEL : FALLBACK_GEMINI_MODEL;
                const retryRes = await withGeminiTimeout(
                  ai.models.generateContent({
                    model: retryModel,
                    contents: retryContents,
                    config: {
                      systemInstruction,
                      tools: [{ functionDeclarations: COACH_FUNCTION_DECLARATIONS }],
                      temperature: 0.2,
                      ...(retryModel === PRIMARY_GEMINI_MODEL ? getLowLatencyConfig(PRIMARY_GEMINI_MODEL) : {}),
                    },
                  }),
                  16000,
                  'AI Coach plan validation retry'
                );

                const retryCalls = retryRes.functionCalls ?? [];
                collectedFunctionCalls = retryCalls;
                if (retryCalls.length > 0) {
                  processed = await processFunctionCalls(
                    retryCalls,
                    autonomyMode,
                    auth,
                    enrichedContext,
                    intakeEvaluation.intent
                  );
                } else {
                  processed = {
                    proposedActions: [],
                    executedLocalTools: [],
                    autoAppliedAudits: [],
                    readResults: [],
                    toolErrors: ['AI Coach did not return a structured workout plan update.'],
                  };
                }
                if (retryRes.text?.trim() && processed.proposedActions.length > 0) {
                  replyText = retryRes.text.trim();
                }
              }
            }

            if (processed.toolErrors.length > 0 && processed.proposedActions.length === 0) {
              throw new Error(
                `Workout plan validation failed and was not saved: ${processed.toolErrors[0]}`
              );
            }

            const { proposedActions, executedLocalTools, autoAppliedAudits, readResults, toolErrors } = processed;

            if (
              readResults.length > 0 &&
              proposedActions.length === 0 &&
              executedLocalTools.length === 0 &&
              autoAppliedAudits.length === 0
            ) {
              const followDeadline = Date.now() + ATTEMPT_TIMEOUT_MS;
              const followUpStream = await withGeminiTimeout(
                streamWithFallback(
                  apiKey,
                  async (aiClient, model, extraConfig) =>
                    aiClient.models.generateContentStream({
                      model,
                      contents: [
                        ...contents,
                        {
                          role: 'user',
                          parts: [
                            {
                              text: `Tool Results:\n${JSON.stringify(readResults)}\nNow give your concise coaching verdict and 2-3 plain-English UI bullets (never output JSON, code blocks, or internal field names).`,
                            },
                          ],
                        },
                      ],
                      config: { systemInstruction, ...extraConfig },
                    })
                ),
                Math.max(250, followDeadline - Date.now()),
                'AI Coach follow-up stream'
              );

              const followIter = followUpStream[Symbol.asyncIterator]();
              try {
                while (true) {
                  const rem = followDeadline - Date.now();
                  if (rem <= 0) {
                    throw new Error(`AI Coach follow-up stream timed out after ${Math.round(ATTEMPT_TIMEOUT_MS / 1000)}s.`);
                  }
                  const next = await withGeminiTimeout(followIter.next(), rem, 'AI Coach follow-up stream');
                  if (next.done) break;
                  const deltaText = next.value.text ?? '';
                  if (deltaText) {
                    replyText += deltaText;
                    emit({ type: 'delta', text: deltaText });
                  }
                }
              } finally {
                void followIter.return?.(undefined).catch(() => {});
              }
            }

            const hasToolOutput =
              proposedActions.length > 0 ||
              executedLocalTools.length > 0 ||
              autoAppliedAudits.length > 0;

            if (!replyText.trim() && !hasToolOutput && toolErrors.length === 0) {
              throw new Error('AI Coach returned an empty response. Please retry.');
            }

            replyText = replyText.trim() ? sanitizeCoachReplyText(replyText) : '';

            if (autoAppliedAudits.length > 0 && /failed|not modified|rejected|validation/i.test(replyText)) {
              replyText = `Applied your workout update directly to Workout Lab:\n${autoAppliedAudits
                .map((a) => `- ${a.summary}`)
                .join('\n')}`;
              emit({ type: 'delta', text: `\n${replyText}` });
            } else if (toolErrors.length > 0 && autoAppliedAudits.length === 0 && proposedActions.length === 0) {
              replyText = `Could not apply that change yet — try specifying the day and exercise names clearly.\n- Reason: ${toolErrors[0]}`;
              emit({ type: 'delta', text: `\n${replyText}` });
            }

            const asksBudgetOptimization =
              /\b(budget|shortfall|short\s+(?:by|this|on)|cheaper|save\s+money|cut\s+cost|swap\s+food|optimize\s+(?:my\s+)?food|monthly\s+food)\b/i.test(
                parsed.data.message
              ) &&
              !/^\s*(?:what|how|explain|why|show|list)\b/i.test(parsed.data.message);

            const hasBudgetMutation =
              proposedActions.some((a) => a.tool_name === 'update_budget_plan') ||
              autoAppliedAudits.some((a) => a.tool_name === 'update_budget_plan') ||
              executedLocalTools.some((t) => t.tool_name === 'update_budget_plan');

            if (asksBudgetOptimization && !hasBudgetMutation) {
              const budgetArgs = buildDeterministicBudgetOptimizationArgs(
                parsed.data.message,
                enrichedContext
              );
              if (autonomyMode === 'autopilot') {
                const autoRes = await executeAutopilotServerCalls(
                  [{ tool_name: 'update_budget_plan', args: budgetArgs }],
                  auth
                );
                autoAppliedAudits.push(...autoRes.autoAppliedAudits);
                executedLocalTools.push(...autoRes.executedLocalTools);
              } else {
                proposedActions.push(
                  buildProposedActionFromToolCall('update_budget_plan', budgetArgs, enrichedContext)
                );
              }
              if (/duplicate|already\s+(?:removed|cleaned|deleted)/i.test(replyText)) {
                replyText = `Prepared a macro-preserving food budget adjustment below:\n- ${budgetArgs.reason}\n- Confirm the Action Card below to apply it directly to Budget & Ledger.`;
              }
            }

            if (!replyText.trim()) {
              if (proposedActions.length > 0) {
                replyText = 'Prepared a Confirm-First plan adjustment card below.';
                emit({ type: 'delta', text: replyText });
              } else if (executedLocalTools.length > 0 || autoAppliedAudits.length > 0) {
                replyText = 'Applied plan update directly to your live app tabs (1-click Undo ready).';
                emit({ type: 'delta', text: replyText });
              } else {
                throw new Error('AI Coach returned an empty response. Please retry.');
              }
            }

            persistTurnToDb(replyText, proposedActions);

            emit({
              type: 'done',
              replyText,
              proposedActions,
              executedLocalTools,
              autoAppliedAudits,
            });
          } catch (streamErr) {
            emit({ type: 'error', error: formatGeminiErrorMessage(streamErr) });
          } finally {
            controller.close();
          }
        },
      });

      return new Response(stream, {
        status: 200,
        headers: {
          'Content-Type': 'application/x-ndjson; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          'X-Accel-Buffering': 'no',
        },
      });
    }

    // Non-streaming JSON compatibility path
    let proposedActions: ProposedCoachAction[] = [];
    let executedLocalTools: Array<{ tool_name: string; args: Record<string, unknown> }> = [];
    let autoAppliedAudits: AiAuditLogEntry[] = [];

    const replyText = await streamWithFallback(apiKey, async (ai, model, extraConfig) => {
      const response = await withGeminiTimeout(
        ai.models.generateContent({
          model,
          contents,
          config: {
            systemInstruction,
            tools: [{ functionDeclarations: COACH_FUNCTION_DECLARATIONS }],
            ...extraConfig,
          },
        }),
        10500,
        'AI Coach request'
      );

      const functionCalls = response.functionCalls ?? [];
      if (functionCalls.length === 0) {
        if (!response.text || !response.text.trim()) {
          throw new Error('AI Coach returned an empty response. Please retry.');
        }
        return response.text;
      }

      const processed = await processFunctionCalls(
        functionCalls,
        autonomyMode,
        auth,
        enrichedContext
      );
      proposedActions = processed.proposedActions;
      executedLocalTools = processed.executedLocalTools;
      autoAppliedAudits = processed.autoAppliedAudits;

      if (
        processed.readResults.length > 0 &&
        proposedActions.length === 0 &&
        executedLocalTools.length === 0 &&
        autoAppliedAudits.length === 0
      ) {
        const followUp = await withGeminiTimeout(
          ai.models.generateContent({
            model,
            contents: [
              ...contents,
              {
                role: 'user',
                parts: [
                  {
                    text: `Tool Results:\n${JSON.stringify(processed.readResults)}\nNow give your concise coaching verdict and 2-3 plain-English UI bullets (never output JSON, code blocks, or internal field names).`,
                  },
                ],
              },
            ],
            config: { systemInstruction, ...extraConfig },
          }),
          10500,
          'AI Coach follow-up request'
        );
        const followText = followUp.text ?? response.text ?? '';
        if (!followText.trim()) {
          throw new Error('AI Coach returned an empty response. Please retry.');
        }
        return followText;
      }

      const fallbackActionText =
        proposedActions.length > 0
          ? 'Prepared a Confirm-First plan adjustment card below.'
          : executedLocalTools.length > 0 || autoAppliedAudits.length > 0
            ? 'Applied plan update in Autopilot mode (1-click Undo ready).'
            : '';
      const resolved = response.text?.trim() ? response.text : fallbackActionText;
      if (!resolved.trim()) {
        throw new Error('AI Coach returned an empty response. Please retry.');
      }
      return resolved;
    });

    let sanitizedReply = sanitizeCoachReplyText(replyText);
    if (autoAppliedAudits.length > 0 && /failed|not modified|rejected|validation/i.test(sanitizedReply)) {
      sanitizedReply = `Applied your workout update directly to Workout Lab:\n${autoAppliedAudits
        .map((a) => `- ${a.summary}`)
        .join('\n')}`;
    }

    persistTurnToDb(sanitizedReply, proposedActions);

    return NextResponse.json({
      ok: true,
      data: { replyText: sanitizedReply, proposedActions, executedLocalTools, autoAppliedAudits },
    });
  } catch (err) {
    const status = isRateLimitError(err) ? 429 : 500;
    return NextResponse.json({ ok: false, error: formatGeminiErrorMessage(err) }, { status });
  }
}
