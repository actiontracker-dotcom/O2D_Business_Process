import Link from 'next/link';
import { Boxes, Users, ShoppingBag, ShoppingCart, Truck, PackageCheck, ArrowRight } from 'lucide-react';
import AppShell from '@/components/layout/AppShell';

const MODULES = [
  { name: 'OTD Dashboard', description: 'Business KPIs, workflow pipeline, and filters', href: '/otd-dashboard', icon: Boxes, active: true },
  { name: 'Inventory', description: 'Stock dashboard, parts, and inventory reports', href: '/inventory/dashboard', icon: Boxes, active: true },
  { name: 'Account', description: 'Customers and receivable management', icon: Users, active: false },
  { name: 'Orders', description: 'Sales and customer order workflow', href: '/orders', icon: ShoppingBag, active: true },
  { name: 'Purchase', description: 'Purchase orders and procurement', href: '/purchase-orders', icon: ShoppingCart, active: true },
  { name: 'Dispatch', description: 'Dispatch and shipment planning', href: '/dispatch', icon: Truck, active: true },
  { name: 'Delivery', description: 'Delivery tracking and status', href: '/delivery', icon: PackageCheck, active: true },
];

export default function MainDashboardPage() {
  return (
    <AppShell title="Dashboard">
      <div className="mb-6">
        <h2 className="text-xl font-semibold text-slate-800">OTD</h2>
        <p className="text-sm font-medium text-slate-600">Order to Deliver</p>
        <p className="text-xs text-slate-500">Business Management System</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {MODULES.map((module) => {
          const Icon = module.icon;
          if (module.active) {
            return (
              <Link
                key={module.name}
                href={module.href}
                className="card group flex flex-col gap-4 p-5 transition-shadow hover:shadow-md"
              >
                <div className="flex items-start justify-between">
                  <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-blue-600/10 text-blue-600">
                    <Icon size={22} />
                  </div>
                  <ArrowRight size={18} className="text-slate-300 transition-colors group-hover:text-blue-600" />
                </div>
                <div>
                  <div className="font-semibold text-slate-800">{module.name}</div>
                  <div className="mt-0.5 text-xs text-slate-500">{module.description}</div>
                </div>
              </Link>
            );
          }
          return (
            <div
              key={module.name}
              className="card flex cursor-not-allowed flex-col gap-4 p-5 opacity-60"
            >
              <div className="flex items-start justify-between">
                <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-slate-100 text-slate-400">
                  <Icon size={22} />
                </div>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-slate-500">
                  Coming Soon
                </span>
              </div>
              <div>
                <div className="font-semibold text-slate-800">{module.name}</div>
                <div className="mt-0.5 text-xs text-slate-500">{module.description}</div>
              </div>
            </div>
          );
        })}
      </div>
    </AppShell>
  );
}