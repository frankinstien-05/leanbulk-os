export type VoicePresetId =
  | 'us_male'
  | 'british_male'
  | 'friday_female'
  | 'calm_female';

export interface VoicePresetOption {
  id: VoicePresetId;
  gender: 'male' | 'female';
  label: string;
  shortLabel: string;
  description: string;
  geminiVoiceName: string;
  preferredLangs: string[];
  preferredNameKeywords: string[];
  defaultPitch: number;
}

export const VOICE_PRESETS: VoicePresetOption[] = [
  {
    id: 'us_male',
    gender: 'male',
    label: 'US Direct (M)',
    shortLabel: 'US (M)',
    description: 'Clear, crisp US English male voice — unlimited & free on-device.',
    geminiVoiceName: 'Charon',
    preferredLangs: ['en-US', 'en-AU', 'en'],
    preferredNameKeywords: [
      '-iol-',
      '-iom-',
      '-tpd-',
      'google us english male',
      'david',
      'guy',
      'andrew',
      'mark',
      'matthew',
      'brian',
      'male',
    ],
    defaultPitch: 0.95,
  },
  {
    id: 'british_male',
    gender: 'male',
    label: 'British Pro (M)',
    shortLabel: 'British (M)',
    description: 'Clear, crisp UK English male voice — unlimited & free on-device.',
    geminiVoiceName: 'Orus',
    preferredLangs: ['en-GB', 'en-AU', 'en-US'],
    preferredNameKeywords: [
      'google uk english male',
      '-rjs-',
      '-gbd-',
      '-gbb-',
      'daniel',
      'george',
      'ryan',
      'oliver',
      'male',
    ],
    defaultPitch: 0.94,
  },
  {
    id: 'friday_female',
    gender: 'female',
    label: 'F.R.I.D.A.Y. (F)',
    shortLabel: 'FRIDAY (F)',
    description: 'Iron Man-inspired Irish tactical AI female voice — kept exact.',
    geminiVoiceName: 'Aoede',
    preferredLangs: ['en-IE', 'en-GB'],
    preferredNameKeywords: ['moira', 'libby', 'sonia', 'hazel', 'serena', 'female', 'irish'],
    defaultPitch: 1.04,
  },
  {
    id: 'calm_female',
    gender: 'female',
    label: 'English US (F)',
    shortLabel: 'US (F)',
    description: 'Clear English United States female voice — unlimited & free on-device.',
    geminiVoiceName: 'Kore',
    preferredLangs: ['en-US', 'en'],
    preferredNameKeywords: [
      'google us english',
      'english united states',
      '-sfg-',
      '-tpf-',
      '-tpc-',
      'aria',
      'jenny',
      'samantha',
      'zira',
      'female',
    ],
    defaultPitch: 1.01,
  },
];

export const VOICE_SPEED_PRESETS = [
  { label: '0.95x', value: 0.95 },
  { label: '1.08x', value: 1.08 },
  { label: '1.25x', value: 1.25 },
] as const;

export function normalizeVoicePreset(presetId?: string | null): VoicePresetId {
  if (presetId === 'us_male' || presetId === 'indian_male' || presetId === 'indian_english' || presetId === 'direct_coach') {
    return 'us_male';
  }
  if (presetId === 'british_male' || presetId === 'british_pro') return 'british_male';
  if (presetId === 'calm_female') return 'calm_female';
  return 'friday_female';
}

export function getVoicePreset(presetId?: string | null): VoicePresetOption {
  const normalized = normalizeVoicePreset(presetId);
  return VOICE_PRESETS.find((p) => p.id === normalized) ?? VOICE_PRESETS[2];
}

