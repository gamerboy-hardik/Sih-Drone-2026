import Link from 'next/link';
import { Camera, Cpu, Eye, Zap } from 'lucide-react';
import { fetchDetections, fetchLauncherStatus, fetchMissions, fetchTelemetry, getEvidenceUrl, IS_CLOUD_DEPLOYMENT } from '../../lib/api';
import AutoRefresh from '../../components/AutoRefresh';

export default async function LiveOperationsPage() {
  const [detections, telemetry, missions, launcher] = await Promise.all([
    fetchDetections(10), fetchTelemetry(1), fetchMissions(), fetchLauncherStatus().catch(() => null),
  ]);
  const latest = telemetry?.[0] ?? null;
  const evidence = detections?.find((item) => item.evidence_image) ?? null;
  const imageUrl = evidence?.evidence_image ? getEvidenceUrl(evidence.evidence_image) : null;
  const mission = missions?.find((item) => ['ready', 'uploading', 'uploaded', 'starting', 'active'].includes(item.status));
  const cameraService = launcher?.services.find((service) => service.name === 'camera');
  const cameraState = cameraService?.state;
  const cameraMode = launcher?.config.camera.mode;
  const configuredCameraUrl = launcher?.config.camera.url ?? null;
  let cameraPreviewUrl: string | null = null;
  if (cameraMode === 'laptop_network' && configuredCameraUrl) {
    const previewUrl = new URL(configuredCameraUrl);
    previewUrl.pathname = '/shot.jpg';
    previewUrl.search = `frame=${encodeURIComponent(latest?.timestamp ?? cameraService?.updated_at ?? 'current')}`;
    cameraPreviewUrl = previewUrl.toString();
  }

  return (
    <div className="p-4 space-y-4 max-w-[1700px] mx-auto text-foreground">
      <AutoRefresh intervalMs={4000} />
      {IS_CLOUD_DEPLOYMENT && <div role="status" className="p-3 rounded border border-amber-300 bg-amber-50 text-amber-900 text-sm"><strong>Edge video is local.</strong> This cloud page can show evidence after an edge-to-cloud connection is configured. It cannot directly open private Pi or phone-camera IPs.</div>}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-panel border border-line p-3 rounded font-mono text-xs">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2"><span className={'w-2 h-2 rounded-full ' + (cameraState === 'running' ? 'bg-green-500' : 'bg-slate-400')} /><h1 className="text-xs font-bold uppercase tracking-wider">Vision and evidence review</h1></div>
          <div className="h-4 w-px bg-hover" />
          <div className="flex items-center gap-1.5"><span className="text-muted font-bold uppercase">Drone feed:</span><strong>{latest?.vehicle_source === 'px4_sitl' ? 'PX4-SITL' : latest?.vehicle_source ?? 'WAITING'}</strong></div>
        </div>
        <div className="flex items-center gap-2">
          <span className="px-2.5 py-1 rounded border bg-inset border-line text-secondary font-bold">{cameraState === 'running' ? 'CAMERA SERVICE RUNNING' : 'CAMERA NOT RUNNING'}</span>
          <span className="px-2.5 py-1 rounded border bg-inset border-line text-secondary font-bold">{evidence ? 'STORED EVIDENCE AVAILABLE' : 'NO STORED EVIDENCE'}</span>
          <Link href="/detections" className="px-3 py-1 bg-inset hover:bg-hover border border-line text-foreground rounded font-bold flex items-center gap-1.5"><Camera className="w-3.5 h-3.5 text-red-700" /> Evidence archive</Link>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <VisionPanel
          title="PRIMARY RGB OPTICS"
          icon={<Eye className="w-4 h-4 text-red-700" />}
          cameraPreviewUrl={cameraPreviewUrl}
          cameraRunning={cameraState === 'running'}
          imageUrl={imageUrl}
          label={cameraPreviewUrl ? 'PHONE CAMERA PREVIEW' : evidence ? evidence.person_count + ' PERSON OBJECT(S)' : 'WAITING FOR CAMERA'}
          detail={cameraPreviewUrl ? 'REFRESHES EVERY 4S · MJPEG RESERVED FOR AI' : evidence?.detection_id ?? 'No camera preview or evidence available'}
        />
        <VisionPanel
          title="THERMAL LWIR FLIR (PRESENTATION VIEW)"
          icon={<Zap className="w-4 h-4 text-red-700" />}
          imageUrl={imageUrl}
          label={evidence ? 'THERMAL CORRELATION' : 'NO SOURCE FRAME'}
          detail="Presentation visualization · not a live thermal sensor"
          thermal
        />
      </div>

      <div className="bg-panel border border-line rounded p-4 font-mono text-xs">
        <div className="grid grid-cols-2 md:grid-cols-6 gap-3 text-center border-b border-line pb-3 mb-3">
          <Readout label="ACTIVE DRONE" value={latest?.connected ? (latest.vehicle_source ?? 'CONNECTED').toUpperCase() : 'WAITING'} />
          <Readout label="MISSION ID" value={mission?.name ?? 'NO ACTIVE MISSION'} />
          <Readout label="GPS COORDINATES" value={latest?.latitude != null && latest?.longitude != null ? latest.latitude.toFixed(5) + ', ' + latest.longitude.toFixed(5) : 'UNAVAILABLE'} accent />
          <Readout label="ALTITUDE / SPEED" value={(latest?.relative_altitude_m?.toFixed(1) ?? '—') + 'm @ ' + (latest?.velocity_mps?.toFixed(1) ?? '—') + 'm/s'} />
          <Readout label="LAST STORED OBJECT COUNT" value={evidence ? String(evidence.person_count) : '—'} accent />
          <Readout label="FLIGHT MODE" value={latest?.flight_mode ?? 'UNAVAILABLE'} />
        </div>
        <div className="flex flex-wrap items-center justify-between text-muted gap-2">
          <div className="flex items-center gap-2"><Cpu className="w-3.5 h-3.5 text-red-700" /><span>Inference source: YOLO11n ONNX / durable Disaster evidence pipeline</span></div>
          <span className={latest?.connected ? 'text-green-700 font-bold' : 'text-orange-700 font-bold'}>{latest?.connected ? 'LATEST VEHICLE TELEMETRY' : 'WAITING FOR TELEMETRY'}</span>
        </div>
      </div>
    </div>
  );
}

