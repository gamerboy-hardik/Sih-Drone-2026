'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  fetchLauncherStatus, LauncherConfig, LauncherStatus, runLauncherAction, saveLauncherConfig,
} from '@/lib/api';
import styles from './launcher.module.css';

const serviceLabels: Record<string, string> = {
  raspberry_pi: 'Raspberry Pi', camera: 'Camera', database: 'PostgreSQL / PostGIS', backend: 'Backend API',
  dashboard: 'Dashboard', px4: 'PX4', vehicle: 'MAVLink / Vehicle', ai_detector: 'AI Detector',
  evidence_pipeline: 'Evidence Pipeline', telemetry: 'Telemetry Worker', mission_worker: 'Mission Worker',
};

export default function LauncherPortal() {
  const [status, setStatus] = useState<LauncherStatus | null>(null);
  const [config, setConfig] = useState<LauncherConfig | null>(null);
  const [token, setToken] = useState(() => typeof window === 'undefined' ? '' : sessionStorage.getItem('disaster-launcher-token') ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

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

  if (!config) return <main className={styles.shell}><div className={styles.offline}>Waiting for launcher API… {error}</div></main>;
  const patch = <K extends keyof LauncherConfig,>(section: K, value: LauncherConfig[K]) => setConfig({ ...config, [section]: value });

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

      <section className={styles.grid}>
        <div className={styles.panel}>
          <div className={styles.panelTitle}><span>01</span><h2>Mission profile</h2></div>
          <label>Camera source
            <select value={config.camera.mode} onChange={(event) => patch('camera', { ...config.camera, mode: event.target.value as LauncherConfig['camera']['mode'] })}>
              <option value="v4l2">Hawkeye / local V4L2</option><option value="android_usb">Android USB (ADB)</option>
              <option value="network">Android / network IP camera</option><option value="none">No camera / simulation</option>
            </select>
          </label>
          {config.camera.mode === 'v4l2' && <label>Linux camera device<input value={config.camera.device} onChange={(e) => patch('camera', { ...config.camera, device: e.target.value })} /></label>}
          {['android_usb', 'network'].includes(config.camera.mode) && <label>Camera stream URL<input value={config.camera.url} onChange={(e) => patch('camera', { ...config.camera, url: e.target.value })} /></label>}
          <label>Vehicle
            <select value={config.vehicle.mode} onChange={(event) => patch('vehicle', { ...config.vehicle, mode: event.target.value as LauncherConfig['vehicle']['mode'] })}>
              <option value="px4_sitl">PX4 SITL / Gazebo</option><option value="px4_hardware">Physical Pixhawk (monitor only)</option>
            </select>
          </label>
          <label>MAVSDK system address<input value={config.vehicle.system_address} onChange={(e) => patch('vehicle', { ...config.vehicle, system_address: e.target.value })} /></label>
          {(config.camera.mode !== 'none' || config.vehicle.mode === 'px4_hardware') && <>
            <label>Raspberry Pi agent URL<input value={config.pi.base_url} onChange={(e) => patch('pi', { ...config.pi, base_url: e.target.value })} /></label>
            <label>Backend URL reachable from Pi<input value={config.pi.backend_url} onChange={(e) => patch('pi', { ...config.pi, backend_url: e.target.value })} /></label>
          </>}
          <details><summary>Advanced WSL / endpoints</summary>
            <label>WSL distribution<input value={config.sitl.distribution} onChange={(e) => patch('sitl', { ...config.sitl, distribution: e.target.value })} /></label>
            <label>PX4 path<input value={config.sitl.px4_path} onChange={(e) => patch('sitl', { ...config.sitl, px4_path: e.target.value })} /></label>
            <label>WSL project path<input value={config.sitl.project_path} onChange={(e) => patch('sitl', { ...config.sitl, project_path: e.target.value })} /></label>
            <label>Telemetry MAVSDK address<input value={config.sitl.telemetry_address} onChange={(e) => patch('sitl', { ...config.sitl, telemetry_address: e.target.value })} /></label>
            <label>Mission MAVSDK address<input value={config.sitl.mission_address} onChange={(e) => patch('sitl', { ...config.sitl, mission_address: e.target.value })} /></label>
            <label>Backend detection URL<input value={config.sitl.backend_url} onChange={(e) => patch('sitl', { ...config.sitl, backend_url: e.target.value })} /></label>
            <label className={styles.checkbox}><input type="checkbox" checked={config.sitl.headless} onChange={(e) => patch('sitl', { ...config.sitl, headless: e.target.checked })} />Run Gazebo headless</label>
          </details>
          <label>Control token <small>kept in this browser session only</small><input type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" /></label>
          <div className={styles.actions}>
            <button className={styles.primary} disabled={busy || status?.action_in_progress} onClick={() => void action('start')}>Start System</button>
            <button disabled={busy || status?.action_in_progress} onClick={() => void action('stop')}>Stop System</button>
            <button disabled={busy || status?.action_in_progress || !counts.failed} onClick={() => void action('restart-failed')}>Restart Failed Services</button>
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
          <p key={`${entry.timestamp}-${index}`}><time>{new Date(entry.timestamp).toLocaleTimeString()}</time><b>{entry.service}</b><span>{entry.message}</span></p>
        ))}</div>
      </section>
    </main>
  );
}
