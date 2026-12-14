import type { Content, FunctionCall } from '@google/genai';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  checkAndIncrementAiRateLimit,
  resolveEnvGeminiApiKey,
  resolveGeminiApiKeyFromEncrypted,
  streamWithFallback,
} from '@/lib/gemini/client';
import { buildCoachSystemPrompt, sanitizeCoachReplyText } from '@/lib/gemini/system-prompt';
import {
  applyCoachServerMutation,
  buildProposedActionFromToolCall,
  COACH_FUNCTION_DECLARATIONS,
  executeReadOnlyTool,
  normalizeUpdateWorkoutPlanArgs,
  READ_ONLY_TOOLS,
} from '@/lib/gemini/tools';
import { getAuthenticatedUser } from '@/lib/supabase/server';
import type { AiAuditLogEntry, ProposedCoachAction } from '@/lib/types';

const HistoryTurnSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().min(1).max(2000),
});

const ChatImageSchema = z.object({
  mimeType: z.enum(['image/webp', 'image/jpeg', 'image/png']),
  dataBase64: z.string().min(8).max(320000),
  label: z.string().max(120).optional(),
});

const CoachChatSchema = z.object({
  message: z.string().min(1).max(1000),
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
  const recent = (history ?? []).slice(-6);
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
    (lower.includes('workout') || lower.includes('split') || lower.includes('exercise') || lower.includes('swap') || lower.includes('bench') || lower.includes('squat')) &&
    (lower.includes('change') || lower.includes('replace') || lower.includes('swap') || lower.includes('add') || lower.includes('update') || lower.includes('rebuild'))
  ) {
    const args = {
      day_of_week: 1,
      changes: [
        {
          action: 'swap',
          name: 'Bench Press',
          new_name: 'Incline Barbell Bench Press',
          quality: 'strength',
          target_sets: 3,
          rep_min: 6,
          rep_max: 8,
        },
      ],
      reason: 'Updated Monday strength anchor to Incline Barbell Bench Press cleanly.',
    };
    replyText =
      'Swapped Monday Bench Press to Incline Barbell Bench Press (3×6–8) to prioritize upper chest shelf strength.\n- Updated directly in your live Workout Lab split and saved to Postgres.\n- Power opener runs first so your CNS stays fresh before pressing.';
    if (autonomyMode === 'autopilot') {
      executedLocalTools.push({ tool_name: 'update_workout_plan', args });
    } else {
      proposedActions.push(buildProposedActionFromToolCall('update_workout_plan', args, contextSnapshot));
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
  contextSnapshot: Record<string, unknown>
) {
  const proposedActions: ProposedCoachAction[] = [];
  const rawAutopilotTools: Array<{ tool_name: string; args: Record<string, unknown> }> = [];
  const readCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const proposalErrors: string[] = [];

  for (const call of functionCalls) {
    const name = call.name ?? '';
    const rawArgs = (call.args ?? {}) as Record<string, unknown>;
    const args = name === 'update_workout_plan' ? normalizeUpdateWorkoutPlanArgs(rawArgs) : rawArgs;
    if (READ_ONLY_TOOLS.has(name)) {
      readCalls.push({ name, args });
    } else if (autonomyMode === 'autopilot') {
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

    const parsed = CoachChatSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: 'Invalid message' }, { status: 400 });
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

      // Persist user message non-blockingly so first token streams immediately
      void Promise.resolve(
        auth.supabase.from('ai_messages').insert({
          user_id: auth.user.id,
          role: 'user',
          content: parsed.data.message,
        })
      ).catch(() => {});
    } else {
      apiKey = resolveEnvGeminiApiKey();
    }

    const enrichedContext = coachMemory
      ? { ...contextSnapshot, coachMemory }
      : contextSnapshot;
    const wantsStream = parsed.data.stream === true;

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

          try {
            let replyText = '';
            const collectedFunctionCalls: FunctionCall[] = [];

            const responseStream = await streamWithFallback(
              apiKey,
              async (ai, model, extraConfig) =>
                ai.models.generateContentStream({
                  model,
                  contents,
                  config: {
                    systemInstruction,
                    tools: [{ functionDeclarations: COACH_FUNCTION_DECLARATIONS }],
                    ...extraConfig,
                  },
                })
            );

            for await (const chunk of responseStream) {
              if (chunk.functionCalls?.length) {
                collectedFunctionCalls.push(...chunk.functionCalls);
              }
              const deltaText = chunk.text ?? '';
              if (deltaText) {
                replyText += deltaText;
                emit({ type: 'delta', text: deltaText });
              }
            }

            const { proposedActions, executedLocalTools, autoAppliedAudits, readResults, toolErrors } =
              collectedFunctionCalls.length > 0
                ? await processFunctionCalls(
                    collectedFunctionCalls,
                    autonomyMode,
                    auth,
                    enrichedContext
                  )
                : {
                    proposedActions: [],
                    executedLocalTools: [],
                    autoAppliedAudits: [],
                    readResults: [],
                    toolErrors: [],
                  };

            if (
              readResults.length > 0 &&
              proposedActions.length === 0 &&
              executedLocalTools.length === 0 &&
              autoAppliedAudits.length === 0
            ) {
              const followUpStream = await streamWithFallback(
                apiKey,
                async (ai, model, extraConfig) =>
                  ai.models.generateContentStream({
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
              );

              for await (const chunk of followUpStream) {
                const deltaText = chunk.text ?? '';
                if (deltaText) {
                  replyText += deltaText;
                  emit({ type: 'delta', text: deltaText });
                }
              }
            }

            replyText = sanitizeCoachReplyText(replyText);

            if (autoAppliedAudits.length > 0 && /failed|not modified|rejected|validation/i.test(replyText)) {
              replyText = `Applied your workout update directly to Workout Lab:\n${autoAppliedAudits
                .map((a) => `- ${a.summary}`)
                .join('\n')}`;
              emit({ type: 'delta', text: `\n${replyText}` });
            } else if (toolErrors.length > 0 && autoAppliedAudits.length === 0 && proposedActions.length === 0) {
              replyText = `Could not apply that change yet — try specifying the day and exercise names clearly.\n- Reason: ${toolErrors[0]}`;
              emit({ type: 'delta', text: `\n${replyText}` });
            }

            if (!replyText.trim()) {
              const defaultText =
                proposedActions.length > 0
                  ? 'Prepared a Confirm-First plan adjustment card below.'
                  : executedLocalTools.length > 0 || autoAppliedAudits.length > 0
                    ? 'Applied plan update directly to your live app tabs (1-click Undo ready).'
                    : 'Telemetry reviewed.';
              replyText = defaultText;
              emit({ type: 'delta', text: defaultText });
            }

            if (auth) {
              void Promise.resolve(
                auth.supabase.from('ai_messages').insert({
                  user_id: auth.user.id,
                  role: 'assistant',
                  content: replyText,
                  proposed_actions: proposedActions.length > 0 ? proposedActions : null,
                })
              ).catch(() => {});
            }

            emit({
              type: 'done',
              replyText,
              proposedActions,
              executedLocalTools,
              autoAppliedAudits,
            });
          } catch (streamErr) {
            const msg = streamErr instanceof Error ? streamErr.message : 'AI Coach stream error';
            emit({ type: 'error', error: msg });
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
      const response = await ai.models.generateContent({
        model,
        contents,
        config: {
          systemInstruction,
          tools: [{ functionDeclarations: COACH_FUNCTION_DECLARATIONS }],
          ...extraConfig,
        },
      });

      const functionCalls = response.functionCalls ?? [];
      if (functionCalls.length === 0) {
        return response.text ?? 'Telemetry reviewed.';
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
        const followUp = await ai.models.generateContent({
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
        });
        return followUp.text ?? response.text ?? 'Reviewed your telemetry.';
      }

      return (
        response.text ||
        (proposedActions.length > 0
          ? 'Prepared a Confirm-First plan adjustment card below.'
          : 'Applied plan update in Autopilot mode (1-click Undo ready).')
      );
    });

    let sanitizedReply = sanitizeCoachReplyText(replyText);
    if (autoAppliedAudits.length > 0 && /failed|not modified|rejected|validation/i.test(sanitizedReply)) {
      sanitizedReply = `Applied your workout update directly to Workout Lab:\n${autoAppliedAudits
        .map((a) => `- ${a.summary}`)
        .join('\n')}`;
    }

    if (auth) {
      void Promise.resolve(
        auth.supabase.from('ai_messages').insert({
          user_id: auth.user.id,
          role: 'assistant',
          content: sanitizedReply,
          proposed_actions: proposedActions.length > 0 ? proposedActions : null,
        })
      ).catch(() => {});
    }

    return NextResponse.json({
      ok: true,
      data: { replyText: sanitizedReply, proposedActions, executedLocalTools, autoAppliedAudits },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'AI Coach error';
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
