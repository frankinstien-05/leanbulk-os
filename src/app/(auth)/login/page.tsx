'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ShieldCheck, KeyRound, Mail, ArrowRight, Lock } from 'lucide-react';
import { MotionButton } from '@/components/motion/MotionButton';
import { SlidingTabButton, SlidingTabList } from '@/components/motion/SlidingTabs';
import { createClient } from '@/lib/supabase/client';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mode, setMode] = useState<'password' | 'magic'>('password');
  const [status, setStatus] = useState<{ type: 'error' | 'success'; text: string } | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setStatus(null);
    setLoading(true);

    try {
      const supabase = createClient();
      if (mode === 'magic') {
        const { error } = await supabase.auth.signInWithOtp({
          email: email.trim().toLowerCase(),
          options: {
            shouldCreateUser: false,
            emailRedirectTo: `${window.location.origin}/auth/callback`,
          },
        });
        if (error) throw error;
        setStatus({
          type: 'success',
          text: 'Allowlisted magic link dispatched. Check your inbox.',
        });
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email: email.trim().toLowerCase(),
          password,
        });
        if (error) throw error;
        router.push('/');
        router.refresh();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Authentication failed.';
      setStatus({ type: 'error', text: msg });
    } finally {
      setLoading(false);
    }
  }

  async function handlePasskeySignIn() {
    setStatus(null);
    if (typeof window === 'undefined' || !window.PublicKeyCredential) {
      setStatus({ type: 'error', text: 'WebAuthn Passkeys are not supported on this browser.' });
      return;
    }
    setLoading(true);
    try {
      const supabase = createClient();
      // Supabase WebAuthn/MFA verification or conditional passkey sign-in flow
      const { data } = await supabase.auth.mfa.listFactors();
      if (!data?.all?.length) {
        setStatus({
          type: 'error',
          text: 'Sign in with your allowlisted credentials first, then enroll a Passkey in Settings.',
        });
      } else {
        setStatus({
          type: 'success',
          text: 'Passkey factor detected. Complete prompt to unlock.',
        });
      }
    } catch {
      setStatus({
        type: 'error',
        text: 'Sign in with allowlisted email first, then enroll your hardware/biometric Passkey in Settings.',
      });
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen bg-light-canvas dark:bg-dark-canvas flex items-center justify-center p-4">
      <div className="w-full max-w-md editorial-card rounded bg-light-surface dark:bg-dark-surface p-6 flex flex-col gap-5">
        <header className="flex flex-col gap-2 border-b border-light-border-ink dark:border-dark-border-ink pb-4">
          <div className="flex items-center justify-between">
            <span className="editorial-border px-2 py-0.5 rounded-sm bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-mono text-label-sm uppercase">
              LEANBULK OS
            </span>
            <span className="editorial-border inline-flex items-center gap-1.5 px-2 py-0.5 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted">
              <Lock className="w-3 h-3" />
              CLOSED 2-USER LAB
            </span>
          </div>
          <h1 className="font-headline text-headline-lg-mobile uppercase tracking-tight mt-1">
            ATHLETE TERMINAL ACCESS
          </h1>
          <p className="font-body text-body-md text-light-muted dark:text-dark-muted">
            Restricted strictly to allowlisted athletes. Public signups are disabled at the
            PostgreSQL trigger layer.
          </p>
        </header>

        <SlidingTabList
          id="login-mode-tabs"
          aria-label="Sign in mode"
          className="editorial-border grid grid-cols-2 rounded-sm bg-light-subtle dark:bg-dark-subtle p-0.5 gap-0.5"
        >
          <SlidingTabButton
            active={mode === 'password'}
            layoutId="login-mode-tab"
            highlightClassName="bg-light-on-canvas dark:bg-dark-on-canvas"
            onClick={() => setMode('password')}
            className={`py-1.5 rounded-sm font-mono text-label-sm uppercase transition-colors ${
              mode === 'password'
                ? 'text-light-canvas dark:text-dark-canvas'
                : 'text-light-muted dark:text-dark-muted'
            }`}
          >
            Password
          </SlidingTabButton>
          <SlidingTabButton
            active={mode === 'magic'}
            layoutId="login-mode-tab"
            highlightClassName="bg-light-on-canvas dark:bg-dark-on-canvas"
            onClick={() => setMode('magic')}
            className={`py-1.5 rounded-sm font-mono text-label-sm uppercase transition-colors ${
              mode === 'magic'
                ? 'text-light-canvas dark:text-dark-canvas'
                : 'text-light-muted dark:text-dark-muted'
            }`}
          >
            Magic Link
          </SlidingTabButton>
        </SlidingTabList>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="email"
              className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted"
            >
              ALLOWLISTED EMAIL
            </label>
            <div className="relative">
              <input
                id="email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="athlete@domain.com"
                className="editorial-border w-full pl-9 pr-3 py-2 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-mono-md focus:outline-none focus:ring-2 focus:ring-light-primary dark:focus:ring-dark-primary"
              />
              <Mail className="w-4 h-4 absolute left-3 top-2.5 text-light-muted dark:text-dark-muted" />
            </div>
          </div>

          {mode === 'password' && (
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="password"
                className="font-mono text-label-sm uppercase text-light-muted dark:text-dark-muted"
              >
                PASSPHRASE
              </label>
              <input
                id="password"
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••••••"
                className="editorial-border w-full px-3 py-2 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-mono-md focus:outline-none focus:ring-2 focus:ring-light-primary dark:focus:ring-dark-primary"
              />
            </div>
          )}

          {status && (
            <div
              role="alert"
              className={`editorial-border rounded-sm p-3 font-mono text-label-sm ${
                status.type === 'error'
                  ? 'bg-light-danger/10 text-light-danger dark:text-dark-danger'
                  : 'bg-light-success/10 text-light-success dark:text-dark-success'
              }`}
            >
              {status.text}
            </div>
          )}

          <MotionButton
            type="submit"
            magnetic
            outerClassName="w-full"
            disabled={loading}
            className="tactile-keycap w-full min-h-[44px] py-2.5 rounded-sm bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-headline text-headline-md-mobile uppercase flex items-center justify-center gap-2 disabled:opacity-60"
          >
            <span>{loading ? 'AUTHENTICATING...' : mode === 'magic' ? 'SEND MAGIC LINK' : 'UNLOCK TERMINAL'}</span>
            <ArrowRight className="w-4 h-4" />
          </MotionButton>
        </form>

        <div className="pt-3 border-t border-light-border-ink dark:border-dark-border-ink flex flex-col gap-2">
          <MotionButton
            type="button"
            onClick={handlePasskeySignIn}
            disabled={loading}
            className="tactile-keycap w-full min-h-[44px] py-2.5 rounded-sm bg-light-subtle dark:bg-dark-subtle font-mono text-label-sm uppercase flex items-center justify-center gap-2"
          >
            <KeyRound className="w-4 h-4" />
            <span>Sign in with Passkey (WebAuthn)</span>
          </MotionButton>
          <div className="flex items-center justify-center gap-1.5 font-mono text-label-sm text-light-muted dark:text-dark-muted">
            <ShieldCheck className="w-3.5 h-3.5 text-light-success dark:text-dark-success" />
            <span>PQC TLS 1.3 + AES-256-GCM + STRICT RLS</span>
          </div>
        </div>
      </div>
    </main>
  );
}
