'use client';

import { useEffect, useState, useMemo } from 'react';
import { ErrorState } from '@/components/ui/States';
import { formatCurrency, formatNumber } from '@/lib/utils/format';

const BUCKETS = [
  { label: '0–30 days', max: 30 },
  { label: '31–90 days', max: 90 },
  { label: '91–180 days', max: 180 },
  { label: '181–365 days', max: 365 },
  { label: 'Over 1 year', max: Infinity },
  { label: 'No Purchase Date', max: null },
];

function daysSince(isoDate) {
  const then = new Date(isoDate);
  const now = new Date();
  return Math.floor((now - then) / (1000 * 60 * 60 * 24));
}

export default function AgingReportTable() {
  const [records, setRecords] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = () => {
    setLoading(true);
    setError(null);
    fetch('/api/inventory?pageSize=100000')
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Failed to load');
        return json;
      })
      .then((json) => setRecords(json.data))
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, []);

  const buckets = useMemo(() => {
    if (!records) return [];
    const result = BUCKETS.map((b) => ({ ...b, totalParts: 0, totalQty: 0, stockValue: 0 }));
    records.forEach((r) => {
      if (!r.lastPurchaseDate) {
        const bucket = result[result.length - 1];
        bucket.totalParts += 1;
        bucket.totalQty += r.totalQty;
        bucket.stockValue += r.totalPrice;
        return;
      }
      const days = daysSince(r.lastPurchaseDate);
      const bucket = result.find((b) => b.max !== null && days <= b.max) || result[result.length - 2];
      bucket.totalParts += 1;
      bucket.totalQty += r.totalQty;
      bucket.stockValue += r.totalPrice;
    });
    return result;
  }, [records]);

  if (error) return <ErrorState message={error} onRetry={load} />;

  return (
    <div className="table-shell">
      <table className="w-full min-w-[600px] text-left text-xs">
        <thead className="bg-slate-50 text-slate-500">
          <tr>
            <th className="px-3 py-2.5 font-medium">Aging Bucket (Last Purchase Date)</th>
            <th className="px-3 py-2.5 text-right font-medium">Total Parts</th>
            <th className="px-3 py-2.5 text-right font-medium">Total Qty</th>
            <th className="px-3 py-2.5 text-right font-medium">Stock Value</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {loading ? (
            Array.from({ length: 6 }).map((_, i) => (
              <tr key={i}><td colSpan={4} className="px-3 py-3"><div className="skeleton h-4 w-full" /></td></tr>
            ))
          ) : (
            buckets.map((b) => (
              <tr key={b.label} className="hover:bg-slate-50/70">
                <td className="px-3 py-2.5 font-medium text-slate-800">{b.label}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{formatNumber(b.totalParts)}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{formatNumber(b.totalQty)}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{formatCurrency(b.stockValue)}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
