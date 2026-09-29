const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");
const { Pool } = require("pg");
const { PostgresDetectionRepository } = require("../src/repositories/postgres-detections");
const telemetry = (overrides = {}) => ({
  telemetry_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  timestamp: "2099-01-01T01:02:00Z",
  vehicle_source: "px4_sitl",
  connected: true,
  latitude: 28.61,
  longitude: 77.20,
  absolute_altitude_m: 120,
  relative_altitude_m: 15,
  heading_deg: 90,
  velocity_mps: 4.5,
  battery_percentage: 80,
  armed: false,
  flight_mode: "HOLD",
  gps_fix: "FIX_3D",
  ...overrides,
});

const connectionString = process.env.TEST_DATABASE_URL;
const integrationTest = connectionString ? test : test.skip;
let pool;
let repository;
let missionId;
let sitlMission;
const TEST_DETECTION_IDS = [
  "20990101_010101_000001",
  "20990101_010101_000002",
  "20990101_010101_000003",
];

async function cleanupFixtures() {
  await pool.query("DELETE FROM detections WHERE detection_id = ANY($1::text[])", [TEST_DETECTION_IDS]);
  await pool.query("DELETE FROM telemetry WHERE telemetry_id = $1", [telemetry().telemetry_id]);
  await pool.query("DELETE FROM missions WHERE name = ANY($1::text[])", [["Integration mission", "Integration SITL mission", "Integration cancel mission"]]);
}

const detection = (overrides = {}) => ({
  detection_id: "20990101_010101_000001",
  timestamp: "2099-01-01T01:01:01.000Z",
  source: "integration_test",
  camera: "synthetic",
  detections: [{ type: "person", confidence: 0.91, bbox: { x: 10, y: 20, width: 30, height: 40 } }],
  person_count: 1,
  latitude: null,
  longitude: null,
  altitude: null,
  evidence_image: "integration-test.jpg",
  ...overrides,
});

before(async () => {
  if (!connectionString) return;
  pool = new Pool({ connectionString });
  repository = new PostgresDetectionRepository(connectionString);
  await cleanupFixtures();
});

after(async () => {
  if (!pool) return;
  await cleanupFixtures();
  await repository.pool.end();
  await pool.end();
});

integrationTest("database connectivity", async () => {
  const result = await pool.query("SELECT current_database() AS name");
  assert.equal(result.rows[0].name, "disaster");
});

integrationTest("PostGIS extension is available", async () => {
  const result = await pool.query("SELECT PostGIS_Version() AS version");
  assert.match(result.rows[0].version, /^3\./);
});

integrationTest("mission insertion", async () => {
  const result = await pool.query(
    "INSERT INTO missions (name, status) VALUES ($1, $2) RETURNING id, status",
    ["Integration mission", "draft"],
  );
  missionId = result.rows[0].id;
  assert.equal(result.rows[0].status, "draft");
});

integrationTest("detection, object, nullable GPS insertion and retrieval", async () => {
  const stored = await repository.create(detection({ mission_id: missionId }));
  assert.equal(stored.created, true);
  assert.equal(stored.detection.detection_id, "20990101_010101_000001");
  assert.equal(stored.detection.latitude, null);
  assert.equal(stored.detection.longitude, null);
  assert.equal(stored.detection.detections.length, 1);
  assert.equal(stored.detection.detections[0].bbox.width, 30);

  const rows = await pool.query(
    `SELECT d.location, count(o.id)::int AS object_count
     FROM detections d LEFT JOIN detection_objects o ON o.detection_id = d.id
     WHERE d.detection_id = $1 GROUP BY d.id`,
    ["20990101_010101_000001"],
  );
  assert.equal(rows.rows[0].location, null);
  assert.equal(rows.rows[0].object_count, 1);
});

integrationTest("valid coordinates create a PostGIS geography point", async () => {
  await repository.create(detection({
    detection_id: "20990101_010101_000002",
    latitude: 28.6139,
    longitude: 77.2090,
    altitude: 123.5,
    vehicle_source: "px4_sitl",
    vehicle_state: { vehicle_source: "px4_sitl", connected: true, fresh: true },
  }));
  const result = await pool.query(
    `SELECT ST_Y(location::geometry) AS latitude, ST_X(location::geometry) AS longitude,
            ST_SRID(location::geometry) AS srid, vehicle_source, vehicle_state
     FROM detections WHERE detection_id = $1`,
    ["20990101_010101_000002"],
  );
  assert.equal(result.rows[0].latitude, 28.6139);
  assert.equal(result.rows[0].longitude, 77.209);
  assert.equal(result.rows[0].srid, 4326);
  assert.equal(result.rows[0].vehicle_source, "px4_sitl");
  assert.equal(result.rows[0].vehicle_state.fresh, true);
});

