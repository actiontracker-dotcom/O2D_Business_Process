'use client';

import Link from 'next/link';
import { useInventoryQuery } from '@/hooks/useInventoryQuery';
import StatusBadge from '@/components/ui/StatusBadge';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/ui/States';
import { formatCurrency, formatNumber } from '@/lib/utils/format';
import { LOCATIONS } from '@/constants/inventory';
import { STOCK_STATUS } from '@/constants/inventory';

export default function CriticalStockTable() {
  const { data, loading, error, refetch } = useInventoryQuery('/api/inventory', {
    stockStatus: [STOCK_STATUS.LOW_STOCK, STOCK_STATUS.OUT_OF_STOCK],
    sortBy: 'totalQty',
    sortDir: 'asc',
    page: 1,
    pageSize: 8,
  });

  return (
    <div className="table-shell">
      <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-4 py-3">
        <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-100">Critical Inventory</h3>
        <Link href="/inventory/low-stock" className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline">
          View All →
        </Link>
      </div>

      {loading ? (
        <TableSkeleton rows={5} cols={8} />
      ) : error ? (
        <ErrorState message={error} onRetry={refetch} />
      ) : data.length === 0 ? (
        <EmptyState title="No critical stock" description="Nothing is currently low or out of stock." />
      ) : (
        <table className="w-full min-w-[900px] text-left text-xs">
          <thead className="bg-slate-50 text-slate-500 dark:bg-slate-800/80 dark:text-slate-400">
            <tr>
              <th className="px-3 py-2.5 font-medium">Part No.</th>
              <th className="px-3 py-2.5 font-medium">Description</th>
              <th className="px-3 py-2.5 font-medium">Group</th>
              {LOCATIONS.map((l) => (
                <th key={l.key} className="px-3 py-2.5 text-right font-medium">{l.name}</th>
              ))}
              <th className="px-3 py-2.5 text-right font-medium">Total Qty</th>
              <th className="px-3 py-2.5 font-medium">Status</th>
              <th className="px-3 py-2.5 text-right font-medium">Stock Value</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {data.map((r) => (
              <tr key={r.partNo} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/50">
                <td className="px-3 py-2.5 font-medium text-slate-800 dark:text-slate-200">
                  <Link href={`/inventory/${encodeURIComponent(r.partNo)}`} className="hover:underline">{r.partNo}</Link>
                </td>
                <td className="max-w-[200px] truncate px-3 py-2.5 text-slate-700 dark:text-slate-300">{r.description}</td>
                <td className="px-3 py-2.5 text-slate-600 dark:text-slate-400">{r.group || '—'}</td>
                {LOCATIONS.map((l) => {
                  const loc = r.locations.find((x) => x.key === l.key);
                  return <td key={l.key} className="px-3 py-2.5 text-right tabular-nums text-slate-700 dark:text-slate-300">{formatNumber(loc?.quantity ?? 0)}</td>;
                })}
                <td className="px-3 py-2.5 text-right font-medium tabular-nums text-slate-800 dark:text-slate-200">{formatNumber(r.totalQty)}</td>
                <td className="px-3 py-2.5"><StatusBadge status={r.stockStatus} /></td>
                <td className="px-3 py-2.5 text-right tabular-nums text-slate-800 dark:text-slate-200">{formatCurrency(r.totalPrice)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
