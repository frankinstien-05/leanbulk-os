'use client';

let sharedAudioCtx: AudioContext | null = null;
let audioUnlocked = false;

function getAudioCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    void sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

export function unlockAudioContext(): boolean {
  const ctx = getAudioCtx();
  if (!ctx) return false;
  try {
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    if (!audioUnlocked) {
      const buffer = ctx.createBuffer(1, 1, 22050);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      source.start(0);
      audioUnlocked = true;
    }
    return true;
  } catch {
    return false;
  }
}

function playTone(
  freq: number,
  durationSec: number,
  type: OscillatorType = 'triangle',
  gainPeak = 0.08,
  delaySec = 0
) {
  const ctx = getAudioCtx();
  if (!ctx) return;

  const start = ctx.currentTime + delaySec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);

  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(gainPeak, start + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(start);
  osc.stop(start + durationSec + 0.02);
}

export function triggerHaptic(pattern: number | number[], enabled = true) {
  if (!enabled || typeof navigator === 'undefined' || !navigator.vibrate) return;
  try {
    navigator.vibrate(pattern);
  } catch {
    // Ignore unsupported platforms
  }
}

export function playHabitCheckSound(soundEnabled = true, hapticsEnabled = true) {
  triggerHaptic([15], hapticsEnabled);
  if (!soundEnabled) return;
  playTone(523.25, 0.09, 'triangle', 0.07, 0);
  playTone(659.25, 0.12, 'triangle', 0.07, 0.06);
}

export function playSRankStampSound(soundEnabled = true, hapticsEnabled = true) {
  triggerHaptic([20, 40, 30], hapticsEnabled);
  if (!soundEnabled) return;
  playTone(220, 0.12, 'square', 0.06, 0);
  playTone(440, 0.15, 'triangle', 0.08, 0.07);
  playTone(659.25, 0.2, 'triangle', 0.08, 0.14);
}

export function playLevelUpFanfare(soundEnabled = true, hapticsEnabled = true) {
  triggerHaptic([30, 50, 30, 50, 60], hapticsEnabled);
  if (!soundEnabled) return;
  playTone(440, 0.14, 'triangle', 0.08, 0);
  playTone(554.37, 0.14, 'triangle', 0.08, 0.1);
  playTone(659.25, 0.16, 'triangle', 0.08, 0.2);
  playTone(880, 0.35, 'triangle', 0.09, 0.3);
}

export function playTimerCompleteBeep(soundEnabled = true, hapticsEnabled = true) {
  triggerHaptic([60, 80, 60], hapticsEnabled);
  if (!soundEnabled) return;
  playTone(784, 0.14, 'sine', 0.06, 0);
  playTone(987.77, 0.16, 'sine', 0.06, 0.16);
  playTone(1174.66, 0.24, 'sine', 0.07, 0.34);
}

interface WakeLockSentinelLike {
  release: () => Promise<void>;
}

export async function requestTimerWakeLock(): Promise<WakeLockSentinelLike | null> {
  if (typeof navigator === 'undefined') return null;
  const nav = navigator as unknown as {
    wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
  };
  if (!nav.wakeLock || typeof document === 'undefined' || document.visibilityState !== 'visible') {
    return null;
  }
  try {
    return await nav.wakeLock.request('screen');
  } catch {
    return null;
  }
}

export async function dispatchRestTimerNotification(
  title = 'LeanBulk OS // Rest Complete',
  body = '00:00 — Next working set is ready.'
): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission !== 'granted') return false;
  try {
    if ('serviceWorker' in navigator) {
      const reg = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1200)),
      ]);
      if (reg && 'showNotification' in reg) {
        await reg.showNotification(title, {
          body,
          icon: '/icons/icon-192.png',
          badge: '/icons/icon-192.png',
          tag: 'lbos-rest-timer',
          renotify: true,
          data: { url: '/workout', category: 'workout' },
        } as NotificationOptions);
        return true;
      }
    }
    new Notification(title, {
      body,
      icon: '/icons/icon-192.png',
      tag: 'lbos-rest-timer',
    });
    return true;
  } catch {
    return false;
  }
}
