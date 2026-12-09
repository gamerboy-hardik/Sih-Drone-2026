const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const { LocalProcessRunner } = require("./process-runner");
const { cloneDefaults, migratePersistedLauncherConfig, validateLauncherConfig } = require("./validation");

const SERVICE_NAMES = [
  "raspberry_pi", "camera", "database", "backend", "dashboard", "px4", "vehicle",
  "ai_detector", "evidence_pipeline", "telemetry", "mission_worker",
];
const STATES = new Set(["stopped", "starting", "running", "waiting", "degraded", "failed"]);
const SITL_PROCESS_NAMES = ["px4", "telemetry", "mission_worker"];
const PI_CAMERA_STATE_MAP = new Map([
  ["source_unavailable", "waiting"],
  ["temporary_frame_failure", "degraded"],
  ["recovering", "degraded"],
  ["permanently_failed", "failed"],
]);
const FIELD_PI_AGENT_URL = "http://10.10.10.2:8765";
const FIELD_BACKEND_URL = "http://10.10.10.1:3000/api/detections";

function initialServices() {
  return Object.fromEntries(SERVICE_NAMES.map((name) => [name, {
    name, state: name === "backend" ? "running" : "stopped", message: name === "backend" ? "Launcher API is serving" : "Not started by this launcher",
    updated_at: new Date().toISOString(), owned: false,
  }]));
}

class LauncherOrchestrator {
  constructor({
    rootDir,
    configPath,
    runner,
    fetchImpl = global.fetch,
    piAgentToken = process.env.PI_AGENT_TOKEN ?? "",
    controlToken = process.env.LAUNCHER_CONTROL_TOKEN ?? "",
    repositoryHealth = async () => true,
    latestTelemetry = async () => null,
    latestDetection = async () => null,
    sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
    startupGraceMs = 750,
    dashboardProbeTimeoutMs = 5000,
    dashboardProbeAttempts = 2,
    dashboardProbeRetryDelayMs = 250,
  }) {
    this.rootDir = rootDir;
    this.configPath = configPath ?? path.join(rootDir, "logs", "launcher-config.json");
    this.fetch = fetchImpl;
    this.piAgentToken = piAgentToken;
    this.controlToken = controlToken;
    this.cloudDeployment = process.env.DEPLOYMENT_MODE === "cloud";
    this.repositoryHealth = repositoryHealth;
    this.latestTelemetry = latestTelemetry;
    this.latestDetection = latestDetection;
    this.sleep = sleep;
    this.startupGraceMs = startupGraceMs;
    this.dashboardProbeTimeoutMs = dashboardProbeTimeoutMs;
    this.dashboardProbeAttempts = dashboardProbeAttempts;
    this.dashboardProbeRetryDelayMs = dashboardProbeRetryDelayMs;
    this.config = cloneDefaults();
    this.services = initialServices();
    this.systemState = "stopped";
    this.logs = [];
    this.ownedDatabase = false;
    this.ownedPi = false;
    this.actionPromise = null;
    this.restartRequired = new Set();
    this.networkMetrics = {
      pi_latency_ms: null,
      backend_latency_ms: null,
      backend_reachable_from_pi: null,
      backend_from_pi_latency_ms: null,
      last_successful_detection_delivery: null,
      pending_detections: 0,
      pending_evidence: 0,
      quarantined_evidence: 0,
    };
    this.runner = runner ?? new LocalProcessRunner((...args) => this.log(...args));
  }

  async initialize() {
    try {
      const stored = migratePersistedLauncherConfig(JSON.parse(await fs.readFile(this.configPath, "utf8")));
      const result = validateLauncherConfig(stored);
      if (result.success) this.config = result.data;
      else this.log("launcher", "stderr", `ignored invalid saved configuration: ${result.errors.join("; ")}`);
    } catch (error) {
      if (error.code !== "ENOENT") this.log("launcher", "stderr", `configuration read failed: ${error.message}`);
    }
    return this;
  }

