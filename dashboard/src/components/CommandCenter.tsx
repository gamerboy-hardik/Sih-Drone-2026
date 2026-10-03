'use client';

import Link from 'next/link';
import { AlertTriangle, ArrowRight, Battery, MapPin, Plane, Radio, ShieldAlert, Sparkles, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  fetchDetections, fetchLauncherStatus, fetchMissions, fetchSummary, fetchSystemStatus, fetchTelemetry,
  type DetectionRecord, type LauncherStatus, type MissionRecord, type VehicleTelemetryRecord,
} from '../lib/api';
import MapClientWrapper from './MapClientWrapper';

type Summary = {
  total_detections?: number | string;
  people_detected?: number | string;
  active_missions?: number | string;
  detections_with_location?: number | string;
} | null;
type Health = Awaited<ReturnType<typeof fetchSystemStatus>>;

interface Props {
  initialSummary: Summary;
  initialDetections: DetectionRecord[];
  initialTelemetry: VehicleTelemetryRecord | null;
  initialMissions: MissionRecord[];
  initialHealth: Health;
  initialLauncher: LauncherStatus | null;
}

const activeStates: MissionRecord['status'][] = ['ready', 'uploading', 'uploaded', 'starting', 'active'];
const numeric = (value: string | number | undefined) => Number(value ?? 0);
const timeFormatter = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZone: 'UTC',
});

