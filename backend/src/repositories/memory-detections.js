class MemoryDetectionRepository {
  constructor() { this.items = new Map(); this.telemetry = new Map(); this.kind = "memory"; }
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

  async listMissions() { return []; }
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