  async saveConfig(value) {
    if (this.actionPromise) return { success: false, errors: ["cannot change configuration while a launcher action is running"] };
    const result = validateLauncherConfig(value);
    if (!result.success) return result;
    this._recordConfigurationRestarts(this.config, result.data);
    this.config = result.data;
    await fs.mkdir(path.dirname(this.configPath), { recursive: true });
    await fs.writeFile(this.configPath, `${JSON.stringify(this.config, null, 2)}\n`, { mode: 0o600 });
    this.log("launcher", "system", "configuration saved (secrets remain environment-only)");
    return { success: true, data: this.config };
  }

  isAuthorized(request) {
    const address = request.socket?.remoteAddress ?? "";
    const loopback = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(address);
    if (this.controlToken.length < 32) return loopback;
    const supplied = request.headers.authorization?.replace(/^Bearer\s+/i, "") ?? "";
    const expected = Buffer.from(this.controlToken);
    const actual = Buffer.from(supplied);
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  }

  executionEnvironment() {
    return this.config.vehicle.mode === "px4_sitl"
      && this.services.mission_worker.state === "running"
      && this.runner.isRunning("mission_worker")
      && ["running", "degraded"].includes(this.systemState)
      ? "px4_sitl" : "unavailable";
  }

  startSystem() {
    if (!this.actionPromise) this.actionPromise = this._start().finally(() => { this.actionPromise = null; });
    return this.snapshot();
  }

  stopSystem() {
    if (!this.actionPromise) this.actionPromise = this._stop().finally(() => { this.actionPromise = null; });
    return this.snapshot();
  }

  restartFailed() {
    if (!this.actionPromise) this.actionPromise = this._restartFailed().finally(() => { this.actionPromise = null; });
    return this.snapshot();
  }

  async waitForIdle() { if (this.actionPromise) await this.actionPromise; }

  async status() {
    if (this.cloudDeployment) {
      this.setService("backend", "running", "Cloud API is serving", false);
      this.setService("dashboard", "running", "Dashboard is hosted as a separate Railway service", false);
      try {
        await this.repositoryHealth();
        this.setService("database", "running", "PostgreSQL/PostGIS health query passed", false);
      } catch (error) {
        this.setService("database", "failed", `Database health failed: ${error.message}`, false);
      }
      this.setService("raspberry_pi", "waiting", "Edge runtime is local; no Pi agent is attached to this cloud service", false);
      this.setService("camera", "waiting", "Camera remains on the local Pi or ground station", false);
      this.setService("ai_detector", "waiting", "Detector remains on the local Pi or ground station", false);
      this.setService("evidence_pipeline", "waiting", "Evidence uploads require an explicitly configured edge-to-cloud connection", false);
      this.setService("px4", "waiting", "PX4 SITL runs on the local ground station, not Railway", false);
      this.setService("vehicle", "waiting", "No MAVLink vehicle is attached to the cloud service", false);
      this.setService("telemetry", "waiting", "Telemetry arrives only after a ground-station worker is connected", false);
      this.setService("mission_worker", "stopped", "Cloud stores mission drafts; flight execution stays on the local SITL ground station", false);
      this.systemState = Object.values(this.services).some((service) => service.state === "failed") ? "failed" : "degraded";
      return this.snapshot();
    }
    await this._refreshControlPlaneHealth();
    if (this.systemState !== "stopped") await this._refreshRuntimeHealth();
    else await this._refreshExternalRuntimeObservations();
    return this.snapshot();
  }

