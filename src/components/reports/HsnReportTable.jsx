'use client';

import { useEffect, useState, useMemo } from 'react';
import { ErrorState } from '@/components/ui/States';
import SearchInput from '@/components/inventory/SearchInput';
import { formatCurrency, formatNumber } from '@/lib/utils/format';

export default function HsnReportTable() {
  const [records, setRecords] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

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

  const grouped = useMemo(() => {
    if (!records) return [];
    const map = new Map();
    records.forEach((r) => {
      const hsn = r.hsnCode || 'No HSN Code';
      if (!map.has(hsn)) map.set(hsn, { hsn, totalParts: 0, totalQty: 0, stockValue: 0 });
      const entry = map.get(hsn);
      entry.totalParts += 1;
      entry.totalQty += r.totalQty;
      entry.stockValue += r.totalPrice;
    });
    return Array.from(map.values())
      .filter((g) => g.hsn.toLowerCase().includes(search.toLowerCase()))
      .sort((a, b) => b.stockValue - a.stockValue);
  }, [records, search]);

  if (error) return <ErrorState message={error} onRetry={load} />;

  return (
    <div className="space-y-3">
      <SearchInput value={search} onChange={setSearch} placeholder="Search HSN Code…" />
      <div className="table-shell">
        <table className="w-full min-w-[600px] text-left text-xs">
          <thead className="bg-slate-50 text-slate-500">
            <tr>
              <th className="px-3 py-2.5 font-medium">HSN Code</th>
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
            ) : grouped.length === 0 ? (
              <tr><td colSpan={4} className="px-3 py-8 text-center text-slate-500">No matching HSN codes.</td></tr>
            ) : (
              grouped.map((g) => (
                <tr key={g.hsn} className="hover:bg-slate-50/70">
                  <td className="px-3 py-2.5 font-medium text-slate-800">{g.hsn}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{formatNumber(g.totalParts)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{formatNumber(g.totalQty)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{formatCurrency(g.stockValue)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
