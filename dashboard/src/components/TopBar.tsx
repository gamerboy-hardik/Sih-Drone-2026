'use client';

import Link from 'next/link';
import { ChevronDown, WifiOff } from 'lucide-react';
import { useEffect, useState } from 'react';
import { fetchMissions, fetchSystemStatus } from '../lib/api';

type Health = Awaited<ReturnType<typeof fetchSystemStatus>>;

export default function TopBar() {
  const [time, setTime] = useState('');
  const [health, setHealth] = useState<Health | null>(null);
  const [mission, setMission] = useState('NO ACTIVE MISSION');
  const [showConnection, setShowConnection] = useState(false);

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

        <div className="relative hidden sm:block">
          <button onClick={() => setShowConnection((value) => !value)} className="flex items-center gap-1.5 bg-inset hover:bg-hover border border-line px-2.5 py-1 rounded text-xs font-mono transition-colors">
            <span className={`w-2 h-2 rounded-full ${vehicle?.connected ? 'bg-green-500' : 'bg-orange-500'}`} />
            <span className={`${vehicle?.connected ? 'text-green-700' : 'text-orange-700'} text-[13px] font-bold`}>
              {vehicle?.connected ? (vehicle.vehicle_source === 'px4_sitl' ? 'SIMULATION · PX4 SITL' : 'VEHICLE ONLINE') : online ? 'ONLINE · VEHICLE WAITING' : 'OFFLINE'}
            </span>
            <ChevronDown className="w-3 h-3 text-muted" />
          </button>
          {showConnection && (
            <div className="absolute top-full right-0 mt-1 w-72 bg-panel border border-line rounded shadow-2xl p-3 z-50 text-xs font-mono">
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
