const crypto = require("node:crypto");

const RUNNING_STATES = new Set(["uploading", "uploaded", "starting", "active"]);
const TRANSITIONS = {
  uploading: new Set(["uploaded", "failed", "cancelled"]),
  uploaded: new Set(["starting", "failed", "cancelled"]),
  starting: new Set(["active", "failed", "cancelled"]),
  active: new Set(["completed", "failed", "cancelled"]),
};

class MemoryDetectionRepository {
  constructor() { this.items = new Map(); this.telemetry = new Map(); this.missions = new Map(); this.kind = "memory"; }
  async create(event) {
    if (this.items.has(event.detection_id)) return { created: false, detection: this.items.get(event.detection_id) };
    const detection = { ...event, created_at: new Date().toISOString() };
    this.items.set(event.detection_id, detection);
    return { created: true, detection };
  }
  async list(limit = 100) { return Array.from(this.items.values()).sort((a, b) => b.timestamp.localeCompare(a.timestamp)).slice(0, limit); }
  async get(detectionId) { return this.items.get(detectionId) ?? null; }
  async health() { return true; }
  
  async getSummary() {
    return {
      total_detections: this.items.size,
      people_detected: Array.from(this.items.values()).reduce((sum, d) => sum + d.person_count, 0),
      active_missions: 0,
      detections_with_location: Array.from(this.items.values()).filter(d => d.latitude !== null).length,
      detections_without_location: Array.from(this.items.values()).filter(d => d.latitude === null).length,
      latest_detection: Array.from(this.items.values()).sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))[0] ?? null
    };
  }

  async createMission(value) {
    const now = new Date().toISOString();
    const mission = {
      id: crypto.randomUUID(), status: "draft", created_at: now, updated_at: now,
      started_at: null, ended_at: null, execution_requested_at: null, cancel_requested_at: null,
      claimed_at: null, execution_token: null, progress_current: 0, progress_total: value.waypoints.length,
      last_error: null, ...structuredClone(value),
    };
    this.missions.set(mission.id, mission);
    return structuredClone(mission);
  }
  async listMissions() {
    return Array.from(this.missions.values()).sort((a, b) => b.created_at.localeCompare(a.created_at)).map((item) => structuredClone(item));
  }
  async getMission(id) { return this.missions.has(id) ? structuredClone(this.missions.get(id)) : null; }
  async updateMission(id, value) {
    const mission = this.missions.get(id);
    if (!mission) return { ok: false, reason: "not_found" };
    if (mission.status !== "draft") return { ok: false, reason: "not_draft" };
    Object.assign(mission, structuredClone(value), {
      updated_at: new Date().toISOString(), progress_current: 0, progress_total: value.waypoints.length,
    });
    return { ok: true, mission: structuredClone(mission) };
  }
  async requestMissionExecution(id) {
    const mission = this.missions.get(id);
    if (!mission) return { ok: false, reason: "not_found" };
    if (["ready", ...RUNNING_STATES].includes(mission.status)) return { ok: true, duplicate: true, mission: structuredClone(mission) };
    if (mission.status !== "draft") return { ok: false, reason: "invalid_state" };
    Object.assign(mission, { status: "ready", execution_requested_at: new Date().toISOString(), updated_at: new Date().toISOString(), last_error: null });
    return { ok: true, duplicate: false, mission: structuredClone(mission) };
  }
  async claimMission(environment) {
    if (Array.from(this.missions.values()).some((item) => RUNNING_STATES.has(item.status))) return null;
    const mission = Array.from(this.missions.values())
      .filter((item) => item.status === "ready" && item.environment === environment)
      .sort((a, b) => a.execution_requested_at.localeCompare(b.execution_requested_at))[0];
    if (!mission) return null;
    const now = new Date().toISOString();
    Object.assign(mission, { status: "uploading", claimed_at: now, updated_at: now, execution_token: crypto.randomUUID() });
    return structuredClone(mission);
  }
  async requestMissionCancellation(id) {
    const mission = this.missions.get(id);
    if (!mission) return { ok: false, reason: "not_found" };
    if (mission.status === "cancelled") return { ok: true, duplicate: true, mission: structuredClone(mission) };
    if (["completed", "failed"].includes(mission.status)) return { ok: false, reason: "invalid_state" };
    const now = new Date().toISOString();
    mission.cancel_requested_at = now;
    mission.updated_at = now;
    if (["draft", "ready"].includes(mission.status)) {
      mission.status = "cancelled";
      mission.ended_at = now;
    }
    return { ok: true, duplicate: false, mission: structuredClone(mission) };
  }
  async updateMissionStatus(id, update) {
    const mission = this.missions.get(id);
    if (!mission) return { ok: false, reason: "not_found" };
    if (mission.execution_token !== update.execution_token) return { ok: false, reason: "stale_token" };
    if (mission.status !== update.status && !TRANSITIONS[mission.status]?.has(update.status)) {
      return { ok: false, reason: "invalid_transition" };
    }
    const now = new Date().toISOString();
    Object.assign(mission, {
      status: update.status, updated_at: now, progress_current: update.progress_current,
      progress_total: update.progress_total, last_error: update.error,
    });
    if (update.status === "active" && !mission.started_at) mission.started_at = now;
    if (["completed", "failed", "cancelled"].includes(update.status)) mission.ended_at = now;
    return { ok: true, mission: structuredClone(mission) };
  }
  async listTelemetry(limit = 100) {
    return Array.from(this.telemetry.values()).sort((a, b) => b.timestamp.localeCompare(a.timestamp)).slice(0, limit);
  }
  async createTelemetry(event) {
    if (this.telemetry.has(event.telemetry_id)) return { created: false };
    this.telemetry.set(event.telemetry_id, { ...event, id: event.telemetry_id });
    return { created: true };
  }
  async getLatestTelemetry() { return (await this.listTelemetry(1))[0] ?? null; }
}

module.exports = { MemoryDetectionRepository };
