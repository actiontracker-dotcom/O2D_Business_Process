'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  LayoutDashboard, Boxes, Users, ShoppingBag, ShoppingCart, Truck, PackageCheck,
  CheckCircle2, AlertTriangle, XCircle, MapPin, Clock, History,
  FileBarChart, FileText, MapPinned, Tags, Hash,
  Upload, Download, Settings, ScrollText, ArrowLeft, ClipboardList,
  CreditCard, FileStack,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';

const MODULE_SECTIONS = [
  {
    title: 'OTD',
    items: [
      { label: 'OTD Dashboard', href: '/otd-dashboard', icon: LayoutDashboard },
      { label: 'Orders', href: '/orders', icon: ShoppingBag },
      { label: 'Material Requests', href: '/orders/material-requests', icon: ClipboardList },
    ],
  },
  {
    title: 'PROCUREMENT',
    items: [
      { label: 'Purchase Orders', href: '/purchase-orders', icon: ShoppingCart },
      { label: 'OEM Orders', href: '/oem-orders', icon: FileStack },
    ],
  },
  {
    title: 'FULFILLMENT',
    items: [
      { label: 'Invoices', href: '/invoices', icon: FileText },
      { label: 'Payments', href: '/payments', icon: CreditCard },
      { label: 'Dispatch', href: '/dispatch', icon: Truck },
      { label: 'Delivery', href: '/delivery', icon: PackageCheck },
    ],
  },
  {
    title: 'INVENTORY',
    items: [
      { label: 'Inventory', href: '/inventory/dashboard', icon: Boxes },
    ],
  },
];

const INVENTORY_SECTIONS = [
  {
    title: 'INVENTORY',
    items: [
      { label: 'Dashboard', href: '/inventory/dashboard', icon: LayoutDashboard },
      { label: 'All Stock', href: '/inventory', icon: Boxes, excludes: ['/inventory/dashboard'] },
      { label: 'In Stock', href: '/inventory/in-stock', icon: CheckCircle2 },
      { label: 'Low Stock', href: '/inventory/low-stock', icon: AlertTriangle },
      { label: 'Out of Stock', href: '/inventory/out-of-stock', icon: XCircle },
      { label: 'Need to Order', href: '/inventory/need-to-order', icon: ShoppingCart },
    ],
  },
  {
    title: 'LOCATIONS',
    items: [
      { label: 'A - Raipur', href: '/locations/A', icon: MapPin },
      { label: 'B - Raigarh', href: '/locations/B', icon: MapPin },
      { label: 'C - Ambikapur', href: '/locations/C', icon: MapPin },
      { label: 'D - Satna', href: '/locations/D', icon: MapPin },
    ],
  },
  {
    title: 'PURCHASE',
    items: [
      { label: 'Pending Orders (HO)', href: '/purchase/pending-orders', icon: Clock },
      { label: 'Reorder Required', href: '/purchase/reorder', icon: ShoppingCart },
      { label: 'Purchase History', href: '/purchase/history', icon: History },
    ],
  },
  {
    title: 'REPORTS',
    items: [
      { label: 'Stock Report', href: '/reports/stock', icon: FileBarChart },
      { label: 'Location Report', href: '/reports/location', icon: MapPinned },
      { label: 'Stock Value Report', href: '/reports/value', icon: FileBarChart },
      { label: 'Group Report', href: '/reports/group', icon: FileText },
      { label: 'HSN Report', href: '/reports/hsn', icon: Hash },
      { label: 'Aging Report', href: '/reports/aging', icon: Clock },
    ],
  },
  {
    title: 'MASTERS',
    items: [
      { label: 'Groups', href: '/masters/groups', icon: Tags },
      { label: 'Sub Groups', href: '/masters/subgroups', icon: Tags },
      { label: 'Locations', href: '/masters/locations', icon: MapPinned },
      { label: 'HSN Codes', href: '/masters/hsn', icon: Hash },
    ],
  },
  {
    title: 'ADMIN',
    items: [
      { label: 'Import Data', href: '/admin/import', icon: Upload },
      { label: 'Export Data', href: '/admin/export', icon: Download },
      { label: 'Settings', href: '/admin/settings', icon: Settings },
      { label: 'Activity Logs', href: '/admin/activity-logs', icon: ScrollText },
    ],
  },
];

const INVENTORY_PREFIXES = ['/inventory', '/locations', '/purchase', '/reports', '/masters', '/admin'];

export default function Sidebar({ mobileOpen, onClose }) {
  const pathname = usePathname();

  const inventoryContext = INVENTORY_PREFIXES.some(
    (prefix) => pathname === prefix || pathname?.startsWith(`${prefix}/`)
  );
  const sections = inventoryContext ? INVENTORY_SECTIONS : MODULE_SECTIONS;

  const isActive = (item) => {
    if (!pathname) return false;
    if (item.excludes?.includes(pathname)) return false;
    return pathname === item.href || (item.href !== '/dashboard' && pathname.startsWith(`${item.href}/`));
  };

  return (
    <>
      {mobileOpen && (
        <div className="fixed inset-0 z-30 bg-slate-900/50 lg:hidden" onClick={onClose} />
      )}
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-40 w-[264px] shrink-0 overflow-y-auto bg-navy-900 text-slate-200 transition-transform lg:static lg:translate-x-0',
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        )}
      >
        <div className="flex h-16 items-center gap-2 border-b border-white/10 px-5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-600 font-bold text-white">OT</div>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold text-white">OTD</div>
            <div className="truncate text-[11px] leading-tight text-slate-400">
              Order to Deliver
              <br />
              Business Management System
            </div>
          </div>
        </div>

        {inventoryContext && (
          <div className="border-b border-white/10 px-3 pt-3">
            <Link
              href="/dashboard"
              onClick={onClose}
              className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-slate-300 transition-colors hover:bg-white/5 hover:text-white"
            >
              <ArrowLeft size={16} className="text-slate-400" />
              Back to Dashboard
            </Link>
          </div>
        )}

        <nav className="px-3 py-4">
          {sections.map((section, i) => (
            <div key={i} className="mb-4">
              {section.title && (
                <div className="px-3 pb-1.5 pt-3 text-[11px] font-semibold tracking-wider text-slate-500">
                  {section.title}
                </div>
              )}
              <div className="space-y-0.5">
                {section.items.map((item) => {
                  const Icon = item.icon;
                  if (item.disabled) {
                    return (
                      <div
                        key={item.label}
                        className="flex cursor-not-allowed items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-slate-500"
                      >
                        <Icon size={16} className="text-slate-600" />
                        <span className="flex-1 truncate">{item.label}</span>
                        <span className="rounded bg-white/5 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-slate-500">
                          Soon
                        </span>
                      </div>
                    );
                  }
                  const active = isActive(item);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={onClose}
                      className={cn(
                        'flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors',
                        active
                          ? 'bg-blue-600/15 text-white ring-1 ring-inset ring-blue-500/30'
                          : 'text-slate-300 hover:bg-white/5 hover:text-white'
                      )}
                    >
                      <Icon size={16} className={active ? 'text-blue-400' : 'text-slate-400'} />
                      <span className="truncate">{item.label}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>
      </aside>
    </>
  );
}