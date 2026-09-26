'use client';

import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Filter, X, Package, Truck, FileText, DollarSign, CheckCircle, Clock, AlertCircle, ShoppingCart, ChevronRight, LayoutGrid } from 'lucide-react';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/ui/States';
import { formatCurrency, formatNumber } from '@/lib/utils/format';
import { cn } from '@/lib/utils/cn';

const STATUS_TABS = ['All', 'Processing', 'Material Required', 'Ready', 'Closed', 'Cancelled'];

function KPICard({ label, value, icon: Icon, color, subtext }) {
  return (
    <div className="card group relative overflow-hidden p-4 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md">
      <div className={cn('absolute inset-y-0 left-0 w-[3px]', color?.split(' ')[0]?.replace('bg-', 'bg-') || 'bg-slate-200')} />
      <div className="flex items-start gap-3 pl-1.5">
        <div className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-lg transition-transform duration-200 group-hover:scale-105', color)}>
          <Icon size={19} />
        </div>
        <div className="min-w-0">
          <p className="text-2xl font-bold leading-tight tracking-tight text-slate-900">
            {typeof value === 'number' ? formatNumber(value) : value}
          </p>
          <p className="mt-0.5 truncate text-xs font-medium text-slate-500">{label}</p>
          {subtext && <p className="mt-1 truncate text-[10px] text-slate-400">{subtext}</p>}
        </div>
      </div>
    </div>
  );
}

function SectionCard({ title, description, children, className }) {
  return (
    <div className={cn('card p-5', className)}>
      <div className="mb-4">
        <h3 className="text-sm font-semibold text-slate-800">{title}</h3>
        {description && <p className="mt-0.5 text-xs text-slate-400">{description}</p>}
      </div>
      {children}
    </div>
  );
}

