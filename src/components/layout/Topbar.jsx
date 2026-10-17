'use client';

import { Menu, LogIn, LogOut, User } from 'lucide-react';
import { useSession } from '@/hooks/useSession';
import Link from 'next/link';

const ROLE_COLORS = {
  Admin: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  Accounts: 'bg-blue-50 text-blue-700 ring-blue-200',
  Logistics: 'bg-amber-50 text-amber-700 ring-amber-200',
  Invoice: 'bg-purple-50 text-purple-700 ring-purple-200',
  Order: 'bg-cyan-50 text-cyan-700 ring-cyan-200',
};

export default function Topbar({ onMenuClick, title, actions }) {
  const { user, isAuthenticated, logout } = useSession();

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
        {actions && <div className="flex items-center gap-2">{actions}</div>}
        {isAuthenticated ? (
          <div className="flex items-center gap-2">
            <span className="hidden items-center gap-1.5 text-xs text-slate-600 sm:flex">
              <User size={14} className="text-slate-400" />
              {user?.fullName || user?.username}
            </span>
            <span className={`hidden items-center rounded-full px-2.5 py-1 text-[11px] font-medium ring-1 ring-inset sm:flex ${ROLE_COLORS[user?.role] || 'bg-slate-50 text-slate-700 ring-slate-200'}`}>
              {user?.role}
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
            Sign In
          </Link>
        )}
      </div>
    </header>
  );
}
