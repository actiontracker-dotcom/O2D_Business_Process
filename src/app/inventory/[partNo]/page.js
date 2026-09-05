'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Pencil } from 'lucide-react';
import AppShell from '@/components/layout/AppShell';
import StatusBadge from '@/components/ui/StatusBadge';
import { ErrorState } from '@/components/ui/States';
import EditRecordModal from '@/components/inventory/EditRecordModal';
import { useSession } from '@/hooks/useSession';
import { formatCurrency, formatNumber } from '@/lib/utils/format';

export default function PartDetailsPage({ params }) {
  const { partNo } = params;
  const decoded = decodeURIComponent(partNo);
  const { isAdmin } = useSession();
  const [record, setRecord] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);

  const load = () => {
    setLoading(true);
    setError(null);
    fetch(`/api/inventory/${encodeURIComponent(decoded)}`)
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Failed to load part');
        return json;
      })
      .then((json) => setRecord(json.data))
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  };

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [decoded]);

  return (
    <AppShell title="Part Details">
      <Link href="/inventory" className="mb-4 inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-700">
        <ArrowLeft size={14} /> Back to Inventory
      </Link>

      {error ? (
        <ErrorState message={error} onRetry={load} />
      ) : loading ? (
        <div className="space-y-3">
          <div className="skeleton h-8 w-64" />
          <div className="skeleton h-40 w-full" />
        </div>
      ) : record ? (
        <div className="space-y-4">
          <div className="card flex flex-col justify-between gap-3 p-5 sm:flex-row sm:items-center">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-semibold text-slate-900">{record.partNo}</h2>
                <StatusBadge status={record.stockStatus} />
              </div>
              <p className="mt-0.5 text-sm text-slate-500">{record.description || 'No description'}</p>
            </div>
            {isAdmin && (
              <button
                onClick={() => setEditing(true)}
                className="flex items-center gap-1.5 self-start rounded-lg bg-blue-600 px-3 py-2 text-xs font-medium text-white hover:bg-blue-700"
              >
                <Pencil size={14} /> Edit Part
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Section title="Basic Information">
              <Row label="Part No." value={record.partNo} />
              <Row label="Description" value={record.description || '—'} />
              <Row label="Group" value={record.group || '—'} />
              <Row label="Sub Group" value={record.subGroup || '—'} />
              <Row label="HSN Code" value={record.hsnCode || '—'} />
            </Section>

            <Section title="Pricing">
              <Row label="Standard Rate" value={formatCurrency(record.standardRate)} />
              <Row label="Total Quantity" value={formatNumber(record.totalQty)} />
              <Row label="Total Stock Value" value={formatCurrency(record.totalPrice)} />
            </Section>

            <Section title="Location Stock" full>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {record.locations.map((loc) => (
                  <div key={loc.key} className="rounded-lg border border-slate-200 p-3">
                    <div className="text-[11px] font-medium text-slate-500">{loc.label}</div>
                    <div className="mt-1 text-base font-semibold text-slate-800">{formatNumber(loc.quantity)}</div>
                    <div className="text-[11px] text-slate-500">{formatCurrency(loc.value)}</div>
                  </div>
                ))}
              </div>
            </Section>

            <Section title="Purchase Information">
              <Row label="Last Purchase Date" value={record.lastPurchaseDateDisplay} />
              <Row label="Applicable Date" value={record.applicableDateDisplay} />
              <Row label="Pending Order In HO" value={record.hasPendingHO ? formatNumber(record.pendingOrderInHO) : '—'} />
              <Row label="Need to Order" value={record.needsOrder ? `Yes (${record.needToOrderQty ?? '—'})` : 'No'} />
            </Section>

            <Section title="Status">
              <Row label="Minimum Qty" value={record.hasMinimumQty ? formatNumber(record.minimumQty) : 'Not set in sheet'} />
              <Row label="Stock Status" value={<StatusBadge status={record.stockStatus} />} />
            </Section>
          </div>
        </div>
      ) : null}

      <EditRecordModal record={editing ? record : null} onClose={() => setEditing(false)} onSaved={load} />
    </AppShell>
  );
}

function Section({ title, children, full }) {
  return (
    <div className={`card p-4 ${full ? 'lg:col-span-2' : ''}`}>
      <h3 className="mb-3 text-sm font-semibold text-slate-800">{title}</h3>
      <div className="space-y-2">{children}</div>
    </div>
  );
}

function Row({ label, value }) {
  return (
    <div className="flex items-center justify-between border-b border-slate-100 py-1.5 text-sm last:border-0">
      <span className="text-slate-500">{label}</span>
      <span className="font-medium text-slate-800">{value}</span>
    </div>
  );
}
