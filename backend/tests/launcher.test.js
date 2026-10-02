const assert = require("node:assert/strict");
const { test } = require("node:test");
const os = require("node:os");
const path = require("node:path");
const { LauncherOrchestrator } = require("../src/launcher/orchestrator");
const { cloneDefaults, validateLauncherConfig } = require("../src/launcher/validation");

class FakeRunner {
  constructor() { this.started = []; this.ran = []; this.stopped = []; }
  async run(command, args) { this.ran.push({ command, args }); return { stdout: "", stderr: "" }; }
  start(name, command, args) { this.started.push({ name, command, args }); return { exitCode: null }; }
  isRunning() { return true; }
  async stop(name) { this.stopped.push(name); return true; }
}

function harness(overrides = {}) {
  const runner = new FakeRunner();
  const fetchImpl = async (url) => {
    if (String(url).includes(":8765")) return { ok: true, status: 200, json: async () => ({ services: {
      camera: { state: "waiting", message: "No-camera simulation selected" },
      vehicle: { state: "waiting", message: "Physical monitor only" },
      telemetry: { state: "running", message: "Telemetry process started" },
      ai_detector: { state: "waiting", message: "No camera" },
      evidence_pipeline: { state: "waiting", message: "No camera" },
    } }) };
    return { ok: true, status: 200, json: async () => ({}) };
  };
  return { runner, orchestrator: new LauncherOrchestrator({
    rootDir: path.join(os.tmpdir(), "disaster-launcher-test"), runner, fetchImpl,
    piAgentToken: "p".repeat(32), repositoryHealth: async () => true,
    latestTelemetry: async () => ({ connected: true, vehicle_source: "px4_sitl" }), sleep: async () => {},
    ...overrides,
  }) };
}

test("launcher configuration validates fixed camera and vehicle profiles", () => {
  assert.equal(validateLauncherConfig(cloneDefaults()).success, true);
  const invalid = cloneDefaults();
  invalid.camera.mode = "shell";
  invalid.vehicle.system_address = "bash -c arm";
  const result = validateLauncherConfig(invalid);
  assert.equal(result.success, false);
  assert.match(result.errors.join(" "), /camera.mode/);
  assert.match(result.errors.join(" "), /system_address/);
});

test("SITL profile starts existing PX4, telemetry and mission workers", async () => {
  const { runner, orchestrator } = harness();
  orchestrator.startSystem();
  await orchestrator.waitForIdle();
  assert.deepEqual(runner.started.map((entry) => entry.name), ["px4", "telemetry", "mission_worker"]);
  assert.equal(orchestrator.executionEnvironment(), "px4_sitl");
  assert.equal(orchestrator.snapshot().system_state, "degraded"); // no-camera services are intentionally waiting
});

test("physical Pixhawk startup is monitor-only and cannot start a mission or flight command", async () => {
  const { runner, orchestrator } = harness();
  const config = cloneDefaults();
  config.vehicle.mode = "px4_hardware";
  config.camera.mode = "none";
  const saved = await orchestrator.saveConfig(config);
  assert.equal(saved.success, true);
  orchestrator.startSystem();
  await orchestrator.waitForIdle();
  const launchedText = JSON.stringify(runner.started).toLowerCase();
  assert.equal(runner.started.length, 0);
  for (const forbidden of ["mission", "arm", "takeoff", "motor"]) assert.equal(launchedText.includes(forbidden), false);
  assert.equal(orchestrator.executionEnvironment(), "unavailable");
  assert.equal(orchestrator.snapshot().safety.physical_vehicle_monitor_only, true);
  assert.match(orchestrator.snapshot().services.find((service) => service.name === "mission_worker").message, /no mission worker, arm, takeoff, or motor/i);
});

test("stop terminates only launcher-owned SITL processes", async () => {
  const { runner, orchestrator } = harness();
  orchestrator.startSystem(); await orchestrator.waitForIdle();
  orchestrator.stopSystem(); await orchestrator.waitForIdle();
  assert.deepEqual(runner.stopped, ["mission_worker", "telemetry", "px4"]);
  assert.equal(orchestrator.snapshot().system_state, "stopped");
});

test("control mutations require loopback or a constant-time bearer token", () => {
  const { orchestrator } = harness({ controlToken: "c".repeat(32) });
  assert.equal(orchestrator.isAuthorized({ socket: { remoteAddress: "127.0.0.1" }, headers: {} }), false);
  assert.equal(orchestrator.isAuthorized({ socket: { remoteAddress: "192.168.1.8" }, headers: {} }), false);
  assert.equal(orchestrator.isAuthorized({ socket: { remoteAddress: "192.168.1.8" }, headers: { authorization: `Bearer ${"c".repeat(32)}` } }), true);
  const localOnly = harness({ controlToken: "" }).orchestrator;
  assert.equal(localOnly.isAuthorized({ socket: { remoteAddress: "127.0.0.1" }, headers: {} }), true);
  assert.equal(localOnly.isAuthorized({ socket: { remoteAddress: "192.168.1.8" }, headers: {} }), false);
});
