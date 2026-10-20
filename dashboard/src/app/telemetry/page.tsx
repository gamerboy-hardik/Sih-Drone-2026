import { Battery, Eye, Plane, Satellite } from 'lucide-react';
import { fetchTelemetry, type VehicleTelemetryRecord } from '../../lib/api';
import AutoRefresh from '../../components/AutoRefresh';
import { formatUtcDateTime, formatUtcTime } from '../../lib/format';

const numeric = (value: number | null, suffix = '', digits = 1) => value == null ? 'Unavailable' : value.toFixed(digits) + suffix;

export default async function TelemetryPage() {
  const telemetry = await fetchTelemetry(100);
  const latest = telemetry?.[0] ?? null;

  return (
    <div className="p-4 space-y-4 max-w-[1700px] mx-auto text-foreground">
      <AutoRefresh intervalMs={5000} />
      <div className="flex flex-wrap items-center justify-between gap-3 bg-panel border border-line p-4 rounded">
        <div>
          <div className="flex items-center gap-2"><Plane className="w-4 h-4 text-red-700" /><h1 className="text-sm font-bold font-mono tracking-wide uppercase">Drone Fleet Management</h1><span className={'text-xs px-2 py-0.5 rounded border font-mono font-bold ' + (latest?.connected ? 'bg-green-50 border-green-200 text-green-700' : 'bg-orange-50 border-orange-200 text-orange-700')}>{latest?.connected ? '1 LIVE' : 'WAITING'}</span></div>
          <p className="text-xs text-muted font-mono mt-0.5">Real Disaster MAVSDK telemetry with Raksha fleet presentation context</p>
        </div>
        <div className="text-xs font-mono px-3 py-1.5 bg-inset border border-line rounded"><strong>{latest?.vehicle_source === 'px4_sitl' ? 'SIMULATION · PX4 SITL' : latest?.vehicle_source === 'px4_hardware' ? 'PHYSICAL PIXHAWK · MONITOR ONLY' : 'VEHICLE UNAVAILABLE'}</strong></div>
      </div>

      {!telemetry ? <div className="p-6 bg-red-50 border border-red-200 rounded text-red-700">Failed to load telemetry.</div> : !latest ? <div className="p-10 text-center bg-panel border border-line rounded text-muted">No vehicle telemetry received. The detector remains operational independently.</div> : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <FleetCard id={latest.vehicle_source === 'px4_sitl' ? 'PX4-SITL' : 'PIXHAWK'} name="Disaster runtime aircraft" telemetry={latest} live />
            <FleetCard id="RAKSHA-02" name="Flood corridor scout" presentation altitude={82} speed={7.4} heading={214} />
            <FleetCard id="RAKSHA-03" name="Thermal rescue relay" presentation altitude={64} speed={4.8} heading={118} />
          </div>

          <section className="bg-panel border border-line rounded p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between pb-3 border-b border-line gap-2">
              <div className="flex items-center gap-3"><div className="w-9 h-9 rounded bg-hover border border-line-strong flex items-center justify-center font-mono font-bold">01</div><div><h2 className="text-sm font-bold font-mono">LIVE VEHICLE DETAIL <span className="text-xs px-2 py-0.5 rounded bg-inset text-secondary border border-line">{latest.flight_mode ?? 'MODE UNAVAILABLE'}</span></h2><p className="text-[13px] text-muted font-mono">{formatUtcDateTime(latest.timestamp)}</p></div></div>
              <span className={'text-xs font-mono font-bold ' + (latest.connected ? 'text-green-700' : 'text-red-700')}>{latest.connected ? 'CONNECTED' : 'DISCONNECTED'} · {latest.armed == null ? 'ARM UNKNOWN' : latest.armed ? 'ARMED' : 'DISARMED'}</span>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 font-mono text-xs">
              <Sensor icon={<Satellite className="w-3.5 h-3.5 text-green-700" />} label="GPS / GNSS RECEIVER" value={latest.gps_fix ?? 'Unavailable'} detail={latest.latitude != null && latest.longitude != null ? latest.latitude.toFixed(6) + ', ' + latest.longitude.toFixed(6) : 'No aircraft position'} />
              <Sensor icon={<Plane className="w-3.5 h-3.5 text-green-700" />} label="FLIGHT DYNAMICS" value={numeric(latest.relative_altitude_m, ' m')} detail={numeric(latest.velocity_mps, ' m/s') + ' · ' + numeric(latest.heading_deg, '°', 0)} />
              <Sensor icon={<Battery className="w-3.5 h-3.5 text-red-700" />} label="POWER SYSTEM" value={numeric(latest.battery_percentage, '%', 0)} detail="Live value only when vehicle publishes it" />
              <Sensor icon={<Eye className="w-3.5 h-3.5 text-red-700" />} label="VEHICLE SOURCE" value={latest.vehicle_source} detail="Aircraft GPS is not survivor GPS" />
            </div>
          </section>

          <div className="bg-panel border border-line rounded overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <thead><tr className="bg-inset text-muted uppercase font-mono">{['Time','Source','Connection','Aircraft position','Alt. rel / abs','Heading','Velocity','Battery','Mode'].map((heading) => <th key={heading} className="text-left p-3 border-b border-line">{heading}</th>)}</tr></thead>
              <tbody>{telemetry.map((item) => <TelemetryRow key={item.telemetry_id || item.id} item={item} />)}</tbody>
            </table>
          </div>
          <p className="text-xs text-muted font-mono">Coordinates are the aircraft position at telemetry time. They are not survivor ground coordinates.</p>
          <section className="bg-panel border border-line rounded p-4 font-mono text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2 mb-3"><div><h2 className="font-bold uppercase tracking-wider">Raksha fleet telemetry presentation</h2><p className="text-muted mt-0.5">Original hardcoded fleet examples retained below the live aircraft stream.</p></div><span className="px-2 py-1 rounded bg-orange-50 border border-orange-200 text-orange-700 font-bold">PRESENTATION DATA</span></div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-center"><div className="bg-inset p-3 rounded border border-line"><div className="text-muted text-[11px]">AREA SURVEYED</div><strong>12.6 KM²</strong></div><div className="bg-inset p-3 rounded border border-line"><div className="text-muted text-[11px]">RAKSHA-01</div><strong className="text-green-700">RTK_FIX · 78%</strong></div><div className="bg-inset p-3 rounded border border-line"><div className="text-muted text-[11px]">RAKSHA-02</div><strong>SLAM · 64%</strong></div><div className="bg-inset p-3 rounded border border-line"><div className="text-muted text-[11px]">RAKSHA-03</div><strong>LOCKED · 89%</strong></div></div>
          </section>
        </>
      )}
    </div>
  );
}

