'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  CheckCircle2,
  AlertCircle,
  Loader2,
  ShieldCheck,
  Package,
  Truck,
  FileText,
  CreditCard,
  Clock,
  ArrowRight,
} from 'lucide-react';
import { formatCurrency, formatNumber } from '@/lib/utils/format';
import { TRANSPORT_PAY_BY_OPTIONS } from '@/lib/dispatch/transportMeta.mjs';

const PAYMENT_TYPES = ['Immediate Payment', 'Credit Payment', 'Partial Payment'];
const PAYMENT_MODES = ['Bank Transfer', 'Cash', 'UPI', 'Cheque', 'Other'];
const STOCK_LOCATIONS = ['A RAIPUR', 'B RAIGARH', 'C AMBIKAPUR', 'D SATNA'];

const PHASE_META = {
  ORDER_WON: { title: 'Review Order & Send to Accounts', icon: Package, color: 'bg-blue-600' },
  ACCOUNTS_READY: { title: 'Accounts Verification & Approval', icon: CreditCard, color: 'bg-cyan-700' },
  INVOICE_READY: { title: 'Generate Invoice', icon: FileText, color: 'bg-violet-600' },
  DISPATCH_READY: { title: 'Confirm Dispatch & Transport', icon: Truck, color: 'bg-indigo-600' },
  DELIVERY_READY: { title: 'Record Delivery & POD', icon: CheckCircle2, color: 'bg-teal-600' },
};

const inputCls = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100';

