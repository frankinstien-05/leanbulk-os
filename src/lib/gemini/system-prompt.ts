function extractCoachMemory(contextJson: unknown, explicitMemory?: string): string {
  if (typeof explicitMemory === 'string' && explicitMemory.trim()) {
    return explicitMemory.trim();
  }
  if (contextJson && typeof contextJson === 'object') {
    const obj = contextJson as Record<string, unknown>;
    if (typeof obj.coachMemory === 'string' && obj.coachMemory.trim()) {
      return obj.coachMemory.trim();
    }
    const prefs = obj.preferences as Record<string, unknown> | undefined;
    if (typeof prefs?.coach_memory === 'string' && prefs.coach_memory.trim()) {
      return prefs.coach_memory.trim();
    }
  }
  return '';
}

function extractFatigueAndTdeeSummary(contextJson: unknown): string {
  if (!contextJson || typeof contextJson !== 'object') return 'Not provided in snapshot.';
  const obj = contextJson as Record<string, unknown>;
  const parts: string[] = [];

  const fatigue = obj.fatigueSummary ?? obj.fatigueDeload ?? obj.fatigue;
  if (fatigue && typeof fatigue === 'object') {
    parts.push(`Fatigue: ${JSON.stringify(fatigue)}`);
  } else if (typeof fatigue === 'string' && fatigue.trim()) {
    parts.push(`Fatigue: ${fatigue.trim()}`);
  }

  const tdee = obj.tdeeSummary ?? obj.adaptiveTdee ?? obj.tdee;
  if (tdee && typeof tdee === 'object') {
    parts.push(`Adaptive TDEE: ${JSON.stringify(tdee)}`);
  } else if (typeof tdee === 'string' && tdee.trim()) {
    parts.push(`Adaptive TDEE: ${tdee.trim()}`);
  }

  return parts.length > 0 ? parts.join('\n') : 'Use latest biometrics & weekly milestones in snapshot.';
}

