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

export async function fetchMissions() {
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


