const assert = require("node:assert/strict");
const { test } = require("node:test");
const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs/promises");
const { LauncherOrchestrator } = require("../src/launcher/orchestrator");
const { LocalProcessRunner } = require("../src/launcher/process-runner");
const {
  SITL_MISSION_ADDRESS, SITL_TELEMETRY_ADDRESS, cloneDefaults, migratePersistedLauncherConfig,
  validateLauncherConfig,
} = require("../src/launcher/validation");
const { loadLauncherSecrets, parseSecretEnvironment } = require("../src/launcher/secrets");

class FakeRunner {
  constructor({ failOnStart = [] } = {}) {
    this.started = []; this.ran = []; this.stopped = [];
    this.running = new Set(); this.details = new Map(); this.failOnStart = new Set(failOnStart);
  }
  async run(command, args) { this.ran.push({ command, args }); return { stdout: "", stderr: "" }; }
  start(name, command, args) {
    if (this.running.has(name)) return { exitCode: null };
    this.started.push({ name, command, args });
    if (this.failOnStart.has(name)) this.details.set(name, "exit code 7");
    else { this.running.add(name); this.details.set(name, "running"); }
    return { exitCode: this.running.has(name) ? null : 7 };
  }
  isRunning(name) { return this.running.has(name); }
  getStatus(name) { return { known: this.details.has(name), running: this.isRunning(name), detail: this.details.get(name) ?? "not registered" }; }
  async stop(name) { this.stopped.push(name); this.running.delete(name); this.details.delete(name); return true; }
  exit(name, detail = "exit code 9") { this.running.delete(name); this.details.set(name, detail); }
}

function harness(overrides = {}) {
  const runner = overrides.runner ?? new FakeRunner();
  const options = { ...overrides };
  delete options.runner;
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
    latestTelemetry: async () => ({ connected: true, vehicle_source: "px4_sitl", timestamp: new Date().toISOString() }), sleep: async () => {},
    ...options,
  }) };
}

test("launcher configuration validates fixed camera and vehicle profiles", () => {
  const defaults = cloneDefaults();
  assert.equal(validateLauncherConfig(defaults).success, true);
  assert.equal(defaults.network.mode, "normal");
  assert.equal(defaults.sitl.distribution, "Ubuntu-24.04");
  assert.equal(defaults.sitl.px4_path, "/home/paltr/PX4-Autopilot");
  assert.match(defaults.sitl.project_path, /^\/mnt\/[a-z]\/.*Sih-Drone-2026-main$/);
  const invalid = cloneDefaults();
  invalid.camera.mode = "shell";
  invalid.vehicle.system_address = "bash -c arm";
  const result = validateLauncherConfig(invalid);
  assert.equal(result.success, false);
  assert.match(result.errors.join(" "), /camera.mode/);
  assert.match(result.errors.join(" "), /system_address/);
  const unsafePort = cloneDefaults();
  unsafePort.vehicle.system_address = "udpin://0.0.0.0:1";
  assert.equal(validateLauncherConfig(unsafePort).success, false);
  const wrongTelemetryPort = cloneDefaults();
  wrongTelemetryPort.sitl.telemetry_address = "udpin://0.0.0.0:1";
  assert.match(validateLauncherConfig(wrongTelemetryPort).errors.join(" "), /14550/);
  const invalidNetwork = cloneDefaults();
  invalidNetwork.network.mode = "public-internet";
  assert.match(validateLauncherConfig(invalidNetwork).errors.join(" "), /network.mode/);
});

test("legacy launcher configuration gains normal network defaults without losing valid endpoints", () => {
  const legacy = cloneDefaults();
  delete legacy.network;
  legacy.camera.url = "http://192.0.2.8:8080/shot.jpg";
  legacy.pi.base_url = "http://192.0.2.12:8765";
  legacy.pi.backend_url = "http://192.0.2.9:3000/api/detections";
  const migrated = migratePersistedLauncherConfig(legacy);
  const validated = validateLauncherConfig(migrated);

  assert.equal(validated.success, true);
  assert.equal(validated.data.network.mode, "normal");
  assert.equal(validated.data.camera.url, "http://192.0.2.8:8080/shot.jpg");
  assert.equal(validated.data.pi.base_url, "http://192.0.2.12:8765");
  assert.equal(validated.data.pi.backend_url, "http://192.0.2.9:3000/api/detections");
});

