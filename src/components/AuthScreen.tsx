import React, { useState } from 'react';
import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
} from 'firebase/auth';
import { ArrowRight, CheckCircle2, Lock, Mail, Moon, ShieldCheck, Sun, Workflow } from 'lucide-react';
import { auth, FIREBASE_PROJECT_ID, googleProvider } from '../lib/firebase';

interface AuthScreenProps {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  inviteHint?: { orgId: string; inviteId: string } | null;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({ theme, onToggleTheme, inviteHint }) => {
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [providerHelp, setProviderHelp] = useState(false);
  const [verificationSent, setVerificationSent] = useState(false);

  const handleGoogleSignIn = async () => {
    setError(null);
    setProviderHelp(false);
    setLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in failed.';
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setProviderHelp(false);
    setLoading(true);
    try {
      if (mode === 'signup') {
        const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
        if (fullName.trim()) {
          await updateProfile(cred.user, { displayName: fullName.trim() });
        }
        await sendEmailVerification(cred.user);
        setVerificationSent(true);
      } else {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      }
    } catch (err) {
      const code = (err as { code?: string }).code || '';
      if (code === 'auth/operation-not-allowed') {
        setProviderHelp(true);
        setError('Email/Password sign-in is not yet enabled in your Firebase Authentication console.');
      } else {
        setError(err instanceof Error ? err.message : 'Authentication failed.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      <header className="flex items-center justify-between gap-8 px-6 lg:px-10 py-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
          <div className="w-8 h-8 rounded-lg bg-[#0B1221] text-white flex items-center justify-center">
            <Workflow className="w-4 h-4 text-blue-400" />
          </div>
          <span className="text-lg font-bold font-display tracking-tight">FlowPilot AI</span>
        </div>
        <button
          type="button"
          onClick={onToggleTheme}
          aria-label="Toggle color mode"
          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
        >
          {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          {theme === 'dark' ? 'Light Mode' : 'Dark Mode'}
        </button>
      </header>

      <main className="flex-1 grid lg:grid-cols-12 max-w-6xl w-full mx-auto items-center gap-10 px-6 py-12">
        <section className="lg:col-span-6 space-y-6">
          <h1 className="text-3xl sm:text-4xl font-bold font-display tracking-tight text-slate-900 dark:text-white leading-tight [text-wrap:balance]">
            Multi-tenant workflow automation powered by Gemini AI
          </h1>
          <p className="text-base text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
            Build visual automation graphs, run authenticated webhooks, connect reusable Gemini AI agents, and monitor step-by-step execution logs with strict organization isolation.
          </p>

          <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800 max-w-lg">
            <div className="flex items-start gap-3 text-sm text-slate-700 dark:text-slate-300">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <span>Instant demo onboarding: Sign in with Google to auto-provision your workspace and 3 runnable example flows.</span>
            </div>
            <div className="flex items-start gap-3 text-sm text-slate-700 dark:text-slate-300">
              <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
              <span>Server-side AES-256-GCM credential vault and Firestore RBAC rules per organization.</span>
            </div>
          </div>

          {inviteHint && (
            <div className="p-4 rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-sm text-blue-900 dark:text-blue-200 max-w-lg">
              You have a pending organization invitation (<span className="font-mono text-xs">{inviteHint.orgId}</span>). Sign in with the invited email address to accept automatically.
            </div>
          )}
        </section>

        <section className="lg:col-span-6 w-full max-w-md mx-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 sm:p-8 space-y-6">
            <div className="space-y-1">
              <h2 className="text-xl font-semibold font-display text-slate-900 dark:text-white">
                {mode === 'signin' ? 'Sign in to FlowPilot AI' : 'Create your workspace account'}
              </h2>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Use Google for one-click verified workspace access, or sign in with email.
              </p>
            </div>

            <button
              type="button"
              disabled={loading}
              onClick={handleGoogleSignIn}
              className="w-full inline-flex items-center justify-center gap-2.5 px-4 py-2.5 rounded-lg bg-[#0B1221] dark:bg-blue-600 text-white text-sm font-medium hover:bg-slate-800 dark:hover:bg-blue-700 disabled:opacity-50 transition-colors"
            >
              <span>Continue with Google</span>
              <ArrowRight className="w-4 h-4" />
            </button>

            <div className="relative flex items-center py-1">
              <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
              <span className="mx-3 text-xs text-slate-400">or email &amp; password</span>
              <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => {
                  setMode('signin');
                  setError(null);
                }}
                className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  mode === 'signin'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('signup');
                  setError(null);
                }}
                className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  mode === 'signup'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Create Account
              </button>
            </div>

            <form onSubmit={handleEmailAuth} className="space-y-4">
              {mode === 'signup' && (
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Full Name
                  </label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Alex Morgan"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Work Email
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@company.com"
                    className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              {error && (
                <div className="p-3 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300 space-y-1.5">
                  <p>{error}</p>
                  {providerHelp && (
                    <p className="text-slate-600 dark:text-slate-400">
                      To enable Email/Password auth: open Firebase Console for project{' '}
                      <span className="font-mono">{FIREBASE_PROJECT_ID}</span> &rarr; Authentication &rarr; Sign-in method &rarr; Enable Email/Password. Or click{' '}
                      <strong>Continue with Google</strong> above.
                    </p>
                  )}
                </div>
              )}

              {verificationSent && (
                <div className="p-3 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-xs text-emerald-800 dark:text-emerald-300">
                  Verification email sent. Confirm your email link, then reload or sign in.
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-sm font-medium text-slate-900 dark:text-white disabled:opacity-50 transition-colors"
              >
                {loading
                  ? 'Authenticating...'
                  : mode === 'signin'
                    ? 'Sign In with Email'
                    : 'Create Account with Email'}
              </button>
            </form>
          </div>
        </section>
      </main>
    </div>
  );
};
