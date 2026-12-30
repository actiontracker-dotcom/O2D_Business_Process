'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  Cell,
} from 'recharts';
import {
  Truck,
  Package,
  Building2,
  X,
  Search,
  ChevronRight,
  List,
} from 'lucide-react';
import { formatCurrency, formatNumber } from '@/lib/utils/format';
import { formatDisplayDate } from '@/lib/googleSheets/sheetHelpers';
import { cn } from '@/lib/utils/cn';

const BAR_COLORS = [
  '#2F6FEB', '#0EA5E9', '#6366F1', '#14B8A6', '#8B5CF6',
  '#F59E0B', '#EC4899', '#10B981', '#06B6D4', '#64748B',
];

const DIVISION_ACCENTS = {
  PTS: '#2F6FEB',
  MRS: '#7C3AED',
  CHS: '#0D9488',
  RDT: '#EA580C',
};

function truncate(str, max = 22) {
  const s = String(str || '');
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function formatCompactINR(value) {
  const n = Number(value) || 0;
  if (n >= 10000000) return `₹${(n / 10000000).toFixed(1)}Cr`;
  if (n >= 100000) return `₹${(n / 100000).toFixed(1)}L`;
  if (n >= 1000) return `₹${(n / 1000).toFixed(0)}k`;
  return `₹${n}`;
}

export default function DashboardAnalyticsSection({ analytics, chartTheme, dateRangeLabel }) {
  const [selectedPart, setSelectedPart] = useState(null);
  const [showAllPartsModal, setShowAllPartsModal] = useState(false);
  const [partSearch, setPartSearch] = useState('');
  const [selectedCustomerModal, setSelectedCustomerModal] = useState(null);

  const avgDispatch = analytics?.averageDailyDispatch || {
    averageDailyDispatch: 0,
    totalDispatchedQty: 0,
    totalDays: 0,
    uniqueDispatchedOrderCount: 0,
  };

  const pendingDemand = analytics?.pendingDemandByPart || {
    allParts: [],
    topParts: [],
    totalParts: 0,
    totalPendingQty: 0,
  };

  const divisions = useMemo(
    () => (Array.isArray(analytics?.topCustomersByDivision) ? analytics.topCustomersByDivision : []),
    [analytics?.topCustomersByDivision]
  );

  const filteredAllParts = useMemo(() => {
    const list = pendingDemand.allParts || [];
    const term = partSearch.trim().toLowerCase();
    if (!term) return list;
    return list.filter(
      (p) =>
        p.partNo.toLowerCase().includes(term) ||
        p.description.toLowerCase().includes(term)
    );
  }, [pendingDemand.allParts, partSearch]);

  const partChartHeight = Math.max(260, (pendingDemand.topParts?.length || 0) * 32 + 48);

  return (
    <div className="space-y-6">
      {/* 1. Average Daily Dispatch KPI Card */}
      <div className="card p-5 border border-cyan-200/80 dark:border-cyan-900/60 bg-gradient-to-br from-white via-white to-cyan-50/40 dark:from-slate-900 dark:to-slate-900">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-cyan-100 text-cyan-700 dark:bg-cyan-950/60 dark:text-cyan-400">
              <Truck size={22} />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wider text-cyan-700 dark:text-cyan-400">
                Average Daily Dispatch
              </p>
              <div className="mt-1 flex items-baseline gap-2 flex-wrap">
                <span className="text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                  {formatNumber(avgDispatch.averageDailyDispatch)}
                </span>
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  qty / day
                </span>
              </div>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                Formula: Total Dispatched Qty ÷ Calendar Days ({dateRangeLabel || 'All Time'})
                {avgDispatch.dateFrom && avgDispatch.dateTo
                  ? ` · ${formatDisplayDate(avgDispatch.dateFrom) || avgDispatch.dateFrom} → ${formatDisplayDate(avgDispatch.dateTo) || avgDispatch.dateTo}`
                  : ''}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3 shrink-0">
            <div className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-center dark:border-slate-700 dark:bg-slate-800/70">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Total Dispatched Qty</p>
              <p className="mt-0.5 text-lg font-bold text-slate-900 dark:text-slate-100">
                {formatNumber(avgDispatch.totalDispatchedQty)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-center dark:border-slate-700 dark:bg-slate-800/70">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Total Days</p>
              <p className="mt-0.5 text-lg font-bold text-slate-900 dark:text-slate-100">
                {formatNumber(avgDispatch.totalDays)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-center dark:border-slate-700 dark:bg-slate-800/70">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Dispatched Orders</p>
              <p className="mt-0.5 text-lg font-bold text-cyan-700 dark:text-cyan-400">
                {formatNumber(avgDispatch.uniqueDispatchedOrderCount)}
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* 2. Pending Order Demand by Part Number (Horizontal Bar Chart) */}
      <div className="card p-5 shadow-sm">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-2">
              <Package size={16} className="text-blue-600 dark:text-blue-400 shrink-0" />
              Pending Order Demand by Part Number
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Remaining uninvoiced qty (Material Available & Material Required) with payment pending. Click any bar for customer & order details.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="rounded-full bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
              Total Pending Qty: {formatNumber(pendingDemand.totalPendingQty)}
            </span>
            {pendingDemand.totalParts > 0 && (
              <button
                type="button"
                onClick={() => { setPartSearch(''); setShowAllPartsModal(true); }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <List size={13} /> View All ({pendingDemand.totalParts})
              </button>
            )}
          </div>
        </div>

        {!pendingDemand.topParts || pendingDemand.topParts.length === 0 ? (
          <div className="flex h-40 items-center justify-center rounded-xl border border-dashed border-slate-200 text-xs text-slate-400 dark:border-slate-700">
            No pending uninvoiced demand matching the selected filters.
          </div>
        ) : (
          <div className="w-full min-w-0" style={{ height: partChartHeight }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={pendingDemand.topParts}
                layout="vertical"
                margin={{ top: 6, right: 24, left: 10, bottom: 6 }}
              >
                <XAxis
                  type="number"
                  tick={{ fontSize: 11, fill: chartTheme.axisTextFill }}
                  allowDecimals={false}
                />
                <YAxis
                  type="category"
                  dataKey="partNo"
                  width={120}
                  tick={{ fontSize: 11, fill: chartTheme.axisTextFill }}
                  tickFormatter={(v) => truncate(v, 16)}
                />
                <Tooltip
                  cursor={{ fill: 'rgba(47, 111, 235, 0.08)' }}
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const p = payload[0].payload;
                    return (
                      <div
                        className="rounded-xl border p-3 text-xs shadow-lg max-w-xs"
                        style={{
                          backgroundColor: chartTheme.tooltipBg,
                          borderColor: chartTheme.tooltipBorder,
                          color: chartTheme.tooltipText,
                        }}
                      >
                        <p className="font-mono font-bold">{p.partNo}</p>
                        <p className="mt-0.5 text-[11px] opacity-80">{p.description}</p>
                        <div className="mt-2 space-y-0.5 text-[11px]">
                          <p>Pending Qty: <strong>{formatNumber(p.pendingQty)}</strong></p>
                          <p>Unique Orders: <strong>{p.uniqueOrderCount}</strong></p>
                          <p>Customers: <strong>{p.uniqueCustomerCount}</strong></p>
                        </div>
                        <p className="mt-1.5 text-[10px] text-blue-500 font-semibold">Click bar to view orders</p>
                      </div>
                    );
                  }}
                />
                <Bar
                  dataKey="pendingQty"
                  radius={[0, 6, 6, 0]}
                  className="cursor-pointer"
                  onClick={(entry) => {
                    if (entry?.payload) setSelectedPart(entry.payload);
                    else if (entry?.partNo) setSelectedPart(entry);
                  }}
                >
                  {pendingDemand.topParts.map((entry, idx) => (
                    <Cell key={entry.partNo} fill={BAR_COLORS[idx % BAR_COLORS.length]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* 3. Top 10 Customers by GST-Inclusive Order Value — Division Wise */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-2">
              <Building2 size={16} className="text-indigo-600 dark:text-indigo-400" />
              Top 10 Customers by Order Value (Division Wise)
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              GST-Inclusive Total Order Value · Cancelled orders excluded · Deduplicated by unique Order ID · Click a bar to view customer orders.
            </p>
          </div>
        </div>

        {divisions.length === 0 ? (
          <div className="card p-8 text-center text-xs text-slate-400">
            No orders found for any division in the selected date range.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
            {divisions.map((div) => {
              const accent = DIVISION_ACCENTS[div.division] || '#2F6FEB';
              const chartHeight = Math.max(240, div.customers.length * 32 + 44);
              return (
                <div key={div.division} className="card p-5 shadow-sm min-w-0">
                  <div className="mb-3 flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
                    <div>
                      <div className="flex items-center gap-2">
                        <span
                          className="inline-flex rounded-md px-2 py-0.5 text-xs font-bold text-white"
                          style={{ backgroundColor: accent }}
                        >
                          {div.division}
                        </span>
                        <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                          Top {div.customers.length} Customers
                        </h4>
                      </div>
                      <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                        GST-Inclusive Order Value · {div.totalCustomers} unique customer{div.totalCustomers === 1 ? '' : 's'} · {div.divisionOrderCount} order{div.divisionOrderCount === 1 ? '' : 's'}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Division Total (GST Incl.)</p>
                      <p className="text-sm font-bold font-mono text-slate-900 dark:text-slate-100">
                        {formatCurrency(div.divisionTotalValue)}
                      </p>
                    </div>
                  </div>

                  <div className="w-full min-w-0" style={{ height: chartHeight }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={div.customers}
                        layout="vertical"
                        margin={{ top: 4, right: 20, left: 6, bottom: 4 }}
                      >
                        <XAxis
                          type="number"
                          tick={{ fontSize: 10, fill: chartTheme.axisTextFill }}
                          tickFormatter={formatCompactINR}
                        />
                        <YAxis
                          type="category"
                          dataKey="customerName"
                          width={140}
                          tick={{ fontSize: 11, fill: chartTheme.axisTextFill }}
                          tickFormatter={(v) => truncate(v, 19)}
                        />
                        <Tooltip
                          cursor={{ fill: 'rgba(99, 102, 241, 0.08)' }}
                          content={({ active, payload }) => {
                            if (!active || !payload?.length) return null;
                            const c = payload[0].payload;
                            return (
                              <div
                                className="rounded-xl border p-3 text-xs shadow-lg max-w-xs"
                                style={{
                                  backgroundColor: chartTheme.tooltipBg,
                                  borderColor: chartTheme.tooltipBorder,
                                  color: chartTheme.tooltipText,
                                }}
                              >
                                <p className="font-bold">#{c.rank} · {c.customerName}</p>
                                <p className="mt-1 text-[11px]">
                                  GST-Inclusive Value: <strong>{formatCurrency(c.totalOrderValue)}</strong>
                                </p>
                                <p className="text-[11px]">
                                  Unique Orders: <strong>{c.uniqueOrderCount}</strong>
                                </p>
                                <p className="mt-1 text-[10px] text-blue-500 font-semibold">Click bar to view orders</p>
                              </div>
                            );
                          }}
                        />
                        <Bar
                          dataKey="totalOrderValue"
                          radius={[0, 6, 6, 0]}
                          className="cursor-pointer"
                          fill={accent}
                          onClick={(entry) => {
                            const cust = entry?.payload || entry;
                            if (cust?.customerId) {
                              setSelectedCustomerModal({ division: div.division, customer: cust });
                            }
                          }}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Modal: Complete Pending Demand List */}
      {showAllPartsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs" onClick={() => setShowAllPartsModal(false)}>
          <div className="w-full max-w-4xl max-h-[85vh] flex flex-col rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4 dark:border-slate-800">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  All Pending Order Demand by Part Number ({pendingDemand.totalParts})
                </h3>
                <p className="text-xs text-slate-500">Total Pending Qty: {formatNumber(pendingDemand.totalPendingQty)}</p>
              </div>
              <button type="button" onClick={() => setShowAllPartsModal(false)} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600">
                <X size={18} />
              </button>
            </div>
            <div className="p-4 border-b border-slate-100 dark:border-slate-800">
              <div className="relative">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={partSearch}
                  onChange={(e) => setPartSearch(e.target.value)}
                  placeholder="Search part number or description..."
                  className="w-full rounded-lg border border-slate-200 pl-9 pr-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
            </div>
            <div className="overflow-auto flex-1">
              <table className="min-w-full divide-y divide-slate-100 text-xs dark:divide-slate-800">
                <thead className="bg-slate-50 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500 sticky top-0 dark:bg-slate-800 dark:text-slate-300">
                  <tr>
                    <th className="px-4 py-2.5">Part No</th>
                    <th className="px-4 py-2.5">Description</th>
                    <th className="px-4 py-2.5 text-right">Pending Qty</th>
                    <th className="px-4 py-2.5 text-right">Unique Orders</th>
                    <th className="px-4 py-2.5 text-right">Customers</th>
                    <th className="px-4 py-2.5">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredAllParts.map((p) => (
                    <tr key={p.partNo} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                      <td className="px-4 py-2.5 font-mono font-semibold text-slate-900 dark:text-slate-100">{p.partNo}</td>
                      <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300">{p.description}</td>
                      <td className="px-4 py-2.5 text-right font-bold text-blue-700 dark:text-blue-400">{formatNumber(p.pendingQty)}</td>
                      <td className="px-4 py-2.5 text-right">{p.uniqueOrderCount}</td>
                      <td className="px-4 py-2.5 text-right">{p.uniqueCustomerCount}</td>
                      <td className="px-4 py-2.5">
                        <button
                          type="button"
                          onClick={() => { setShowAllPartsModal(false); setSelectedPart(p); }}
                          className="text-blue-600 font-semibold hover:underline"
                        >
                          View Orders →
                        </button>
                      </td>
                    </tr>
                  ))}
                  {!filteredAllParts.length && (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-400">No matching parts found.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Part Number Orders Drill-Down */}
      {selectedPart && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs" onClick={() => setSelectedPart(null)}>
          <div className="w-full max-w-4xl max-h-[85vh] flex flex-col rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4 dark:border-slate-800">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  Pending Demand — <span className="font-mono text-blue-700 dark:text-blue-400">{selectedPart.partNo}</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {selectedPart.description} · Pending Qty: <strong>{formatNumber(selectedPart.pendingQty)}</strong> · {selectedPart.uniqueOrderCount} unique order{selectedPart.uniqueOrderCount === 1 ? '' : 's'}
                </p>
              </div>
              <button type="button" onClick={() => setSelectedPart(null)} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600">
                <X size={18} />
              </button>
            </div>
            <div className="overflow-auto flex-1">
              <table className="min-w-full divide-y divide-slate-100 text-xs dark:divide-slate-800">
                <thead className="bg-slate-50 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500 sticky top-0 dark:bg-slate-800 dark:text-slate-300">
                  <tr>
                    <th className="px-4 py-2.5">Customer</th>
                    <th className="px-4 py-2.5">Order ID</th>
                    <th className="px-4 py-2.5">Division</th>
                    <th className="px-4 py-2.5">Order Date</th>
                    <th className="px-4 py-2.5">Availability</th>
                    <th className="px-4 py-2.5 text-right">Ordered</th>
                    <th className="px-4 py-2.5 text-right">Invoiced</th>
                    <th className="px-4 py-2.5 text-right">Pending</th>
                    <th className="px-4 py-2.5">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {(selectedPart.orders || []).map((o, idx) => (
                    <tr key={`${o.orderId}-${idx}`} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                      <td className="px-4 py-2.5 font-medium text-slate-800 dark:text-slate-100">{o.customerName || o.customerId || '—'}</td>
                      <td className="px-4 py-2.5 font-mono text-slate-600 dark:text-slate-300">{o.orderId}</td>
                      <td className="px-4 py-2.5">{o.division || '—'}</td>
                      <td className="px-4 py-2.5 whitespace-nowrap">{formatDisplayDate(o.orderDate) || '—'}</td>
                      <td className="px-4 py-2.5">
                        <span className={cn(
                          'inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold',
                          o.availabilityStatus === 'Material Required'
                            ? 'bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-200'
                            : 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200'
                        )}>
                          {o.availabilityStatus}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right">{formatNumber(o.orderedQty)}</td>
                      <td className="px-4 py-2.5 text-right">{formatNumber(o.invoicedQty)}</td>
                      <td className="px-4 py-2.5 text-right font-bold text-blue-700 dark:text-blue-400">{formatNumber(o.pendingQty)}</td>
                      <td className="px-4 py-2.5">
                        <Link href={`/orders/${o.orderId}`} className="inline-flex items-center gap-0.5 font-semibold text-blue-600 hover:underline">
                          View <ChevronRight size={13} />
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Division Customer Orders Drill-Down */}
      {selectedCustomerModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs" onClick={() => setSelectedCustomerModal(null)}>
          <div className="w-full max-w-3xl max-h-[85vh] flex flex-col rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4 dark:border-slate-800">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  {selectedCustomerModal.customer.customerName}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Division: <strong>{selectedCustomerModal.division}</strong> · Rank #{selectedCustomerModal.customer.rank} · GST-Inclusive Total:{' '}
                  <strong>{formatCurrency(selectedCustomerModal.customer.totalOrderValue)}</strong> · {selectedCustomerModal.customer.uniqueOrderCount} order{selectedCustomerModal.customer.uniqueOrderCount === 1 ? '' : 's'}
                </p>
              </div>
              <button type="button" onClick={() => setSelectedCustomerModal(null)} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600">
                <X size={18} />
              </button>
            </div>
            <div className="overflow-auto flex-1">
              <table className="min-w-full divide-y divide-slate-100 text-xs dark:divide-slate-800">
                <thead className="bg-slate-50 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500 sticky top-0 dark:bg-slate-800 dark:text-slate-300">
                  <tr>
                    <th className="px-4 py-2.5">Order ID</th>
                    <th className="px-4 py-2.5">Order Date</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5 text-right">Order Value (GST Incl.)</th>
                    <th className="px-4 py-2.5">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {(selectedCustomerModal.customer.orders || []).map((o) => (
                    <tr key={o.orderId} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                      <td className="px-4 py-2.5 font-mono font-semibold text-slate-800 dark:text-slate-100">{o.orderId}</td>
                      <td className="px-4 py-2.5 whitespace-nowrap">{formatDisplayDate(o.orderDate) || '—'}</td>
                      <td className="px-4 py-2.5">{o.orderStatus}</td>
                      <td className="px-4 py-2.5 text-right font-mono font-bold text-slate-900 dark:text-slate-100">
                        {formatCurrency(o.totalOrderAmount)}
                      </td>
                      <td className="px-4 py-2.5">
                        <Link href={`/orders/${o.orderId}`} className="inline-flex items-center gap-0.5 font-semibold text-blue-600 hover:underline">
                          View <ChevronRight size={13} />
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