export default function CommandCenter(props: Props) {
  const [summary, setSummary] = useState(props.initialSummary);
  const [detections, setDetections] = useState(props.initialDetections);
  const [telemetry, setTelemetry] = useState(props.initialTelemetry);
  const [missions, setMissions] = useState(props.initialMissions);
  const [health, setHealth] = useState(props.initialHealth);
  const [launcher, setLauncher] = useState(props.initialLauncher);

  useEffect(() => {
    const refresh = async () => {
      const [nextSummary, nextDetections, nextTelemetry, nextMissions, nextHealth, nextLauncher] = await Promise.all([
        fetchSummary(), fetchDetections(8), fetchTelemetry(1), fetchMissions(), fetchSystemStatus(),
        fetchLauncherStatus().catch(() => null),
      ]);
      if (nextSummary) setSummary(nextSummary);
      if (nextDetections) setDetections(nextDetections);
      if (nextTelemetry) setTelemetry(nextTelemetry[0] ?? null);
      if (nextMissions) setMissions(nextMissions);
      setHealth(nextHealth);
      if (nextLauncher) setLauncher(nextLauncher);
    };
    const timer = window.setInterval(() => void refresh(), 5000);
    return () => window.clearInterval(timer);
  }, []);

  const activeMission = missions.find((mission) => activeStates.includes(mission.status)) ?? null;
  const vehicle = telemetry ?? health?.vehicle ?? null;
  const services = launcher?.services ?? [];
  const failedServices = services.filter((service) => service.state === 'failed' || service.state === 'degraded');
  const liveVehicle = vehicle?.connected === true;
  const ai = services.find((service) => service.name === 'ai_detector');
  const camera = services.find((service) => service.name === 'camera');
  const evidence = services.find((service) => service.name === 'evidence_pipeline');
  const metrics = [
    { label: 'ACTIVE DRONES', value: liveVehicle ? '1' : '0', suffix: '/1 ONLINE', icon: Plane, tone: 'green', width: liveVehicle ? '100%' : '0%', href: '/telemetry' },
    { label: 'SURVIVORS', value: numeric(summary?.people_detected), suffix: numeric(summary?.total_detections) + ' EVENTS', icon: Users, tone: 'green', width: Math.min(100, numeric(summary?.people_detected) * 10) + '%', href: '/detections' },
    { label: 'AI PERCEPTION', value: ai?.state === 'running' ? 'LIVE' : (ai?.state ?? 'WAIT'), suffix: camera ? 'CAM ' + camera.state : 'NO STATUS', icon: ShieldAlert, tone: ai?.state === 'running' ? 'red' : 'orange', width: ai?.state === 'running' ? '100%' : '35%', href: '/status' },
    { label: 'GEO DETECTIONS', value: numeric(summary?.detections_with_location), suffix: 'MAPPED', icon: MapPin, tone: 'orange', width: Math.min(100, numeric(summary?.detections_with_location) * 12) + '%', href: '/map' },
    { label: 'ACTIVE MISSIONS', value: numeric(summary?.active_missions), suffix: activeMission?.environment?.toUpperCase() ?? 'IDLE', icon: Radio, tone: 'blue', width: activeMission ? '70%' : '0%', href: '/missions' },
    { label: 'SYSTEM ALERTS', value: failedServices.length, suffix: failedServices.length ? 'ACTION' : 'NOMINAL', icon: AlertTriangle, tone: failedServices.length ? 'red' : 'green', width: failedServices.length ? '80%' : '12%', href: '/status' },
  ];

  return (
    <div className="p-4 md:p-6 space-y-6 max-w-[1700px] mx-auto text-foreground">
      <div className="grid grid-cols-2 sm:grid-cols-3 min-[1600px]:grid-cols-6 gap-3">
        {metrics.map((metric) => {
          const Icon = metric.icon;
          const color = metric.tone === 'red' ? 'text-red-700' : metric.tone === 'orange' ? 'text-orange-700' : metric.tone === 'blue' ? 'text-blue-700' : 'text-green-700';
          const bar = metric.tone === 'red' ? 'bg-red-600' : metric.tone === 'orange' ? 'bg-orange-500' : metric.tone === 'blue' ? 'bg-blue-500' : 'bg-green-500';
          return (
            <Link key={metric.label} href={metric.href} className="bg-panel border border-line hover:border-line-strong p-4 rounded-md transition-colors group">
              <div className="flex items-center justify-between gap-2 text-muted text-xs uppercase font-bold tracking-wide mb-1"><span>{metric.label}</span><Icon className={'w-3.5 h-3.5 ' + color} /></div>
              <div className="flex items-baseline gap-1.5"><span className={'text-2xl font-bold font-mono ' + color}>{metric.value}</span><span className="text-[11px] text-muted font-mono font-bold">{metric.suffix}</span></div>
              <div className="w-full h-1 bg-hover mt-2 rounded overflow-hidden"><div className={'h-full ' + bar} style={{ width: metric.width }} /></div>
            </Link>
          );
        })}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <section className="xl:col-span-8 min-w-0 bg-panel border border-line rounded overflow-hidden flex flex-col min-h-[560px]">
          <div className="p-3 bg-panel border-b border-line flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2"><span className="w-2 h-2 rounded-full bg-green-500" /><h2 className="text-xs font-bold font-mono uppercase tracking-wider">Live disaster tactical map — operational data</h2></div>
            <Link href="/map" className="text-secondary hover:text-foreground flex items-center gap-1 text-xs font-mono font-bold uppercase">Expand map view <ArrowRight className="w-3 h-3" /></Link>
          </div>
          <div className="flex-1 relative"><MapClientWrapper detections={detections} latestTelemetry={telemetry} mission={activeMission} /></div>
        </section>

        <aside className="xl:col-span-4 min-w-0 space-y-4 flex flex-col">
          <section className="bg-panel border border-line rounded p-3.5 flex-1 flex flex-col">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-line mb-2.5">
              <div className="flex items-center gap-2"><ShieldAlert className="w-4 h-4 text-red-700" /><span className="text-xs font-bold font-mono uppercase tracking-wider">Emergency alerts feed</span></div>
              <Link href="/status" className="text-xs font-mono text-secondary hover:text-foreground uppercase font-bold">View all ({failedServices.length})</Link>
            </div>
            <div className="space-y-2 flex-1 overflow-y-auto max-h-[270px] pr-1">
              {failedServices.length ? failedServices.map((service) => (
                <div key={service.name} className="p-2.5 rounded-r text-xs bg-inset border-l-2 border-red-600">
                  <div className="flex justify-between gap-2 mb-1"><span className="text-[11px] px-1.5 rounded font-bold uppercase bg-red-50 text-red-700 border border-red-200">{service.state} · {service.name}</span><span className="text-muted">{timeFormatter.format(new Date(service.updated_at))} UTC</span></div>
                  <p className="text-[13px] font-medium text-foreground leading-snug">{service.message}</p>
                </div>
              )) : <div className="p-3 rounded-r bg-inset border-l-2 border-green-600 text-[13px] text-secondary">No failed or degraded launcher services.</div>}
              <div className="p-2.5 rounded-r text-xs bg-inset border-l-2 border-orange-500">
                <div className="flex justify-between gap-2 mb-1"><span className="text-[11px] px-1.5 rounded font-bold uppercase bg-orange-50 text-orange-700 border border-orange-200">Presentation scenario</span><span className="text-muted">RAKSHA DEMO</span></div>
                <p className="text-[13px] font-medium text-foreground">Flood-sector triage and emergency broadcast remain available as presentation context.</p>
              </div>
            </div>
          </section>

          <section className="bg-panel border border-line rounded p-3.5">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-line mb-2">
              <div className="flex items-center gap-1.5"><Sparkles className="w-3.5 h-3.5 text-red-700" /><span className="text-xs font-bold font-mono uppercase tracking-wider">AI rescue priority queue</span></div>
              <span className="text-[11px] font-mono text-green-700 bg-inset px-1.5 py-0.5 rounded border border-line">LIVE DETECTIONS</span>
            </div>
            <div className="space-y-2">
              {detections.slice(0, 3).map((detection) => (
                <Link key={detection.detection_id} href={'/detections/' + detection.detection_id} className="p-2 bg-inset border border-line rounded flex items-center justify-between gap-2 hover:border-line-strong">
                  <div><div className="text-xs font-bold font-mono">{detection.person_count} Person(s)</div><div className="text-xs text-muted font-mono">{detection.detection_id.slice(0, 16)}</div></div>
                  <span className="text-[11px] px-1 rounded font-mono font-bold bg-red-50 text-red-700 border border-red-200">PERSON</span>
                </Link>
              ))}
              {!detections.length && <div className="p-3 text-xs text-muted bg-inset border border-line rounded">No detections received yet.</div>}
            </div>
          </section>
        </aside>
      </div>

      <section>
        <div className="flex items-center justify-between gap-2 mb-2">
          <div className="flex items-center gap-2 text-xs font-bold font-mono text-secondary uppercase tracking-wider"><Radio className="w-3.5 h-3.5 text-green-700" /><span>Real-time drone fleet telemetry (Disaster MAVLink)</span></div>
          <Link href="/telemetry" className="text-xs font-mono text-secondary hover:text-foreground font-bold flex items-center gap-1 uppercase">Manage fleet <ArrowRight className="w-3 h-3" /></Link>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <FleetCard id={vehicle?.vehicle_source === 'px4_sitl' ? 'PX4-SITL' : vehicle?.vehicle_source === 'px4_hardware' ? 'PIXHAWK' : 'AIRCRAFT-01'} status={liveVehicle ? 'ACTIVE' : 'WAITING'} name="Disaster runtime aircraft" altitude={vehicle?.relative_altitude_m} speed={vehicle?.velocity_mps} heading={vehicle?.heading_deg} detail={vehicle?.gps_fix ?? 'GPS unavailable'} live />
          <FleetCard id="RAKSHA-02" status="PRESENTATION" name="Flood corridor scout" altitude={82} speed={7.4} heading={214} detail="Demo profile · not connected" />
          <FleetCard id="RAKSHA-03" status="PRESENTATION" name="Thermal rescue relay" altitude={64} speed={4.8} heading={118} detail="Demo profile · not connected" />
        </div>
      </section>

      <div className="text-[11px] text-muted font-mono flex flex-wrap justify-between gap-3 border-t border-line pt-3">
        <span>EVIDENCE PIPELINE: <strong className={evidence?.state === 'running' ? 'text-green-700' : 'text-orange-700'}>{evidence?.state?.toUpperCase() ?? 'UNKNOWN'}</strong></span>
        <span>DATABASE: <strong>{health?.database?.toUpperCase() ?? 'UNKNOWN'}</strong></span>
        <a href="https://godlike.web.app" target="_blank" rel="noopener noreferrer" className="font-bold text-red-700">VIDEO SEARCH ↗</a>
      </div>
    </div>
  );
}

