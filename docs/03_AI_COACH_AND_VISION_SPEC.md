# 03 — Live AI Performance Coach, Voice & Food Vision Specification

> **Target Agent:** Google Antigravity (AI Orchestration, Tool-Calling, Vision & Voice Implementation)  
> **Cost Target:** ₹0 / month via Google AI Studio **Gemini API Free Tier** (`gemini-flash-lite-latest` primary + `gemini-3.5-flash-lite` fallback) + Native Browser Web Speech API

---

## 1. AI Model & Voice Architecture (Free-Tier Engineering)

1. **Primary Reasoning & Multimodal Models:** `gemini-flash-lite-latest` (primary low-latency model) with automatic fallback to `gemini-3.5-flash-lite` via `@google/genai` SDK (`src/lib/gemini/client.ts`). Note: `gemini-2.5-flash` returns HTTP `404 NOT_FOUND` (`no longer available to new users`) on this key and is no longer referenced in production code.
   - **Why:** Supports structured JSON output, multimodal image+text food/equipment vision, and parallel function calling within `$0/mo` Free Tier limits.
   - **Rate-Limit & Validation Resilience:** Enforces max `30` AI calls/hour per user via Postgres (`ai_rate_limits`), exponential/model fallback on `429`/`503`/timeout, optional encrypted BYOK Gemini key slot, NDJSON streaming with clean UI-only error/retry recovery (`coachErrorsByMsgId`), and up to 4 server-side validation retries for workout splits.
2. **Voice Interaction Loop (₹0/month, 4 Voice Presets):**
   - **Speech-to-Text (STT):** Browser `SpeechRecognition` / `webkitSpeechRecognition` supports both tap-to-dictate and Live Hold-to-Talk (`LOOP` continuous mode), streaming transcript straight into the Coach drawer.
   - **Reasoning & Tool Execution:** Transcript sends to `/api/coach/chat` → Gemini runs with compact live athlete context, `workoutProgressSummary`, `activeWorkoutSplit`, and declared function tools.
   - **Text-to-Speech (TTS):** Uses browser `window.speechSynthesis` across 4 free presets defined in `src/lib/gemini/voice-presets.ts` — **2 Male** (`us_male`, `british_male`) and **2 Female** (`friday_female`, `calm_female`) — with speed presets (`0.95x`, `1.08x`, `1.25x`), optional `/api/coach/tts` HD synthesis, and instant mute/stop barge-in.

---

## 2. Live Athlete Context Injection (System Prompt Grounding)

On every `/api/coach/chat` turn, the server fetches a compact JSON snapshot (~800 tokens) scoped strictly to `auth.uid()` and injects it into the system instruction:

```json
{
  "athlete_biometrics": {
    "age": 21, "height_cm": 176, "current_weight_kg": 61.8, "target_weight_kg": 65.0,
    "weekly_rate_kg": 0.25, "goal_phase": "lean_bulk", "daily_calorie_target": 2850,
    "daily_protein_target_g": 125, "measurements_cm": { "waist": 74, "chest": 94, "arms": 33 }
  },
  "preferences": {
    "weight_unit": "kg", "currency_symbol": "₹", "default_increment_kg": 2.5, "ai_autonomy_mode": "confirm_first"
  },
  "today_status": {
    "date": "2026-12-10", "planned_session": "Upper B (Incline/Lats/Arms)",
    "xp_today": 90, "day_rank": "A-Rank", "calories_logged": 2420, "protein_logged_g": 118,
    "extra_food_kcal": 340, "hydration_ml": 2250
  },
  "milestones_summary": {
    "active_weeks": 3, "recent_3wk_delta_kg": 0.05, "status_flag": "Stalled 3 wks: add ~300 kcal"
  },
  "budget_summary": {
    "food_extras_total": 3246.5, "gym_fee": 1350, "hard_max": 5000, "buffer_remaining": 403.5
  },
  "gear_later_items": ["Creatine monohydrate (250-300g) — unlock after 12 weeks"]
}
```

**Security Rule:** The system prompt explicitly instructs the model that it is a performance coach, never executes raw SQL, never guesses user IDs, and must only call the declared Zod-validated tools below.

---

## 3. AI Coach Tool Registry (Function Declarations)

All tools execute **server-side** with `user_id` bound from the verified Supabase session cookie.

### 3.1 Read-Only Analytical Tools (Always Execute Immediately)
| Tool Name | Parameters | Returns |
| :--- | :--- | :--- |
| `get_recent_checkins` | `{ days: number (1..30) }` | Habit consistency %, missed habit patterns, energy trend, S-Rank count. |
| `get_workout_progression` | `{ exercise_name?: string, weeks?: number }` | Recent sets, working weights, PRs, exercises hitting rep ceilings. |
| `get_budget_breakdown` | `{}` | All active `budget_items`, gym fee, remaining buffer, protein-per-rupee efficiency ranking. |
| `get_biometrics_history` | `{ limit?: number }` | Historical weight, waist/chest/arm measurements, and weekly rate trends. |

