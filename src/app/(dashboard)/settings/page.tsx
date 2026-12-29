'use client';

import { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { useRouter } from 'next/navigation';
import {
  Bell,
  BookOpen,
  Brain,
  Download,
  KeyRound,
  LogOut,
  RotateCcw,
  Send,
  Shield,
  Sparkles,
  Square,
  Volume2,
} from 'lucide-react';
import { AppShell } from '@/components/swiss/AppShell';
import { MotionButton } from '@/components/motion/MotionButton';
import { SlidingTabButton, SlidingTabList } from '@/components/motion/SlidingTabs';
import { SWISS_SPRING_LAYOUT } from '@/lib/motion-tokens';
import { useAppData } from '@/lib/store/AppDataProvider';
import { createClient } from '@/lib/supabase/client';
import { sendTestPushNotification, subscribeWebPush } from '@/lib/push-client';
import {
  VOICE_PRESETS,
  clampVoiceRate,
  normalizeVoicePreset,
  playBase64Audio,
  speakWithPreset,
  stopCoachSpeech,
  subscribeCoachSpeechState,
} from '@/lib/gemini/voice-presets';
import type {
  AiVoicePreset,
  CurrencySymbol,
  HeightUnit,
  MeasurementUnit,
  VolumeUnit,
  WeightUnit,
} from '@/lib/types';

export default function SettingsPage() {
  const prefersReduced = useReducedMotion();
  const router = useRouter();
  const {
    snapshot,
    updatePreferences,
    toggleNotificationSchedule,
    seedDefaultNotificationSchedules,
    undoCoachAudit,
    replayTour,
  } = useAppData();

  const prefs = snapshot.preferences;
  const [byokKey, setByokKey] = useState('');
  const [byokSaved, setByokSaved] = useState(false);
  const [coachMemoryDraft, setCoachMemoryDraft] = useState(prefs.coach_memory ?? '');
  const [memoryStatus, setMemoryStatus] = useState<string | null>(null);
  const [pushStatus, setPushStatus] = useState<string | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [testBusy, setTestBusy] = useState(false);
  const [seedBusy, setSeedBusy] = useState(false);
  const [voicePreviewing, setVoicePreviewing] = useState(false);
  const [backupPassphrase, setBackupPassphrase] = useState('');
  const [backupStatus, setBackupStatus] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [passwordStatus, setPasswordStatus] = useState<string | null>(null);

  useEffect(() => {
    setCoachMemoryDraft(prefs.coach_memory ?? '');
  }, [prefs.coach_memory]);

  useEffect(() => {
    return subscribeCoachSpeechState((speaking) => {
      setVoicePreviewing(speaking);
    });
  }, []);

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    if (newPassword.length < 8) {
      setPasswordStatus('Password must be at least 8 characters.');
      return;
    }
    setPasswordStatus('Updating password...');
    try {
      const supabase = createClient();
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;
      setNewPassword('');
      setPasswordStatus('Password updated cleanly.');
    } catch (err) {
      setPasswordStatus(err instanceof Error ? err.message : 'Password update failed.');
    }
  }

  async function handleSignOut() {
    try {
      const supabase = createClient();
      await supabase.auth.signOut();
      router.push('/login');
      router.refresh();
    } catch {
      router.push('/login');
    }
  }

  async function handleSaveByok(e: React.FormEvent) {
    e.preventDefault();
    if (!byokKey.trim()) return;
    await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'byok_gemini_key', apiKey: byokKey.trim() }),
    }).catch(() => {});
    await updatePreferences({ has_byok_gemini_key: true });
    setByokKey('');
    setByokSaved(true);
    setTimeout(() => setByokSaved(false), 3000);
  }

  async function handleSaveCoachMemory(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = coachMemoryDraft.trim().slice(0, 4000);
    await updatePreferences({ coach_memory: cleaned });
    setMemoryStatus('Coach memory saved.');
    setTimeout(() => setMemoryStatus(null), 3000);
  }

  async function handleEnablePush() {
    setPushBusy(true);
    setPushStatus('Syncing Web Push subscription...');
    try {
      const result = await subscribeWebPush();
      setPushStatus(result.message);
      if (result.ok && typeof window !== 'undefined') {
        window.dispatchEvent(new Event('lbos-push-synced'));
      }
    } finally {
      setPushBusy(false);
    }
  }

  async function handleSendTestNotification() {
    setTestBusy(true);
    setPushStatus('Dispatching test notification...');
    try {
      const result = await sendTestPushNotification();
      setPushStatus(result.message);
    } finally {
      setTestBusy(false);
    }
  }

  async function handleSeedFullSchedule() {
    setSeedBusy(true);
    setPushStatus('Syncing 7:00 AM – 10:15 PM reminder cadence...');
    try {
      await seedDefaultNotificationSchedules();
      setPushStatus('Full 7:00 AM – 10:15 PM reminder schedule active.');
    } catch {
      setPushStatus('Failed to sync full schedule.');
    } finally {
      setSeedBusy(false);
    }
  }

  async function handlePreviewVoice() {
    if (voicePreviewing) {
      stopCoachSpeech();
      return;
    }
    const preset: AiVoicePreset = normalizeVoicePreset(prefs.ai_voice_preset);
    const rate = clampVoiceRate(prefs.ai_voice_rate);
    const sampleText =
      preset === 'friday_female'
        ? 'Boss, telemetry looks clean. Stay on your protein target and push progressive overload tonight.'
        : 'Stay locked in. Hit your 125 grams protein target today and add 2.5 kilograms to your incline press next session.';

    if (prefs.ai_hd_voice_enabled) {
      try {
        const res = await fetch('/api/coach/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: sampleText, preset, rate }),
        });
        const json = await res.json().catch(() => null);
        if (json?.ok && json.audioBase64) {
          const played = await playBase64Audio(
            json.audioBase64,
            json.mimeType ?? 'audio/wav',
            rate
          );
          if (played) return;
        }
      } catch {
        // Fall through to browser SpeechSynthesis
      }
    }

    await speakWithPreset(sampleText, preset, rate);
  }

  async function handleExportEncryptedBackup() {
    if (backupPassphrase.length < 8) {
      setBackupStatus('Enter an 8+ character passphrase for ML-KEM-768 hybrid backup encryption.');
      return;
    }
    setBackupStatus('Encrypting with ML-KEM-768 + AES-256-GCM...');
    try {
      const res = await fetch('/api/backup/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passphrase: backupPassphrase, snapshot }),
      });
      const json = await res.json();
      if (!json?.ok || !json.data) throw new Error(json?.error ?? 'Export failed.');

      const blob = new Blob([JSON.stringify(json.data, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `leanbulk-os-backup-${snapshot.todayDate}.lbos.enc.json`;
      a.click();
      URL.revokeObjectURL(url);
      setBackupStatus('Exported PQC-wrapped .lbos.enc.json backup.');
    } catch (err) {
      setBackupStatus(err instanceof Error ? err.message : 'Backup export failed.');
    }
  }

  return (
    <AppShell title="SETTINGS" subtitle="CUSTOMIZATION, PQC SECURITY & AUDIT">
      {/* 0. App Functionality Tutorial Quick Access */}
      <section className="editorial-card rounded bg-light-surface dark:bg-dark-surface p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h2 className="font-headline text-headline-md-mobile uppercase inline-flex items-center gap-1.5">
            <BookOpen className="w-4 h-4 text-light-primary dark:text-dark-primary" />
            APP FUNCTIONALITY TUTORIAL
          </h2>
          <p className="font-body text-body-md text-light-muted dark:text-dark-muted">
            Interactive guide covering what every tab shows and what every button does across Today, Workout, Fuel, Body, Ledger, and Coach.
          </p>
        </div>
        <MotionButton
          type="button"
          magnetic
          outerClassName="shrink-0"
          onClick={replayTour}
          className="tactile-keycap px-4 py-2 rounded-sm bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-mono text-label-sm uppercase inline-flex items-center justify-center gap-1.5"
        >
          <BookOpen className="w-3.5 h-3.5" />
          Open App Tutorial
        </MotionButton>
      </section>

      {/* 1. Units System */}
      <section className="editorial-card rounded bg-light-surface dark:bg-dark-surface p-4 flex flex-col gap-3">
        <h2 className="font-headline text-headline-md-mobile uppercase">UNITS SYSTEM</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <div className="flex flex-col gap-1">
            <span className="font-mono text-label-sm uppercase text-light-muted">WEIGHT</span>
            <SlidingTabList id="settings-weight-tabs" role="group" aria-label="Weight unit" className="editorial-border grid grid-cols-2 rounded-sm bg-light-subtle dark:bg-dark-subtle p-0.5">
              {(['kg', 'lb'] as WeightUnit[]).map((u) => (
                <SlidingTabButton
                  key={u}
                  role="button"
                  active={prefs.weight_unit === u}
                  layoutId="settings-weight-tab"
                  onClick={() => void updatePreferences({ weight_unit: u })}
                  className={`py-1 rounded-sm font-mono text-label-sm uppercase ${
                    prefs.weight_unit === u
                      ? 'text-light-on-primary dark:text-dark-on-primary'
                      : 'text-light-muted'
                  }`}
                >
                  {u}
                </SlidingTabButton>
              ))}
            </SlidingTabList>
          </div>

          <div className="flex flex-col gap-1">
            <span className="font-mono text-label-sm uppercase text-light-muted">HEIGHT</span>
            <SlidingTabList id="settings-height-tabs" role="group" aria-label="Height unit" className="editorial-border grid grid-cols-2 rounded-sm bg-light-subtle dark:bg-dark-subtle p-0.5">
              {(['cm', 'ft_in'] as HeightUnit[]).map((u) => (
                <SlidingTabButton
                  key={u}
                  role="button"
                  active={prefs.height_unit === u}
                  layoutId="settings-height-tab"
                  onClick={() => void updatePreferences({ height_unit: u })}
                  className={`py-1 rounded-sm font-mono text-label-sm uppercase ${
                    prefs.height_unit === u
                      ? 'text-light-on-primary dark:text-dark-on-primary'
                      : 'text-light-muted'
                  }`}
                >
                  {u === 'ft_in' ? 'FT + IN' : 'CM'}
                </SlidingTabButton>
              ))}
            </SlidingTabList>
          </div>

          <div className="flex flex-col gap-1">
            <span className="font-mono text-label-sm uppercase text-light-muted">HYDRATION</span>
            <SlidingTabList id="settings-volume-tabs" role="group" aria-label="Volume unit" className="editorial-border grid grid-cols-2 rounded-sm bg-light-subtle dark:bg-dark-subtle p-0.5">
              {(['ml', 'oz'] as VolumeUnit[]).map((u) => (
                <SlidingTabButton
                  key={u}
                  role="button"
                  active={prefs.volume_unit === u}
                  layoutId="settings-volume-tab"
                  onClick={() => void updatePreferences({ volume_unit: u })}
                  className={`py-1 rounded-sm font-mono text-label-sm uppercase ${
                    prefs.volume_unit === u
                      ? 'text-light-on-primary dark:text-dark-on-primary'
                      : 'text-light-muted'
                  }`}
                >
                  {u === 'ml' ? 'ML / L' : 'FL OZ'}
                </SlidingTabButton>
              ))}
            </SlidingTabList>
          </div>

          <div className="flex flex-col gap-1">
            <span className="font-mono text-label-sm uppercase text-light-muted">BODY TAPE</span>
            <SlidingTabList id="settings-tape-tabs" role="group" aria-label="Body tape unit" className="editorial-border grid grid-cols-2 rounded-sm bg-light-subtle dark:bg-dark-subtle p-0.5">
              {(['cm', 'in'] as MeasurementUnit[]).map((u) => (
                <SlidingTabButton
                  key={u}
                  role="button"
                  active={prefs.measurement_unit === u}
                  layoutId="settings-tape-tab"
                  onClick={() => void updatePreferences({ measurement_unit: u })}
                  className={`py-1 rounded-sm font-mono text-label-sm uppercase ${
                    prefs.measurement_unit === u
                      ? 'text-light-on-primary dark:text-dark-on-primary'
                      : 'text-light-muted'
                  }`}
                >
                  {u}
                </SlidingTabButton>
              ))}
            </SlidingTabList>
          </div>

          <div className="flex flex-col gap-1">
            <span className="font-mono text-label-sm uppercase text-light-muted">CURRENCY</span>
            <SlidingTabList id="settings-currency-tabs" role="group" aria-label="Currency symbol" className="editorial-border grid grid-cols-4 rounded-sm bg-light-subtle dark:bg-dark-subtle p-0.5">
              {(['₹', '$', '€', '£'] as CurrencySymbol[]).map((sym) => (
                <SlidingTabButton
                  key={sym}
                  role="button"
                  active={prefs.currency_symbol === sym}
                  layoutId="settings-currency-tab"
                  onClick={() => void updatePreferences({ currency_symbol: sym })}
                  className={`py-1 rounded-sm font-mono text-label-sm ${
                    prefs.currency_symbol === sym
                      ? 'text-light-on-primary dark:text-dark-on-primary'
                      : 'text-light-muted'
                  }`}
                >
                  {sym}
                </SlidingTabButton>
              ))}
            </SlidingTabList>
          </div>
        </div>
      </section>

      {/* 2. Global Default Overload Increment */}
      <section className="editorial-card rounded bg-light-surface dark:bg-dark-surface p-4 flex flex-col gap-3">
        <h2 className="font-headline text-headline-md-mobile uppercase">
          GLOBAL OVERLOAD INCREMENT
        </h2>
        <SlidingTabList id="settings-increment-tabs" role="group" aria-label="Global overload increment" className="editorial-border grid grid-cols-4 rounded-sm bg-light-subtle dark:bg-dark-subtle p-0.5 gap-0.5">
          {[1.0, 1.25, 2.5, 5.0].map((step) => (
            <SlidingTabButton
              key={step}
              role="button"
              active={prefs.default_weight_increment_kg === step}
              layoutId="settings-increment-tab"
              onClick={() => void updatePreferences({ default_weight_increment_kg: step })}
              className={`py-1.5 rounded-sm font-mono text-label-sm ${
                prefs.default_weight_increment_kg === step
                  ? 'text-light-on-primary dark:text-dark-on-primary'
                  : 'text-light-muted'
              }`}
            >
              +{step} kg
            </SlidingTabButton>
          ))}
        </SlidingTabList>
        <div className="flex flex-wrap items-center gap-2">
          <label className="font-mono text-label-sm uppercase text-light-muted">
            CUSTOM DEFAULT (KG):
          </label>
          <input
            type="number"
            step="0.25"
            min="0.25"
            max="50"
            value={prefs.default_weight_increment_kg}
            onChange={(e) =>
              void updatePreferences({
                default_weight_increment_kg: Math.min(50, Math.max(0.25, Number(e.target.value) || 2.5)),
              })
            }
            className="editorial-border w-24 min-h-[44px] md:min-h-0 px-2 py-1 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-mono-md tabular-nums"
          />
          <span className="font-mono text-label-sm text-light-muted">
            Max 50 kg • Individual lifts override in Workout Lab.
          </span>
        </div>
      </section>

      {/* 3. Notifications & Reminders */}
      <section
        id="notifications"
        className="editorial-card rounded bg-light-surface dark:bg-dark-surface p-4 md:p-5 flex flex-col gap-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted">
              DAILY CADENCE • 7:00 AM – 10:15 PM
            </span>
            <h2 className="font-headline text-headline-md-mobile uppercase">
              NOTIFICATIONS &amp; PUSH REMINDERS
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <MotionButton
              type="button"
              magnetic
              disabled={pushBusy}
              onClick={() => void handleEnablePush()}
              className="tactile-keycap px-3 py-1.5 rounded-sm bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-mono text-label-sm uppercase inline-flex items-center gap-1.5 disabled:opacity-60"
            >
              <Bell className="w-3.5 h-3.5" /> {pushBusy ? 'Syncing...' : 'Enable PWA Push'}
            </MotionButton>
            <MotionButton
              type="button"
              disabled={testBusy}
              onClick={() => void handleSendTestNotification()}
              className="editorial-border px-3 py-1.5 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-label-sm uppercase inline-flex items-center gap-1.5 disabled:opacity-60"
            >
              <Send className="w-3.5 h-3.5" /> {testBusy ? 'Sending...' : 'Send Test Notification'}
            </MotionButton>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <span className="font-mono text-label-sm text-light-muted dark:text-dark-muted">
            {pushStatus ?? `${snapshot.notificationSchedules.filter((s) => s.enabled).length} of ${snapshot.notificationSchedules.length} reminders active`}
          </span>
          <button
            type="button"
            disabled={seedBusy}
            onClick={() => void handleSeedFullSchedule()}
            className="font-mono text-label-sm uppercase underline text-light-primary dark:text-dark-primary disabled:opacity-60"
          >
            {seedBusy ? 'Seeding...' : 'Seed Full 7 AM–10:15 PM Schedule'}
          </button>
        </div>

        <div className="divide-y divide-light-border-ink/15 dark:divide-dark-border-ink/25 border-t border-light-border-ink/15 dark:border-dark-border-ink/25">
          <label className="py-3 px-1 flex items-center justify-between gap-3 cursor-pointer hover:bg-light-subtle/30 dark:hover:bg-dark-subtle/30 transition-colors">
            <div className="min-w-0">
              <span className="font-label text-label-lg block">Smart Adaptive Reminders</span>
              <span className="font-mono text-label-sm text-light-muted dark:text-dark-muted block">
                Skips hydration, workout, or meal pushes already completed today and includes exact remaining macro gaps in evening alerts
              </span>
            </div>
            <input
              type="checkbox"
              checked={Boolean(prefs.smart_adaptive_reminders)}
              onChange={(e) => void updatePreferences({ smart_adaptive_reminders: e.target.checked })}
              className="w-4 h-4 shrink-0"
            />
          </label>
          {[...snapshot.notificationSchedules]
            .sort((a, b) => a.trigger_time.localeCompare(b.trigger_time))
            .map((sched) => (
            <motion.label
              key={sched.id}
              layout
              transition={prefersReduced ? { duration: 0 } : SWISS_SPRING_LAYOUT}
              className="py-3 px-1 min-h-[44px] flex items-center justify-between gap-3 cursor-pointer hover:bg-light-subtle/30 dark:hover:bg-dark-subtle/30 transition-colors"
            >
              <div className="min-w-0">
                <span className="font-label text-label-lg block truncate">{sched.label}</span>
                <span className="font-mono text-label-sm text-light-muted dark:text-dark-muted tabular-nums">
                  {sched.trigger_time.slice(0, 5)} • {sched.category.toUpperCase()}
                </span>
              </div>
              <input
                type="checkbox"
                checked={sched.enabled}
                onChange={(e) => void toggleNotificationSchedule(sched.id, e.target.checked)}
                className="w-5 h-5 md:w-4 md:h-4 shrink-0"
              />
            </motion.label>
          ))}
        </div>
      </section>

      {/* 4. AI Coach Preferences, Voice Options & Audit Log */}
      <section className="editorial-card rounded bg-light-surface dark:bg-dark-surface p-4 md:p-5 flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <h2 className="font-headline text-headline-md-mobile uppercase">
            AI COACH &amp; VOICE OPTIONS
          </h2>
          <span className="font-mono text-label-sm uppercase text-light-success dark:text-dark-success">
            {prefs.ai_autonomy_mode.toUpperCase()}
          </span>
        </div>

        <div className="divide-y divide-light-border-ink/15 dark:divide-dark-border-ink/25">
          <label className="flex items-center justify-between py-3 cursor-pointer">
            <div>
              <span className="font-label text-label-lg block">Voice TTS Spoken Summaries</span>
              <span className="font-mono text-label-sm text-light-muted dark:text-dark-muted">
                Auto-read Coach replies aloud when enabled
              </span>
            </div>
            <input
              type="checkbox"
              checked={prefs.ai_voice_tts_enabled}
              onChange={(e) => void updatePreferences({ ai_voice_tts_enabled: e.target.checked })}
              className="w-4 h-4 shrink-0"
            />
          </label>

          {/* Voice Preset Selector */}
          <div className="py-3.5 flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted">
                COACH VOICE PRESET
              </span>
              <button
                type="button"
                onClick={() => void handlePreviewVoice()}
                className="editorial-border px-2.5 py-1 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-label-sm uppercase inline-flex items-center gap-1.5"
              >
                {voicePreviewing ? (
                  <>
                    <Square className="w-3 h-3" /> Stop Preview
                  </>
                ) : (
                  <>
                    <Volume2 className="w-3.5 h-3.5" /> Preview Voice
                  </>
                )}
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5" role="radiogroup" aria-label="Coach Voice Preset">
              {VOICE_PRESETS.map((preset) => {
                const active = normalizeVoicePreset(prefs.ai_voice_preset) === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => void updatePreferences({ ai_voice_preset: preset.id })}
                    className={`border min-h-[44px] md:min-h-0 px-3 py-2 rounded-sm font-mono text-label-sm text-left transition-colors ${
                      active
                        ? 'border-transparent bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                        : 'border-light-border-ink/25 dark:border-dark-border-ink/35 bg-light-subtle/60 dark:bg-dark-subtle/60 hover:bg-light-subtle dark:hover:bg-dark-subtle'
                    }`}
                  >
                    <span className="block font-bold uppercase leading-snug">{preset.label}</span>
                  </button>
                );
              })}
            </div>
            <p className="font-mono text-label-sm text-light-muted dark:text-dark-muted">
              {VOICE_PRESETS.find((p) => p.id === normalizeVoicePreset(prefs.ai_voice_preset))?.description}
            </p>
          </div>

          {/* Playback Speed Slider (0.85x - 1.4x) */}
          <div className="py-3.5 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="voice-speed-slider"
                className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted"
              >
                PLAYBACK SPEED
              </label>
              <span className="font-mono text-mono-md font-bold tabular-nums">
                {clampVoiceRate(prefs.ai_voice_rate).toFixed(2)}x
              </span>
            </div>
            <input
              id="voice-speed-slider"
              type="range"
              min={0.85}
              max={1.4}
              step={0.05}
              value={clampVoiceRate(prefs.ai_voice_rate)}
              onChange={(e) =>
                void updatePreferences({ ai_voice_rate: clampVoiceRate(Number(e.target.value)) })
              }
              className="w-full accent-light-primary dark:accent-dark-primary cursor-pointer"
            />
            <div className="flex justify-between font-mono text-label-sm text-light-muted dark:text-dark-muted tabular-nums">
              <span>0.85x Calm</span>
              <span>1.08x Default</span>
              <span>1.40x Fast</span>
            </div>
          </div>

          {/* HD Gemini Voice Toggle */}
          <label className="flex items-center justify-between py-3 cursor-pointer gap-3">
            <div>
              <span className="font-label text-label-lg inline-flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-light-primary dark:text-dark-primary" />
                HD Gemini Voice
              </span>
              <span className="font-mono text-label-sm text-light-muted dark:text-dark-muted block">
                Uses Gemini neural TTS when available, with instant browser voice fallback
              </span>
            </div>
            <input
              type="checkbox"
              checked={Boolean(prefs.ai_hd_voice_enabled)}
              onChange={(e) => void updatePreferences({ ai_hd_voice_enabled: e.target.checked })}
              className="w-4 h-4 shrink-0"
            />
          </label>
        </div>

        {/* Coach Memory Editor */}
        <form
          onSubmit={handleSaveCoachMemory}
          className="pt-3 border-t border-light-border-ink/15 dark:border-dark-border-ink/25 flex flex-col gap-2"
        >
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="coach-memory-input"
              className="font-mono text-label-sm uppercase text-light-muted inline-flex items-center gap-1.5"
            >
              <Brain className="w-3.5 h-3.5 text-light-primary dark:text-dark-primary" />
              COACH MEMORY (PERSISTENT CONTEXT)
            </label>
            <span className="font-mono text-[11px] text-light-muted tabular-nums">
              {coachMemoryDraft.length}/4000
            </span>
          </div>
          <textarea
            id="coach-memory-input"
            rows={3}
            maxLength={4000}
            value={coachMemoryDraft}
            onChange={(e) => setCoachMemoryDraft(e.target.value)}
            placeholder="e.g. Vegetarian on Tuesdays, left shoulder tightness on flat bench, trains at 5:30 PM..."
            className="editorial-border w-full px-3 py-2 rounded-sm bg-light-subtle/60 dark:bg-dark-subtle/60 font-body text-body-md"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-label-sm text-light-muted dark:text-dark-muted">
              {memoryStatus ?? 'Included in every AI Coach prompt for personalized guidance.'}
            </span>
            <MotionButton
              type="submit"
              magnetic
              outerClassName="shrink-0"
              className="tactile-keycap px-3 py-1.5 rounded-sm bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-mono text-label-sm uppercase inline-flex items-center justify-center"
            >
              Save Memory
            </MotionButton>
          </div>
        </form>

        <form
          onSubmit={handleSaveByok}
          className="pt-3 border-t border-light-border-ink/15 dark:border-dark-border-ink/25 flex flex-col gap-1.5"
        >
          <label
            htmlFor="byok-gemini"
            className="font-mono text-label-sm uppercase text-light-muted"
          >
            BYOK GEMINI API KEY (AES-256-GCM ENCRYPTED AT REST)
          </label>
          <div className="flex gap-2">
            <input
              id="byok-gemini"
              type="password"
              value={byokKey}
              onChange={(e) => setByokKey(e.target.value)}
              placeholder={
                prefs.has_byok_gemini_key ? 'Encrypted key stored ••••••••' : 'Optional AIzaSy...'
              }
              className="editorial-border flex-1 px-3 py-1.5 rounded-sm bg-light-subtle/60 dark:bg-dark-subtle/60 font-mono text-mono-md"
            />
            <MotionButton
              type="submit"
              className="tactile-keycap px-3 py-1.5 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-label-sm uppercase"
            >
              {byokSaved ? 'Encrypted!' : 'Store Key'}
            </MotionButton>
          </div>
        </form>

        <div className="pt-3 border-t border-light-border-ink/15 dark:border-dark-border-ink/25 flex flex-col gap-2">
          <span className="font-mono text-label-sm uppercase text-light-muted">
            AI ACTION AUDIT LOG ({snapshot.aiAuditLog.length})
          </span>
          {snapshot.aiAuditLog.length === 0 ? (
            <p className="font-body text-body-md text-light-muted">
              No AI Coach mutations executed yet.
            </p>
          ) : (
            <div className="divide-y divide-light-border-ink/15 dark:divide-dark-border-ink/25">
              {snapshot.aiAuditLog.map((entry) => (
                <div
                  key={entry.id}
                  className="py-3 px-1 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <span className="font-mono text-label-sm uppercase text-light-muted block">
                      {entry.tool_name} • {entry.execution_mode}
                    </span>
                    <span className="font-body text-body-md truncate block">{entry.summary}</span>
                  </div>
                  {entry.reverted_at ? (
                    <span className="font-mono text-label-sm uppercase text-light-muted shrink-0">
                      REVERTED
                    </span>
                  ) : (
                    <MotionButton
                      type="button"
                      onClick={() => void undoCoachAudit(entry.id)}
                      className="tactile-keycap px-2.5 py-1 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-label-sm uppercase inline-flex items-center gap-1 shrink-0"
                    >
                      <RotateCcw className="w-3 h-3" /> Undo
                    </MotionButton>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* 5. Appearance, Motion & PQC Backup Export */}
      <section className="editorial-card rounded bg-light-surface dark:bg-dark-surface p-4 md:p-5 flex flex-col gap-3">
        <h2 className="font-headline text-headline-md-mobile uppercase">
          APPEARANCE, MOTION &amp; PQC BACKUP
        </h2>

        <div className="divide-y divide-light-border-ink/15 dark:divide-dark-border-ink/25">
          <div className="flex flex-wrap items-center justify-between gap-2 py-3">
            <div>
              <span className="font-label text-label-lg block">Theme Preference</span>
              <span className="font-mono text-label-sm text-light-muted dark:text-dark-muted">
                Applied synchronously before first paint (zero reload flicker)
              </span>
            </div>
            <SlidingTabList id="settings-theme-tabs" role="group" aria-label="Theme preference" className="flex items-center gap-1.5">
              {(['light', 'dark', 'system'] as const).map((mode) => (
                <SlidingTabButton
                  key={mode}
                  role="button"
                  active={prefs.theme_mode === mode}
                  layoutId="settings-theme-tab"
                  onClick={() => void updatePreferences({ theme_mode: mode })}
                  className={`editorial-border px-2.5 py-1 rounded-sm font-mono text-label-sm uppercase ${
                    prefs.theme_mode === mode
                      ? 'text-light-on-primary dark:text-dark-on-primary'
                      : 'bg-light-subtle dark:bg-dark-subtle'
                  }`}
                >
                  {mode}
                </SlidingTabButton>
              ))}
            </SlidingTabList>
          </div>
          <label className="flex items-center justify-between py-3 cursor-pointer">
            <span className="font-label text-label-lg">Web Audio Micro-Chimes</span>
            <input
              type="checkbox"
              checked={prefs.sound_enabled}
              onChange={(e) => void updatePreferences({ sound_enabled: e.target.checked })}
              className="w-4 h-4"
            />
          </label>
          <label className="flex items-center justify-between py-3 cursor-pointer">
            <span className="font-label text-label-lg">Mobile Haptic Vibration</span>
            <input
              type="checkbox"
              checked={prefs.haptics_enabled}
              onChange={(e) => void updatePreferences({ haptics_enabled: e.target.checked })}
              className="w-4 h-4"
            />
          </label>
          <label className="flex items-center justify-between py-3 cursor-pointer">
            <div>
              <span className="font-label text-label-lg block">Rest Timer Sound Alert</span>
              <span className="font-mono text-label-sm text-light-muted dark:text-dark-muted">
                Audible chime at 00:00 (requires unlocked tab / foreground audio)
              </span>
            </div>
            <input
              type="checkbox"
              checked={prefs.rest_timer_sound_enabled !== false}
              onChange={(e) => void updatePreferences({ rest_timer_sound_enabled: e.target.checked })}
              className="w-4 h-4 shrink-0"
            />
          </label>
          <label className="flex items-center justify-between py-3 cursor-pointer">
            <div>
              <span className="font-label text-label-lg block">Rest Timer Vibration</span>
              <span className="font-mono text-label-sm text-light-muted dark:text-dark-muted">
                Pulse pattern at 00:00 (Android Chrome supported; unsupported on iOS Safari)
              </span>
            </div>
            <input
              type="checkbox"
              checked={prefs.rest_timer_vibrate_enabled !== false}
              onChange={(e) => void updatePreferences({ rest_timer_vibrate_enabled: e.target.checked })}
              className="w-4 h-4 shrink-0"
            />
          </label>
          <label className="flex items-center justify-between py-3 cursor-pointer">
            <div>
              <span className="font-label text-label-lg block">Rest Timer System Notification</span>
              <span className="font-mono text-label-sm text-light-muted dark:text-dark-muted">
                Fires Service Worker notification on completion when OS keeps browser timer active
              </span>
            </div>
            <input
              type="checkbox"
              checked={prefs.rest_timer_notify_enabled !== false}
              onChange={(e) => void updatePreferences({ rest_timer_notify_enabled: e.target.checked })}
              className="w-4 h-4 shrink-0"
            />
          </label>
          <label className="flex items-center justify-between py-3 cursor-pointer">
            <span className="font-label text-label-lg">Reduced Motion Mode</span>
            <input
              type="checkbox"
              checked={prefs.reduced_motion}
              onChange={(e) => void updatePreferences({ reduced_motion: e.target.checked })}
              className="w-4 h-4"
            />
          </label>
        </div>

        <div className="pt-3 border-t border-light-border-ink/15 dark:border-dark-border-ink/25 flex flex-col gap-2">
          <span className="font-mono text-label-sm uppercase text-light-muted inline-flex items-center gap-1.5">
            <Shield className="w-3.5 h-3.5 text-light-success dark:text-dark-success" />
            POST-QUANTUM BACKUP ENVELOPE (ML-KEM-768 + AES-256-GCM)
          </span>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="password"
              value={backupPassphrase}
              onChange={(e) => setBackupPassphrase(e.target.value)}
              placeholder="Backup passphrase (8+ chars)"
              className="editorial-border flex-1 px-3 py-1.5 rounded-sm bg-light-subtle/60 dark:bg-dark-subtle/60 font-mono text-mono-md"
            />
            <MotionButton
              type="button"
              magnetic
              onClick={handleExportEncryptedBackup}
              className="tactile-keycap px-4 py-1.5 rounded-sm bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-mono text-label-sm uppercase inline-flex items-center justify-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" /> Export .lbos.enc
            </MotionButton>
          </div>
          {backupStatus && (
            <span className="font-mono text-label-sm text-light-muted">{backupStatus}</span>
          )}
          <div className="flex items-center gap-2 font-mono text-label-sm text-light-muted pt-1">
            <KeyRound className="w-3.5 h-3.5" />
            <span>WebAuthn Passkeys &amp; TLS 1.3 X25519MLKEM768 protected</span>
          </div>
        </div>
      </section>

      {/* 7. Account Security (Change Password & Sign Out) */}
      <section className="editorial-card rounded bg-light-surface dark:bg-dark-surface p-4 md:p-5 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-headline text-headline-md-mobile uppercase">
            ACCOUNT PASSWORD &amp; SESSION
          </h2>
          <MotionButton
            type="button"
            onClick={handleSignOut}
            className="editorial-border px-3 py-1 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-label-sm uppercase inline-flex items-center gap-1.5"
          >
            <LogOut className="w-3.5 h-3.5" /> Sign Out
          </MotionButton>
        </div>

        <form onSubmit={handleChangePassword} className="flex flex-col sm:flex-row gap-2">
          <input
            type="password"
            minLength={8}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="New password (8+ chars)"
            className="editorial-border flex-1 px-3 py-1.5 rounded-sm bg-light-subtle/60 dark:bg-dark-subtle/60 font-mono text-mono-md"
          />
          <MotionButton
            type="submit"
            magnetic
            className="tactile-keycap px-4 py-1.5 rounded-sm bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-mono text-label-sm uppercase inline-flex items-center justify-center"
          >
            Change Password
          </MotionButton>
        </form>
        {passwordStatus && (
          <span className="font-mono text-label-sm text-light-muted">{passwordStatus}</span>
        )}
        <div className="pt-2 border-t border-light-border-ink/15 dark:border-dark-border-ink/25">
          <MotionButton
            type="button"
            onClick={replayTour}
            className="editorial-border w-full py-2 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-label-sm uppercase inline-flex items-center justify-center gap-1.5"
          >
            <BookOpen className="w-3.5 h-3.5" />
            Replay App Functionality Tutorial
          </MotionButton>
        </div>
      </section>
    </AppShell>
  );
}
