'use client';

import { useState, useEffect, createContext, useContext } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { useSession } from '@/hooks/useSession';
import Sidebar from './Sidebar';
import Topbar from './Topbar';

const AppShellContext = createContext({
  setTitle: () => {},
});

export const useAppShell = () => useContext(AppShellContext);

export default function AppShell({ title: initialTitle, actions, children }) {
  const router = useRouter();
  const pathname = usePathname();
  const { isAuthenticated, loading } = useSession();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [dynamicTitle, setDynamicTitle] = useState(null);

  useEffect(() => {
    setDynamicTitle(null);
  }, [initialTitle]);

  // Client-side authentication guard: enforce login redirect when unauthenticated
  const isPublicPage = pathname === '/login';
  const isUnauthenticated = !loading && !isAuthenticated && !isPublicPage;

  useEffect(() => {
    if (isUnauthenticated) {
      const loginUrl = `/login?redirect=${encodeURIComponent(pathname || '/dashboard')}`;
      try {
        router.replace(loginUrl);
      } catch {
        window.location.href = loginUrl;
      }
    }
  }, [isUnauthenticated, pathname, router]);

  const title = dynamicTitle || initialTitle;

  // Unauthenticated guard: do NOT render protected layout or children when session is invalid
  if (isUnauthenticated) {
    return (
      <div className="flex h-dvh w-full items-center justify-center bg-slate-50 dark:bg-slate-950">
        <div className="flex flex-col items-center gap-3 text-center">
          <Loader2 className="h-8 w-8 animate-spin text-blue-600 dark:text-blue-400" />
          <p className="text-xs font-semibold text-slate-600 dark:text-slate-400">
            Session expired. Redirecting to sign in...
          </p>
        </div>
      </div>
    );
  }

  return (
    <AppShellContext.Provider value={{ setTitle: setDynamicTitle }}>
      <div className="flex h-dvh overflow-hidden bg-slate-50 dark:bg-slate-950">
        <Sidebar mobileOpen={mobileOpen} onClose={() => setMobileOpen(false)} />
        <div className="flex min-w-0 flex-1 flex-col">
          <Topbar title={title} actions={actions} onMenuClick={() => setMobileOpen(true)} />
          <main className="min-h-0 flex-1 overflow-y-auto px-4 py-5 lg:px-6 lg:py-6">{children}</main>
        </div>
      </div>
    </AppShellContext.Provider>
  );
}


