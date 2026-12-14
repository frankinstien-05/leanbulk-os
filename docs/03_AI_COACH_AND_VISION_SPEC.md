# 03 — Live AI Performance Coach, Voice & Food Vision Specification

> **Target Agent:** Google Antigravity (AI Orchestration, Tool-Calling, Vision & Voice Implementation)  
> **Cost Target:** ₹0 / month via Google AI Studio **Gemini API Free Tier** (`gemini-2.5-flash`) + Native Browser Web Speech API

---

## 1. AI Model & Voice Architecture (Free-Tier Engineering)

1. **Primary Reasoning & Multimodal Model:** `gemini-2.5-flash` via `@google/genai` SDK on Google AI Studio Free Tier.
   - **Why:** Supports structured JSON output, parallel function calling, and multimodal image+text food calorie estimation in a single unified SDK. With only 2 allowlisted users (~20–60 combined calls/day), usage stays well inside the free-tier daily quota.
   - **Rate-Limit Resilience:** Include automatic exponential backoff + fallback to `gemini-2.5-flash-lite` for simple food-text estimation if the primary model returns `429`, plus an optional encrypted BYOK Gemini API key slot in `user_preferences`.
2. **Voice Interaction Loop (₹0/month, Low Latency):**
   - **Speech-to-Text (STT):** Browser `SpeechRecognition` / `webkitSpeechRecognition` streams live interim transcript into the Coach input bar (with fallback to text input on unsupported browsers).
   - **Reasoning & Tool Execution:** Transcript sends to `/api/coach/chat` → `gemini-2.5-flash` runs with live athlete context + tools.
   - **Text-to-Speech (TTS):** Concise spoken summary (<= 2 sentences) plays via `window.speechSynthesis` (selecting a crisp natural English voice) when `ai_voice_tts_enabled` is true, with an instant mute/stop barge-in button.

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

- **Hard Safety Guardrail:** Even in `autopilot` mode, permanently deleting an entire workout day or wiping historical logs always falls back to `Confirm-First`.
- **Idempotency & Rollback:** Every mutation stores the exact affected rows in `before_snapshot` JSONB before writing, guaranteeing lossless 1-click Undo.

---

## 5. Proactive Scenario Playbooks

The AI Coach runs a lightweight rule-based trigger check on dashboard load (zero LLM tokens until the user clicks a chip or opens the Coach):

1. **Budget Shortfall Optimizer:** Triggered if user mentions tight cash or `buffer_remaining < 200`. Coach ranks current items by *grams of protein per ₹10* (Soya chunks > Peanuts > Eggs > Milk > Chicken) and proposes an exact swap (e.g., reducing chicken from `2.5 kg` to `1.5 kg` and increasing soya chunks + eggs to save `₹260–₹400` while maintaining `>=125g` protein).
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
