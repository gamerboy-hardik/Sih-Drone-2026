import { fetchMissions } from '../../lib/api';
import styles from '../page.module.css';

interface Mission {
  id: string;
  name: string;
  status: string;
  started_at: string | null;
  ended_at: string | null;
  created_at: string;
}

export default async function MissionsPage() {
  const missions = await fetchMissions();

  return (
    <div className={styles.container}>
      <div className={styles.sectionHeader}>
        <h2>Missions</h2>
      </div>
      
      {!missions ? (
        <div className={styles.errorState}>Failed to load missions.</div>
      ) : missions.length === 0 ? (
        <div style={{ padding: '40px', textAlign: 'center', backgroundColor: 'var(--bg-panel)', border: '1px solid var(--border-color)', borderRadius: '8px', color: 'var(--text-secondary)' }}>
          No missions found.
        </div>
      ) : (
        <div style={{ backgroundColor: 'var(--bg-panel)', border: '1px solid var(--border-color)', borderRadius: '8px', overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
            <thead>
              <tr>
                <th style={{ padding: '12px 16px', borderBottom: '1px solid var(--border-color)', color: 'var(--text-secondary)', fontSize: '0.85rem', textTransform: 'uppercase', backgroundColor: 'rgba(0,0,0,0.2)' }}>Name</th>
                <th style={{ padding: '12px 16px', borderBottom: '1px solid var(--border-color)', color: 'var(--text-secondary)', fontSize: '0.85rem', textTransform: 'uppercase', backgroundColor: 'rgba(0,0,0,0.2)' }}>Status</th>
                <th style={{ padding: '12px 16px', borderBottom: '1px solid var(--border-color)', color: 'var(--text-secondary)', fontSize: '0.85rem', textTransform: 'uppercase', backgroundColor: 'rgba(0,0,0,0.2)' }}>Started</th>
                <th style={{ padding: '12px 16px', borderBottom: '1px solid var(--border-color)', color: 'var(--text-secondary)', fontSize: '0.85rem', textTransform: 'uppercase', backgroundColor: 'rgba(0,0,0,0.2)' }}>Ended</th>
              </tr>
            </thead>
            <tbody>
              {missions.map((m: Mission) => (
                <tr key={m.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                  <td style={{ padding: '12px 16px' }}>{m.name}</td>
                  <td style={{ padding: '12px 16px' }}>
                    <span style={{ 
                      padding: '2px 8px', borderRadius: '9999px', fontSize: '0.75rem', fontWeight: 600,
                      backgroundColor: m.status === 'active' ? 'rgba(16, 185, 129, 0.2)' : 'rgba(160, 174, 192, 0.2)',
                      color: m.status === 'active' ? '#34d399' : '#cbd5e0',
                      border: `1px solid ${m.status === 'active' ? 'rgba(16, 185, 129, 0.3)' : 'rgba(160, 174, 192, 0.3)'}`
                    }}>
                      {m.status}
                    </span>
                  </td>
                  <td style={{ padding: '12px 16px' }}>{m.started_at ? new Date(m.started_at).toLocaleString() : '-'}</td>
                  <td style={{ padding: '12px 16px' }}>{m.ended_at ? new Date(m.ended_at).toLocaleString() : '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
