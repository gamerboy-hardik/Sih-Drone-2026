import {
  fetchDetections, fetchLauncherStatus, fetchMissions, fetchSummary, fetchSystemStatus, fetchTelemetry,
} from '../lib/api';
import CommandCenter from '../components/CommandCenter';

export default async function Overview() {
  const [summary, detections, telemetry, missions, health, launcher] = await Promise.all([
    fetchSummary(), fetchDetections(8), fetchTelemetry(1), fetchMissions(), fetchSystemStatus(),
    fetchLauncherStatus().catch(() => null),
  ]);

  return (
    <CommandCenter
      initialSummary={summary}
      initialDetections={detections ?? []}
      initialTelemetry={telemetry?.[0] ?? null}
      initialMissions={missions ?? []}
      initialHealth={health}
      initialLauncher={launcher}
    />
  );
}
