export const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL || 'http://127.0.0.1:3000/api';

export type VehicleSource = 'unavailable' | 'px4_sitl' | 'px4_hardware';

export interface DetectionRecord {
  detection_id: string;
  timestamp: string;
  source: string;
  camera: string;
  person_count: number;
  latitude: number | null;
  longitude: number | null;
  evidence_image: string;
  vehicle_source?: VehicleSource;
}

export interface DetectionObjectRecord {
  type: string;
  confidence: number;
  bbox: { x: number; y: number; width: number; height: number };
}

export interface DetectionDetailRecord extends DetectionRecord {
  altitude: number | null;
  detections: DetectionObjectRecord[];
}

export interface VehicleTelemetryRecord {
  id: string;
  telemetry_id: string;
  timestamp: string;
  vehicle_source: VehicleSource;
  connected: boolean;
  latitude: number | null;
  longitude: number | null;
  absolute_altitude_m: number | null;
  relative_altitude_m: number | null;
  heading_deg: number | null;
  velocity_mps: number | null;
  battery_percentage: number | null;
  armed: boolean | null;
  flight_mode: string | null;
  gps_fix: string | null;
}

export type MissionStatus = 'draft' | 'ready' | 'uploading' | 'uploaded' | 'starting' | 'active' | 'completed' | 'failed' | 'cancelled';

export interface MissionWaypointRecord {
  sequence: number;
  latitude: number;
  longitude: number;
  relative_altitude_m: number;
  acceptance_radius_m: number | null;
  speed_mps: number | null;
}

export interface MissionRecord {
  id: string;
  name: string;
  status: MissionStatus;
  environment: 'px4_sitl';
  completion_action: 'rtl';
  created_at: string;
  updated_at: string;
  started_at: string | null;
  ended_at: string | null;
  execution_requested_at: string | null;
  cancel_requested_at: string | null;
  progress_current: number;
  progress_total: number;
  last_error: string | null;
  waypoints: MissionWaypointRecord[];
}

export interface MissionInput {
  name: string;
  environment: 'px4_sitl';
  completion_action: 'rtl';
  waypoints: Omit<MissionWaypointRecord, 'sequence'>[];
}

export type LauncherServiceState = 'stopped' | 'starting' | 'running' | 'waiting' | 'degraded' | 'failed';
export type LauncherCameraMode = 'v4l2' | 'android_usb' | 'network' | 'none';
export type LauncherVehicleMode = 'px4_sitl' | 'px4_hardware';

export interface LauncherConfig {
  camera: { mode: LauncherCameraMode; device: string; url: string };
  vehicle: { mode: LauncherVehicleMode; system_address: string };
  pi: { base_url: string; backend_url: string };
  sitl: {
    distribution: string; px4_path: string; project_path: string;
    telemetry_address: string; mission_address: string; backend_url: string; headless: boolean;
  };
  dashboard_url: string;
}

export interface LauncherStatus {
  system_state: LauncherServiceState;
  action_in_progress: boolean;
  recovery_required: boolean;
  execution_environment: 'px4_sitl' | 'unavailable';
  config: LauncherConfig;
  services: { name: string; state: LauncherServiceState; message: string; updated_at: string; owned: boolean }[];
  logs: { timestamp: string; service: string; stream: string; message: string }[];
  safety: { physical_vehicle_monitor_only: boolean; mission_execution_enabled: boolean };
}

export async function fetchSummary() {
  try {
    const res = await fetch(`${API_BASE_URL}/summary`, { next: { revalidate: 1 } });
    if (!res.ok) throw new Error('Failed to fetch summary');
    return await res.json();
  } catch (error) {
    console.error(error);
    return null;
  }
}

export async function fetchDetections(limit = 100): Promise<DetectionRecord[] | null> {
  try {
    const res = await fetch(`${API_BASE_URL}/detections?limit=${limit}`, { next: { revalidate: 1 } });
    if (!res.ok) throw new Error('Failed to fetch detections');
    const data = await res.json();
    return data.detections || [];
  } catch (error) {
    console.error(error);
    return null;
  }
}

export async function fetchDetection(id: string): Promise<DetectionDetailRecord | { error: 'not_found' } | null> {
  try {
    const res = await fetch(`${API_BASE_URL}/detections/${id}`, { next: { revalidate: 1 } });
    if (!res.ok) {
      if (res.status === 404) return { error: 'not_found' };
      throw new Error('Failed to fetch detection');
    }
    return await res.json();
  } catch (error) {
    console.error(error);
    return null;
  }
}

export async function fetchMissions(): Promise<MissionRecord[] | null> {
  try {
    const res = await fetch(`${API_BASE_URL}/missions`, { next: { revalidate: 1 } });
    if (!res.ok) throw new Error('Failed to fetch missions');
    const data = await res.json();
    return data.missions || [];
  } catch (error) {
    console.error(error);
    return null;
  }
}

async function missionRequest(path: string, method: 'POST' | 'PUT', body?: MissionInput): Promise<MissionRecord> {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = await res.json();
  if (!res.ok) throw new Error(payload.details?.join(', ') || payload.error || 'Mission request failed');
  return payload.mission ?? payload;
}

export function createMission(input: MissionInput) {
  return missionRequest('/missions', 'POST', input);
}

export function updateMission(id: string, input: MissionInput) {
  return missionRequest(`/missions/${encodeURIComponent(id)}`, 'PUT', input);
}

export function executeMission(id: string) {
  return missionRequest(`/missions/${encodeURIComponent(id)}/execute`, 'POST');
}

export function cancelMission(id: string) {
  return missionRequest(`/missions/${encodeURIComponent(id)}/cancel`, 'POST');
}

export async function fetchTelemetry(limit = 100): Promise<VehicleTelemetryRecord[] | null> {
  try {
    const res = await fetch(`${API_BASE_URL}/telemetry?limit=${limit}`, { next: { revalidate: 1 } });
    if (!res.ok) throw new Error('Failed to fetch telemetry');
    const data = await res.json();
    return data.telemetry || [];
  } catch (error) {
    console.error(error);
    return null;
  }
}

export async function fetchSystemStatus() {
  try {
    const res = await fetch(`${API_BASE_URL}/health`, { next: { revalidate: 1 } });
    if (!res.ok) throw new Error('Failed to fetch health');
    return await res.json();
  } catch (error) {
    console.error(error);
    return { status: "offline", service: "Disaster Drone Backend", storage: "unknown", database: "offline" };
  }
}

export function getEvidenceUrl(filename: string) {
  if (!filename) return null;
  return `${API_BASE_URL}/evidence/${filename}`;
}

export async function fetchLauncherStatus(): Promise<LauncherStatus> {
  const response = await fetch(`${API_BASE_URL}/launcher/status`, { cache: 'no-store' });
  if (!response.ok) throw new Error(`Launcher status failed (HTTP ${response.status})`);
  return response.json();
}

async function launcherMutation(path: string, token: string, body?: LauncherConfig): Promise<LauncherStatus | LauncherConfig> {
  const response = await fetch(`${API_BASE_URL}/launcher${path}`, {
    method: body ? 'PUT' : 'POST',
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.details?.join(', ') || payload.error || `Launcher action failed (HTTP ${response.status})`);
  return payload;
}

export function saveLauncherConfig(config: LauncherConfig, token: string) {
  return launcherMutation('/config', token, config) as Promise<LauncherConfig>;
}

export function runLauncherAction(action: 'start' | 'stop' | 'restart-failed', token: string) {
  return launcherMutation(`/${action}`, token) as Promise<LauncherStatus>;
}


