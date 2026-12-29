import { GoogleGenAI } from '@google/genai';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { checkAndIncrementAiRateLimit, resolveGeminiApiKey } from '@/lib/gemini/client';
import { cleanTextForSpeech, getVoicePreset } from '@/lib/gemini/voice-presets';
import { getAuthenticatedUser, isSupabaseConfigured } from '@/lib/supabase/server';

const TTS_MODEL = 'gemini-2.5-flash-preview-tts';

const TtsRequestSchema = z.object({
  text: z.string().min(1).max(1000),
  preset: z
    .enum(['us_male', 'british_male', 'friday_female', 'calm_female'])
    .optional()
    .default('friday_female'),
  rate: z.number().min(0.85).max(1.4).optional(),
});

function wrapPcmAsWav(
  pcmData: Buffer,
  sampleRate = 24000,
  numChannels = 1,
  bitsPerSample = 16
): Buffer {
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);

  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcmData.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // AudioFormat = PCM (1)
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcmData.length, 40);

  return Buffer.concat([header, pcmData]);
}

function normalizeAudioForBrowser(
  base64Data: string,
  rawMimeType?: string
): { audioBase64: string; mimeType: string } {
  const mime = (rawMimeType || 'audio/L16;rate=24000').toLowerCase();
  if (
    mime.includes('wav') ||
    mime.includes('mp3') ||
    mime.includes('mpeg') ||
    mime.includes('ogg') ||
    mime.includes('webm')
  ) {
    return { audioBase64: base64Data, mimeType: rawMimeType || 'audio/wav' };
  }

  const rateMatch = mime.match(/rate=(\d+)/);
  const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
  const pcmBytes = Buffer.from(base64Data, 'base64');
  const wavBytes = wrapPcmAsWav(pcmBytes, Number.isFinite(sampleRate) ? sampleRate : 24000);
  return {
    audioBase64: wavBytes.toString('base64'),
    mimeType: 'audio/wav',
  };
}

export async function POST(req: Request) {
  try {
    const auth = await getAuthenticatedUser().catch(() => null);
    if (!auth && isSupabaseConfigured()) {
      return NextResponse.json({ ok: false, error: 'Unauthenticated' }, { status: 401 });
    }

    const body = await req.json().catch(() => null);
    const parsed = TtsRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: 'Invalid TTS payload' }, { status: 400 });
    }

    if (auth) {
      const rate = await checkAndIncrementAiRateLimit(auth.supabase, auth.user.id);
      if (!rate.allowed) {
        return NextResponse.json(
          { ok: false, error: 'Hourly AI quota reached (30/hr). Try again shortly.' },
          { status: 429 }
        );
      }
    }

    const apiKey = await resolveGeminiApiKey(auth?.supabase, auth?.user.id);
    if (!apiKey) {
      return NextResponse.json({
        ok: false,
        error: 'Gemini API key unavailable for HD Voice.',
      });
    }

    const spokenText = cleanTextForSpeech(parsed.data.text).slice(0, 480);
    if (!spokenText) {
      return NextResponse.json({ ok: false, error: 'Empty text for TTS.' }, { status: 400 });
    }

    const presetMeta = getVoicePreset(parsed.data.preset);
    const voiceName = presetMeta.geminiVoiceName;
    const ai = new GoogleGenAI({ apiKey });

    const response = await ai.models.generateContent({
      model: TTS_MODEL,
      contents: `Read this sports coaching message crisply and directly: ${spokenText}`,
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName,
            },
          },
        },
      },
    });

    const parts = response.candidates?.[0]?.content?.parts ?? [];
    const audioPart = parts.find((p) => p.inlineData?.data);
    if (!audioPart?.inlineData?.data) {
      return NextResponse.json({
        ok: false,
        error: 'Gemini TTS returned no audio payload.',
      });
    }

    const normalized = normalizeAudioForBrowser(
      audioPart.inlineData.data,
      audioPart.inlineData.mimeType
    );

    return NextResponse.json({
      ok: true,
      audioBase64: normalized.audioBase64,
      mimeType: normalized.mimeType,
      voiceName,
    });
  } catch (err) {
    const raw = err instanceof Error ? err.message : 'Gemini TTS unavailable';
    const isQuota = raw.includes('429') || raw.toLowerCase().includes('quota');
    return NextResponse.json({
      ok: false,
      error: isQuota
        ? 'Gemini HD TTS daily Free Tier limit (10/day) reached — test Phone Google Voices above or retry after reset.'
        : raw,
    });
  }
}
