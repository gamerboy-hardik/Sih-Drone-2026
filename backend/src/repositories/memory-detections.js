class MemoryDetectionRepository {
  constructor() { this.items = new Map(); this.kind = "memory"; }
  async create(event) {
    if (this.items.has(event.detection_id)) return { created: false, detection: this.items.get(event.detection_id) };
    const detection = { ...event, created_at: new Date().toISOString() };
    this.items.set(event.detection_id, detection);
    return { created: true, detection };
  }
  async list(limit = 100) { return Array.from(this.items.values()).sort((a, b) => b.timestamp.localeCompare(a.timestamp)).slice(0, limit); }
  async get(detectionId) { return this.items.get(detectionId) ?? null; }
  async health() { return true; }
}

module.exports = { MemoryDetectionRepository };