function StatusList({ items }) {
  const total = Object.values(items).reduce((sum, v) => sum + v, 0) || 1;
  return (
    <div className="space-y-2.5">
      {Object.entries(items)
        .sort(([, a], [, b]) => b - a)
        .map(([label, count]) => (
          <div key={label}>
            <div className="mb-1 flex items-center justify-between text-xs">
              <span className="text-slate-600">{label}</span>
              <span className="font-semibold text-slate-800">{count}</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full rounded-full bg-[#2F6FEB]/70 transition-all duration-500"
                style={{ width: `${Math.max((count / total) * 100, 3)}%` }}
              />
            </div>
          </div>
        ))}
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
  const activeFilterCount = Object.values(filters).filter(Boolean).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-5 py-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#0A1128] text-[#7FA8FF]">
            <LayoutGrid size={18} />
          </div>
          <div>
            <h2 className="text-base font-semibold text-slate-900">OTD Dashboard</h2>
            <p className="text-xs text-slate-500">Real-time overview of your order-to-delivery operations</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowFilters(!showFilters)}
            className={cn(
              'flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors',
              showFilters || hasActiveFilters
                ? 'bg-[#2F6FEB] text-white hover:bg-[#2560cf]'
                : 'bg-white text-slate-600 ring-1 ring-inset ring-slate-200 hover:bg-slate-50'
            )}
          >
            <Filter size={14} />
            Filters
            {hasActiveFilters && (
              <span className="ml-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-white/25 px-1 text-[10px] font-semibold">
                {activeFilterCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={loadDashboard}
            className="flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-xs font-medium text-slate-600 ring-1 ring-inset ring-slate-200 transition-colors hover:bg-slate-50"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            Refresh
          </button>
        </div>
      </div>

      {showFilters && (
        <div className="card p-5">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-sm font-medium text-slate-700">Filter dashboard</h3>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="flex items-center gap-1 text-xs font-medium text-rose-600 transition-colors hover:text-rose-700"
              >
                <X size={12} />
                Clear all
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3.5 md:grid-cols-4">
            <div>
              <label className="mb-1 block text-xs text-slate-500">Customer</label>
              <select
                value={filters.customer}
                onChange={(e) => handleFilterChange('customer', e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700 outline-none transition-colors focus:border-[#2F6FEB] focus:ring-2 focus:ring-[#2F6FEB]/15"
              >
                <option value="">All Customers</option>
                {data?.filterOptions?.customers?.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-500">Division</label>
              <select
                value={filters.division}
                onChange={(e) => handleFilterChange('division', e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700 outline-none transition-colors focus:border-[#2F6FEB] focus:ring-2 focus:ring-[#2F6FEB]/15"
              >
                <option value="">All Divisions</option>
                {data?.filterOptions?.divisions?.map((d) => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-500">Sales Person</label>
              <select
                value={filters.salesPerson}
                onChange={(e) => handleFilterChange('salesPerson', e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700 outline-none transition-colors focus:border-[#2F6FEB] focus:ring-2 focus:ring-[#2F6FEB]/15"
              >
                <option value="">All Sales Persons</option>
                {data?.filterOptions?.salesPersons?.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-500">Order Status</label>
              <select
                value={filters.orderStatus}
                onChange={(e) => handleFilterChange('orderStatus', e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700 outline-none transition-colors focus:border-[#2F6FEB] focus:ring-2 focus:ring-[#2F6FEB]/15"
              >
                <option value="">All Statuses</option>
                {STATUS_TABS.filter((s) => s !== 'All').map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-500">Current Stage</label>
              <select
                value={filters.currentStage}
                onChange={(e) => handleFilterChange('currentStage', e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700 outline-none transition-colors focus:border-[#2F6FEB] focus:ring-2 focus:ring-[#2F6FEB]/15"
              >
                <option value="">All Stages</option>
                <option value="Order Received">Order Received</option>
                <option value="Stock Available">Stock Available</option>
                <option value="Material Required">Material Required</option>
                <option value="Order Closed">Order Closed</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-500">Priority</label>
              <select
                value={filters.priority}
                onChange={(e) => handleFilterChange('priority', e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700 outline-none transition-colors focus:border-[#2F6FEB] focus:ring-2 focus:ring-[#2F6FEB]/15"
              >
                <option value="">All Priorities</option>
                {data?.filterOptions?.priorities?.map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-500">Date From</label>
              <input
                type="date"
                value={filters.dateFrom}
                onChange={(e) => handleFilterChange('dateFrom', e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700 outline-none transition-colors focus:border-[#2F6FEB] focus:ring-2 focus:ring-[#2F6FEB]/15"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-500">Date To</label>
              <input
                type="date"
                value={filters.dateTo}
                onChange={(e) => handleFilterChange('dateTo', e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700 outline-none transition-colors focus:border-[#2F6FEB] focus:ring-2 focus:ring-[#2F6FEB]/15"
              />
            </div>
          </div>
        </div>
      )}

      {error ? (
        <ErrorState message={error} onRetry={loadDashboard} />
      ) : loading ? (
        <div>
          <div className="mb-6 grid grid-cols-2 gap-4 md:grid-cols-4">
            {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
              <div key={i} className="card animate-pulse p-4">
                <div className="mb-2 h-8 w-20 rounded bg-slate-200"></div>
                <div className="h-3 w-32 rounded bg-slate-200"></div>
              </div>
            ))}
          </div>
          <TableSkeleton rows={5} cols={6} />
        </div>
      ) : data ? (
        <>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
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

          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <KPICard
              label="Pending MRs"
              value={data.kpis.pendingMRs}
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

          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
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

          <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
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

          <SectionCard title="Workflow Summary" description="Distribution of current orders across status, stage and priority">
            <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
              <div>
                <h4 className="mb-3 text-xs font-medium text-slate-500">Orders by Status</h4>
                <StatusList items={data.workflowSummary.ordersByStatus} />
              </div>
              <div>
                <h4 className="mb-3 text-xs font-medium text-slate-500">Orders by Stage</h4>
                <StatusList items={data.workflowSummary.ordersByStage} />
              </div>
              <div>
                <h4 className="mb-3 text-xs font-medium text-slate-500">Orders by Priority</h4>
                <StatusList items={data.workflowSummary.ordersByPriority} />
              </div>
            </div>
          </SectionCard>

          <SectionCard title="Workflow Pipeline" description="Orders as they move from placement through delivery">
            <div className="flex items-stretch gap-1 overflow-x-auto pb-2">
              {[
                { label: 'Orders', value: data.kpis.totalOrders, color: 'bg-blue-500' },
                { label: 'Processing', value: data.kpis.pendingOrders - data.kpis.ordersReadyForBilling, color: 'bg-amber-500' },
                { label: 'Ready', value: data.kpis.ordersReadyForBilling, color: 'bg-emerald-500' },
                { label: 'MRs', value: data.kpis.pendingMRs, color: 'bg-violet-500' },
                { label: 'Invoiced', value: data.kpis.pendingInvoices, color: 'bg-blue-500' },
                { label: 'Dispatch', value: data.kpis.readyForDispatch + data.kpis.dispatchedOrders, color: 'bg-cyan-500' },
                { label: 'Delivered', value: data.kpis.deliveredOrders, color: 'bg-emerald-500' },
                { label: 'Closed', value: data.kpis.closedOrders, color: 'bg-slate-500' },
              ].map((step, idx, arr) => (
                <div key={step.label} className="flex items-center">
                  <div className="min-w-[74px] rounded-lg border border-slate-100 bg-slate-50/60 px-2.5 py-2 text-center transition-colors hover:bg-slate-50">
                    <p className="text-sm font-bold text-slate-800">{step.value}</p>
                    <p className="mt-0.5 text-[10px] text-slate-500">{step.label}</p>
                    <div className="mx-auto mt-1.5 h-1 w-8 overflow-hidden rounded-full bg-slate-200">
                      <div
                        className={cn('h-full rounded-full', step.color)}
                        style={{ width: `${Math.max((step.value / Math.max(data.kpis.totalOrders, 1)) * 100, 6)}%` }}
                      />
                    </div>
                  </div>
                  {idx < arr.length - 1 && (
                    <ChevronRight size={14} className="mx-0.5 shrink-0 text-slate-300" />
                  )}
                </div>
              ))}
            </div>
          </SectionCard>
        </>
      ) : (
        <EmptyState title="No data" description="Unable to load dashboard data." />
      )}
    </div>
  );
}