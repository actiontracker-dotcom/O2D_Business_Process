'use client';

import { useState, useMemo } from 'react';
import Link from 'next/link';
import SearchInput from './SearchInput';
import Pagination from '@/components/tables/Pagination';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/ui/States';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useInventoryQuery } from '@/hooks/useInventoryQuery';
import { formatCurrency, formatNumber } from '@/lib/utils/format';

/**
 * The source schema stores a single "Minimum Qty" per part (not per
 * location), so reorder quantities are calculated at the part level across
 * all four locations combined rather than per-location. Location is shown
 * as "All Locations" for that reason - we never invent a per-location
 * minimum that doesn't exist in the sheet (spec section 15: don't fabricate
 * values when required data is missing).
 */
export default function ReorderTable({ endpoint }) {
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 350);
  const [page, setPage] = useState(1);

  const params = useMemo(() => ({ search: debouncedSearch, page, pageSize: 25 }), [debouncedSearch, page]);
  const { data, pagination, loading, error, refetch } = useInventoryQuery(endpoint, params);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} />
      </div>

      <div className="table-shell">
        {loading ? (
          <TableSkeleton rows={8} cols={9} />
        ) : error ? (
          <ErrorState message={error} onRetry={refetch} />
        ) : data.length === 0 ? (
          <EmptyState title="Nothing to reorder" description="No parts currently require reordering." />
        ) : (
          <table className="w-full min-w-[900px] text-left text-xs">
            <thead className="bg-slate-50 text-slate-500">
              <tr>
                <th className="px-3 py-2.5 font-medium">Part No.</th>
                <th className="px-3 py-2.5 font-medium">Description</th>
                <th className="px-3 py-2.5 font-medium">Location</th>
                <th className="px-3 py-2.5 text-right font-medium">Current Qty</th>
                <th className="px-3 py-2.5 text-right font-medium">Minimum Qty</th>
                <th className="px-3 py-2.5 text-right font-medium">Required Qty</th>
                <th className="px-3 py-2.5 text-right font-medium">Pending HO</th>
                <th className="px-3 py-2.5 text-right font-medium">Standard Rate</th>
                <th className="px-3 py-2.5 text-right font-medium">Estimated Cost</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.map((r) => {
                const estimatedCost = r.needToOrderQty !== null ? r.needToOrderQty * r.standardRate : null;
                return (
                  <tr key={r.partNo} className="hover:bg-slate-50/70">
                    <td className="px-3 py-2.5 font-medium text-slate-800">
                      <Link href={`/inventory/${encodeURIComponent(r.partNo)}`} className="hover:underline">{r.partNo}</Link>
                    </td>
                    <td className="max-w-[220px] truncate px-3 py-2.5">{r.description}</td>
                    <td className="px-3 py-2.5 text-slate-500">All Locations</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{formatNumber(r.totalQty)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{r.hasMinimumQty ? formatNumber(r.minimumQty) : '—'}</td>
                    <td className="px-3 py-2.5 text-right font-medium tabular-nums">
                      {r.needToOrderQty !== null ? formatNumber(r.needToOrderQty) : '—'}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{r.hasPendingHO ? formatNumber(r.pendingOrderInHO) : '—'}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{formatCurrency(r.standardRate)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{estimatedCost !== null ? formatCurrency(estimatedCost) : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <Pagination pagination={pagination} onPageChange={setPage} />
      </div>
    </div>
  );
}
