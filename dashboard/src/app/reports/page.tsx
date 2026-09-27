import styles from '../page.module.css';

export default function ReportsPage() {
  return (
    <div className={styles.container}>
      <div className={styles.sectionHeader}>
        <h2>Disaster Reports</h2>
      </div>
      
      <div style={{ 
        padding: '64px', 
        textAlign: 'center', 
        backgroundColor: 'var(--bg-panel)', 
        border: '1px solid var(--border-color)', 
        borderRadius: '8px', 
        color: 'var(--text-secondary)' 
      }}>
        <h3 style={{ marginBottom: '16px', color: 'var(--text-primary)' }}>Reports API Not Implemented</h3>
        <p>
          The reporting features and incident generation are planned for a future milestone. 
        </p>
        <p>
          Future reports will contain mission summaries, survivor locations, hazards, and aggregated evidence.
        </p>
      </div>
    </div>
  );
}
