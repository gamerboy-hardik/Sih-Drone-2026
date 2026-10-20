import { fetchDetection, getEvidenceUrl } from '../../../lib/api';
import { formatUtcDateTime } from '../../../lib/format';
import Link from 'next/link';
import Image from 'next/image';
import styles from './page.module.css';

export default async function DetectionDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const detection = await fetchDetection(id);

  if (!detection) {
    return <div className={styles.errorState}>Failed to load detection.</div>;
  }

  if ('error' in detection) {
    return <div className={styles.errorState}>Detection not found.</div>;
  }

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <div><span className="ops-kicker">Evidence record / verified ingestion</span><h2>Detection evidence</h2><p>{detection.detection_id}</p></div>
        <Link href="/detections" className={styles.backButton}>&larr; Detection center</Link>
      </div>

      <div className={styles.grid}>
        <div className={styles.infoPanel}>
          <h3>Metadata</h3>
          <table className={styles.metaTable}>
            <tbody>
              <tr><th>Time</th><td>{formatUtcDateTime(detection.timestamp)}</td></tr>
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
              {detection.detections.map((obj, idx: number) => (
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
              <Image src={getEvidenceUrl(detection.evidence_image) || ''} alt="Detection evidence" fill unoptimized sizes="(max-width: 1024px) 100vw, 50vw" className={styles.image} />
            </div>
          ) : (
            <div className={styles.noEvidence}>Evidence unavailable</div>
          )}
        </div>
      </div>
    </div>
  );
}

