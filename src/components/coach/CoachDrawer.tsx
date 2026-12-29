'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Brain,
  Camera,
  Check,
  Dumbbell,
  ImagePlus,
  Mic,
  MicOff,
  Play,
  Radio,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { MotionButton } from '@/components/motion/MotionButton';
import { MorphIcon } from '@/components/motion/MorphIcon';
import { SlidingTabButton, SlidingTabList } from '@/components/motion/SlidingTabs';
import type { EquipmentPlanResult } from '@/lib/gemini/equipment-vision';
import {
  clampVoiceRate,
  flushSpeechQueue,
  isCoachSpeaking,
  normalizeVoicePreset,
  speakSentenceChunk,
  speakWithPreset,
  stopCoachSpeech,
  subscribeCoachSpeechState,
  VOICE_PRESETS,
  VOICE_SPEED_PRESETS,
} from '@/lib/gemini/voice-presets';
import { useAppData } from '@/lib/store/AppDataProvider';
import type { AiAuditLogEntry, ProposedCoachAction } from '@/lib/types';
import { formatCurrency } from '@/lib/units';

interface SpeechRecognitionEventLike {
  results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }>;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface EquipmentScanState {
  plan: EquipmentPlanResult;
  proposedAction: ProposedCoachAction | null;
  appliedAuditId: string | null;
  dismissed: boolean;
}

const DAY_LABELS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const MAX_EQUIPMENT_PHOTO_BYTES = 150 * 1024;

interface ChatImageAttachment {
  id: string;
  name: string;
  mimeType: 'image/webp' | 'image/jpeg' | 'image/png';
  dataBase64: string;
  dataUrl: string;
  sizeKb: number;
}

async function compressChatPhotoToWebP(file: File): Promise<ChatImageAttachment> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      const maxEdge = 1024;
      const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(bitmap, 0, 0, width, height);
        bitmap.close();
        const encode = (q: number) =>
          new Promise<Blob>((resolve, reject) => {
            canvas.toBlob(
              (b) => (b ? resolve(b) : reject(new Error('WebP encoding failed'))),
              'image/webp',
              q
            );
          });
        let quality = 0.78;
        let blob = await encode(quality);
        while (blob.size > MAX_EQUIPMENT_PHOTO_BYTES && quality > 0.3) {
          quality -= 0.12;
          blob = await encode(quality);
        }
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(new Error('Failed to read WebP blob'));
          reader.readAsDataURL(blob);
        });
        const dataBase64 = dataUrl.split(',')[1] ?? '';
        return {
          id: `cimg-${crypto.randomUUID().slice(0, 8)}`,
          name: `${file.name.replace(/\.[^.]+$/, '') || 'photo'}.webp`,
          mimeType: 'image/webp',
          dataBase64,
          dataUrl,
          sizeKb: Math.max(1, Math.round(blob.size / 1024)),
        };
      }
      bitmap.close();
    } catch {
      // Fallback to FileReader below
    }
  }

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Unable to read image file.'));
    reader.readAsDataURL(file);
  });
  const dataBase64 = dataUrl.split(',')[1] ?? '';
  const mimeType: ChatImageAttachment['mimeType'] =
    file.type === 'image/png' ? 'image/png' : file.type === 'image/jpeg' ? 'image/jpeg' : 'image/webp';
  return {
    id: `cimg-${crypto.randomUUID().slice(0, 8)}`,
    name: file.name || 'photo.webp',
    mimeType,
    dataBase64,
    dataUrl,
    sizeKb: Math.max(1, Math.round(file.size / 1024)),
  };
}

async function compressEquipmentPhotoToWebP(file: File): Promise<{
  file: File;
  sizeKb: number;
}> {
  if (typeof createImageBitmap !== 'function') {
    return { file, sizeKb: Math.round(file.size / 1024) };
  }

  try {
    const bitmap = await createImageBitmap(file);
    const maxEdge = 1024;
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bitmap.close();
      return { file, sizeKb: Math.round(file.size / 1024) };
    }
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();

    const encode = (q: number) =>
      new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('WebP encoding failed'))),
          'image/webp',
          q
        );
      });

    let quality = 0.78;
    let blob = await encode(quality);
    while (blob.size > MAX_EQUIPMENT_PHOTO_BYTES && quality > 0.3) {
      quality -= 0.12;
      blob = await encode(quality);
    }

    const compressedFile = new File(
      [blob],
      `${file.name.replace(/\.[^.]+$/, '') || 'equipment'}.webp`,
      { type: 'image/webp' }
    );
    return { file: compressedFile, sizeKb: Math.max(1, Math.round(blob.size / 1024)) };
  } catch {
    return { file, sizeKb: Math.round(file.size / 1024) };
  }
}

