const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createApp } = require("../src/app");
const { MemoryDetectionRepository } = require("../src/repositories/memory-detections");

let baseUrl;
let server;
let evidenceDir;
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);
const event = {
  detection_id: "20260924_184932_946708", timestamp: "2026-09-24T18:49:32.946687+00:00",
  source: "hawkeye_rgb", camera: "/dev/video0",
  detections: [{ type: "person", confidence: 0.8967, bbox: { x: 398, y: 239, width: 522, height: 480 } }],
  person_count: 1, latitude: null, longitude: null, altitude: null, evidence_image: "20260924_184932_946708.jpg",
};

before(async () => {
  evidenceDir = await fs.mkdtemp(path.join(os.tmpdir(), "disaster-evidence-"));
  server = createApp({
    detectionRepository: new MemoryDetectionRepository(),
    evidenceDir,
    maxEvidenceBytes: 1024,
  }).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  await fs.rm(evidenceDir, { recursive: true, force: true });
});

async function uploadEvidence(filename, content = jpeg, type = "image/jpeg") {
  const form = new FormData();
  form.append("evidence", new Blob([content], { type }), filename);
  return fetch(`${baseUrl}/api/evidence/${filename}`, {
    method: "PUT",
    headers: { "x-evidence-sha256": crypto.createHash("sha256").update(content).digest("hex") },
    body: form,
  });
}

test("health endpoint preserves prototype contract", async () => {
  const response = await fetch(`${baseUrl}/api/health`);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.status, "online");
  assert.equal(body.service, "Disaster Drone Backend");
});
test("valid detection is stored and duplicate is idempotent", async () => {
  const options = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(event) };
  const first = await fetch(`${baseUrl}/api/detections`, options);
  assert.equal(first.status, 201);
  assert.equal((await first.json()).duplicate, false);
  const duplicate = await fetch(`${baseUrl}/api/detections`, options);
  assert.equal(duplicate.status, 200);
  assert.equal((await duplicate.json()).duplicate, true);
});
test("invalid GPS and confidence are rejected", async () => {
  const invalid = structuredClone(event);
  invalid.detection_id = "20260924_184933_946708";
  invalid.latitude = 91; invalid.longitude = 0; invalid.detections[0].confidence = 2;
  const response = await fetch(`${baseUrl}/api/detections`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(invalid),
  });
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.ok(body.details.some((detail) => detail.includes("latitude")));
  assert.ok(body.details.some((detail) => detail.includes("confidence")));
});
test("stored detection can be listed and retrieved", async () => {
  const list = await (await fetch(`${baseUrl}/api/detections`)).json();
  assert.equal(list.detections.length, 1);
  const retrieved = await fetch(`${baseUrl}/api/detections/${event.detection_id}`);
  assert.equal(retrieved.status, 200);
  assert.equal((await retrieved.json()).evidence_image, event.evidence_image);
});

test("evidence upload is stored and served through the existing GET route", async () => {
  const response = await uploadEvidence("successful.jpg");
  assert.equal(response.status, 201, await response.clone().text());
  assert.equal((await response.json()).duplicate, false);
  const served = await fetch(`${baseUrl}/api/evidence/successful.jpg`);
  assert.equal(served.status, 200);
  assert.deepEqual(Buffer.from(await served.arrayBuffer()), jpeg);
});

test("repeated identical evidence upload is idempotent", async () => {
  const first = await uploadEvidence("duplicate.jpg");
  assert.equal(first.status, 201, await first.clone().text());
  const retry = await uploadEvidence("duplicate.jpg");
  assert.equal(retry.status, 200);
  assert.equal((await retry.json()).duplicate, true);
  const matchingFiles = (await fs.readdir(evidenceDir)).filter((name) => name === "duplicate.jpg");
  assert.equal(matchingFiles.length, 1);
});

test("path traversal and invalid evidence filenames are rejected", async () => {
  const form = new FormData();
  form.append("evidence", new Blob([jpeg], { type: "image/jpeg" }), "escape.jpg");
  const response = await fetch(`${baseUrl}/api/evidence/..%2Fescape.jpg`, { method: "PUT", body: form });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, "invalid_filename");
});

test("non-JPEG evidence is rejected", async () => {
  const response = await uploadEvidence("invalid.jpg", Buffer.from("not an image"), "text/plain");
  assert.equal(response.status, 415);
  assert.equal((await response.json()).error, "unsupported_evidence_type");
});

test("spoofed JPEG MIME type with invalid content is rejected", async () => {
  const response = await uploadEvidence("spoofed.jpg", Buffer.from("not a jpeg"), "image/jpeg");
  assert.equal(response.status, 415);
  assert.equal((await response.json()).error, "invalid_evidence_content");
});

test("same filename with different content does not overwrite evidence", async () => {
  assert.equal((await uploadEvidence("conflict.jpg")).status, 201);
  const different = Buffer.from([0xff, 0xd8, 0xff, 0xdb, 0x01, 0x02, 0xff, 0xd9]);
  const response = await uploadEvidence("conflict.jpg", different);
  assert.equal(response.status, 409);
  assert.equal((await response.json()).error, "evidence_conflict");
  assert.deepEqual(await fs.readFile(path.join(evidenceDir, "conflict.jpg")), jpeg);
});

test("oversized evidence is rejected", async () => {
  const content = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(2048), Buffer.from([0xff, 0xd9])]);
  const response = await uploadEvidence("oversized.jpg", content);
  assert.equal(response.status, 413);
  assert.equal((await response.json()).error, "evidence_too_large");
});
