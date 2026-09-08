'use client';

import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Filter, X, TrendingUp, TrendingDown, Package, Truck, FileText, DollarSign, CheckCircle, Clock, AlertCircle, ShoppingCart } from 'lucide-react';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/ui/States';
import { formatCurrency, formatNumber } from '@/lib/utils/format';
import { cn } from '@/lib/utils/cn';

const STATUS_TABS = ['All', 'New', 'Processing', 'Material Required', 'Ready', 'Closed', 'Cancelled'];

function KPICard({ label, value, icon: Icon, color, subtext }) {
  return (
    <div className="card flex items-start gap-3 p-4">
      <div className={cn('flex h-10 w-10 items-center justify-center rounded-lg', color)}>
        <Icon size={20} />
      </div>
      <div>
        <p className="text-2xl font-bold text-slate-900">{typeof value === 'number' ? formatNumber(value) : value}</p>
        <p className="text-xs font-medium text-slate-500">{label}</p>
        {subtext && <p className="text-[10px] text-slate-400 mt-0.5">{subtext}</p>}
      </div>
    </div>
  );
}

export default function OTDDashboardClient() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [showFilters, setShowFilters] = useState(false);
  const [filters, setFilters] = useState({
    customer: '',
    division: '',
    salesPerson: '',
    orderStatus: '',
    currentStage: '',
    priority: '',
    dateFrom: '',
    dateTo: '',
  });
  const [activeTab, setActiveTab] = useState('All');

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      Object.entries(filters).forEach(([key, value]) => {
        if (value) params.set(key, value);
      });
      const queryString = params.toString();
      const url = `/api/otd-dashboard${queryString ? `?${queryString}` : ''}`;

      const res = await fetch(url);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load dashboard');
      setData(json);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const handleFilterChange = (key, value) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
  };

  const clearFilters = () => {
    setFilters({
      customer: '',
      division: '',
      salesPerson: '',
      orderStatus: '',
      currentStage: '',
      priority: '',
      dateFrom: '',
      dateTo: '',
    });
  };

  const hasActiveFilters = Object.values(filters).some((v) => v);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-800">Business Overview</h2>
          <p className="text-xs text-slate-500">Real-time KPIs from OTD workflow data</p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowFilters(!showFilters)}
            className={cn(
              'flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
              showFilters || hasActiveFilters
                ? 'bg-blue-600 text-white'
                : 'bg-white text-slate-600 ring-1 ring-inset ring-slate-200 hover:bg-slate-50'
            )}
          >
            <Filter size={14} />
            Filters
            {hasActiveFilters && (
              <span className="ml-1 rounded-full bg-white/20 px-1.5 py-0.5 text-[10px]">
                {Object.values(filters).filter(Boolean).length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={loadDashboard}
            className="flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-medium text-slate-600 ring-1 ring-inset ring-slate-200 hover:bg-slate-50"
          >
            <RefreshCw size={14} />
            Refresh
          </button>
        </div>
      </div>

      {showFilters && (
        <div className="card p-4">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-medium text-slate-700">Filter Dashboard</h3>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="flex items-center gap-1 text-xs text-rose-600 hover:text-rose-700"
              >
                <X size={12} />
                Clear all
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs text-slate-500 mb-1">Customer</label>
              <select
                value={filters.customer}
                onChange={(e) => handleFilterChange('customer', e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="">All Customers</option>
                {data?.filterOptions?.customers?.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">Division</label>
              <select
                value={filters.division}
                onChange={(e) => handleFilterChange('division', e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="">All Divisions</option>
                {data?.filterOptions?.divisions?.map((d) => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">Sales Person</label>
              <select
                value={filters.salesPerson}
                onChange={(e) => handleFilterChange('salesPerson', e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="">All Sales Persons</option>
                {data?.filterOptions?.salesPersons?.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">Order Status</label>
              <select
                value={filters.orderStatus}
                onChange={(e) => handleFilterChange('orderStatus', e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="">All Statuses</option>
                {STATUS_TABS.filter((s) => s !== 'All').map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">Current Stage</label>
              <select
                value={filters.currentStage}
                onChange={(e) => handleFilterChange('currentStage', e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="">All Stages</option>
                <option value="Order Received">Order Received</option>
                <option value="Stock Reserved">Stock Reserved</option>
                <option value="Material Required">Material Required</option>
                <option value="Order Closed">Order Closed</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">Priority</label>
              <select
                value={filters.priority}
                onChange={(e) => handleFilterChange('priority', e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="">All Priorities</option>
                {data?.filterOptions?.priorities?.map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">Date From</label>
              <input
                type="date"
                value={filters.dateFrom}
                onChange={(e) => handleFilterChange('dateFrom', e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">Date To</label>
              <input
                type="date"
                value={filters.dateTo}
                onChange={(e) => handleFilterChange('dateTo', e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>
        </div>
      )}

      {error ? (
        <ErrorState message={error} onRetry={loadDashboard} />
      ) : loading ? (
        <div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
            {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
              <div key={i} className="card animate-pulse p-4">
                <div className="h-8 bg-slate-200 rounded w-20 mb-2"></div>
                <div className="h-3 bg-slate-200 rounded w-32"></div>
              </div>
            ))}
          </div>
          <TableSkeleton rows={5} cols={6} />
        </div>
      ) : data ? (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <KPICard
              label="Total Orders"
              value={data.kpis.totalOrders}
              icon={Package}
              color="bg-blue-50 text-blue-600"
            />
            <KPICard
              label="Pending Orders"
              value={data.kpis.pendingOrders}
              icon={Clock}
              color="bg-amber-50 text-amber-600"
            />
            <KPICard
              label="Ready for Billing"
              value={data.kpis.ordersReadyForBilling}
              icon={FileText}
              color="bg-emerald-50 text-emerald-600"
            />
            <KPICard
              label="Material Required"
              value={data.kpis.materialRequired}
              icon={AlertCircle}
              color="bg-rose-50 text-rose-600"
            />
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <KPICard
              label="Pending MRs"
              value={data.kpis.pendingMRs}
              icon={ShoppingCart}
              color="bg-violet-50 text-violet-600"
            />
            <KPICard
              label="Pending POs"
              value={data.kpis.pendingPOs}
              icon={ShoppingCart}
              color="bg-violet-50 text-violet-600"
            />
            <KPICard
              label="Pending OEM Orders"
              value={data.kpis.pendingOEMs}
              icon={ShoppingCart}
              color="bg-violet-50 text-violet-600"
            />
            <KPICard
              label="Pending Invoices"
              value={data.kpis.pendingInvoices}
              icon={FileText}
              color="bg-blue-50 text-blue-600"
            />
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <KPICard
              label="Outstanding Payments"
              value={formatCurrency(data.kpis.outstandingPayments)}
              icon={DollarSign}
              color="bg-amber-50 text-amber-600"
              subtext={`Invoiced: ${formatCurrency(data.workflowSummary.totalInvoiceValue)}`}
            />
            <KPICard
              label="Ready for Dispatch"
              value={data.kpis.readyForDispatch}
              icon={Truck}
              color="bg-cyan-50 text-cyan-600"
            />
            <KPICard
              label="Dispatched Orders"
              value={data.kpis.dispatchedOrders}
              icon={Truck}
              color="bg-blue-50 text-blue-600"
            />
            <KPICard
              label="Delivered Orders"
              value={data.kpis.deliveredOrders}
              icon={CheckCircle}
              color="bg-emerald-50 text-emerald-600"
            />
          </div>

          <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
            <KPICard
              label="Pending Deliveries"
              value={data.kpis.pendingDeliveries}
              icon={Package}
              color="bg-cyan-50 text-cyan-600"
            />
            <KPICard
              label="Closed Orders"
              value={data.kpis.closedOrders}
              icon={CheckCircle}
              color="bg-slate-100 text-slate-600"
            />
            <KPICard
              label="Total Order Value"
              value={formatCurrency(data.workflowSummary.totalOrderValue)}
              icon={DollarSign}
              color="bg-emerald-50 text-emerald-600"
              subtext={`Paid: ${formatCurrency(data.workflowSummary.totalPaidValue)}`}
            />
          </div>

          <div className="card p-5">
            <h3 className="text-sm font-semibold text-slate-800 mb-4">Workflow Summary</h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div>
                <h4 className="text-xs font-medium text-slate-500 mb-2">Orders by Status</h4>
                <div className="space-y-1.5">
                  {Object.entries(data.workflowSummary.ordersByStatus)
                    .sort(([, a], [, b]) => b - a)
                    .map(([status, count]) => (
                      <div key={status} className="flex items-center justify-between text-xs">
                        <span className="text-slate-600">{status}</span>
                        <span className="font-medium text-slate-800">{count}</span>
                      </div>
                    ))}
                </div>
              </div>
              <div>
                <h4 className="text-xs font-medium text-slate-500 mb-2">Orders by Stage</h4>
                <div className="space-y-1.5">
                  {Object.entries(data.workflowSummary.ordersByStage)
                    .sort(([, a], [, b]) => b - a)
                    .map(([stage, count]) => (
                      <div key={stage} className="flex items-center justify-between text-xs">
                        <span className="text-slate-600">{stage}</span>
                        <span className="font-medium text-slate-800">{count}</span>
                      </div>
                    ))}
                </div>
              </div>
              <div>
                <h4 className="text-xs font-medium text-slate-500 mb-2">Orders by Priority</h4>
                <div className="space-y-1.5">
                  {Object.entries(data.workflowSummary.ordersByPriority)
                    .sort(([, a], [, b]) => b - a)
                    .map(([priority, count]) => (
                      <div key={priority} className="flex items-center justify-between text-xs">
                        <span className="text-slate-600">{priority}</span>
                        <span className="font-medium text-slate-800">{count}</span>
                      </div>
                    ))}
                </div>
              </div>
            </div>
          </div>

          <div className="card p-5">
            <h3 className="text-sm font-semibold text-slate-800 mb-4">Workflow Pipeline</h3>
            <div className="flex items-center gap-2 overflow-x-auto pb-2">
              {[
                { label: 'Orders', value: data.kpis.totalOrders, color: 'bg-blue-500' },
                { label: 'Processing', value: data.kpis.pendingOrders - data.kpis.ordersReadyForBilling, color: 'bg-amber-500' },
                { label: 'Ready', value: data.kpis.ordersReadyForBilling, color: 'bg-emerald-500' },
                { label: 'MRs', value: data.kpis.pendingMRs, color: 'bg-violet-500' },
                { label: 'POs', value: data.kpis.pendingPOs, color: 'bg-violet-500' },
                { label: 'Invoiced', value: data.kpis.pendingInvoices, color: 'bg-blue-500' },
                { label: 'Dispatch', value: data.kpis.readyForDispatch + data.kpis.dispatchedOrders, color: 'bg-cyan-500' },
                { label: 'Delivered', value: data.kpis.deliveredOrders, color: 'bg-emerald-500' },
                { label: 'Closed', value: data.kpis.closedOrders, color: 'bg-slate-500' },
              ].map((step, idx) => (
                <div key={step.label} className="flex items-center gap-2">
                  <div className="text-center min-w-[70px]">
                    <div className={cn('h-2 rounded-full mb-1', step.color)} style={{ width: `${Math.max((step.value / Math.max(data.kpis.totalOrders, 1)) * 60, 8)}px` }}></div>
                    <p className="text-[10px] text-slate-500">{step.label}</p>
                    <p className="text-xs font-bold text-slate-800">{step.value}</p>
                  </div>
                  {idx < 8 && (
                    <svg className="w-4 h-4 text-slate-300 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                    </svg>
                  )}
                </div>
              ))}
            </div>
          </div>
        </>
      ) : (
        <EmptyState title="No data" description="Unable to load dashboard data." />
      )}
    </div>
  );
}
