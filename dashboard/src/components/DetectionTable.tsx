import Link from 'next/link';
import styles from './DetectionTable.module.css';

interface Detection {
  detection_id: string;
  timestamp: string;
  source: string;
  camera: string;
  person_count: number;
  latitude: number | null;
  longitude: number | null;
  evidence_image: string;
}

interface Props {
  detections: Detection[];
}

export default function DetectionTable({ detections }: Props) {
  if (!detections || detections.length === 0) {
    return <div className={styles.empty}>No detections found.</div>;
  }

  return (
    <div className={styles.tableContainer}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th>ID</th>
            <th>Time</th>
            <th>Source</th>
            <th>People</th>
            <th>Location</th>
            <th>Evidence</th>
          </tr>
        </thead>
        <tbody>
          {detections.map((d) => (
            <tr key={d.detection_id}>
              <td>
                <Link href={`/detections/${d.detection_id}`} className={styles.link}>
                  {d.detection_id.split('-')[0]}...
                </Link>
              </td>
              <td>{new Date(d.timestamp).toLocaleString()}</td>
              <td>{d.source}</td>
              <td>
                <span className={`${styles.badge} ${d.person_count > 0 ? styles.redBadge : styles.grayBadge}`}>
                  {d.person_count}
                </span>
              </td>
              <td>
                {d.latitude !== null && d.longitude !== null
                  ? `${d.latitude.toFixed(4)}, ${d.longitude.toFixed(4)}`
                  : 'Unavailable'}
              </td>
              <td>{d.evidence_image ? 'Yes' : 'No'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
