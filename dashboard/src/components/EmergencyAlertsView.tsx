'use client';

import { Bell, Check, ShieldAlert } from 'lucide-react';
import { useMemo, useState } from 'react';

type AlertStatus = 'NEW' | 'ACKNOWLEDGED' | 'ASSIGNED' | 'RESOLVED';
type AlertSeverity = 'CRITICAL' | 'HIGH' | 'WARNING' | 'INFO';
type AlertItem = { id: string; type: string; severity: AlertSeverity; message: string; recommendation: string; drone: string; status: AlertStatus; created: string };

const initialAlerts: AlertItem[] = [
  { id: 'ALT-101', type: 'SURVIVOR_CRITICAL', severity: 'CRITICAL', message: 'Possible survivors (4 people) stranded on collapsing rooftop near live 11kV line.', recommendation: 'Immediate rescue boat dispatch required. Coordinate power grid isolation.', drone: 'RAKSHA-01', status: 'NEW', created: '6 mins ago' },
  { id: 'ALT-102', type: 'FIRE_HAZARD', severity: 'CRITICAL', message: 'Electrical transformer fire erupting near Saidapet Sector C residential perimeter.', recommendation: 'Reroute drones to safe altitude. Notify fire station #4 and dispatch foam truck.', drone: 'RAKSHA-03', status: 'ACKNOWLEDGED', created: '12 mins ago' },
  { id: 'ALT-103', type: 'ELECTRICAL_LINE', severity: 'CRITICAL', message: 'Exposed live overhead conductor submerged in fast-flowing floodwater.', recommendation: 'Issue immediate emergency warning to boat rescue crews in Sector 2.', drone: 'RAKSHA-01', status: 'NEW', created: '8 mins ago' },
  { id: 'ALT-104', type: 'FLOOD_SURGE', severity: 'HIGH', message: 'Floodwater surge detected crossing planned emergency evacuation corridor.', recommendation: 'Reroute SDRF convoy through elevated GST Road interchange.', drone: 'RAKSHA-02', status: 'ASSIGNED', created: '18 mins ago' },
  { id: 'ALT-105', type: 'STRUCTURAL_COLLAPSE', severity: 'HIGH', message: 'Unstable masonry structure exhibiting 8.4° lean over rescue access lane.', recommendation: 'Barricade lane from both ends; mark as red zone on command map.', drone: 'RAKSHA-01', status: 'NEW', created: '25 mins ago' },
];

export default function EmergencyAlertsView() {
  const [alerts, setAlerts] = useState(initialAlerts);
  const [severity, setSeverity] = useState('ALL');
  const [status, setStatus] = useState('ALL');
  const filtered = useMemo(() => alerts.filter((alert) => (severity === 'ALL' || alert.severity === severity) && (status === 'ALL' || alert.status === status)), [alerts, severity, status]);
  const update = (id: string, next: AlertStatus) => setAlerts((items) => items.map((item) => item.id === id ? { ...item, status: next } : item));

  return (
    <div className="p-4 space-y-4 max-w-[1700px] mx-auto text-foreground font-mono text-xs">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-panel border border-line p-4 rounded">
        <div><div className="flex items-center gap-2"><Bell className="w-4 h-4 text-red-700" /><h1 className="text-sm font-bold uppercase tracking-wider">Real-time emergency alerts dispatch</h1><span className="text-xs px-2 py-0.5 rounded bg-red-50 border border-red-200 text-red-700 font-bold">{alerts.filter((item) => item.status === 'NEW').length} UNACKNOWLEDGED</span></div><p className="text-xs text-muted mt-0.5 font-sans">High-priority trigger feed for critical survivors, thermal anomalies, low-battery recalls, and structural breach</p></div>
        <div className="flex items-center gap-2"><select value={severity} onChange={(event) => setSeverity(event.target.value)} className="bg-inset border border-line text-secondary py-1.5 px-2.5 rounded"><option value="ALL">All Severities</option><option value="CRITICAL">Critical</option><option value="HIGH">High</option><option value="WARNING">Warning</option><option value="INFO">Info</option></select><select value={status} onChange={(event) => setStatus(event.target.value)} className="bg-inset border border-line text-secondary py-1.5 px-2.5 rounded"><option value="ALL">All Statuses</option><option value="NEW">New</option><option value="ACKNOWLEDGED">Acknowledged</option><option value="ASSIGNED">Assigned</option><option value="RESOLVED">Resolved</option></select></div>
      </div>
      <div className="p-3 bg-orange-50 border border-orange-200 rounded text-orange-800"><strong>PRESENTATION DATA</strong> · These Raksha emergency examples are intentionally retained alongside the live Disaster service alerts.</div>
      <div className="space-y-3">
        {filtered.map((alert) => {
          const critical = alert.severity === 'CRITICAL';
          return <article key={alert.id} className={'p-4 rounded border flex flex-col md:flex-row md:items-center justify-between gap-4 ' + (alert.status === 'RESOLVED' ? 'bg-shell border-line opacity-50' : critical ? 'bg-red-50 border-red-200' : 'bg-amber-50 border-amber-200')}>
            <div className="space-y-1.5 flex-1"><div className="flex flex-wrap items-center gap-2"><span className={'text-[11px] px-2 py-0.5 rounded font-bold uppercase ' + (critical ? 'bg-red-600 text-white' : 'bg-orange-600 text-white')}>{alert.severity}</span><strong className="text-sm">{alert.id}</strong><span className="text-muted">|</span><span className="text-red-700 font-bold">{alert.drone}</span><span className="text-muted">{alert.created}</span></div><p className="text-sm font-sans font-medium leading-snug">{alert.message}</p><div className="p-2 bg-inset rounded border border-line text-[13px] text-secondary"><strong className="text-red-700">RECOMMENDED ACTION:</strong> {alert.recommendation}</div></div>
            <div className="flex md:flex-col items-center md:items-end justify-between gap-2 shrink-0 pt-2 md:pt-0 border-t md:border-t-0 border-line"><span className={'text-xs px-2 py-0.5 rounded font-bold uppercase border ' + (alert.status === 'NEW' ? 'bg-red-50 text-red-700 border-red-200 animate-pulse' : 'bg-inset text-secondary border-line')}>STATUS: {alert.status}</span><div className="flex items-center gap-1.5">{alert.status === 'NEW' && <button onClick={() => update(alert.id, 'ACKNOWLEDGED')} className="px-3 py-1.5 bg-amber-50 border border-amber-200 text-amber-700 font-bold rounded">Acknowledge</button>}{alert.status === 'ACKNOWLEDGED' && <button onClick={() => update(alert.id, 'ASSIGNED')} className="px-3 py-1.5 bg-hover border border-line-strong font-bold rounded">Assign Team</button>}{alert.status !== 'RESOLVED' && <button onClick={() => update(alert.id, 'RESOLVED')} className="px-3 py-1.5 bg-green-50 border border-green-200 text-green-700 font-bold rounded flex items-center gap-1"><Check className="w-3.5 h-3.5" /> Resolve</button>}</div></div>
          </article>;
        })}
      </div>
      <div className="p-4 bg-panel border border-line rounded flex items-center gap-2 text-muted"><ShieldAlert className="w-4 h-4 text-red-700" />Raksha command examples preserved; live Disaster detection and launcher failures remain available on the Command Center and System Status pages.</div>
    </div>
  );
}
