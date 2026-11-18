'use client';

import { Menu, LogIn, LogOut } from 'lucide-react';
import { useSession } from '@/hooks/useSession';
import Link from 'next/link';
import ThemeToggle from './ThemeToggle';

const ROLE_COLORS = {
  Admin: 'bg-emerald-50 text-emerald-700 border border-emerald-200/60 dark:bg-emerald-950/60 dark:text-emerald-400 dark:border-emerald-800/60',
  Accounts: 'bg-blue-50 text-blue-700 border border-blue-200/60 dark:bg-blue-950/60 dark:text-blue-400 dark:border-blue-800/60',
  Logistics: 'bg-amber-50 text-amber-700 border border-amber-200/60 dark:bg-amber-950/60 dark:text-amber-400 dark:border-amber-800/60',
  Invoice: 'bg-purple-50 text-purple-700 border border-purple-200/60 dark:bg-purple-950/60 dark:text-purple-400 dark:border-purple-800/60',
  Order: 'bg-cyan-50 text-cyan-700 border border-cyan-200/60 dark:bg-cyan-950/60 dark:text-cyan-400 dark:border-cyan-800/60',
};

export default function Topbar({ onMenuClick, title, actions }) {
  const { user, isAuthenticated, logout } = useSession();

  // Extract initials for user avatar
  const getInitials = (name) => {
    if (!name) return 'U';
    const parts = name.trim().split(' ');
    if (parts.length >= 2) {
      return (parts[0][0] + parts[1][0]).toUpperCase();
    }
    return name.slice(0, 2).toUpperCase();
  };

  return (
    <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b border-slate-200/80 bg-white/95 px-4 shadow-sm backdrop-blur-md dark:border-slate-800 dark:bg-slate-900/95 lg:px-6">
      {/* Left: Mobile Menu Toggle & Title */}
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onMenuClick}
          className="rounded-lg p-2 text-slate-600 transition-colors hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 lg:hidden"
          aria-label="Open menu"
        >
          <Menu size={20} />
        </button>

        <div className="flex items-center gap-2.5">
          <div className="hidden sm:flex h-7 w-1 bg-gradient-to-b from-[#2F6FEB] to-indigo-600 rounded-full" />
          <div>
            <h1 className="text-base font-bold text-slate-900 tracking-tight dark:text-slate-100 sm:text-lg">
              {title || 'OTD Dashboard'}
            </h1>
          </div>
        </div>
      </div>

      {/* Right: Actions & Theme Toggle & User Info */}
      <div className="flex items-center gap-3">
        {actions && <div className="flex items-center gap-2">{actions}</div>}

        <ThemeToggle />

        {isAuthenticated ? (
          <div className="flex items-center gap-3 pl-2 border-l border-slate-200/80 dark:border-slate-800">
            {/* User Profile Capsule */}
            <div className="hidden items-center gap-2.5 rounded-full bg-slate-50/80 p-1 pr-3 border border-slate-200/70 shadow-2xs dark:bg-slate-800/80 dark:border-slate-700/80 sm:flex">
              <div className="flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-tr from-[#2F6FEB] to-indigo-600 font-bold text-white text-[11px] shadow-sm">
                {getInitials(user?.fullName || user?.username)}
              </div>
              <div className="flex flex-col">
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 leading-tight">
                  {user?.fullName || user?.username}
                </span>
              </div>
              {user?.role && (
                <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold ${ROLE_COLORS[user?.role] || 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'}`}>
                  {user?.role}
                </span>
              )}
            </div>

            {/* Logout Button */}
            <button
              type="button"
              onClick={logout}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs transition-all hover:bg-rose-50 hover:text-rose-600 hover:border-rose-200 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-rose-950/50 dark:hover:text-rose-400 dark:hover:border-rose-800"
              title="Sign Out"
            >
              <LogOut size={14} />
              <span className="hidden md:inline">Logout</span>
            </button>
          </div>
        ) : (
          <Link
            href="/login"
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#0A1128] px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-[#152238] dark:bg-blue-600 dark:hover:bg-blue-500 transition-all"
          >
            <LogIn size={14} />
            Sign In
          </Link>
        )}
      </div>
    </header>
  );
}