  async _refreshExternalRuntimeObservations() {
    const [detectionResult, telemetryResult] = await Promise.allSettled([
      this.latestDetection(),
      this.latestTelemetry(),
    ]);
    const detection = detectionResult.status === "fulfilled" ? detectionResult.value : null;
    const telemetry = telemetryResult.status === "fulfilled" ? telemetryResult.value : null;
    const now = Date.now();

    const eventTime = Date.parse(detection?.created_at ?? detection?.timestamp ?? "");
    const eventAgeMs = Number.isFinite(eventTime) ? Math.max(0, now - eventTime) : Number.POSITIVE_INFINITY;
    const eventAgeMinutes = Number.isFinite(eventAgeMs) ? Math.round(eventAgeMs / 60_000) : null;
    const eventState = eventAgeMs <= 2 * 60_000 ? "running" : eventAgeMs <= 10 * 60_000 ? "degraded" : "waiting";
    const eventMessage = Number.isFinite(eventAgeMs)
      ? `Pi event last received ${eventAgeMinutes} min ago; Pi process health requires its agent token`
      : "No Pi event available; process health requires the Pi agent token";

    for (const name of ["raspberry_pi", "camera", "ai_detector"]) {
      this.setService(name, eventState, eventMessage, false);
    }

    let evidenceExists = false;
    if (typeof detection?.evidence_image === "string" && detection.evidence_image.trim()) {
      const evidencePath = path.join(this.rootDir, "logs", "evidence", path.basename(detection.evidence_image));
      try { await fs.access(evidencePath); evidenceExists = true; } catch {}
    }
    const evidenceState = evidenceExists ? eventState : eventAgeMs <= 10 * 60_000 ? "degraded" : "waiting";
    const evidenceMessage = evidenceExists
      ? `${eventMessage}; latest evidence file is stored locally`
      : `${eventMessage}; latest evidence file is not confirmed locally`;
    this.setService("evidence_pipeline", evidenceState, evidenceMessage, false);

    const telemetryTime = Date.parse(telemetry?.timestamp ?? "");
    const telemetryAgeMs = Number.isFinite(telemetryTime) ? Math.max(0, now - telemetryTime) : Number.POSITIVE_INFINITY;
    const externalSitl = telemetry?.connected === true
      && telemetry.vehicle_source === "px4_sitl"
      && telemetryAgeMs <= 30_000;
    if (externalSitl) {
      const ageSeconds = Math.round(telemetryAgeMs / 1000);
      const detail = `Live PX4 SITL telemetry observed (${ageSeconds}s old); runtime is outside this launcher`;
      for (const name of ["px4", "vehicle", "telemetry"]) this.setService(name, "running", detail, false);
    } else {
      const detail = "No fresh PX4 SITL telemetry observed; launcher has not started this runtime";
      for (const name of ["px4", "vehicle", "telemetry"]) {
        if (!this.services[name].owned) this.setService(name, "waiting", detail, false);
      }
    }
  }

  snapshot() {
    return {
      system_state: this.systemState,
      action_in_progress: Boolean(this.actionPromise),
      execution_environment: this.executionEnvironment(),
      config: this.config,
      services: Object.values(this.services),
      logs: this.logs.slice(-120),
      network: this._networkSnapshot(),
      recovery_required: this.restartRequired.size > 0,
      safety: {
        physical_vehicle_monitor_only: this.config.vehicle.mode === "px4_hardware",
        mission_execution_enabled: this.executionEnvironment() === "px4_sitl",
      },
    };
  }

  setService(name, state, message, owned = this.services[name]?.owned ?? false) {
    if (!this.services[name] || !STATES.has(state)) throw new Error(`invalid launcher service state: ${name}/${state}`);
    const previous = this.services[name];
    if (previous?.state === state && previous?.message === message && previous?.owned === owned) return;
    this.services[name] = { name, state, message, owned, updated_at: new Date().toISOString() };
    this.log(name, state === "failed" ? "stderr" : "system", `${state}: ${message}`);
  }

  _applyPiService(name, remote) {
    let state = name === "camera" ? (PI_CAMERA_STATE_MAP.get(remote?.state) ?? remote?.state) : remote?.state;
    let message = typeof remote?.message === "string" && remote.message ? remote.message : "Pi agent did not provide a status message";
    if (!STATES.has(state)) {
      message = `Pi agent reported unsupported state ${String(remote?.state ?? "missing")}`;
      state = "failed";
    }
    if (this.config.vehicle.mode === "px4_sitl" && name === "camera" && state === "failed") {
      state = "degraded";
      message = `Configured camera is unavailable: ${message}`;
    } else if (this.config.vehicle.mode === "px4_sitl" && ["ai_detector", "evidence_pipeline"].includes(name)
      && state === "stopped") {
      state = "waiting";
    }
    this.setService(name, state, message, false);
  }

  _effectivePiBaseUrl() {
    return this.config.network.mode === "field" ? FIELD_PI_AGENT_URL : this.config.pi.base_url;
  }

