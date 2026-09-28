import { fetchDetection, getEvidenceUrl } from '../../../lib/api';
import Link from 'next/link';
import styles from './page.module.css';

export default async function DetectionDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const detection = await fetchDetection(id);

  if (!detection) {
    return <div className={styles.errorState}>Failed to load detection.</div>;
  }

  if (detection.error === 'not_found') {
    return <div className={styles.errorState}>Detection not found.</div>;
  }

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <Link href="/detections" className={styles.backButton}>&larr; Back</Link>
        <h2>Detection Detail: {detection.detection_id}</h2>
      </div>

      <div className={styles.grid}>
        <div className={styles.infoPanel}>
          <h3>Metadata</h3>
          <table className={styles.metaTable}>
            <tbody>
              <tr><th>Time</th><td>{new Date(detection.timestamp).toLocaleString()}</td></tr>
              <tr><th>Source</th><td>{detection.source}</td></tr>
              <tr><th>Camera</th><td>{detection.camera}</td></tr>
              <tr><th>People Count</th><td>{detection.person_count}</td></tr>
              <tr>
                <th>Location</th>
                <td>
                  {detection.latitude !== null && detection.longitude !== null
                    ? `${detection.latitude.toFixed(6)}, ${detection.longitude.toFixed(6)}`
                    : <span className={styles.unavailable}>Location unavailable</span>}
                </td>
              </tr>
              <tr>
                <th>Altitude</th>
                <td>{detection.altitude !== null ? `${detection.altitude}m` : <span className={styles.unavailable}>Altitude unavailable</span>}</td>
              </tr>
            </tbody>
          </table>

          <h3 className={styles.mt4}>Detected Objects</h3>
          {detection.detections && detection.detections.length > 0 ? (
            <ul className={styles.objectList}>
              {detection.detections.map((obj: any, idx: number) => (
                <li key={idx} className={styles.objectItem}>
                  <span className={styles.objType}>{obj.type}</span>
                  <span className={styles.objConf}>{(obj.confidence * 100).toFixed(1)}%</span>
                  <span className={styles.objBbox}>
                    [{obj.bbox.x}, {obj.bbox.y}, {obj.bbox.width}x{obj.bbox.height}]
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <div className={styles.empty}>No objects found</div>
          )}
        </div>

        <div className={styles.evidencePanel}>
          <h3>Evidence Image</h3>
          {detection.evidence_image ? (
            <div className={styles.imageWrapper}>
              <img 
                src={getEvidenceUrl(detection.evidence_image) || ''} 
                alt="Detection Evidence" 
                className={styles.image}
              />
            </div>
          ) : (
            <div className={styles.noEvidence}>Evidence unavailable</div>
          )}
        </div>
      </div>
    </div>
  );
}

