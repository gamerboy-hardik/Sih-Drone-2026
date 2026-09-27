const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");
const { createApp } = require("../src/app");
const { MemoryDetectionRepository } = require("../src/repositories/memory-detections");

let baseUrl;
let server;
const event = {
  detection_id: "20260924_184932_946708", timestamp: "2026-09-24T18:49:32.946687+00:00",
  source: "hawkeye_rgb", camera: "/dev/video0",
  detections: [{ type: "person", confidence: 0.8967, bbox: { x: 398, y: 239, width: 522, height: 480 } }],
  person_count: 1, latitude: null, longitude: null, altitude: null, evidence_image: "20260924_184932_946708.jpg",
};

before(async () => {
  server = createApp({ detectionRepository: new MemoryDetectionRepository() }).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
after(async () => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));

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