test("launcher configuration migration preserves an explicit field profile", () => {
  const config = cloneDefaults();
  config.network.mode = "field";
  const migrated = migratePersistedLauncherConfig(config);
  assert.equal(validateLauncherConfig(migrated).data.network.mode, "field");
});

test("field profile applies private Pi and backend endpoints without overwriting normal values", async () => {
  const piCalls = [];
  const deliveredAt = "2026-10-20T12:00:00+00:00";
  const fetchImpl = async (url, options = {}) => {
    if (String(url).includes(":8765")) {
      piCalls.push({ url: String(url), body: options.body ? JSON.parse(options.body) : null });
      return { ok: true, status: 200, json: async () => ({
        services: {
          camera: { state: "running", message: "Decoded frames" },
          ai_detector: { state: "running", message: "Inference running" },
          evidence_pipeline: { state: "running", message: "Delivery running" },
        },
        evidence: { metadata_pending: 2, pending: 1, quarantined: 0, last_successful_detection_delivery: deliveredAt },
        delivery: { state: "online", stale: false },
      }) };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };
  const { runner, orchestrator } = harness({ fetchImpl });
  const config = cloneDefaults();
  config.network.mode = "field";
  config.camera.mode = "network";
  config.camera.url = "http://192.0.2.8:8080/shot.jpg";
  config.pi.base_url = "http://192.0.2.12:8765";
  config.pi.backend_url = "http://192.0.2.9:3000/api/detections";
  config.sitl.backend_url = "http://192.0.2.9:3000/api/detections";
  await orchestrator.saveConfig(config);

  orchestrator.startSystem(); await orchestrator.waitForIdle();

  assert.equal(piCalls[0].url, "http://10.10.10.2:8765/v1/system/start");
  assert.equal(piCalls[0].body.backend_url, "http://10.10.10.1:3000/api/detections");
  for (const name of ["telemetry", "mission_worker"]) {
    const process = runner.started.find((entry) => entry.name === name);
    assert.equal(process.args.includes("BACKEND_URL=http://10.10.10.1:3000/api/detections"), true);
  }
  assert.equal(orchestrator.config.pi.base_url, "http://192.0.2.12:8765");
  assert.equal(orchestrator.config.pi.backend_url, "http://192.0.2.9:3000/api/detections");
  const network = orchestrator.snapshot().network;
  assert.equal(network.state, "online");
  assert.equal(network.pi_ip, "10.10.10.2");
  assert.equal(network.pending_detections, 2);
  assert.equal(network.pending_evidence, 1);
  assert.equal(network.last_successful_detection_delivery, deliveredAt);
  assert.equal(network.live_video_state, "disabled");
});

test("normal profile uses its saved Pi and delivery endpoints", async () => {
  let call;
  const fetchImpl = async (url, options = {}) => {
    if (String(url).includes(":8765")) {
      call = { url: String(url), body: JSON.parse(options.body) };
      return { ok: true, status: 200, json: async () => ({ services: {} }) };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };
  const { orchestrator } = harness({ fetchImpl });
  const config = cloneDefaults();
  config.camera.mode = "network";
  config.pi.base_url = "http://192.0.2.12:8765";
  config.pi.backend_url = "http://192.0.2.9:3000/api/detections";
  await orchestrator.saveConfig(config);
  await orchestrator._startPiServices();
  assert.equal(call.url, "http://192.0.2.12:8765/v1/system/start");
  assert.equal(call.body.backend_url, "http://192.0.2.9:3000/api/detections");
  assert.equal(orchestrator.snapshot().network.live_video_state, "available");
});

test("local runner records early exit diagnostics and clears owned registry on stop", async () => {
  const runner = new LocalProcessRunner();
  const failed = runner.start("early-exit", process.execPath, ["-e", "process.exit(7)"]);
  await new Promise((resolve) => failed.once("exit", resolve));
  assert.equal(runner.isRunning("early-exit"), false);
  assert.match(runner.getStatus("early-exit").detail, /exit code 7/);

  const first = runner.start("restartable", process.execPath, ["-e", "setInterval(() => {}, 1000)"]);
  assert.equal(runner.isRunning("restartable"), true);
  await runner.stop("restartable");
  assert.equal(runner.getStatus("restartable").known, false);
  const second = runner.start("restartable", process.execPath, ["-e", "setInterval(() => {}, 1000)"]);
  assert.notEqual(second.pid, first.pid);
  await runner.stop("restartable");
});

test("dashboard health accepts a slow successful operational page response", async () => {
  const calls = [];
  const { orchestrator } = harness({
    dashboardProbeTimeoutMs: 100,
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), signal: options.signal });
      await new Promise((resolve) => setTimeout(resolve, 25));
      return { ok: true, status: 200 };
    },
  });

  await orchestrator._refreshControlPlaneHealth();

  assert.equal(calls.length, 1);
  assert.equal(new URL(calls[0].url).pathname, "/launcher");
  assert.equal(new URL(calls[0].url).hostname, "127.0.0.1");
  assert.equal(calls[0].signal.aborted, false);
  assert.equal(orchestrator.services.dashboard.state, "running");
  assert.match(orchestrator.services.dashboard.message, /ready at \/launcher.*200/i);
});

