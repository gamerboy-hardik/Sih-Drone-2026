const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const { LocalProcessRunner } = require("./process-runner");
const { cloneDefaults, validateLauncherConfig } = require("./validation");

const SERVICE_NAMES = [
  "raspberry_pi", "camera", "database", "backend", "dashboard", "px4", "vehicle",
  "ai_detector", "evidence_pipeline", "telemetry", "mission_worker",
];
const STATES = new Set(["stopped", "starting", "running", "waiting", "degraded", "failed"]);

function initialServices() {
  return Object.fromEntries(SERVICE_NAMES.map((name) => [name, {
    name, state: name === "backend" ? "running" : "stopped", message: name === "backend" ? "Launcher API is serving" : "Not started",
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
    sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  }) {
    this.rootDir = rootDir;
    this.configPath = configPath ?? path.join(rootDir, "logs", "launcher-config.json");
    this.fetch = fetchImpl;
    this.piAgentToken = piAgentToken;
    this.controlToken = controlToken;
    this.repositoryHealth = repositoryHealth;
    this.latestTelemetry = latestTelemetry;
    this.sleep = sleep;
    this.config = cloneDefaults();
    this.services = initialServices();
    this.systemState = "stopped";
    this.logs = [];
    this.ownedDatabase = false;
    this.ownedPi = false;
    this.actionPromise = null;
    this.runner = runner ?? new LocalProcessRunner((...args) => this.log(...args));
  }

  async initialize() {
    try {
      const stored = JSON.parse(await fs.readFile(this.configPath, "utf8"));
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
    await this._refreshControlPlaneHealth();
    if (this.systemState !== "stopped") await this._refreshRuntimeHealth();
    return this.snapshot();
  }

  snapshot() {
    return {
      system_state: this.systemState,
      action_in_progress: Boolean(this.actionPromise),
      execution_environment: this.executionEnvironment(),
      config: this.config,
      services: Object.values(this.services),
      logs: this.logs.slice(-120),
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
      await this._startPiServices();
      if (this.config.vehicle.mode === "px4_sitl") await this._startSitl();
      else this._enforcePhysicalSafetyState();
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
    try {
      const response = await this.fetch(this.config.dashboard_url, { signal: AbortSignal.timeout(1500) });
      this.setService("dashboard", response.ok ? "running" : "degraded", `Dashboard returned HTTP ${response.status}`, false);
    } catch (error) {
      this.setService("dashboard", "failed", `Dashboard unavailable: ${error.message}`, false);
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
        backend_url: this.config.pi.backend_url,
      });
    } catch (error) {
      this.setService("raspberry_pi", "failed", `Pi startup failed: ${error.message}`, false);
      if (this.config.camera.mode !== "none") this.setService("camera", "failed", `Pi camera startup failed: ${error.message}`, false);
      throw error;
    }
    this.setService("raspberry_pi", "running", "Authenticated Pi agent responded", false);
    this.ownedPi = true;
    for (const name of ["camera", "ai_detector", "evidence_pipeline", "telemetry", "vehicle"]) {
      if (response.services?.[name]) {
        const remote = response.services[name];
        this.setService(name, remote.state, remote.message, false);
      }
    }
  }

  async _startSitl() {
    const sitl = this.config.sitl;
    const wsl = ["-d", sitl.distribution];
    this.setService("px4", "starting", "Launching PX4 SITL and Gazebo in WSL2", true);
    this.runner.start("px4", "wsl.exe", [
      ...wsl, "--cd", sitl.px4_path, "--exec", "env", `HEADLESS=${sitl.headless ? "1" : "0"}`, "make", "px4_sitl", "gz_x500",
    ], { cwd: this.rootDir });
    this.setService("px4", "running", "PX4 SITL process is running; awaiting vehicle telemetry", true);

    const workerPrefix = [...wsl, "--cd", sitl.project_path, "--exec", "env",
      "VEHICLE_PROVIDER=mavsdk", "VEHICLE_SOURCE=px4_sitl", `BACKEND_URL=${sitl.backend_url}`];
    this.setService("telemetry", "starting", "Starting existing SITL telemetry worker", true);
    this.runner.start("telemetry", "wsl.exe", [
      ...workerPrefix, `MAVSDK_SYSTEM_ADDRESS=${sitl.telemetry_address}`,
      ".venv-sitl/bin/python", "scripts/vehicle_telemetry.py",
    ], { cwd: this.rootDir });
    this.setService("telemetry", "running", "Existing telemetry worker launched", true);

    this.setService("mission_worker", "starting", "Starting existing SITL-only mission worker", true);
    this.runner.start("mission_worker", "wsl.exe", [
      ...workerPrefix, `MAVSDK_SYSTEM_ADDRESS=${sitl.mission_address}`, `MISSION_MAVSDK_SYSTEM_ADDRESS=${sitl.mission_address}`,
      ".venv-sitl/bin/python", "scripts/mission_worker.py",
    ], { cwd: this.rootDir });
    this.setService("mission_worker", "running", "SITL mission worker launched; physical sources remain rejected", true);

    this.setService("vehicle", "waiting", "Waiting for connected px4_sitl telemetry", true);
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const telemetry = await this.latestTelemetry();
      if (telemetry?.connected && telemetry.vehicle_source === "px4_sitl") {
        this.setService("vehicle", "running", "PX4 SITL MAVLink telemetry connected", true);
        return;
      }
      if (!this.runner.isRunning("px4")) break;
      await this.sleep(1000);
    }
    this.setService("vehicle", "degraded", "SITL processes run, but connected telemetry was not observed", true);
  }

  _enforcePhysicalSafetyState() {
    this.setService("px4", "waiting", "Physical Pixhawk is external; launcher does not start or command PX4", false);
    this.setService("mission_worker", "stopped", "Disabled in physical mode: no mission worker, arm, takeoff, or motor command", false);
    if (this.services.vehicle.state === "stopped") {
      this.setService("vehicle", "waiting", "Waiting for read-only physical telemetry through Pi agent", false);
    }
  }

  async _refreshRuntimeHealth() {
    const needsPi = this.config.camera.mode !== "none" || this.config.vehicle.mode === "px4_hardware";
    if (needsPi && this.piAgentToken.length >= 32) {
      try {
        const remote = await this._piRequest("/v1/health", "GET");
        this.setService("raspberry_pi", "running", "Authenticated Pi agent health check passed", false);
        for (const name of ["camera", "ai_detector", "evidence_pipeline", "telemetry"]) {
          if (remote.services?.[name]) this.setService(name, remote.services[name].state, remote.services[name].message, false);
        }
      } catch (error) {
        this.setService("raspberry_pi", "failed", `Pi agent health failed: ${error.message}`, false);
      }
    }
    if (this.config.vehicle.mode === "px4_sitl") {
      for (const name of ["px4", "telemetry", "mission_worker"]) {
        if (this.services[name].owned && !this.runner.isRunning(name)) this.setService(name, "failed", "Launcher-owned process exited", true);
      }
    }
    try {
      const telemetry = await this.latestTelemetry();
      const age = telemetry?.timestamp ? (Date.now() - Date.parse(telemetry.timestamp)) / 1000 : Number.POSITIVE_INFINITY;
      const expected = this.config.vehicle.mode;
      if (telemetry?.connected && telemetry.vehicle_source === expected && Number.isFinite(age) && age <= 30) {
        this.setService("vehicle", "running", `${expected === "px4_sitl" ? "PX4 SITL" : "Physical Pixhawk"} telemetry connected (${Math.round(age)}s old)`, this.services.vehicle.owned);
      } else if (this.services.vehicle.state === "running") {
        this.setService("vehicle", "degraded", "Vehicle telemetry is disconnected, stale, or from a different source", this.services.vehicle.owned);
      }
    } catch (error) {
      this.setService("vehicle", "degraded", `Vehicle health query failed: ${error.message}`, this.services.vehicle.owned);
    }
    const states = Object.values(this.services).map((service) => service.state);
    this.systemState = states.includes("failed") ? "failed" : states.some((state) => ["waiting", "degraded"].includes(state)) ? "degraded" : "running";
  }

  async _stop() {
    this.systemState = "starting";
    this.log("launcher", "system", "stopping launcher-owned runtime services");
    try {
      if (this.ownedPi && this.piAgentToken.length >= 32) {
        await this._piRequest("/v1/system/stop", "POST", {});
        this.ownedPi = false;
      }
      for (const name of ["mission_worker", "telemetry", "px4"]) {
        if (this.services[name].owned) await this.runner.stop(name);
        this.setService(name, "stopped", "Launcher-owned process stopped", false);
      }
      for (const name of ["camera", "ai_detector", "evidence_pipeline", "vehicle", "raspberry_pi"]) {
        this.setService(name, "stopped", "Launcher-owned remote service stopped", false);
      }
      if (this.ownedDatabase) {
        await this.runner.run("docker", ["compose", "stop", "database"], { cwd: this.rootDir, name: "database" });
        this.ownedDatabase = false;
        this.setService("database", "stopped", "Launcher-started database stopped", false);
      }
      this.systemState = "stopped";
    } catch (error) {
      this.systemState = "failed";
      this.log("launcher", "stderr", `stop failed: ${error.message}`);
    }
  }

  async _restartFailed() {
    const failed = Object.values(this.services).filter((service) => service.state === "failed").map((service) => service.name);
    this.log("launcher", "system", `restart requested for failed services: ${failed.join(", ") || "none"}`);
    if (!failed.length) return;
    await this._start();
  }

  async _piRequest(endpoint, method, body) {
    const response = await this.fetch(`${this.config.pi.base_url}${endpoint}`, {
      method,
      headers: { "content-type": "application/json", authorization: `Bearer ${this.piAgentToken}` },
      body: method === "GET" ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`Pi agent ${endpoint} returned ${response.status}: ${payload.error ?? "unknown error"}`);
    return payload;
  }
}

module.exports = { LauncherOrchestrator, SERVICE_NAMES };
