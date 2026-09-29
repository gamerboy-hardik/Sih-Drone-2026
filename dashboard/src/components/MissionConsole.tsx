'use client';

import { FormEvent, useEffect, useMemo, useState } from 'react';
import {
  cancelMission, createMission, executeMission, fetchMissions, updateMission,
  type MissionInput, type MissionRecord,
} from '../lib/api';
import styles from '../app/missions/missions.module.css';

type DraftWaypoint = { latitude: string; longitude: string; altitude: string; radius: string; speed: string };
const emptyWaypoint = (): DraftWaypoint => ({ latitude: '', longitude: '', altitude: '10', radius: '2', speed: '5' });
const runningStates = new Set(['ready', 'uploading', 'uploaded', 'starting', 'active']);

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
  initialMissions, executionEnvironment, loadFailed,
}: { initialMissions: MissionRecord[]; executionEnvironment: string; loadFailed: boolean }) {
  const [missions, setMissions] = useState(initialMissions);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState(toDraft());
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState(loadFailed ? 'The mission API could not be reached.' : '');
  const sitlEnabled = executionEnvironment === 'px4_sitl';

  useEffect(() => {
    const timer = window.setInterval(async () => {
      const latest = await fetchMissions();
      if (latest) setMissions(latest);
    }, 2000);
    return () => window.clearInterval(timer);
  }, []);

  const active = useMemo(() => missions.find((mission) => runningStates.has(mission.status)), [missions]);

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
        {!sitlEnabled && <div className={styles.safetyLock}><strong>Execution disabled</strong><span>Backend must explicitly set MISSION_EXECUTION_ENVIRONMENT=px4_sitl.</span></div>}
        {message && <div className={styles.message}>{message}</div>}
        <div className={styles.missionList}>
          {missions.length === 0 ? <div className={styles.empty}>No missions yet. Build a three-point route to begin.</div> : missions.map((mission) => {
            const progress = mission.progress_total ? Math.min(100, (mission.progress_current / mission.progress_total) * 100) : 0;
            return (
              <article className={styles.missionCard} key={mission.id}>
                <div className={styles.missionTop}><div><span className={`${styles.state} ${styles[mission.status]}`}>{mission.status}</span><h4>{mission.name}</h4></div><small>{mission.waypoints.length} WP</small></div>
                <div className={styles.progressTrack}><span style={{ width: `${progress}%` }} /></div>
                <div className={styles.missionMeta}><span>{mission.progress_current} / {mission.progress_total} complete</span><span>SIM · RTL</span></div>
                <ol className={styles.routePreview}>{mission.waypoints.map((point) => <li key={point.sequence}><span>WP {point.sequence + 1}</span><code>{Number(point.latitude).toFixed(6)}, {Number(point.longitude).toFixed(6)}</code><b>{point.relative_altitude_m} m</b></li>)}</ol>
                {mission.last_error && <div className={styles.errorText}>{mission.last_error}</div>}
                <div className={styles.cardActions}>
                  {mission.status === 'draft' && <button className={styles.secondaryButton} onClick={() => { setEditingId(mission.id); setDraft(toDraft(mission)); }}>Edit</button>}
                  {mission.status === 'draft' && <button className={styles.executeButton} disabled={!sitlEnabled || busy !== null} onClick={() => command(mission, 'execute')}>Queue SITL flight</button>}
                  {runningStates.has(mission.status) && <button className={styles.cancelButton} disabled={busy !== null} onClick={() => command(mission, 'cancel')}>Cancel / RTL</button>}
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