test("dashboard health retries a temporary timeout before reporting success", async () => {
  let attempts = 0;
  const { orchestrator } = harness({
    dashboardProbeRetryDelayMs: 1,
    fetchImpl: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("The operation was aborted due to timeout");
      return { ok: true, status: 200 };
    },
  });

  await orchestrator._refreshControlPlaneHealth();

  assert.equal(attempts, 2);
  assert.equal(orchestrator.services.dashboard.state, "running");
  assert.equal(orchestrator.logs.some((entry) => entry.service === "dashboard" && entry.message.includes("retrying")), true);
});

test("dashboard health reports persistent failure only after exhausting retries", async () => {
  let attempts = 0;
  const { orchestrator } = harness({
    dashboardProbeRetryDelayMs: 1,
    fetchImpl: async () => {
      attempts += 1;
      throw new Error("connection refused");
    },
  });

  await orchestrator._refreshControlPlaneHealth();

  assert.equal(attempts, 2);
  assert.equal(orchestrator.services.dashboard.state, "failed");
  assert.match(orchestrator.services.dashboard.message, /after 2 attempts.*connection refused/i);
});

test("dashboard health immediately recovers a previous failure after HTTP 200", async () => {
  let available = false;
  const { orchestrator } = harness({
    dashboardProbeRetryDelayMs: 1,
    fetchImpl: async () => {
      if (!available) throw new Error("connection refused");
      return { ok: true, status: 200 };
    },
  });

  await orchestrator._refreshControlPlaneHealth();
  assert.equal(orchestrator.services.dashboard.state, "failed");

  available = true;
  await orchestrator._refreshControlPlaneHealth();

  assert.equal(orchestrator.services.dashboard.state, "running");
  assert.match(orchestrator.services.dashboard.message, /HTTP 200/);
});

test("SITL profile starts existing PX4, telemetry and mission workers", async () => {
  const { runner, orchestrator } = harness();
  const config = cloneDefaults();
  config.sitl.backend_url = "http://192.0.2.9:3000/api/detections";
  assert.equal((await orchestrator.saveConfig(config)).success, true);
  orchestrator.startSystem();
  await orchestrator.waitForIdle();
  assert.deepEqual(runner.started.map((entry) => entry.name), ["px4", "telemetry", "mission_worker"]);
  const telemetry = runner.started.find((entry) => entry.name === "telemetry");
  const mission = runner.started.find((entry) => entry.name === "mission_worker");
  assert.equal(telemetry.args.includes(`MAVSDK_SYSTEM_ADDRESS=${SITL_TELEMETRY_ADDRESS}`), true);
  assert.equal(mission.args.includes(`MAVSDK_SYSTEM_ADDRESS=${SITL_MISSION_ADDRESS}`), true);
  assert.equal(mission.args.includes(`MAVSDK_SYSTEM_ADDRESS=${SITL_TELEMETRY_ADDRESS}`), false);
  assert.equal(telemetry.args.includes("BACKEND_URL=http://192.0.2.9:3000/api/detections"), true);
  assert.equal(mission.args.includes("BACKEND_URL=http://192.0.2.9:3000/api/detections"), true);
  assert.equal(orchestrator.executionEnvironment(), "px4_sitl");
  assert.equal(orchestrator.snapshot().system_state, "degraded"); // no-camera services are intentionally waiting
});

