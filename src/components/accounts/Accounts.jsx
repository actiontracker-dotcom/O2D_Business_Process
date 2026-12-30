'use client';
import { useState, useEffect } from 'react';
import { Building2, FileText, Calendar, Layers, CreditCard, User, ExternalLink, Eye, ChevronRight, DollarSign, CheckCircle2, Clock, AlertCircle, PauseCircle, RefreshCw, Filter, Search } from 'lucide-react';
import KpiCard from '@/components/dashboard/KpiCard';
import { cn } from '@/lib/utils/cn';

const types = ['Immediate Payment', 'Credit Payment', 'Partial Payment'];
const money = (n) =>
  n == null
    ? 'Unavailable'
    : Number(n).toLocaleString('en-IN', { style: 'currency', currency: 'INR' });

const panel =
  'min-w-0 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3';
const control =
  'rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent px-3 py-2 text-xs min-w-0';
const button =
  'inline-flex rounded-lg bg-blue-600 hover:bg-blue-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50';

function Grid({ values }) {
  return (
    <dl className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
      {Object.entries(values).map(([k, v]) => (
        <div key={k} className="break-words">
          <dt className="text-slate-500">{k}</dt>
          <dd className="font-semibold mt-1">{v || v === 0 ? v : '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

function Table({ cols, rows }) {
  return (
    <div className="overflow-auto">
      <table className="w-full whitespace-nowrap text-left text-xs">
        <thead className="bg-slate-50 dark:bg-slate-800">
          <tr>
            {cols.map((k) => (
              <th key={k} className="p-3">
                {k}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((cells, i) => (
            <tr className="border-t dark:border-slate-800" key={i}>
              {cells.map((v, j) => (
                <td className="p-3" key={j}>
                  {v ?? '—'}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <p className="p-4">No matching records</p>}
    </div>
  );
}

export default function Accounts({
  receivables = false,
  queue = false,
  invoiceOrder,
  onDispatched,
}) {
  const [id, setId] = useState(invoiceOrder || ''),
    [data, setData] = useState(),
    [error, setError] = useState(''),
    [successMsg, setSuccessMsg] = useState(null),
    [busy, setBusy] = useState(false),
    [version, reload] = useState(0);

  const [q, filter] = useState({}),
    [form, set] = useState({});

  useEffect(() => {
    let active = true;
    setError('');
    fetch('/api/accounts?id=' + encodeURIComponent(id), { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        if (!active) return;
        if (d.error) throw Error(d.error);
        const a = d.rows[0]?.account;
        const row = d.rows[0];
        set((prev) => ({
          type: prev.type || a?.type || types[0],
          due: prev.due || a?.due || '',
          remarks: prev.remarks || a?.remarks || '',
          mode: prev.mode || 'Bank Transfer',
          date: prev.date || new Date().toISOString().slice(0, 10),
          amount: prev.amount !== undefined ? prev.amount : row ? (row.balance || 0).toString() : '',
          reference: prev.reference || '',
        }));
        setData(d);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });

    return () => {
      active = false;
    };
  }, [id, version]);

  async function run(action, paymentId, payloadOverride) {
    setBusy(true);
    setError('');
    try {
      const payload = payloadOverride || { ...form, orderId: id, action, paymentId };
      if (data?.rows[0]?.scoped) {
        payload.operationId = crypto.randomUUID();
        if (action === 'record') payload.invoiceId = data.rows[0].account.invoiceId || '';
      }
      const res = await fetch(
        action === 'invoice' ? '/api/invoices' : '/api/accounts',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      );
      const j = await res.json();
      if (!res.ok) throw Error(j.error);
      if (action === 'invoice') {
        window.location.assign('/invoices/' + j.invoiceId);
      } else if (action === 'approve') {
        setSuccessMsg({
          text: `Order ${id} approved successfully and moved to Invoice Queue!`,
          orderId: id,
        });
        reload((x) => x + 1);
      } else if (action === 'hold') {
        setSuccessMsg({ text: `Order ${id} has been placed on hold.`, orderId: id });
        reload((x) => x + 1);
      } else if (action === 'resume') {
        setSuccessMsg({ text: `Verification reopened for Order ${id}.`, orderId: id });
        reload((x) => x + 1);
      } else {
        reload((x) => x + 1);
        if (action === 'dispatch') await onDispatched?.();
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const selectOrder = (newId) => {
    setData(null);
    setSuccessMsg(null);
    setError('');
    set({});
    setId(newId);
  };

  const act = (key, label, pid, className = button) => (
    <button className={className} disabled={busy} onClick={() => run(key, pid)}>
      {busy ? 'Processing...' : label}
    </button>
  );

  const back = !invoiceOrder && id && (
    <button className={control} onClick={() => selectOrder('')}>
      ← Back to list
    </button>
  );

  const warning = error && (
    <div role="alert" className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700 dark:bg-red-950/40 dark:border-red-800 dark:text-red-300">
      <strong className="font-semibold">Action Failed: </strong>
      {error}{' '}
      <button className="underline font-semibold ml-2" onClick={() => reload((v) => v + 1)}>
        Refresh
      </button>
    </div>
  );

  const successBanner = successMsg && (
    <div className="p-4 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:border-emerald-800 dark:text-emerald-200 space-y-3 text-xs">
      <div className="flex items-center gap-2 font-semibold text-sm">
        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-600 text-white text-xs">✓</span>
        <span>{successMsg.text}</span>
      </div>
      <div className="flex flex-wrap gap-2 pt-1">
        <button
          onClick={() => selectOrder('')}
          className="px-3 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg font-semibold"
        >
          ← Return to Accounts List
        </button>
        <a
          href="/invoices"
          className="px-3 py-2 bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-200 rounded-lg font-semibold hover:bg-emerald-100 dark:hover:bg-slate-800"
        >
          Go to Invoice Queue →
        </a>
      </div>
    </div>
  );

  if (!data)
    return (
      <div className="text-xs space-y-2">
        {back}
        {warning || 'Loading Accounts…'}
      </div>
    );

  const { rows, invoice, finance } = data;

  if (!id) {
    const scope = rows.filter(
      (r) =>
        r.stage !== 'Cancelled' &&
        (!queue || (r.stage === 'Invoice' && !r.account.invoiceId)) &&
        (!receivables || (r.account.invoiceId && r.balance > 0)),
    );

    const bind = (k) => ({
      className: control,
      value: q[k] || '',
      onChange: (e) => filter({ ...q, [k]: e.target.value }),
    });

    const list = scope.filter((r) => {
      const d = new Date(r.order['Order Date']);
      return (
        (!q.status || q.status === r.account.status) &&
        (!q.type || q.type === r.account.type) &&
        (!q.from || d >= new Date(q.from)) &&
        (!q.to || d <= new Date(q.to + 'T23:59:59')) &&
        (!q.late || r.overdue) &&
        [
          r.id,
          r.customer,
          r.order['Customer Name'],
          r.order['Quotation No'],
          r.order['Sales Person'],
          r.account.invoiceId,
        ]
          .join(' ')
          .toLowerCase()
          .includes((q.search || '').toLowerCase())
      );
    });

    const states = ['Pending Verification', 'Approved', 'On Hold', 'Rejected'];
    const totals = new Map();
    for (const r of list)
      totals.set(
        r.customerKey || r.id,
        (totals.get(r.customerKey || r.id) || 0) + r.balance,
      );

    return (
      <div className="space-y-4 text-xs">
        {warning}
        {successBanner}

        {/* KPI Summary Cards */}
        {!receivables && !queue && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            <KpiCard label="All Orders" value={scope.length} icon={FileText} color="blue" />
            <KpiCard label="Pending Verification" value={scope.filter(r => r.account.status === 'Pending Verification').length} icon={Clock} color="amber" />
            <KpiCard label="Approved" value={scope.filter(r => r.account.status === 'Approved').length} icon={CheckCircle2} color="emerald" />
            <KpiCard label="On Hold" value={scope.filter(r => r.account.status === 'On Hold').length} icon={PauseCircle} color="slate" />
            <KpiCard label="Outstanding" value={money(list.filter(r => r.committed).reduce((s, r) => s + r.balance, 0))} icon={DollarSign} color="emerald" />
          </div>
        )}

        {receivables && (
          <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <KpiCard label="Total Receivables" value={money(scope.reduce((s, r) => s + (r.total || 0), 0))} icon={FileText} color="blue" />
            <KpiCard label="Amount Received" value={money(scope.reduce((s, r) => s + (r.paid || 0), 0))} icon={CheckCircle2} color="emerald" />
            <KpiCard label="Outstanding" value={money(scope.reduce((s, r) => s + (r.balance || 0), 0))} icon={Clock} color="amber" />
            <KpiCard label="Overdue" value={money(scope.filter(r => r.overdue).reduce((s, r) => s + (r.balance || 0), 0))} icon={AlertCircle} color="rose" />
          </div>
        )}

        <section className={panel + ' text-xs'}>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2">
            <h2 className="font-bold text-sm text-slate-900 dark:text-slate-100">
              {queue
                ? 'Approved orders awaiting invoice'
                : receivables
                  ? 'Outstanding invoices'
                  : 'Accounts Management'}
            </h2>
            {!queue && receivables && (
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Outstanding: <span className="text-blue-600 dark:text-blue-400">{money(list.filter((r) => r.committed).reduce((s, r) => s + r.balance, 0))}</span>
              </div>
            )}
          </div>

          {!queue && (
            <div className="flex flex-wrap gap-2 pt-1">
              {['All', ...states].map((k) => (
                <button
                  key={k}
                  onClick={() => filter({ ...q, status: k === 'All' ? '' : k })}
                  className={(q.status || 'All') === k ? button : control}
                >
                  {k} ·{' '}
                  {
                    scope.filter((r) => k === 'All' || r.account.status === k)
                      .length
                  }
                </button>
              ))}
            </div>
          )}

          <div className="flex flex-wrap gap-2 items-center pt-2">
            <div className="relative flex-1 min-w-[240px]">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input {...bind('search')} placeholder={receivables ? "Search by order, invoice or customer..." : "Search orders, customer, quotation, or sales person..."} className={control + ' w-full pl-9'} />
            </div>
            <select {...bind('type')} className={control}>
              <option value="">All Payment Types</option>
              {types.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
            <label className="flex items-center gap-1 text-slate-600 dark:text-slate-300">
              From <input type="date" {...bind('from')} className={control} />
            </label>
            <label className="flex items-center gap-1 text-slate-600 dark:text-slate-300">
              To <input type="date" {...bind('to')} className={control} />
            </label>
            {receivables && (
              <label className="flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={!!q.late}
                  onChange={(e) => filter({ ...q, late: e.target.checked })}
                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />{' '}
                Overdue only
              </label>
            )}
            <button className={control + ' inline-flex items-center gap-1.5 bg-white hover:bg-slate-50 font-semibold shadow-xs'} onClick={() => reload((v) => v + 1)}>
              <RefreshCw size={13} /> Refresh
            </button>
          </div>

          {/* Rectangular Record Cards List */}
          <div className="space-y-3 pt-2">
            {list.map((r) => {
              const isOverdue = r.overdue;
              const paymentStatus = r.paymentStatus || (r.balance === 0 ? 'Paid' : r.paid > 0 ? 'Partially Paid' : 'Pending');
              const statusColor = receivables ?
                (r.balance === 0 ? 'border-l-4 border-l-emerald-500' : isOverdue ? 'border-l-4 border-l-rose-500' : 'border-l-4 border-l-amber-500') :
                '';

              return (
                <div key={r.id} className={cn("rounded-xl border border-slate-200 bg-white p-4 shadow-xs hover:shadow-md transition-all duration-150 space-y-3 dark:border-slate-800 dark:bg-slate-900", statusColor)}>
                  {/* Row 1 */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-slate-800 dark:text-blue-400">
                        <Building2 size={20} />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-slate-900 dark:text-slate-100 text-sm truncate">{r.order['Customer Name'] || r.customer || '—'}</span>
                          <button
                            onClick={() => selectOrder(r.id)}
                            className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-blue-600 hover:text-blue-700 dark:text-blue-400 underline cursor-pointer"
                          >
                            {r.id} <ExternalLink size={12} />
                          </button>
                          {receivables && r.account.invoiceId && (
                            <span className="font-mono text-xs text-slate-500">| {r.account.invoiceId}</span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 mt-1 flex-wrap">
                          <span className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset',
                            r.account.status === 'Approved' ? 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:ring-emerald-800' :
                            r.account.status === 'On Hold' ? 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:ring-amber-800' :
                            'bg-blue-50 text-blue-700 ring-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:ring-blue-800'
                          )}>
                            {r.stale ? 'Review required' : r.account.status}
                          </span>
                          {isOverdue && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-200 px-2.5 py-0.5 text-[11px] font-semibold dark:bg-rose-950/60 dark:text-rose-300 dark:ring-rose-800">
                              Overdue {r.account.due ? `(${r.account.due})` : ''}
                            </span>
                          )}
                          {receivables && (
                            <span className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset',
                              paymentStatus === 'Paid' ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' :
                              paymentStatus === 'Partially Paid' ? 'bg-amber-50 text-amber-700 ring-amber-200' :
                              'bg-slate-100 text-slate-700 ring-slate-200'
                            )}>
                              {paymentStatus}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
                      <div className="text-left sm:text-right">
                        <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{receivables ? 'Outstanding Amount' : 'Order Value'}</p>
                        <p className="text-sm font-bold text-slate-900 dark:text-slate-100">{money(receivables ? r.balance : r.total)}</p>
                      </div>
                      <button
                        onClick={() => selectOrder(r.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition-colors cursor-pointer"
                      >
                        <Eye size={14} /> View Details <ChevronRight size={14} />
                      </button>
                    </div>
                  </div>

                  {/* Row 2: Details grid */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3 pt-1 text-xs text-slate-600 dark:text-slate-300">
                    <div className="flex items-center gap-2">
                      <Calendar size={14} className="text-slate-400 shrink-0" />
                      <div>
                        <p className="text-[10px] text-slate-400 uppercase tracking-wide">Order Date</p>
                        <p className="font-medium text-slate-800 dark:text-slate-200">{r.order['Order Date'] || '—'}</p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <Layers size={14} className="text-slate-400 shrink-0" />
                      <div>
                        <p className="text-[10px] text-slate-400 uppercase tracking-wide">Division</p>
                        <p className="font-medium text-slate-800 dark:text-slate-200">{r.order['Division'] || '—'}</p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <FileText size={14} className="text-slate-400 shrink-0" />
                      <div>
                        <p className="text-[10px] text-slate-400 uppercase tracking-wide">Quotation No</p>
                        <p className="font-medium text-slate-800 dark:text-slate-200 truncate">{r.order['Quotation No'] || '—'}</p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <CreditCard size={14} className="text-slate-400 shrink-0" />
                      <div>
                        <p className="text-[10px] text-slate-400 uppercase tracking-wide">Payment Terms</p>
                        <p className="font-medium text-slate-800 dark:text-slate-200">{r.account.type || r.order['Payment Terms'] || '—'}</p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 col-span-2 sm:col-span-1">
                      <User size={14} className="text-slate-400 shrink-0" />
                      <div>
                        <p className="text-[10px] text-slate-400 uppercase tracking-wide">Sales Person</p>
                        <p className="font-medium text-slate-800 dark:text-slate-200 truncate">{r.order['Sales Person'] || '—'}</p>
                      </div>
                    </div>
                  </div>

                  {/* Additional metadata info */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500">
                    <div className="flex items-center gap-4 flex-wrap">
                      <span>Received: <strong className="text-slate-800 dark:text-slate-200">{money(r.paid)}</strong></span>
                      <span>Balance: <strong className="text-slate-800 dark:text-slate-200">{money(r.balance)}</strong></span>
                      <span>Due: <strong className={cn(isOverdue ? 'text-rose-600 font-bold' : 'text-slate-800 dark:text-slate-200')}>{r.account.due || '—'}</strong></span>
                      {r.account.invoiceId && <span>Invoice: <strong className="text-blue-600 dark:text-blue-400 font-mono">{r.account.invoiceId}</strong></span>}
                    </div>
                    {receivables && (
                      <div>
                        Customer Balance: <strong className="text-slate-900 dark:text-slate-100">{money(totals.get(r.customerKey || r.id))}</strong>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            {!list.length && (
              <div className="p-8 text-center text-slate-500">
                No matching records found.
              </div>
            )}
          </div>
        </section>
      </div>
    );
  }

  const r = rows[0];
  if (!r) return <div className="text-xs space-y-2">{back} Order unavailable</div>;

  const { order: o, account: a, history, lines } = r;
  const review = r.stage === 'Accounts' && a.status === 'Pending Verification';

  const bind = (k) => ({
    className: control,
    value: form[k] ?? '',
    onChange: (e) => set({ ...form, [k]: e.target.value }),
  });

  const summary = (
    <Grid
      values={{
        Accounts: a.status,
        'Payment type': a.type,
        'Payment status': r.paymentStatus,
        Received: money(r.paid),
        Outstanding: money(r.balance),
        'Approved by': a.approvedBy,
        'Approved at': a.approvedAt,
        'Due date': a.due,
      }}
    />
  );

  const dispatch =
    invoice &&
    r.stage === 'Invoice' &&
    a.invoiceId &&
    act('dispatch', 'Send to Dispatch');

  if (invoiceOrder)
    return (
      <div className={panel + ' text-xs'}>
        {summary}
        {dispatch}
        {warning}
      </div>
    );

  const handleApprove = () => {
    setError('');
    const selectedType = form.type || types[0];
    const hasRef = !!(form.reference && form.reference.trim());
    const amt = Number(form.amount || 0);

    if (selectedType === 'Immediate Payment') {
      const effectiveAmt = form.amount !== '' && form.amount != null ? amt : r.balance;
      if (r.balance > 0 && !hasRef) {
        setError('Transaction Reference is required for payment verification.');
        return;
      }
      if (effectiveAmt > r.balance) {
        setError(`Received amount (${money(effectiveAmt)}) cannot exceed remaining outstanding (${money(r.balance)}).`);
        return;
      }
      if (r.paid === 0 && effectiveAmt < r.total) {
        setError('Immediate Payment requires full payment of order amount. For partial payment, select "Partial Payment".');
        return;
      }
    } else if (selectedType === 'Partial Payment') {
      if (amt <= 0 && r.paid <= 0) {
        setError('Partial Payment requires an upfront payment amount.');
        return;
      }
      if (r.paid <= 0 && amt >= r.total) {
        setError('For full payment of order amount, select "Immediate Payment".');
        return;
      }
      if (amt > 0 && r.paid <= 0 && !hasRef) {
        setError('Transaction Reference is required for the upfront payment.');
        return;
      }
      if (r.scoped) {
        const refAlreadyVerified =
          hasRef &&
          history.some(
            (p) =>
              /^(verified|cleared|paid|fully paid)$/i.test(p['Payment Status']) &&
              String(p['Transaction Reference'] || '').trim().toLowerCase() ===
                form.reference.trim().toLowerCase(),
          );
        const expectedPaid = r.paid + (hasRef && !refAlreadyVerified ? amt : 0);
        if (expectedPaid >= r.total) {
          setError('For full payment of order amount, select "Immediate Payment".');
          return;
        }
        if (r.total - expectedPaid > 0 && !form.due) {
          setError('Balance Due Date is required for Partial Payment.');
          return;
        }
      }
    } else if (selectedType === 'Credit Payment') {
      if (r.scoped && r.balance > 0 && !form.due) {
        setError('Payment Due Date is required for Credit Payment.');
        return;
      }
    }

    run('approve');
  };

  const handleHold = () => {
    setError('');
    if (!form.remarks || !form.remarks.trim()) {
      setError('Accounts Remarks / Reason is required when placing an order on hold.');
      return;
    }
    run('hold');
  };
  const handleReject = () => {
    if (!form.remarks?.trim()) { setError('Accounts Remarks / Reason is required for rejection.'); return; }
    run('reject');
  };

  const remainingBalanceAfterUpfront = Math.max(
    0,
    r.balance - (Number(form.amount) || 0)
  );

  return (
    <div className="space-y-4 text-xs">
      {back}
      {successBanner}
      {warning}

      <section className={panel}>
        <div className="flex flex-wrap justify-between items-center gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <span>Order Details: {id}</span>
              <span className="text-slate-500 font-normal">· {o['Customer Name']}</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Current Stage: <span className="text-blue-600 dark:text-blue-400 font-bold">{r.stage}</span>
            </p>
          </div>
          <span className={`px-3 py-1 rounded-full text-xs font-semibold ${
            a.status === 'Approved' ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300' :
            a.status === 'On Hold' ? 'bg-amber-50 text-amber-700 ring-1 ring-amber-200 dark:bg-amber-950/60 dark:text-amber-300' :
            'bg-blue-50 text-blue-700 ring-1 ring-blue-200 dark:bg-blue-950/60 dark:text-blue-300'
          }`}>
            Accounts: {a.status}
          </span>
        </div>

        <div className="pt-1">
          <h3 className="font-semibold text-slate-800 dark:text-slate-200 mb-2">Customer & Order Information</h3>
          <Grid
            values={{
              Customer: r.customerKey,
              Contact: r.contact,
              ...Object.fromEntries(
                [
                  'Division',
                  'Order Date',
                  'Quotation No',
                  'Sales Person',
                  'Payment Terms',
                  'Terms Of Delivery',
                  'Order Remark',
                ].map((k) => [k, o[k]]),
              ),
            }}
          />
        </div>

        <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
          <h3 className="font-semibold text-slate-800 dark:text-slate-200 mb-2">Order Line Items</h3>
          <Table
            cols={[
              'Item',
              'Part',
              'Ordered',
              'Reserved',
              'Rate',
              'GST',
              'Total',
              'Availability',
            ]}
            rows={lines.map((i) => [
              i.Description,
              i['Part No'],
              i['Ordered Qty'],
              i['Reserved Qty'],
              money(i['Unit Price']),
              money(i['GST Amount']),
              money(i['Total Amount']),
              i['Item Status'],
            ])}
          />
        </div>
      </section>

      <section className={panel}>
        <h2 className="font-bold text-sm text-slate-900 dark:text-slate-100 border-b border-slate-100 dark:border-slate-800 pb-2">Financial Summary</h2>
        <div className="space-y-3">
          {summary}
          <Grid
            values={{
              'Order Value (Total)': money(r.total),
              Previous: money(r.previous),
              Overdue: money(r.overdueAmount),
              Projected: money((r.previous || 0) + r.balance),
              Remarks: a.remarks,
              'Hold reason': a.hold,
            }}
          />
        </div>

        {r.stale && (
          <p className="p-3 rounded-lg bg-amber-50 text-amber-800 font-semibold border border-amber-200 dark:bg-amber-950/60 dark:text-amber-200">
            ⚠ Order items or quotation amounts changed. Reopen verification before invoicing.
          </p>
        )}
        <div className="flex flex-wrap gap-2 pt-2">
          {queue &&
            invoice &&
            r.stage === 'Invoice' &&
            !a.invoiceId &&
            !r.stale &&
            act('invoice', 'Create Invoice')}
          {dispatch}
          {invoice && a.invoiceId && (
            <a
              className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 underline font-semibold py-1.5"
              href={'/invoices/' + a.invoiceId}
            >
              View invoice →
            </a>
          )}
        </div>
      </section>

      {/* Main Accounts Verification Form */}
      {finance && review && (
        <section className={panel + ' border-2 border-blue-100 dark:border-blue-900'}>
          <h2 className="font-semibold text-sm text-slate-800 dark:text-slate-100">
            Accounts Verification & Approval
          </h2>

          <div className="space-y-4 pt-1">
            {/* Payment Type Selection */}
            <div>
              <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">
                Payment Terms Type:
              </label>
              <div className="flex flex-wrap gap-2">
                {types.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => {
                      set((prev) => ({
                        ...prev,
                        type: t,
                        amount: t === 'Immediate Payment' ? r.balance.toString() : t === 'Partial Payment' ? Math.round(r.balance / 2).toString() : '',
                      }));
                    }}
                    className={`px-3 py-2 rounded-lg text-xs font-semibold transition-colors ${
                      form.type === t
                        ? 'bg-blue-600 text-white shadow-sm'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>

            {/* Dynamic Fields per Payment Type */}
            {form.type === 'Immediate Payment' && (
              <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/50 space-y-3">
                <h3 className="font-semibold text-slate-700 dark:text-slate-300">
                  Immediate Payment Handoff (Full Advance Payment)
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
                  <label className="block">
                    Payment Mode <span className="text-red-500">*</span>
                    <select {...bind('mode')} className={control + ' w-full mt-1'}>
                      {['Bank Transfer', 'Cash', 'UPI', 'Cheque', 'Other'].map((m) => (
                        <option key={m}>{m}</option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    Payment Date <span className="text-red-500">*</span>
                    <input type="date" {...bind('date')} className={control + ' w-full mt-1'} />
                  </label>
                  <label className="block">
                    Received Amount <span className="text-red-500">*</span>
                    <input
                      type="number"
                      placeholder="Received Amount"
                      {...bind('amount')}
                      className={control + ' w-full mt-1'}
                    />
                  </label>
                  <label className="block">
                    Transaction Reference / UTR <span className="text-red-500">*</span>
                    <input
                      placeholder="e.g. UTR12345678"
                      {...bind('reference')}
                      className={control + ' w-full mt-1'}
                    />
                  </label>
                </div>
              </div>
            )}

            {form.type === 'Credit Payment' && (
              <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/50 space-y-3">
                <h3 className="font-semibold text-slate-700 dark:text-slate-300">
                  Credit Terms Approval
                </h3>
                <div className="grid grid-cols-2 md:grid-cols-3 gap-3 bg-white dark:bg-slate-900 p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                  <div>
                    <span className="text-slate-500 block">Current Order Amount:</span>
                    <strong className="text-slate-800 dark:text-slate-200">{money(r.total)}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Previous Outstanding:</span>
                    <strong className="text-slate-800 dark:text-slate-200">{money(r.previous)}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Projected Outstanding:</span>
                    <strong className="text-blue-600 dark:text-blue-400 font-bold">{money((r.previous || 0) + r.total)}</strong>
                  </div>
                </div>
                <div>
                  <label className="block max-w-xs">
                    Payment Due Date {r.scoped && <span className="text-red-500">*</span>}
                    <input type="date" {...bind('due')} className={control + ' w-full mt-1'} />
                  </label>
                </div>
              </div>
            )}

            {form.type === 'Partial Payment' && (
              <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/50 space-y-3">
                <h3 className="font-semibold text-slate-700 dark:text-slate-300">
                  Partial Upfront + Credit Terms
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
                  <label className="block">
                    Payment Mode <span className="text-red-500">*</span>
                    <select {...bind('mode')} className={control + ' w-full mt-1'}>
                      {['Bank Transfer', 'Cash', 'UPI', 'Cheque', 'Other'].map((m) => (
                        <option key={m}>{m}</option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    Payment Date <span className="text-red-500">*</span>
                    <input type="date" {...bind('date')} className={control + ' w-full mt-1'} />
                  </label>
                  <label className="block">
                    Upfront Received Amount <span className="text-red-500">*</span>
                    <input
                      type="number"
                      placeholder="Upfront Amount"
                      {...bind('amount')}
                      className={control + ' w-full mt-1'}
                    />
                  </label>
                  <label className="block">
                    Transaction Reference <span className="text-red-500">*</span>
                    <input
                      placeholder="e.g. UTR12345678"
                      {...bind('reference')}
                      className={control + ' w-full mt-1'}
                    />
                  </label>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 bg-white dark:bg-slate-900 p-3 rounded-lg border border-slate-200 dark:border-slate-800 items-center">
                  <div>
                    <span className="text-slate-500 block">Remaining Credit Balance:</span>
                    <strong className="text-slate-800 dark:text-slate-200">{money(remainingBalanceAfterUpfront)}</strong>
                  </div>
                  <label className="block">
                    Balance Due Date {r.scoped && <span className="text-red-500">*</span>}
                    <input type="date" {...bind('due')} className={control + ' w-full mt-1'} />
                  </label>
                </div>
              </div>
            )}

            {/* Remarks Input */}
            <label className="block">
              Accounts Remarks / Reason
              <input
                placeholder="Enter remarks or approval notes"
                {...bind('remarks')}
                className={control + ' w-full mt-1'}
              />
            </label>

            {/* Primary Action Buttons */}
            <div className="flex flex-wrap gap-3 pt-2">
              <button
                type="button"
                className="inline-flex rounded-lg bg-emerald-600 hover:bg-emerald-700 px-4 py-2.5 text-xs font-bold text-white disabled:opacity-50 shadow-sm transition-colors items-center gap-1.5"
                disabled={busy}
                onClick={handleApprove}
              >
                {busy ? 'Processing...' : '✓ Verify & Send to Invoice'}
              </button>
              <button
                type="button"
                className="inline-flex rounded-lg bg-amber-600 hover:bg-amber-700 px-3 py-2.5 text-xs font-semibold text-white disabled:opacity-50 transition-colors"
                disabled={busy}
                onClick={handleHold}
              >
                Place on Hold
              </button>
              {r.scoped && <button type="button" className="rounded-lg bg-rose-700 px-3 py-2.5 text-xs font-semibold text-white disabled:opacity-50" disabled={busy} onClick={handleReject}>Reject batch</button>}
            </div>
          </div>
        </section>
      )}

      {/* On Hold or Reopen View */}
      {finance && a.status === 'On Hold' && (
        <section className={panel + ' border border-amber-200 bg-amber-50/40 dark:bg-amber-950/20'}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-semibold text-amber-800 dark:text-amber-200 text-xs">
                Order is currently On Hold
              </h3>
              <p className="text-slate-600 dark:text-slate-400 text-xs mt-0.5">
                Reason: {a.hold || 'No reason provided'}
              </p>
            </div>
            {act('resume', 'Reopen Verification', null, 'inline-flex rounded-lg bg-blue-600 hover:bg-blue-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50')}
          </div>
        </section>
      )}

      {/* Payment History & Additional Receipts */}
      {finance && (
        <section className={panel}>
          <h2 className="font-semibold text-sm">Payment History</h2>
          <Table
            cols={[
              'Date',
              'Amount',
              'Mode',
              'Reference',
              'Status',
              'Verified by',
              'Verified at',
              'Actions',
            ]}
            rows={history.map((p) => [
              p['Payment Date'],
              money(p['Payment Amount']),
              p['Payment Mode'],
              p['Transaction Reference'],
              p['Payment Status'],
              p['Verified By'],
              p['Verification Date'],
              (review || a.invoiceId) && p['Payment Status'] !== 'Reversed' ? (
                <div className="flex gap-2">
                  {p['Payment Status'] === 'Pending' &&
                    act('verify', 'Verify', p['Payment ID'])}
                  <button
                    disabled={busy}
                    className={control}
                    onClick={() => {
                      if (
                        form.remarks &&
                        confirm(
                          'Reverse this payment with the current remarks?',
                        )
                      )
                        run('reverse', p['Payment ID']);
                      else if (!form.remarks)
                        setError('Enter a reversal reason in remarks');
                    }}
                  >
                    Reverse
                  </button>
                </div>
              ) : null,
            ])}
          />

          <details>
            <summary className="cursor-pointer text-slate-500 font-semibold py-1">
              Previous orders and payments history
            </summary>
            <div className="mt-2 space-y-1 text-slate-600 dark:text-slate-400">
              {r.previousOrders.length
                ? r.previousOrders.map((p) => (
                    <p key={p.id}>
                      {p.id} · Invoices: {p.invoices.join(', ') || 'None'} · Balance:{' '}
                      {money(p.balance)} ·{' '}
                      {p.history
                        .map((h) =>
                          [
                            h['Payment Date'],
                            money(h['Payment Amount']),
                            h['Payment Status'],
                          ].join(' '),
                        )
                        .join(' / ')}
                    </p>
                  ))
                : 'No prior order records found for this customer.'}
            </div>
          </details>

          {/* Standalone payment entry for already-invoiced/outstanding collections */}
          {(r.scoped || !review) && r.balance > 0 && (
            <div className="pt-3 border-t dark:border-slate-800 space-y-2">
              <h3 className="font-semibold text-slate-700 dark:text-slate-300">
                Record Additional Receipt / Collection
              </h3>
              <div className="flex flex-wrap gap-2 items-end">
                <label>
                  Mode{' '}
                  <select {...bind('mode')}>
                    {['Cash', 'Bank Transfer', 'UPI', 'Cheque', 'Other'].map(
                      (t) => (
                        <option key={t}>{t}</option>
                      ),
                    )}
                  </select>
                </label>
                <label>
                  Date <input type="date" {...bind('date')} />
                </label>
                <input
                  placeholder="Received amount"
                  type="number"
                  {...bind('amount')}
                />
                <input
                  placeholder="Transaction reference"
                  {...bind('reference')}
                />
                {act('record', 'Record payment')}
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
