'use client';

import { useEffect, useState, useCallback } from 'react';
import {
  Package, Layers, IndianRupee, CheckCircle2, AlertTriangle, XCircle, ShoppingCart, Clock,
} from 'lucide-react';
import KpiCard from '@/components/dashboard/KpiCard';
import AttentionPanel from '@/components/dashboard/AttentionPanel';
import CriticalStockTable from '@/components/dashboard/CriticalStockTable';
import LocationStockChart from '@/components/charts/LocationStockChart';
import StockStatusDonut from '@/components/charts/StockStatusDonut';
import ValueByLocationChart from '@/components/charts/ValueByLocationChart';
import TopGroupsChart from '@/components/charts/TopGroupsChart';
import { ErrorState } from '@/components/ui/States';
import { formatCurrency, formatNumber } from '@/lib/utils/format';

// Consistent heading for every analytics card on this dashboard.
function ChartCard({ title, subtitle, children }) {
  return (
    <div className="card p-5">
      <div className="mb-3">
        <h3 className="text-sm font-semibold text-slate-800">{title}</h3>
        {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
      </div>
      {children}
    </div>
  );
}

export default function InventoryDashboard() {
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
    <>
      {error ? (
        <ErrorState message={error} onRetry={load} />
      ) : (
        <div className="space-y-4">
          {/* KPI section: 2 cols on mobile, 3 on tablet, 4 on desktop — every
              card has enough width for full labels (no more "Total Pa..."). */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            <KpiCard label="Total Parts" value={formatNumber(stats?.kpis.totalParts)} icon={Package} color="slate" loading={loading} href="/inventory" />
            <KpiCard label="Total Quantity" value={formatNumber(stats?.kpis.totalQuantity)} icon={Layers} color="blue" loading={loading} href="/inventory" />
            <KpiCard label="Stock Value" value={formatCurrency(stats?.kpis.totalStockValue)} icon={IndianRupee} color="emerald" loading={loading} href="/reports/value" />
            <KpiCard label="In Stock" value={formatNumber(stats?.kpis.inStock)} icon={CheckCircle2} color="emerald" loading={loading} href="/inventory/in-stock" />
            <KpiCard label="Low Stock" value={formatNumber(stats?.kpis.lowStock)} icon={AlertTriangle} color="amber" loading={loading} href="/inventory/low-stock" />
            <KpiCard label="Out of Stock" value={formatNumber(stats?.kpis.outOfStock)} icon={XCircle} color="rose" loading={loading} href="/inventory/out-of-stock" />
            <KpiCard label="Need to Order" value={formatNumber(stats?.kpis.needToOrder)} icon={ShoppingCart} color="blue" loading={loading} href="/inventory/need-to-order" />
            <KpiCard label="Pending in HO" value={formatNumber(stats?.kpis.pendingInHO)} icon={Clock} color="violet" loading={loading} href="/purchase/pending-orders" />
          </div>

          {/* Analytics row 1: Location Wise Stock + Stock Status Distribution */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <ChartCard
              title="Location Wise Stock"
              subtitle="Total quantity per location · low / out-of-stock part counts"
            >
              {stats && <LocationStockChart data={stats.locationStats.map((l) => ({ name: l.name, totalQuantity: l.totalQuantity, lowStock: l.lowStock, outOfStock: l.outOfStock }))} />}
            </ChartCard>
            <ChartCard title="Stock Status Distribution" subtitle="Parts by current stock status">
              {stats && <StockStatusDonut data={stats.statusDistribution} />}
            </ChartCard>
          </div>

          {/* Analytics row 2: Attention Required + value charts */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <AttentionPanel kpis={stats?.kpis || { outOfStock: 0, lowStock: 0, needToOrder: 0, pendingInHO: 0 }} />
            <ChartCard title="Inventory Value by Location" subtitle="Stock value at standard rate per location">
              {stats && <ValueByLocationChart data={stats.locationStats.map((l) => ({ name: l.name, stockValue: l.stockValue }))} />}
            </ChartCard>
            <ChartCard title="Top Groups by Stock Value" subtitle="Top 10 groups by total stock value">
              {stats && <TopGroupsChart data={stats.groupStats} />}
            </ChartCard>
          </div>

          {/* Critical inventory table */}
          <CriticalStockTable />
        </div>
      )}
    </>
  );
}
