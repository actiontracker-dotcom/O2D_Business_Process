'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { MapPin } from 'lucide-react';
import { ErrorState } from '@/components/ui/States';
import { formatCurrency, formatNumber } from '@/lib/utils/format';

export default function LocationsMasterTable() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = () => {
    setLoading(true);
    setError(null);
    fetch('/api/inventory/locations')
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Failed to load');
        return json;
      })
      .then((json) => setData(json.data))
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, []);

  if (error) return <ErrorState message={error} onRetry={load} />;

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {loading
        ? Array.from({ length: 4 }).map((_, i) => <div key={i} className="skeleton h-32 rounded-xl" />)
        : data.map((l) => (
            <Link key={l.code} href={`/locations/${l.code}`} className="card p-4 transition-shadow hover:shadow-md">
              <div className="flex items-center gap-2">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-50 text-blue-600 ring-1 ring-inset ring-blue-200">
                  <MapPin size={16} />
                </span>
                <div>
                  <div className="text-sm font-semibold text-slate-800">{l.label}</div>
                  <div className="text-[11px] text-slate-500">{formatNumber(l.totalParts)} parts</div>
                </div>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                <div>
                  <div className="text-slate-500">Total Qty</div>
                  <div className="font-medium text-slate-800">{formatNumber(l.totalQuantity)}</div>
                </div>
                <div>
                  <div className="text-slate-500">Stock Value</div>
                  <div className="font-medium text-slate-800">{formatCurrency(l.stockValue)}</div>
                </div>
                <div>
                  <div className="text-slate-500">Low Stock</div>
                  <div className="font-medium text-amber-600">{formatNumber(l.lowStock)}</div>
                </div>
                <div>
                  <div className="text-slate-500">Out of Stock</div>
                  <div className="font-medium text-rose-600">{formatNumber(l.outOfStock)}</div>
                </div>
              </div>
            </Link>
          ))}
    </div>
  );
}