  _effectivePiBackendUrl() {
    return this.config.network.mode === "field" ? FIELD_BACKEND_URL : this.config.pi.backend_url;
  }

  _effectiveSitlBackendUrl() {
    return this.config.network.mode === "field" ? FIELD_BACKEND_URL : this.config.sitl.backend_url;
  }

  _recordPiHealth(payload) {
    const evidence = payload?.evidence ?? {};
    const delivery = payload?.delivery ?? {};
    this.networkMetrics.pending_detections = Number(evidence.metadata_pending ?? 0);
    this.networkMetrics.pending_evidence = Number(evidence.pending ?? 0);
    this.networkMetrics.quarantined_evidence = Number(evidence.quarantined ?? 0);
    this.networkMetrics.last_successful_detection_delivery = evidence.last_successful_detection_delivery ?? null;
    this.networkMetrics.backend_reachable_from_pi = delivery.stale === false
      ? delivery.state === "online" ? true : delivery.state === "offline" ? false : null
      : null;
  }

  _networkSnapshot() {
    const needsPi = this.config.camera.mode !== "none" || this.config.vehicle.mode === "px4_hardware";
    const piState = this.services.raspberry_pi.state;
    const backendState = this.services.backend.state;
    const piReachable = needsPi ? piState === "running" ? true : piState === "failed" ? false : null : null;
    const backendReachable = backendState === "running" ? true : backendState === "failed" ? false : null;
    const remoteBackend = needsPi ? this.networkMetrics.backend_reachable_from_pi : null;
    const offline = backendReachable === false || piReachable === false || remoteBackend === false;
    const incomplete = backendReachable !== true || (needsPi && (piReachable !== true || remoteBackend !== true));
    return {
      mode: this.config.network.mode,
      state: offline ? "offline" : incomplete ? "degraded" : "online",
      ground_station_ip: this.config.network.mode === "field" ? "10.10.10.1" : null,
      pi_ip: this.config.network.mode === "field" ? "10.10.10.2" : null,
      pi_reachable: piReachable,
      backend_reachable: backendReachable,
      backend_reachable_from_pi: remoteBackend,
      pi_latency_ms: this.networkMetrics.pi_latency_ms,
      backend_latency_ms: this.networkMetrics.backend_latency_ms,
      backend_from_pi_latency_ms: this.networkMetrics.backend_from_pi_latency_ms,
      last_successful_detection_delivery: this.networkMetrics.last_successful_detection_delivery,
      pending_detections: this.networkMetrics.pending_detections,
      pending_evidence: this.networkMetrics.pending_evidence,
      quarantined_evidence: this.networkMetrics.quarantined_evidence,
      store_and_forward_active: true,
      live_video_state: this.config.network.mode === "field" ? "disabled" : "available",
    };
  }

  log(service, stream, message) {
    if (!message) return;
    for (const line of String(message).split(/\r?\n/).filter(Boolean)) {
      this.logs.push({ timestamp: new Date().toISOString(), service, stream, message: line.slice(0, 2000) });
    }
    if (this.logs.length > 500) this.logs.splice(0, this.logs.length - 500);
  }

  async _start() {
    this.systemState = "starting";
    this.log("launcher", "system", `starting profile camera=${this.config.camera.mode} vehicle=${this.config.vehicle.mode}`);
    try {
      await this._startDatabase();
      await this._refreshControlPlaneHealth();
      if (this.config.vehicle.mode === "px4_hardware") {
        await this._stopOwnedSitlProcesses("Disabled by physical monitor-only profile");
      }
      try {
        await this._startPiServices();
      } catch (error) {
        if (this.config.vehicle.mode !== "px4_sitl") throw error;
        this.log("launcher", "stderr", `Pi edge pipeline is degraded; continuing independent SITL startup: ${error.message}`);
        this.setService("raspberry_pi", "running", "Authenticated Pi agent is online; camera pipeline is degraded", false);
        this.setService("camera", "degraded", `Configured camera is unavailable: ${error.message}`, false);
        this.setService("ai_detector", "waiting", "Pi inference is waiting for a reachable real camera", false);
        this.setService("evidence_pipeline", "waiting", "Durable evidence pipeline is idle until real inference starts", false);
      }
      if (this.config.vehicle.mode === "px4_sitl") await this._startSitl();
      else {
        this._enforcePhysicalSafetyState();
      }
      const failed = Object.values(this.services).some((service) => service.state === "failed");
      const degraded = Object.values(this.services).some((service) => ["degraded", "waiting"].includes(service.state));
      this.systemState = failed ? "failed" : degraded ? "degraded" : "running";
    } catch (error) {
      this.systemState = "failed";
      this.log("launcher", "stderr", error.stack ?? error.message);
    }
  }

