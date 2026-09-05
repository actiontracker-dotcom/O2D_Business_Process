'use client';

import { useEffect, useState, useCallback } from 'react';
import {
  Package, Layers, IndianRupee, CheckCircle2, AlertTriangle, XCircle, ShoppingCart, Clock,
} from 'lucide-react';
import AppShell from '@/components/layout/AppShell';
import KpiCard from '@/components/dashboard/KpiCard';
import AttentionPanel from '@/components/dashboard/AttentionPanel';
import CriticalStockTable from '@/components/dashboard/CriticalStockTable';
import LocationStockChart from '@/components/charts/LocationStockChart';
import StockStatusDonut from '@/components/charts/StockStatusDonut';
import ValueByLocationChart from '@/components/charts/ValueByLocationChart';
import TopGroupsChart from '@/components/charts/TopGroupsChart';
import { ErrorState } from '@/components/ui/States';
import { formatCurrency, formatNumber } from '@/lib/utils/format';

export default function DashboardPage() {
  const [stats, setStats] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    fetch('/api/inventory/stats')
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Failed to load dashboard');
        return json;
      })
      .then(setStats)
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(); }, [load]);

  return (
    <AppShell title="Dashboard">
      {error ? (
        <ErrorState message={error} onRetry={load} />
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-8">
            <KpiCard label="Total Parts" value={formatNumber(stats?.kpis.totalParts)} icon={Package} color="slate" loading={loading} href="/inventory" />
            <KpiCard label="Total Quantity" value={formatNumber(stats?.kpis.totalQuantity)} icon={Layers} color="blue" loading={loading} href="/inventory" />
            <KpiCard label="Stock Value" value={formatCurrency(stats?.kpis.totalStockValue)} icon={IndianRupee} color="emerald" loading={loading} href="/reports/value" />
            <KpiCard label="In Stock" value={formatNumber(stats?.kpis.inStock)} icon={CheckCircle2} color="emerald" loading={loading} href="/inventory/in-stock" />
            <KpiCard label="Low Stock" value={formatNumber(stats?.kpis.lowStock)} icon={AlertTriangle} color="amber" loading={loading} href="/inventory/low-stock" />
            <KpiCard label="Out of Stock" value={formatNumber(stats?.kpis.outOfStock)} icon={XCircle} color="rose" loading={loading} href="/inventory/out-of-stock" />
            <KpiCard label="Need to Order" value={formatNumber(stats?.kpis.needToOrder)} icon={ShoppingCart} color="blue" loading={loading} href="/inventory/need-to-order" />
            <KpiCard label="Pending in HO" value={formatNumber(stats?.kpis.pendingInHO)} icon={Clock} color="violet" loading={loading} href="/purchase/pending-orders" />
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="card p-4 lg:col-span-2">
              <h3 className="mb-2 text-sm font-semibold text-slate-800">Location Wise Stock</h3>
              {stats && <LocationStockChart data={stats.locationStats.map((l) => ({ name: l.name, totalQuantity: l.totalQuantity, lowStock: l.lowStock, outOfStock: l.outOfStock }))} />}
            </div>
            <div className="card p-4">
              <h3 className="mb-2 text-sm font-semibold text-slate-800">Stock Status Distribution</h3>
              {stats && <StockStatusDonut data={stats.statusDistribution} />}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <AttentionPanel kpis={stats?.kpis || { outOfStock: 0, lowStock: 0, needToOrder: 0, pendingInHO: 0 }} />
            <div className="card p-4">
              <h3 className="mb-2 text-sm font-semibold text-slate-800">Inventory Value by Location</h3>
              {stats && <ValueByLocationChart data={stats.locationStats.map((l) => ({ name: l.name, stockValue: l.stockValue }))} />}
            </div>
            <div className="card p-4">
              <h3 className="mb-2 text-sm font-semibold text-slate-800">Top Groups by Stock Value</h3>
              {stats && <TopGroupsChart data={stats.groupStats} />}
            </div>
          </div>

          <CriticalStockTable />
        </div>
      )}
    </AppShell>
  );
}
