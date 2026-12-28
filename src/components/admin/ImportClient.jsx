'use client';

import { useState, useCallback, useRef } from 'react';
import { UploadCloud, FileSpreadsheet, CheckCircle2, XCircle, AlertTriangle, RotateCcw } from 'lucide-react';
import { useSession } from '@/hooks/useSession';
import { hasUserManagementAccess } from '@/lib/permissions';

export default function ImportClient() {
  const { moduleAccess, loading: sessionLoading } = useSession();
  const [file, setFile] = useState(null);
  const [dragOver, setDragOver] = useState(false);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [confirmed, setConfirmed] = useState(false);
  const inputRef = useRef(null);

  const canAccess = hasUserManagementAccess({ moduleAccess });

  const handleFile = (selected) => {
    if (!selected) return;
    setFile(selected);
    setPreview(null);
    setConfirmed(false);
    setError(null);
  };

  const onDrop = useCallback((e) => {
    e.preventDefault();
    setDragOver(false);
    const dropped = e.dataTransfer.files?.[0];
    if (dropped) handleFile(dropped);
  }, []);

  const runPreview = async () => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('mode', 'preview');
      const res = await fetch('/api/inventory/import', { method: 'POST', body: formData });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to analyze file');
      setPreview(json.preview);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const runConfirm = async () => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('mode', 'confirm');
      const res = await fetch('/api/inventory/import', { method: 'POST', body: formData });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to import file');
      setConfirmed(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (sessionLoading) return null;

  if (!canAccess) {
    return (
      <div className="card flex flex-col items-center gap-2 p-12 text-center">
        <AlertTriangle className="text-amber-500" size={24} />
        <h3 className="text-sm font-medium text-slate-700 dark:text-slate-200">User Management access required</h3>
        <p className="text-xs text-slate-500 dark:text-slate-400">Please log in with User Management access to import inventory data.</p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div
        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
        onClick={() => inputRef.current?.click()}
        className={`card flex cursor-pointer flex-col items-center justify-center gap-2 border-2 border-dashed p-10 text-center transition-colors ${
          dragOver ? 'border-blue-400 bg-blue-50 dark:bg-blue-950/40' : 'border-slate-200 dark:border-slate-800'
        }`}
      >
        <UploadCloud size={28} className="text-slate-400" />
        <p className="text-sm font-medium text-slate-700 dark:text-slate-200">Drag &amp; Drop your Excel file here</p>
        <p className="text-xs text-slate-500 dark:text-slate-400">or click to choose a file (.xlsx, .xls)</p>
        <input
          ref={inputRef}
          type="file"
          accept=".xlsx,.xls"
          className="hidden"
          onChange={(e) => handleFile(e.target.files?.[0])}
        />
      </div>

      {file && (
        <div className="card flex items-center justify-between p-4">
          <div className="flex items-center gap-2.5">
            <FileSpreadsheet className="text-emerald-600 dark:text-emerald-400" size={20} />
            <div>
              <div className="text-sm font-medium text-slate-800 dark:text-slate-100">{file.name}</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">{(file.size / 1024).toFixed(1)} KB</div>
            </div>
          </div>
          <button
            type="button"
            onClick={runPreview}
            disabled={busy}
            className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60"
          >
            {busy && !preview ? 'Analyzing…' : 'Preview Import'}
          </button>
        </div>
      )}

      {error && (
        <div className="card flex items-center gap-2 border-rose-200 bg-rose-50 p-4 text-xs text-rose-700 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-400">
          <XCircle size={16} /> {error}
        </div>
      )}

      {preview && !confirmed && (
        <div className="card p-5">
          <h3 className="mb-3 text-sm font-semibold text-slate-800 dark:text-slate-100">Import Preview</h3>
          <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatBox label="Rows Found" value={preview.totalRows} tone="slate" />
            <StatBox label="Valid Rows" value={preview.validCount} tone="emerald" />
            <StatBox label="Duplicate Rows" value={preview.duplicateCount} tone="amber" />
            <StatBox label="Invalid Rows" value={preview.invalidCount} tone="rose" />
          </div>

          {preview.errors.length > 0 && (
            <div className="mb-4 max-h-56 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 dark:bg-slate-800/80 dark:text-slate-400">
                  <tr>
                    <th className="px-3 py-2 font-medium">Row</th>
                    <th className="px-3 py-2 font-medium">Issue</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {preview.errors.map((e, i) => (
                    <tr key={i}>
                      <td className="px-3 py-1.5 font-medium text-slate-700 dark:text-slate-300">Row {e.row}</td>
                      <td className="px-3 py-1.5 text-slate-600 dark:text-slate-400">{e.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="flex items-center justify-between gap-3 rounded-lg bg-amber-50 dark:bg-amber-950/60 p-3 text-xs text-amber-800 dark:text-amber-300 ring-1 ring-inset ring-amber-200 dark:ring-amber-800/60">
            <span>
              Confirming will replace the contents of the Google Spreadsheet&apos;s &quot;Inventory&quot; tab with the
              uploaded rows. Existing data in the tab will be overwritten after this confirmation.
            </span>
          </div>

          <div className="mt-4 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => { setFile(null); setPreview(null); }}
              className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={runConfirm}
              disabled={busy}
              className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-60"
            >
              {busy ? 'Importing…' : 'Confirm & Import'}
            </button>
          </div>
        </div>
      )}

      {confirmed && (
        <div className="card flex flex-col items-center gap-2 p-10 text-center">
          <CheckCircle2 className="text-emerald-600 dark:text-emerald-400" size={28} />
          <h3 className="text-sm font-medium text-slate-800 dark:text-slate-100">Import completed successfully</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">The inventory data in the Google Sheet has been updated.</p>
          <button
            type="button"
            onClick={() => { setFile(null); setPreview(null); setConfirmed(false); }}
            className="mt-2 flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <RotateCcw size={14} /> Import Another File
          </button>
        </div>
      )}
    </div>
  );
}

function StatBox({ label, value, tone }) {
  const toneClass = {
    slate: 'bg-slate-50 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
    emerald: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400',
    amber: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-400',
    rose: 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-400',
  }[tone];
  return (
    <div className={`rounded-lg p-3 ${toneClass}`}>
      <div className="text-[11px] font-medium opacity-80">{label}</div>
      <div className="text-lg font-semibold">{value}</div>
    </div>
  );
}
