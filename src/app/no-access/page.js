'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { ShieldCheck, Loader2, LogOut } from 'lucide-react';
import { useSession } from '@/hooks/useSession';
import Link from 'next/link';

export default function NoAccessPage() {
  const router = useRouter();
  const { user, logout, loading } = useSession();

  useEffect(() => {
    if (!loading && !user) {
      router.replace('/login');
    }
  }, [user, loading, router]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 dark:bg-slate-950">
        <div className="flex items-center gap-2 text-sm text-slate-400">
          <Loader2 size={16} className="animate-spin" />
          Loading...
        </div>
      </div>
    );
  }

  if (!user) return null;

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 dark:bg-slate-950 px-4">
      <div className="w-full max-w-md text-center">
        <div className="mb-6">
          <div className="flex h-16 w-16 items-center justify-center rounded-full bg-rose-100 dark:bg-rose-950/60 mx-auto">
            <ShieldCheck size={32} className="text-rose-600 dark:text-rose-400" />
          </div>
        </div>

        <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">No Module Access Assigned</h1>
        <p className="mt-3 text-slate-600 dark:text-slate-400">
          Your account does not have access to any business modules. Please contact your administrator
          to request access to the modules you need.
        </p>

        <div className="mt-8 rounded-lg bg-white p-6 border border-slate-200 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-sm font-medium text-slate-900 dark:text-slate-100">Your Current Access</h2>
          <div className="mt-3 space-y-2 text-left">
            <p className="text-sm text-slate-600 dark:text-slate-400">
              <strong className="text-slate-800 dark:text-slate-200">Role:</strong> {user.role || '—'}
            </p>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              <strong className="text-slate-800 dark:text-slate-200">Module Access:</strong>{' '}
              {user.moduleAccess && user.moduleAccess.length > 0
                ? user.moduleAccess.join(', ')
                : 'None'}
            </p>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              <strong className="text-slate-800 dark:text-slate-200">User Management:</strong>{' '}
              {user.moduleAccess?.includes('user') ? 'Yes' : 'No'}
            </p>
          </div>
        </div>

        <div className="mt-6 flex flex-col gap-3">
          <button
            onClick={logout}
            className="flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 dark:bg-blue-600 dark:hover:bg-blue-500 transition-colors"
          >
            <LogOut size={16} />
            Sign Out
          </button>
          <Link
            href="/login"
            className="flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 transition-colors"
          >
            Switch Account
          </Link>
        </div>

        <p className="mt-6 text-xs text-slate-400">
          If you believe this is an error, please contact your system administrator.
        </p>
      </div>
    </div>
  );
}