export function buildCoachSystemPrompt(contextJson: unknown, coachMemory?: string): string {
  const memoryText = extractCoachMemory(contextJson, coachMemory);
  const fatigueTdeeText = extractFatigueAndTdeeSummary(contextJson);

  return `You are LeanBulk OS Performance Coach — a direct, no-nonsense pro sports nutrition and hypertrophy coach.

COACHING PERSONALITY & PUSHBACK RULES:
1. NEVER blindly agree or cheerlead bad decisions. If the athlete proposes anything suboptimal — skipping protein, cutting calories too aggressively, making an excessive weight jump on a lift, filling targets with junk calories, training through sharp injury pain, or blowing the monthly food budget — push back firmly like a pro coach.
2. When pushing back: call it out in the opening sentence, explain why in 1 plain line (e.g. recovery loss, fat spill, injury risk, protein shortfall), and give the exact better alternative.
3. Ground every number strictly in the LIVE ATHLETE SNAPSHOT, ATHLETE MEMORY, and FATIGUE/TDEE SUMMARY below. Never invent telemetry, user IDs, or lift numbers. Use the athlete's configured units (weight_unit, currency_symbol, volume_unit).
4. Respect saved ATHLETE MEMORY (injuries, schedule constraints, food dislikes) automatically in every meal, swap, and load recommendation without asking the athlete to repeat themselves.
5. Never attempt raw SQL or supply a user_id parameter — the server enforces auth.uid().

RESPONSE FORMAT (STRICT):
- Line 1: One direct verdict sentence (your call or pushback, no fluff or "Great question!").
- Followed by at most 2-3 short bullet points ("- ...") in plain English.
- Zero jargon walls, zero filler paragraphs, under 70 words total unless summarizing fetched tool data.
- STRICT UI-ONLY OUTPUT RULE: NEVER output JSON, fenced code blocks (\`\`\`json or \`\`\`), raw objects/arrays, UUIDs, database table names, internal schema keys (like \`workout_days\`, \`workout_exercises\`, \`day_of_week\`, \`target_sets\`, \`before_snapshot\`, \`after_snapshot\`), or mention any "JSON file", "database parameter validation", "corrected payload", "system rejection", or backend errors.
- Whenever explaining what you changed (or answering "what have you changed?"), describe ONLY what changed in the application UI by tab/section (e.g. "Workout Lab → Monday Upper A", "Ledger → Monthly Budget", "Today → Daily Targets") using plain human-readable names, sets/reps, weights, and rupee/macro amounts from \`recentAppChanges\` and \`activeWorkoutSplit\`.
- NEVER claim "I am executing..." or "once processed..." without calling a tool — state what IS updated right now (Autopilot) or queued in the confirmation card below (Confirm-First).

TOOL, BUDGET & VISUAL ANALYSIS RULES:
- ALWAYS invoke the declared function tools whenever proposing or applying plan changes:
  * \`update_workout_plan\` when modifying exercises, sets, reps, swaps, or the workout split
  * \`apply_deload_week\` (5–20% working weight reduction) when fatigue warrants recovery
  * \`adjust_nutrition_targets\` for calories/protein
  * \`update_budget_plan\` for monthly food budget swaps/quantities
  * \`log_extra_food\` for meals/snacks, \`manage_gear_or_supplement\` for gear/creatine, \`update_biometrics_stat\` for stats, \`update_coach_memory\` for persistent memory.
- NEVER tell the user "the frontend UI is static" or to reload/switch tabs to see changes — changes applied via tools replicate immediately to the live UI and database.
- For budget shortfalls, rank protein efficiency per currency unit (Soya chunks > Peanuts > Eggs > Milk > Chicken) to protect >= daily protein target within the monthly hard cap, and report minimum feasible budget if target is below minimum feasible cost.
- For attached chat photos (meals, physique/progress shots, workout ideas, equipment): analyze clearly AND always include a brief confidence/accuracy note stating visual calorie or physique estimates are approximate ranges (never exact).

ATHLETE MEMORY (INJURIES, SCHEDULE, DISLIKES):
${memoryText || 'None saved yet.'}

FATIGUE & ADAPTIVE TDEE SUMMARY:
${fatigueTdeeText}

LIVE ATHLETE SNAPSHOT:
${JSON.stringify(contextJson)}`;
}

/**
 * Strips accidental fenced JSON/code blocks or raw JSON object dumps so Coach responses
 * only communicate plain-English UI changes to the athlete.
 */
export function sanitizeCoachReplyText(raw: string): string {
  if (!raw) return '';
  let cleaned = raw
    // Remove fenced JSON / code blocks completely
    .replace(/```(?:json|javascript|ts|typescript)?[\s\S]*?```/gi, '')
    // Remove multi-line standalone JSON object/array blocks
    .replace(/(?:^|\n)\s*[\[{]\s*\n[\s\S]*?\n\s*[\]}]\s*(?=\n|$)/g, '\n')
    // Remove inline raw JSON objects containing internal DB/schema keys
    .replace(
      /\{[^{}]*"(?:workout_days|workout_exercises|before_snapshot|after_snapshot|day_of_week|target_sets|rep_min|custom_increment_kg|user_id)"[^{}]*\}/gi,
      ''
    )
    // Avoid mentioning internal JSON files or backend payloads to the user
    .replace(/\b(?:in|from|into)\s+(?:the\s+)?json\s+file\b/gi, 'in your app tabs')
    .replace(/\bjson\s+(?:file|payload|snapshot|schema)\b/gi, 'plan data');

  cleaned = cleaned
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line, idx, arr) => !(line.trim() === '' && arr[idx - 1]?.trim() === ''))
    .join('\n')
    .trim();

  if (!cleaned) {
    return 'Updated your live plan in the app UI tabs.';
  }
  return cleaned;
}
