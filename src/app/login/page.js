'use client';

import { useState, useEffect, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ShieldCheck,
  Lock,
  Mail,
  Eye,
  EyeOff,
  Package,
  Cog,
  Truck,
  PackageCheck,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import { useSession } from '@/hooks/useSession';
import { getDefaultLandingPage } from '@/lib/permissions';

// ---------------------------------------------------------------------------
// Safe Remembered Email Helpers (Browser LocalStorage - Email Only)
// ---------------------------------------------------------------------------
const REMEMBERED_EMAIL_KEY = 'otd_remembered_email';
const LEGACY_SAVED_LOGINS_KEY = 'otd_saved_credentials_v1';

function getRememberedEmail() {
  if (typeof window === 'undefined') return '';
  try {
    return localStorage.getItem(REMEMBERED_EMAIL_KEY) || '';
  } catch {
    return '';
  }
}

function saveRememberedEmail(email) {
  if (typeof window === 'undefined') return;
  try {
    if (email) {
      localStorage.setItem(REMEMBERED_EMAIL_KEY, String(email).trim().toLowerCase());
    } else {
      localStorage.removeItem(REMEMBERED_EMAIL_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

function clearLegacySavedCredentials() {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(LEGACY_SAVED_LOGINS_KEY);
  } catch {
    // Ignore storage errors
  }
}

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, loading: sessionLoading, refresh } = useSession();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);

  const rawRedirect = searchParams.get('redirect');
  const redirectTo = rawRedirect && rawRedirect.startsWith('/') && !rawRedirect.startsWith('//') ? rawRedirect : null;

  useEffect(() => {
    // Purge any legacy plain-text credentials stored in browser localStorage
    clearLegacySavedCredentials();

    const remembered = getRememberedEmail();
    if (remembered) {
      setEmail(remembered);
      setRememberMe(true);
    }
  }, []);

  useEffect(() => {
    if (!sessionLoading && user) {
      const destination = redirectTo || getDefaultLandingPage(user);
      router.replace(destination);
    }
  }, [user, sessionLoading, router, redirectTo]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    const cleanEmail = String(email).trim().toLowerCase();

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail, password }),
      });

      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Login failed');

      if (rememberMe) {
        saveRememberedEmail(cleanEmail);
      } else {
        saveRememberedEmail('');
      }

      const refreshedUser = await refresh();
      const destination = redirectTo || getDefaultLandingPage(refreshedUser);
      router.push(destination);
      router.refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  if (sessionLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0A1128] dark:bg-slate-950">
        <div className="flex items-center gap-2 text-sm text-slate-400">
          <Loader2 size={16} className="animate-spin" />
          Loading...
        </div>
      </div>
    );
  }

  if (user) return null;

  const nodes = [
    { icon: Package, label: 'Order' },
    { icon: Cog, label: 'Process' },
    { icon: Truck, label: 'Ship' },
    { icon: PackageCheck, label: 'Deliver' },
  ];

  return (
    <div className="otd-login flex min-h-screen w-full flex-col bg-white dark:bg-slate-950 lg:flex-row">
      <style>{`
        @keyframes otd-draw {
          to { stroke-dashoffset: 0; }
        }
        @keyframes otd-rise {
          from { opacity: 0; transform: translateY(14px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes otd-drift {
          0%, 100% { transform: translate(0, 0); }
          50% { transform: translate(14px, -10px); }
        }
        .otd-login .otd-path {
          stroke-dasharray: 620;
          stroke-dashoffset: 620;
          animation: otd-draw 1.8s ease-out 0.3s forwards;
        }
        .otd-login .otd-rise {
          opacity: 0;
          animation: otd-rise 0.6s ease-out forwards;
        }
        .otd-login .otd-drift {
          animation: otd-drift 9s ease-in-out infinite;
        }
        @media (prefers-reduced-motion: reduce) {
          .otd-login .otd-path,
          .otd-login .otd-rise,
          .otd-login .otd-drift {
            animation: none !important;
            opacity: 1 !important;
            stroke-dashoffset: 0 !important;
          }
        }
      `}</style>

      {/* Branding panel */}
      <div className="relative flex w-full flex-col justify-between overflow-hidden bg-[#0A1128] px-8 py-10 text-white sm:px-12 lg:w-[52%] lg:px-16 lg:py-14">
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.07]"
          style={{
            backgroundImage:
              'linear-gradient(to right, #ffffff 1px, transparent 1px), linear-gradient(to bottom, #ffffff 1px, transparent 1px)',
            backgroundSize: '42px 42px',
          }}
        />
        <div
          className="otd-drift pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-[#2F6FEB] opacity-[0.15] blur-3xl"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute -bottom-32 left-1/3 h-80 w-80 rounded-full bg-[#E8A33D] opacity-[0.08] blur-3xl"
          aria-hidden="true"
        />

        <div className="relative z-10 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-white/15 bg-white/5 text-[#7FA8FF]">
            <ShieldCheck size={20} />
          </div>
          <span className="text-sm font-semibold tracking-wide text-white/90">OTD</span>
        </div>

        <div className="relative z-10 mt-16 max-w-md lg:mt-0">
          <h1 className="text-3xl font-semibold leading-tight text-white sm:text-4xl">
            Order to Deliver
          </h1>
          <p className="mt-3 text-base text-slate-300">
            Business Management System for planning, processing and
            fulfilling every order from first click to final mile.
          </p>

          <div className="mt-14 hidden lg:block" aria-hidden="true">
            <svg viewBox="0 0 460 90" className="w-full max-w-md" fill="none">
              <path
                className="otd-path"
                d="M20 45 H440"
                stroke="#3B5BA5"
                strokeWidth="1.5"
                strokeDasharray="4 6"
              />
              <path
                className="otd-path"
                d="M20 45 H440"
                stroke="#7FA8FF"
                strokeWidth="1.5"
                opacity="0.6"
              />
            </svg>
            <div className="-mt-[70px] flex justify-between">
              {nodes.map(({ icon: Icon, label }) => (
                <div key={label} className="flex flex-col items-center gap-2">
                  <div
                    className="flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-[#0A1128] text-[#7FA8FF]"
                    style={{ boxShadow: '0 0 0 4px #0A1128' }}
                  >
                    <Icon size={16} />
                  </div>
                  <span className="text-[11px] text-slate-400">{label}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <p className="relative z-10 mt-16 text-xs text-slate-500 lg:mt-0">
          Trusted by operations teams to keep every order moving.
        </p>
      </div>

      {/* Login panel */}
      <div className="flex w-full flex-1 items-center justify-center bg-slate-50 dark:bg-slate-950 px-6 py-12 sm:px-10 lg:w-[48%] lg:px-16">
        <div className="otd-rise w-full max-w-sm" style={{ animationDelay: '0.15s' }}>
          <div className="mb-8">
            <h2 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">Welcome back</h2>
            <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
              Sign in with your registered email ID to continue.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-5 rounded-2xl border border-slate-200 bg-white p-7 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div>
              <label htmlFor="email" className="mb-1.5 block text-xs font-medium text-slate-600 dark:text-slate-300">
                Email ID
              </label>
              <div className="relative">
                <Mail size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  id="email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  className="w-full rounded-lg border border-slate-200 bg-white py-2.5 pl-10 pr-3 text-sm text-slate-900 outline-none transition-colors focus:border-[#2F6FEB] focus:ring-2 focus:ring-[#2F6FEB]/15 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  autoComplete="email"
                  autoFocus
                  placeholder="Enter registered email ID"
                />
              </div>
            </div>

            <div>
              <label htmlFor="password" className="mb-1.5 block text-xs font-medium text-slate-600 dark:text-slate-300">
                Password
              </label>
              <div className="relative">
                <Lock size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  id="password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  className="w-full rounded-lg border border-slate-200 bg-white py-2.5 pl-10 pr-10 text-sm text-slate-900 outline-none transition-colors focus:border-[#2F6FEB] focus:ring-2 focus:ring-[#2F6FEB]/15 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  autoComplete="current-password"
                  placeholder="Enter your password"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 focus:outline-none"
                  title={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-[#2F6FEB] focus:ring-[#2F6FEB]"
                />
                Remember email ID
              </label>
            </div>

            {error && (
              <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-700 dark:bg-rose-950/60 dark:border-rose-800 dark:text-rose-400">
                <AlertCircle size={14} className="mt-0.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#0A1128] py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#16213E] dark:bg-blue-600 dark:hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loading && <Loader2 size={14} className="animate-spin" />}
              {loading ? 'Signing in...' : 'Sign in'}
            </button>
          </form>

          <p className="mt-6 text-center text-xs text-slate-400">
            Order to Deliver Business Management System
          </p>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={
      <div className="flex min-h-screen items-center justify-center bg-[#0A1128] dark:bg-slate-950">
        <div className="text-sm text-slate-400">Loading...</div>
      </div>
    }>
      <LoginForm />
    </Suspense>
  );
}
