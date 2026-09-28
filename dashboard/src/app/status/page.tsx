import { fetchSystemStatus, fetchSummary } from '../../lib/api';
import styles from '../page.module.css';

export default async function StatusPage() {
  const status = await fetchSystemStatus();
  const summary = await fetchSummary();

  const isOnline = status?.status === 'online';
  const vehicle = status?.vehicle;
  const isSimulation = vehicle?.vehicle_source === 'px4_sitl';

  return (
    <div className={styles.container}>
      <div className={styles.sectionHeader}>
        <h2>System Status</h2>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '24px' }}>
        <div style={{ backgroundColor: 'var(--bg-panel)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '24px' }}>
          <h3>Software Stack</h3>
          <ul style={{ listStyle: 'none', marginTop: '16px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <li style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Backend API</span>
              <span style={{ color: isOnline ? '#34d399' : '#f87171', fontWeight: 600 }}>{isOnline ? 'Online' : 'Offline'}</span>
            </li>
            <li style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Storage Service</span>
              <span style={{ color: '#e2e8f0' }}>{status?.storage || 'Unknown'}</span>
            </li>
            <li style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Database Connection</span>
              <span style={{ color: status?.database === 'online' ? '#34d399' : '#fbbf24', fontWeight: 600 }}>
                {status?.database === 'online' ? 'Connected' : 'Not Configured'}
              </span>
            </li>
            <li style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid var(--border-color)', paddingTop: '16px' }}>
              <span>Total Detections Logged</span>
              <span style={{ fontWeight: 'bold' }}>{summary?.total_detections ?? 0}</span>
            </li>
            <li style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Last Detection Received</span>
              <span style={{ fontFamily: 'monospace' }}>
                {summary?.latest_detection ? new Date(summary.latest_detection.timestamp).toLocaleString() : 'None'}
              </span>
            </li>
          </ul>
        </div>

        <div style={{ backgroundColor: 'var(--bg-panel)', border: `1px solid ${isSimulation ? '#92400e' : 'var(--border-color)'}`, borderRadius: '8px', padding: '24px' }}>
          <h3>Vehicle Subsystem</h3>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', marginBottom: '16px' }}>
            Vehicle availability is independent of backend and detection health.
          </p>
          <ul style={{ listStyle: 'none', display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <li style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Provider source</span>
              <span style={{ color: isSimulation ? '#fcd34d' : '#cbd5e1', fontWeight: 700 }}>
                {isSimulation ? 'SIMULATION · PX4 SITL' : vehicle?.vehicle_source === 'px4_hardware' ? 'PX4 hardware' : 'Unavailable'}
              </span>
            </li>
            <li style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Vehicle link</span>
              <span style={{ color: vehicle?.connected ? '#34d399' : '#94a3b8' }}>{vehicle?.connected ? 'Connected' : 'Disconnected'}</span>
            </li>
            <li style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Last telemetry</span>
              <span style={{ color: '#cbd5e1', fontFamily: 'monospace' }}>{vehicle?.timestamp ? new Date(vehicle.timestamp).toLocaleString() : 'Unavailable'}</span>
            </li>
            <li style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Flight mode / armed</span>
              <span style={{ color: '#cbd5e1' }}>{vehicle?.flight_mode ?? 'Unavailable'} / {vehicle?.armed === true ? 'Armed' : vehicle?.armed === false ? 'Disarmed' : 'Unavailable'}</span>
            </li>
          </ul>
          {isSimulation && <p style={{ marginTop: '20px', marginBottom: 0, paddingTop: '16px', borderTop: '1px solid #78350f', color: '#fbbf24', fontSize: '.8rem' }}>Simulation telemetry is not physical flight validation.</p>}
        </div>
      </div>
    </div>
  );
}