  async _startDatabase() {
    this.setService("database", "starting", "Checking PostgreSQL/PostGIS health");
    try {
      await this.repositoryHealth();
      this.setService("database", "running", "PostgreSQL/PostGIS health query passed", false);
      return;
    } catch {}
    await this.runner.run("docker", ["compose", "up", "-d", "database"], { cwd: this.rootDir, name: "database" });
    this.ownedDatabase = true;
    for (let attempt = 0; attempt < 12; attempt += 1) {
      try {
        await this.repositoryHealth();
        this.setService("database", "running", "PostgreSQL/PostGIS started and health query passed", true);
        return;
      } catch { await this.sleep(1000); }
    }
    this.setService("database", "failed", "Database did not become healthy", true);
    throw new Error("PostgreSQL/PostGIS health check failed");
  }

  async _refreshControlPlaneHealth() {
    this.setService("backend", "running", "Launcher API is serving", false);
    const dashboardUrl = new URL("/launcher", `${this.config.dashboard_url}/`).toString();
    let dashboardFailure = null;
    for (let attempt = 1; attempt <= this.dashboardProbeAttempts; attempt += 1) {
      if (this.services.dashboard.state !== "running") {
        this.setService(
          "dashboard",
          this.systemState === "starting" ? "starting" : "waiting",
          `Checking dashboard readiness (attempt ${attempt}/${this.dashboardProbeAttempts})`,
          false,
        );
      }
      try {
        const response = await this.fetch(dashboardUrl, { signal: AbortSignal.timeout(this.dashboardProbeTimeoutMs) });
        if (response.ok) {
          this.setService("dashboard", "running", `Dashboard ready at /launcher (HTTP ${response.status})`, false);
          dashboardFailure = null;
          break;
        }
        dashboardFailure = new Error(`Dashboard returned HTTP ${response.status}`);
      } catch (error) {
        dashboardFailure = error;
      }
      if (attempt < this.dashboardProbeAttempts) {
        this.setService(
          "dashboard",
          this.systemState === "starting" ? "starting" : "waiting",
          `Dashboard not ready; retrying (${attempt}/${this.dashboardProbeAttempts})`,
          false,
        );
        await this.sleep(this.dashboardProbeRetryDelayMs);
      }
    }
    if (dashboardFailure) {
      this.setService("dashboard", "failed", `Dashboard unavailable after ${this.dashboardProbeAttempts} attempts: ${dashboardFailure.message}`, false);
    }
    try {
      await this.repositoryHealth();
      this.setService("database", "running", "PostgreSQL/PostGIS health query passed", this.ownedDatabase);
    } catch (error) {
      if (this.services.database.state !== "starting") this.setService("database", "failed", `Database health failed: ${error.message}`, this.ownedDatabase);
    }
  }

