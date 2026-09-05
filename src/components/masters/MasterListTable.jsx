'use client';

import { useEffect, useState, useMemo } from 'react';
import { ErrorState } from '@/components/ui/States';
import SearchInput from '@/components/inventory/SearchInput';
import { formatNumber } from '@/lib/utils/format';

/** field: 'group' | 'subGroup' | 'hsnCode' */
export default function MasterListTable({ field, label, emptyLabel }) {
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

  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const grouped = useMemo(() => {
    if (!records) return [];
    const map = new Map();
    records.forEach((r) => {
      const value = r[field] || emptyLabel;
      if (!map.has(value)) map.set(value, { value, count: 0 });
      map.get(value).count += 1;
    });
    return Array.from(map.values())
      .filter((g) => g.value.toLowerCase().includes(search.toLowerCase()))
      .sort((a, b) => b.count - a.count);
  }, [records, search, field, emptyLabel]);

  if (error) return <ErrorState message={error} onRetry={load} />;

  return (
    <div className="space-y-3">
      <SearchInput value={search} onChange={setSearch} placeholder={`Search ${label}…`} />
      <div className="table-shell">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 text-slate-500">
            <tr>
              <th className="px-3 py-2.5 font-medium">{label}</th>
              <th className="px-3 py-2.5 text-right font-medium">Parts</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              Array.from({ length: 6 }).map((_, i) => (
                <tr key={i}><td colSpan={2} className="px-3 py-3"><div className="skeleton h-4 w-full" /></td></tr>
              ))
            ) : grouped.length === 0 ? (
              <tr><td colSpan={2} className="px-3 py-8 text-center text-slate-500">No matching records.</td></tr>
            ) : (
              grouped.map((g) => (
                <tr key={g.value} className="hover:bg-slate-50/70">
                  <td className="px-3 py-2.5 font-medium text-slate-800">{g.value}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{formatNumber(g.count)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
