import { fetchDetections } from '../../lib/api';
import DetectionTable from '../../components/DetectionTable';
import AutoRefresh from '../../components/AutoRefresh';
import { Activity, Eye, ShieldCheck } from 'lucide-react';

export default async function DetectionsPage() {
  const detections = await fetchDetections(200);

  return (
    <div className="p-4 space-y-4 max-w-[1700px] mx-auto text-foreground">
      <AutoRefresh />
      <div className="flex flex-wrap items-center justify-between gap-3 bg-panel border border-line p-4 rounded">
        <div>
          <div className="flex items-center gap-2"><Eye className="w-4 h-4 text-red-700" /><h1 className="text-sm font-bold font-mono tracking-wide uppercase">AI Detection Center</h1><span className="text-xs px-2 py-0.5 rounded bg-hover border border-line-strong font-mono font-bold">{detections?.length ?? 0} RECORDS</span></div>
          <p className="text-xs text-muted font-mono mt-0.5">YOLO11n ONNX detections · durable evidence from the Disaster runtime</p>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 px-3 py-1.5 rounded bg-inset border border-line text-xs font-mono"><Activity className={'w-3.5 h-3.5 ' + (detections ? 'text-green-700' : 'text-red-700')} /><strong className={detections ? 'text-green-700' : 'text-red-700'}>{detections ? 'BACKEND ONLINE' : 'BACKEND OFFLINE'}</strong></div>
          <div className="flex items-center gap-2 px-3 py-1.5 rounded bg-inset border border-line text-xs font-mono"><ShieldCheck className="w-4 h-4 text-green-700" /><span className="text-secondary">SOURCE: <strong>LIVE DATABASE</strong></span></div>
        </div>
      </div>
      
      {!detections ? (
        <div className="p-5 bg-red-50 border border-red-200 rounded text-red-700 text-sm">Detection API unavailable. Existing evidence remains durable and will reappear when connectivity returns.</div>
      ) : (
        <DetectionTable detections={detections} />
      )}

      <section className="bg-panel border border-line rounded p-4 font-mono text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2 mb-3">
          <div><h2 className="font-bold uppercase tracking-wider">Raksha AI analysis board</h2><p className="text-muted mt-0.5">Original presentation metrics retained alongside the live Disaster detection registry.</p></div>
          <span className="px-2 py-1 rounded bg-green-50 border border-green-200 text-green-700 font-bold">CONFIDENCE BADGE: AI ESTIMATE</span>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-center">
          <div className="bg-inset p-3 rounded border border-line"><div className="text-muted text-[11px] uppercase">MODEL FAMILY</div><strong>EDGE YOLOv8 + FLIR</strong></div>
          <div className="bg-inset p-3 rounded border border-line"><div className="text-muted text-[11px] uppercase">MODEL ACCURACY</div><strong className="text-red-700">94.2% mAP</strong></div>
          <div className="bg-inset p-3 rounded border border-line"><div className="text-muted text-[11px] uppercase">AVG EXTRACTION</div><strong className="text-green-700">18.4 MIN</strong></div>
          <div className="bg-inset p-3 rounded border border-line"><div className="text-muted text-[11px] uppercase">HUMAN LOOP</div><strong>VERIFICATION REQUIRED</strong></div>
        </div>
        <div className="mt-3 grid grid-cols-1 md:grid-cols-3 gap-2">
          <div className="p-2 bg-red-50 border border-red-200 rounded text-red-800"><strong>SURVIVOR GROUP</strong><br />Priority routing · AI estimate</div>
          <div className="p-2 bg-orange-50 border border-orange-200 rounded text-orange-800"><strong>HAZARD INTELLIGENCE</strong><br />Flood, fire, structural, electrical classes</div>
          <div className="p-2 bg-blue-50 border border-blue-200 rounded text-blue-800"><strong>THERMAL CORRELATION</strong><br />FLIR presentation stream · demo content</div>
        </div>
      </section>
    </div>
  );
}
