import { fetchMissions, fetchSystemStatus, fetchTelemetry } from '../../lib/api';
import MissionConsole from '../../components/MissionConsole';
import styles from './missions.module.css';

export default async function MissionsPage() {
  const [missions, system, telemetry] = await Promise.all([fetchMissions(), fetchSystemStatus(), fetchTelemetry(1)]);
  const executionEnvironment = system.mission_execution_environment ?? 'unavailable';

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <span className={styles.kicker}>Flight operations / controlled simulation</span>
          <h2>Waypoint mission console</h2>
          <p>Author ordered aircraft coordinates, queue one flight, and follow PX4 progress through RTL.</p>
        </div>
        <div className={executionEnvironment === 'px4_sitl' ? styles.sitlBadge : styles.lockedBadge}>
          <span className={styles.statusDot} />
          {executionEnvironment === 'px4_sitl' ? 'SIMULATION · PX4 SITL' : 'EXECUTION LOCKED'}
        </div>
      </header>
      <MissionConsole initialMissions={missions ?? []} initialTelemetry={telemetry?.[0] ?? null} executionEnvironment={executionEnvironment} loadFailed={missions === null} />
    </div>
  );
}
