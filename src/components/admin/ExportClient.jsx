'use client';

import { Download, FileSpreadsheet, FileText, AlertTriangle } from 'lucide-react';
import { useSession } from '@/hooks/useSession';
import { hasUserManagementAccess } from '@/lib/permissions';

export default function ExportClient() {
  const { moduleAccess, loading } = useSession();
  const canAccess = hasUserManagementAccess({ moduleAccess });

  if (loading) return null;

  if (!canAccess) {
    return (
      <div className="card flex flex-col items-center gap-2 p-12 text-center">
        <AlertTriangle className="text-amber-500" size={24} />
        <h3 className="text-sm font-medium text-slate-700 dark:text-slate-200">User Management access required</h3>
        <p className="text-xs text-slate-500 dark:text-slate-400">Please log in with User Management access to export inventory data.</p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <div className="card p-5">
        <div className="mb-3 flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600 ring-1 ring-inset ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-400 dark:ring-emerald-800/60">
            <FileSpreadsheet size={17} />
          </span>
          <div>
            <div className="text-sm font-semibold text-slate-800 dark:text-slate-100">Export as Excel</div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Full inventory with calculated fields (.xlsx)</div>
          </div>
        </div>
        <a
          href="/api/inventory/export?format=xlsx"
          className="flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2.5 text-xs font-medium text-white hover:bg-emerald-700"
        >
          <Download size={14} /> Download .xlsx
        </a>
      </div>

      <div className="card p-5">
        <div className="mb-3 flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-50 text-blue-600 ring-1 ring-inset ring-blue-200 dark:bg-blue-950/60 dark:text-blue-400 dark:ring-blue-800/60">
            <FileText size={17} />
          </span>
          <div>
            <div className="text-sm font-semibold text-slate-800 dark:text-slate-100">Export as CSV</div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Plain text, spreadsheet-compatible (.csv)</div>
          </div>
        </div>
        <a
          href="/api/inventory/export?format=csv"
          className="flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2.5 text-xs font-medium text-white hover:bg-blue-700"
        >
          <Download size={14} /> Download .csv
        </a>
      </div>

      <p className="text-xs text-slate-500 dark:text-slate-400 sm:col-span-2">
        Exports use the current inventory data (search/filters applied on the Inventory page carry into its own
        Export button). This page always exports the full, unfiltered dataset.
      </p>
    </div>
  );
}
