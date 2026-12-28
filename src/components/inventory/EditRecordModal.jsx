'use client';

import { useState, useEffect } from 'react';
import { X } from 'lucide-react';

export default function EditRecordModal({ record, onClose, onSaved }) {
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (record) {
      setForm({
        description: record.description || '',
        group: record.group || '',
        subGroup: record.subGroup || '',
        standardRate: record.standardRate ?? '',
        minimumQty: record.hasMinimumQty ? record.minimumQty : '',
        pendingOrderInHO: record.pendingOrderInHO ?? '',
        hsnCode: record.hsnCode || '',
      });
      setError(null);
    }
  }, [record]);

  if (!record || !form) return null;

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/inventory', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ partNo: record.partNo, updates: form }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to save changes');
      onSaved?.();
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 dark:bg-black/70 p-4">
      <div className="w-full max-w-lg rounded-xl bg-white shadow-xl dark:border dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-100">Edit Part {record.partNo}</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">Changes are written directly back to the Google Sheet &quot;Inventory&quot; tab.</p>
          </div>
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800">
            <X size={18} />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3 px-5 py-4">
          <Field label="Description" full>
            <input className="input" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </Field>
          <Field label="Group">
            <input className="input" value={form.group} onChange={(e) => setForm({ ...form, group: e.target.value })} />
          </Field>
          <Field label="Sub Group">
            <input className="input" value={form.subGroup} onChange={(e) => setForm({ ...form, subGroup: e.target.value })} />
          </Field>
          <Field label="Standard Rate">
            <input type="number" className="input" value={form.standardRate} onChange={(e) => setForm({ ...form, standardRate: e.target.value })} />
          </Field>
          <Field label="Minimum Qty">
            <input type="number" className="input" value={form.minimumQty} onChange={(e) => setForm({ ...form, minimumQty: e.target.value })} />
          </Field>
          <Field label="Pending Order In HO">
            <input type="number" className="input" value={form.pendingOrderInHO} onChange={(e) => setForm({ ...form, pendingOrderInHO: e.target.value })} />
          </Field>
          <Field label="HSN Code">
            <input className="input" value={form.hsnCode} onChange={(e) => setForm({ ...form, hsnCode: e.target.value })} />
          </Field>
        </div>

        {error && <p className="px-5 pb-2 text-xs text-rose-600 dark:text-rose-400">{error}</p>}

        <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-4 dark:border-slate-800">
          <button onClick={onClose} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700">
            Cancel
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60"
          >
            {saving ? 'Saving…' : 'Save Changes'}
          </button>
        </div>
      </div>

      <style jsx global>{`
        .input {
          @apply w-full rounded-lg border border-slate-200 bg-white text-slate-800 px-2.5 py-1.5 text-xs outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:border-blue-500 dark:focus:ring-blue-900/50;
        }
      `}</style>
    </div>
  );
}

function Field({ label, children, full }) {
  return (
    <label className={`block ${full ? 'col-span-2' : ''}`}>
      <span className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400">{label}</span>
      {children}
    </label>
  );
}
