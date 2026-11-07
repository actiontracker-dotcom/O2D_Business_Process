'use client';

import { useEffect, useState, useCallback, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';

/**
 * Shared client-side session state.
 */
const SESSION_TTL_MS = 30 * 1000;
let cachedUser = null; // last authenticated user
let cachedExpiresAt = null; // session expiration timestamp (ms)
let cachedAt = 0; // timestamp of cachedUser
let inFlight = null; // shared promise for an outstanding request
let requestEpoch = 0; // invalidates superseded/stale responses
const listeners = new Set();

function emit() {
  listeners.forEach((listener) => listener());
}

function subscribe(listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot() {
  return cachedUser;
}

function setUserCache(user, expiresAt = null) {
  const now = Date.now();
  if (user && expiresAt && now >= expiresAt) {
    // Session expired
    cachedUser = null;
    cachedExpiresAt = null;
    cachedAt = 0;
  } else if (user) {
    const previous = cachedUser;
    const unchanged =
      previous &&
      previous.userId === user.userId &&
      previous.username === user.username &&
      previous.fullName === user.fullName &&
      previous.email === user.email &&
      previous.role === user.role;
    cachedUser = unchanged ? previous : user;
    cachedExpiresAt = expiresAt;
    cachedAt = now;
  } else {
    cachedUser = null;
    cachedExpiresAt = null;
    cachedAt = 0;
  }
  emit();
}

function startRequest() {
  const epoch = requestEpoch + 1;
  requestEpoch = epoch;

  const request = fetch('/api/auth/session')
    .then((res) => (res && res.ok ? res.json() : null))
    .then((json) => {
      const user = (json && json.user) || null;
      const expiresAt = (json && json.expiresAt) || null;
      if (epoch === requestEpoch) setUserCache(user, expiresAt);
      return user;
    })
    .catch(() => {
      if (epoch === requestEpoch) setUserCache(null, null);
      return null;
    })
    .finally(() => {
      if (inFlight && inFlight.epoch === epoch) inFlight = null;
    });

  inFlight = { epoch, promise: request };
  return request;
}

function loadSession({ force = false, supersede = false } = {}) {
  const now = Date.now();
  if (cachedExpiresAt && now >= cachedExpiresAt) {
    setUserCache(null, null);
    return Promise.resolve(null);
  }
  const isFresh = cachedUser && now - cachedAt < SESSION_TTL_MS;
  if (!force && isFresh) return Promise.resolve(cachedUser);
  if (supersede) inFlight = null;
  if (inFlight) return inFlight.promise;
  return startRequest();
}

function clearSessionCache() {
  requestEpoch += 1;
  cachedUser = null;
  cachedExpiresAt = null;
  cachedAt = 0;
  inFlight = null;
  emit();
}

export function useSession() {
  const router = useRouter();
  const user = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const [loading, setLoading] = useState(() => !cachedUser);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const user = await loadSession({ force: true, supersede: true });
      return user;
    } finally {
      setLoading(false);
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Local auth state must be cleared even when the API call fails.
    } finally {
      clearSessionCache();
      setLoading(false);
      try {
        await router.replace('/login');
      } catch {
        // Ignore navigation errors
      }
    }
  }, [router]);

  useEffect(() => {
    let alive = true;

    const settle = (promise) => {
      promise.then(() => {
        if (alive) setLoading(false);
      });
    };

    settle(loadSession());

    // Auto-logout timer if session has expiresAt
    let timer = null;
    if (cachedExpiresAt) {
      const remainingMs = cachedExpiresAt - Date.now();
      if (remainingMs <= 0) {
        logout();
      } else {
        timer = setTimeout(() => {
          logout();
        }, remainingMs);
      }
    }

    const revalidate = () => settle(loadSession({ force: true }));
    const handlePageShow = (event) => {
      if (event.persisted) revalidate();
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') revalidate();
    };

    window.addEventListener('pageshow', handlePageShow);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      window.removeEventListener('pageshow', handlePageShow);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [logout]);

  return {
    user,
    isAuthenticated: Boolean(user),
    isAdmin: user?.role === 'Admin',
    role: user?.role || null,
    moduleAccess: user?.moduleAccess || [],
    loading,
    refresh,
    logout,
  };
}
