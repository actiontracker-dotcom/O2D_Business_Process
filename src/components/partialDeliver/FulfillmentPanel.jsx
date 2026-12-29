'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, RefreshCw, Package } from 'lucide-react';
import { useSession } from '@/hooks/useSession';
import { hasModuleAccess } from '@/lib/permissions';
import { formatCurrency } from '@/lib/utils/format';

const control = 'rounded-lg border border-slate-300 bg-transparent px-3 py-2 text-sm dark:border-slate-700';
const button = 'rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50';
const labels = { resume: 'Reopen Accounts verification', releaseReservation: 'Release unused manual reservation', request: 'Submit quantities to Accounts', approve: 'Approve fulfillment scope', hold: 'Put scope on hold', invoice: 'Create approved invoice', payment: 'Record payment or scope advance', verifyPayment: 'Verify payment', cancelPayment: 'Cancel payment', dispatch: 'Confirm dispatch', receipt: 'Record received quantities', verifyReceipt: 'Verify POD and receipt', cancelReceipt: 'Cancel pending receipt', cancelInvoice: 'Cancel invoice', reverseDispatch: 'Reverse dispatch', cancelOrder: 'Cancel unfulfilled order' };
const permissions = { resume: 'accounts', releaseReservation: 'order', request: 'order', approve: 'accounts', hold: 'accounts', invoice: 'invoice', payment: 'payment', verifyPayment: 'accounts', cancelPayment: 'accounts', dispatch: 'dispatch', receipt: 'delivery', verifyReceipt: 'delivery', cancelReceipt: 'delivery', cancelInvoice: 'invoice', reverseDispatch: 'dispatch', cancelOrder: 'order' };

