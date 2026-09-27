import { fetchSummary, fetchDetections } from '../lib/api';
import StatCard from '../components/StatCard';
import DetectionTable from '../components/DetectionTable';
import styles from './page.module.css';

export default async function Overview() {
  const summary = await fetchSummary();
  const detections = await fetchDetections(5);

  return (
    <div className={styles.container}>
      <h2>Overview</h2>
      
      {!summary ? (
        <div className={styles.errorState}>Failed to load summary. Is the backend running?</div>
      ) : (
        <div className={styles.grid}>
          <StatCard 
            title="Total Detections" 
            value={summary.total_detections ?? 0} 
            color="blue"
          />
          <StatCard 
            title="People Detected" 
            value={summary.people_detected ?? 0} 
            color="red"
          />
          <StatCard 
            title="Active Missions" 
            value={summary.active_missions ?? 0} 
            color="green"
          />
          <StatCard 
            title="With Location" 
            value={summary.detections_with_location ?? 0} 
            subtitle={`${summary.detections_without_location ?? 0} without location`}
            color="orange"
          />
        </div>
      )}

      <div className={styles.section}>
        <div className={styles.sectionHeader}>
          <h3>Recent Detections</h3>
        </div>
        {!detections ? (
          <div className={styles.errorState}>Failed to load detections.</div>
        ) : (
          <DetectionTable detections={detections} />
        )}
      </div>
    </div>
  );
}
