'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  LayoutDashboard, Boxes, CheckCircle2, AlertTriangle, XCircle, ShoppingCart,
  MapPin, Clock, History, FileBarChart, FileText, MapPinned, Tags, Hash,
  Database, Upload, Download, Settings, ScrollText, ChevronDown,
} from 'lucide-react';
import { useState } from 'react';
import { cn } from '@/lib/utils/cn';

const NAV_SECTIONS = [
  {
    items: [{ label: 'Dashboard', href: '/dashboard', icon: LayoutDashboard }],
  },
  {
    title: 'INVENTORY',
    items: [
      { label: 'All Stock', href: '/inventory', icon: Boxes },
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

export default function Sidebar({ mobileOpen, onClose }) {
  const pathname = usePathname();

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
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600 font-bold text-white">IN</div>
          <div>
            <div className="text-sm font-semibold text-white">Inventory Manager</div>
            <div className="text-[11px] text-slate-400">Stock Management System</div>
          </div>
        </div>

        <nav className="px-3 py-4">
          {NAV_SECTIONS.map((section, i) => (
            <div key={i} className="mb-4">
              {section.title && (
                <div className="px-3 pb-1.5 pt-3 text-[11px] font-semibold tracking-wider text-slate-500">
                  {section.title}
                </div>
              )}
              <div className="space-y-0.5">
                {section.items.map((item) => {
                  const Icon = item.icon;
                  const active = pathname === item.href || (item.href !== '/dashboard' && pathname?.startsWith(item.href));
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
