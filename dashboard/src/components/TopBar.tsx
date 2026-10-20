'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronDown, CircleHelp, Eye, Play, ShieldCheck, WifiOff } from 'lucide-react';
import { useEffect, useState } from 'react';
import { fetchMissions, fetchSystemStatus } from '../lib/api';
import { navigationItemForPath } from '../lib/navigation';

type Health = Awaited<ReturnType<typeof fetchSystemStatus>>;

export default function TopBar() {
  const pathname = usePathname();
  const [time, setTime] = useState('');
  const [health, setHealth] = useState<Health | null>(null);
  const [mission, setMission] = useState('NO ACTIVE MISSION');
  const [showConnection, setShowConnection] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const currentPage = navigationItemForPath(pathname);
  const CurrentPageIcon = currentPage.icon;

  useEffect(() => {
    const update = () => setTime(new Date().toUTCString().replace('GMT', 'UTC'));
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const refresh = async () => {
      const [nextHealth, missions] = await Promise.all([fetchSystemStatus(), fetchMissions()]);
      setHealth(nextHealth);
      setMission(missions?.find((item) => item.status === 'active')?.name ?? 'NO ACTIVE MISSION');
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 10000);
    return () => window.clearInterval(timer);
  }, []);

  const online = health?.status === 'online';
  const vehicle = health?.vehicle;

  return (
    <header className="min-h-20 border-b border-line bg-panel text-foreground sticky top-0 z-[1100] flex flex-col justify-center px-4 py-3 md:px-6 shrink-0">
      {!online && health && (
        <div className="absolute top-full left-0 right-0 bg-red-50/95 border-b border-red-200 text-red-700 px-6 py-1 text-[13px] font-mono flex items-center gap-2 z-50">
          <WifiOff className="w-3.5 h-3.5 animate-pulse" />
          <strong>OFFLINE MODE:</strong><span>Backend health is unavailable; cached presentation surfaces remain visible.</span>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="flex flex-wrap items-center gap-3 md:gap-4">
          <div className="w-8 h-8 bg-red-600 rounded flex items-center justify-center font-bold text-white italic shrink-0">R</div>
          <div>
            <h1 className="text-lg md:text-xl font-bold tracking-tight leading-none text-foreground"><Link href="/">RAKSHA AI</Link></h1>
            <p className="text-[11px] md:text-xs text-secondary uppercase tracking-wide leading-tight mt-0.5">Autonomous Disaster Command Center</p>
          </div>
          <div className="hidden xl:block h-8 w-px bg-hover mx-2" />
          <div className="hidden xl:flex flex-col items-start">
            <span className="text-xs text-muted uppercase font-bold tracking-wider">System Status</span>
            <div className="flex items-center gap-2">
              <span className={`w-2 h-2 rounded-full ${online ? 'bg-green-500' : 'bg-red-500'}`} />
              <span className={`text-xs font-mono font-bold ${online ? 'text-green-700' : 'text-red-700'}`}>{online ? 'EDGE-AI ENABLED' : 'BACKEND OFFLINE'}</span>
            </div>
          </div>
          <div className="hidden lg:block h-8 w-px bg-hover mx-1" />
          <div className="hidden lg:flex flex-col items-start">
            <span className="text-xs text-muted uppercase font-bold tracking-wider">Active Mission</span>
            <span className="text-xs font-mono text-orange-700 font-medium truncate max-w-[230px]">{mission}</span>
          </div>
        </div>

        <div className="relative flex items-center gap-2 max-w-full">
          <button
            aria-label="Open operator guide"
            aria-expanded={showGuide}
            onClick={() => { setShowGuide((value) => !value); setShowConnection(false); }}
            className="flex items-center gap-1.5 bg-white hover:bg-blue-50 border border-line hover:border-blue-300 px-2.5 py-1.5 rounded text-xs font-mono font-bold text-secondary transition-colors"
          >
            <CircleHelp className="w-3.5 h-3.5 text-blue-700" />
            <span className="hidden sm:inline">PAGE GUIDE</span>
          </button>
          <button aria-label="Show live connectivity" aria-expanded={showConnection} onClick={() => { setShowConnection((value) => !value); setShowGuide(false); }} className="flex items-center gap-1.5 bg-inset hover:bg-hover border border-line px-2.5 py-1.5 rounded text-xs font-mono transition-colors">
            <span className={`w-2 h-2 rounded-full ${vehicle?.connected ? 'bg-green-500' : 'bg-orange-500'}`} />
            <span className={`${vehicle?.connected ? 'text-green-700' : 'text-orange-700'} max-w-[min(52vw,18rem)] truncate text-[11px] sm:text-[13px] font-bold`}>
              {vehicle?.connected ? (vehicle.vehicle_source === 'px4_sitl' ? 'SIMULATION · PX4 SITL' : 'VEHICLE ONLINE') : online ? 'ONLINE · VEHICLE WAITING' : 'OFFLINE'}
            </span>
            <ChevronDown className="w-3 h-3 text-muted" />
          </button>
          {showGuide && (
            <div className="absolute top-full right-0 mt-2 w-[26rem] max-w-[calc(100vw-2rem)] bg-panel border border-blue-200 rounded-lg shadow-2xl p-4 z-50 text-sm">
              <div className="flex items-start gap-3 pb-3 border-b border-line">
                <div className="w-9 h-9 rounded bg-blue-50 border border-blue-200 grid place-items-center shrink-0"><CurrentPageIcon className="w-4 h-4 text-blue-700" /></div>
                <div><div className="text-[10px] text-blue-700 font-mono font-bold tracking-widest">YOU ARE HERE</div><strong className="block text-foreground">{currentPage.label}</strong><p className="text-xs text-muted mt-1 leading-relaxed">{currentPage.description}</p></div>
              </div>
              <div className="grid gap-2 pt-3">
                <GuideStep icon={<Play />} title="1 · Start" copy="Use Edge AI Gateway to configure and start launcher-owned services." />
                <GuideStep icon={<Eye />} title="2 · Observe" copy="Confirm status, then inspect Fleet, Map, Vision and Detections." />
                <GuideStep icon={<ShieldCheck />} title="3 · Act safely" copy="Treat demo layers as examples. Verify live evidence before response or flight action." />
              </div>
            </div>
          )}
          {showConnection && (
            <div className="absolute top-full right-0 mt-1 w-72 max-w-[calc(100vw-2rem)] bg-panel border border-line rounded shadow-2xl p-3 z-50 text-xs font-mono">
              <div className="text-muted uppercase font-bold border-b border-line pb-2 mb-2">Live connectivity</div>
              <div className="flex justify-between"><span>Backend</span><strong className={online ? 'text-green-700' : 'text-red-700'}>{online ? 'ONLINE' : 'OFFLINE'}</strong></div>
              <div className="flex justify-between mt-2"><span>Vehicle</span><strong>{vehicle?.connected ? vehicle.flight_mode ?? 'CONNECTED' : 'WAITING'}</strong></div>
              <div className="mt-2 pt-2 border-t border-line text-muted">{time || 'UTC clock loading'}</div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}

function GuideStep({ icon, title, copy }: { icon: React.ReactNode; title: string; copy: string }) {
  return (
    <div className="grid grid-cols-[28px_1fr] gap-2.5 items-start p-2 rounded bg-inset border border-line">
      <span className="w-7 h-7 grid place-items-center text-blue-700 [&>svg]:w-3.5 [&>svg]:h-3.5">{icon}</span>
      <div><strong className="block text-xs text-foreground">{title}</strong><span className="text-[11px] text-muted leading-relaxed">{copy}</span></div>
    </div>
  );
}
