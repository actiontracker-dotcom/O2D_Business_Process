'use client';

import { useEffect, useState, useCallback, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';

/**
 * Shared client-side session state.
 *
 * Sidebar, Topbar and page-level components each call useSession(); every one
 * of them must observe the SAME authentication state. This module scope holds
 * ONE in-flight request and ONE recent result so concurrent (and
 * near-concurrent) mounts share a single call instead of duplicating it, and
 * pushes updates to every mounted consumer through a tiny subscription list
 * (useSyncExternalStore) so a logout/refresh is seen everywhere at once.
 *
 * Deliberately NOT an auth change:
 *  - the endpoint, cookie-based session, login and logout flows are untouched;
 *  - the response shape returned by the hook is unchanged;
 *  - logged-out results are never memoized across mounts (so a fresh login is
 *    always re-fetched), only authenticated results get a short TTL;
 *  - refresh() always forces a network read.
 */
const SESSION_TTL_MS = 30 * 1000;
let cachedUser = null; // last authenticated user (null = none / unknown)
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

function setUserCache(user) {
  if (user) {
    const previous = cachedUser;
    const unchanged =
      previous &&
      previous.userId === user.userId &&
      previous.username === user.username &&
      previous.fullName === user.fullName &&
      previous.role === user.role;
    // Keep the same object reference when nothing changed so subscribers are
    // not re-rendered on every successful revalidation.
    cachedUser = unchanged ? previous : user;
    cachedAt = Date.now();
  } else {
    // Never memoize "logged out": the next mount must re-check.
    cachedUser = null;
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
      // A superseded/cleared request must not resurrect stale state.
      if (epoch === requestEpoch) setUserCache(user);
      return user;
    })
    .catch(() => {
      if (epoch === requestEpoch) setUserCache(null);
      return null;
    })
    .finally(() => {
      if (inFlight && inFlight.epoch === epoch) inFlight = null;
    });

  inFlight = { epoch, promise: request };
  return request;
}

/**
 * @param {boolean} force     bypass the TTL (must hit the network)
 * @param {boolean} supersede abandon any request already in flight so an
 *                            earlier (pre-login/pre-logout) response cannot
 *                            answer this newer request
 */
function loadSession({ force = false, supersede = false } = {}) {
  const isFresh = cachedUser && Date.now() - cachedAt < SESSION_TTL_MS;
  if (!force && isFresh) return Promise.resolve(cachedUser);
  if (supersede) inFlight = null;
  if (inFlight) return inFlight.promise;
  return startRequest();
}

function clearSessionCache() {
  requestEpoch += 1; // any pending response may no longer write the cache
  cachedUser = null;
  cachedAt = 0;
  inFlight = null;
  emit();
}

export function useSession() {
  const router = useRouter();

  // Shared authentication state: every consumer renders from the same cache
  // and is notified together (fixes "Topbar logged out, Sidebar did not").
  const user = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  // Seed the first render from the existing module-level cache so a remounted
  // Sidebar/Topbar renders with the real role immediately instead of starting
  // at role = null for one frame (the sidebar "blink" during navigation).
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

  useEffect(() => {
    let alive = true;

    const settle = (promise) => {
      promise.then(() => {
        if (alive) setLoading(false);
      });
    };

    // The UI is already seeded synchronously from getSnapshot(); this kicks the
    // shared background revalidation (TTL-gated) so a cookie that disappeared
    // or expired is discovered without waiting for a remount.
    settle(loadSession());

    // Revalidate auth when the page is restored from the back/forward cache or
    // when the tab becomes visible again, so stale authenticated UI can never
    // outlive the session it was rendered with.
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
      window.removeEventListener('pageshow', handlePageShow);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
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
        // replace() so the protected page is not kept as a normal history entry
        await router.replace('/login');
      } catch {
        // Never surface a navigation failure from an event handler.
      }
    }
  }, [router]);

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
