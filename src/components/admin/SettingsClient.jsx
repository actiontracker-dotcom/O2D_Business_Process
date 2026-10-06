'use client';

import { useEffect, useState } from 'react';
import { Settings, Database, AlertTriangle } from 'lucide-react';
import { useSession } from '@/hooks/useSession';
import { hasUserManagementAccess } from '@/lib/permissions';

export default function SettingsClient() {
  const { moduleAccess, loading } = useSession();
  const [info, setInfo] = useState(null);
  const [error, setError] = useState(null);

  const canAccess = hasUserManagementAccess({ moduleAccess });

  useEffect(() => {
    if (!canAccess) return;
    fetch('/api/inventory/stats')
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Failed to load');
        return json;
      })
      .then(setInfo)
      .catch((err) => setError(err.message));
  }, [canAccess]);

  if (loading) return null;

  if (!canAccess) {
    return (
      <div className="card flex flex-col items-center gap-2 p-12 text-center">
        <AlertTriangle className="text-amber-500" size={24} />
        <h3 className="text-sm font-medium text-slate-700">User Management access required</h3>
        <p className="text-xs text-slate-500">Please log in with User Management access to view settings.</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="card p-5">
        <div className="mb-3 flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
            <Database size={17} />
          </span>
          <h3 className="text-sm font-semibold text-slate-800">Data Source</h3>
        </div>
        <dl className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
          <div>
            <dt className="text-slate-500">Storage Engine</dt>
            <dd className="font-medium text-slate-800">Google Spreadsheet</dd>
          </div>
          <div>
            <dt className="text-slate-500">Sheet Name</dt>
            <dd className="font-medium text-slate-800">Configured via INVENTORY_SHEET_NAME (default "Inventory")</dd>
          </div>
          <div>
            <dt className="text-slate-500">Last Refreshed</dt>
            <dd className="font-medium text-slate-800">{info ? new Date(info.generatedAt).toLocaleString() : '—'}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Total Parts Loaded</dt>
            <dd className="font-medium text-slate-800">{info ? info.kpis.totalParts : '—'}</dd>
          </div>
        </dl>
      </div>

      <div className="card p-5">
        <div className="mb-3 flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
            <Settings size={17} />
          </span>
          <h3 className="text-sm font-semibold text-slate-800">Environment</h3>
        </div>
        <p className="text-xs text-slate-500">
        Google service-account credentials, the spreadsheet ID, admin credentials, and the session secret are
        configured via environment variables (see <code className="rounded bg-slate-100 px-1 py-0.5">.env.example</code>).
        They are intentionally not shown here to avoid exposing credentials to the browser.
      </p>
      </div>

      <div className="card p-5">
        <h3 className="mb-2 text-sm font-semibold text-slate-800">Data Source Note</h3>
        <p className="text-xs text-slate-500">
          Inventory is stored in the "Inventory" tab of the connected Google Spreadsheet, which is the
          single source of truth. Writes go through the Google Sheets API server-side. This setup also
          keeps the app usable on platforms with a read-only/stateless filesystem.
        </p>
      </div>

      {error && <p className="text-xs text-rose-600">{error}</p>}
    </div>
  );
}