integrationTest("duplicate detection_id is idempotent", async () => {
  const duplicate = await repository.create(detection({ mission_id: missionId }));
  assert.equal(duplicate.created, false);
  const result = await pool.query("SELECT count(*)::int AS count FROM detections WHERE detection_id = $1", ["20990101_010101_000001"]);
  assert.equal(result.rows[0].count, 1);
});

integrationTest("telemetry insertion and retrieval", async () => {
  const first = await repository.createTelemetry(telemetry());
  const duplicate = await repository.createTelemetry(telemetry());
  assert.equal(first.created, true);
  assert.equal(duplicate.created, false);
  const result = await pool.query(
    "SELECT source, altitude_m, battery_percentage, ST_Y(location::geometry) AS latitude FROM telemetry WHERE telemetry_id = $1",
    [telemetry().telemetry_id],
  );
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].source, "px4_sitl");
  assert.equal(result.rows[0].latitude, 28.61);
  assert.equal(result.rows[0].battery_percentage, 80);
  const latest = await repository.getLatestTelemetry();
  assert.equal(latest.vehicle_source, "px4_sitl");
  assert.equal(latest.gps_fix, "FIX_3D");
});

integrationTest("invalid object write rolls back its parent detection", async () => {
  await assert.rejects(
    repository.create(detection({
      detection_id: "20990101_010101_000003",
      detections: [{ type: "person", confidence: 2, bbox: { x: 1, y: 2, width: 3, height: 4 } }],
    })),
    /detection_objects_confidence_check/,
  );
  const result = await pool.query("SELECT count(*)::int AS count FROM detections WHERE detection_id = $1", ["20990101_010101_000003"]);
  assert.equal(result.rows[0].count, 0);
});

integrationTest("SITL mission and ordered waypoints persist with PostGIS locations", async () => {
  sitlMission = await repository.createMission({
    name: "Integration SITL mission", environment: "px4_sitl", completion_action: "rtl",
    waypoints: [
      { sequence: 0, latitude: 47.3977, longitude: 8.5456, relative_altitude_m: 10, acceptance_radius_m: 2, speed_mps: 4 },
      { sequence: 1, latitude: 47.3978, longitude: 8.5458, relative_altitude_m: 12, acceptance_radius_m: null, speed_mps: null },
    ],
  });
  assert.equal(sitlMission.status, "draft");
  assert.deepEqual(sitlMission.waypoints.map((waypoint) => waypoint.sequence), [0, 1]);
  const location = await pool.query(
    `SELECT ST_Y(location::geometry) AS latitude, ST_X(location::geometry) AS longitude
     FROM mission_waypoints WHERE mission_id = $1 ORDER BY sequence LIMIT 1`, [sitlMission.id],
  );
  assert.equal(location.rows[0].latitude, 47.3977);
  assert.equal(location.rows[0].longitude, 8.5456);
});

integrationTest("PostgreSQL mission execution request and claim are idempotent", async () => {
  const first = await repository.requestMissionExecution(sitlMission.id);
  const duplicate = await repository.requestMissionExecution(sitlMission.id);
  assert.equal(first.ok, true);
  assert.equal(first.duplicate, false);
  assert.equal(duplicate.duplicate, true);
  const claimed = await repository.claimMission("px4_sitl");
  assert.equal(claimed.id, sitlMission.id);
  assert.equal(claimed.status, "uploading");
  assert.match(claimed.execution_token, /^[0-9a-f-]{36}$/);
  sitlMission = claimed;
});

integrationTest("PostgreSQL enforces tokenized mission status transitions", async () => {
  const update = (status, current = 0) => repository.updateMissionStatus(sitlMission.id, {
    execution_token: sitlMission.execution_token, status,
    progress_current: current, progress_total: 2, error: null,
  });
  assert.equal((await update("active")).reason, "invalid_transition");
  assert.equal((await update("uploaded")).ok, true);
  assert.equal((await update("starting")).ok, true);
  assert.equal((await update("active", 1)).ok, true);
  const completed = await update("completed", 2);
  assert.equal(completed.mission.status, "completed");
  assert.ok(completed.mission.started_at);
  assert.ok(completed.mission.ended_at);
});

integrationTest("PostgreSQL cancellation request is safe and idempotent before claim", async () => {
  const mission = await repository.createMission({
    name: "Integration cancel mission", environment: "px4_sitl", completion_action: "rtl",
    waypoints: [{ sequence: 0, latitude: 47.3977, longitude: 8.5456, relative_altitude_m: 10, acceptance_radius_m: null, speed_mps: null }],
  });
  await repository.requestMissionExecution(mission.id);
  const first = await repository.requestMissionCancellation(mission.id);
  const duplicate = await repository.requestMissionCancellation(mission.id);
  assert.equal(first.mission.status, "cancelled");
  assert.equal(duplicate.duplicate, true);
});

