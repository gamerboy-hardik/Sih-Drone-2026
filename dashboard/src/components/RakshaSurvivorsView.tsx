'use client';

import Link from 'next/link';
import { AlertTriangle, Edit3, MapPin, Sparkles, Users } from 'lucide-react';
import { useState } from 'react';

type Survivor = { id: string; drone: string; priority: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW'; score: number; people: number; confidence: number; lat: number; lon: number; status: string; detected: string; hazards: string[]; notes: string };

const initialSurvivors: Survivor[] = [
  { id: 'S-014', drone: 'RAKSHA-01', priority: 'CRITICAL', score: 94, people: 4, confidence: 96, lat: 45.4422, lon: 12.3288, status: 'Detected', detected: '6 mins ago', hazards: ['Exposed 11kV line', 'Fast current water surge', 'Damaged residential roof'], notes: 'Family stranded on rooftop slab. Water level rising ~15cm/hr.' },
  { id: 'S-012', drone: 'RAKSHA-02', priority: 'CRITICAL', score: 89, people: 2, confidence: 93, lat: 45.4245, lon: 12.3432, status: 'Rescue Assigned', detected: '14 mins ago', hazards: ['Submerged vehicle trap', 'Water depth > 2.4m'], notes: 'Two individuals holding onto tree canopy above flooded street.' },
  { id: 'S-009', drone: 'RAKSHA-03', priority: 'CRITICAL', score: 84, people: 6, confidence: 88, lat: 45.4528, lon: 12.3105, status: 'Verified', detected: '21 mins ago', hazards: ['Unstable brick wall', 'Electrical spark discharge'], notes: 'Elderly care home upper floor. Signal beacon observed.' },
  { id: 'S-018', drone: 'RAKSHA-01', priority: 'HIGH', score: 78, people: 3, confidence: 91, lat: 45.4378, lon: 12.3215, status: 'Rescue Assigned', detected: '28 mins ago', hazards: ['Flood depth 1.2m', 'Debris blocking staircase'], notes: 'Second floor balcony occupants signalling for drinking water.' },
  { id: 'S-007', drone: 'RAKSHA-02', priority: 'HIGH', score: 72, people: 1, confidence: 85, lat: 45.4195, lon: 12.3350, status: 'Verified', detected: '36 mins ago', hazards: ['Heavy silt/mudflow'], notes: 'Single adult clinging to utility pylon platform.' },
  { id: 'S-002', drone: 'RAKSHA-03', priority: 'LOW', score: 42, people: 2, confidence: 95, lat: 45.4455, lon: 12.3050, status: 'Rescued', detected: '1 hr 15m ago', hazards: [], notes: 'SDRF Boat Unit 02 evacuated safely to relief camp.' },
];

export default function RakshaSurvivorsView() {
  const [survivors, setSurvivors] = useState(initialSurvivors);
  const [priority, setPriority] = useState('ALL');
  const filtered = survivors.filter((item) => priority === 'ALL' || item.priority === priority);
  return (
    <div className="p-4 space-y-4 max-w-[1700px] mx-auto text-foreground">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-panel border border-line p-4 rounded">
        <div><div className="flex items-center gap-2"><Users className="w-4 h-4 text-green-700" /><h1 className="text-sm font-bold font-mono tracking-wide uppercase">Survivor search & rescue triage</h1><span className="text-xs px-2 py-0.5 rounded bg-green-50 border border-green-200 text-green-700 font-mono font-bold">{survivors.length} TOTAL DETECTED</span></div><p className="text-xs text-muted font-mono mt-0.5">Raksha AI-prioritized survivor queue with responder override presentation controls</p></div>
        <select value={priority} onChange={(event) => setPriority(event.target.value)} className="bg-inset border border-line text-secondary py-1.5 px-2.5 rounded font-mono text-xs"><option value="ALL">All Priorities</option><option value="CRITICAL">Critical</option><option value="HIGH">High</option><option value="MEDIUM">Medium</option><option value="LOW">Low</option></select>
      </div>
      <div className="p-3 bg-orange-50 border border-orange-200 rounded text-orange-800 font-mono text-xs"><strong>PRESENTATION DATA</strong> · Original Raksha survivor triage examples are intentionally retained. Live Disaster evidence remains available in <Link href="/detections" className="underline font-bold">AI Detection Center</Link>.</div>
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {filtered.map((survivor) => {
          const critical = survivor.priority === 'CRITICAL';
          return <article key={survivor.id} className={'bg-panel border rounded overflow-hidden flex flex-col ' + (critical ? 'border-red-300 ring-1 ring-red-100' : 'border-line')}>
            <div className="p-3 bg-inset border-b border-line flex items-center justify-between font-mono text-xs"><div className="flex items-center gap-2"><strong className="text-sm">{survivor.id}</strong><span className={'text-[11px] px-2 py-0.5 rounded font-bold border ' + (critical ? 'bg-red-50 text-red-700 border-red-200 animate-pulse' : 'bg-orange-50 text-orange-700 border-orange-200')}>{survivor.priority}</span></div><span className="text-muted">{survivor.drone}</span></div>
            <div className="relative aspect-video bg-gradient-to-br from-slate-800 via-slate-700 to-cyan-900"><div className="absolute inset-[23%] border-2 border-green-400 border-dashed" /><span className="absolute top-2 left-2 bg-black/75 text-cyan-200 font-mono text-[11px] px-1.5 py-0.5">AI-GENERATED ILLUSTRATION · NOT LIVE FOOTAGE</span><span className="absolute bottom-2 left-2 bg-green-500 text-black font-bold text-[11px] px-1.5 py-0.5">SURVIVOR {survivor.confidence}%</span></div>
            <div className="p-3 flex-1 flex flex-col justify-between space-y-3 font-mono text-xs">
              <div className="bg-inset p-2.5 rounded border border-line"><div className="flex items-center justify-between mb-1"><span className="font-bold uppercase flex items-center gap-1"><Sparkles className="w-3 h-3 text-red-700" /> AI PRIORITY SCORE</span><strong className="text-base text-red-700">{survivor.score}/100</strong></div><div className="w-full bg-hover h-1.5 rounded-full overflow-hidden"><div className="h-full bg-red-600" style={{ width: survivor.score + '%' }} /></div><div className="grid grid-cols-2 gap-1 text-xs text-muted mt-2"><div>Count: <strong className="text-foreground">{survivor.people}</strong></div><div>Confidence: <strong className="text-green-700">{survivor.confidence}%</strong></div></div></div>
              <div><div className="text-[13px] text-secondary mb-1 flex items-center gap-1"><MapPin className="w-3 h-3" />LAT: {survivor.lat.toFixed(5)}° · LON: {survivor.lon.toFixed(5)}°</div><div className="space-y-1">{survivor.hazards.map((hazard) => <div key={hazard} className="flex items-center gap-1.5 text-xs text-orange-700 bg-orange-50 px-2 py-0.5 rounded border border-orange-200"><AlertTriangle className="w-3 h-3" />{hazard}</div>)}</div><p className="text-muted mt-2 font-sans">{survivor.notes}</p></div>
              <div className="pt-2 border-t border-line flex items-center justify-between gap-2"><select value={survivor.status} onChange={(event) => setSurvivors((items) => items.map((item) => item.id === survivor.id ? { ...item, status: event.target.value } : item))} className="bg-inset border border-line text-xs py-1 px-2 rounded font-bold"><option>Detected</option><option>Verified</option><option>Rescue Assigned</option><option>Rescued</option><option>Monitoring</option></select><button className="p-1 px-2 rounded bg-hover border border-line-strong text-secondary flex items-center gap-1 text-xs"><Edit3 className="w-3 h-3" /> Override</button></div>
            </div>
          </article>;
        })}
      </div>
    </div>
  );
}
