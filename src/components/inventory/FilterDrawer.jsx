'use client';

import { X } from 'lucide-react';
import { useState, useEffect } from 'react';
import { LOCATIONS, STOCK_STATUS } from '@/constants/inventory';

const EMPTY_FILTERS = {
  partNo: '', description: '', group: '', subGroup: '', hsnCode: '',
  location: '', stockStatus: [], needToOrder: false, pendingHO: false,
  minQty: '', maxQty: '', minValue: '', maxValue: '',
  lastPurchaseFrom: '', lastPurchaseTo: '', applicableFrom: '', applicableTo: '',
};

export default function FilterDrawer({ open, onClose, filters, onApply, groupOptions = [], subGroupOptions = [] }) {
  const [draft, setDraft] = useState({ ...EMPTY_FILTERS, ...filters });

  useEffect(() => {
    if (open) setDraft({ ...EMPTY_FILTERS, ...filters });
  }, [open, filters]);

  if (!open) return null;

  const toggleStatus = (status) => {
    setDraft((d) => ({
      ...d,
      stockStatus: d.stockStatus.includes(status) ? d.stockStatus.filter((s) => s !== status) : [...d.stockStatus, status],
    }));
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 dark:bg-black/70">
      <div className="flex h-full w-full max-w-md flex-col overflow-y-auto bg-white shadow-xl dark:border-l dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-100">Advanced Filters</h2>
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800">
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 space-y-5 px-5 py-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Part Number">
              <input className="input" value={draft.partNo} onChange={(e) => setDraft({ ...draft, partNo: e.target.value })} />
            </Field>
            <Field label="Description">
              <input className="input" value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
            </Field>
            <Field label="Group">
              <select className="input" value={draft.group} onChange={(e) => setDraft({ ...draft, group: e.target.value })}>
                <option value="">All Groups</option>
                {groupOptions.map((g) => <option key={g} value={g}>{g}</option>)}
              </select>
            </Field>
            <Field label="Sub Group">
              <select className="input" value={draft.subGroup} onChange={(e) => setDraft({ ...draft, subGroup: e.target.value })}>
                <option value="">All Sub Groups</option>
                {subGroupOptions.map((g) => <option key={g} value={g}>{g}</option>)}
              </select>
            </Field>
            <Field label="HSN Code">
              <input className="input" value={draft.hsnCode} onChange={(e) => setDraft({ ...draft, hsnCode: e.target.value })} />
            </Field>
            <Field label="Location">
              <select className="input" value={draft.location} onChange={(e) => setDraft({ ...draft, location: e.target.value })}>
                <option value="">All Locations</option>
                {LOCATIONS.map((l) => <option key={l.key} value={l.key}>{l.label}</option>)}
              </select>
            </Field>
          </div>

          <div>
            <p className="mb-2 text-xs font-medium text-slate-600 dark:text-slate-300">Stock Status</p>
            <div className="flex flex-wrap gap-2">
              {Object.values(STOCK_STATUS).filter((s) => s !== STOCK_STATUS.UNKNOWN).map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => toggleStatus(status)}
                  className={`rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset ${
                    draft.stockStatus.includes(status) ? 'bg-blue-600 text-white ring-blue-600' : 'bg-white text-slate-600 ring-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700'
                  }`}
                >
                  {status}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <input type="checkbox" checked={draft.needToOrder} onChange={(e) => setDraft({ ...draft, needToOrder: e.target.checked })} />
              Need to Order
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <input type="checkbox" checked={draft.pendingHO} onChange={(e) => setDraft({ ...draft, pendingHO: e.target.checked })} />
              Pending HO
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Min Quantity"><input type="number" className="input" value={draft.minQty} onChange={(e) => setDraft({ ...draft, minQty: e.target.value })} /></Field>
            <Field label="Max Quantity"><input type="number" className="input" value={draft.maxQty} onChange={(e) => setDraft({ ...draft, maxQty: e.target.value })} /></Field>
            <Field label="Min Stock Value"><input type="number" className="input" value={draft.minValue} onChange={(e) => setDraft({ ...draft, minValue: e.target.value })} /></Field>
            <Field label="Max Stock Value"><input type="number" className="input" value={draft.maxValue} onChange={(e) => setDraft({ ...draft, maxValue: e.target.value })} /></Field>
            <Field label="Last Purchase From"><input type="date" className="input" value={draft.lastPurchaseFrom} onChange={(e) => setDraft({ ...draft, lastPurchaseFrom: e.target.value })} /></Field>
            <Field label="Last Purchase To"><input type="date" className="input" value={draft.lastPurchaseTo} onChange={(e) => setDraft({ ...draft, lastPurchaseTo: e.target.value })} /></Field>
            <Field label="Applicable From"><input type="date" className="input" value={draft.applicableFrom} onChange={(e) => setDraft({ ...draft, applicableFrom: e.target.value })} /></Field>
            <Field label="Applicable To"><input type="date" className="input" value={draft.applicableTo} onChange={(e) => setDraft({ ...draft, applicableTo: e.target.value })} /></Field>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-slate-200 px-5 py-4 dark:border-slate-800">
          <button
            type="button"
            onClick={() => { setDraft(EMPTY_FILTERS); onApply(EMPTY_FILTERS); }}
            className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            Clear All
          </button>
          <button
            type="button"
            onClick={() => onApply(draft)}
            className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700"
          >
            Apply Filters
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

function Field({ label, children }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400">{label}</span>
      {children}
    </label>
  );
}
