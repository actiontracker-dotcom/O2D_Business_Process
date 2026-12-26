'use client';

import { useEffect, useState } from 'react';
import { AlertTriangle, ScrollText, Trash2, Loader2, Info } from 'lucide-react';
import { useSession } from '@/hooks/useSession';
import { ErrorState } from '@/components/ui/States';
import { hasUserManagementAccess } from '@/lib/permissions';

const TYPE_COLOR = {
  'Excel Imported': 'bg-blue-50 text-blue-700 ring-blue-200 dark:bg-blue-950/60 dark:text-blue-400 dark:ring-blue-800/60',
  'Part Updated': 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-950/60 dark:text-amber-400 dark:ring-amber-800/60',
  'Part Created': 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-400 dark:ring-emerald-800/60',
  'Part Deleted/Deactivated': 'bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-950/60 dark:text-rose-400 dark:ring-rose-800/60',
  'Stock Updated': 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-950/60 dark:text-amber-400 dark:ring-amber-800/60',
  'Report Exported': 'bg-violet-50 text-violet-700 ring-violet-200 dark:bg-violet-950/60 dark:text-violet-400 dark:ring-violet-800/60',
  'User Login': 'bg-slate-100 text-slate-700 ring-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700',
};

export default function ActivityLogsClient() {
  const { moduleAccess, loading: sessionLoading } = useSession();
  const [logs, setLogs] = useState(null);
  const [loggingEnabled, setLoggingEnabled] = useState(false);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [clearing, setClearing] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');

  const canAccess = hasUserManagementAccess({ moduleAccess });

  const load = () => {
    setLoading(true);
    setError(null);
    fetch('/api/activity-logs')
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Failed to load activity logs');
        return json;
      })
      .then((json) => {
        setLogs(json.data || []);
        setLoggingEnabled(Boolean(json.loggingEnabled));
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    if (canAccess) load();
  }, [canAccess]);

  const handleClearLogs = async () => {
    if (!window.confirm('Are you sure you want to permanently clear all rows from the Activity_Log sheet?')) {
      return;
    }
    setClearing(true);
    setStatusMessage('');
    setError(null);
    try {
      const res = await fetch('/api/activity-logs', { method: 'DELETE' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to clear activity logs');
      setLogs([]);
      setStatusMessage(`Cleared ${json.clearedRows ?? 0} row(s) from Activity_Log.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setClearing(false);
    }
  };

  if (sessionLoading) return null;

  if (!canAccess) {
    return (
      <div className="card flex flex-col items-center gap-2 p-12 text-center">
        <AlertTriangle className="text-amber-500" size={24} />
        <h3 className="text-sm font-medium text-slate-700 dark:text-slate-200">User Management access required</h3>
        <p className="text-xs text-slate-500 dark:text-slate-400">Please log in with User Management access to view activity logs.</p>
      </div>
    );
  }

  if (error) return <ErrorState message={error} onRetry={load} />;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2.5 text-xs text-slate-600 dark:text-slate-300">
          <Info size={16} className="shrink-0 text-blue-600 dark:text-blue-400" />
          <span>
            {loggingEnabled
              ? 'Activity Log recording is currently enabled.'
              : 'Activity Log recording is disabled — no new activity entries are being stored in Google Sheets.'}
          </span>
        </div>

        <button
          type="button"
          onClick={handleClearLogs}
          disabled={clearing || loading}
          className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {clearing ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
          <span>{clearing ? 'Clearing...' : 'Clear Activity_Log Sheet'}</span>
        </button>
      </div>

      {statusMessage && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300">
          {statusMessage}
        </div>
      )}

      <div className="table-shell">
        {loading ? (
          <div className="p-4">
            {Array.from({ length: 6 }).map((_, i) => <div key={i} className="skeleton mb-2 h-10 w-full" />)}
          </div>
        ) : !logs || logs.length === 0 ? (
          <div className="flex flex-col items-center gap-2 p-12 text-center">
            <ScrollText className="text-slate-400" size={24} />
            <p className="text-sm text-slate-600 dark:text-slate-300">No activity recorded</p>
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {logs.map((log) => (
              <li key={log.id} className="flex items-start justify-between gap-3 px-4 py-3">
                <div className="flex items-start gap-3">
                  <span className={`mt-0.5 rounded-full px-2 py-0.5 text-[10px] font-medium ring-1 ring-inset ${TYPE_COLOR[log.type] || 'bg-slate-100 text-slate-700 ring-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700'}`}>
                    {log.type}
                  </span>
                  <div>
                    <p className="text-sm text-slate-800 dark:text-slate-200">{log.message}</p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">{log.user}</p>
                  </div>
                </div>
                <div className="whitespace-nowrap text-[11px] text-slate-400 dark:text-slate-500">
                  {new Date(log.timestamp).toLocaleDateString()} {new Date(log.timestamp).toLocaleTimeString()}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