export function CoachDrawer() {
  const {
    snapshot,
    coachOpen,
    setCoachOpen,
    setFoodModalOpen,
    budgetTotals,
    updatePreferences,
    sendCoachPrompt,
    retryCoachPrompt,
    dismissCoachError,
    coachErrorsByMsgId,
    confirmCoachAction,
    dismissCoachAction,
    undoCoachAudit,
    refreshBootstrap,
    coachBusy,
  } = useAppData();

  const [input, setInput] = useState('');
  const [listening, setListening] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [voiceLoop, setVoiceLoop] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [draftMemory, setDraftMemory] = useState('');
  const [equipOpen, setEquipOpen] = useState(false);
  const [equipNote, setEquipNote] = useState('');
  const [equipScanning, setEquipScanning] = useState(false);
  const [equipError, setEquipError] = useState<string | null>(null);
  const [equipScan, setEquipScan] = useState<EquipmentScanState | null>(null);
  const [equipPhotoMeta, setEquipPhotoMeta] = useState<Array<{ name: string; sizeKb: number }>>([]);
  const [chatImages, setChatImages] = useState<ChatImageAttachment[]>([]);
  const [chatAttachMenuOpen, setChatAttachMenuOpen] = useState(false);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const equipInputRef = useRef<HTMLInputElement | null>(null);
  const chatGalleryInputRef = useRef<HTMLInputElement | null>(null);
  const chatCameraInputRef = useRef<HTMLInputElement | null>(null);
  const feedEndRef = useRef<HTMLDivElement | null>(null);
  const holdStartRef = useRef<number>(0);
  const holdModeRef = useRef<'idle' | 'holding' | 'tap' | 'stopping'>('idle');
  const liveTranscriptRef = useRef<string>('');
  const submittedVoiceRef = useRef<boolean>(false);
  const dispatchLockRef = useRef<boolean>(false);

  useEffect(() => {
    setSpeaking(isCoachSpeaking());
    return subscribeCoachSpeechState(setSpeaking);
  }, []);

  const coachErrorCount = Object.keys(coachErrorsByMsgId).length;
  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [snapshot.aiMessages.length, coachBusy, equipScan, coachErrorCount]);

  const savedMemory = snapshot.preferences.coach_memory ?? '';
  useEffect(() => {
    if (memoryOpen) {
      setDraftMemory(savedMemory);
    }
  }, [memoryOpen, savedMemory]);

  const activePreset = normalizeVoicePreset(snapshot.preferences.ai_voice_preset);
  const activeRate = clampVoiceRate(snapshot.preferences.ai_voice_rate ?? 1.08);
  const hdVoiceEnabled = Boolean(snapshot.preferences.ai_hd_voice_enabled);
  const ttsEnabled = Boolean(snapshot.preferences.ai_voice_tts_enabled);

  const proactiveChips = useMemo(() => {
    const chips: Array<{ label: string; prompt: string }> = [];
    const currency = snapshot.preferences.currency_symbol;

    if (budgetTotals.bufferLeft < 500) {
      chips.push({
        label: `${formatCurrency(budgetTotals.bufferLeft, currency)} Buffer — Optimize?`,
        prompt: "I'm short ₹500 this month. Optimize my food extras while keeping 125g+ protein.",
      });
    }

    const stalled = snapshot.weeklyMilestones.some((w) => w.status.includes('Stalled'));
    const fastGain = snapshot.weeklyMilestones.some((w) => w.status.includes('Too fast'));

    if (stalled) {
      chips.push({
        label: '3-Wk Weight Stall',
        prompt: 'My weight stalled for 3 weeks. Should we add ~300 kcal cleanly?',
      });
    } else if (fastGain) {
      chips.push({
        label: 'Fast Gain (>0.5 kg/wk)',
        prompt: 'My weekly gain is above 0.5 kg/wk. Should we trim calories slightly?',
      });
    }

    const loggedWeeks = snapshot.weeklyMilestones.filter((w) => w.morning_weight_kg !== null).length;
    const creatineLater = snapshot.gearItems.find(
      (g) => g.name.toLowerCase().includes('creatine') && g.priority === 'Later'
    );
    if (creatineLater && loggedWeeks >= 3) {
      chips.push({
        label: 'Creatine Check',
        prompt: 'Am I consistent enough to promote Creatine Monohydrate to my Must list?',
      });
    }

    chips.push({
      label: 'Log Quick Meal',
      prompt: 'Log 2 bananas and 30g peanuts as my pre-gym snack.',
    });

    return chips.slice(0, 3);
  }, [
    snapshot.preferences.currency_symbol,
    snapshot.weeklyMilestones,
    snapshot.gearItems,
    budgetTotals.bufferLeft,
  ]);

  async function dispatchCoachMessage(
    text: string,
    initiatedByVoice: boolean,
    imagesToSend?: ChatImageAttachment[],
    onAccepted?: () => void
  ): Promise<boolean> {
    const trimmed = text.trim();
    const attached = imagesToSend && imagesToSend.length > 0 ? imagesToSend : undefined;
    const finalText = trimmed || (attached ? 'Analyze these attached image(s) against my fitness plan.' : '');
    if (!finalText || coachBusy || dispatchLockRef.current) return false;

    dispatchLockRef.current = true;
    try {
      const shouldStreamSpeech = initiatedByVoice || voiceLoop || ttsEnabled;
      if (shouldStreamSpeech) {
        stopCoachSpeech();
        const ok = await sendCoachPrompt(finalText, {
          images: attached,
          onAccepted,
          onSentence: (sentence) => {
            speakSentenceChunk(sentence, {
              preset: activePreset,
              rate: activeRate,
              hdVoiceEnabled,
            });
          },
        });
        flushSpeechQueue({
          preset: activePreset,
          rate: activeRate,
          hdVoiceEnabled,
        });
        return ok;
      }
      return await sendCoachPrompt(finalText, {
        ...(attached ? { images: attached } : {}),
        onAccepted,
      });
    } finally {
      dispatchLockRef.current = false;
    }
  }

  function startVoiceRecognition() {
    if (typeof window === 'undefined' || listening) return;

    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionLike })
        .webkitSpeechRecognition;

    if (!SpeechRec) {
      setInput('Log my morning weight as 62.1 kg');
      holdModeRef.current = 'idle';
      return;
    }

    stopCoachSpeech();
    const rec = new SpeechRec();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang =
      activePreset === 'british_male'
        ? 'en-GB'
        : activePreset === 'friday_female'
          ? 'en-IE'
          : 'en-US';

    liveTranscriptRef.current = '';
    submittedVoiceRef.current = false;
    setInterimTranscript('');

    rec.onresult = (event) => {
      let text = '';
      for (let i = 0; i < event.results.length; i += 1) {
        text += event.results[i][0].transcript;
      }
      const normalized = text.trim();
      liveTranscriptRef.current = normalized;
      setInterimTranscript(normalized);
      setInput(normalized);
    };

    rec.onerror = () => {
      holdModeRef.current = 'idle';
      setListening(false);
      setInterimTranscript('');
    };

    rec.onend = () => {
      setListening(false);
      holdModeRef.current = 'idle';
      const transcript = liveTranscriptRef.current.trim();
      setInterimTranscript('');
      if (transcript && !submittedVoiceRef.current) {
        submittedVoiceRef.current = true;
        setInput('');
        void dispatchCoachMessage(transcript, true);
      }
    };

    recognitionRef.current = rec;
    setListening(true);
    try {
      rec.start();
    } catch {
      holdModeRef.current = 'idle';
      setListening(false);
    }
  }

  function stopVoiceRecognition() {
    if (!recognitionRef.current) {
      setListening(false);
      holdModeRef.current = 'idle';
      return;
    }
    holdModeRef.current = 'stopping';
    try {
      recognitionRef.current.stop();
    } catch {
      setListening(false);
      holdModeRef.current = 'idle';
    }
  }

  function handleMicPointerDown() {
    if (coachBusy) return;
    if (listening && holdModeRef.current === 'tap') {
      stopVoiceRecognition();
      return;
    }
    if (listening) return;
    holdStartRef.current = Date.now();
    holdModeRef.current = 'holding';
    startVoiceRecognition();
  }

  function handleMicPointerUp() {
    if (!listening && holdModeRef.current !== 'holding') return;
    const heldMs = Date.now() - holdStartRef.current;
    if (heldMs < 280 && holdModeRef.current === 'holding') {
      // Quick tap fallback for desktop/accessibility: keep listening until next tap
      holdModeRef.current = 'tap';
      return;
    }
    if (holdModeRef.current === 'holding') {
      stopVoiceRecognition();
    }
  }

  function handleMicPointerLeave() {
    if (holdModeRef.current !== 'holding') return;
    const heldMs = Date.now() - holdStartRef.current;
    if (heldMs >= 280) {
      stopVoiceRecognition();
    }
  }

  function handleMicClick(e: React.MouseEvent<HTMLButtonElement>) {
    // Keyboard activation (Enter / Space) triggers click with detail === 0
    if (e.detail !== 0 || coachBusy) return;
    if (listening) {
      stopVoiceRecognition();
    } else {
      holdModeRef.current = 'tap';
      startVoiceRecognition();
    }
  }

  function handlePreviewVoice() {
    if (speaking) {
      stopCoachSpeech();
      return;
    }
    void speakWithPreset(
      'Stick to the plan. Hit 125 grams of protein and keep barbell jumps at 2.5 kilos.',
      activePreset,
      activeRate
    );
  }

  async function handleChatImagesSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []).slice(0, 4 - chatImages.length);
    e.target.value = '';
    setChatAttachMenuOpen(false);
    if (files.length === 0) return;
    const compressed = await Promise.all(files.map((f) => compressChatPhotoToWebP(f)));
    setChatImages((prev) => [...prev, ...compressed].slice(0, 4));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if ((!input.trim() && chatImages.length === 0) || coachBusy || dispatchLockRef.current) return;
    const text = input;
    const pendingImages = chatImages;
    await dispatchCoachMessage(text, false, pendingImages, () => {
      setInput('');
      setChatImages([]);
    });
  }

  async function handleEquipmentFilesSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const rawFiles = Array.from(e.target.files ?? []).slice(0, 4);
    e.target.value = '';
    if (rawFiles.length === 0) return;

    setEquipError(null);
    setEquipScanning(true);
    setEquipScan(null);

    try {
      const compressed = await Promise.all(rawFiles.map((f) => compressEquipmentPhotoToWebP(f)));
      setEquipPhotoMeta(compressed.map((c) => ({ name: c.file.name, sizeKb: c.sizeKb })));

      const form = new FormData();
      for (const item of compressed) {
        form.append('images', item.file);
      }
      if (equipNote.trim()) {
        form.append('note', equipNote.trim());
      }
      const bio = snapshot.biometrics[0];
      if (bio?.goal_phase) {
        form.append('goalPhase', bio.goal_phase);
      }
      form.append('autonomyMode', snapshot.preferences.ai_autonomy_mode);

      const res = await fetch('/api/coach/equipment-plan', {
        method: 'POST',
        body: form,
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok || !json.data) {
        throw new Error(json?.error ?? `Equipment scan failed (HTTP ${res.status})`);
      }

      const data = json.data as EquipmentPlanResult & {
        autonomyMode?: 'confirm_first' | 'autopilot';
        proposedAction?: ProposedCoachAction | null;
        autoAppliedAudit?: AiAuditLogEntry | null;
      };

      const planResult: EquipmentPlanResult = {
        detectedEquipment: data.detectedEquipment,
        coachSummary: data.coachSummary,
        days: data.days,
      };

      if (data.autoAppliedAudit) {
        setEquipScan({
          plan: planResult,
          proposedAction: null,
          appliedAuditId: data.autoAppliedAudit.id,
          dismissed: false,
        });
        await refreshBootstrap();
      } else if (
        snapshot.preferences.ai_autonomy_mode === 'autopilot' &&
        data.proposedAction &&
        !snapshot.authenticated
      ) {
        await confirmCoachAction('equipment-scan', data.proposedAction);
        setEquipScan({
          plan: planResult,
          proposedAction: null,
          appliedAuditId: null,
          dismissed: false,
        });
      } else {
        setEquipScan({
          plan: planResult,
          proposedAction: data.proposedAction ?? null,
          appliedAuditId: null,
          dismissed: false,
        });
        if (snapshot.authenticated) {
          void refreshBootstrap();
        }
      }
    } catch (err) {
      setEquipError(err instanceof Error ? err.message : 'Equipment scan failed.');
    } finally {
      setEquipScanning(false);
    }
  }

  async function handleConfirmEquipmentScan() {
    if (!equipScan?.proposedAction) return;
    await confirmCoachAction('equipment-scan', equipScan.proposedAction);
    setEquipScan((prev) => (prev ? { ...prev, proposedAction: null } : null));
  }

  async function handleSaveMemory() {
    await updatePreferences({ coach_memory: draftMemory.trim() });
    setMemoryOpen(false);
  }

  async function handleClearMemory() {
    setDraftMemory('');
    await updatePreferences({ coach_memory: '' });
    setMemoryOpen(false);
  }

  const autonomy = snapshot.preferences.ai_autonomy_mode;
  const lastMessage = snapshot.aiMessages[snapshot.aiMessages.length - 1];
  const isStreamingIntoLast = coachBusy && lastMessage?.role === 'assistant';
  const latestEquipmentAudit = snapshot.aiAuditLog.find(
    (a) => a.tool_name === 'apply_equipment_plan'
  );

  const drawerContent = (
    <div className="flex flex-col h-full justify-between gap-2.5">
      {/* Header & Controls */}
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-1.5 pb-2 border-b border-light-border-ink/20 dark:border-dark-border-ink/40">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`inline-block w-2 h-2 rounded-full shrink-0 ${
                coachBusy || equipScanning
                  ? 'bg-light-primary dark:bg-dark-primary animate-pulse'
                  : 'bg-light-success dark:bg-dark-success'
              }`}
            />
            <h2 className="font-headline text-headline-md-mobile uppercase truncate">
              AI COACH
            </h2>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {speaking && (
              <button
                type="button"
                onClick={stopCoachSpeech}
                aria-label="Stop Speaking"
                className="px-2 h-7 rounded-sm bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-mono text-label-sm uppercase inline-flex items-center gap-1"
              >
                <Square className="w-3 h-3 fill-current" />
                <span className="hidden sm:inline">Stop</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setMemoryOpen((v) => !v)}
              aria-expanded={memoryOpen}
              aria-label="Coach Memory"
              title="View or edit saved Coach Memory"
              className={`h-7 px-2 rounded-sm border flex items-center gap-1 font-mono text-[11px] uppercase ${
                memoryOpen
                  ? 'border-light-primary dark:border-dark-primary bg-light-primary/10 text-light-primary dark:text-dark-primary'
                  : 'border-light-border-ink/25 dark:border-dark-border-ink/40 bg-light-subtle/60 dark:bg-dark-subtle/60'
              }`}
            >
              <Brain className="w-3 h-3" />
              <span>Memory</span>
              {savedMemory.trim().length > 0 && (
                <span className="w-1.5 h-1.5 rounded-full bg-light-success dark:bg-dark-success" />
              )}
            </button>
            <button
              type="button"
              aria-pressed={voiceLoop}
              onClick={() => setVoiceLoop((v) => !v)}
              aria-label="Toggle Voice Loop"
              title="Voice Loop: auto-speak every Coach reply sentence-by-sentence"
              className={`h-7 px-2 rounded-sm border flex items-center gap-1 font-mono text-[11px] uppercase ${
                voiceLoop
                  ? 'border-light-success dark:border-dark-success bg-light-success text-light-on-success dark:bg-dark-success dark:text-dark-on-success'
                  : 'border-light-border-ink/25 dark:border-dark-border-ink/40 bg-light-subtle/60 dark:bg-dark-subtle/60 text-light-muted dark:text-dark-muted'
              }`}
            >
              <Radio className="w-3 h-3" />
              <span className="hidden sm:inline">Loop</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (ttsEnabled) stopCoachSpeech();
                void updatePreferences({ ai_voice_tts_enabled: !ttsEnabled });
              }}
              aria-label="Toggle Coach Voice TTS"
              className="h-7 px-2 rounded-sm border border-light-border-ink/25 dark:border-dark-border-ink/40 flex items-center gap-1 bg-light-subtle/60 dark:bg-dark-subtle/60 font-mono text-label-sm uppercase"
              title="Toggle spoken TTS replies"
            >
              {ttsEnabled ? (
                <Volume2 className="w-3.5 h-3.5 text-light-success dark:text-dark-success" />
              ) : (
                <VolumeX className="w-3.5 h-3.5 text-light-muted dark:text-dark-muted" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setCoachOpen(false)}
              aria-label="Close AI Coach"
              className="lg:hidden w-7 h-7 rounded-sm border border-light-border-ink/25 dark:border-dark-border-ink/40 flex items-center justify-center bg-light-subtle/60 dark:bg-dark-subtle/60"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Compact Coach Memory Popover */}
        {memoryOpen && (
          <div className="editorial-border rounded-sm bg-light-canvas dark:bg-dark-canvas p-2.5 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[11px] uppercase text-light-muted dark:text-dark-muted">
                PERSISTENT COACH MEMORY
              </span>
              <button
                type="button"
                onClick={() => setMemoryOpen(false)}
                aria-label="Close Memory Popover"
                className="text-light-muted hover:text-light-on-canvas"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <textarea
              rows={2}
              value={draftMemory}
              onChange={(e) => setDraftMemory(e.target.value)}
              placeholder="Injuries, gym schedule, food dislikes (e.g., left knee soreness, no dairy mornings)..."
              className="w-full px-2 py-1.5 rounded-sm border border-light-border-ink/25 dark:border-dark-border-ink/40 bg-light-surface dark:bg-dark-surface font-body text-[13px] focus:outline-none focus:ring-1 focus:ring-light-primary"
            />
            <div className="flex items-center justify-end gap-1.5">
              {savedMemory.trim().length > 0 && (
                <button
                  type="button"
                  onClick={() => void handleClearMemory()}
                  className="px-2 py-1 rounded-sm border border-light-border-ink/25 dark:border-dark-border-ink/40 font-mono text-[11px] uppercase text-light-danger dark:text-dark-danger"
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleSaveMemory()}
                className="px-2.5 py-1 rounded-sm bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-mono text-[11px] uppercase"
              >
                Save Memory
              </button>
            </div>
          </div>
        )}

        {/* Autonomy & Compact Voice Preset + Speed Pill Bar */}
        <div className="flex flex-col gap-2 pb-2 border-b border-light-border-ink/15 dark:border-dark-border-ink/30">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted">
              MODE
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-pressed={equipOpen}
                onClick={() => setEquipOpen((v) => !v)}
                aria-label="Toggle Gym Equipment Plan Builder"
                className={`px-2 py-0.5 rounded-sm border font-mono text-[11px] uppercase inline-flex items-center gap-1 ${
                  equipOpen
                    ? 'border-light-primary bg-light-primary text-light-on-primary dark:border-dark-primary dark:bg-dark-primary dark:text-dark-on-primary'
                    : 'border-light-border-ink/25 dark:border-dark-border-ink/40 bg-light-subtle/60 dark:bg-dark-subtle/60'
                }`}
              >
                <Dumbbell className="w-3 h-3" />
                Equip Plan
              </button>
              <SlidingTabList
                id="coach-autonomy-tabs"
                aria-label="Coach autonomy mode"
                className="inline-flex rounded-sm border border-light-border-ink/20 dark:border-dark-border-ink/35 bg-light-subtle/60 dark:bg-dark-subtle/60 p-0.5 gap-0.5"
              >
                <SlidingTabButton
                  active={autonomy === 'confirm_first'}
                  layoutId="coach-autonomy-tab"
                  highlightClassName="bg-light-on-canvas dark:bg-dark-on-canvas"
                  onClick={() => void updatePreferences({ ai_autonomy_mode: 'confirm_first' })}
                  className={`px-2 py-0.5 rounded-sm font-mono text-label-sm uppercase ${
                    autonomy === 'confirm_first'
                      ? 'text-light-canvas dark:text-dark-canvas'
                      : 'text-light-muted dark:text-dark-muted'
                  }`}
                >
                  Confirm-First
                </SlidingTabButton>
                <SlidingTabButton
                  active={autonomy === 'autopilot'}
                  layoutId="coach-autonomy-tab"
                  highlightClassName="bg-light-on-canvas dark:bg-dark-on-canvas"
                  onClick={() => void updatePreferences({ ai_autonomy_mode: 'autopilot' })}
                  className={`px-2 py-0.5 rounded-sm font-mono text-label-sm uppercase ${
                    autonomy === 'autopilot'
                      ? 'text-light-canvas dark:text-dark-canvas'
                      : 'text-light-muted dark:text-dark-muted'
                  }`}
                >
                  Autopilot
                </SlidingTabButton>
              </SlidingTabList>
            </div>
          </div>

          {/* Voice Preset & Speed Pill Bar */}
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex items-center gap-1 flex-wrap">
              {VOICE_PRESETS.map((preset) => {
                const selected = activePreset === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => void updatePreferences({ ai_voice_preset: preset.id })}
                    title={preset.description}
                    className={`px-2 py-0.5 rounded-sm font-mono text-[11px] uppercase transition-colors ${
                      selected
                        ? 'bg-light-on-canvas text-light-canvas dark:bg-dark-on-canvas dark:text-dark-canvas'
                        : 'bg-light-subtle/70 dark:bg-dark-subtle/70 text-light-muted dark:text-dark-muted hover:text-light-on-canvas dark:hover:text-dark-on-canvas'
                    }`}
                  >
                    {preset.shortLabel}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1">
              {VOICE_SPEED_PRESETS.map((sp) => {
                const selected = Math.abs(activeRate - sp.value) < 0.04;
                return (
                  <button
                    key={sp.label}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => void updatePreferences({ ai_voice_rate: sp.value })}
                    className={`px-1.5 py-0.5 rounded-sm font-mono text-[11px] tabular-nums ${
                      selected
                        ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                        : 'bg-light-subtle/70 dark:bg-dark-subtle/70 text-light-muted dark:text-dark-muted'
                    }`}
                  >
                    {sp.label}
                  </button>
                );
              })}
              <button
                type="button"
                aria-pressed={hdVoiceEnabled}
                onClick={() =>
                  void updatePreferences({ ai_hd_voice_enabled: !hdVoiceEnabled })
                }
                title="Toggle Gemini HD Voice (falls back to device voice if unavailable)"
                className={`px-1.5 py-0.5 rounded-sm font-mono text-[11px] uppercase inline-flex items-center gap-0.5 ${
                  hdVoiceEnabled
                    ? 'bg-light-success text-light-on-success dark:bg-dark-success dark:text-dark-on-success'
                    : 'bg-light-subtle/70 dark:bg-dark-subtle/70 text-light-muted dark:text-dark-muted'
                }`}
              >
                <Sparkles className="w-2.5 h-2.5" />
                HD
              </button>
              <button
                type="button"
                onClick={handlePreviewVoice}
                aria-label={speaking ? 'Stop voice preview' : 'Preview coach voice'}
                title={speaking ? 'Stop speaking' : 'Preview selected voice'}
                className="w-6 h-6 rounded-sm border border-light-border-ink/20 dark:border-dark-border-ink/35 flex items-center justify-center bg-light-subtle/60 dark:bg-dark-subtle/60"
              >
                {speaking ? <Square className="w-3 h-3 fill-current" /> : <Play className="w-3 h-3" />}
              </button>
            </div>
          </div>
        </div>

        {/* Gym Equipment Photo Capture -> Workout Split Builder Panel */}
        {equipOpen && (
          <div className="editorial-border rounded-sm bg-light-canvas dark:bg-dark-canvas p-2.5 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[11px] uppercase text-light-primary dark:text-dark-primary inline-flex items-center gap-1">
                <Dumbbell className="w-3 h-3" />
                GYM EQUIPMENT → WORKOUT SPLIT
              </span>
              <button
                type="button"
                onClick={() => setEquipOpen(false)}
                aria-label="Close Equipment Builder"
                className="text-light-muted hover:text-light-on-canvas"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <input
              type="text"
              value={equipNote}
              onChange={(e) => setEquipNote(e.target.value)}
              placeholder="Optional goal/schedule note (e.g., 4 days/wk, dumbbells only)"
              className="w-full px-2.5 py-1.5 rounded-sm border border-light-border-ink/25 dark:border-dark-border-ink/40 bg-light-surface dark:bg-dark-surface font-body text-[13px] focus:outline-none"
            />
            <input
              ref={equipInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={handleEquipmentFilesSelected}
              className="hidden"
              aria-label="Upload gym equipment photos"
            />
            <MotionButton
              type="button"
              disabled={equipScanning}
              onClick={() => equipInputRef.current?.click()}
              className="tactile-keycap w-full py-2 px-3 rounded-sm bg-light-subtle dark:bg-dark-subtle border border-light-border-ink/25 dark:border-dark-border-ink/40 font-mono text-[11px] uppercase inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
            >
              <Upload className="w-3.5 h-3.5 text-light-primary dark:text-dark-primary" />
              {equipScanning
                ? 'Analyzing Equipment & Building Split...'
                : 'Capture / Upload Equipment Photos (1–4)'}
            </MotionButton>
            {equipPhotoMeta.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {equipPhotoMeta.map((p, idx) => (
                  <span
                    key={`${p.name}-${idx}`}
                    className="px-1.5 py-0.5 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border-ink/20 font-mono text-[10px] tabular-nums"
                  >
                    {p.name.slice(0, 14)} ({p.sizeKb}KB)
                  </span>
                ))}
              </div>
            )}
            {equipError && (
              <p className="font-mono text-[11px] text-light-danger dark:text-dark-danger">
                {equipError}
              </p>
            )}
          </div>
        )}

        {/* Proactive Insights Strip */}
        <div className="flex flex-wrap gap-1.5 pb-1">
          {proactiveChips.map((chip) => (
            <button
              key={chip.label}
              type="button"
              disabled={coachBusy}
              onClick={() => void dispatchCoachMessage(chip.prompt, false)}
              className="px-2 py-1 rounded-sm border border-light-border-ink/20 dark:border-dark-border-ink/35 bg-light-subtle/50 dark:bg-dark-subtle/50 font-mono text-label-sm text-left hover:bg-light-subtle dark:hover:bg-dark-subtle disabled:opacity-50"
            >
              {chip.label}
            </button>
          ))}
        </div>
      </div>

      {/* Stream of Messages & Action Cards */}
      <div className="flex-1 overflow-y-auto flex flex-col divide-y divide-light-border-ink/15 dark:divide-dark-border-ink/25 py-1 pr-0.5 min-h-[200px]">
        {/* Equipment Scan Split Preview Card */}
        {equipScan && !equipScan.dismissed && (
          <div className="py-2.5 flex flex-col gap-2">
            <article className="editorial-border rounded bg-light-surface dark:bg-dark-surface p-3 flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-headline text-label-lg uppercase">
                  Equipment-Aligned Split
                </span>
                <span className="px-1.5 py-0.5 rounded-sm bg-light-primary/15 text-light-primary dark:text-dark-primary font-mono text-[10px] uppercase">
                  {equipScan.proposedAction ? 'PROPOSAL' : 'APPLIED'}
                </span>
              </div>

              <div className="flex flex-wrap gap-1">
                {equipScan.plan.detectedEquipment.map((gear) => (
                  <span
                    key={gear}
                    className="px-1.5 py-0.5 rounded-sm border border-light-border-ink/20 dark:border-dark-border-ink/35 bg-light-subtle/70 dark:bg-dark-subtle/70 font-mono text-[10px] uppercase"
                  >
                    {gear}
                  </span>
                ))}
              </div>

              <p className="font-body text-body-md whitespace-pre-wrap leading-snug">
                {equipScan.plan.coachSummary}
              </p>

              <div className="flex flex-col gap-1 border-y border-light-border-ink/15 dark:border-dark-border-ink/30 py-2">
                {equipScan.plan.days.map((day) => (
                  <div
                    key={day.day_of_week}
                    className="flex items-center justify-between gap-2 font-mono text-[11px]"
                  >
                    <span className="font-bold w-9 shrink-0">
                      {DAY_LABELS[day.day_of_week] ?? `D${day.day_of_week}`}
                    </span>
                    <span className="flex-1 truncate">{day.session_name}</span>
                    <span className="text-light-muted dark:text-dark-muted shrink-0">
                      {day.exercises.length > 0 ? `${day.exercises.length} ex` : day.session_type}
                    </span>
                  </div>
                ))}
              </div>

              {equipScan.proposedAction ? (
                <div className="flex items-center gap-2 pt-0.5">
                  <MotionButton
                    type="button"
                    magnetic
                    outerClassName="flex-1 w-full"
                    onClick={() => void handleConfirmEquipmentScan()}
                    className="tactile-keycap w-full py-1.5 rounded-sm bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-mono text-label-sm uppercase inline-flex items-center justify-center gap-1"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Apply Split
                  </MotionButton>
                  <MotionButton
                    type="button"
                    onClick={() =>
                      setEquipScan((prev) => (prev ? { ...prev, dismissed: true } : null))
                    }
                    className="px-3 py-1.5 rounded-sm border border-light-border-ink/25 dark:border-dark-border-ink/40 bg-light-surface dark:bg-dark-surface font-mono text-label-sm uppercase"
                  >
                    Dismiss
                  </MotionButton>
                </div>
              ) : (
                latestEquipmentAudit &&
                !latestEquipmentAudit.reverted_at && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] uppercase text-light-success dark:text-dark-success">
                      SPLIT ACTIVE IN WORKOUT TAB
                    </span>
                    <MotionButton
                      type="button"
                      onClick={() => void undoCoachAudit(latestEquipmentAudit.id)}
                      className="tactile-keycap px-2.5 py-1 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-label-sm uppercase inline-flex items-center gap-1"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Undo
                    </MotionButton>
                  </div>
                )
              )}
            </article>
          </div>
        )}

        {snapshot.aiMessages.map((msg, idx) => {
          const showCursor = isStreamingIntoLast && idx === snapshot.aiMessages.length - 1;
          return (
            <div key={msg.id} className="py-2.5 first:pt-1 flex flex-col gap-2">
              <div
                className={`rounded-sm px-2.5 py-2 flex flex-col gap-1 ${
                  msg.role === 'user'
                    ? 'bg-light-subtle/75 dark:bg-dark-subtle/75 ml-5'
                    : 'bg-transparent'
                }`}
              >
                <span className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted">
                  {msg.role === 'user' ? 'ATHLETE' : 'COACH • GEMINI 3.5 FLASH'}
                </span>
                {msg.attached_images && msg.attached_images.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 py-1">
                    {msg.attached_images.map((img, iIdx) => (
                      <div
                        key={iIdx}
                        className="editorial-border rounded-sm overflow-hidden bg-light-surface dark:bg-dark-surface flex items-center gap-1.5 pr-1.5"
                      >
                        {img.dataUrl && (
                          <img
                            src={img.dataUrl}
                            alt={img.name}
                            className="w-10 h-10 object-cover"
                          />
                        )}
                        <span className="font-mono text-[10px] text-light-muted dark:text-dark-muted truncate max-w-[100px]">
                          {img.name}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                <p className="font-body text-body-md whitespace-pre-wrap leading-relaxed">
                  {msg.content}
                  {showCursor && (
                    <span
                      aria-hidden="true"
                      className="inline-block w-2 h-4 bg-light-primary dark:bg-dark-primary align-middle ml-1 animate-pulse"
                    />
                  )}
                </p>
              </div>

              {/* Confirm-First Proposal Cards */}
              {msg.proposed_actions?.map((action) => (
                <article
                  key={action.proposal_id}
                  className="editorial-border rounded bg-light-surface dark:bg-dark-surface p-3 flex flex-col gap-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-headline text-label-lg">{action.title}</span>
                    <span className="px-1.5 py-0.5 rounded-sm bg-light-warn text-light-on-warn dark:bg-dark-warn dark:text-dark-on-warn font-mono text-label-sm uppercase">
                      PROPOSAL
                    </span>
                  </div>
                  <p className="font-body text-body-md text-light-muted dark:text-dark-muted">
                    {action.rationale}
                  </p>
                  <div className="py-2 border-y border-light-border-ink/15 dark:border-dark-border-ink/30 flex items-center justify-between font-mono text-mono-md tabular-nums gap-2">
                    <span className="text-light-muted dark:text-dark-muted truncate">
                      {action.before_label}
                    </span>
                    <ArrowRight className="w-4 h-4 shrink-0 text-light-primary dark:text-dark-primary" />
                    <span className="text-light-success dark:text-dark-success font-bold truncate">
                      {action.after_label}
                    </span>
                  </div>
                  {action.preview && (
                    <div
                      aria-label="Workout plan approval diff"
                      className="rounded-sm bg-light-subtle/75 dark:bg-dark-subtle/75 p-2.5 flex flex-col gap-2 text-[11px]"
                    >
                      <div className="flex items-center justify-between gap-2 font-mono uppercase">
                        <span className="font-bold text-light-on-surface dark:text-dark-on-surface">
                          {action.preview.split_label}
                        </span>
                        {action.preview.history_preserved && (
                          <span className="text-light-success dark:text-dark-success">
                            HISTORY KEPT
                          </span>
                        )}
                      </div>
                      {action.preview.changes.length > 0 && (
                        <ul className="font-body text-[12px] flex flex-col gap-0.5 text-light-on-surface dark:text-dark-on-surface">
                          {action.preview.changes.map((line, lIdx) => (
                            <li key={lIdx}>{line}</li>
                          ))}
                        </ul>
                      )}
                      {action.preview.days_summary.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {action.preview.days_summary.map((ds) => (
                            <span
                              key={ds.day_of_week}
                              className="editorial-border px-1.5 py-0.5 rounded-sm bg-light-surface dark:bg-dark-surface font-mono tabular-nums"
                            >
                              {ds.day_label}: {ds.exercise_count}ex • ~{ds.est_minutes}m
                            </span>
                          ))}
                        </div>
                      )}
                      <div className="flex flex-wrap gap-1 pt-0.5 font-mono tabular-nums uppercase">
                        {Object.entries(action.preview.weekly_muscle_sets).map(([muscle, sets]) => (
                          <span
                            key={muscle}
                            className="px-1.5 py-0.5 rounded-sm border border-light-border-ink/20 dark:border-dark-border-ink/35 bg-light-surface dark:bg-dark-surface"
                          >
                            {muscle}: {sets}s/wk
                          </span>
                        ))}
                      </div>
                      <span className="font-mono text-[10px] text-light-muted dark:text-dark-muted">
                        {action.preview.effort_rule} • {action.preview.progression_rule}
                      </span>
                    </div>
                  )}
                  <div className="flex items-center gap-2 pt-0.5">
                    <MotionButton
                      type="button"
                      magnetic
                      outerClassName="flex-1 w-full"
                      onClick={() => void confirmCoachAction(msg.id, action)}
                      className="tactile-keycap w-full py-1.5 rounded-sm bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-mono text-label-sm uppercase inline-flex items-center justify-center gap-1"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Confirm Change
                    </MotionButton>
                    <MotionButton
                      type="button"
                      onClick={() => dismissCoachAction(msg.id, action.proposal_id)}
                      className="px-3 py-1.5 rounded-sm border border-light-border-ink/25 dark:border-dark-border-ink/40 bg-light-surface dark:bg-dark-surface font-mono text-label-sm uppercase"
                    >
                      Dismiss
                    </MotionButton>
                  </div>
                </article>
              ))}

              {/* Applied / Autopilot Audit Rows with 1-Click Undo */}
              {msg.applied_audit_ids?.map((auditId) => {
                const entry = snapshot.aiAuditLog.find((a) => a.id === auditId);
                if (!entry) return null;
                return (
                  <div
                    key={auditId}
                    className="py-2 px-2.5 rounded-sm bg-light-subtle/50 dark:bg-dark-subtle/50 border-l-2 border-light-success dark:border-dark-success flex items-center justify-between gap-2"
                  >
                    <div className="flex flex-col min-w-0">
                      <span className="font-mono text-label-sm uppercase text-light-success dark:text-dark-success">
                        {entry.reverted_at ? 'REVERTED' : `APPLIED • ${entry.id.slice(0, 10)}`}
                      </span>
                      <span className="font-body text-body-md truncate">{entry.summary}</span>
                    </div>
                    {!entry.reverted_at && (
                      <MotionButton
                        type="button"
                        onClick={() => void undoCoachAudit(entry.id)}
                        className="tactile-keycap shrink-0 px-2.5 py-1 rounded-sm bg-light-surface dark:bg-dark-surface font-mono text-label-sm uppercase inline-flex items-center gap-1"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Undo
                      </MotionButton>
                    )}
                  </div>
                );
              })}

              {/* Error & Retry Card anchored to failed/interrupted prompt */}
              {coachErrorsByMsgId[msg.id] && (
                <div
                  role="alert"
                  className="editorial-border rounded-sm bg-light-danger/10 dark:bg-dark-danger/15 border-light-danger/45 dark:border-dark-danger/55 p-2.5 flex flex-col gap-2"
                >
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 text-light-danger dark:text-dark-danger mt-0.5" />
                    <p className="font-body text-[13px] text-light-on-canvas dark:text-dark-on-canvas leading-snug">
                      {coachErrorsByMsgId[msg.id].message}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <MotionButton
                      type="button"
                      magnetic
                      disabled={coachBusy}
                      onClick={() =>
                        void retryCoachPrompt({
                          userMsgId: msg.id,
                          prompt: coachErrorsByMsgId[msg.id].prompt,
                        })
                      }
                      className="tactile-keycap px-2.5 py-1 rounded-sm bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-mono text-label-sm uppercase inline-flex items-center gap-1 disabled:opacity-50"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Retry
                    </MotionButton>
                    <button
                      type="button"
                      disabled={coachBusy}
                      onClick={() => {
                        const err = coachErrorsByMsgId[msg.id];
                        if (!err) return;
                        setInput(err.prompt);
                        if (err.images?.length) {
                          setChatImages(
                            err.images.map((img, iIdx) => ({
                              ...img,
                              id: `cimg-${iIdx}-${Date.now()}`,
                            }))
                          );
                        }
                        dismissCoachError(msg.id);
                      }}
                      className="px-2.5 py-1 rounded-sm border border-light-border-ink/25 dark:border-dark-border-ink/40 bg-light-surface dark:bg-dark-surface font-mono text-label-sm uppercase"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => dismissCoachError(msg.id)}
                      aria-label="Dismiss coach error"
                      className="ml-auto px-2 py-1 font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted hover:text-light-on-canvas"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {Object.values(coachErrorsByMsgId)
          .filter((err) => !snapshot.aiMessages.some((m) => m.id === err.targetUserMsgId))
          .map((err) => (
            <div key={err.targetUserMsgId} className="py-2.5">
              <div
                role="alert"
                className="editorial-border rounded-sm bg-light-danger/10 dark:bg-dark-danger/15 border-light-danger/45 dark:border-dark-danger/55 p-2.5 flex flex-col gap-2"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-light-danger dark:text-dark-danger mt-0.5" />
                  <p className="font-body text-[13px] text-light-on-canvas dark:text-dark-on-canvas leading-snug">
                    {err.message}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  {err.code !== 'validation' && (
                    <button
                      type="button"
                      disabled={coachBusy}
                      onClick={() =>
                        void retryCoachPrompt({
                          userMsgId: err.targetUserMsgId,
                          prompt: err.prompt,
                        })
                      }
                      className="tactile-keycap px-2.5 py-1 rounded-sm bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-mono text-label-sm uppercase inline-flex items-center gap-1 disabled:opacity-50"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Retry
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => dismissCoachError(err.targetUserMsgId)}
                    className="px-2.5 py-1 rounded-sm border border-light-border-ink/25 dark:border-dark-border-ink/40 bg-light-surface dark:bg-dark-surface font-mono text-label-sm uppercase"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            </div>
          ))}

        {coachBusy && !isStreamingIntoLast && (
          <div className="py-2.5 px-2.5 flex items-center gap-2 font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted">
            <span>ANALYZING TELEMETRY</span>
            <span
              aria-hidden="true"
              className="inline-block w-2 h-3.5 bg-light-primary dark:bg-dark-primary animate-pulse"
            />
          </div>
        )}
        <div ref={feedEndRef} />
      </div>

      {/* Chat Multi-Image Preview Strip */}
      {chatImages.length > 0 && (
        <div className="pt-2 border-t border-light-border-ink/20 dark:border-dark-border-ink/35 flex flex-col gap-1.5">
          <div className="flex flex-wrap gap-2">
            {chatImages.map((img) => (
              <div
                key={img.id}
                className="relative editorial-border rounded-sm bg-light-subtle dark:bg-dark-subtle p-1 flex items-center gap-1.5"
              >
                <img src={img.dataUrl} alt={img.name} className="w-11 h-11 object-cover rounded-sm" />
                <div className="flex flex-col pr-4">
                  <span className="font-mono text-[10px] truncate max-w-[85px]">{img.name}</span>
                  <span className="font-mono text-[10px] text-light-muted dark:text-dark-muted tabular-nums">
                    {img.sizeKb} KB WebP
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setChatImages((prev) => prev.filter((x) => x.id !== img.id))}
                  aria-label={`Remove ${img.name}`}
                  className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary flex items-center justify-center text-[10px]"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
          <span className="font-mono text-[10px] text-light-muted dark:text-dark-muted">
            Visual meal-calorie &amp; physique estimates are approximate (±15–25%), never exact.
          </span>
        </div>
      )}

      {/* Hidden inputs for Chat Image Attach (Gallery & Camera) */}
      <input
        ref={chatGalleryInputRef}
        type="file"
        accept="image/*"
        multiple
        onChange={handleChatImagesSelected}
        className="hidden"
        aria-label="Choose chat images from gallery"
      />
      <input
        ref={chatCameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleChatImagesSelected}
        className="hidden"
        aria-label="Capture photo with camera for chat"
      />

      {chatAttachMenuOpen && (
        <div className="pt-2 flex items-center gap-1.5">
          <MotionButton
            type="button"
            onClick={() => chatCameraInputRef.current?.click()}
            className="tactile-keycap flex-1 py-1.5 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-label-sm uppercase inline-flex items-center justify-center gap-1"
          >
            <Camera className="w-3.5 h-3.5" /> Camera
          </MotionButton>
          <MotionButton
            type="button"
            onClick={() => chatGalleryInputRef.current?.click()}
            className="tactile-keycap flex-1 py-1.5 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-label-sm uppercase inline-flex items-center justify-center gap-1"
          >
            <ImagePlus className="w-3.5 h-3.5" /> Gallery (Multi)
          </MotionButton>
        </div>
      )}

      {/* Live Hold-to-Talk Voice Waveform & Input Bar */}
      <form
        onSubmit={handleSubmit}
        className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 pt-2.5 border-t border-light-border-ink/20 dark:border-dark-border-ink/40"
      >
        <MotionButton
          type="button"
          magnetic
          outerClassName="shrink-0"
          onPointerDown={handleMicPointerDown}
          onPointerUp={handleMicPointerUp}
          onPointerLeave={handleMicPointerLeave}
          onPointerCancel={handleMicPointerLeave}
          onClick={handleMicClick}
          tooltip={listening ? 'Stop voice' : 'Hold to Talk'}
          tooltipPlacement="top"
          aria-label={listening ? 'Release or tap to send voice' : 'Hold to Talk or tap mic'}
          className={`tactile-keycap w-11 h-11 md:w-10 md:h-10 rounded-sm flex items-center justify-center select-none touch-none ${
            listening
              ? 'bg-light-success text-light-on-success dark:bg-dark-success dark:text-dark-on-success ring-2 ring-light-success/40'
              : 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
          }`}
        >
          <MorphIcon
            active={listening}
            inactiveIcon={<Mic className="w-4 h-4" />}
            activeIcon={<MicOff className="w-4 h-4" />}
            className="w-4 h-4"
          />
        </MotionButton>

        {listening ? (
          <div className="flex-1 min-w-[140px] h-11 md:h-10 rounded-sm border border-light-success/50 dark:border-dark-success/50 bg-light-subtle/80 dark:bg-dark-subtle/80 px-2.5 flex items-center justify-between gap-2">
            <span className="font-mono text-[11px] text-light-on-canvas dark:text-dark-on-canvas truncate">
              {interimTranscript || 'LISTENING — RELEASE TO SEND...'}
            </span>
            <div className="flex items-center gap-1 h-4 shrink-0">
              <span className="wave-bar w-1 h-full bg-light-success dark:bg-dark-success" />
              <span
                className="wave-bar w-1 h-full bg-light-success dark:bg-dark-success"
                style={{ animationDelay: '120ms' }}
              />
              <span
                className="wave-bar w-1 h-full bg-light-success dark:bg-dark-success"
                style={{ animationDelay: '240ms' }}
              />
            </div>
          </div>
        ) : (
          <input
            type="text"
            value={input}
            maxLength={4000}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask Coach..."
            className="flex-1 min-w-[140px] h-11 md:h-10 px-2.5 rounded-sm border border-light-border-ink/25 dark:border-dark-border-ink/40 bg-light-subtle/60 dark:bg-dark-subtle/60 font-body text-body-md focus:outline-none focus:ring-2 focus:ring-light-primary dark:focus:ring-dark-primary"
          />
        )}

        <MotionButton
          type="button"
          onClick={() => setChatAttachMenuOpen((v) => !v)}
          disabled={chatImages.length >= 4 || coachBusy}
          tooltip="Attach photo"
          tooltipPlacement="top"
          aria-label="Attach photo to chat"
          className={`w-11 h-11 md:w-10 md:h-10 rounded-sm border flex items-center justify-center shrink-0 disabled:opacity-40 ${
            chatImages.length > 0 || chatAttachMenuOpen
              ? 'border-light-primary bg-light-primary/15 text-light-primary dark:border-dark-primary dark:text-dark-primary'
              : 'border-light-border-ink/25 dark:border-dark-border-ink/40 bg-light-subtle/60 dark:bg-dark-subtle/60'
          }`}
        >
          <ImagePlus className="w-4 h-4" />
        </MotionButton>

        <MotionButton
          type="submit"
          disabled={(!input.trim() && chatImages.length === 0) || coachBusy}
          tooltip="Send message"
          tooltipPlacement="top"
          aria-label="Send message to AI Coach"
          className="w-11 h-11 md:w-10 md:h-10 rounded-sm border border-light-border-ink/25 dark:border-dark-border-ink/40 bg-light-surface dark:bg-dark-surface flex items-center justify-center shrink-0 disabled:opacity-40"
        >
          <Send className="w-4 h-4" />
        </MotionButton>

        <MotionButton
          type="button"
          onClick={() => setEquipOpen((v) => !v)}
          tooltip="Scan gym equipment"
          tooltipPlacement="top"
          aria-label="Capture gym equipment"
          className={`w-11 h-11 md:w-10 md:h-10 rounded-sm border flex items-center justify-center shrink-0 ${
            equipOpen
              ? 'border-light-primary bg-light-primary/15 text-light-primary dark:border-dark-primary dark:text-dark-primary'
              : 'border-light-border-ink/25 dark:border-dark-border-ink/40 bg-light-subtle/60 dark:bg-dark-subtle/60'
          }`}
        >
          <Dumbbell className="w-4 h-4" />
        </MotionButton>

        <MotionButton
          type="button"
          onClick={() => setFoodModalOpen(true)}
          tooltip="Snap food photo"
          tooltipPlacement="top"
          aria-label="Snap food photo"
          className="w-11 h-11 md:w-10 md:h-10 rounded-sm border border-light-border-ink/25 dark:border-dark-border-ink/40 bg-light-subtle/60 dark:bg-dark-subtle/60 flex items-center justify-center shrink-0"
        >
          <Camera className="w-4 h-4" />
        </MotionButton>
      </form>
    </div>
  );

  return (
    <>
      {/* Desktop Permanent Right Drawer (>=1024px) */}
      <aside
        aria-label="AI Performance Coach Drawer"
        className="hidden lg:flex w-[390px] xl:w-[420px] shrink-0 sticky top-0 h-screen bg-light-surface dark:bg-dark-surface border-l border-light-border-ink/25 dark:border-dark-border-ink/40 p-4 flex-col"
      >
        {drawerContent}
      </aside>

      {/* Mobile & Tablet Bottom Sheet Drawer (<1024px when coachOpen=true) */}
      {coachOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="AI Performance Coach"
          className="lg:hidden fixed inset-0 z-40 flex flex-col justify-end bg-black/55"
        >
          <div className="editorial-card rounded-t bg-light-surface dark:bg-dark-surface p-4 max-h-[86vh] h-[80vh] flex flex-col max-w-lg w-full mx-auto pb-[calc(1rem+env(safe-area-inset-bottom,0px))]">
            {drawerContent}
          </div>
        </div>
      )}
    </>
  );
}