  async _startPiServices() {
    const needed = this.config.camera.mode !== "none" || this.config.vehicle.mode === "px4_hardware";
    if (!needed) {
      this.setService("raspberry_pi", "waiting", "Pi not required for no-camera SITL profile", false);
      this.setService("camera", "waiting", "No-camera simulation selected", false);
      this.setService("ai_detector", "waiting", "Detector intentionally not started", false);
      this.setService("evidence_pipeline", "waiting", "No detector events in no-camera mode", false);
      return;
    }
    if (this.piAgentToken.length < 32) {
      for (const name of ["raspberry_pi", "camera", "ai_detector", "evidence_pipeline"]) {
        this.setService(name, "failed", "PI_AGENT_TOKEN must contain at least 32 characters", false);
      }
      throw new Error("Pi agent authentication is not configured");
    }
    this.setService("raspberry_pi", "starting", "Contacting authenticated Pi agent");
    let response;
    try {
      response = await this._piRequest("/v1/system/start", "POST", {
        camera: this.config.camera,
        vehicle: this.config.vehicle,
        backend_url: this._effectivePiBackendUrl(),
      });
    } catch (error) {
      this.setService("raspberry_pi", "failed", `Pi startup failed: ${error.message}`, false);
      if (this.config.camera.mode !== "none") this.setService("camera", "failed", `Pi camera startup failed: ${error.message}`, false);
      throw error;
    }
    this.setService("raspberry_pi", "running", "Authenticated Pi agent responded", false);
    this._recordPiHealth(response);
    this.ownedPi = true;
    const remoteNames = this.config.vehicle.mode === "px4_hardware"
      ? ["camera", "ai_detector", "evidence_pipeline", "telemetry", "vehicle"]
      : ["camera", "ai_detector", "evidence_pipeline"];
    for (const name of remoteNames) {
      if (response.services?.[name]) {
        this._applyPiService(name, response.services[name]);
      }
    }
  }

