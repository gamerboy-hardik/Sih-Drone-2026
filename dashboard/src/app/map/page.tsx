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
        <div className="flex items-center gap-2"><span className={'w-2 h-2 rounded-full ' + (latestTelemetry?.connected ? 'bg-green-500 animate-pulse' : 'bg-orange-500')} /><h1 className="font-bold uppercase tracking-wider text-[13px]">Tactical geospatial map — full mission corridor view</h1></div>
        <div className="text-muted">{detections.length} DETECTIONS · {latestTelemetry?.connected ? 'LIVE AIRCRAFT FIX' : 'VEHICLE WAITING'}</div>
      </div>
      
      {allSourcesUnavailable ? (
        <div className="m-4 p-6 bg-red-50 border border-red-200 rounded text-red-700">Failed to load operational map data.</div>
      ) : (
        <div className="flex-1 relative p-3">
          <MapClientWrapper detections={detections} latestTelemetry={latestTelemetry} mission={visibleMission} />
        </div>
      )}

      <section className="grid grid-cols-2 md:grid-cols-4 gap-3 p-4 bg-panel border border-line rounded font-mono text-xs">
        <div><div className="text-muted uppercase font-bold">MISSION STATS</div><strong className="text-lg">12.6 KM²</strong><p className="text-muted">Raksha presentation survey area</p></div>
        <div><div className="text-muted uppercase font-bold">SEARCH PATTERN</div><strong>LAWNMOWER_GRID</strong><p className="text-muted">Venice Flood S&amp;R demo corridor</p></div>
        <div><div className="text-muted uppercase font-bold">FLEET STATUS</div><strong className="text-green-700">3 ACTIVE</strong><p className="text-muted">RAKSHA-01 / 02 / 03 · presentation</p></div>
        <div><div className="text-muted uppercase font-bold">TACTICAL OVERLAY</div><strong>LIVE + DEMO</strong><p className="text-muted">Real coordinates remain distinct from examples</p></div>
      </section>
    </div>
  );
}
