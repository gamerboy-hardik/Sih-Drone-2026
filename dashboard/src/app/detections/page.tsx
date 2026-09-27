import { fetchDetections } from '../../lib/api';
import DetectionTable from '../../components/DetectionTable';
import styles from '../page.module.css';

export default async function DetectionsPage() {
  const detections = await fetchDetections(200);

  return (
    <div className={styles.container}>
      <div className={styles.sectionHeader}>
        <h2>All Detections</h2>
      </div>
      
      {!detections ? (
        <div className={styles.errorState}>Failed to load detections.</div>
      ) : (
        <DetectionTable detections={detections} />
      )}
    </div>
  );
}