  async _startSitl() {
    await this._startSitlProcess("px4");
    await this._startSitlProcess("telemetry");
    await this._startSitlProcess("mission_worker");

    this.setService("vehicle", "waiting", "Waiting for connected px4_sitl telemetry", true);
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const dead = this._markDeadOwnedSitlProcesses();
      if (dead.length) {
        this.setService("vehicle", "failed", `SITL unavailable because launcher-owned ${dead.join(", ")} exited`, true);
        throw new Error(`SITL startup process exited: ${dead.join(", ")}`);
      }
      const telemetry = await this.latestTelemetry();
      const age = telemetry?.timestamp ? (Date.now() - Date.parse(telemetry.timestamp)) / 1000 : Number.POSITIVE_INFINITY;
      if (telemetry?.connected && telemetry.vehicle_source === "px4_sitl" && age <= 30) {
        this.setService("vehicle", "running", "PX4 SITL MAVLink telemetry connected", true);
        return;
      }
      await this.sleep(1000);
    }
    this.setService("vehicle", "degraded", "SITL processes run, but connected telemetry was not observed", true);
  }

  _sitlProcessDefinition(name) {
    const sitl = this.config.sitl;
    const wsl = ["-d", sitl.distribution];
    const workerPrefix = [...wsl, "--cd", sitl.project_path, "--exec", "env",
      "VEHICLE_PROVIDER=mavsdk", "VEHICLE_SOURCE=px4_sitl", `BACKEND_URL=${this._effectiveSitlBackendUrl()}`];
    if (name === "px4") return {
      args: [...wsl, "--cd", sitl.px4_path, "--exec", "env", `HEADLESS=${sitl.headless ? "1" : "0"}`, "make", "px4_sitl", "gz_x500"],
      starting: "Launching PX4 SITL and Gazebo in WSL2",
      running: "PX4 SITL process survived startup; awaiting vehicle telemetry",
    };
    if (name === "telemetry") return {
      args: [...workerPrefix, `MAVSDK_SYSTEM_ADDRESS=${sitl.telemetry_address}`, ".venv-sitl/bin/python", "scripts/vehicle_telemetry.py"],
      starting: "Starting existing SITL telemetry worker",
      running: `Telemetry worker survived startup using ${sitl.telemetry_address}`,
    };
    if (name === "mission_worker") return {
      args: [...workerPrefix, `MAVSDK_SYSTEM_ADDRESS=${sitl.mission_address}`, `MISSION_MAVSDK_SYSTEM_ADDRESS=${sitl.mission_address}`,
        ".venv-sitl/bin/python", "scripts/mission_worker.py"],
      starting: "Starting existing SITL-only mission worker",
      running: "SITL mission worker survived startup; physical sources remain rejected",
    };
    throw new Error(`unknown SITL process: ${name}`);
  }

  async _startSitlProcess(name) {
    const definition = this._sitlProcessDefinition(name);
    if (this.restartRequired.has(name) && this.runner.isRunning(name)) await this.runner.stop(name);
    this.setService(name, "starting", definition.starting, true);
    this.runner.start(name, "wsl.exe", definition.args, { cwd: this.rootDir });
    await this.sleep(this.startupGraceMs);
    if (!this.runner.isRunning(name)) {
      const detail = this.runner.getStatus?.(name)?.detail ?? "process exited during startup";
      this.setService(name, "failed", `Launcher-owned process did not survive startup: ${detail}`, true);
      throw new Error(`${name} failed during startup: ${detail}`);
    }
    this.restartRequired.delete(name);
    this.setService(name, "running", definition.running, true);
  }

  _enforcePhysicalSafetyState() {
    this.setService("px4", "waiting", "Physical Pixhawk is external; launcher does not start or command PX4", false);
    this.setService("mission_worker", "stopped", "Disabled in physical mode: no mission worker, arm, takeoff, or motor command", false);
    if (this.services.vehicle.state === "stopped") {
      this.setService("vehicle", "waiting", "Waiting for read-only physical telemetry through Pi agent", false);
    }
  }

  async _refreshRuntimeHealth() {
    let deadSitl = [];
    const needsPi = this.config.camera.mode !== "none" || this.config.vehicle.mode === "px4_hardware";
    if (needsPi && this.piAgentToken.length >= 32) {
      try {
        const remote = await this._piRequest("/v1/health", "GET");
        this.setService("raspberry_pi", "running", "Authenticated Pi agent health check passed", false);
        this._recordPiHealth(remote);
        const remoteNames = this.config.vehicle.mode === "px4_hardware"
          ? ["camera", "ai_detector", "evidence_pipeline", "telemetry"]
          : ["camera", "ai_detector", "evidence_pipeline"];
        for (const name of remoteNames) {
          if (!remote.services?.[name]) continue;
          this._applyPiService(name, remote.services[name]);
        }
      } catch (error) {
        this.setService("raspberry_pi", "failed", `Pi agent health failed: ${error.message}`, false);
      }
    }
    if (this.config.vehicle.mode === "px4_sitl") {
      deadSitl = this._markDeadOwnedSitlProcesses();
      if (deadSitl.length) {
        this.setService("vehicle", "failed", `SITL unavailable because launcher-owned ${deadSitl.join(", ")} exited`, true);
      }
    }
    try {
      if (deadSitl.length) throw new Error("launcher-owned SITL process is not running");
      const telemetry = await this.latestTelemetry();
      const age = telemetry?.timestamp ? (Date.now() - Date.parse(telemetry.timestamp)) / 1000 : Number.POSITIVE_INFINITY;
      const expected = this.config.vehicle.mode;
      if (telemetry?.connected && telemetry.vehicle_source === expected && Number.isFinite(age) && age <= 30) {
        this.setService("vehicle", "running", `${expected === "px4_sitl" ? "PX4 SITL" : "Physical Pixhawk"} telemetry connected (${Math.round(age)}s old)`, this.services.vehicle.owned);
      } else if (this.services.vehicle.state === "running") {
        this.setService("vehicle", "degraded", "Vehicle telemetry is disconnected, stale, or from a different source", this.services.vehicle.owned);
      }
    } catch (error) {
      if (!deadSitl.length) this.setService("vehicle", "degraded", `Vehicle health query failed: ${error.message}`, this.services.vehicle.owned);
    }
    const states = Object.values(this.services).map((service) => service.state);
    this.systemState = states.includes("failed") ? "failed" : states.some((state) => ["waiting", "degraded"].includes(state)) ? "degraded" : "running";
  }

  async _stop() {
    this.systemState = "starting";
    this.log("launcher", "system", "stopping launcher-owned runtime services");
    const errors = [];
    try {
      if (this.ownedPi && this.piAgentToken.length >= 32) {
        try {
          await this._piRequest("/v1/system/stop", "POST", {});
          this.ownedPi = false;
        } catch (error) { errors.push(`Pi stop: ${error.message}`); }
      }
      await this._stopOwnedSitlProcesses("Launcher-owned process stopped", errors);
      for (const name of ["camera", "ai_detector", "evidence_pipeline", "vehicle", "raspberry_pi"]) {
        this.setService(name, "stopped", "Launcher-owned remote service stopped", false);
      }
      if (this.ownedDatabase) {
        try {
          await this.runner.run("docker", ["compose", "stop", "database"], { cwd: this.rootDir, name: "database" });
          this.ownedDatabase = false;
          this.setService("database", "stopped", "Launcher-started database stopped", false);
        } catch (error) { errors.push(`database stop: ${error.message}`); }
      }
      this.restartRequired.clear();
      if (errors.length) throw new Error(errors.join("; "));
      this.systemState = "stopped";
    } catch (error) {
      this.systemState = "failed";
      this.log("launcher", "stderr", `stop failed: ${error.message}`);
    }
  }

  async _restartFailed() {
    const dead = this.config.vehicle.mode === "px4_sitl" ? this._markDeadOwnedSitlProcesses() : [];
    const failed = Object.values(this.services).filter((service) => service.state === "failed").map((service) => service.name);
    const targets = [...new Set([...dead, ...this.restartRequired, ...failed.filter((name) => SITL_PROCESS_NAMES.includes(name))])];
    this.log("launcher", "system", `recovery requested for: ${[...new Set([...targets, ...failed])].join(", ") || "none"}`);
    if (!targets.length && !failed.length) return;
    for (const name of targets) {
      await this.runner.stop(name);
      this.setService(name, "stopped", "Cleared failed launcher-owned process before recovery", false);
    }
    await this._start();
  }

  _recordConfigurationRestarts(previous, next) {
    if (!SITL_PROCESS_NAMES.some((name) => this.services[name].owned || this.runner.isRunning(name))) return;
    const affected = new Set();
    if (previous.vehicle.mode !== next.vehicle.mode || previous.sitl.distribution !== next.sitl.distribution) {
      SITL_PROCESS_NAMES.forEach((name) => affected.add(name));
    }
    if (previous.sitl.px4_path !== next.sitl.px4_path || previous.sitl.headless !== next.sitl.headless) affected.add("px4");
    for (const field of ["project_path", "backend_url", "telemetry_address", "mission_address"]) {
      if (previous.sitl[field] !== next.sitl[field]) {
        affected.add("telemetry");
        affected.add("mission_worker");
      }
    }
    for (const name of affected) {
      this.restartRequired.add(name);
      if (this.services[name].owned) this.setService(name, "degraded", "Configuration changed; restart required to apply it", true);
    }
  }

  _markDeadOwnedSitlProcesses() {
    const dead = [];
    for (const name of SITL_PROCESS_NAMES) {
      if (!this.services[name].owned || this.runner.isRunning(name)) continue;
      const detail = this.runner.getStatus?.(name)?.detail ?? "process is not running";
      this.setService(name, "failed", `Launcher-owned process exited: ${detail}`, true);
      dead.push(name);
    }
    return dead;
  }

  async _stopOwnedSitlProcesses(message, errors = []) {
    for (const name of [...SITL_PROCESS_NAMES].reverse()) {
      if (this.services[name].owned) {
        try { await this.runner.stop(name); } catch (error) { errors.push(`${name} stop: ${error.message}`); }
      }
      this.restartRequired.delete(name);
      this.setService(name, "stopped", message, false);
    }
  }

  async _piRequest(endpoint, method, body) {
    const started = Date.now();
    try {
      const response = await this.fetch(`${this._effectivePiBaseUrl()}${endpoint}`, {
        method,
        headers: { "content-type": "application/json", authorization: `Bearer ${this.piAgentToken}` },
        body: method === "GET" ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
      });
      this.networkMetrics.pi_latency_ms = Date.now() - started;
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(`Pi agent ${endpoint} returned ${response.status}: ${payload.error ?? "unknown error"}`);
      return payload;
    } catch (error) {
      this.networkMetrics.pi_latency_ms = null;
      throw error;
    }
  }
}

module.exports = { LauncherOrchestrator, SERVICE_NAMES, SITL_PROCESS_NAMES };
