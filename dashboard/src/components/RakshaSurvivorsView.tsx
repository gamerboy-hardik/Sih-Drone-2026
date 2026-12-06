'use client';

import Image from 'next/image';
import Link from 'next/link';
import { AlertTriangle, MapPin, RotateCcw, Sparkles, Users } from 'lucide-react';
import { useState } from 'react';

type PhotoReference = { src: string; alt: string; credit: string; href: string };
type Survivor = {
  id: string;
  drone: string;
  priority: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  score: number;
  people: number;
  confidence: number;
  lat: number;
  lon: number;
  status: string;
  detected: string;
  hazards: string[];
  notes: string;
  photo: PhotoReference;
};

const photos: PhotoReference[] = [
  {
    src: '/images/flood-rescue-fema.jpg',
    alt: 'FEMA water-rescue team navigating a flooded Oklahoma street',
    credit: 'Marvin Nauman / FEMA · public domain',
    href: 'https://commons.wikimedia.org/wiki/File:FEMA_-_32076_-_A_water_rescue_team_in_a_boat_searching_for_people_in_Oklahoma.jpg',
  },
  {
    src: '/images/flood-rescue-coast-guard.jpg',
    alt: 'U.S. Coast Guard crew evacuating people by boat through floodwater',
    credit: 'Petty Officer 3rd Class Brandon Giles / U.S. Coast Guard · public domain',
    href: 'https://commons.wikimedia.org/wiki/File:Coast_Guard_rescue_boat_in_2016_Baton_Rouge_Louisiana_flood.jpg',
  },
  {
    src: '/images/flood-rescue-bihar-unsplash.jpg',
    alt: 'People stranded by flooding in Bihar, India, travelling in a small boat',
    credit: 'Atul Pandey / Unsplash',
    href: 'https://unsplash.com/photos/a-group-of-people-in-a-boat-on-a-river-YNyw3bQYgG0',
  },
  {
    src: '/images/flood-rescue-jakarta-unsplash.jpg',
    alt: 'Jakarta rescue workers evacuating residents in an inflatable boat',
    credit: 'Iqro Rinaldi / Unsplash',
    href: 'https://unsplash.com/photos/rescue-workers-navigate-floodwaters-in-a-boat-_hlDpQwfQnY',
  },
];

const initialSurvivors: Survivor[] = [
  { id: 'S-014', drone: 'RAKSHA-01', priority: 'CRITICAL', score: 94, people: 4, confidence: 96, lat: 19.04375, lon: 73.02175, status: 'Detected', detected: 'Scenario example', hazards: ['Exposed 11kV line', 'Fast current water surge', 'Damaged residential roof'], notes: 'Illustrative triage case. Family stranded on rooftop slab. Water level rising ~15cm/hr.', photo: photos[0] },
  { id: 'S-012', drone: 'RAKSHA-02', priority: 'CRITICAL', score: 89, people: 2, confidence: 93, lat: 19.04285, lon: 73.02232, status: 'Rescue Assigned', detected: 'Scenario example', hazards: ['Submerged vehicle trap', 'Water depth > 2.4m'], notes: 'Illustrative triage case. Two individuals holding onto tree canopy above flooded street.', photo: photos[2] },
  { id: 'S-009', drone: 'RAKSHA-03', priority: 'CRITICAL', score: 84, people: 6, confidence: 88, lat: 19.04428, lon: 73.01975, status: 'Verified', detected: 'Scenario example', hazards: ['Unstable brick wall', 'Electrical spark discharge'], notes: 'Illustrative triage case. Elderly care home upper floor. Signal beacon observed.', photo: photos[1] },
  { id: 'S-018', drone: 'RAKSHA-01', priority: 'HIGH', score: 78, people: 3, confidence: 91, lat: 19.0408, lon: 73.02265, status: 'Rescue Assigned', detected: 'Scenario example', hazards: ['Flood depth 1.2m', 'Debris blocking staircase'], notes: 'Illustrative triage case. Second floor balcony occupants signalling for drinking water.', photo: photos[3] },
  { id: 'S-007', drone: 'RAKSHA-02', priority: 'HIGH', score: 72, people: 1, confidence: 85, lat: 19.04155, lon: 73.01895, status: 'Verified', detected: 'Scenario example', hazards: ['Heavy silt/mudflow'], notes: 'Illustrative triage case. Single adult clinging to utility pylon platform.', photo: photos[0] },
  { id: 'S-002', drone: 'RAKSHA-03', priority: 'LOW', score: 42, people: 2, confidence: 95, lat: 19.04095, lon: 73.01785, status: 'Rescued', detected: 'Scenario example', hazards: [], notes: 'Illustrative triage case. SDRF Boat Unit 02 evacuated safely to relief camp.', photo: photos[1] },
];

