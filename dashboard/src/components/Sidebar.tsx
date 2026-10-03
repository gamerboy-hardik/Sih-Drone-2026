'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import {
  Activity, BarChart3, ExternalLink, Eye, FileText, LayoutDashboard,
  Map, Navigation, Plane, Search, Settings, ShieldAlert, Users,
} from 'lucide-react';

const navItems = [
  { label: 'Overview', href: '/', icon: LayoutDashboard },
  { label: 'Live Disaster Map', href: '/map', icon: Map },
  { label: 'Drone Fleet', href: '/telemetry', icon: Plane, badge: 'LIVE' },
  { label: 'AI Detection Center', href: '/detections', icon: Eye },
  { label: 'Survivors', href: '/survivors', icon: Users },
  { label: 'Emergency Alerts', href: '/alerts', icon: ShieldAlert, badge: 'LIVE' },
  { label: 'Live Vision', href: '/live', icon: Activity },
  { label: 'Autonomous Nav', href: '/missions', icon: Navigation },
  { label: 'SITREP Reports', href: '/reports', icon: FileText },
  { label: 'System Analytics', href: '/status', icon: BarChart3 },
  { label: 'Edge AI Gateway', href: '/launcher', icon: Settings },
];

export default function Sidebar() {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);

  return (
    <aside className={`bg-shell border-r border-line flex flex-col justify-between transition-all duration-200 shrink-0 ${collapsed ? 'w-16 p-2' : 'w-full md:w-64 p-3.5'}`}>
      <div className="flex-1 space-y-3 overflow-y-auto">
        {!collapsed && <div className="text-xs text-muted uppercase font-bold tracking-wide px-2">Navigation</div>}
        <nav className="grid grid-cols-2 gap-1 md:block md:space-y-1" aria-label="Primary navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
            return (
              <Link
                key={`${item.label}-${item.href}`}
                href={item.href}
                className={`w-full flex items-center gap-2.5 px-3 py-3 rounded-md text-[13px] font-medium transition-colors ${active ? 'bg-hover text-foreground border border-line-strong shadow-inner font-semibold' : 'text-muted hover:text-foreground hover:bg-hover border border-transparent'}`}
                title={collapsed ? item.label : undefined}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-red-700' : 'text-muted'}`} />
                {!collapsed && (
                  <span className="flex-1 flex items-center justify-between overflow-hidden text-left">
                    <span className="truncate">{item.label}</span>
                    {item.badge && <span className="text-[10px] px-1.5 py-0.5 rounded font-mono font-bold bg-green-50 text-green-700 border border-green-200">{item.badge}</span>}
                  </span>
                )}
              </Link>
            );
          })}
          <a
            href="https://godlike.web.app"
            target="_blank"
            rel="noopener noreferrer"
            className="w-full flex items-center gap-2.5 px-3 py-3 rounded-md text-[13px] font-medium text-muted hover:text-foreground hover:bg-hover border border-transparent transition-colors"
            title={collapsed ? 'Video Search' : undefined}
          >
            <Search className="w-4 h-4 shrink-0 text-muted" />
            {!collapsed && <span className="flex-1 flex items-center justify-between"><span>Video Search</span><ExternalLink className="w-3 h-3" /></span>}
          </a>
        </nav>
      </div>

      {!collapsed && (
        <div className="mt-3 p-3.5 bg-panel border border-line rounded-lg">
          <div className="text-xs text-muted uppercase font-bold mb-2 tracking-tight">Mission system</div>
          <div className="space-y-2 text-[13px]">
            <div><div className="text-secondary">Data source</div><div className="font-mono font-bold text-foreground">DISASTER LIVE API</div></div>
            <div><div className="text-secondary">Flight safety</div><div className="font-mono font-bold text-green-700">MONITOR / GUARDED</div></div>
          </div>
        </div>
      )}

      <div className="pt-2 mt-2 border-t border-line">
        <button onClick={() => setCollapsed((value) => !value)} className="w-full flex items-center justify-center py-1 rounded hover:bg-hover text-muted hover:text-secondary text-xs font-mono transition-colors uppercase">
          {collapsed ? '→' : '← Collapse'}
        </button>
      </div>
    </aside>
  );
}
