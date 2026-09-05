'use client';

import { useEffect, useState } from 'react';
import { ErrorState } from '@/components/ui/States';
import { formatCurrency, formatNumber } from '@/lib/utils/format';

export default function GroupReportTable() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = () => {
    setLoading(true);
    setError(null);
    fetch('/api/inventory/groups')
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
            <th className="px-3 py-2.5 font-medium">Group</th>
            <th className="px-3 py-2.5 text-right font-medium">Total Parts</th>
            <th className="px-3 py-2.5 text-right font-medium">Total Qty</th>
            <th className="px-3 py-2.5 text-right font-medium">Stock Value</th>
            <th className="px-3 py-2.5 text-right font-medium">Low Stock</th>
            <th className="px-3 py-2.5 text-right font-medium">Out of Stock</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {loading
            ? Array.from({ length: 6 }).map((_, i) => (
                <tr key={i}><td colSpan={6} className="px-3 py-3"><div className="skeleton h-4 w-full" /></td></tr>
              ))
            : data.map((g) => (
                <tr key={g.group} className="hover:bg-slate-50/70">
                  <td className="px-3 py-2.5 font-medium text-slate-800">{g.group}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{formatNumber(g.totalParts)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{formatNumber(g.totalQty)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{formatCurrency(g.stockValue)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{formatNumber(g.lowStock)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{formatNumber(g.outOfStock)}</td>
                </tr>
              ))}
        </tbody>
      </table>
    </div>
  );
}
