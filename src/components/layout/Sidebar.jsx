'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  LayoutDashboard, Boxes, ShoppingBag, ShoppingCart, Truck, PackageCheck,
  CheckCircle2, AlertTriangle, XCircle, MapPin, Clock, History,
  FileBarChart, FileText, MapPinned, Tags, Hash,
  Upload, Download, Settings, ScrollText, ClipboardList,
  CreditCard, FileStack, Users,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { useSession } from '@/hooks/useSession';
import { MODULES, ADMIN_MODULE, getUserRoutes, hasUserManagementAccess } from '@/lib/permissions';

const ICON_MAP = {
  LayoutDashboard, Boxes, ShoppingBag, ShoppingCart, Truck, PackageCheck,
  CheckCircle2, AlertTriangle, XCircle, MapPin, Clock, History,
  FileBarChart, FileText, MapPinned, Tags, Hash,
  Upload, Download, Settings, ScrollText, ClipboardList,
  CreditCard, FileStack, Users,
};

const SECTION_ORDER = [
  { title: 'OTD', modules: ['otd', 'order', 'materialRequest'] },
  { title: 'FULFILLMENT', modules: ['invoice', 'payment', 'dispatch', 'delivery', 'allOrders'] },
  { title: 'INVENTORY', modules: ['inventory'] },
  { title: 'ADMINISTRATION', modules: ['admin'] },
];

export default function Sidebar({ mobileOpen, onClose }) {
  const pathname = usePathname();
  const { role, moduleAccess } = useSession();

  const user = { role, moduleAccess };
  const allowedRoutes = getUserRoutes(user);
  const showUserManagement = hasUserManagementAccess(user);

  // Build sections dynamically based on user permissions
  const sections = SECTION_ORDER.map(({ title, modules }) => {
    const items = modules
      .filter(m => {
        if (m === 'admin') return showUserManagement;
        return allowedRoutes.some(r => MODULES[m]?.routes?.includes(r));
      })
      .map(m => {
        const mod = m === 'admin' ? ADMIN_MODULE : MODULES[m];
        return {
          label: mod.label,
          // `href` (if defined) is the module's designated landing page —
          // e.g. Inventory opens the graph dashboard at /inventory/dashboard.
          // Modules without one fall back to their first authorized route.
          href: mod.href || mod.routes[0],
          icon: getModuleIcon(m),
          activePrefixes: mod.routes,
        };
      });
    return items.length > 0 ? { title, items } : null;
  }).filter(Boolean);

  // Collect all sidebar items across allowed sections
  const allItems = sections.flatMap(s => s.items);

  // Computes the route match score (length of matching prefix/href) for a sidebar item.
  const getItemMatchScore = (item) => {
    if (!pathname) return 0;
    if (item.excludes?.includes(pathname)) return 0;

    let maxScore = 0;

    if (pathname === item.href) {
      maxScore = Math.max(maxScore, item.href.length);
    } else if (item.href !== '/dashboard' && pathname.startsWith(`${item.href}/`)) {
      maxScore = Math.max(maxScore, item.href.length);
    }

    if (item.activePrefixes) {
      for (const p of item.activePrefixes) {
        if (pathname === p) {
          maxScore = Math.max(maxScore, p.length);
        } else if (p !== '/dashboard' && pathname.startsWith(`${p}/`)) {
          maxScore = Math.max(maxScore, p.length);
        }
      }
    }

    return maxScore;
  };

  // The item with the longest matching route/prefix wins (most specific route active)
  const maxScoreAcrossAllItems = Math.max(0, ...allItems.map(getItemMatchScore));

  const isActive = (item) => {
    if (!pathname) return false;
    const score = getItemMatchScore(item);
    return score > 0 && score === maxScoreAcrossAllItems;
  };

  function getModuleIcon(moduleKey) {
    const icons = {
      otd: 'LayoutDashboard',
      order: 'ShoppingBag',
      materialRequest: 'ClipboardList',
      allOrders: 'FileStack',
      invoice: 'FileText',
      payment: 'CreditCard',
      dispatch: 'Truck',
      delivery: 'PackageCheck',
      inventory: 'Boxes',
      admin: 'Users',
    };
    return icons[moduleKey] || 'LayoutDashboard';
  }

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