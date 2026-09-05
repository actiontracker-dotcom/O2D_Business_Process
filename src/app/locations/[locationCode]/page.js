'use client';

import { useEffect, useState } from 'react';
import { notFound } from 'next/navigation';
import { Package, Layers, IndianRupee, AlertTriangle, XCircle, ShoppingCart } from 'lucide-react';
import AppShell from '@/components/layout/AppShell';
import KpiCard from '@/components/dashboard/KpiCard';
import InventoryPageClient from '@/components/inventory/InventoryPageClient';
import { ErrorState } from '@/components/ui/States';
import { LOCATIONS } from '@/constants/inventory';
import { formatCurrency, formatNumber } from '@/lib/utils/format';

export default function LocationPage({ params }) {
  const { locationCode } = params;
  const location = LOCATIONS.find((l) => l.code.toLowerCase() === locationCode.toLowerCase());

  const [stats, setStats] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!location) return;
    setLoading(true);
    fetch('/api/inventory/locations')
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Failed to load location stats');
        return json;
      })
      .then((json) => setStats(json.data.find((l) => l.code === location.code)))
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [location]);

  if (!location) return notFound();

  return (
    <AppShell title={location.label}>
      {error ? (
        <ErrorState message={error} />
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <KpiCard label="Total Parts" value={formatNumber(stats?.totalParts)} icon={Package} color="slate" loading={loading} />
            <KpiCard label="Total Quantity" value={formatNumber(stats?.totalQuantity)} icon={Layers} color="blue" loading={loading} />
            <KpiCard label="Stock Value" value={formatCurrency(stats?.stockValue)} icon={IndianRupee} color="emerald" loading={loading} />
            <KpiCard label="Low Stock" value={formatNumber(stats?.lowStock)} icon={AlertTriangle} color="amber" loading={loading} />
            <KpiCard label="Out of Stock" value={formatNumber(stats?.outOfStock)} icon={XCircle} color="rose" loading={loading} />
            <KpiCard label="Need to Order" value="—" icon={ShoppingCart} color="violet" loading={loading} />
          </div>

          <InventoryPageClient endpoint="/api/inventory" extraParams={{ location: location.key }} />
        </div>
      )}
    </AppShell>
  );
}