export default function ActionWorkflowClient({ token }) {
  const router = useRouter();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [success, setSuccess] = useState(null);

  // Order Won form state
  const [orderMode, setOrderMode] = useState('Full');
  const [termsConfirmed, setTermsConfirmed] = useState(false);
  const [orderQtys, setOrderQtys] = useState({});

  // Accounts form state
  const [accForm, setAccForm] = useState({
    type: 'Immediate Payment',
    mode: 'Bank Transfer',
    date: new Date().toISOString().slice(0, 10),
    amount: '',
    reference: '',
    due: '',
    remarks: '',
  });

  // Dispatch form state
  const [dispForm, setDispForm] = useState({
    transporter: '',
    transportPayBy: '',
    transportAmount: '',
    lrNumber: '',
    vehicleNumber: '',
    dispatchDate: new Date().toISOString().slice(0, 10),
    dispatchAddress: '',
    remark: '',
  });
  const [dispQtys, setDispQtys] = useState({});
  const [dispLocs, setDispLocs] = useState({});

  // Delivery form state
  const [delForm, setDelForm] = useState({
    receivedBy: '',
    receiverContact: '',
    podNumber: '',
    podFile: '',
    deliveryRemark: '',
  });
  const [delQtys, setDelQtys] = useState({});

  const loadContext = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/action/${encodeURIComponent(token)}`, { cache: 'no-store' });
      const json = await res.json();
      if (res.status === 401 && json.requiresLogin) {
        router.replace(`/login?redirect=${encodeURIComponent(`/action/${token}`)}`);
        return;
      }
      if (!res.ok) throw new Error(json.error || 'Could not load action details.');
      setData(json);

      // Initialize form defaults from authoritative server batch data
      const items = json.batch?.items || [];
      if (json.phase === 'ORDER_WON') {
        const init = {};
        items.forEach((it) => { init[it.orderItemId] = it.eligibleQty || 0; });
        setOrderQtys(init);
        setOrderMode(json.batch?.isPartial ? 'Partial' : 'Full');
      } else if (json.phase === 'ACCOUNTS_READY') {
        setAccForm((prev) => ({
          ...prev,
          type: json.extra?.paymentType || 'Immediate Payment',
          amount: String(json.extra?.balance ?? json.batch?.amount ?? ''),
        }));
      } else if (json.phase === 'DISPATCH_READY') {
        const q = {};
        const l = {};
        items.forEach((it) => {
          q[it.invoiceItemId] = it.remainingQty ?? it.qty;
          l[it.invoiceItemId] = 'A RAIPUR';
        });
        setDispQtys(q);
        setDispLocs(l);
      } else if (json.phase === 'DELIVERY_READY') {
        const q = {};
        items.forEach((it) => { q[it.dispatchItemId] = it.remainingQty ?? it.qty; });
        setDelQtys(q);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [token, router]);

  useEffect(() => {
    loadContext();
  }, [loadContext]);

  const submitAction = async (payload) => {
    setSubmitting(true);
    setSubmitError('');
    try {
      const res = await fetch(`/api/action/${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (res.status === 401 && json.requiresLogin) {
        router.replace(`/login?redirect=${encodeURIComponent(`/action/${token}`)}`);
        return;
      }
      if (!res.ok) throw new Error(json.error || 'Submission failed.');
      setSuccess(json);
    } catch (err) {
      setSubmitError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-4">
        <div className="flex items-center gap-2 text-sm text-slate-500">
          <Loader2 size={18} className="animate-spin" />
          Verifying secure action link...
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-4">
        <div className="w-full max-w-md rounded-2xl border border-rose-200 bg-white p-6 text-center shadow-sm space-y-3 dark:border-rose-900 dark:bg-slate-900">
          <AlertCircle size={32} className="mx-auto text-rose-600" />
          <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">Action Unavailable</h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">{error}</p>
          <Link href="/dashboard" className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700">
            Open OTD Portal <ArrowRight size={15} />
          </Link>
        </div>
      </div>
    );
  }

  if (success) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-4">
        <div className="w-full max-w-md rounded-2xl border border-emerald-200 bg-white p-6 text-center shadow-sm space-y-4 dark:border-emerald-900 dark:bg-slate-900">
          <CheckCircle2 size={40} className="mx-auto text-emerald-600" />
          <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">Action Completed</h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">{success.message}</p>
          <div className="flex flex-col gap-2">
            {success.nextHref && (
              <Link href={success.nextHref} className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700">
                View Updated Record <ArrowRight size={15} />
              </Link>
            )}
            <Link href="/orders/status" className="text-xs font-semibold text-blue-600 hover:underline">
              Go to Order Status Register
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const meta = PHASE_META[data.phase] || { title: data.phase, icon: ShieldCheck, color: 'bg-blue-600' };
  const Icon = meta.icon;
  const order = data.order || {};
  const batch = data.batch || {};
  const extra = data.extra || {};

  return (
    <div className="min-h-screen bg-slate-100 dark:bg-slate-950 py-6 px-3 sm:px-4">
      <div className="mx-auto max-w-2xl space-y-4">
        {/* Header Card */}
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className={`${meta.color} px-5 py-4 text-white`}>
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider opacity-90">
              <Icon size={15} /> Order to Deliver · Secure Action Form
            </div>
            <h1 className="mt-1 text-lg font-bold">{meta.title}</h1>
            <p className="text-xs opacity-90 mt-0.5">Signed in as {data.user?.fullName} ({data.user?.email})</p>
          </div>

          <div className="p-4 sm:p-5 space-y-4">
            {/* Order & Batch Summary */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 rounded-xl bg-slate-50 p-3.5 text-xs border border-slate-200/80 dark:bg-slate-800/50 dark:border-slate-700">
              <div>
                <p className="text-slate-500">Customer</p>
                <p className="font-bold text-slate-900 dark:text-slate-100 mt-0.5">{order.customerName || '—'}</p>
              </div>
              <div>
                <p className="text-slate-500">Order ID</p>
                <p className="font-mono font-bold text-slate-900 dark:text-slate-100 mt-0.5">{order.orderId}</p>
              </div>
              <div>
                <p className="text-slate-500">{batch.isPartial ? 'Batch Amount' : 'Order Amount'}</p>
                <p className="font-mono font-bold text-emerald-700 dark:text-emerald-400 mt-0.5">{formatCurrency(batch.amount)}</p>
              </div>
              <div>
                <p className="text-slate-500">Division</p>
                <p className="font-semibold text-slate-800 dark:text-slate-200 mt-0.5">{order.division || '—'}</p>
              </div>
              <div>
                <p className="text-slate-500">Current Status</p>
                <p className="font-semibold text-slate-800 dark:text-slate-200 mt-0.5">{order.orderStatus || '—'}</p>
              </div>
              {batch.id && (
                <div>
                  <p className="text-slate-500">Batch Ref</p>
                  <p className="font-mono font-semibold text-slate-800 dark:text-slate-200 mt-0.5 truncate" title={batch.id}>{batch.id}</p>
                </div>
              )}
            </div>

            {extra.remainingShortQty > 0 && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                <strong>Partial Fulfillment:</strong> {formatNumber(extra.remainingShortQty)} qty remains Short / pending procurement. This form covers only the current batch.
              </div>
            )}

            {/* Batch Line Items */}
            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
              <table className="min-w-full divide-y divide-slate-200 text-xs dark:divide-slate-700">
                <thead className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-500 dark:bg-slate-800">
                  <tr>
                    <th className="px-3 py-2">Part No</th>
                    <th className="px-3 py-2">Description</th>
                    <th className="px-3 py-2 text-right">Qty</th>
                    {data.phase !== 'DELIVERY_READY' && <th className="px-3 py-2 text-right">Amount</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {(batch.items || []).map((it, idx) => (
                    <tr key={it.orderItemId || it.invoiceItemId || it.dispatchItemId || idx}>
                      <td className="px-3 py-2 font-mono font-semibold text-slate-900 dark:text-slate-100">{it.partNo}</td>
                      <td className="px-3 py-2 text-slate-600 dark:text-slate-300">{it.description || '—'}</td>
                      <td className="px-3 py-2 text-right font-semibold">{formatNumber(it.qty)} {it.uom || ''}</td>
                      {data.phase !== 'DELIVERY_READY' && (
                        <td className="px-3 py-2 text-right font-mono font-semibold text-emerald-700">{formatCurrency(it.totalAmount || 0)}</td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {!data.actionable ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 space-y-2">
                <div className="flex items-center gap-2 font-bold">
                  <Clock size={16} /> Already Processed / Not Actionable
                </div>
                <p className="text-xs">{data.completedReason}</p>
                <Link href={`/orders/${encodeURIComponent(order.orderId)}`} className="inline-flex items-center gap-1 text-xs font-bold text-blue-700 underline">
                  Open Full Order Details →
                </Link>
              </div>
            ) : (
              <div className="space-y-4 pt-1">
                {submitError && (
                  <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-700">
                    {submitError}
                  </div>
                )}

                {/* Phase 1: Order -> Send to Accounts */}
                {data.phase === 'ORDER_WON' && (
                  <div className="space-y-3">
                    <div className="flex gap-2">
                      {['Full', 'Partial'].map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setOrderMode(m)}
                          className={`rounded-lg px-3.5 py-2 text-xs font-bold ${orderMode === m ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700'}`}
                        >
                          {m} Fulfillment
                        </button>
                      ))}
                    </div>
                    {orderMode === 'Partial' && (
                      <div className="space-y-2">
                        {(batch.items || []).filter((i) => i.eligibleQty > 0).map((it) => (
                          <label key={it.orderItemId} className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 p-2.5 text-xs">
                            <span><strong>{it.partNo}</strong> · Eligible: {it.eligibleQty}</span>
                            <input
                              type="number"
                              min="0"
                              max={it.eligibleQty}
                              step="any"
                              value={orderQtys[it.orderItemId] ?? 0}
                              onChange={(e) => setOrderQtys((q) => ({ ...q, [it.orderItemId]: e.target.value }))}
                              className="w-24 rounded-lg border border-slate-300 px-2 py-1 text-right"
                            />
                          </label>
                        ))}
                        <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                          <input type="checkbox" checked={termsConfirmed} onChange={(e) => setTermsConfirmed(e.target.checked)} />
                          Confirm customer delivery terms permit partial fulfillment
                        </label>
                      </div>
                    )}
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() =>
                        submitAction(
                          orderMode === 'Partial'
                            ? {
                                mode: 'Partial',
                                deliveryTermsConfirmed: termsConfirmed,
                                items: (batch.items || []).map((i) => ({ id: i.orderItemId, qty: Number(orderQtys[i.orderItemId] || 0) })).filter((i) => i.qty > 0),
                              }
                            : { mode: 'Full' }
                        )
                      }
                      className="w-full rounded-xl bg-blue-600 px-4 py-3 text-sm font-bold text-white hover:bg-blue-700 disabled:opacity-50"
                    >
                      {submitting ? 'Submitting...' : 'Send to Accounts'}
                    </button>
                  </div>
                )}

                {/* Phase 2: Accounts Verification */}
                {data.phase === 'ACCOUNTS_READY' && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap gap-2">
                      {PAYMENT_TYPES.map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() =>
                            setAccForm((f) => ({
                              ...f,
                              type: t,
                              amount: t === 'Immediate Payment' ? String(batch.amount || 0) : t === 'Credit Payment' ? '' : f.amount,
                            }))
                          }
                          className={`rounded-lg px-3 py-2 text-xs font-bold ${accForm.type === t ? 'bg-cyan-700 text-white' : 'bg-slate-100 text-slate-700'}`}
                        >
                          {t}
                        </button>
                      ))}
                    </div>

                    {accForm.type !== 'Credit Payment' && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                        <label className="space-y-1">
                          <span className="font-semibold">Payment Mode *</span>
                          <select className={inputCls} value={accForm.mode} onChange={(e) => setAccForm({ ...accForm, mode: e.target.value })}>
                            {PAYMENT_MODES.map((m) => <option key={m}>{m}</option>)}
                          </select>
                        </label>
                        <label className="space-y-1">
                          <span className="font-semibold">Payment Date *</span>
                          <input type="date" className={inputCls} value={accForm.date} onChange={(e) => setAccForm({ ...accForm, date: e.target.value })} />
                        </label>
                        <label className="space-y-1">
                          <span className="font-semibold">Received Amount (₹) *</span>
                          <input type="number" step="0.01" className={inputCls} value={accForm.amount} onChange={(e) => setAccForm({ ...accForm, amount: e.target.value })} />
                        </label>
                        <label className="space-y-1">
                          <span className="font-semibold">Transaction Reference / UTR *</span>
                          <input type="text" placeholder="UTR / Ref No" className={inputCls} value={accForm.reference} onChange={(e) => setAccForm({ ...accForm, reference: e.target.value })} />
                        </label>
                      </div>
                    )}

                    {accForm.type !== 'Immediate Payment' && (
                      <label className="block space-y-1 text-xs">
                        <span className="font-semibold">Credit / Balance Due Date *</span>
                        <input type="date" className={inputCls} value={accForm.due} onChange={(e) => setAccForm({ ...accForm, due: e.target.value })} />
                      </label>
                    )}

                    <label className="block space-y-1 text-xs">
                      <span className="font-semibold">Accounts Remarks / Reason</span>
                      <input type="text" placeholder="Optional approval note or required Hold/Reject reason" className={inputCls} value={accForm.remarks} onChange={(e) => setAccForm({ ...accForm, remarks: e.target.value })} />
                    </label>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => submitAction({ ...accForm, action: 'approve' })}
                        className="rounded-xl bg-emerald-600 px-4 py-3 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        ✓ Approve & Send to Invoice
                      </button>
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => submitAction({ ...accForm, action: 'hold' })}
                        className="rounded-xl bg-amber-500 px-4 py-3 text-xs font-bold text-white hover:bg-amber-600 disabled:opacity-50"
                      >
                        Place on Hold
                      </button>
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => submitAction({ ...accForm, action: 'reject' })}
                        className="rounded-xl bg-rose-600 px-4 py-3 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-50"
                      >
                        Reject Batch
                      </button>
                    </div>
                  </div>
                )}

                {/* Phase 3: Invoice Ready */}
                {data.phase === 'INVOICE_READY' && (
                  <div className="space-y-3">
                    {extra.paymentType && (
                      <p className="text-xs text-slate-600 dark:text-slate-300">
                        Approved Terms: <strong>{extra.paymentType}</strong>{extra.due ? ` · Due: ${extra.due}` : ''}
                      </p>
                    )}
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => submitAction({ action: 'invoice' })}
                      className="w-full rounded-xl bg-violet-600 px-4 py-3 text-sm font-bold text-white hover:bg-violet-700 disabled:opacity-50"
                    >
                      {submitting ? 'Generating Invoice...' : 'Generate Invoice & Send to Dispatch'}
                    </button>
                  </div>
                )}

                {/* Phase 4: Dispatch Ready */}
                {data.phase === 'DISPATCH_READY' && (
                  <div className="space-y-3 text-xs">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className="space-y-1">
                        <span className="font-semibold">Transporter Name</span>
                        <input type="text" className={inputCls} value={dispForm.transporter} onChange={(e) => setDispForm({ ...dispForm, transporter: e.target.value })} placeholder="e.g. V-Trans / Blue Dart" />
                      </label>
                      <label className="space-y-1">
                        <span className="font-semibold">Transport Pay By</span>
                        <select className={inputCls} value={dispForm.transportPayBy} onChange={(e) => setDispForm({ ...dispForm, transportPayBy: e.target.value })}>
                          <option value="">Select</option>
                          {TRANSPORT_PAY_BY_OPTIONS.map((opt) => <option key={opt} value={opt}>{opt}</option>)}
                        </select>
                      </label>
                      <label className="space-y-1">
                        <span className="font-semibold">Transport Amount (₹)</span>
                        <input type="number" step="0.01" min="0" className={inputCls} value={dispForm.transportAmount} onChange={(e) => setDispForm({ ...dispForm, transportAmount: e.target.value })} placeholder="e.g. 500" />
                      </label>
                      <label className="space-y-1">
                        <span className="font-semibold">LR Number / Waybill</span>
                        <input type="text" className={inputCls} value={dispForm.lrNumber} onChange={(e) => setDispForm({ ...dispForm, lrNumber: e.target.value })} />
                      </label>
                      <label className="space-y-1">
                        <span className="font-semibold">Vehicle Number</span>
                        <input type="text" className={inputCls} value={dispForm.vehicleNumber} onChange={(e) => setDispForm({ ...dispForm, vehicleNumber: e.target.value })} />
                      </label>
                      <label className="space-y-1">
                        <span className="font-semibold">Dispatch Date</span>
                        <input type="date" className={inputCls} value={dispForm.dispatchDate} onChange={(e) => setDispForm({ ...dispForm, dispatchDate: e.target.value })} />
                      </label>
                    </div>
                    <label className="block space-y-1">
                      <span className="font-semibold">Dispatch Address</span>
                      <input type="text" className={inputCls} value={dispForm.dispatchAddress} onChange={(e) => setDispForm({ ...dispForm, dispatchAddress: e.target.value })} />
                    </label>
                    <label className="block space-y-1">
                      <span className="font-semibold">Remark</span>
                      <input type="text" className={inputCls} value={dispForm.remark} onChange={(e) => setDispForm({ ...dispForm, remark: e.target.value })} />
                    </label>

                    {extra.isFulfillmentInvoice && (
                      <div className="space-y-2 pt-1">
                        <p className="font-semibold">Dispatch Quantities & Stock Location</p>
                        {(batch.items || []).filter((i) => i.remainingQty > 0).map((it) => (
                          <div key={it.invoiceItemId} className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 p-2.5">
                            <span className="font-mono font-semibold flex-1 min-w-[120px]">{it.partNo} ({it.remainingQty} avail)</span>
                            <input
                              type="number"
                              min="0"
                              max={it.remainingQty}
                              step="any"
                              value={dispQtys[it.invoiceItemId] ?? it.remainingQty}
                              onChange={(e) => setDispQtys((q) => ({ ...q, [it.invoiceItemId]: e.target.value }))}
                              className="w-20 rounded-lg border border-slate-300 px-2 py-1 text-right"
                            />
                            <select
                              value={dispLocs[it.invoiceItemId] || 'A RAIPUR'}
                              onChange={(e) => setDispLocs((l) => ({ ...l, [it.invoiceItemId]: e.target.value }))}
                              className="rounded-lg border border-slate-300 px-2 py-1"
                            >
                              {STOCK_LOCATIONS.map((loc) => <option key={loc} value={loc}>{loc}</option>)}
                            </select>
                          </div>
                        ))}
                      </div>
                    )}

                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() =>
                        submitAction({
                          ...dispForm,
                          items: (batch.items || []).map((it) => ({
                            id: it.invoiceItemId,
                            qty: Number(dispQtys[it.invoiceItemId] ?? it.remainingQty),
                            location: dispLocs[it.invoiceItemId] || 'A RAIPUR',
                          })),
                        })
                      }
                      className="w-full rounded-xl bg-indigo-600 px-4 py-3 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-50"
                    >
                      {submitting ? 'Confirming Dispatch...' : 'Confirm Dispatch & Move to Delivery'}
                    </button>
                  </div>
                )}

                {/* Phase 5: Delivery Ready (POD) */}
                {data.phase === 'DELIVERY_READY' && (
                  <div className="space-y-3 text-xs">
                    {(extra.transporter || extra.lrNumber || extra.vehicleNumber) && (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-lg bg-teal-50/70 p-3 border border-teal-200/70">
                        <div><span className="text-slate-500 block">Transporter</span><strong>{extra.transporter || '—'}</strong></div>
                        <div><span className="text-slate-500 block">Pay By</span><strong>{extra.transportPayBy || '—'}</strong></div>
                        <div><span className="text-slate-500 block">LR No</span><strong className="font-mono">{extra.lrNumber || '—'}</strong></div>
                        <div><span className="text-slate-500 block">Vehicle</span><strong className="font-mono">{extra.vehicleNumber || '—'}</strong></div>
                      </div>
                    )}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className="space-y-1">
                        <span className="font-semibold">Received By *</span>
                        <input type="text" className={inputCls} value={delForm.receivedBy} onChange={(e) => setDelForm({ ...delForm, receivedBy: e.target.value })} />
                      </label>
                      <label className="space-y-1">
                        <span className="font-semibold">Receiver Contact</span>
                        <input type="text" className={inputCls} value={delForm.receiverContact} onChange={(e) => setDelForm({ ...delForm, receiverContact: e.target.value })} />
                      </label>
                      <label className="space-y-1">
                        <span className="font-semibold">POD Number *</span>
                        <input type="text" className={inputCls} value={delForm.podNumber} onChange={(e) => setDelForm({ ...delForm, podNumber: e.target.value })} />
                      </label>
                      <label className="space-y-1">
                        <span className="font-semibold">POD File URL</span>
                        <input type="text" className={inputCls} value={delForm.podFile} onChange={(e) => setDelForm({ ...delForm, podFile: e.target.value })} placeholder="https://..." />
                      </label>
                    </div>
                    <label className="block space-y-1">
                      <span className="font-semibold">Delivery Remark</span>
                      <input type="text" className={inputCls} value={delForm.deliveryRemark} onChange={(e) => setDelForm({ ...delForm, deliveryRemark: e.target.value })} />
                    </label>

                    <div className="space-y-2">
                      <p className="font-semibold">Delivered Quantities</p>
                      {(batch.items || []).filter((i) => i.remainingQty > 0).map((it) => (
                        <label key={it.dispatchItemId} className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 p-2.5">
                          <span className="font-mono font-semibold">{it.partNo} (Max {it.remainingQty})</span>
                          <input
                            type="number"
                            min="0"
                            max={it.remainingQty}
                            step="any"
                            value={delQtys[it.dispatchItemId] ?? it.remainingQty}
                            onChange={(e) => setDelQtys((q) => ({ ...q, [it.dispatchItemId]: e.target.value }))}
                            className="w-24 rounded-lg border border-slate-300 px-2 py-1 text-right"
                          />
                        </label>
                      ))}
                    </div>

                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() =>
                        submitAction({
                          ...delForm,
                          items: (batch.items || []).map((it) => ({
                            dispatchItemId: it.dispatchItemId,
                            qty: Number(delQtys[it.dispatchItemId] ?? it.remainingQty),
                          })),
                        })
                      }
                      className="w-full rounded-xl bg-teal-600 px-4 py-3 text-sm font-bold text-white hover:bg-teal-700 disabled:opacity-50"
                    >
                      {submitting ? 'Recording Delivery...' : 'Confirm Delivery & Record POD'}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        <p className="text-center text-[11px] text-slate-500">
          O2D Business Management System · Actions are logged under your authenticated user account.
        </p>
      </div>
    </div>
  );
}