function FleetCard({ id, status, name, altitude, speed, heading, detail, live = false }: {
  id: string; status: string; name: string; altitude?: number | null; speed?: number | null; heading?: number | null; detail: string; live?: boolean;
}) {
  return (
    <article className="bg-panel border border-line rounded p-3.5">
      <div className="flex items-center justify-between pb-2 border-b border-line mb-2.5">
        <div><div className="flex items-center gap-2"><strong className="font-mono text-sm">{id}</strong><span className={'text-[10px] px-1.5 rounded font-mono font-bold border ' + (live ? 'bg-green-50 text-green-700 border-green-200' : 'bg-orange-50 text-orange-700 border-orange-200')}>{status}</span></div><div className="text-xs text-muted font-mono">{name}</div></div>
        <Battery className={'w-4 h-4 ' + (live ? 'text-green-700' : 'text-muted')} />
      </div>
      <div className="grid grid-cols-3 gap-1.5 text-center font-mono">
        <div className="bg-inset p-1.5 rounded border border-line"><div className="text-[10px] text-muted">ALT</div><strong className="text-xs">{altitude == null ? '—' : altitude.toFixed(1)}m</strong></div>
        <div className="bg-inset p-1.5 rounded border border-line"><div className="text-[10px] text-muted">SPD</div><strong className="text-xs">{speed == null ? '—' : speed.toFixed(1)}m/s</strong></div>
        <div className="bg-inset p-1.5 rounded border border-line"><div className="text-[10px] text-muted">HDG</div><strong className="text-xs">{heading == null ? '—' : heading.toFixed(0)}°</strong></div>
      </div>
      <div className="text-xs text-muted font-mono pt-2 mt-2 border-t border-line">{detail}</div>
    </article>
  );
}