export default function FulfillmentPanel({ orderId, module, selectedItemIds, onSubmitted }) {
  const user = useSession();
  const [data, setData] = useState(null), [selectedOrder, setSelectedOrder] = useState(orderId || '');
  const [action, setAction] = useState(selectedItemIds ? 'request' : ''), [fields, setFields] = useState({ mode: 'Partial', type: 'Immediate Payment' });
  const [quantities, setQuantities] = useState({}), [locations, setLocations] = useState({});
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const pending = useRef(null), running = useRef(false);
  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/fulfillment' + (orderId ? `?orderId=${encodeURIComponent(orderId)}` : ''), { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) throw Error(json.error);
      setData(json);
    } catch (e) { setError(e.message); }
  }, [orderId]);
  useEffect(() => { load(); window.addEventListener('o2d-data-updated', load); return () => window.removeEventListener('o2d-data-updated', load); }, [load]);
  const v = data?.orders.find(v => v.order['Order ID'] === selectedOrder);
  const scope = v ? JSON.parse(v.order['Accounts Approval Scope'] || 'null') : null;
  const set = (k, value) => { pending.current = null; setFields(f => ({ ...f, [k]: value })); };
  const input = (k, label, type = 'text') => <label className="flex flex-col gap-1 text-xs" key={k}>{label}<input aria-label={label} type={type} step={type === 'number' ? 'any' : undefined} className={control} value={fields[k] || ''} onChange={e => set(k, e.target.value)} /></label>;
  const choose = (k, label, rows, id, title) => <label className="flex flex-col gap-1 text-xs">{label}<select aria-label={label} className={control} value={fields[k] || ''} onChange={e => { set(k, e.target.value); setQuantities({}); }}><option value="">{action === 'payment' && k === 'invoiceId' ? 'Current Accounts scope (advance)' : `Select ${label.toLowerCase()}`}</option>{rows?.map(r => <option key={r[id]} value={r[id]}>{r[title] || r[id]} · {r['Invoice Status'] || r['Dispatch Status'] || r['Delivery Status'] || r['Payment Status']}</option>)}</select></label>;
  let selectable = [];
  if (v && action === 'releaseReservation') selectable = v.items.map(i => ({ id: i.orderItemId, part: i.partNo, uom: i.uom, max: Math.max(0, i.reservedQty - (i.invoicedQty - i.dispatchedQty)) }));
  if (v && action === 'request') selectable = v.items.filter(i => !selectedItemIds || selectedItemIds.includes(i.orderItemId)).map(i => ({ id: i.orderItemId, part: i.partNo, uom: i.uom, max: i.eligibleInvoiceQty }));
  if (v && action === 'dispatch') selectable = v.invoiceItems.filter(i => i['Invoice ID'] === fields.invoiceId).map(i => ({ id: i['Invoice Item ID'], part: i['Part No'], uom: i.UOM, max: i.Quantity - (v.invoiceDispatch[i['Invoice Item ID']] || 0) }));
  if (v && action === 'receipt') selectable = v.dispatchItems.filter(i => i['Dispatch ID'] === fields.dispatchId && i.Status !== 'Reversed').map(i => ({ id: i['Dispatch Item ID'], part: i['Part No'], uom: i.UOM, max: i['Dispatched Qty'] - (v.pendingReceipts[i['Dispatch Item ID']] || 0) }));
  async function submit(e) {
    e.preventDefault(); if (running.current) return;
    running.current = true; setBusy(true); setError(''); setNotice('');
    const body = { ...fields, action, orderId: selectedOrder, items: selectable.filter(i => Number(quantities[i.id]) > 0).map(i => ({ id: i.id, qty: Number(quantities[i.id]), ...(action === 'dispatch' ? { location: locations[i.id] || 'A RAIPUR' } : {}) })) };
    const signature = JSON.stringify(body);
    if (pending.current?.signature !== signature) pending.current = { signature, operationId: crypto.randomUUID() };
    try {
      const res = await fetch('/api/fulfillment', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, operationId: pending.current.operationId }) });
      const json = await res.json(); if (!res.ok) throw Error(json.error);
      pending.current = null; setNotice(action === 'request' ? 'Selected batch submitted to Accounts for approval.' : 'Saved. Quantities and balances refreshed.'); setQuantities({});
      await load(); window.dispatchEvent(new Event('o2d-data-updated'));
      if (action === 'request') onSubmitted?.();
    } catch (e) { setError(e.message); }
    finally { running.current = false; setBusy(false); }
  }
  return <section className="my-4 space-y-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
    <div className="flex items-center justify-between"><h2 className="flex items-center gap-2 font-semibold"><Package size={18} /> Order fulfillment</h2><button aria-label="Refresh fulfillment" className={control} onClick={load}><RefreshCw size={16} /></button></div>
    {error && <p role="alert" className="text-sm text-red-600">{error}</p>}{notice && <p role="status" className="text-sm text-emerald-700">{notice}</p>}
    {data && !data.enabled && <p className="text-sm text-amber-700">Fulfillment is in preview. Production activation checks are pending.</p>}
    {data && !data.schema.ready && <p role="alert" className="text-sm text-red-600">Required fulfillment headers are missing or duplicated. Migration review is required.</p>}
    {!orderId && <label className="flex flex-col gap-1 text-xs">Order<select className={control} value={selectedOrder} onChange={e => { setSelectedOrder(e.target.value); setAction(''); setQuantities({}); setFields({ mode: 'Partial', type: 'Immediate Payment' }); }}><option value="">Select an order</option>{data?.orders.filter(v => v.order['Fulfillment Mode'] || ['Available', 'Material Required', 'Order to Company'].includes(v.order['Order Status'])).map(v => <option key={v.order['Order ID']} value={v.order['Order ID']}>{v.order['Order ID']} · {v.order['Customer Name']} · {v.status}</option>)}</select></label>}
    {v && <>
      <div className="grid grid-cols-2 gap-3 text-sm md:grid-cols-3">{Object.entries({ 'Original order': v.financial.originalAmount, Invoiced: v.financial.invoicedAmount, Unbilled: v.financial.unbilledAmount, 'Verified received': v.financial.receivedAmount, 'Invoice outstanding': v.financial.outstandingAmount, 'Unallocated advance': v.financial.advanceAmount }).map(([k, value]) => <div key={k}><div className="text-xs text-slate-500">{k}</div><strong>{formatCurrency(value)}</strong></div>)}</div>
      {v.issues.length > 0 && <div role="alert" className="text-sm text-amber-700">Reconciliation required:<ul className="list-disc pl-5">{v.issues.map(i => <li key={i}>{i}</li>)}</ul></div>}
      <div className="overflow-auto"><table className="w-full whitespace-nowrap text-left text-xs"><thead><tr>{['Order line', 'Part', 'UOM', 'Ordered', 'Reserved', 'Invoiced', 'Pending invoice', 'Eligible invoice', 'Dispatched', 'Pending dispatch', 'Delivered', 'Pending delivery', 'In transit', 'Shortage', 'Status'].map(h => <th className="p-2" key={h}>{h}</th>)}</tr></thead><tbody>{v.items.map(i => <tr className="border-t" key={i.orderItemId}>{[i.orderItemId, i.partNo, i.uom, i.orderedQty, i.reservedQty, i.invoicedQty, i.pendingInvoiceQty, i.eligibleInvoiceQty, i.dispatchedQty, i.pendingDispatchQty, i.deliveredQty, i.pendingDeliveryQty, i.inTransitQty, i.shortQty, i.status].map((x, j) => <td className="p-2" key={j}>{x ?? '—'}</td>)}</tr>)}</tbody></table></div>
      <p className="text-sm">Accounts scope: <strong>{scope?.status || 'Not submitted'}</strong>{scope && <> · {formatCurrency(scope.total)} · {scope.type || scope.mode}</>}</p>
      <form onSubmit={submit} className="space-y-3">
        {!selectedItemIds && <label className="flex flex-col gap-1 text-xs">Next action<select aria-label="Next action" className={control} value={action} onChange={e => { setAction(e.target.value); setQuantities({}); pending.current = null; }}><option value="">Choose an authorized action</option>{Object.entries(labels).filter(([k]) => (hasModuleAccess(user, permissions[k]) || (k === 'payment' && hasModuleAccess(user, 'accounts'))) && (module === 'partialDeliver' ? k === 'request' : (!module || module === permissions[k] || (module === 'accounts' && k === 'payment'))) && (!['reverseDispatch', 'releaseReservation'].includes(k) || user.role === 'Admin')).map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select></label>}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {action === 'request' && <><label className="flex flex-col gap-1 text-xs">Fulfillment mode<select className={control} value={fields.mode} onChange={e => set('mode', e.target.value)}><option>Partial</option><option>Full</option></select></label><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!fields.deliveryTermsConfirmed} onChange={e => set('deliveryTermsConfirmed', e.target.checked)} />Customer terms permit partial delivery</label></>}
          {action === 'approve' && <><label className="flex flex-col gap-1 text-xs">Payment terms<select className={control} value={fields.type} onChange={e => set('type', e.target.value)}>{['Immediate Payment', 'Credit Payment', 'Partial Payment'].map(t => <option key={t}>{t}</option>)}</select></label>{fields.type !== 'Immediate Payment' && input('due', 'Credit due date', 'date')}</>}
          {['payment', 'dispatch', 'cancelInvoice'].includes(action) && choose('invoiceId', 'Invoice', v.invoices, 'Invoice ID', 'Invoice Number')}
          {action === 'payment' && <>{input('amount', 'Payment amount', 'number')}{input('reference', 'Transaction reference')}{input('date', 'Payment date', 'date')}<label className="flex flex-col gap-1 text-xs">Payment mode<select className={control} value={fields.mode} onChange={e => set('mode', e.target.value)}><option value="">Select mode</option>{['Cash', 'Bank Transfer', 'UPI', 'Cheque', 'Other'].map(t => <option key={t}>{t}</option>)}</select></label></>}
          {['verifyPayment', 'cancelPayment'].includes(action) && choose('paymentId', 'Payment', v.payments, 'Payment ID', 'Transaction Reference')}
          {action === 'dispatch' && <>{input('transporter', 'Transporter')}{input('vehicle', 'Vehicle number')}{input('lr', 'LR number')}{input('address', 'Dispatch address')}</>}
          {['receipt', 'reverseDispatch'].includes(action) && choose('dispatchId', 'Dispatch', v.dispatches, 'Dispatch ID', 'Dispatch Number')}
          {action === 'receipt' && <>{input('receivedBy', 'Received by')}{input('contact', 'Receiver contact')}{input('podNumber', 'POD number')}{input('podFile', 'POD file URL')}</>}
          {['verifyReceipt', 'cancelReceipt'].includes(action) && choose('deliveryId', 'Delivery', v.deliveries, 'Delivery ID', 'POD Number')}
          {['hold', 'cancelInvoice', 'cancelPayment', 'cancelReceipt', 'reverseDispatch', 'cancelOrder', 'releaseReservation'].includes(action) && input('reason', 'Reason')}
        </div>
        {selectable.length > 0 && <div className="space-y-2">{selectable.map(i => <div key={i.id} className="flex flex-wrap items-center gap-3 text-sm"><label className="flex items-center gap-2">{i.part} · {i.id} · eligible {i.max} {i.uom}<input aria-label={`Selected quantity ${i.id}`} className={`${control} w-28`} type="number" min="0" max={i.max} step="any" value={quantities[i.id] || ''} onChange={e => { setQuantities(q => ({ ...q, [i.id]: e.target.value })); pending.current = null; }} /></label>{action === 'dispatch' && <select aria-label={`Location ${i.id}`} className={control} value={locations[i.id] || 'A RAIPUR'} onChange={e => { setLocations(l => ({ ...l, [i.id]: e.target.value })); pending.current = null; }}>{['A RAIPUR', 'B RAIGARH', 'C AMBIKAPUR', 'D SATNA'].map(l => <option key={l}>{l}</option>)}</select>}</div>)}</div>}
        {action && <button className={button} disabled={busy || !data.enabled || !data.schema.ready || v.issues.length > 0 || (selectedItemIds && !hasModuleAccess(user, 'order'))}>{busy ? <Loader2 size={16} className="animate-spin" /> : labels[action]}</button>}
      </form>
      <details><summary className="cursor-pointer text-sm font-semibold">Invoice, payment, dispatch, delivery and material request history</summary><div className="space-y-3 pt-3">{[['Invoices', v.invoices, ['Invoice Number', 'Total Invoice Amount', 'Invoice Status']], ['Payments', v.payments, ['Transaction Reference', 'Payment Amount', 'Payment Status']], ['Dispatches', v.dispatches, ['Dispatch ID', 'Dispatch Date', 'Dispatch Status']], ['Deliveries', v.deliveries, ['Delivery ID', 'POD Number', 'Delivery Status']], ['Material requests', v.materialRequests, ['Material Request ID', 'Short Qty', 'Status']]].map(([title, rows, keys]) => <div key={title}><h3 className="text-sm font-semibold">{title}</h3>{rows.map((r, i) => <p className="break-all text-xs" key={i}>{keys.map(k => `${k}: ${r[k] || '—'}`).join(' · ')}</p>)}</div>)}</div></details>
    </>}
  </section>;
}
