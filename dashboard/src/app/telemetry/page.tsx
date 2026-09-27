import { fetchTelemetry } from '../../lib/api';
import styles from '../page.module.css';

interface Telemetry {
  id: string;
  mission_id: string;
  timestamp: string;
  source: string;
  latitude: number | null;
  longitude: number | null;
  altitude: number | null;
  heading_deg: number | null;
  groundspeed_mps: number | null;
}

export default async function TelemetryPage() {
  const telemetry = await fetchTelemetry(100);

  return (
    <div className={styles.container}>
      <div className={styles.sectionHeader}>
        <h2>Telemetry Log</h2>
      </div>
      
      {!telemetry ? (
        <div className={styles.errorState}>Failed to load telemetry.</div>
      ) : telemetry.length === 0 ? (
        <div style={{ padding: '64px', textAlign: 'center', backgroundColor: 'var(--bg-panel)', border: '1px solid var(--border-color)', borderRadius: '8px', color: 'var(--text-secondary)' }}>
          No telemetry received.
        </div>
      ) : (
        <div style={{ backgroundColor: 'var(--bg-panel)', border: '1px solid var(--border-color)', borderRadius: '8px', overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
            <thead>
              <tr>
                <th style={{ padding: '12px 16px', borderBottom: '1px solid var(--border-color)', color: 'var(--text-secondary)', fontSize: '0.85rem', textTransform: 'uppercase', backgroundColor: 'rgba(0,0,0,0.2)' }}>Time</th>
                <th style={{ padding: '12px 16px', borderBottom: '1px solid var(--border-color)', color: 'var(--text-secondary)', fontSize: '0.85rem', textTransform: 'uppercase', backgroundColor: 'rgba(0,0,0,0.2)' }}>Source</th>
                <th style={{ padding: '12px 16px', borderBottom: '1px solid var(--border-color)', color: 'var(--text-secondary)', fontSize: '0.85rem', textTransform: 'uppercase', backgroundColor: 'rgba(0,0,0,0.2)' }}>Location</th>
                <th style={{ padding: '12px 16px', borderBottom: '1px solid var(--border-color)', color: 'var(--text-secondary)', fontSize: '0.85rem', textTransform: 'uppercase', backgroundColor: 'rgba(0,0,0,0.2)' }}>Altitude</th>
                <th style={{ padding: '12px 16px', borderBottom: '1px solid var(--border-color)', color: 'var(--text-secondary)', fontSize: '0.85rem', textTransform: 'uppercase', backgroundColor: 'rgba(0,0,0,0.2)' }}>Heading</th>
                <th style={{ padding: '12px 16px', borderBottom: '1px solid var(--border-color)', color: 'var(--text-secondary)', fontSize: '0.85rem', textTransform: 'uppercase', backgroundColor: 'rgba(0,0,0,0.2)' }}>Speed (m/s)</th>
              </tr>
            </thead>
            <tbody>
              {telemetry.map((t: Telemetry) => (
                <tr key={t.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                  <td style={{ padding: '12px 16px', fontFamily: 'monospace' }}>{new Date(t.timestamp).toLocaleTimeString()}</td>
                  <td style={{ padding: '12px 16px' }}>{t.source}</td>
                  <td style={{ padding: '12px 16px' }}>
                    {t.latitude !== null && t.longitude !== null 
                      ? `${t.latitude.toFixed(6)}, ${t.longitude.toFixed(6)}` 
                      : '-'}
                  </td>
                  <td style={{ padding: '12px 16px' }}>{t.altitude !== null ? t.altitude : '-'}</td>
                  <td style={{ padding: '12px 16px' }}>{t.heading_deg !== null ? `${t.heading_deg}°` : '-'}</td>
                  <td style={{ padding: '12px 16px' }}>{t.groundspeed_mps !== null ? t.groundspeed_mps : '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
