import { fetchDetections, fetchTelemetry } from '../../lib/api';
import styles from '../page.module.css';
import MapClientWrapper from '../../components/MapClientWrapper';

export default async function MapPage() {
  const [detectionResult, telemetryResult] = await Promise.all([
    fetchDetections(500),
    fetchTelemetry(1),
  ]);
  const detections = detectionResult ?? [];
  const latestTelemetry = telemetryResult?.[0] ?? null;
  const allSourcesUnavailable = detectionResult === null && telemetryResult === null;

  return (
    <div className={styles.container}>
      <div className={styles.sectionHeader}>
        <h2>Operations Map</h2>
      </div>
      
      {allSourcesUnavailable ? (
        <div className={styles.errorState}>Failed to load operational map data.</div>
      ) : (
        <div style={{ border: '1px solid var(--border-color)', borderRadius: '8px', overflow: 'hidden' }}>
          <MapClientWrapper detections={detections} latestTelemetry={latestTelemetry} />
        </div>
      )}
    </div>
  );
}