test("offline Pi camera degrades independently and does not block SITL startup", async () => {
  const { runner, orchestrator } = harness({
    fetchImpl: async (url) => {
      if (String(url).includes(":8765")) throw new Error("camera unreachable");
      return { ok: true, status: 200, json: async () => ({}) };
    },
  });
  const config = cloneDefaults();
  config.camera.mode = "network";
  config.camera.url = "http://192.168.1.50:8080/video";
  await orchestrator.saveConfig(config);

  orchestrator.startSystem();
  await orchestrator.waitForIdle();

  assert.deepEqual(runner.started.map((entry) => entry.name), ["px4", "telemetry", "mission_worker"]);
  assert.equal(orchestrator.services.raspberry_pi.state, "running");
  assert.equal(orchestrator.services.camera.state, "degraded");
  assert.equal(orchestrator.services.ai_detector.state, "waiting");
  assert.equal(orchestrator.services.vehicle.state, "running");
  assert.equal(orchestrator.snapshot().system_state, "degraded");
  assert.equal(orchestrator.executionEnvironment(), "px4_sitl");
});

test("Pi camera recovery states normalize safely and recover to running", async () => {
  let cameraState = "source_unavailable";
  const fetchImpl = async (url) => {
    if (String(url).includes(":8765")) return { ok: true, status: 200, json: async () => ({ services: {
      camera: { state: cameraState, message: "Detector capture state" },
      ai_detector: { state: "running", message: "Detector process running" },
      evidence_pipeline: { state: "running", message: "Delivery worker running" },
    } }) };
    return { ok: true, status: 200, json: async () => ({}) };
  };
  const { orchestrator } = harness({ fetchImpl });
  const config = cloneDefaults();
  config.camera.mode = "network";
  config.camera.url = "http://192.0.2.8:8080/shot.jpg";
  await orchestrator.saveConfig(config);

  orchestrator.startSystem(); await orchestrator.waitForIdle();
  assert.equal(orchestrator.services.camera.state, "waiting");

  cameraState = "recovering";
  await orchestrator._refreshRuntimeHealth();
  assert.equal(orchestrator.services.camera.state, "degraded");

  cameraState = "permanently_failed";
  await orchestrator._refreshRuntimeHealth();
  assert.equal(orchestrator.services.camera.state, "degraded");
  assert.match(orchestrator.services.camera.message, /configured camera is unavailable/i);

  cameraState = "running";
  await orchestrator._refreshRuntimeHealth();
  assert.equal(orchestrator.services.camera.state, "running");
});

test("unsupported Pi service states become explicit failures instead of crashing status", () => {
  const { orchestrator } = harness();
  orchestrator._applyPiService("ai_detector", { state: "mystery", message: "unexpected" });
  assert.equal(orchestrator.services.ai_detector.state, "failed");
  assert.match(orchestrator.services.ai_detector.message, /unsupported state mystery/i);
});

test("SITL process is not marked running when the spawned child exits during startup", async () => {
  const runner = new FakeRunner({ failOnStart: ["telemetry"] });
  const { orchestrator } = harness({ runner });
  orchestrator.startSystem(); await orchestrator.waitForIdle();
  assert.equal(orchestrator.services.telemetry.state, "failed");
  assert.match(orchestrator.services.telemetry.message, /did not survive startup.*exit code 7/i);
  assert.equal(runner.started.some((entry) => entry.name === "mission_worker"), false);
  assert.doesNotMatch(orchestrator.services.vehicle.message, /processes run, but connected telemetry/i);
});

