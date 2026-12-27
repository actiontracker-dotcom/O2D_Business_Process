'use client';
import { useState, useEffect } from 'react';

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

  const [activeTab, setActiveTab] = useState(
    receivables ? 'receivables' : queue ? 'queue' : 'accounts'
  );

  const [q, filter] = useState({}),
    [form, set] = useState({});

  // Credit Management State
  const [creditCustomers, setCreditCustomers] = useState([]);
  const [creditLoading, setCreditLoading] = useState(false);
  const [creditSearch, setCreditSearch] = useState('');
  const [editingCustomer, setEditingCustomer] = useState(null);
  const [creditForm, setCreditForm] = useState({
    customerId: '',
    customerName: '',
    creditAllowed: 'Yes',
    creditLimit: '500000',
    creditDays: '30',
    creditPolicyStatus: 'Active',
    creditRemarks: '',
  });

  useEffect(() => {
    let active = true;
    setData(null);
    setError('');
    setSuccessMsg(null);
    fetch('/api/accounts?id=' + encodeURIComponent(id), { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        if (!active) return;
        if (d.error) throw Error(d.error);
        const a = d.rows[0]?.account;
        const row = d.rows[0];
        set({
          type: a?.type || types[0],
          due: a?.due || '',
          remarks: a?.remarks || '',
          mode: 'Bank Transfer',
          date: new Date().toISOString().slice(0, 10),
          amount: row ? (row.balance || 0).toString() : '',
          reference: '',
        });
        setData(d);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [id, version]);

  const fetchCreditPolicies = async () => {
    setCreditLoading(true);
    try {
      const res = await fetch('/api/accounts/credit-policy', { cache: 'no-store' });
      const d = await res.json();
      if (d.error) throw Error(d.error);
      setCreditCustomers(d.customers || []);
    } catch (e) {
      setError(e.message);
    } finally {
      setCreditLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'credit') {
      fetchCreditPolicies();
    }
  }, [activeTab, version]);

  async function run(action, paymentId, payloadOverride) {
    setBusy(true);
    setError('');
    try {
      const payload = payloadOverride || { ...form, orderId: id, action, paymentId };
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

  const handleSaveCreditPolicy = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/accounts/credit-policy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(creditForm),
      });
      const j = await res.json();
      if (!res.ok) throw Error(j.error);
      setSuccessMsg({ text: j.message || 'Credit policy saved successfully!' });
      setEditingCustomer(null);
      fetchCreditPolicies();
      reload((v) => v + 1);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const openCreditModal = (cid, cname) => {
    const existing = creditCustomers.find((c) => c.customerId === cid);
    setCreditForm({
      customerId: cid || '',
      customerName: cname || existing?.customerName || cid || '',
      creditAllowed: existing?.creditAllowed === 'Yes' ? 'Yes' : 'No',
      creditLimit: existing?.creditLimit ? existing.creditLimit.toString() : '500000',
      creditDays: existing?.creditDays ? existing.creditDays.toString() : '30',
      creditPolicyStatus: existing?.creditPolicyStatus === 'Inactive' ? 'Inactive' : 'Active',
      creditRemarks: existing?.creditRemarks || '',
    });
    setEditingCustomer({ customerId: cid, customerName: cname || existing?.customerName || cid });
  };

  const act = (key, label, pid, className = button) => (
    <button className={className} disabled={busy} onClick={() => run(key, pid)}>
      {busy ? 'Processing...' : label}
    </button>
  );

  const back = !invoiceOrder && id && (
    <button className={control} onClick={() => { setId(''); setSuccessMsg(null); }}>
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
          onClick={() => { setSuccessMsg(null); setId(''); }}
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

    const states = ['Pending Verification', 'Approved', 'On Hold'];
    const totals = new Map();
    for (const r of list)
      totals.set(
        r.customerKey || r.id,
        (totals.get(r.customerKey || r.id) || 0) + r.balance,
      );

    const filteredCreditCustomers = creditCustomers.filter((c) =>
      [c.customerId, c.customerName, c.creditPolicyStatus]
        .join(' ')
        .toLowerCase()
        .includes(creditSearch.toLowerCase())
    );

    return (
      <div className="space-y-4 text-xs">
        {warning}
        {successBanner}

        {!queue && !receivables && (
          <div className="flex border-b border-slate-200 dark:border-slate-800 gap-4 text-xs font-semibold">
            <button
              onClick={() => setActiveTab('accounts')}
              className={`pb-2 border-b-2 transition-colors ${
                activeTab === 'accounts'
                  ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                  : 'border-transparent text-slate-500 hover:text-slate-700'
              }`}
            >
              Accounts Queue
            </button>
            <button
              onClick={() => setActiveTab('credit')}
              className={`pb-2 border-b-2 transition-colors ${
                activeTab === 'credit'
                  ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                  : 'border-transparent text-slate-500 hover:text-slate-700'
              }`}
            >
              Credit Management
            </button>
          </div>
        )}

        {activeTab === 'credit' ? (
          <section className={panel}>
            <div className="flex flex-wrap justify-between items-center gap-2">
              <div>
                <h2 className="font-semibold text-sm">Customer Credit Policy Management</h2>
                <p className="text-slate-500 text-xs mt-0.5">
                  Configure customer credit limits, payment terms, and credit eligibility.
                </p>
              </div>
              <input
                placeholder="Search customers or IDs"
                className={control}
                value={creditSearch}
                onChange={(e) => setCreditSearch(e.target.value)}
              />
            </div>

            {creditLoading ? (
              <p className="p-4">Loading Customer Credit Policies…</p>
            ) : (
              <Table
                cols={[
                  'Customer ID',
                  'Customer Name',
                  'Credit Status',
                  'Credit Limit',
                  'Credit Days',
                  'Outstanding',
                  'Overdue',
                  'Available Credit',
                  'Actions',
                ]}
                rows={filteredCreditCustomers.map((c) => [
                  c.customerId,
                  c.customerName,
                  <span
                    key={c.customerId + 'status'}
                    className={`px-2 py-0.5 rounded-full font-semibold ${
                      c.creditAllowed === 'Yes' && c.creditPolicyStatus === 'Active'
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200'
                        : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200'
                    }`}
                  >
                    {c.isConfigured ? `${c.creditPolicyStatus} (${c.creditAllowed === 'Yes' ? 'Allowed' : 'No Credit'})` : 'Not Configured'}
                  </span>,
                  c.creditLimit != null ? money(c.creditLimit) : 'Not Configured',
                  c.creditDays != null ? `${c.creditDays} Days` : '—',
                  money(c.outstanding),
                  money(c.overdue),
                  c.available != null ? money(c.available) : '—',
                  finance || user?.role === 'Admin' ? (
                    <button
                      key={c.customerId + 'edit'}
                      className="px-2.5 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded font-semibold text-xs"
                      onClick={() => openCreditModal(c.customerId, c.customerName)}
                    >
                      {c.isConfigured ? 'Edit Policy' : 'Configure Policy'}
                    </button>
                  ) : (
                    'View Only'
                  ),
                ])}
              />
            )}
          </section>
        ) : (
          <section className={panel + ' text-xs'}>
            <h2 className="font-semibold text-sm">
              {queue
                ? 'Approved orders awaiting invoice'
                : receivables
                  ? 'Outstanding invoices'
                  : 'Accounts Management'}
            </h2>
            {!queue && (
              <div className="flex flex-wrap gap-2">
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
                <strong className="p-2">
                  Outstanding ·{' '}
                  {money(
                    list
                      .filter((r) => r.committed)
                      .reduce((s, r) => s + r.balance, 0),
                  )}
                </strong>
              </div>
            )}
            <div className="flex flex-wrap gap-2 items-center">
              <input {...bind('search')} placeholder="Search orders or customers" />
              <select {...bind('type')}>
                <option value="">All Payment Types</option>
                {types.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
              <label>
                From <input type="date" {...bind('from')} />
              </label>
              <label>
                To <input type="date" {...bind('to')} />
              </label>
              {receivables && (
                <label>
                  <input
                    type="checkbox"
                    checked={!!q.late}
                    onChange={(e) => filter({ ...q, late: e.target.checked })}
                  />{' '}
                  Overdue
                </label>
              )}
              <button className={control} onClick={() => reload((v) => v + 1)}>
                Refresh
              </button>
            </div>
            <Table
              cols={[
                'Order',
                'Customer',
                'Accounts',
                'Type',
                'Amount',
                'Received',
                'Balance',
                'Due',
                'Order date',
                'Quotation',
                'Sales person',
                'Previous',
                'Invoice',
                ...(receivables ? ['Customer balance'] : []),
              ]}
              rows={list.map((r) => [
                <button
                  key={r.id}
                  className="font-semibold text-blue-600 underline"
                  onClick={() => { setId(r.id); setSuccessMsg(null); }}
                >
                  {r.id}
                </button>,
                r.order['Customer Name'],
                r.stale ? 'Review required' : r.account.status,
                r.account.type,
                money(r.total),
                money(r.paid),
                money(r.balance),
                (r.overdue ? 'Overdue · ' : '') + (r.account.due || '—'),
                r.order['Order Date'],
                r.order['Quotation No'],
                r.order['Sales Person'],
                money(r.previous),
                r.account.invoiceId,
                ...(receivables ? [money(totals.get(r.customerKey || r.id))] : []),
              ])}
            />
          </section>
        )}

        {/* Edit Credit Policy Modal */}
        {editingCustomer && (
          <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4 z-50">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 max-w-lg w-full space-y-4 shadow-xl text-xs">
              <div className="flex justify-between items-center border-b pb-3 dark:border-slate-800">
                <h3 className="font-semibold text-sm">
                  Configure Credit Policy: {editingCustomer.customerName} ({editingCustomer.customerId})
                </h3>
                <button
                  onClick={() => setEditingCustomer(null)}
                  className="text-slate-400 hover:text-slate-600 font-bold"
                >
                  ✕
                </button>
              </div>

              <form onSubmit={handleSaveCreditPolicy} className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <label className="block">
                    Credit Allowed <span className="text-red-500">*</span>
                    <select
                      className={control + ' w-full mt-1'}
                      value={creditForm.creditAllowed}
                      onChange={(e) => setCreditForm({ ...creditForm, creditAllowed: e.target.value })}
                    >
                      <option value="Yes">Yes (Credit Enabled)</option>
                      <option value="No">No (Advance Only)</option>
                    </select>
                  </label>
                  <label className="block">
                    Policy Status <span className="text-red-500">*</span>
                    <select
                      className={control + ' w-full mt-1'}
                      value={creditForm.creditPolicyStatus}
                      onChange={(e) => setCreditForm({ ...creditForm, creditPolicyStatus: e.target.value })}
                    >
                      <option value="Active">Active</option>
                      <option value="Inactive">Inactive / Suspended</option>
                    </select>
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <label className="block">
                    Credit Limit (₹) <span className="text-red-500">*</span>
                    <input
                      type="number"
                      placeholder="e.g. 500000"
                      className={control + ' w-full mt-1'}
                      value={creditForm.creditLimit}
                      onChange={(e) => setCreditForm({ ...creditForm, creditLimit: e.target.value })}
                      required={creditForm.creditAllowed === 'Yes'}
                    />
                  </label>
                  <label className="block">
                    Credit Days <span className="text-red-500">*</span>
                    <input
                      type="number"
                      placeholder="e.g. 30"
                      className={control + ' w-full mt-1'}
                      value={creditForm.creditDays}
                      onChange={(e) => setCreditForm({ ...creditForm, creditDays: e.target.value })}
                      required={creditForm.creditAllowed === 'Yes'}
                    />
                  </label>
                </div>

                <label className="block">
                  Credit Policy Remarks
                  <textarea
                    rows={2}
                    placeholder="Document business approval or reason"
                    className={control + ' w-full mt-1'}
                    value={creditForm.creditRemarks}
                    onChange={(e) => setCreditForm({ ...creditForm, creditRemarks: e.target.value })}
                  />
                </label>

                <div className="flex justify-end gap-2 pt-2 border-t dark:border-slate-800">
                  <button
                    type="button"
                    className={control}
                    onClick={() => setEditingCustomer(null)}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className={button}
                    disabled={busy}
                  >
                    {busy ? 'Saving...' : 'Save Credit Policy'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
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

    if (selectedType === 'Immediate Payment') {
      const amt = Number(form.amount || r.balance);
      if (r.balance > 0 && (!form.reference || !form.reference.trim())) {
        setError('Transaction Reference is required for payment verification.');
        return;
      }
      if (amt > r.balance) {
        setError(`Received amount (${money(amt)}) cannot exceed remaining outstanding (${money(r.balance)}).`);
        return;
      }
      if (r.paid === 0 && amt < r.total) {
        setError('Immediate Payment requires full payment. Select "Partial Payment" if receiving partial payment.');
        return;
      }
    } else if (selectedType === 'Credit Payment') {
      if (!form.due) {
        setError('Payment Due Date is required for Credit Payment.');
        return;
      }
      if (!r.eligible) {
        if (r.limit == null) {
          setError(`Credit Policy is not configured for customer ${o['Customer Name']} (${r.customerKey}). Configure credit policy first.`);
        } else {
          setError(`Credit payment unavailable: Eligibility check failed (Limit: ${money(r.limit)}, Available: ${money(r.available)}, Previous Outstanding: ${money(r.previous)}).`);
        }
        return;
      }
    } else if (selectedType === 'Partial Payment') {
      const amt = Number(form.amount || 0);
      const remaining = Math.max(0, r.balance - amt);
      if (amt <= 0 && r.paid <= 0) {
        setError('Partial Payment requires an upfront payment amount.');
        return;
      }
      if (amt > 0 && (!form.reference || !form.reference.trim())) {
        setError('Transaction Reference is required for the upfront payment.');
        return;
      }
      if (remaining > 0) {
        if (!form.due) {
          setError('Payment Due Date is required for the remaining credit balance.');
          return;
        }
        if (!r.eligible) {
          if (r.limit == null) {
            setError(`Credit Policy is not configured for customer ${o['Customer Name']} (${r.customerKey}). Configure credit policy for the remaining balance.`);
          } else {
            setError(`Credit eligibility check failed for remaining balance (${money(remaining)}) (Available Credit: ${money(r.available)}).`);
          }
          return;
        }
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
        <div className="flex flex-wrap justify-between items-center gap-2">
          <h2 className="text-sm font-semibold">
            {id} · {o['Customer Name']} · Stage: <span className="text-blue-600 font-bold">{r.stage}</span>
          </h2>
          <span className={`px-2.5 py-1 rounded-full text-xs font-semibold ${
            a.status === 'Approved' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200' :
            a.status === 'On Hold' ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200' :
            'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200'
          }`}>
            Accounts: {a.status}
          </span>
        </div>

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
      </section>

      <section className={panel}>
        <h2 className="font-semibold text-sm">Financial Summary & Credit Status</h2>
        {summary}
        <Grid
          values={{
            Amount: money(r.total),
            Previous: money(r.previous),
            Overdue: money(r.overdueAmount),
            Limit: r.limit != null ? money(r.limit) : 'Not Configured',
            Available: r.available != null ? money(r.available) : 'Not Configured',
            Projected: money((r.previous || 0) + r.balance),
            'Credit days': r.days ? `${r.days} Days` : 'Not Configured',
            Eligibility: r.limit == null ? 'Not Configured' : r.eligible ? 'Eligible' : 'Restricted or unavailable',
            Remarks: a.remarks,
            'Hold reason': a.hold,
          }}
        />

        {/* Unconfigured Credit Policy Alert & Configure Button */}
        {r.limit == null && (
          <div className="p-3.5 rounded-lg border border-amber-200 bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:border-amber-800 dark:text-amber-200 flex flex-wrap justify-between items-center gap-2">
            <div>
              <strong className="font-semibold block">⚠ Credit policy is not configured for this customer</strong>
              <p className="text-xs text-amber-700 dark:text-amber-300">
                To use Credit or Partial Payment, configure the credit limit & terms for {o['Customer Name']} ({r.customerKey}).
              </p>
            </div>
            {finance || user?.role === 'Admin' ? (
              <button
                type="button"
                onClick={() => openCreditModal(r.customerKey, o['Customer Name'])}
                className="px-3 py-1.5 bg-amber-700 hover:bg-amber-800 text-white font-semibold rounded-lg text-xs"
              >
                ⚙ Configure Credit Policy
              </button>
            ) : (
              <span className="text-xs text-amber-700">Contact authorized Accounts officer to configure.</span>
            )}
          </div>
        )}

        {r.stale && (
          <p className="p-2 rounded bg-amber-50 text-amber-700 font-semibold border border-amber-200">
            ⚠ Order items or quotation amounts changed. Reopen verification before invoicing.
          </p>
        )}
        {invoice &&
          r.stage === 'Invoice' &&
          !a.invoiceId &&
          !r.stale &&
          act('invoice', 'Create Invoice')}{' '}
        {dispatch}{' '}
        {invoice && a.invoiceId && (
          <a
            className="text-blue-600 underline font-semibold"
            href={'/invoices/' + a.invoiceId}
          >
            View invoice →
          </a>
        )}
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
                  Credit Terms Verification
                </h3>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 bg-white dark:bg-slate-900 p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                  <div>
                    <span className="text-slate-500 block">Previous Balance:</span>
                    <strong className="text-slate-800 dark:text-slate-200">{money(r.previous)}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Credit Limit:</span>
                    <strong className="text-slate-800 dark:text-slate-200">{r.limit != null ? money(r.limit) : 'Not Configured'}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Available Credit:</span>
                    <strong className="text-slate-800 dark:text-slate-200">{r.available != null ? money(r.available) : 'Not Configured'}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Eligibility:</span>
                    <strong className={r.eligible ? 'text-emerald-600' : 'text-red-600'}>
                      {r.limit == null ? 'Not Configured' : r.eligible ? 'Eligible' : 'Restricted'}
                    </strong>
                  </div>
                </div>
                <div>
                  <label className="block max-w-xs">
                    Payment Due Date <span className="text-red-500">*</span>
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

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 bg-white dark:bg-slate-900 p-3 rounded-lg border border-slate-200 dark:border-slate-800 items-center">
                  <div>
                    <span className="text-slate-500 block">Remaining Credit Balance:</span>
                    <strong className="text-slate-800 dark:text-slate-200">{money(remainingBalanceAfterUpfront)}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Credit Eligibility:</span>
                    <strong className={r.eligible ? 'text-emerald-600' : 'text-red-600'}>
                      {r.limit == null ? 'Not Configured' : r.eligible ? 'Eligible' : 'Restricted'}
                    </strong>
                  </div>
                  <label className="block">
                    Balance Due Date <span className="text-red-500">*</span>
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
          {!review && r.balance > 0 && (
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

      {/* Edit Credit Policy Modal */}
      {editingCustomer && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 max-w-lg w-full space-y-4 shadow-xl text-xs">
            <div className="flex justify-between items-center border-b pb-3 dark:border-slate-800">
              <h3 className="font-semibold text-sm">
                Configure Credit Policy: {editingCustomer.customerName} ({editingCustomer.customerId})
              </h3>
              <button
                onClick={() => setEditingCustomer(null)}
                className="text-slate-400 hover:text-slate-600 font-bold"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveCreditPolicy} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  Credit Allowed <span className="text-red-500">*</span>
                  <select
                    className={control + ' w-full mt-1'}
                    value={creditForm.creditAllowed}
                    onChange={(e) => setCreditForm({ ...creditForm, creditAllowed: e.target.value })}
                  >
                    <option value="Yes">Yes (Credit Enabled)</option>
                    <option value="No">No (Advance Only)</option>
                  </select>
                </label>
                <label className="block">
                  Policy Status <span className="text-red-500">*</span>
                  <select
                    className={control + ' w-full mt-1'}
                    value={creditForm.creditPolicyStatus}
                    onChange={(e) => setCreditForm({ ...creditForm, creditPolicyStatus: e.target.value })}
                  >
                    <option value="Active">Active</option>
                    <option value="Inactive">Inactive / Suspended</option>
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  Credit Limit (₹) <span className="text-red-500">*</span>
                  <input
                    type="number"
                    placeholder="e.g. 500000"
                    className={control + ' w-full mt-1'}
                    value={creditForm.creditLimit}
                    onChange={(e) => setCreditForm({ ...creditForm, creditLimit: e.target.value })}
                    required={creditForm.creditAllowed === 'Yes'}
                  />
                </label>
                <label className="block">
                  Credit Days <span className="text-red-500">*</span>
                  <input
                    type="number"
                    placeholder="e.g. 30"
                    className={control + ' w-full mt-1'}
                    value={creditForm.creditDays}
                    onChange={(e) => setCreditForm({ ...creditForm, creditDays: e.target.value })}
                    required={creditForm.creditAllowed === 'Yes'}
                  />
                </label>
              </div>

              <label className="block">
                Credit Policy Remarks
                <textarea
                  rows={2}
                  placeholder="Document business approval or reason"
                  className={control + ' w-full mt-1'}
                  value={creditForm.creditRemarks}
                  onChange={(e) => setCreditForm({ ...creditForm, creditRemarks: e.target.value })}
                />
              </label>

              <div className="flex justify-end gap-2 pt-2 border-t dark:border-slate-800">
                <button
                  type="button"
                  className={control}
                  onClick={() => setEditingCustomer(null)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className={button}
                  disabled={busy}
                >
                  {busy ? 'Saving...' : 'Save Credit Policy'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