export default function RakshaSurvivorsView() {
  const [survivors, setSurvivors] = useState(initialSurvivors);
  const [priority, setPriority] = useState('ALL');
  const filtered = survivors.filter((item) => priority === 'ALL' || item.priority === priority);

  return (
    <div className="p-4 space-y-4 max-w-[1700px] mx-auto text-foreground">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-panel border border-line p-4 rounded">
        <div>
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-green-700" />
            <h1 className="text-sm font-bold font-mono tracking-wide uppercase">Survivor search &amp; rescue triage</h1>
            <span className="text-xs px-2 py-0.5 rounded bg-green-50 border border-green-200 text-green-700 font-mono font-bold">{survivors.length} PRESENTATION CASES</span>
          </div>
          <p className="text-xs text-muted font-mono mt-0.5">Example triage queue with responder override controls</p>
        </div>
        <select value={priority} onChange={(event) => setPriority(event.target.value)} className="bg-inset border border-line text-secondary py-1.5 px-2.5 rounded font-mono text-xs">
          <option value="ALL">All Priorities</option><option value="CRITICAL">Critical</option><option value="HIGH">High</option><option value="MEDIUM">Medium</option><option value="LOW">Low</option>
        </select>
      </div>

      <div className="p-3 bg-orange-50 border border-orange-200 rounded text-orange-800 font-mono text-xs">
        <strong>PRESENTATION SCENARIOS</strong> · These cases use real reference photos, not live camera evidence. Live detections are in the <Link href="/detections" className="underline font-bold">AI Detection Center</Link>.
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {filtered.map((survivor) => {
          const critical = survivor.priority === 'CRITICAL';
          return (
            <article key={survivor.id} className={'bg-panel border rounded overflow-hidden flex flex-col ' + (critical ? 'border-red-300 ring-1 ring-red-100' : 'border-line')}>
              <div className="p-3 bg-inset border-b border-line flex items-center justify-between font-mono text-xs">
                <div className="flex items-center gap-2">
                  <strong className="text-sm">{survivor.id}</strong>
                  <span className={'text-[11px] px-2 py-0.5 rounded font-bold border ' + (critical ? 'bg-red-50 text-red-700 border-red-200 animate-pulse' : 'bg-orange-50 text-orange-700 border-orange-200')}>{survivor.priority}</span>
                </div>
                <span className="text-muted">{survivor.drone}</span>
              </div>

              <div className="relative aspect-video overflow-hidden bg-slate-800">
                <Image src={survivor.photo.src} alt={survivor.photo.alt} fill sizes="(max-width: 768px) 100vw, (max-width: 1280px) 50vw, 33vw" className="object-cover" />
                <div className="absolute inset-0 bg-gradient-to-t from-black/65 via-transparent to-black/20" />
                <span className="absolute top-2 left-2 bg-black/75 text-white font-mono text-[10px] px-1.5 py-1">REAL REFERENCE PHOTO · NOT LIVE EVIDENCE</span>
                <span className="absolute bottom-2 left-2 bg-green-500 text-black font-bold text-[11px] px-1.5 py-0.5">SCENARIO CONFIDENCE {survivor.confidence}%</span>
              </div>
              <div className="px-3 py-1.5 border-b border-line text-[10px] text-muted font-mono">
                Photo: <a href={survivor.photo.href} target="_blank" rel="noreferrer" className="underline">{survivor.photo.credit}</a>
              </div>

              <div className="p-3 flex-1 flex flex-col justify-between space-y-3 font-mono text-xs">
                <div className="bg-inset p-2.5 rounded border border-line">
                  <div className="flex items-center justify-between mb-1"><span className="font-bold uppercase flex items-center gap-1"><Sparkles className="w-3 h-3 text-red-700" /> AI PRIORITY SCORE</span><strong className="text-base text-red-700">{survivor.score}/100</strong></div>
                  <div className="w-full bg-hover h-1.5 rounded-full overflow-hidden"><div className="h-full bg-red-600" style={{ width: survivor.score + '%' }} /></div>
                  <div className="grid grid-cols-2 gap-1 text-xs text-muted mt-2"><div>Count: <strong className="text-foreground">{survivor.people}</strong></div><div>Confidence: <strong className="text-green-700">{survivor.confidence}%</strong></div></div>
                </div>

                <div>
                  <div className="text-[13px] text-secondary mb-1 flex items-center gap-1"><MapPin className="w-3 h-3" />LAT: {survivor.lat.toFixed(5)}° · LON: {survivor.lon.toFixed(5)}°</div>
                  <div className="space-y-1">{survivor.hazards.map((hazard) => <div key={hazard} className="flex items-center gap-1.5 text-xs text-orange-700 bg-orange-50 px-2 py-0.5 rounded border border-orange-200"><AlertTriangle className="w-3 h-3" />{hazard}</div>)}</div>
                  <p className="text-muted mt-2 font-sans">{survivor.notes}</p>
                </div>

                <div className="pt-2 border-t border-line flex items-center justify-between gap-2">
                  <select value={survivor.status} onChange={(event) => setSurvivors((items) => items.map((item) => item.id === survivor.id ? { ...item, status: event.target.value } : item))} className="bg-inset border border-line text-xs py-1 px-2 rounded font-bold"><option>Detected</option><option>Verified</option><option>Rescue Assigned</option><option>Rescued</option><option>Monitoring</option></select>
                  <button type="button" onClick={() => setSurvivors((items) => items.map((item) => item.id === survivor.id ? { ...item, status: initialSurvivors.find((initial) => initial.id === item.id)?.status ?? 'Detected' } : item))} className="p-1 px-2 rounded bg-hover border border-line-strong text-secondary flex items-center gap-1 text-xs" aria-label={`Reset ${survivor.id} scenario status`}><RotateCcw className="w-3 h-3" /> Reset status</button>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
