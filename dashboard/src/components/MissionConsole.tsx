'use client';

import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  cancelMission, createMission, executeMission, fetchMissions, updateMission,
  fetchTelemetry, IS_CLOUD_DEPLOYMENT, type MissionInput, type MissionRecord, type VehicleTelemetryRecord,
} from '../lib/api';
import styles from '../app/missions/missions.module.css';

type DraftWaypoint = { latitude: string; longitude: string; altitude: string; radius: string; speed: string };
const emptyWaypoint = (): DraftWaypoint => ({ latitude: '', longitude: '', altitude: '10', radius: '2', speed: '5' });
const runningStates = new Set(['ready', 'uploading', 'uploaded', 'starting', 'active']);
const MAX_QUEUE_START_DISTANCE_M = 10_000;

function distanceMeters(from: [number, number], to: [number, number]): number {
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const latitudeDelta = radians(to[0] - from[0]);
  const longitudeDelta = radians(to[1] - from[1]);
  const a = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(radians(from[0])) * Math.cos(radians(to[0])) * Math.sin(longitudeDelta / 2) ** 2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function toDraft(mission?: MissionRecord): { name: string; waypoints: DraftWaypoint[] } {
  if (!mission) return { name: '', waypoints: [emptyWaypoint(), emptyWaypoint(), emptyWaypoint()] };
  return {
    name: mission.name,
    waypoints: mission.waypoints.map((waypoint) => ({
      latitude: String(waypoint.latitude), longitude: String(waypoint.longitude), altitude: String(waypoint.relative_altitude_m),
      radius: waypoint.acceptance_radius_m === null ? '' : String(waypoint.acceptance_radius_m),
      speed: waypoint.speed_mps === null ? '' : String(waypoint.speed_mps),
    })),
  };
}

export default function MissionConsole({
  initialMissions, initialTelemetry, executionEnvironment, loadFailed,
}: { initialMissions: MissionRecord[]; initialTelemetry: VehicleTelemetryRecord | null; executionEnvironment: string; loadFailed: boolean }) {
  const [missions, setMissions] = useState(initialMissions);
  const [telemetry, setTelemetry] = useState(initialTelemetry);
  const [now, setNow] = useState<number | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState(toDraft());
  const [busy, setBusy] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<{ mission: MissionRecord; action: 'execute' | 'cancel' } | null>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const [message, setMessage] = useState(loadFailed ? 'The mission API could not be reached.' : '');
  const sitlEnabled = executionEnvironment === 'px4_sitl';

  useEffect(() => {
    if (!pendingAction) return;
    dialogRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPendingAction(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingAction]);

  useEffect(() => {
    const timer = window.setInterval(async () => {
      const [latest, vehicle] = await Promise.all([fetchMissions(), fetchTelemetry(1)]);
      if (latest) setMissions(latest);
      if (vehicle) setTelemetry(vehicle[0] ?? null);
    }, 2000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const active = useMemo(() => missions.find((mission) => runningStates.has(mission.status)), [missions]);
  const telemetryAge = telemetry && now !== null ? now - Date.parse(telemetry.timestamp) : Number.POSITIVE_INFINITY;
  const latestTelemetry = telemetry && telemetry.connected && Number.isFinite(telemetryAge)
    && telemetryAge >= -5_000 && telemetryAge <= 30_000
    && telemetry.latitude !== null && telemetry.longitude !== null
    && Number.isFinite(telemetry.latitude) && Number.isFinite(telemetry.longitude)
    ? telemetry : null;

  function distanceFromAircraft(mission: MissionRecord): number | null {
    const first = mission.waypoints[0];
    if (!latestTelemetry || !first || !Number.isFinite(first.latitude) || !Number.isFinite(first.longitude)
      || latestTelemetry.latitude === null || latestTelemetry.longitude === null) return null;
    return distanceMeters([latestTelemetry.latitude, latestTelemetry.longitude], [first.latitude, first.longitude]);
  }

  const draftStartDistance = (() => {
    const first = draft.waypoints[0];
    if (!latestTelemetry || !first || first.latitude.trim() === '' || first.longitude.trim() === '') return null;
    const latitude = Number(first.latitude);
    const longitude = Number(first.longitude);
    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) return null;
    return distanceMeters([latestTelemetry.latitude!, latestTelemetry.longitude!], [latitude, longitude]);
  })();
  const missingSITLFix = sitlEnabled && latestTelemetry === null;

  function editWaypoint(index: number, field: keyof DraftWaypoint, value: string) {
    setDraft((current) => ({ ...current, waypoints: current.waypoints.map((point, i) => i === index ? { ...point, [field]: value } : point) }));
  }

  function input(): MissionInput {
    return {
      name: draft.name, environment: 'px4_sitl', completion_action: 'rtl',
      waypoints: draft.waypoints.map((waypoint) => ({
        latitude: Number(waypoint.latitude), longitude: Number(waypoint.longitude), relative_altitude_m: Number(waypoint.altitude),
        acceptance_radius_m: waypoint.radius === '' ? null : Number(waypoint.radius),
        speed_mps: waypoint.speed === '' ? null : Number(waypoint.speed),
      })),
    };
  }

  async function save(event: FormEvent) {
    event.preventDefault(); setBusy('save'); setMessage('');
    try {
      const saved = editingId ? await updateMission(editingId, input()) : await createMission(input());
      setMissions((current) => [saved, ...current.filter((mission) => mission.id !== saved.id)]);
      setEditingId(null); setDraft(toDraft()); setMessage(`Mission “${saved.name}” saved as draft.`);
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Mission save failed'); }
    finally { setBusy(null); }
  }

  async function command(mission: MissionRecord, action: 'execute' | 'cancel') {
    setBusy(`${action}:${mission.id}`); setMessage('');
    try {
      const changed = action === 'execute' ? await executeMission(mission.id) : await cancelMission(mission.id);
      setMissions((current) => current.map((item) => item.id === changed.id ? changed : item));
      setMessage(action === 'execute' ? 'SITL execution queued for the companion worker.' : 'Cancellation requested; active flight will pause and RTL.');
    } catch (error) { setMessage(error instanceof Error ? error.message : `Mission ${action} failed`); }
    finally { setBusy(null); }
  }

  return (
    <div className={styles.consoleGrid}>
      <section className={styles.editorPanel}>
        <div className={styles.panelHeading}>
          <div><span>01 / PLAN</span><h3>{editingId ? 'Edit draft' : 'New SITL mission'}</h3></div>
          <span className={styles.rtlTag}>Completion: RTL</span>
        </div>
        <form onSubmit={save}>
          <label className={styles.fieldLabel}>Mission name<input required maxLength={120} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="Reservoir perimeter sweep" /></label>
          <div className={styles.waypointHeading}><span>Ordered aircraft waypoints</span><small>Not survivor coordinates</small></div>
          {missingSITLFix && <div className={styles.executionWarning} role="status"><strong>No fresh SITL aircraft position is available.</strong><span>You can save the draft, but the mission cannot be queued until connected PX4 SITL telemetry with a valid GPS fix is available.</span></div>}
          {draftStartDistance !== null && draftStartDistance > MAX_QUEUE_START_DISTANCE_M && <div className={styles.executionWarning} role="alert"><strong>Route starts far from the current PX4 SITL aircraft.</strong><span>First waypoint is {(draftStartDistance / 1000).toFixed(1)} km away. You can save the draft, but it must be brought within 10 km of the fresh simulated aircraft position before it can be queued.</span></div>}
          <div className={styles.waypointList}>
            {draft.waypoints.map((waypoint, index) => (
              <div className={styles.waypointRow} key={index}>
                <strong>{String(index + 1).padStart(2, '0')}</strong>
                <label>Latitude<input required type="number" step="any" min="-90" max="90" value={waypoint.latitude} onChange={(e) => editWaypoint(index, 'latitude', e.target.value)} /></label>
                <label>Longitude<input required type="number" step="any" min="-180" max="180" value={waypoint.longitude} onChange={(e) => editWaypoint(index, 'longitude', e.target.value)} /></label>
                <label>Altitude m<input required type="number" step="0.1" min="2" max="120" value={waypoint.altitude} onChange={(e) => editWaypoint(index, 'altitude', e.target.value)} /></label>
                <label>Radius m<input type="number" step="0.1" min="0.5" max="50" value={waypoint.radius} onChange={(e) => editWaypoint(index, 'radius', e.target.value)} /></label>
                <label>Speed m/s<input type="number" step="0.1" min="0.5" max="20" value={waypoint.speed} onChange={(e) => editWaypoint(index, 'speed', e.target.value)} /></label>
                <button type="button" aria-label={`Remove waypoint ${index + 1}`} className={styles.removeButton} disabled={draft.waypoints.length === 1} onClick={() => setDraft({ ...draft, waypoints: draft.waypoints.filter((_, i) => i !== index) })}>×</button>
              </div>
            ))}
          </div>
          <div className={styles.formActions}>
            <button type="button" className={styles.secondaryButton} disabled={draft.waypoints.length >= 100} onClick={() => setDraft({ ...draft, waypoints: [...draft.waypoints, emptyWaypoint()] })}>+ Add waypoint</button>
            {editingId && <button type="button" className={styles.secondaryButton} onClick={() => { setEditingId(null); setDraft(toDraft()); }}>Cancel edit</button>}
            <button className={styles.primaryButton} disabled={busy === 'save'}>{busy === 'save' ? 'Saving…' : editingId ? 'Update draft' : 'Save draft'}</button>
          </div>
        </form>
      </section>

      <section className={styles.queuePanel}>
        <div className={styles.panelHeading}>
          <div><span>02 / EXECUTE</span><h3>Mission queue</h3></div>
          <span className={active ? styles.queueLive : styles.queueIdle}>{active ? 'Command active' : 'Queue idle'}</span>
        </div>
        {!sitlEnabled && <div className={styles.safetyLock}><strong>Execution disabled</strong><span>{IS_CLOUD_DEPLOYMENT ? 'This cloud deployment can save and review mission drafts. Connect a local PX4 SITL ground station for simulation execution.' : 'The backend must report a live PX4 SITL mission worker before this mission can execute.'}</span></div>}
        {message && <div className={styles.message} role="status" aria-live="polite">{message}</div>}
        <div className={styles.missionList}>
          {missions.length === 0 ? <div className={styles.empty}>No missions yet. Build a three-point route to begin.</div> : missions.map((mission) => {
            const progress = mission.progress_total ? Math.min(100, (mission.progress_current / mission.progress_total) * 100) : 0;
            const startDistance = distanceFromAircraft(mission);
            const routeTooFar = startDistance !== null && startDistance > MAX_QUEUE_START_DISTANCE_M;
            const noFreshFix = sitlEnabled && startDistance === null;
            return (
              <article className={styles.missionCard} key={mission.id}>
                <div className={styles.missionTop}><div><span className={`${styles.state} ${styles[mission.status]}`}>{mission.status}</span><h4>{mission.name}</h4></div><small>{mission.waypoints.length} WP</small></div>
                <div className={styles.progressTrack}><span style={{ width: `${progress}%` }} /></div>
                <div className={styles.missionMeta}><span>{mission.progress_current} / {mission.progress_total} complete</span><span>SIM · RTL</span></div>
                <ol className={styles.routePreview}>{mission.waypoints.map((point) => <li key={point.sequence}><span>WP {point.sequence + 1}</span><code>{Number(point.latitude).toFixed(6)}, {Number(point.longitude).toFixed(6)}</code><b>{point.relative_altitude_m} m</b></li>)}</ol>
                {routeTooFar && <div className={styles.executionWarning} role="alert"><strong>Route / aircraft position mismatch</strong><span>First waypoint is {(startDistance! / 1000).toFixed(1)} km from the latest fresh SITL fix. Queue is disabled until the simulated home and route are local to one another.</span></div>}
                {noFreshFix && mission.status === 'draft' && <div className={styles.executionWarning} role="status"><strong>Fresh SITL GPS fix required before queueing.</strong><span>The queue button stays disabled until current PX4 simulation telemetry and valid coordinates are available.</span></div>}
                {mission.last_error && <div className={styles.errorText}>{mission.last_error}</div>}
                <div className={styles.cardActions}>
                  {mission.status === 'draft' && <button className={styles.secondaryButton} onClick={() => { setEditingId(mission.id); setDraft(toDraft(mission)); }}>Edit</button>}
                  {mission.status === 'draft' && <button className={styles.executeButton} disabled={!sitlEnabled || busy !== null || routeTooFar || noFreshFix} onClick={() => setPendingAction({ mission, action: 'execute' })}>Queue SITL flight</button>}
                  {runningStates.has(mission.status) && <button className={styles.cancelButton} disabled={busy !== null} onClick={() => setPendingAction({ mission, action: 'cancel' })}>Cancel / RTL</button>}
                </div>
              </article>
            );
          })}
        </div>
      </section>
      {pendingAction && (
        <div className={styles.confirmBackdrop} onMouseDown={(event) => { if (event.target === event.currentTarget) setPendingAction(null); }}>
          <section ref={dialogRef} tabIndex={-1} className={styles.confirmDialog} role="dialog" aria-modal="true" aria-labelledby="mission-action-title" aria-describedby="mission-action-description">
            <h3 id="mission-action-title">{pendingAction.action === 'execute' ? 'Queue SITL mission?' : 'Request pause and RTL?'}</h3>
            <p id="mission-action-description">
              {pendingAction.action === 'execute'
                ? `Queue “${pendingAction.mission.name}” (${pendingAction.mission.waypoints.length} aircraft waypoint(s)) for PX4 software-in-the-loop simulation. This sends a mission request to the configured SITL worker.`
                : `Request cancellation of “${pendingAction.mission.name}”. The SITL worker pauses the mission and requests return-to-launch.`}
            </p>
            <p><strong>Simulation only.</strong> No physical aircraft may be selected by this dashboard mission path.</p>
            <div className={styles.confirmActions}>
              <button type="button" autoFocus className={styles.secondaryButton} onClick={() => setPendingAction(null)}>Keep mission unchanged</button>
              <button type="button" className={pendingAction.action === 'execute' ? styles.executeButton : styles.cancelButton} disabled={busy !== null} onClick={() => { const action = pendingAction; setPendingAction(null); void command(action.mission, action.action); }}>
                {pendingAction.action === 'execute' ? 'Confirm queue' : 'Confirm RTL request'}
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
