'use client';

import { useEffect, useState, useCallback } from 'react';

export function useSession() {
  const [user, setUser] = useState(undefined); // undefined = loading, null = logged out
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/auth/session');
      const json = await res.json();
      setUser(json.user);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const logout = useCallback(async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    setUser(null);
  }, []);

  return {
    user,
    isAuthenticated: Boolean(user),
    isAdmin: user?.role === 'Admin',
    role: user?.role || null,
    loading,
    refresh,
    logout,
  };
}
