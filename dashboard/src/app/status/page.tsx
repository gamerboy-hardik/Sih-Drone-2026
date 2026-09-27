import { fetchSystemStatus, fetchSummary } from '../../lib/api';
import styles from '../page.module.css';

export default async function StatusPage() {
  const status = await fetchSystemStatus();
  const summary = await fetchSummary();

  const isOnline = status?.status === 'online';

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

        <div style={{ backgroundColor: 'var(--bg-panel)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '24px' }}>
          <h3>Hardware Status</h3>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', marginBottom: '16px' }}>
            The following physical components are currently unsupported or not connected.
          </p>
          <ul style={{ listStyle: 'none', display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <li style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Hawkeye RGB Camera</span>
              <span style={{ color: '#94a3b8' }}>Not connected</span>
            </li>
            <li style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>NEO-M8N GPS</span>
              <span style={{ color: '#94a3b8' }}>Not connected</span>
            </li>
            <li style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Thermal Camera</span>
              <span style={{ color: '#94a3b8' }}>Not configured</span>
            </li>
            <li style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Pixhawk / Flight Controller</span>
              <span style={{ color: '#94a3b8' }}>Not connected</span>
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
}
