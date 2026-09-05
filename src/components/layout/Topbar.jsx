'use client';

import { Menu, LogIn, LogOut, ShieldCheck, User } from 'lucide-react';
import { useSession } from '@/hooks/useSession';
import Link from 'next/link';

export default function Topbar({ onMenuClick, title }) {
  const { user, isAdmin, logout } = useSession();

  return (
    <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b border-slate-200 bg-white/95 px-4 backdrop-blur lg:px-6">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onMenuClick}
          className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:hidden"
          aria-label="Open menu"
        >
          <Menu size={20} />
        </button>
        <h1 className="text-base font-semibold text-slate-800 sm:text-lg">{title}</h1>
      </div>

      <div className="flex items-center gap-3">
        {isAdmin ? (
          <div className="flex items-center gap-2">
            <span className="hidden items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-200 sm:flex">
              <ShieldCheck size={14} />
              {user?.username} (Admin)
            </span>
            <button
              type="button"
              onClick={logout}
              className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              <LogOut size={14} />
              Logout
            </button>
          </div>
        ) : (
          <Link
            href="/login"
            className="flex items-center gap-1.5 rounded-lg bg-navy-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-navy-800"
          >
            <LogIn size={14} />
            Admin Login
          </Link>
        )}
      </div>
    </header>
  );
}
