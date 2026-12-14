'use client';

import { AlertTriangle, Lock, RefreshCw, ShieldAlert, Trash2, WifiOff } from 'lucide-react';

export type ErrorCategory =
  | 'auth'
  | 'permission'
  | 'network'
  | 'bootstrap'
  | 'not_found'
  | 'unexpected';

export function classifyError(err: unknown): ErrorCategory {
  const msg = (err instanceof Error ? err.message : String(err ?? '')).toLowerCase();
  if (msg.includes('401') || msg.includes('unauthenticated') || msg.includes('jwt')) {
    return 'auth';
  }
  if (msg.includes('403') || msg.includes('permission denied') || msg.includes('allowlist')) {
    return 'permission';
  }
  if (
    msg.includes('network') ||
    msg.includes('failed to fetch') ||
    msg.includes('offline') ||
    msg.includes('load failed')
  ) {
    return 'network';
  }
  if (msg.includes('bootstrap') || msg.includes('supabase') || msg.includes('postgres')) {
    return 'bootstrap';
  }
  if (msg.includes('404') || msg.includes('not found')) {
    return 'not_found';
  }
  return 'unexpected';
}

const ERROR_META: Record<
  ErrorCategory,
  { code: string; title: string; guidance: string; Icon: typeof AlertTriangle }
> = {
  auth: {
    code: 'ERR_401 • SESSION',
    title: 'ATHLETE SESSION EXPIRED',
    guidance:
      'Your Supabase session cookie is missing or expired. Re-authenticate on the login screen to resume syncing.',
    Icon: Lock,
  },
  permission: {
    code: 'ERR_403 • RLS / ALLOWLIST',
    title: 'ACCESS RESTRICTED',
    guidance:
      'Database row-level permissions or allowlist rules denied this operation. Verify your signed-in account or schema grants.',
    Icon: ShieldAlert,
  },
  network: {
    code: 'ERR_NET • OFFLINE',
    title: 'CONNECTION INTERRUPTED',
    guidance:
      'Unable to reach the server. Check mobile data/Wi-Fi, or continue logging offline in your local IndexedDB queue.',
    Icon: WifiOff,
  },
  bootstrap: {
    code: 'ERR_SYNC • DATABASE',
    title: 'TELEMETRY SYNC FAILED',
    guidance:
      'Could not hydrate your athlete profile from PostgreSQL. Retry syncing or clear stale local cache.',
    Icon: AlertTriangle,
  },
  not_found: {
    code: 'ERR_404 • ROUTE',
    title: 'PAGE NOT FOUND',
    guidance:
      'This route does not exist in LeanBulk OS. Return to the Today Command Center.',
    Icon: AlertTriangle,
  },
  unexpected: {
    code: 'ERR_UI • RUNTIME',
    title: 'CLIENT RUNTIME EXCEPTION',
    guidance:
      'A rendering error occurred in the UI. You can retry immediately or reset cached app data without losing Supabase records.',
    Icon: AlertTriangle,
  },
};

interface ErrorScreenProps {
  category?: ErrorCategory;
  message?: string;
  onRetry?: () => void;
  showResetCache?: boolean;
}

export function ErrorScreen({
  category,
  message,
  onRetry,
  showResetCache = true,
}: ErrorScreenProps) {
  const resolvedCategory = category ?? classifyError(message);
  const meta = ERROR_META[resolvedCategory];
  const Icon = meta.Icon;

  async function handleResetCacheAndReload() {
    try {
      if (typeof window !== 'undefined') {
        if ('indexedDB' in window) {
          indexedDB.deleteDatabase('leanbulk-os-offline');
        }
        if ('caches' in window) {
          const keys = await caches.keys();
          await Promise.all(keys.map((k) => caches.delete(k)));
        }
        window.location.href = '/';
      }
    } catch {
      window.location.reload();
    }
  }

  return (
    <main className="min-h-screen bg-[#F5F3EE] dark:bg-[#121210] text-[#141413] dark:text-[#F2EFE9] flex items-center justify-center p-4">
      <div className="w-full max-w-md border-[1.5px] border-[#1A1917] dark:border-[#3A3832] shadow-[3px_3px_0_#1A1917] rounded bg-[#FFFFFF] dark:bg-[#1A1A17] p-6 flex flex-col gap-4">
        <div className="flex items-center justify-between border-b border-[#1A1917] dark:border-[#3A3832] pb-3">
          <span className="border-[1.5px] border-[#1A1917] px-2 py-0.5 rounded-sm bg-[#D9381E] text-white font-mono text-[11px] uppercase">
            LEANBULK OS
          </span>
          <span className="border-[1.5px] border-[#1A1917] dark:border-[#3A3832] px-2 py-0.5 rounded-sm bg-[#EDEAE2] dark:bg-[#24231F] font-mono text-[11px] uppercase">
            {meta.code}
          </span>
        </div>

        <div className="flex items-start gap-3">
          <div className="border-[1.5px] border-[#1A1917] p-2 rounded-sm bg-[#D9381E]/10 text-[#D9381E] shrink-0">
            <Icon className="w-5 h-5" />
          </div>
          <div className="flex flex-col gap-1 min-w-0">
            <h1 className="font-headline text-xl font-bold uppercase tracking-tight">
              {meta.title}
            </h1>
            <p className="text-sm text-[#5C5A54] dark:text-[#A39F95]">{meta.guidance}</p>
          </div>
        </div>

        {message && (
          <div className="border-[1.5px] border-[#1A1917] dark:border-[#3A3832] rounded-sm bg-[#EDEAE2] dark:bg-[#24231F] p-3 font-mono text-xs break-words">
            {message}
          </div>
        )}

        <div className="flex flex-col gap-2 pt-2">
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="border-[1.5px] border-[#1A1917] shadow-[3px_3px_0_#1A1917] w-full py-2.5 rounded-sm bg-[#D9381E] text-white font-mono text-xs uppercase font-semibold inline-flex items-center justify-center gap-2"
            >
              <RefreshCw className="w-4 h-4" /> Retry Recovery
            </button>
          )}

          {resolvedCategory === 'auth' || resolvedCategory === 'permission' ? (
            <a
              href="/login"
              className="border-[1.5px] border-[#1A1917] shadow-[3px_3px_0_#1A1917] w-full py-2.5 rounded-sm bg-[#FFFFFF] dark:bg-[#24231F] font-mono text-xs uppercase font-semibold text-center"
            >
              Go to Athlete Login
            </a>
          ) : (
            <a
              href="/"
              className="border-[1.5px] border-[#1A1917] w-full py-2 rounded-sm bg-[#EDEAE2] dark:bg-[#24231F] font-mono text-xs uppercase font-semibold text-center"
            >
              Return to Today Command Center
            </a>
          )}

          {showResetCache && (
            <button
              type="button"
              onClick={handleResetCacheAndReload}
              className="border-[1.5px] border-[#1A1917] dark:border-[#3A3832] w-full py-2 rounded-sm bg-transparent font-mono text-xs uppercase text-[#5C5A54] dark:text-[#A39F95] inline-flex items-center justify-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" /> Clear Local Cache &amp; Reload
            </button>
          )}
        </div>
      </div>
    </main>
  );
}