test("runtime health detects a dead owned SITL process despite stale running state", async () => {
  const { runner, orchestrator } = harness();
  orchestrator.startSystem(); await orchestrator.waitForIdle();
  runner.exit("telemetry", "exit code 9");
  orchestrator.setService("telemetry", "running", "stale UI state", true);
  await orchestrator._refreshRuntimeHealth();
  assert.equal(orchestrator.services.telemetry.state, "failed");
  assert.match(orchestrator.services.telemetry.message, /exit code 9/);
  assert.equal(orchestrator.services.vehicle.state, "failed");
});

test("Pi SITL health cannot overwrite the launcher-owned WSL telemetry card", async () => {
  const { orchestrator } = harness();
  const config = cloneDefaults();
  config.camera.mode = "network";
  config.camera.url = "http://127.0.0.1:8080/video";
  await orchestrator.saveConfig(config);
  orchestrator.startSystem(); await orchestrator.waitForIdle();
  await orchestrator._refreshRuntimeHealth();
  assert.equal(orchestrator.services.telemetry.state, "running");
  assert.doesNotMatch(orchestrator.services.telemetry.message, /managed in WSL/i);
});

test("Pi telemetry status remains authoritative in physical monitor-only mode", async () => {
  const { orchestrator } = harness();
  const config = cloneDefaults();
  config.vehicle.mode = "px4_hardware";
  config.camera.mode = "none";
  await orchestrator.saveConfig(config);
  orchestrator.startSystem(); await orchestrator.waitForIdle();
  await orchestrator._refreshRuntimeHealth();
  assert.equal(orchestrator.services.telemetry.state, "running");
  assert.match(orchestrator.services.telemetry.message, /Telemetry process started/);
  assert.equal(orchestrator.services.mission_worker.state, "stopped");
});

test("configuration recovery restarts only affected workers with the current backend URL", async () => {
  const { runner, orchestrator } = harness();
  orchestrator.startSystem(); await orchestrator.waitForIdle();
  const updated = structuredClone(orchestrator.config);
  updated.sitl.backend_url = "http://192.0.2.9:3000/api/detections";
  await orchestrator.saveConfig(updated);
  assert.equal(orchestrator.snapshot().recovery_required, true);
  assert.equal(orchestrator.services.telemetry.state, "degraded");
  orchestrator.restartFailed(); await orchestrator.waitForIdle();
  assert.equal(runner.started.filter((entry) => entry.name === "px4").length, 1);
  assert.equal(runner.started.filter((entry) => entry.name === "telemetry").length, 2);
  assert.equal(runner.started.filter((entry) => entry.name === "mission_worker").length, 2);
  const freshWorkers = runner.started.slice(-2);
  for (const worker of freshWorkers) assert.equal(worker.args.includes("BACKEND_URL=http://192.0.2.9:3000/api/detections"), true);
});

test("recovery restarts a dead owned worker even when its UI state says waiting", async () => {
  const { runner, orchestrator } = harness();
  orchestrator.startSystem(); await orchestrator.waitForIdle();
  runner.exit("telemetry", "exit code 9");
  orchestrator.setService("telemetry", "waiting", "stale waiting state", true);
  orchestrator.restartFailed(); await orchestrator.waitForIdle();
  assert.equal(runner.started.filter((entry) => entry.name === "telemetry").length, 2);
  assert.equal(runner.started.filter((entry) => entry.name === "px4").length, 1);
  assert.equal(runner.started.filter((entry) => entry.name === "mission_worker").length, 1);
  assert.equal(orchestrator.services.telemetry.state, "running");
});

