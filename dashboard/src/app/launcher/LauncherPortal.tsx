'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  fetchLauncherStatus, IS_CLOUD_DEPLOYMENT, LauncherConfig, LauncherStatus, runLauncherAction, saveLauncherConfig,
} from '@/lib/api';
import { formatUtcTime } from '@/lib/format';
import styles from './launcher.module.css';

const serviceLabels: Record<string, string> = {
  raspberry_pi: 'Raspberry Pi', camera: 'Camera', database: 'PostgreSQL / PostGIS', backend: 'Backend API',
  dashboard: 'Dashboard', px4: 'PX4', vehicle: 'MAVLink / Vehicle', ai_detector: 'AI Detector',
  evidence_pipeline: 'Evidence Pipeline', telemetry: 'Telemetry Worker', mission_worker: 'Mission Worker',
};

const FIELD_PI_AGENT_URL = 'http://10.10.10.2:8765';
const FIELD_BACKEND_URL = 'http://10.10.10.1:3000/api/detections';

function reachability(value: boolean | null) {
  if (value === null) return 'Not required';
  return value ? 'Reachable' : 'Unreachable';
}

function latency(value: number | null) {
  return value === null ? '—' : `${Math.round(value)} ms`;
}

export default function LauncherPortal() {
  const [status, setStatus] = useState<LauncherStatus | null>(null);
  const [config, setConfig] = useState<LauncherConfig | null>(null);
  const [token, setToken] = useState(() => typeof window === 'undefined' ? '' : sessionStorage.getItem('disaster-launcher-token') ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [cameraPreviewFailed, setCameraPreviewFailed] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const next = await fetchLauncherStatus();
      setStatus(next);
      setConfig((current) => current ?? next.config);
      setError('');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Launcher unavailable'); }
  }, []);

  useEffect(() => {
    const initial = window.setTimeout(() => void refresh(), 0);
    const timer = window.setInterval(() => void refresh(), 2000);
    return () => { window.clearTimeout(initial); window.clearInterval(timer); };
  }, [refresh]);

  const action = async (name: 'start' | 'stop' | 'restart-failed') => {
    if (!config) return;
    setBusy(true); setError('');
    try {
      sessionStorage.setItem('disaster-launcher-token', token);
      if (name === 'start') await saveLauncherConfig(config, token);
      await runLauncherAction(name, token);
      await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Action failed'); }
    finally { setBusy(false); }
  };

  const counts = useMemo(() => status?.services.reduce<Record<string, number>>((result, service) => {
    result[service.state] = (result[service.state] ?? 0) + 1; return result;
  }, {}) ?? {}, [status]);
  const externalRuntimeObserved = status?.services.some((service) =>
    !service.owned && service.state === 'running' && ['raspberry_pi', 'ai_detector', 'px4', 'telemetry'].includes(service.name),
  ) ?? false;
  const launcherOwnsRuntime = status?.services.some((service) => service.owned) ?? false;

  if (!config) return <main className={styles.shell}><div className={styles.offline}>Waiting for launcher API… {error}</div></main>;
  const patch = <K extends keyof LauncherConfig,>(section: K, value: LauncherConfig[K]) => setConfig({ ...config, [section]: value });
  const fieldMode = config.network.mode === 'field';
  const laptopMode = config.camera.mode === 'laptop_network';
  const network = status?.network;

  if (IS_CLOUD_DEPLOYMENT) {
    return (
      <main className={styles.shell}>
        <header className={styles.header}><div><p className={styles.eyebrow}>RAILWAY / CLOUD CONTROL PLANE</p><h1>Cloud services</h1><p>Dashboard, API, and PostgreSQL/PostGIS run here. Camera detection and PX4 SITL stay on the local Pi and ground station.</p></div></header>
        <section className={styles.presentation} role="status"><strong>EDGE CONTROL IS LOCAL</strong><span>This web deployment cannot reach private hotspot addresses or start software on your PC/Pi. Use the local dashboard at http://127.0.0.1:3011 for edge controls. Mission drafts and stored records remain available on the web.</span></section>
        {error && <div className={styles.alert} role="alert">{error}</div>}
        <section className={styles.panel} aria-label="Cloud service health">
          <div className={styles.panelTitle}><span>01</span><h2>Cloud and edge status</h2><button type="button" onClick={() => void refresh()}>Refresh</button></div>
          {!status ? <p>Loading service health…</p> : <div className={styles.serviceList}>{status.services.map((service) => (
            <article className={styles.service} key={service.name}>
              <i className={`${styles.dot} ${styles[service.state]}`} /><div><strong>{serviceLabels[service.name] ?? service.name}</strong><p>{service.message}</p></div>
              <b className={styles.badge}>{service.state}</b>
            </article>
          ))}</div>}
        </section>
      </main>
    );
  }

  return (
    <main className={styles.shell}>
      <header className={styles.header}>
        <div><p className={styles.eyebrow}>DISASTER DRONE / CONTROL PLANE</p><h1>System Launcher</h1></div>
        <div className={`${styles.systemState} ${styles[status?.system_state ?? 'stopped']}`}>
          <span />{status?.system_state ?? 'offline'}
        </div>
      </header>

      {error && <div className={styles.alert}>{error}</div>}
      {config.vehicle.mode === 'px4_hardware' && (
        <div className={styles.safety}><strong>PHYSICAL VEHICLE — MONITOR ONLY</strong><span>Starting cannot arm, take off, run motors, or execute a mission.</span></div>
      )}
      {laptopMode && (
        <div className={styles.presentation}><strong>LAPTOP PRESENTATION MODE</strong><span>Raspberry Pi bypassed · real YOLO11n ONNX inference only · no simulated detections</span></div>
      )}
      {externalRuntimeObserved && (
        <div className={styles.presentation}>
          <strong>EXTERNAL RUNTIME OBSERVED</strong>
          <span>Recent Pi detections or live PX4 telemetry are arriving, but this launcher did not start those processes. Stopped cards mean “not launched here.” Start System is disabled to avoid a duplicate SITL session; Pi process health still requires its agent token.</span>
        </div>
      )}
      {!externalRuntimeObserved && status?.system_state === 'stopped' && (
        <div className={styles.safety}>
          <strong>LAUNCHER IDLE</strong>
          <span>Service cards track processes started or checked by this launcher. Pi health is token-protected; an external worker may need checking on the device.</span>
        </div>
      )}

      <section className={`${styles.panel} ${styles.networkPanel}`} aria-label="Network mode and field link health">
        <div className={styles.networkHeading}>
          <div>
            <p className={styles.eyebrow}>LINK PROFILE</p>
            <h2>Network Mode</h2>
          </div>
          <div className={styles.modeSwitch} role="group" aria-label="Network mode">
            <button type="button" className={!fieldMode ? styles.selected : ''} onClick={() => patch('network', { mode: 'normal' })}>Normal</button>
            <button type="button" className={fieldMode ? styles.selected : ''} onClick={() => patch('network', { mode: 'field' })}>Field</button>
          </div>
        </div>
        <div className={styles.networkBadges}>
          <strong>{fieldMode ? 'FIELD NETWORK' : 'NORMAL NETWORK'}</strong>
          <span className={network?.state === 'online' ? styles.running : network?.state === 'degraded' ? styles.degraded : styles.failed}>{(network?.state ?? 'offline').toUpperCase()}</span>
          {fieldMode && <span className={styles.forwardBadge}>STORE-AND-FORWARD ACTIVE</span>}
        </div>
        <p className={styles.networkCopy}>{fieldMode
          ? 'Private ground-to-air link. Metadata and telemetry are prioritized; evidence drains in small batches and live video is disabled.'
          : 'Uses the saved DHCP, Wi-Fi, or hotspot endpoints below. Field addresses remain isolated from this profile.'}</p>
        <div className={styles.networkMetrics}>
          <div><span>Ground station</span><strong>{fieldMode ? '10.10.10.1' : 'Current host'}</strong><small>Backend {reachability(network?.backend_reachable ?? null)} · {latency(network?.backend_latency_ms ?? null)}</small></div>
          <div><span>Drone / Pi</span><strong>{fieldMode ? '10.10.10.2' : config.pi.base_url}</strong><small>{reachability(network?.pi_reachable ?? null)} · {latency(network?.pi_latency_ms ?? null)}</small></div>
          <div><span>Pi → backend</span><strong>{reachability(network?.backend_reachable_from_pi ?? null)}</strong><small>{latency(network?.backend_from_pi_latency_ms ?? null)}</small></div>
          <div><span>Queued delivery</span><strong>{network?.pending_detections ?? 0} metadata · {network?.pending_evidence ?? 0} evidence</strong><small>{network?.quarantined_evidence ?? 0} quarantined</small></div>
          <div><span>Last delivery</span><strong>{network?.last_successful_detection_delivery ? formatUtcTime(network.last_successful_detection_delivery) : 'No delivery recorded'}</strong><small>Detection metadata acknowledgement</small></div>
          <div><span>Live video</span><strong>{fieldMode ? 'Disabled / lowest priority' : 'Available'}</strong><small>Never blocks metadata or evidence</small></div>
        </div>
      </section>

      <section className={styles.grid}>
        <div className={styles.panel}>
          <div className={styles.panelTitle}><span>01</span><h2>Mission profile</h2></div>
          <label>Camera source
            <select value={config.camera.mode} onChange={(event) => patch('camera', { ...config.camera, mode: event.target.value as LauncherConfig['camera']['mode'] })}>
              <option value="v4l2">Hawkeye / local V4L2</option><option value="android_usb">Android USB (ADB)</option>
              <option value="network">Android / network IP camera via Pi</option><option value="laptop_network">Laptop + Android IP Webcam (no Pi)</option>
              <option value="none">No camera / simulation</option>
            </select>
          </label>
          {config.camera.mode === 'v4l2' && <label>Linux camera device<input value={config.camera.device} onChange={(e) => patch('camera', { ...config.camera, device: e.target.value })} /></label>}
          {['android_usb', 'network', 'laptop_network'].includes(config.camera.mode) && <label>Camera stream URL<input value={config.camera.url} onChange={(e) => { setCameraPreviewFailed(false); patch('camera', { ...config.camera, url: e.target.value }); }} /></label>}
          {laptopMode && <div className={styles.cameraPreview}>
            <div><strong>RAW PHONE PREVIEW</strong><span>Presentation confidence check · AI events appear only after real ONNX inference</span></div>
            {cameraPreviewFailed
              ? <p>Phone stream is offline. Check the IP Webcam address, keep the phone screen awake, then retry.</p>
              : <>
                {/* Raw MJPEG streams are intentionally not compatible with next/image optimization. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img key={config.camera.url} src={config.camera.url} alt="Live Android IP Webcam preview" onLoad={() => setCameraPreviewFailed(false)} onError={() => setCameraPreviewFailed(true)} />
              </>}
          </div>}
          <label>Vehicle
            <select value={config.vehicle.mode} onChange={(event) => patch('vehicle', { ...config.vehicle, mode: event.target.value as LauncherConfig['vehicle']['mode'] })}>
              <option value="none">No vehicle / laptop presentation</option><option value="px4_sitl">PX4 SITL / Gazebo (optional)</option><option value="px4_hardware">Physical Pixhawk (monitor only)</option>
            </select>
          </label>
          {config.vehicle.mode !== 'none' && <label>MAVSDK system address<input value={config.vehicle.system_address} onChange={(e) => patch('vehicle', { ...config.vehicle, system_address: e.target.value })} /></label>}
          {(fieldMode || (!laptopMode && config.camera.mode !== 'none') || config.vehicle.mode === 'px4_hardware') && <>
            <label>Raspberry Pi agent URL {fieldMode && <small>fixed by field profile</small>}<input value={fieldMode ? FIELD_PI_AGENT_URL : config.pi.base_url} readOnly={fieldMode} onChange={(e) => patch('pi', { ...config.pi, base_url: e.target.value })} /></label>
            <label>Backend URL reachable from Pi {fieldMode && <small>fixed by field profile</small>}<input value={fieldMode ? FIELD_BACKEND_URL : config.pi.backend_url} readOnly={fieldMode} onChange={(e) => patch('pi', { ...config.pi, backend_url: e.target.value })} /></label>
          </>}
          {config.vehicle.mode === 'px4_sitl' && <details><summary>Advanced WSL / endpoints</summary>
            <label>WSL distribution<input value={config.sitl.distribution} onChange={(e) => patch('sitl', { ...config.sitl, distribution: e.target.value })} /></label>
            <label>PX4 path<input value={config.sitl.px4_path} onChange={(e) => patch('sitl', { ...config.sitl, px4_path: e.target.value })} /></label>
            <label>WSL project path<input value={config.sitl.project_path} onChange={(e) => patch('sitl', { ...config.sitl, project_path: e.target.value })} /></label>
            <label>Telemetry MAVSDK address <small>fixed launcher endpoint</small><input value={config.sitl.telemetry_address} readOnly /></label>
            <label>Mission MAVSDK address <small>fixed launcher endpoint</small><input value={config.sitl.mission_address} readOnly /></label>
            <label>Backend detection URL {fieldMode && <small>fixed by field profile</small>}<input value={fieldMode ? FIELD_BACKEND_URL : config.sitl.backend_url} readOnly={fieldMode} onChange={(e) => patch('sitl', { ...config.sitl, backend_url: e.target.value })} /></label>
            <label className={styles.checkbox}><input type="checkbox" checked={config.sitl.headless} onChange={(e) => patch('sitl', { ...config.sitl, headless: e.target.checked })} />Run Gazebo headless</label>
          </details>}
          <label>Remote control token <small>optional; leave blank when using this PC</small><input type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" /></label>
          <div className={styles.actions}>
            <button className={styles.primary} disabled={busy || status?.action_in_progress || externalRuntimeObserved || status?.system_state === 'running'} onClick={() => void action('start')}>{externalRuntimeObserved ? 'External Runtime Active' : 'Start System'}</button>
            <button disabled={busy || status?.action_in_progress || !launcherOwnsRuntime} onClick={() => void action('stop')}>Stop System</button>
            <button disabled={busy || status?.action_in_progress || (!counts.failed && !status?.recovery_required)} onClick={() => void action('restart-failed')}>Recover Failed / Changed</button>
          </div>
        </div>

        <div className={styles.panel}>
          <div className={styles.panelTitle}><span>02</span><h2>Service health</h2></div>
          <div className={styles.serviceList}>{status?.services.map((service) => (
            <article className={styles.service} key={service.name}>
              <i className={`${styles.dot} ${styles[service.state]}`} /><div><strong>{serviceLabels[service.name] ?? service.name}</strong><p>{service.message}</p></div>
              <b className={styles.badge}>{service.state}</b>
            </article>
          ))}</div>
        </div>
      </section>

      <section className={`${styles.panel} ${styles.logs}`}>
        <div className={styles.panelTitle}><span>03</span><h2>Launcher log</h2></div>
        <div className={styles.terminal}>{status?.logs.slice(-40).reverse().map((entry, index) => (
          <p key={`${entry.timestamp}-${index}`}><time>{formatUtcTime(entry.timestamp)}</time><b>{entry.service}</b><span>{entry.message}</span></p>
        ))}</div>
      </section>
    </main>
  );
}