### 3.2 Mutating Plan Tools (Governed by Confirm-First vs. Autopilot)
| Tool Name | Parameters | Action Performed |
| :--- | :--- | :--- |
| `adjust_nutrition_targets` | `{ daily_calorie_target, daily_protein_target_g, reason }` | Updates active calorie & protein targets in `athlete_biometrics_log` and auto-updates habit target labels. |
| `update_budget_plan` | `{ changes: [{ item_id?, action: 'add'\|'update'\|'remove', name?, qty_per_month?, unit_price?, notes? }], reason }` | Swaps or adjusts monthly food extras to stay within budget while preserving protein targets. |
| `log_extra_food` | `{ items: [{ name, quantity, kcal, protein_g, carbs_g, fat_g }], log_date, source: 'voice'\|'text' }` | Adds an ad-hoc meal/snack and immediately rolls macros into today's daily check-in totals. |
| `update_exercise_target` | `{ exercise_id, new_working_weight_kg?, new_custom_increment_kg?, rep_min?, rep_max?, reason }` | Updates next session's working weight or custom overload increment for a specific lift. |
| `manage_gear_or_supplement` | `{ action: 'add'\|'promote_to_must'\|'mark_owned', name, priority, est_low?, est_high?, rationale }` | Adds or promotes supplements (e.g., unlocking Creatine Monohydrate after 12 consistent weeks). |
| `update_biometrics_stat` | `{ weight_kg?, waist_cm?, chest_cm?, arms_cm?, age_years?, height_cm? }` | Logs a new biometric checkpoint via chat or voice (e.g., `"Log my morning weight as 62.1 kg"`). |

---

## 4. Dual Autonomy State Machine (`Confirm-First` vs. `Autopilot`)

```mermaid
flowchart LR
  LLM["Gemini proposes mutating tool call(s)"] --> CheckMode{"user_preferences.ai_autonomy_mode"}
  CheckMode -->|"confirm_first"| Card["Persist proposed_actions in ai_messages -> Render Confirm/Dismiss Action Card"]
  Card -->|"User clicks Confirm"| Exec["Execute DB Mutation + Save before/after snapshot in ai_action_audit_log"]
  CheckMode -->|"autopilot"| RiskCheck{"Destructive delete?"}
  RiskCheck -->|"Yes (always confirm)"| Card
  RiskCheck -->|"No (safe plan update)"| Exec
  Exec --> Undo["Render Stamped Card / Toast with 1-Click Undo Button"]
  Undo -->|"User clicks Undo"| Revert["Restore before_snapshot atomically + set reverted_at"]
```

- **Hard Safety Guardrail:** Even in `autopilot` mode, `update_workout_plan` and `apply_equipment_plan` ALWAYS route through **Confirm-First** with a live `Workout plan approval diff` card (`CoachDrawer.tsx`) showing per-day exercise counts, estimated session duration, weekly muscle sets (`chest`, `back`, `shoulders`, `quads`, `hamstrings`, `arms`), `1–3 RIR`, and progression rules before saving.
- **Idempotency & Rollback:** Every mutation stores the exact affected rows in `before_snapshot` JSONB (preserving `quality`, `rest_seconds`, `form_cue`, `sort_order`, `is_active` on `workout_exercises` and full day blocks) before writing, guaranteeing lossless 1-click Undo.

---

## 4.5 Workout Plan Validation & Progress Coaching Rules (Enforced in Code)

1. **Intake & Impossibility Gate (`classifyAndEvaluateWorkoutRequest`):**
   - Before generating a new split, verifies all 5 parameters (`training days`, `experience`, `equipment`, `injuries`, `session length`) and asks concisely if any are missing.
   - Rejects physiologically unrealistic requests (e.g., full-body hypertrophy on `< 75` weekly minutes or `< 25` minute sessions) and suggests a realistic minimum (`2–3 × 40–45 min/week`).
