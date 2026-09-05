'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ErrorState } from '@/components/ui/States';
import { formatCurrency, formatNumber } from '@/lib/utils/format';

export default function LocationReportTable() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = () => {
    setLoading(true);
    setError(null);
    fetch('/api/inventory/locations')
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Failed to load');
        return json;
      })
      .then((json) => setData(json.data))
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, []);

  if (error) return <ErrorState message={error} onRetry={load} />;

  return (
    <div className="table-shell">
      <table className="w-full min-w-[700px] text-left text-xs">
        <thead className="bg-slate-50 text-slate-500">
          <tr>
            <th className="px-3 py-2.5 font-medium">Location</th>
            <th className="px-3 py-2.5 text-right font-medium">Total Parts</th>
            <th className="px-3 py-2.5 text-right font-medium">Total Quantity</th>
            <th className="px-3 py-2.5 text-right font-medium">Stock Value</th>
            <th className="px-3 py-2.5 text-right font-medium">Low Stock</th>
            <th className="px-3 py-2.5 text-right font-medium">Out of Stock</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {loading
            ? Array.from({ length: 4 }).map((_, i) => (
                <tr key={i}><td colSpan={6} className="px-3 py-3"><div className="skeleton h-4 w-full" /></td></tr>
              ))
            : data.map((l) => (
                <tr key={l.code} className="hover:bg-slate-50/70">
                  <td className="px-3 py-2.5 font-medium text-slate-800">
                    <Link href={`/locations/${l.code}`} className="hover:underline">{l.label}</Link>
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{formatNumber(l.totalParts)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{formatNumber(l.totalQuantity)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{formatCurrency(l.stockValue)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{formatNumber(l.lowStock)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{formatNumber(l.outOfStock)}</td>
                </tr>
              ))}
        </tbody>
      </table>
    </div>
  );
}
