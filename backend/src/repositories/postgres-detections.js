class PostgresDetectionRepository {
  constructor(connectionString) {
    const { Pool } = require("pg");
    this.pool = new Pool({ connectionString });
    this.kind = "postgres";
  }
  async create(event) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const inserted = await client.query(
        `INSERT INTO detections
          (detection_id, mission_id, observed_at, source, camera, person_count, latitude, longitude, altitude_m, location, evidence_path,
           vehicle_source, vehicle_state)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9,
           CASE WHEN $7::double precision IS NULL THEN NULL ELSE ST_SetSRID(ST_MakePoint($8, $7), 4326)::geography END, $10, $11, $12)
         ON CONFLICT (detection_id) DO NOTHING RETURNING id`,
        [event.detection_id, event.mission_id ?? null, event.timestamp, event.source, event.camera,
          event.person_count, event.latitude ?? null, event.longitude ?? null, event.altitude ?? null, event.evidence_image,
          event.vehicle_source ?? "unavailable", event.vehicle_state ?? {}],
      );
      const created = inserted.rowCount === 1;
      if (created) {
        for (const object of event.detections) {
          await client.query(
            `INSERT INTO detection_objects
              (detection_id, object_type, confidence, bbox_x, bbox_y, bbox_width, bbox_height)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [inserted.rows[0].id, object.type, object.confidence, object.bbox.x, object.bbox.y, object.bbox.width, object.bbox.height],
          );
        }
      }
      await client.query("COMMIT");
      return { created, detection: await this.get(event.detection_id) };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }
  async list(limit = 100) {
    const result = await this.pool.query(
      `SELECT detection_id, observed_at AS timestamp, source, camera, person_count,
              latitude, longitude, altitude_m AS altitude, evidence_path AS evidence_image, vehicle_source, vehicle_state, created_at
       FROM detections ORDER BY observed_at DESC LIMIT $1`, [limit]);
    return result.rows;
  }
  async get(detectionId) {
    const result = await this.pool.query(
      `SELECT d.detection_id, d.observed_at AS timestamp, d.source, d.camera, d.person_count,
              d.latitude, d.longitude, d.altitude_m AS altitude, d.evidence_path AS evidence_image,
              d.vehicle_source, d.vehicle_state, d.created_at,
              COALESCE(json_agg(json_build_object('type', o.object_type, 'confidence', o.confidence,
                'bbox', json_build_object('x', o.bbox_x, 'y', o.bbox_y, 'width', o.bbox_width, 'height', o.bbox_height)
              )) FILTER (WHERE o.id IS NOT NULL), '[]') AS detections
       FROM detections d LEFT JOIN detection_objects o ON o.detection_id = d.id
       WHERE d.detection_id = $1 GROUP BY d.id`, [detectionId]);
    return result.rows[0] ?? null;
  }
  async health() { await this.pool.query("SELECT 1"); return true; }
  
  async getSummary() {
    const result = await this.pool.query(`
      SELECT 
        (SELECT COUNT(*) FROM detections) as total_detections,
        (SELECT COALESCE(SUM(person_count), 0) FROM detections) as people_detected,
        (SELECT COUNT(*) FROM missions WHERE status = 'active') as active_missions,
        (SELECT COUNT(*) FROM detections WHERE latitude IS NOT NULL) as detections_with_location,
        (SELECT COUNT(*) FROM detections WHERE latitude IS NULL) as detections_without_location
    `);
    const latest = await this.pool.query(`
      SELECT detection_id, observed_at as timestamp FROM detections ORDER BY observed_at DESC LIMIT 1
    `);
    return {
      ...result.rows[0],
      latest_detection: latest.rows[0] ?? null
    };
  }

  async listMissions() {
    const result = await this.pool.query(`SELECT id, name, status, started_at, ended_at, created_at FROM missions ORDER BY created_at DESC`);
    return result.rows;
  }

  async listTelemetry(limit = 100) {
    const result = await this.pool.query(`
      SELECT id, telemetry_id, mission_id, observed_at AS timestamp, source AS vehicle_source, connected,
             latitude, longitude, altitude_m AS absolute_altitude_m, relative_altitude_m,
             heading_deg, groundspeed_mps AS velocity_mps, battery_percentage, armed, flight_mode, gps_fix
      FROM telemetry ORDER BY observed_at DESC LIMIT $1
    `, [limit]);
    return result.rows;
  }

  async createTelemetry(event) {
    const result = await this.pool.query(
      `INSERT INTO telemetry
        (telemetry_id, observed_at, source, connected, latitude, longitude, altitude_m,
         relative_altitude_m, location, heading_deg, groundspeed_mps, battery_percentage, armed, flight_mode, gps_fix)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8,
         CASE WHEN $5::double precision IS NULL THEN NULL ELSE ST_SetSRID(ST_MakePoint($6, $5), 4326)::geography END,
         $9, $10, $11, $12, $13, $14)
       ON CONFLICT (telemetry_id) DO NOTHING RETURNING id`,
      [event.telemetry_id, event.timestamp, event.vehicle_source, event.connected,
        event.latitude, event.longitude, event.absolute_altitude_m, event.relative_altitude_m,
        event.heading_deg, event.velocity_mps, event.battery_percentage, event.armed,
        event.flight_mode, event.gps_fix],
    );
    return { created: result.rowCount === 1 };
  }

  async getLatestTelemetry() {
    const rows = await this.listTelemetry(1);
    return rows[0] ?? null;
  }
}

module.exports = { PostgresDetectionRepository };
