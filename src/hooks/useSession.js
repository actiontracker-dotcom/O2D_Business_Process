'use client';

import { useEffect, useState, useCallback, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';

/**
 * Shared client-side session state & multi-tab logout synchronization.
 */
const SESSION_TTL_MS = 30 * 1000;
const AUTH_CHANNEL_NAME = 'o2d_auth_channel';
const LOGOUT_STORAGE_KEY = 'o2d_logout_event';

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

/** Clears protected UI filter states from sessionStorage (e.g. O2D_STATE_orders). */
function clearProtectedSessionStorage() {
  if (typeof window === 'undefined') return;
  try {
    const keysToRemove = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i);
      if (key && (key.startsWith('O2D_STATE_') || key.startsWith('o2d_'))) {
        keysToRemove.push(key);
      }
    }
    keysToRemove.forEach((k) => sessionStorage.removeItem(k));
  } catch {
    // Ignore storage access errors
  }
}

/** Broadcasts logout event across all open browser tabs/windows. */
function broadcastLogout() {
  if (typeof window === 'undefined') return;
  try {
    if ('BroadcastChannel' in window) {
      const channel = new BroadcastChannel(AUTH_CHANNEL_NAME);
      channel.postMessage({ type: 'LOGOUT', timestamp: Date.now() });
      channel.close();
    }
    localStorage.setItem(LOGOUT_STORAGE_KEY, String(Date.now()));
  } catch {
    // Fallback if broadcast/localStorage blocked
  }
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
      clearProtectedSessionStorage();
      clearSessionCache();
      broadcastLogout();
      setLoading(false);
      try {
        window.location.href = '/login';
      } catch {
        router.replace('/login');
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

    // Multi-tab logout listener
    let channel = null;
    let handleStorageEvent = null;

    if (typeof window !== 'undefined') {
      if ('BroadcastChannel' in window) {
        try {
          channel = new BroadcastChannel(AUTH_CHANNEL_NAME);
          channel.onmessage = (event) => {
            if (event?.data?.type === 'LOGOUT') {
              clearProtectedSessionStorage();
              clearSessionCache();
              revalidate();
            }
          };
        } catch {}
      }

      handleStorageEvent = (event) => {
        if (event.key === LOGOUT_STORAGE_KEY) {
          clearProtectedSessionStorage();
          clearSessionCache();
          revalidate();
        }
      };

      window.addEventListener('storage', handleStorageEvent);
    }

    window.addEventListener('pageshow', handlePageShow);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      if (channel) {
        try {
          channel.close();
        } catch {}
      }
      if (handleStorageEvent) {
        window.removeEventListener('storage', handleStorageEvent);
      }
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

