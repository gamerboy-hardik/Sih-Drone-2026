'use client';

import Link from 'next/link';
import { MapPin, Search, Sparkles } from 'lucide-react';
import { useMemo, useState } from 'react';
import { getEvidenceUrl, type DetectionRecord } from '../lib/api';

const timestampFormatter = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
  hour12: false, timeZone: 'UTC',
});

export default function DetectionTable({ detections }: { detections: DetectionRecord[] }) {
  const [query, setQuery] = useState('');
  const [location, setLocation] = useState<'all' | 'mapped' | 'unmapped'>('all');
  const filtered = useMemo(() => detections.filter((item) => {
    const matchesQuery = !query || [item.detection_id, item.source, item.camera].some((value) => value.toLowerCase().includes(query.toLowerCase()));
    const mapped = item.latitude !== null && item.longitude !== null;
    return matchesQuery && (location === 'all' || (location === 'mapped' ? mapped : !mapped));
  }), [detections, location, query]);

  return (
    <>
      <div className="bg-panel border border-line p-3 rounded font-mono text-xs space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative flex-1 min-w-[220px]">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search detection ID, source, or camera…" className="w-full pl-8 pr-3 py-1.5 bg-inset border border-line rounded text-foreground focus:outline-none focus:border-red-500" />
          </label>
          <div className="flex items-center gap-1 bg-inset p-1 rounded border border-line">
            {(['all', 'mapped', 'unmapped'] as const).map((value) => (
              <button key={value} onClick={() => setLocation(value)} className={'px-2.5 py-1 rounded font-bold uppercase transition-colors ' + (location === value ? 'bg-panel text-red-700 border border-line-strong' : 'text-muted border border-transparent')}>{value}</button>
            ))}
          </div>
          <span className="text-muted">{filtered.length} OF {detections.length} SHOWN</span>
        </div>
      </div>

      {!filtered.length ? <div className="p-8 text-center bg-panel border border-line rounded text-muted">No detections match the current filter.</div> : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((item) => {
            const mapped = item.latitude !== null && item.longitude !== null;
            return (
              <article key={item.detection_id} className="bg-panel border border-line rounded overflow-hidden flex flex-col hover:border-line-strong transition-all">
                <div className="p-3 bg-inset border-b border-line flex items-center justify-between font-mono text-xs">
                  <div className="flex items-center gap-2"><strong>{item.detection_id}</strong><span className="text-[11px] px-1.5 rounded font-bold uppercase bg-red-50 text-red-700 border border-red-200">PEOPLE · {item.person_count}</span></div>
                  <span className="text-muted">{item.source}</span>
                </div>
                <div className="relative aspect-video overflow-hidden bg-slate-950">
                  {item.evidence_image ? <div className="absolute inset-0 bg-center bg-cover" style={{ backgroundImage: 'url(' + getEvidenceUrl(item.evidence_image) + ')' }} /> : <div className="absolute inset-0 grid place-items-center text-slate-300 font-mono text-xs">NO EVIDENCE IMAGE</div>}
                  <div className="absolute inset-0 pointer-events-none border border-red-500/40 m-[18%]"><span className="absolute -top-5 left-0 bg-red-600 text-white text-[11px] font-bold font-mono px-1.5 py-0.5">PERSON DETECTION</span></div>
                  <div className="absolute top-2 left-2 bg-black/80 text-white font-mono text-[11px] px-1.5 py-0.5 rounded">RGB EVIDENCE · TRANSFERRED</div>
                </div>
                <div className="p-3 flex-1 flex flex-col justify-between space-y-2.5 font-mono text-xs">
                  <div><div className="text-sm font-sans font-bold mb-1">Person detection event</div><div className="text-[13px] text-muted">{timestampFormatter.format(new Date(item.timestamp))} UTC · Camera {item.camera}</div></div>
                  <div className="bg-inset p-2 rounded border border-line flex items-center justify-between">
                    <span className="text-muted flex items-center gap-1"><Sparkles className="w-3 h-3 text-red-700" /> Evidence state</span><strong className={item.evidence_image ? 'text-green-700' : 'text-orange-700'}>{item.evidence_image ? 'AVAILABLE' : 'MISSING'}</strong>
                  </div>
                  <div className="pt-2 border-t border-line flex items-center justify-between gap-3">
                    <span className="flex items-center gap-1 text-muted"><MapPin className="w-3 h-3" />{mapped ? item.latitude?.toFixed(5) + ', ' + item.longitude?.toFixed(5) : 'Location unavailable'}</span>
                    <Link href={'/detections/' + item.detection_id} className="p-1 px-2 bg-hover hover:bg-inset border border-line-strong text-foreground rounded font-bold">OPEN DETAIL →</Link>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </>
  );
}
