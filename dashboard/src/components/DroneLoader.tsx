import styles from './DroneLoader.module.css';

export default function DroneLoader({ label = 'Loading operational workspace' }: { label?: string }) {
  return (
    <div className={styles.loader} role="status" aria-live="polite">
      <div className={styles.sky} aria-hidden="true">
        <span className={styles.scan} />
        <div className={styles.drone}>
          <span className={`${styles.rotor} ${styles.nw}`} />
          <span className={`${styles.rotor} ${styles.ne}`} />
          <span className={`${styles.rotor} ${styles.sw}`} />
          <span className={`${styles.rotor} ${styles.se}`} />
          <span className={styles.body} />
        </div>
        <span className={`${styles.target} ${styles.targetOne}`} />
        <span className={`${styles.target} ${styles.targetTwo}`} />
      </div>
      <div className={styles.copy}>
        <span>RAKSHA · EDGE OPERATIONS</span>
        <strong>{label}</strong>
        <small>Synchronizing map, vehicle and evidence channels</small>
      </div>
      <div className={styles.progress} aria-hidden="true"><span /></div>
    </div>
  );
}
