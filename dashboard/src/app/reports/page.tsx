import { FileText } from 'lucide-react';
import { fetchDetections, fetchMissions, fetchSummary, fetchTelemetry } from '../../lib/api';
import ReportActions from '../../components/ReportActions';
import { formatUtcDateTime } from '../../lib/format';

export default async function ReportsPage() {
  const [summary, detections, missions, telemetry] = await Promise.all([
    fetchSummary(), fetchDetections(5), fetchMissions(), fetchTelemetry(1),
  ]);
  const vehicle = telemetry?.[0] ?? null;
  const activeMission = missions?.find((mission) => ['ready','uploading','uploaded','starting','active'].includes(mission.status)) ?? null;
  const report = {
    generated_at: new Date().toISOString(),
    source: 'Disaster live APIs',
    summary,
    vehicle,
    active_mission: activeMission,
    recent_detections: detections,
  };

  return (
    <div className="p-4 space-y-4 max-w-[1200px] mx-auto text-foreground font-mono text-xs">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-panel border border-line p-4 rounded">
        <div>
          <div className="flex items-center gap-2"><FileText className="w-4 h-4 text-red-700" /><h1 className="text-sm font-bold uppercase tracking-wider">Situation Report (SITREP) Dispatch</h1></div>
          <p className="text-xs text-muted mt-0.5 font-sans">Standardized incident response dossier grounded in current Disaster runtime data</p>
        </div>
        <ReportActions report={report} />
      </div>

      <div className="bg-panel border border-line p-6 md:p-8 rounded space-y-6 text-secondary print:bg-white print:text-black print:border-none">
        <div className="border-b border-line pb-4 flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="text-xs text-red-700 font-bold uppercase tracking-wide">Disaster Emergency Response Command</div>
            <h2 className="text-lg font-bold text-foreground uppercase font-sans mt-0.5">Incident Situation Report</h2>
            <div className="text-muted text-xs mt-1">OPERATION: <strong className="text-secondary">{activeMission?.name ?? 'NO ACTIVE MISSION'}</strong></div>
          </div>
          <div className="text-right text-[13px] space-y-0.5">
            <div>CLASSIFICATION: <span className="text-red-700 font-bold">TACTICAL / RESTRICTED</span></div>
            <div>DATA SOURCE: <span className="text-foreground font-bold">DISASTER LIVE API</span></div>
            <div>DATE & TIME: <span className="text-muted">{new Date().toUTCString()}</span></div>
          </div>
        </div>

        <ReportSection number="1" title="Executive operational summary">
          <p className="text-xs text-secondary font-sans leading-relaxed">
            The operational database contains <strong className="text-foreground">{summary?.total_detections ?? 0} durable detection events</strong> representing <strong className="text-red-700">{summary?.people_detected ?? 0} observed people</strong>. {summary?.detections_with_location ?? 0} events include valid ground coordinates. Evidence imagery and metadata remain independently durable during connectivity interruptions.
          </p>
          <p className="text-xs text-secondary font-sans leading-relaxed mt-2">
            {vehicle?.connected ? 'The ' + vehicle.vehicle_source + ' aircraft link is connected in ' + (vehicle.flight_mode ?? 'unknown') + ' mode with GPS status ' + (vehicle.gps_fix ?? 'unavailable') + '.' : 'Vehicle telemetry is unavailable; perception and stored evidence remain independently accessible.'}
          </p>
        </ReportSection>

        <ReportSection number="2" title="Key disaster metrics">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
            <Metric label="TOTAL SURVIVORS" value={String(summary?.people_detected ?? 0)} />
            <Metric label="DETECTION EVENTS" value={String(summary?.total_detections ?? 0)} alert />
            <Metric label="GEOLOCATED" value={String(summary?.detections_with_location ?? 0)} />
            <Metric label="MISSION STATE" value={activeMission?.status?.toUpperCase() ?? 'IDLE'} />
          </div>
        </ReportSection>

        <ReportSection number="3" title="Air squadron readiness summary">
          <div className="p-2 bg-inset rounded border border-line-strong flex flex-wrap items-center justify-between gap-2">
            <div><strong className="text-foreground">{vehicle?.vehicle_source?.toUpperCase() ?? 'AIRCRAFT'}</strong> — Status: <span className={vehicle?.connected ? 'text-green-700 font-bold' : 'text-orange-700 font-bold'}>{vehicle?.connected ? 'ACTIVE' : 'WAITING'}</span></div>
            <div className="text-secondary">Battery: <strong>{vehicle?.battery_percentage == null ? 'Unavailable' : vehicle.battery_percentage.toFixed(0) + '%'}</strong> | Alt: {vehicle?.relative_altitude_m == null ? 'Unavailable' : vehicle.relative_altitude_m.toFixed(1) + 'm'} | Mode: {vehicle?.flight_mode ?? 'Unavailable'}</div>
          </div>
          <div className="mt-2 p-2 bg-orange-50 border border-orange-200 rounded text-orange-800">Raksha multi-aircraft fleet entries remain presentation context; only the live Disaster vehicle above is operational data.</div>
        </ReportSection>

        <ReportSection number="4" title="Recent evidence index">
          <div className="space-y-1.5">
            {detections?.map((item) => <div key={item.detection_id} className="p-2 bg-inset rounded border border-line flex justify-between gap-3"><span><strong>{item.detection_id}</strong> · {item.person_count} person(s)</span><span>{item.latitude == null ? 'NO GPS' : 'GEOLOCATED'} · {formatUtcDateTime(item.timestamp)}</span></div>) ?? <div>Evidence API unavailable.</div>}
          </div>
        </ReportSection>

        <ReportSection number="5" title="Tactical recommendations & immediate next steps">
          <div className="mb-2 p-2 bg-orange-50 border border-orange-200 rounded text-orange-800 font-bold">PRESENTATION CONTEXT — HUMAN VALIDATION REQUIRED</div>
          <ul className="list-disc list-inside space-y-1 font-sans text-xs text-secondary">
            <li>Verify detection evidence, confidence, timestamp, and coordinate provenance before dispatch.</li>
            <li>Maintain the authenticated Pi control plane and durable evidence retry path.</li>
            <li>Use SITL missions for demonstration; physical Pixhawk startup remains monitor-only.</li>
          </ul>
        </ReportSection>
      </div>
    </div>
  );
}

function ReportSection({ number, title, children }: { number: string; title: string; children: React.ReactNode }) {
  return <section className="space-y-2"><h3 className="text-xs font-bold text-foreground uppercase tracking-wider flex items-center gap-2"><span className="w-1.5 h-1.5 bg-red-500 rounded-full" />{number}. {title}</h3>{children}</section>;
}

function Metric({ label, value, alert = false }: { label: string; value: string; alert?: boolean }) {
  return <div className={'bg-inset p-2.5 rounded border ' + (alert ? 'border-red-200' : 'border-line-strong')}><div className={(alert ? 'text-red-700' : 'text-muted') + ' text-xs'}>{label}</div><div className={(alert ? 'text-red-700' : 'text-foreground') + ' text-lg font-bold'}>{value}</div></div>;
}