test("persisted legacy endpoint values migrate without losing Pi configuration", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "launcher-config-migration-"));
  try {
    const configPath = path.join(directory, "launcher-config.json");
    const config = cloneDefaults();
    delete config.network;
    config.pi.base_url = "http://192.168.1.77:8765";
    config.sitl.telemetry_address = "udpin://0.0.0.0:1";
    await fs.writeFile(configPath, JSON.stringify(config));
    const { orchestrator } = harness({ rootDir: directory, configPath });
    await orchestrator.initialize();
    assert.equal(orchestrator.config.pi.base_url, "http://192.168.1.77:8765");
    assert.equal(orchestrator.config.network.mode, "normal");
    assert.equal(orchestrator.config.sitl.telemetry_address, SITL_TELEMETRY_ADDRESS);
    assert.equal(orchestrator.config.sitl.mission_address, SITL_MISSION_ADDRESS);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("persistent launcher secret file is authoritative over stale shell exports", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "launcher-secret-test-"));
  try {
    const secretDir = path.join(directory, "config");
    await fs.mkdir(secretDir);
    const token = "p".repeat(43);
    await fs.writeFile(path.join(secretDir, "launcher-secrets.env"), `PI_AGENT_TOKEN=${token}\n`);
    const environment = {};
    const state = loadLauncherSecrets(directory, environment);
    assert.equal(state.loaded, true);
    assert.equal(environment.PI_AGENT_TOKEN, token);
    environment.PI_AGENT_TOKEN = "e".repeat(43); // Simulates the old manual-export workflow.
    loadLauncherSecrets(directory, environment);
    assert.equal(environment.PI_AGENT_TOKEN, token);
    assert.throws(() => parseSecretEnvironment("PI_AGENT_TOKEN=short\n"), /at least 32/);
    assert.throws(() => parseSecretEnvironment(`UNKNOWN_SECRET=${token}\n`), /unsupported/);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("Windows installer uses ordinary icacls DACL hardening without privileged SACL APIs", async () => {
  const installer = await fs.readFile(path.resolve(__dirname, "../../scripts/install_launcher.ps1"), "utf8");
  assert.match(installer, /icacls\.exe/);
  assert.match(installer, /\/inheritance:r/);
  assert.match(installer, /\/grant:r/);
  assert.doesNotMatch(installer, /Set-Acl|SeSecurityPrivilege/);
  assert.match(installer, /setup will continue/i);
  assert.doesNotMatch(installer, /Write-(?:Host|Output)[^\r\n]*\$Token/i);
});

test("Pi credential is sent only as authorization and never copied into launcher logs", async () => {
  const token = "s".repeat(43);
  const fetchImpl = async (url, options = {}) => {
    if (String(url).includes(":8765")) {
      assert.equal(options.headers.authorization, `Bearer ${token}`);
      return { ok: false, status: 401, json: async () => ({ error: "authorization_required" }) };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };
  const { orchestrator } = harness({ fetchImpl, piAgentToken: token });
  const config = cloneDefaults();
  config.camera.mode = "network";
  config.camera.url = "http://127.0.0.1:8080/video";
  await orchestrator.saveConfig(config);
  orchestrator.startSystem(); await orchestrator.waitForIdle();
  assert.equal(JSON.stringify(orchestrator.logs).includes(token), false);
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
  assert.deepEqual([...runner.running], []);
  assert.equal(orchestrator.snapshot().system_state, "stopped");
  orchestrator.startSystem(); await orchestrator.waitForIdle();
  assert.deepEqual(runner.started.map((entry) => entry.name), [
    "px4", "telemetry", "mission_worker", "px4", "telemetry", "mission_worker",
  ]);
});

test("control mutations require loopback or a constant-time bearer token", () => {
  const { orchestrator } = harness({ controlToken: "c".repeat(32) });
  assert.equal(orchestrator.isAuthorized({ socket: { remoteAddress: "127.0.0.1" }, headers: {} }), false);
  assert.equal(orchestrator.isAuthorized({ socket: { remoteAddress: "192.0.2.8" }, headers: {} }), false);
  assert.equal(orchestrator.isAuthorized({ socket: { remoteAddress: "192.0.2.8" }, headers: { authorization: `Bearer ${"c".repeat(32)}` } }), true);
  const localOnly = harness({ controlToken: "" }).orchestrator;
  assert.equal(localOnly.isAuthorized({ socket: { remoteAddress: "127.0.0.1" }, headers: {} }), true);
  assert.equal(localOnly.isAuthorized({ socket: { remoteAddress: "192.0.2.8" }, headers: {} }), false);
});
