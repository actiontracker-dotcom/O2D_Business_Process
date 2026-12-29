'use client';

import { useEffect, useState, useCallback } from 'react';

function buildQuery(params) {
  const usp = new URLSearchParams();
  Object.entries(params || {}).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '') return;
    if (Array.isArray(value)) {
      value.forEach((v) => usp.append(key, v));
    } else {
      usp.set(key, value);
    }
  });
  return usp.toString();
}

/**
 * Generic hook for hitting any of the /api/inventory* list endpoints with
 * search/filter/sort/pagination params. Refetches whenever `params` changes.
 */
export function useInventoryQuery(endpoint, params) {
  const [data, setData] = useState([]);
  const [pagination, setPagination] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [version, setVersion] = useState(0);

  const refetch = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    const qs = buildQuery(params);
    fetch(`${endpoint}${qs ? `?${qs}` : ''}`, { cache: 'no-store' })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Failed to load data');
        return json;
      })
      .then((json) => {
        if (cancelled) return;
        setData(json.data || []);
        setPagination(json.pagination || null);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err.message);
        setData([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endpoint, JSON.stringify(params), version]);

  return { data, pagination, loading, error, refetch };
}
