import { fetchTelemetry } from '../../lib/api';
import pageStyles from '../page.module.css';
import styles from './telemetry.module.css';

interface Telemetry {
  id: string;
  telemetry_id: string;
  timestamp: string;
  vehicle_source: 'unavailable' | 'px4_sitl' | 'px4_hardware';
  connected: boolean;
  latitude: number | null;
  longitude: number | null;
  absolute_altitude_m: number | null;
  relative_altitude_m: number | null;
  heading_deg: number | null;
  velocity_mps: number | null;
  battery_percentage: number | null;
  armed: boolean | null;
  flight_mode: string | null;
  gps_fix: string | null;
}

const available = (value: unknown) => value !== null && value !== undefined;
const numeric = (value: number | null, suffix = '', digits = 1) =>
  available(value) ? `${value!.toFixed(digits)}${suffix}` : 'Unavailable';

function SourceBadge({ source }: { source: Telemetry['vehicle_source'] }) {
  if (source === 'px4_sitl') return <span className={styles.simBadge}>Simulation · PX4 SITL</span>;
  if (source === 'px4_hardware') return <span className={styles.hardwareBadge}>PX4 hardware</span>;
  return <span className={styles.unavailableBadge}>Vehicle unavailable</span>;
}

export default async function TelemetryPage() {
  const telemetry: Telemetry[] | null = await fetchTelemetry(100);
  const latest = telemetry?.[0] ?? null;

  return (
    <div className={pageStyles.container}>
      <div className={pageStyles.sectionHeader}>
        <div>
          <h2>Vehicle Telemetry</h2>
          <p className={styles.kicker}>Low-rate snapshots from the configured vehicle provider</p>
        </div>
        <SourceBadge source={latest?.vehicle_source ?? 'unavailable'} />
      </div>

      {!telemetry ? (
        <div className={pageStyles.errorState}>Failed to load telemetry.</div>
      ) : latest === null ? (
        <div className={styles.emptyState}>
          <strong>No vehicle telemetry received</strong>
          <span>The detector remains operational; configure MAVSDK only when SITL or hardware is available.</span>
        </div>
      ) : (
        <>
          <section className={styles.instrumentGrid} aria-label="Latest vehicle state">
            <article className={styles.primaryInstrument}>
              <span className={styles.label}>Link state</span>
              <strong className={latest.connected ? styles.online : styles.offline}>
                {latest.connected ? 'Connected' : 'Disconnected'}
              </strong>
              <small>{new Date(latest.timestamp).toLocaleString()}</small>
            </article>
            <article className={styles.instrument}><span>Flight mode</span><strong>{latest.flight_mode ?? 'Unavailable'}</strong></article>
            <article className={styles.instrument}><span>Armed state</span><strong>{latest.armed === null ? 'Unavailable' : latest.armed ? 'Armed' : 'Disarmed'}</strong></article>
            <article className={styles.instrument}><span>Battery</span><strong>{numeric(latest.battery_percentage, '%', 0)}</strong></article>
            <article className={styles.instrument}><span>Relative altitude</span><strong>{numeric(latest.relative_altitude_m, ' m')}</strong></article>
            <article className={styles.instrument}><span>Absolute altitude</span><strong>{numeric(latest.absolute_altitude_m, ' m')}</strong></article>
            <article className={styles.instrument}><span>Heading</span><strong>{numeric(latest.heading_deg, '°', 0)}</strong></article>
            <article className={styles.instrument}><span>3D velocity</span><strong>{numeric(latest.velocity_mps, ' m/s')}</strong></article>
            <article className={styles.instrument}><span>GPS fix</span><strong>{latest.gps_fix ?? 'Unavailable'}</strong></article>
          </section>

          <div className={styles.tablePanel}>
            <table>
              <thead><tr><th>Time</th><th>Source</th><th>Connection</th><th>Aircraft position</th><th>Alt. rel / abs</th><th>Heading</th><th>Velocity</th><th>Battery</th><th>Mode</th></tr></thead>
              <tbody>
                {telemetry.map((item) => (
                  <tr key={item.telemetry_id || item.id}>
                    <td className={styles.mono}>{new Date(item.timestamp).toLocaleTimeString()}</td>
                    <td><SourceBadge source={item.vehicle_source} /></td>
                    <td>{item.connected ? 'Connected' : 'Disconnected'}</td>
                    <td className={styles.mono}>{available(item.latitude) && available(item.longitude) ? `${item.latitude!.toFixed(6)}, ${item.longitude!.toFixed(6)}` : 'Unavailable'}</td>
                    <td>{numeric(item.relative_altitude_m, ' m')} / {numeric(item.absolute_altitude_m, ' m')}</td>
                    <td>{numeric(item.heading_deg, '°', 0)}</td>
                    <td>{numeric(item.velocity_mps, ' m/s')}</td>
                    <td>{numeric(item.battery_percentage, '%', 0)}</td>
                    <td>{item.flight_mode ?? 'Unavailable'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className={styles.disclaimer}>Coordinates are the aircraft position at telemetry time. They are not survivor ground coordinates.</p>
        </>
      )}
    </div>
  );
}
