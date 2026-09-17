'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  LayoutDashboard, Boxes, ShoppingBag, ShoppingCart, Truck, PackageCheck,
  CheckCircle2, AlertTriangle, XCircle, MapPin, Clock, History,
  FileBarChart, FileText, MapPinned, Tags, Hash,
  Upload, Download, Settings, ScrollText, ArrowLeft, ClipboardList,
  CreditCard, FileStack, Users,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { useSession } from '@/hooks/useSession';
import { MODULE_SECTIONS, INVENTORY_SECTIONS, INVENTORY_PREFIXES, filterSectionsByRole } from '@/lib/permissions';

const ICON_MAP = {
  LayoutDashboard, Boxes, ShoppingBag, ShoppingCart, Truck, PackageCheck,
  CheckCircle2, AlertTriangle, XCircle, MapPin, Clock, History,
  FileBarChart, FileText, MapPinned, Tags, Hash,
  Upload, Download, Settings, ScrollText, ClipboardList,
  CreditCard, FileStack, Users,
};

export default function Sidebar({ mobileOpen, onClose }) {
  const pathname = usePathname();
  const { role } = useSession();

  const inventoryContext = INVENTORY_PREFIXES.some(
    (prefix) => pathname === prefix || pathname?.startsWith(`${prefix}/`)
  );
  const rawSections = inventoryContext ? INVENTORY_SECTIONS : MODULE_SECTIONS;
  const sections = filterSectionsByRole(rawSections, role);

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
                  const Icon = ICON_MAP[item.icon] || LayoutDashboard;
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
