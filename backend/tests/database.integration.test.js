const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");
const { Pool } = require("pg");
const { PostgresDetectionRepository } = require("../src/repositories/postgres-detections");

const connectionString = process.env.TEST_DATABASE_URL;
const integrationTest = connectionString ? test : test.skip;
let pool;
let repository;
let missionId;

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
  await pool.query("TRUNCATE reports, incidents, telemetry, detection_objects, detections, missions CASCADE");
});

after(async () => {
  if (!pool) return;
  await pool.query("TRUNCATE reports, incidents, telemetry, detection_objects, detections, missions CASCADE");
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
    "INSERT INTO missions (name, status, started_at) VALUES ($1, $2, $3) RETURNING id, status",
    ["Integration mission", "active", "2099-01-01T00:00:00Z"],
  );
  missionId = result.rows[0].id;
  assert.equal(result.rows[0].status, "active");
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
  }));
  const result = await pool.query(
    `SELECT ST_Y(location::geometry) AS latitude, ST_X(location::geometry) AS longitude,
            ST_SRID(location::geometry) AS srid
     FROM detections WHERE detection_id = $1`,
    ["20990101_010101_000002"],
  );
  assert.equal(result.rows[0].latitude, 28.6139);
  assert.equal(result.rows[0].longitude, 77.209);
  assert.equal(result.rows[0].srid, 4326);
});

integrationTest("duplicate detection_id is idempotent", async () => {
  const duplicate = await repository.create(detection({ mission_id: missionId }));
  assert.equal(duplicate.created, false);
  const result = await pool.query("SELECT count(*)::int AS count FROM detections WHERE detection_id = $1", ["20990101_010101_000001"]);
  assert.equal(result.rows[0].count, 1);
});

integrationTest("telemetry insertion and retrieval", async () => {
  await pool.query(
    `INSERT INTO telemetry
      (mission_id, observed_at, source, latitude, longitude, altitude_m, location, heading_deg, groundspeed_mps, payload)
     VALUES ($1, $2, $3, $4, $5, $6,
       ST_SetSRID(ST_MakePoint($5, $4), 4326)::geography, $7, $8, $9)`,
    [missionId, "2099-01-01T01:02:00Z", "simulated_integration_test", 28.61, 77.20, 120, 90, 4.5, { fix: true }],
  );
  const result = await pool.query(
    "SELECT source, altitude_m, payload, ST_Y(location::geometry) AS latitude FROM telemetry WHERE mission_id = $1",
    [missionId],
  );
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].source, "simulated_integration_test");
  assert.equal(result.rows[0].latitude, 28.61);
  assert.equal(result.rows[0].payload.fix, true);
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

