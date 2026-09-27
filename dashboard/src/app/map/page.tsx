import { fetchDetections } from '../../lib/api';
import styles from '../page.module.css';
import MapClientWrapper from '../../components/MapClientWrapper';

export default async function MapPage() {
  const detections = await fetchDetections(500);

  return (
    <div className={styles.container}>
      <div className={styles.sectionHeader}>
        <h2>Operations Map</h2>
      </div>
      
      {!detections ? (
        <div className={styles.errorState}>Failed to load detections.</div>
      ) : (
        <div style={{ border: '1px solid var(--border-color)', borderRadius: '8px', overflow: 'hidden' }}>
          <MapClientWrapper detections={detections} />
        </div>
      )}
    </div>
  );
}