function VisionPanel({ title, icon, cameraPreviewUrl, cameraRunning = false, imageUrl, label, detail, thermal = false }: {
  title: string; icon: React.ReactNode; cameraPreviewUrl?: string | null; cameraRunning?: boolean; imageUrl: string | null; label: string; detail: string; thermal?: boolean;
}) {
  return (
    <section className="bg-panel border border-line rounded overflow-hidden flex flex-col">
      <div className="p-3 bg-panel border-b border-line flex items-center justify-between font-mono text-xs">
        <div className="flex items-center gap-2">{icon}<span className="font-bold uppercase text-[13px]">{title}</span><span className="text-[11px] px-1.5 py-0.5 rounded bg-hover border border-line-strong text-secondary">{thermal ? 'ILLUSTRATION' : cameraPreviewUrl ? 'CAMERA SNAPSHOT' : imageUrl ? 'STORED EVIDENCE' : 'NO SOURCE'}</span></div>
        <div className={thermal ? 'text-orange-800 font-bold' : cameraRunning ? 'text-green-700 font-bold' : 'text-orange-700 font-bold'}>{thermal ? 'THERMAL EFFECT · SIMULATED' : cameraRunning ? 'CAMERA SERVICE RUNNING' : cameraPreviewUrl ? 'CAMERA SNAPSHOT URL' : imageUrl ? 'STORED EVIDENCE' : 'NO CAMERA OR EVIDENCE'}</div>
      </div>
      <div className="relative aspect-video bg-slate-950 overflow-hidden select-none flex items-center justify-center">
        {cameraPreviewUrl && !thermal ? (
          // The snapshot endpoint avoids a second long-lived MJPEG connection competing with inference.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={cameraPreviewUrl} alt="Current Android phone camera preview" className="absolute inset-0 w-full h-full object-contain bg-black" />
        ) : imageUrl ? <div className="absolute inset-0 bg-center bg-cover" style={{ backgroundImage: 'url(' + imageUrl + ')', filter: thermal ? 'grayscale(1) contrast(1.8) sepia(1) saturate(4) hue-rotate(320deg)' : undefined }} /> : <span className="relative z-10 text-slate-300 font-mono text-xs">NO IMAGE SOURCE</span>}
        {cameraPreviewUrl && !thermal && cameraRunning && <div className="absolute inset-0 pointer-events-none p-4 flex flex-col justify-between font-mono text-green-300 text-xs"><div className="flex justify-between z-10"><span className="bg-black/70 p-1.5 rounded">CAMERA PREVIEW · NO RECORDING</span><span className="bg-black/70 p-1.5 rounded">{detail}</span></div><div className="flex justify-between items-end z-10"><span className="bg-green-700 text-white font-bold px-1.5 py-0.5">{label}</span><span className="bg-black/70 p-1.5 rounded">NO INFERENCE OVERLAY</span></div></div>}
        {imageUrl && !cameraPreviewUrl && <span className="absolute top-3 left-3 bg-black/75 text-white font-mono text-[10px] px-2 py-1 rounded">STORED EVIDENCE · NOT A LIVE FRAME</span>}
        {thermal && imageUrl && <span className="absolute top-3 right-3 bg-black/75 text-white font-mono text-[10px] px-2 py-1 rounded">COLOR EFFECT ONLY · NO THERMAL SENSOR</span>}
      </div>
    </section>
  );
}

function Readout({ label, value, accent = false }: { label: string; value: string; accent?: boolean }) {
  return <div><div className="text-muted text-[11px] uppercase font-bold">{label}</div><div className={(accent ? 'text-green-700 ' : 'text-foreground ') + 'font-bold text-sm truncate'}>{value}</div></div>;
}
