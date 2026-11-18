'use client';

import { useState, useEffect, createContext, useContext } from 'react';
import Sidebar from './Sidebar';
import Topbar from './Topbar';

const AppShellContext = createContext({
  setTitle: () => {},
});

export const useAppShell = () => useContext(AppShellContext);

export default function AppShell({ title: initialTitle, actions, children }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [dynamicTitle, setDynamicTitle] = useState(null);

  useEffect(() => {
    setDynamicTitle(null);
  }, [initialTitle]);

  const title = dynamicTitle || initialTitle;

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