export function cleanTextForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[*_`#>~]/g, '')
    .replace(/^\s*[-•]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function clampVoiceRate(rate?: number | null): number {
  if (typeof rate !== 'number' || Number.isNaN(rate)) return 1.08;
  return Math.max(0.85, Math.min(1.4, Number(rate.toFixed(2))));
}

const ANDROID_MALE_TOKENS = [
  '#male',
  'google uk english male',
  '-end-',
  '-ene-',
  '-enc-',
  '-gbb-',
  '-gbd-',
  '-rjs-',
  '-iol-',
  '-iom-',
  '-tpd-',
  '-aub-',
  '-aud-',
  'daniel',
  'george',
  'ryan',
  'oliver',
  'prabhat',
  'rishi',
  'ravi',
  'hemant',
  'david',
  'guy',
  'andrew',
  'mark',
  'matthew',
  'brian',
  'christopher',
  'eric',
  'roger',
  'steffan',
];

const ANDROID_FEMALE_TOKENS = [
  '#female',
  'google uk english female',
  'google us english',
  '-fis-',
  '-gba-',
  '-gba#',
  '-ahp-',
  '-cxx-',
  '-sfg-',
  '-tpf-',
  '-tpc-',
  'moira',
  'libby',
  'sonia',
  'hazel',
  'serena',
  'aria',
  'jenny',
  'samantha',
  'zira',
  'karen',
  'neerja',
  'heera',
  'natasha',
  'clara',
  'ava',
  'emma',
  'michelle',
];

export function classifySpeechVoiceGender(
  voice: Pick<SpeechSynthesisVoice, 'name' | 'lang'>
): 'male' | 'female' | 'unknown' {
  const lower = `${voice.name} ${voice.lang}`.toLowerCase();
  // Check female tokens containing "female" before bare "male" substring
  if (ANDROID_FEMALE_TOKENS.some((tok) => lower.includes(tok)) || /\bfemale\b/.test(lower)) {
    return 'female';
  }
  if (ANDROID_MALE_TOKENS.some((tok) => lower.includes(tok)) || /\bmale\b/.test(lower)) {
    return 'male';
  }
  return 'unknown';
}

export function matchSpeechSynthesisVoice(
  voices: SpeechSynthesisVoice[],
  presetId: VoicePresetId = 'friday_female'
): SpeechSynthesisVoice | null {
  if (!voices || voices.length === 0) return null;
  const preset = getVoicePreset(presetId);

  // Preserve original F.R.I.D.A.Y. scoring untouched since user confirmed FRIDAY sounds good
  if (preset.id === 'friday_female') {
    let bestFriday: SpeechSynthesisVoice | null = null;
    let bestFridayScore = -1;
    for (const voice of voices) {
      const lang = voice.lang.toLowerCase();
      const name = voice.name.toLowerCase();
      let score = 0;
      for (let i = 0; i < preset.preferredLangs.length; i += 1) {
        const target = preset.preferredLangs[i].toLowerCase();
        if (lang === target) {
          score += 10 - i * 2;
          break;
        }
        if (lang.startsWith(target.split('-')[0])) {
          score += 4 - i;
          break;
        }
      }
      for (const kw of preset.preferredNameKeywords) {
        if (name.includes(kw)) {
          score += 6;
          break;
        }
      }
      if (name.includes('natural') || name.includes('online')) score += 3;
      if (name.includes('google')) score += 2;
      if (score > bestFridayScore) {
        bestFridayScore = score;
        bestFriday = voice;
      }
    }
    return bestFriday ?? voices.find((v) => v.lang.toLowerCase().startsWith('en')) ?? voices[0];
  }

  let bestVoice: SpeechSynthesisVoice | null = null;
  let bestScore = -999;

  for (const voice of voices) {
    const lang = voice.lang.replace('_', '-').toLowerCase();
    const name = voice.name.toLowerCase();
    const detectedGender = classifySpeechVoiceGender(voice);
    let score = 0;

    if (detectedGender === preset.gender) {
      score += 35;
    } else if (detectedGender !== 'unknown') {
      score -= 45;
    }

    for (let i = 0; i < preset.preferredLangs.length; i += 1) {
      const target = preset.preferredLangs[i].toLowerCase();
      if (lang === target) {
        score += 18 - i * 4;
        break;
      }
      if (lang.startsWith(target.split('-')[0])) {
        score += 4 - i;
        break;
      }
    }

    for (const kw of preset.preferredNameKeywords) {
      if (name.includes(kw)) {
        score += 10;
        break;
      }
    }

    if (name.includes('natural') || name.includes('online')) score += 3;
    if (name.includes('google')) score += 2;

    if (score > bestScore) {
      bestScore = score;
      bestVoice = voice;
    }
  }

  return bestVoice ?? voices.find((v) => v.lang.toLowerCase().startsWith('en')) ?? voices[0];
}

export interface SpeakSentenceOptions {
  preset?: VoicePresetId;
  rate?: number;
  hdVoiceEnabled?: boolean;
  immediate?: boolean;
  onStart?: () => void;
  onEnd?: () => void;
  onError?: () => void;
}

interface QueuedSpeechItem {
  text: string;
  options: SpeakSentenceOptions;
}

let activeAudioEl: HTMLAudioElement | null = null;
let speakingNow = false;
let queuePlaying = false;
let speechQueueGeneration = 0;
let pendingSentenceBuffer = '';
let lastQueueOptions: SpeakSentenceOptions = {};
const speechQueue: QueuedSpeechItem[] = [];
const speechListeners = new Set<(speaking: boolean) => void>();

function notifySpeaking(next: boolean) {
  speakingNow = next;
  for (const listener of speechListeners) {
    listener(next);
  }
}

export function isCoachSpeaking(): boolean {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window && window.speechSynthesis.speaking) {
    return true;
  }
  return speakingNow || queuePlaying;
}

export function subscribeCoachSpeechState(listener: (speaking: boolean) => void): () => void {
  speechListeners.add(listener);
  return () => {
    speechListeners.delete(listener);
  };
}

export function stopCoachSpeech(): void {
  speechQueueGeneration += 1;
  speechQueue.length = 0;
  pendingSentenceBuffer = '';
  queuePlaying = false;
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
  if (activeAudioEl) {
    activeAudioEl.pause();
    activeAudioEl.currentTime = 0;
    activeAudioEl = null;
  }
  notifySpeaking(false);
}

export async function playBase64Audio(
  base64: string,
  mimeType = 'audio/wav',
  rate = 1.08,
  callbacks?: { onStart?: () => void; onEnd?: () => void; onError?: () => void }
): Promise<boolean> {
  if (typeof window === 'undefined' || !base64) return false;
  stopCoachSpeech();

  try {
    const audio = new Audio(`data:${mimeType};base64,${base64}`);
    audio.playbackRate = clampVoiceRate(rate);
    activeAudioEl = audio;

    audio.onplay = () => {
      notifySpeaking(true);
      callbacks?.onStart?.();
    };
    audio.onended = () => {
      if (activeAudioEl === audio) activeAudioEl = null;
      notifySpeaking(false);
      callbacks?.onEnd?.();
    };
    audio.onerror = () => {
      if (activeAudioEl === audio) activeAudioEl = null;
      notifySpeaking(false);
      callbacks?.onError?.();
    };

    await audio.play();
    notifySpeaking(true);
    return true;
  } catch {
    activeAudioEl = null;
    notifySpeaking(false);
    callbacks?.onError?.();
    return false;
  }
}

export function getVoicesAsync(): Promise<SpeechSynthesisVoice[]> {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return Promise.resolve([]);
  }
  const existing = window.speechSynthesis.getVoices();
  if (existing.length > 0) return Promise.resolve(existing);

  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.speechSynthesis.removeEventListener('voiceschanged', finish);
      resolve(window.speechSynthesis.getVoices());
    };
    window.speechSynthesis.addEventListener('voiceschanged', finish);
    setTimeout(finish, 250);
  });
}

export async function speakWithPreset(
  text: string,
  preset: VoicePresetId = 'friday_female',
  rate = 1.08,
  callbacks?: { onStart?: () => void; onEnd?: () => void; onError?: () => void }
): Promise<void> {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  const cleaned = cleanTextForSpeech(text).slice(0, 420);
  if (!cleaned) return;

  stopCoachSpeech();

  const voices = await getVoicesAsync();
  const matched = matchSpeechSynthesisVoice(voices, preset);
  const presetMeta = getVoicePreset(preset);

  const utter = new SpeechSynthesisUtterance(cleaned);
  if (matched) {
    utter.voice = matched;
    utter.lang = matched.lang;
  } else {
    utter.lang = presetMeta.preferredLangs[0] ?? 'en-US';
  }
  utter.rate = clampVoiceRate(rate);
  utter.pitch = presetMeta.defaultPitch;

  utter.onstart = () => {
    notifySpeaking(true);
    callbacks?.onStart?.();
  };
  utter.onend = () => {
    notifySpeaking(false);
    callbacks?.onEnd?.();
  };
  utter.onerror = () => {
    notifySpeaking(false);
    callbacks?.onError?.();
  };

  notifySpeaking(true);
  window.speechSynthesis.speak(utter);
}

function extractCompletedSentences(buffer: string): { sentences: string[]; remainder: string } {
  const sentences: string[] = [];
  let current = '';

  for (let i = 0; i < buffer.length; i += 1) {
    const ch = buffer[i];
    current += ch;
    const next = buffer[i + 1];
    const isNewline = ch === '\n';
    const isSentenceEnd =
      (ch === '.' || ch === '!' || ch === '?') && (!next || /\s/.test(next));
    const trimmed = current.trim();
    const isListNumber = /^\d+\.$/.test(trimmed);

    if (isNewline || (isSentenceEnd && !isListNumber && trimmed.length >= 4)) {
      const cleaned = cleanTextForSpeech(current);
      if (cleaned) {
        sentences.push(cleaned);
      }
      current = '';
    }
  }

  return { sentences, remainder: current };
}

function splitLongSentence(text: string, maxLen = 360): string[] {
  if (text.length <= maxLen) return [text];
  const parts: string[] = [];
  let remaining = text;
  while (remaining.length > maxLen) {
    let splitIdx = remaining.lastIndexOf(' ', maxLen);
    if (splitIdx < maxLen * 0.4) splitIdx = maxLen;
    parts.push(remaining.slice(0, splitIdx).trim());
    remaining = remaining.slice(splitIdx).trim();
  }
  if (remaining) parts.push(remaining);
  return parts.filter(Boolean);
}

function playQueuedBase64Audio(
  base64: string,
  mimeType: string,
  rate: number,
  generation: number
): Promise<boolean> {
  if (typeof window === 'undefined' || !base64 || generation !== speechQueueGeneration) {
    return Promise.resolve(false);
  }

  return new Promise((resolve) => {
    try {
      const audio = new Audio(`data:${mimeType};base64,${base64}`);
      audio.playbackRate = clampVoiceRate(rate);
      activeAudioEl = audio;

      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        if (activeAudioEl === audio) activeAudioEl = null;
        resolve(ok);
      };

      audio.onended = () => finish(true);
      audio.onerror = () => finish(false);

      void audio.play().catch(() => finish(false));
    } catch {
      activeAudioEl = null;
      resolve(false);
    }
  });
}

async function speakQueuedUtterance(
  text: string,
  preset: VoicePresetId,
  rate: number,
  generation: number
): Promise<void> {
  if (
    typeof window === 'undefined' ||
    !('speechSynthesis' in window) ||
    generation !== speechQueueGeneration
  ) {
    return;
  }

  const voices = await getVoicesAsync();
  if (generation !== speechQueueGeneration) return;

  const matched = matchSpeechSynthesisVoice(voices, preset);
  const presetMeta = getVoicePreset(preset);

  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(safetyTimer);
      resolve();
    };

    const utter = new SpeechSynthesisUtterance(text);
    if (matched) {
      utter.voice = matched;
      utter.lang = matched.lang;
    } else {
      utter.lang = presetMeta.preferredLangs[0] ?? 'en-US';
    }
    utter.rate = clampVoiceRate(rate);
    utter.pitch = presetMeta.defaultPitch;
    utter.onend = finish;
    utter.onerror = finish;

    // Guard against browsers that occasionally drop speechSynthesis onend events
    const estimatedMs = Math.max(4500, Math.round((text.length * 95) / clampVoiceRate(rate)));
    const safetyTimer = setTimeout(finish, estimatedMs);

    window.speechSynthesis.speak(utter);
  });
}

async function processSpeechQueue(): Promise<void> {
  if (queuePlaying || typeof window === 'undefined') return;
  queuePlaying = true;
  const generation = speechQueueGeneration;
  let startedNotified = false;

  notifySpeaking(true);

  try {
    while (speechQueue.length > 0 && generation === speechQueueGeneration) {
      const nextItem = speechQueue.shift();
      if (!nextItem) continue;

      const preset = nextItem.options.preset ?? 'friday_female';
      const rate = clampVoiceRate(nextItem.options.rate ?? 1.08);
      const hdVoiceEnabled = Boolean(nextItem.options.hdVoiceEnabled);

      if (!startedNotified) {
        startedNotified = true;
        nextItem.options.onStart?.();
      }

      let playedHd = false;
      if (hdVoiceEnabled) {
        try {
          const res = await fetch('/api/coach/tts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: nextItem.text, preset, rate }),
          });
          if (generation !== speechQueueGeneration) break;
          const json = await res.json().catch(() => null);
          if (res.ok && json?.ok && json.audioBase64) {
            playedHd = await playQueuedBase64Audio(
              json.audioBase64,
              json.mimeType || 'audio/wav',
              rate,
              generation
            );
          }
        } catch {
          playedHd = false;
        }
      }

      if (!playedHd && generation === speechQueueGeneration) {
        await speakQueuedUtterance(nextItem.text, preset, rate, generation);
      }
    }
  } finally {
    if (generation === speechQueueGeneration) {
      queuePlaying = false;
      if (speechQueue.length === 0) {
        notifySpeaking(false);
        lastQueueOptions.onEnd?.();
      } else {
        void processSpeechQueue();
      }
    }
  }
}

export function speakSentenceChunk(text: string, options: SpeakSentenceOptions = {}): void {
  if (typeof window === 'undefined' || !text) return;
  lastQueueOptions = options;

  if (options.immediate) {
    const cleaned = cleanTextForSpeech(text);
    if (!cleaned) return;
    for (const part of splitLongSentence(cleaned)) {
      speechQueue.push({ text: part, options });
    }
    void processSpeechQueue();
    return;
  }

  pendingSentenceBuffer += text;
  const { sentences, remainder } = extractCompletedSentences(pendingSentenceBuffer);
  pendingSentenceBuffer = remainder;

  if (sentences.length === 0) return;
  for (const sentence of sentences) {
    for (const part of splitLongSentence(sentence)) {
      speechQueue.push({ text: part, options });
    }
  }
  void processSpeechQueue();
}

export function flushSpeechQueue(options?: SpeakSentenceOptions): void {
  if (typeof window === 'undefined') return;
  const effectiveOptions = options ?? lastQueueOptions;
  const cleaned = cleanTextForSpeech(pendingSentenceBuffer);
  pendingSentenceBuffer = '';

  if (cleaned) {
    for (const part of splitLongSentence(cleaned)) {
      speechQueue.push({ text: part, options: effectiveOptions });
    }
  }

  if (speechQueue.length > 0) {
    void processSpeechQueue();
  }
}
