import { describe, expect, it } from 'vitest';
import {
  classifySpeechVoiceGender,
  matchSpeechSynthesisVoice,
  normalizeVoicePreset,
} from '@/lib/gemini/voice-presets';

const MOCK_ANDROID_VOICES = [
  { name: 'en-in-x-ahp-local', lang: 'en-IN', localService: true, default: false, voiceURI: 'en-in-x-ahp-local' },
  { name: 'en-in-x-end-local', lang: 'en-IN', localService: true, default: false, voiceURI: 'en-in-x-end-local' },
  { name: 'Google US English', lang: 'en-US', localService: false, default: true, voiceURI: 'Google US English' },
  { name: 'en-us-x-iol-local', lang: 'en-US', localService: true, default: false, voiceURI: 'en-us-x-iol-local' },
  { name: 'Google UK English Female', lang: 'en-GB', localService: false, default: false, voiceURI: 'Google UK English Female' },
  { name: 'en-gb-x-rjs-local', lang: 'en-GB', localService: true, default: false, voiceURI: 'en-gb-x-rjs-local' },
  { name: 'en-ie-x-moira-local', lang: 'en-IE', localService: true, default: false, voiceURI: 'en-ie-x-moira-local' },
] as unknown as SpeechSynthesisVoice[];

describe('Android Chrome Voice Classification & Matching', () => {
  it('classifies Android internal male and female tokens accurately', () => {
    expect(classifySpeechVoiceGender(MOCK_ANDROID_VOICES[0])).toBe('female'); // en-in-x-ahp-local
    expect(classifySpeechVoiceGender(MOCK_ANDROID_VOICES[1])).toBe('male');   // en-in-x-end-local
    expect(classifySpeechVoiceGender(MOCK_ANDROID_VOICES[2])).toBe('female'); // Google US English
    expect(classifySpeechVoiceGender(MOCK_ANDROID_VOICES[3])).toBe('male');   // en-us-x-iol-local
    expect(classifySpeechVoiceGender(MOCK_ANDROID_VOICES[4])).toBe('female'); // Google UK English Female
    expect(classifySpeechVoiceGender(MOCK_ANDROID_VOICES[5])).toBe('male');   // en-gb-x-rjs-local
  });

  it('picks true male voices for us_male and british_male even when female voices appear earlier', () => {
    const usMale = matchSpeechSynthesisVoice(MOCK_ANDROID_VOICES, 'us_male');
    const britishMale = matchSpeechSynthesisVoice(MOCK_ANDROID_VOICES, 'british_male');
    expect(usMale?.name).toBe('en-us-x-iol-local');
    expect(britishMale?.name).toBe('en-gb-x-rjs-local');
  });

  it('preserves FRIDAY Irish/UK female selection and selects English United States female', () => {
    const friday = matchSpeechSynthesisVoice(MOCK_ANDROID_VOICES, 'friday_female');
    const usFemale = matchSpeechSynthesisVoice(MOCK_ANDROID_VOICES, 'calm_female');
    expect(friday?.name).toBe('en-ie-x-moira-local');
    expect(usFemale?.name).toBe('Google US English');
  });

  it('normalizes legacy preset ids cleanly onto the 4 active voices', () => {
    expect(normalizeVoicePreset('indian_male')).toBe('us_male');
    expect(normalizeVoicePreset('direct_coach')).toBe('us_male');
    expect(normalizeVoicePreset('british_pro')).toBe('british_male');
    expect(normalizeVoicePreset('friday_female')).toBe('friday_female');
    expect(normalizeVoicePreset('calm_female')).toBe('calm_female');
  });
});