2. **Structural Validator (`validateWeeklyWorkoutPlan` in `src/lib/workout-plan-validator.ts`):**
   - Matches split topology to training days (`2–3`: Full Body, `4`: Upper/Lower, `5–6`: Upper/Lower + Push/Pull/Legs or PPL ×2).
   - Enforces `10–16` weekly hard sets per major muscle (`chest`, `back`, `shoulders`, `quads`, `hamstrings`, `arms`) across `2+` sessions (`<= 10` sets per muscle per session).
   - Enforces `5–8` unique non-duplicate exercises per session (or `4+` when explicitly shortened `<= 40 min`) within the session time limit, each with `rep_min`, `rep_max`, `rest_seconds >= 30s`, `target_rir` (`1–3 RIR`), and `progression_rule`.
   - Separates full replacements (`operation_mode: "replace_split"`) from targeted edits (`operation_mode: "patch_split"`, keeping untouched days and prior logged `workout_sets` intact via non-destructive `is_active: false` retirement and abbreviated token matching such as `db`/`dumbbell` and `bb`/`barbell`).
   - Invalid proposals trigger up to 4 server-side Gemini retries fed with the full prior draft JSON and per-muscle exercise mapping diagnostics (`buildWorkoutPlanValidationDiagnostic`); invalid plans are **never saved**.
3. **Progress Coaching (`buildWorkoutProgressionSummary` in `src/lib/workout-logs.ts`):**
   - Injects summarized working-set trends (`latestDate`, `latestTopWeightKg`, `latestAvgReps`, `trend`, `suggestedNextWeightKg`, `suggestedTargetReps`) directly into Coach context.
   - Refuses to guess when `hasLoggedHistory === false`, cites actual logged sessions when present, recommends next load/reps per progression rule, and never auto-edits the workout plan.

---

## 5. Proactive Scenario Playbooks

The AI Coach runs a lightweight rule-based trigger check on dashboard load (zero LLM tokens until the user clicks a chip or opens the Coach):

1. **Budget Shortfall Optimizer:** Triggered if user mentions tight cash/shortfall or `buffer_remaining < 200`. Coach ranks current items by *grams of protein per ₹10* (Soya chunks > Peanuts > Eggs > Milk > Chicken) and proposes an exact `update_budget_plan` swap (enforced server-side via `buildDeterministicBudgetOptimizationArgs` in `coach/chat/route.ts` when Gemini omits a structured tool call) while maintaining `>=125g` protein.
2. **3-Week Weight Stall Auto-Adjustment:** Triggered when `weekly_milestones` flags `Stalled 3 wks (<= 0.1 kg)`. Proposes `adjust_nutrition_targets(+300 kcal)` using budget-friendly calorie-dense additions (e.g., +30g peanuts + 1 banana + extra rice).
3. **Excess Gain Trim:** Triggered when weekly gain `> 0.5 kg`. Proposes trimming `150–200 kcal` to protect the lean sleeper-build ratio.
4. **12-Week Creatine Readiness:** Triggered once `active_weeks >= 12` and habit consistency `>= 80%`. Proposes `manage_gear_or_supplement(promote_to_must: "Creatine Monohydrate 5g/day")` and updates budget buffer impact.
5. **Office Snack & Hydration Rescue:** Triggered if `4:30 PM Pre-Gym Snack` or `Hydration 3L+` consistency drops below `60%` over 7 days. Suggests adjusting push reminder times or packing snacks the night before.

---

## 6. Extra Food Text & Image Vision Calorie Pipeline

### 6.1 Client-Side Pre-Processing (Zero Storage Bloat)
1. User picks a photo from mobile camera or gallery.
2. Browser `<canvas>` resizes the image to max `1024px` on the longest edge and encodes to `image/webp` at quality `0.78` (target size: `60–140 KB`).
3. Client POSTs compressed image + optional user portion note (e.g., `"half plate"`) to `/api/food/estimate-image`.

### 6.2 Gemini Vision Structured Output Schema
The server enforces Gemini `responseMimeType: "application/json"` with strict schema:

```json
{
  "items": [
    {
      "name": "Masala Dosa (medium, with potato filling)",
      "quantity": "2 pieces",
      "kcal": 540,
      "protein_g": 12.0,
      "carbs_g": 82.0,
      "fat_g": 18.0
    }
  ],
  "total_kcal": 540,
  "total_protein_g": 12.0,
  "total_carbs_g": 82.0,
  "total_fat_g": 18.0,
  "confidence": "medium",
  "portion_note": "Estimated standard restaurant size; adjust if homemade with less oil."
}
```

### 6.3 Automatic Daily Macro Roll-Up
- When the user clicks **Confirm & Log** (after optionally tweaking grams/calories), `/api/food/log` inserts into `extra_food_logs` and recomputes:
  - `today_total_kcal = sum(completed meal_schedule_blocks.estimated_kcal) + sum(extra_food_logs.total_kcal)`
  - `today_total_protein = sum(completed meal_schedule_blocks.estimated_protein_g) + sum(extra_food_logs.total_protein_g)`
- If `today_total_kcal >= daily_calorie_target * 0.95`, the server automatically marks the daily **Surplus** habit `done` (awarding `+20 XP` and triggering the check-off animation). Same for **Protein** (`+20 XP`).
