import { fetchDetections, fetchMissions, fetchTelemetry } from '../../lib/api';
import MapClientWrapper from '../../components/MapClientWrapper';
import AutoRefresh from '../../components/AutoRefresh';

export default async function MapPage() {
  const [detectionResult, telemetryResult, missionResult] = await Promise.all([
    fetchDetections(500),
    fetchTelemetry(1),
    fetchMissions(),
  ]);
  const detections = detectionResult ?? [];
  const latestTelemetry = telemetryResult?.[0] ?? null;
  const visibleMission = missionResult?.find((mission) => ['active', 'starting', 'uploaded', 'uploading', 'ready'].includes(mission.status))
    ?? missionResult?.find((mission) => mission.status === 'draft') ?? null;
  const allSourcesUnavailable = detectionResult === null && telemetryResult === null && missionResult === null;

  return (
    <div className="h-full flex flex-col">
      <AutoRefresh />
      <div className="p-2.5 bg-panel border-b border-line flex flex-wrap items-center justify-between gap-2 font-mono text-xs">
        <div className="flex items-center gap-2"><span className={'w-2 h-2 rounded-full ' + (latestTelemetry?.connected ? 'bg-green-500' : 'bg-orange-500')} /><h1 className="font-bold uppercase tracking-wider text-[13px]">Operational map · choose a focused view</h1></div>
        <div className="text-muted">{detections.length} STORED DETECTION RECORDS · {latestTelemetry?.vehicle_source?.toUpperCase() ?? 'NO VEHICLE SOURCE'}</div>
      </div>

      {allSourcesUnavailable && <div className="mx-3 mt-2 p-2 bg-orange-50 border border-orange-200 rounded text-orange-800 text-xs">Backend data is unavailable. The labelled presentation scenario remains available; live aircraft and detection layers are empty.</div>}
      <div className="flex-1 relative p-3">
        <MapClientWrapper detections={detections} latestTelemetry={latestTelemetry} mission={visibleMission} />
      </div>

      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 p-4 bg-panel border border-line rounded font-mono text-xs" aria-label="Map legend and live status">
        <div><div className="text-muted uppercase font-bold">STORED DETECTIONS</div><strong className="text-lg">{detections.length}</strong><p className="text-muted">Historical records returned by the backend</p></div>
        <div><div className="text-muted uppercase font-bold">LATEST VEHICLE SOURCE</div><strong className={latestTelemetry?.connected ? 'text-green-700' : 'text-orange-700'}>{latestTelemetry?.vehicle_source?.toUpperCase() ?? 'UNAVAILABLE'}</strong><p className="text-muted">Freshness and coordinates are shown in Live flight view</p></div>
        <div><div className="text-muted uppercase font-bold">PRESENTATION SECTOR</div><strong>19.0427005, 73.0203303</strong><p className="text-muted">Only visible when Response demo is selected</p></div>
        <div><div className="text-muted uppercase font-bold">FOCUSED LAYERS</div><strong>SELECT ABOVE MAP</strong><p className="text-muted">Aircraft, mission, detections, or isolated demo</p></div>
      </section>
    </div>
  );
}
