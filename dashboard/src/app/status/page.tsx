import Link from 'next/link';
import { BarChart3 } from 'lucide-react';
import { fetchLauncherStatus, fetchSummary, fetchSystemStatus } from '../../lib/api';
import AutoRefresh from '../../components/AutoRefresh';

const labels: Record<string,string> = {
  raspberry_pi: 'Raspberry Pi', camera: 'Camera source', database: 'PostgreSQL / PostGIS', backend: 'Express backend', dashboard: 'Next.js dashboard', px4: 'PX4 runtime', vehicle: 'MAVLink vehicle', ai_detector: 'AI detector', evidence_pipeline: 'Evidence pipeline', telemetry: 'Telemetry worker', mission_worker: 'Mission worker',
};

export default async function StatusPage() {
  const [health, summary, launcher] = await Promise.all([
    fetchSystemStatus(), fetchSummary(), fetchLauncherStatus().catch(() => null),
  ]);
  const vehicle = health?.vehicle;
  const expectedServices = new Set(['database', 'backend', 'dashboard']);
  if (launcher?.config.camera.mode === 'laptop_network') {
    ['camera', 'ai_detector', 'evidence_pipeline'].forEach((name) => expectedServices.add(name));
  } else if (launcher?.config.camera.mode !== 'none') {
    ['raspberry_pi', 'camera', 'ai_detector', 'evidence_pipeline'].forEach((name) => expectedServices.add(name));
  }
  if (launcher?.config.vehicle.mode === 'px4_sitl') {
    ['px4', 'vehicle', 'telemetry', 'mission_worker'].forEach((name) => expectedServices.add(name));
  } else if (launcher?.config.vehicle.mode === 'px4_hardware') {
    ['raspberry_pi', 'vehicle', 'telemetry'].forEach((name) => expectedServices.add(name));
  }
  const requiredServices = launcher?.services.filter((service) => expectedServices.has(service.name)) ?? [];
  const running = requiredServices.filter((service) => service.state === 'running').length;
  const total = requiredServices.length;
  const readiness = total ? Math.round((running / total) * 100) : 0;

  return (
    <div className="p-4 space-y-4 max-w-[1700px] mx-auto text-foreground font-mono text-xs">
      <AutoRefresh intervalMs={5000} />
      <div className="flex flex-wrap items-center justify-between gap-3 bg-panel border border-line p-4 rounded">
        <div><div className="flex items-center gap-2"><BarChart3 className="w-4 h-4 text-red-700" /><h1 className="text-sm font-bold uppercase tracking-wider">Mission Analytics & System Status</h1></div><p className="text-xs text-muted mt-0.5 font-sans">Live infrastructure, fleet, detection, and mission-readiness analysis</p></div>
        <div className="flex items-center gap-3"><div className="px-3 py-1.5 rounded bg-inset border border-line">SERVICE READINESS: <strong className={readiness === 100 ? 'text-green-700' : 'text-orange-700'}>{readiness}%</strong></div><Link href="/launcher" className="px-3 py-1.5 rounded bg-red-600 text-white font-bold">OPEN SYSTEM CONTROL</Link></div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <AnalyticsPanel title="Service readiness distribution" note={running + '/' + total + ' RUNNING'}>
          <Bar label="Running" value={running} max={Math.max(total, 1)} color="bg-green-500" />
          <Bar label="Not running" value={Math.max(0, total - running)} max={Math.max(total, 1)} color="bg-red-500" />
          <Bar label="Backend / PostGIS" value={health?.status === 'online' && health?.database === 'online' ? 2 : health?.status === 'online' ? 1 : 0} max={2} color="bg-blue-500" />
        </AnalyticsPanel>
        <AnalyticsPanel title="Detection intelligence" note="LIVE DATABASE">
          <Bar label="People observed" value={Number(summary?.people_detected ?? 0)} max={Math.max(1, Number(summary?.people_detected ?? 0), Number(summary?.total_detections ?? 0))} color="bg-red-500" />
          <Bar label="Total events" value={Number(summary?.total_detections ?? 0)} max={Math.max(1, Number(summary?.total_detections ?? 0))} color="bg-orange-500" />
          <Bar label="Geolocated" value={Number(summary?.detections_with_location ?? 0)} max={Math.max(1, Number(summary?.total_detections ?? 0))} color="bg-green-500" />
        </AnalyticsPanel>
        <AnalyticsPanel title="Vehicle link state" note={vehicle?.vehicle_source?.toUpperCase() ?? 'UNAVAILABLE'}>
          <Bar label="Connection" value={vehicle?.connected ? 100 : 0} max={100} color="bg-green-500" />
          <div className="grid grid-cols-2 gap-2 mt-3"><Readout label="FLIGHT MODE" value={vehicle?.flight_mode ?? 'Unavailable'} /><Readout label="ARMED STATE" value={vehicle?.armed == null ? 'Unavailable' : vehicle.armed ? 'Armed' : 'Disarmed'} /><Readout label="GPS FIX" value={vehicle?.gps_fix ?? 'Unavailable'} /><Readout label="MISSION EXECUTION" value={health?.mission_execution_environment === 'px4_sitl' ? 'SITL enabled' : 'Locked'} /></div>
        </AnalyticsPanel>
        <AnalyticsPanel title="Safety posture" note="GUARDED">
          <div className="p-3 bg-green-50 border border-green-200 rounded text-green-800"><strong>Physical Pixhawk monitor-only</strong><p className="mt-1 text-green-800">Launcher startup cannot arm, take off, drive motors, or start an autonomous physical mission.</p></div>
          <div className="mt-3 p-3 bg-orange-50 border border-orange-200 rounded text-orange-800"><strong>Coordinate separation</strong><p className="mt-1 text-orange-800">Aircraft telemetry is not represented as a survivor ground coordinate.</p></div>
        </AnalyticsPanel>
      </div>

      <section className="bg-panel border border-line rounded overflow-hidden">
        <div className="p-3 border-b border-line flex justify-between gap-3"><strong className="uppercase tracking-wider">Launcher service matrix</strong><span className={launcher ? 'text-green-700 font-bold' : 'text-red-700 font-bold'}>{launcher ? 'AUTHENTICATED STATUS' : 'UNAVAILABLE'}</span></div>
        {launcher ? <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2 p-3">{launcher.services.map((service) => {
          const required = expectedServices.has(service.name);
          const safeBypass = !required && service.name === 'raspberry_pi';
          const stateLabel = safeBypass ? 'bypassed · ok' : required ? service.state : 'not required';
          const dotColor = safeBypass ? 'bg-green-500' : !required ? 'bg-slate-400' : service.state === 'running' ? 'bg-green-500' : service.state === 'failed' ? 'bg-red-500' : 'bg-orange-500';
          return (
            <div key={service.name} className={'p-2.5 border rounded flex items-start gap-2 ' + (safeBypass ? 'bg-green-50 border-green-200' : required ? 'bg-inset border-line' : 'bg-slate-50 border-slate-200 opacity-75')}>
              <span className={'w-2 h-2 mt-1 rounded-full shrink-0 ' + dotColor} />
              <div className="min-w-0 flex-1"><div className="flex justify-between gap-2"><strong>{labels[service.name] ?? service.name}</strong><span className={'uppercase ' + (safeBypass ? 'text-green-700 font-bold' : 'text-muted')}>{stateLabel}</span></div><p className={'text-[11px] mt-1 ' + (safeBypass ? 'text-green-800' : 'text-muted')}>{service.message}</p></div>
            </div>
          );
        })}</div> : <div className="p-6 text-red-700">Launcher API unavailable. Backend health remains independent.</div>}
      </section>
    </div>
  );
}

function AnalyticsPanel({ title, note, children }: { title: string; note: string; children: React.ReactNode }) {
  return <section className="bg-panel border border-line rounded p-4"><div className="text-xs font-bold uppercase mb-3 flex items-center justify-between"><span>{title}</span><span className="text-muted">{note}</span></div>{children}</section>;
}

function Bar({ label, value, max, color }: { label: string; value: number; max: number; color: string }) {
  const width = Math.max(0, Math.min(100, (value / max) * 100));
  return <div className="mb-3"><div className="flex justify-between mb-1"><span className="text-secondary">{label}</span><strong>{value}</strong></div><div className="h-2 bg-hover rounded overflow-hidden"><div className={'h-full ' + color} style={{ width: width + '%' }} /></div></div>;
}

function Readout({ label, value }: { label: string; value: string }) {
  return <div className="bg-inset p-2 border border-line rounded"><div className="text-[10px] text-muted">{label}</div><strong>{value}</strong></div>;
}
