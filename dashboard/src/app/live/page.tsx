import { fetchSummary, fetchDetections } from '../../lib/api';
import styles from '../page.module.css';
import MapClientWrapper from '../../components/MapClientWrapper';

export default async function LiveOperationsPage() {
  const summary = await fetchSummary();
  const detections = await fetchDetections(10); // get last 10 detections for the sidebar

  return (
    <div className={styles.container} style={{ height: 'calc(100vh - 112px)', display: 'flex', flexDirection: 'column' }}>
      <div className={styles.sectionHeader} style={{ flexShrink: 0 }}>
        <h2 style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <span style={{ 
            display: 'inline-block', 
            width: '12px', 
            height: '12px', 
            backgroundColor: '#ef4444', 
            borderRadius: '50%', 
            boxShadow: '0 0 8px #ef4444',
            animation: 'pulse 2s infinite' 
          }}></span>
          Live Operations
        </h2>
        <div style={{ display: 'flex', gap: '16px' }}>
          <div style={{ backgroundColor: 'var(--bg-panel)', padding: '8px 16px', borderRadius: '6px', border: '1px solid var(--border-color)', fontSize: '0.9rem' }}>
            Active Missions: <span style={{ fontWeight: 'bold', color: 'var(--text-primary)' }}>{summary?.active_missions ?? 0}</span>
          </div>
          <div style={{ backgroundColor: 'var(--bg-panel)', padding: '8px 16px', borderRadius: '6px', border: '1px solid var(--border-color)', fontSize: '0.9rem' }}>
            New Detections: <span style={{ fontWeight: 'bold', color: 'var(--accent-red)' }}>{summary?.total_detections ?? 0}</span>
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', gap: '24px', flex: 1, minHeight: 0 }}>
        <div style={{ flex: 2, display: 'flex', flexDirection: 'column', border: '1px solid var(--border-color)', borderRadius: '8px', overflow: 'hidden' }}>
          {!detections ? (
             <div className={styles.errorState} style={{ margin: 'auto' }}>Map unavailable.</div>
          ) : (
            <MapClientWrapper detections={detections} />
          )}
        </div>
        
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', backgroundColor: 'var(--bg-panel)', border: '1px solid var(--border-color)', borderRadius: '8px', overflow: 'hidden' }}>
          <div style={{ padding: '16px', borderBottom: '1px solid var(--border-color)', backgroundColor: 'rgba(0,0,0,0.2)' }}>
            <h3 style={{ fontSize: '1rem', margin: 0 }}>Latest Alerts</h3>
          </div>
          <div style={{ overflowY: 'auto', flex: 1 }}>
            {!detections ? (
              <div style={{ padding: '24px', textAlign: 'center', color: 'var(--text-secondary)' }}>Failed to load.</div>
            ) : detections.length === 0 ? (
              <div style={{ padding: '24px', textAlign: 'center', color: 'var(--text-secondary)' }}>No alerts received.</div>
            ) : (
              <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                {detections.map((d) => (
                  <li key={d.detection_id} style={{ padding: '16px', borderBottom: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{new Date(d.timestamp).toLocaleTimeString()}</span>
                      <span style={{ 
                        fontSize: '0.75rem', 
                        padding: '2px 6px', 
                        borderRadius: '4px', 
                        backgroundColor: d.person_count > 0 ? 'rgba(239, 68, 68, 0.2)' : 'rgba(160, 174, 192, 0.2)',
                        color: d.person_count > 0 ? '#fca5a5' : '#cbd5e0'
                      }}>
                        {d.person_count} Person(s)
                      </span>
                    </div>
                    <a href={`/detections/${d.detection_id}`} style={{ color: 'var(--accent-blue)', textDecoration: 'none', fontSize: '0.95rem' }}>
                      View Detection {d.detection_id.split('-')[0]}...
                    </a>
                    <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                      Location: {d.latitude !== null && d.longitude !== null ? `${d.latitude.toFixed(4)}, ${d.longitude.toFixed(4)}` : 'Unavailable'}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
