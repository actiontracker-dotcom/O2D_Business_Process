'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowUpDown, ArrowUp, ArrowDown, Pencil, Settings2 } from 'lucide-react';
import StatusBadge from '@/components/ui/StatusBadge';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/ui/States';
import Pagination from '@/components/tables/Pagination';
import { formatCurrency, formatNumber } from '@/lib/utils/format';
import { LOCATIONS } from '@/constants/inventory';

const ALL_COLUMNS = [
  { key: 'partNo', label: 'Part No.', sortable: true, sticky: true },
  { key: 'description', label: 'Description', sortable: true },
  { key: 'group', label: 'Group', sortable: true },
  { key: 'subGroup', label: 'Sub Group', sortable: true },
  ...LOCATIONS.map((loc) => ({ key: `loc_${loc.key}`, label: loc.name, sortable: false })),
  { key: 'totalQty', label: 'Total Qty', sortable: true, align: 'right' },
  { key: 'standardRate', label: 'Standard Rate', sortable: true, align: 'right' },
  { key: 'totalPrice', label: 'Total Stock Value', sortable: true, align: 'right' },
  { key: 'stockStatus', label: 'Stock Status', sortable: true },
  { key: 'minimumQty', label: 'Minimum Qty', sortable: true, align: 'right' },
  { key: 'pendingOrderInHO', label: 'Pending HO', sortable: false, align: 'right' },
  { key: 'needsOrder', label: 'Need to Order', sortable: false },
  { key: 'hsnCode', label: 'HSN Code', sortable: true },
  { key: 'lastPurchaseDateDisplay', label: 'Last Purchase Date', sortable: true },
  { key: 'applicableDateDisplay', label: 'Applicable Date', sortable: true },
];

const DEFAULT_VISIBLE = new Set(ALL_COLUMNS.map((c) => c.key));

export default function InventoryTable({
  records,
  loading,
  error,
  pagination,
  sortBy,
  sortDir,
  onSort,
  onPageChange,
  onRetry,
  onEdit,
  isAdmin,
  visibleColumnKeys,
}) {
  const router = useRouter();
  const [showColumnPicker, setShowColumnPicker] = useState(false);
  const [visible, setVisible] = useState(visibleColumnKeys ? new Set(visibleColumnKeys) : DEFAULT_VISIBLE);

  const columns = ALL_COLUMNS.filter((c) => visible.has(c.key));

  const toggleColumn = (key) => {
    setVisible((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const SortIcon = ({ colKey }) => {
    if (sortBy !== colKey) return <ArrowUpDown size={12} className="text-slate-300 dark:text-slate-600" />;
    return sortDir === 'asc' ? <ArrowUp size={12} className="text-blue-600 dark:text-blue-400" /> : <ArrowDown size={12} className="text-blue-600 dark:text-blue-400" />;
  };

  return (
    <div className="table-shell">
      <div className="flex items-center justify-end border-b border-slate-200 dark:border-slate-800 px-3 py-2">
        <div className="relative">
          <button
            type="button"
            onClick={() => setShowColumnPicker((v) => !v)}
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <Settings2 size={14} /> Columns
          </button>
          {showColumnPicker && (
            <div className="absolute right-0 z-20 mt-1 max-h-72 w-56 overflow-y-auto rounded-lg border border-slate-200 bg-white p-2 shadow-lg dark:border-slate-800 dark:bg-slate-900">
              {ALL_COLUMNS.map((c) => (
                <label key={c.key} className="flex items-center gap-2 rounded px-2 py-1 text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
                  <input type="checkbox" checked={visible.has(c.key)} onChange={() => toggleColumn(c.key)} />
                  {c.label}
                </label>
              ))}
            </div>
          )}
        </div>
      </div>

      {loading ? (
        <TableSkeleton rows={8} cols={columns.length} />
      ) : error ? (
        <ErrorState message={error} onRetry={onRetry} />
      ) : records.length === 0 ? (
        <EmptyState />
      ) : (
        <table className="w-full min-w-[1100px] text-left text-xs">
          <thead className="bg-slate-50 text-slate-500 dark:bg-slate-800/80 dark:text-slate-400">
            <tr>
              {columns.map((c) => (
                <th
                  key={c.key}
                  className={`whitespace-nowrap px-3 py-2.5 font-medium ${c.align === 'right' ? 'text-right' : 'text-left'}`}
                >
                  {c.sortable ? (
                    <button type="button" onClick={() => onSort(c.key)} className="flex items-center gap-1 hover:text-slate-700 dark:hover:text-slate-200">
                      {c.label} <SortIcon colKey={c.key} />
                    </button>
                  ) : (
                    c.label
                  )}
                </th>
              ))}
              {isAdmin && <th className="px-3 py-2.5 text-right font-medium">Action</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {records.map((r) => (
              <tr
                key={r.partNo}
                className="hover:bg-slate-50/70 dark:hover:bg-slate-800/50 cursor-pointer"
                onClick={() => router.push(`/inventory/${encodeURIComponent(r.partNo)}`)}
              >
                {columns.map((c) => (
                  <td key={c.key} className={`whitespace-nowrap px-3 py-2.5 text-slate-700 dark:text-slate-300 ${c.align === 'right' ? 'text-right tabular-nums' : ''}`}>
                    {renderCell(c.key, r)}
                  </td>
                ))}
                {isAdmin && (
                  <td className="whitespace-nowrap px-3 py-2.5 text-right" onClick={(e) => e.stopPropagation()}>
                    <div className="flex justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => onEdit?.(r)}
                        className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                        title="Edit"
                      >
                        <Pencil size={14} />
                      </button>
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <Pagination pagination={pagination} onPageChange={onPageChange} />
    </div>
  );
}

function renderCell(key, r) {
  if (key === 'partNo') return <span className="font-medium text-slate-800 dark:text-slate-200">{r.partNo}</span>;
  if (key === 'description') return <span className="max-w-[240px] truncate">{r.description || '—'}</span>;
  if (key === 'group') return r.group || '—';
  if (key === 'subGroup') return r.subGroup || '—';
  if (key.startsWith('loc_')) {
    const locKey = key.replace('loc_', '');
    const loc = r.locations.find((l) => l.key === locKey);
    return formatNumber(loc?.quantity ?? 0);
  }
  if (key === 'totalQty') return formatNumber(r.totalQty);
  if (key === 'standardRate') return formatCurrency(r.standardRate);
  if (key === 'totalPrice') return formatCurrency(r.totalPrice);
  if (key === 'stockStatus') return <StatusBadge status={r.stockStatus} />;
  if (key === 'minimumQty') return r.hasMinimumQty ? formatNumber(r.minimumQty) : '—';
  if (key === 'pendingOrderInHO') return r.hasPendingHO ? formatNumber(r.pendingOrderInHO) : '—';
  if (key === 'needsOrder') return r.needsOrder ? <span className="status-badge status-need-to-order">Yes</span> : '—';
  if (key === 'hsnCode') return r.hsnCode || '—';
  if (key === 'lastPurchaseDateDisplay') return r.lastPurchaseDateDisplay;
  if (key === 'applicableDateDisplay') return r.applicableDateDisplay;
  return '—';
}
