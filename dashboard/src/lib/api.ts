export const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:3000/api';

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

export async function fetchDetections(limit = 100) {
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

export async function fetchDetection(id: string) {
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

export async function fetchTelemetry(limit = 100) {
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
    const res = await fetch(`http://localhost:3000/api/health`, { next: { revalidate: 1 } });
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