function FleetCard({ id, name, telemetry, live = false, presentation = false, altitude, speed, heading }: {
  id: string; name: string; telemetry?: VehicleTelemetryRecord; live?: boolean; presentation?: boolean; altitude?: number; speed?: number; heading?: number;
}) {
  return (
    <article className={'bg-panel border rounded p-4 relative overflow-hidden ' + (live ? 'border-red-300 shadow-sm' : 'border-line')}>
      <div className="flex items-center justify-between pb-3 border-b border-line mb-3">
        <div><div className="flex items-center gap-2"><strong className="text-sm font-mono">{id}</strong><span className={'text-[11px] px-1.5 py-0.5 rounded font-mono font-bold border ' + (live ? 'bg-green-50 text-green-700 border-green-200' : 'bg-orange-50 text-orange-700 border-orange-200')}>{live ? 'ACTIVE' : 'PRESENTATION'}</span></div><div className="text-xs font-mono text-secondary">{name}</div></div>
        <Battery className={'w-4 h-4 ' + (live ? 'text-green-700' : 'text-muted')} />
      </div>
      <div className="text-[13px] font-mono text-secondary mb-3 bg-inset p-2 rounded border border-line"><strong>{presentation ? 'Raksha demo fleet profile' : telemetry?.vehicle_source}</strong><div className="text-xs mt-0.5">{presentation ? 'Not connected to Disaster runtime' : telemetry?.gps_fix ?? 'GPS unavailable'}</div></div>
      <div className="grid grid-cols-3 gap-2 font-mono text-center">
        <Instrument label="ALTITUDE" value={presentation ? altitude?.toFixed(1) + ' m' : numeric(telemetry?.relative_altitude_m ?? null, ' m')} />
        <Instrument label="SPEED" value={presentation ? speed?.toFixed(1) + ' m/s' : numeric(telemetry?.velocity_mps ?? null, ' m/s')} />
        <Instrument label="HEADING" value={presentation ? heading?.toFixed(0) + '°' : numeric(telemetry?.heading_deg ?? null, '°', 0)} />
      </div>
    </article>
  );
}

function Instrument({ label, value }: { label: string; value: string }) {
  return <div className="bg-inset p-2 rounded border border-line"><div className="text-[10px] text-muted">{label}</div><strong className="text-xs">{value}</strong></div>;
}

function Sensor({ icon, label, value, detail }: { icon: React.ReactNode; label: string; value: string; detail: string }) {
  return <div className="bg-inset p-3 rounded border border-line"><div className="text-muted text-xs mb-1 uppercase font-bold">{label}</div><div className="text-foreground font-bold text-sm flex items-center gap-1.5">{icon}{value}</div><div className="text-xs text-muted mt-1">{detail}</div></div>;
}

function TelemetryRow({ item }: { item: VehicleTelemetryRecord }) {
  return <tr className="border-b border-line hover:bg-inset"><td className="p-3 font-mono">{formatUtcTime(item.timestamp)}</td><td className="p-3">{item.vehicle_source}</td><td className="p-3">{item.connected ? 'Connected' : 'Disconnected'}</td><td className="p-3 font-mono">{item.latitude != null && item.longitude != null ? item.latitude.toFixed(6) + ', ' + item.longitude.toFixed(6) : 'Unavailable'}</td><td className="p-3">{numeric(item.relative_altitude_m, ' m')} / {numeric(item.absolute_altitude_m, ' m')}</td><td className="p-3">{numeric(item.heading_deg, '°', 0)}</td><td className="p-3">{numeric(item.velocity_mps, ' m/s')}</td><td className="p-3">{numeric(item.battery_percentage, '%', 0)}</td><td className="p-3">{item.flight_mode ?? 'Unavailable'}</td></tr>;
}
