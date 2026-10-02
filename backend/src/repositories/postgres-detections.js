const MISSION_COLUMNS = `
  SELECT m.id, m.name, m.status, m.environment, m.completion_action,
         m.created_at, m.updated_at, m.started_at, m.ended_at,
         m.execution_requested_at, m.cancel_requested_at, m.claimed_at,
         m.execution_token, m.progress_current, m.progress_total, m.last_error,
         COALESCE((
           SELECT json_agg(json_build_object(
             'sequence', w.sequence, 'latitude', w.latitude, 'longitude', w.longitude,
             'relative_altitude_m', w.relative_altitude_m,
             'acceptance_radius_m', w.acceptance_radius_m, 'speed_mps', w.speed_mps
           ) ORDER BY w.sequence)
           FROM mission_waypoints w WHERE w.mission_id = m.id
         ), '[]'::json) AS waypoints
  FROM missions m`;
const MISSION_TRANSITIONS = {
  uploading: new Set(["uploaded", "failed", "cancelled"]),
  uploaded: new Set(["starting", "failed", "cancelled"]),
  starting: new Set(["active", "failed", "cancelled"]),
  active: new Set(["completed", "failed", "cancelled"]),
};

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
  async health() {
    await this.pool.query("SELECT PostGIS_Version() AS postgis_version");
    return true;
  }
  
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
    const result = await this.pool.query(`${MISSION_COLUMNS} ORDER BY m.created_at DESC`);
    return result.rows;
  }

  async getMission(id) {
    const result = await this.pool.query(`${MISSION_COLUMNS} WHERE m.id = $1`, [id]);
    return result.rows[0] ?? null;
  }

  async createMission(value) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const inserted = await client.query(
        `INSERT INTO missions (name, status, environment, completion_action, progress_total)
         VALUES ($1, 'draft', $2, $3, $4) RETURNING id`,
        [value.name, value.environment, value.completion_action, value.waypoints.length],
      );
      await this._replaceWaypoints(client, inserted.rows[0].id, value.waypoints);
      await client.query("COMMIT");
      return this.getMission(inserted.rows[0].id);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }

  async updateMission(id, value) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const updated = await client.query(
        `UPDATE missions SET name = $2, environment = $3, completion_action = $4,
             progress_current = 0, progress_total = $5, updated_at = now()
         WHERE id = $1 AND status = 'draft' RETURNING id`,
        [id, value.name, value.environment, value.completion_action, value.waypoints.length],
      );
      if (!updated.rowCount) {
        const exists = await client.query("SELECT status FROM missions WHERE id = $1", [id]);
        await client.query("ROLLBACK");
        return { ok: false, reason: exists.rowCount ? "not_draft" : "not_found" };
      }
      await client.query("DELETE FROM mission_waypoints WHERE mission_id = $1", [id]);
      await this._replaceWaypoints(client, id, value.waypoints);
      await client.query("COMMIT");
      return { ok: true, mission: await this.getMission(id) };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }

  async requestMissionExecution(id) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const locked = await client.query("SELECT status FROM missions WHERE id = $1 FOR UPDATE", [id]);
      if (!locked.rowCount) { await client.query("ROLLBACK"); return { ok: false, reason: "not_found" }; }
      const status = locked.rows[0].status;
      if (["ready", "uploading", "uploaded", "starting", "active"].includes(status)) {
        await client.query("COMMIT");
        return { ok: true, duplicate: true, mission: await this.getMission(id) };
      }
      if (status !== "draft") { await client.query("ROLLBACK"); return { ok: false, reason: "invalid_state" }; }
      await client.query(
        `UPDATE missions SET status = 'ready', execution_requested_at = now(), updated_at = now(),
             cancel_requested_at = NULL, last_error = NULL WHERE id = $1`, [id],
      );
      await client.query("COMMIT");
      return { ok: true, duplicate: false, mission: await this.getMission(id) };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }

  async claimMission(environment) {
    const result = await this.pool.query(
      `WITH gate AS (
         SELECT pg_try_advisory_xact_lock(73452026) AS acquired
       ), candidate AS (
         SELECT id FROM missions, gate
         WHERE gate.acquired AND status = 'ready' AND environment = $1
           AND NOT EXISTS (
             SELECT 1 FROM missions running
             WHERE running.status IN ('uploading', 'uploaded', 'starting', 'active')
           )
         ORDER BY execution_requested_at, created_at
         FOR UPDATE SKIP LOCKED LIMIT 1
       )
       UPDATE missions m SET status = 'uploading', claimed_at = now(), updated_at = now(),
            execution_token = gen_random_uuid()
       FROM candidate WHERE m.id = candidate.id RETURNING m.id`,
      [environment],
    );
    return result.rowCount ? this.getMission(result.rows[0].id) : null;
  }

  async requestMissionCancellation(id) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const locked = await client.query("SELECT status FROM missions WHERE id = $1 FOR UPDATE", [id]);
      if (!locked.rowCount) { await client.query("ROLLBACK"); return { ok: false, reason: "not_found" }; }
      const status = locked.rows[0].status;
      if (status === "cancelled") {
        await client.query("COMMIT");
        return { ok: true, duplicate: true, mission: await this.getMission(id) };
      }
      if (["completed", "failed"].includes(status)) {
        await client.query("ROLLBACK");
        return { ok: false, reason: "invalid_state" };
      }
      const immediate = ["draft", "ready"].includes(status);
      await client.query(
        `UPDATE missions SET cancel_requested_at = now(), updated_at = now(),
             status = CASE WHEN $2 THEN 'cancelled' ELSE status END,
             ended_at = CASE WHEN $2 THEN now() ELSE ended_at END
         WHERE id = $1`, [id, immediate],
      );
      await client.query("COMMIT");
      return { ok: true, duplicate: false, mission: await this.getMission(id) };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }

  async updateMissionStatus(id, update) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const locked = await client.query(
        "SELECT status, execution_token FROM missions WHERE id = $1 FOR UPDATE", [id],
      );
      if (!locked.rowCount) { await client.query("ROLLBACK"); return { ok: false, reason: "not_found" }; }
      const current = locked.rows[0];
      if (current.execution_token !== update.execution_token) {
        await client.query("ROLLBACK"); return { ok: false, reason: "stale_token" };
      }
      if (current.status !== update.status && !MISSION_TRANSITIONS[current.status]?.has(update.status)) {
        await client.query("ROLLBACK"); return { ok: false, reason: "invalid_transition" };
      }
      const terminal = ["completed", "failed", "cancelled"].includes(update.status);
      await client.query(
        `UPDATE missions SET status = $2, progress_current = $3, progress_total = $4,
             last_error = $5, updated_at = now(),
             started_at = CASE WHEN $2 = 'active' THEN COALESCE(started_at, now()) ELSE started_at END,
             ended_at = CASE WHEN $6 THEN now() ELSE ended_at END
         WHERE id = $1`,
        [id, update.status, update.progress_current, update.progress_total, update.error, terminal],
      );
      await client.query("COMMIT");
      return { ok: true, mission: await this.getMission(id) };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }

  async _replaceWaypoints(client, missionId, waypoints) {
    for (const waypoint of waypoints) {
      await client.query(
        `INSERT INTO mission_waypoints
          (mission_id, sequence, latitude, longitude, relative_altitude_m, acceptance_radius_m, speed_mps, location)
         VALUES ($1, $2, $3, $4, $5, $6, $7,
           ST_SetSRID(ST_MakePoint($4, $3), 4326)::geography)`,
        [missionId, waypoint.sequence, waypoint.latitude, waypoint.longitude, waypoint.relative_altitude_m,
          waypoint.acceptance_radius_m, waypoint.speed_mps],
      );
    }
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
