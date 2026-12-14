'use client';

export type PushSyncStatus =
  | 'subscribed'
  | 'permission_denied'
  | 'permission_default'
  | 'unsupported'
  | 'missing_vapid'
  | 'unauthenticated'
  | 'sent'
  | 'error';

export interface PushActionResult {
  ok: boolean;
  status: PushSyncStatus;
  message: string;
  endpoint?: string;
}

/**
 * Converts a URL-safe Base64 VAPID public key into a Uint8Array<ArrayBuffer>.
 * Android Chrome's PushManager.subscribe() rejects raw Base64 strings.
 */
export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const clean = base64String.trim();
  const padding = '='.repeat((4 - (clean.length % 4)) % 4);
  const base64 = (clean + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function isPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'Notification' in window &&
    'serviceWorker' in navigator &&
    'PushManager' in window
  );
}

export function getPushPermissionState(): NotificationPermission | 'unsupported' {
  if (!isPushSupported()) return 'unsupported';
  return Notification.permission;
}

function getConfiguredVapidPublicKey(): string | null {
  const key = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim();
  if (!key || key.startsWith('your-')) return null;
  return key;
}

function uint8ArraysEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

async function getPushRegistration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration('/');
  if (!existing) {
    await navigator.serviceWorker.register('/sw.js');
  }
  return navigator.serviceWorker.ready;
}

async function ensurePushSubscription(requestPermission: boolean): Promise<PushActionResult> {
  if (!isPushSupported()) {
    return {
      ok: false,
      status: 'unsupported',
      message: 'Web Push is not supported in this browser.',
    };
  }

  const vapidPublic = getConfiguredVapidPublicKey();
  if (!vapidPublic) {
    return {
      ok: false,
      status: 'missing_vapid',
      message: 'Configure NEXT_PUBLIC_VAPID_PUBLIC_KEY to enable mobile push.',
    };
  }

  if (Notification.permission === 'denied') {
    return {
      ok: false,
      status: 'permission_denied',
      message: 'Notification permission is blocked in browser settings.',
    };
  }

  if (Notification.permission !== 'granted') {
    if (!requestPermission) {
      return {
        ok: false,
        status: 'permission_default',
        message: 'Notification permission has not been granted yet.',
      };
    }
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') {
      return {
        ok: false,
        status: 'permission_denied',
        message:
          perm === 'denied'
            ? 'Notification permission denied.'
            : 'Notification permission request dismissed.',
      };
    }
  }

  try {
    const reg = await getPushRegistration();
    const applicationServerKey = urlBase64ToUint8Array(vapidPublic);
    let sub = await reg.pushManager.getSubscription();

    // Re-subscribe cleanly if an existing subscription used a rotated VAPID key.
    if (sub?.options?.applicationServerKey) {
      const existingKey = new Uint8Array(sub.options.applicationServerKey);
      if (!uint8ArraysEqual(existingKey, applicationServerKey)) {
        await sub.unsubscribe().catch(() => {});
        sub = null;
      }
    }

    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey,
      });
    }

    const res = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sub.toJSON()),
    });

    if (res.status === 401) {
      return {
        ok: false,
        status: 'unauthenticated',
        message: 'Sign in required to save push subscription.',
      };
    }

    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json?.ok) {
      return {
        ok: false,
        status: 'error',
        message: json?.error ?? `Failed to save push subscription (HTTP ${res.status}).`,
      };
    }

    return {
      ok: true,
      status: 'subscribed',
      message: 'Web Push subscription active on this device.',
      endpoint: sub.endpoint,
    };
  } catch (err) {
    return {
      ok: false,
      status: 'error',
      message: err instanceof Error ? err.message : 'Push subscription failed.',
    };
  }
}

/**
 * Requests Notification permission (if needed), subscribes via PushManager with
 * a Uint8Array VAPID key, and persists the subscription to /api/push/subscribe.
 */
export async function subscribeWebPush(): Promise<PushActionResult> {
  return ensurePushSubscription(true);
}

/**
 * Silent auto-sync on app mount: if Notification.permission is already 'granted',
 * ensures PushManager has an active subscription and syncs it to the server.
 */
export async function syncExistingPushPermission(): Promise<PushActionResult> {
  if (!isPushSupported()) {
    return {
      ok: false,
      status: 'unsupported',
      message: 'Web Push is not supported in this browser.',
    };
  }
  if (Notification.permission !== 'granted') {
    return {
      ok: false,
      status:
        Notification.permission === 'denied' ? 'permission_denied' : 'permission_default',
      message: 'Notification permission not granted.',
    };
  }
  return ensurePushSubscription(false);
}

/**
 * Triggers an immediate real Web Push notification via /api/push/test.
 */
export async function sendTestPushNotification(): Promise<PushActionResult> {
  try {
    const res = await fetch('/api/push/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json?.ok) {
      return {
        ok: false,
        status: res.status === 401 ? 'unauthenticated' : 'error',
        message: json?.error ?? `Test push failed (HTTP ${res.status}).`,
      };
    }
    return {
      ok: true,
      status: 'sent',
      message:
        json?.message ??
        `Test notification dispatched to ${json?.sent ?? 1} device(s).`,
    };
  } catch (err) {
    return {
      ok: false,
      status: 'error',
      message: err instanceof Error ? err.message : 'Network error sending test push.',
    };
  }
}
