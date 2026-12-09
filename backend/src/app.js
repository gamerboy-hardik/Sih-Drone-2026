const express = require("express");
const path = require("path");
const fs = require("fs");
const { timingSafeEqual } = require("node:crypto");
const multer = require("multer");
const { validateDetection, validateTelemetry } = require("./validation");
const { isMissionId, validateMission, validateMissionStatus } = require("./mission-validation");
const {
  DEFAULT_MAX_EVIDENCE_BYTES,
  createEvidenceUpload,
  validateEvidenceFilename,
} = require("./evidence");

function createApp({
  detectionRepository,
  evidenceDir: configuredEvidenceDir,
  maxEvidenceBytes = DEFAULT_MAX_EVIDENCE_BYTES,
  missionExecutionEnvironment = "unavailable",
  systemOrchestrator = null,
}) {
  if (!detectionRepository) throw new Error("detectionRepository is required");
  const app = express();
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    res.header("Access-Control-Allow-Origin", process.env.CORS_ORIGIN ?? "*");
    res.header("Vary", "Origin");
    res.header("Access-Control-Allow-Headers", "Origin, X-Requested-With, Content-Type, Accept, Authorization, X-Evidence-SHA256");
    res.header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, OPTIONS");
    if (req.method === "OPTIONS") return res.sendStatus(204);
    next();
  });
  app.use(express.json({ limit: "1mb" }));
  const requireIngestAuthorization = (request, response, next) => {
    const expectedValue = (process.env.BACKEND_INGEST_TOKEN ?? "").trim();
    if (expectedValue.length === 0) {
      if (process.env.NODE_ENV !== "production") return next();
      return response.status(503).json({ error: "ingest_auth_not_configured" });
    }
    const expected = Buffer.from(expectedValue);
    const suppliedValue = request.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    const supplied = Buffer.from(suppliedValue);
    if (expected.length === supplied.length && timingSafeEqual(expected, supplied)) return next();
    return response.status(401).json({ error: "ingest_authorization_required" });
  };
  const executionEnvironment = () => systemOrchestrator?.executionEnvironment?.() ?? missionExecutionEnvironment;
  app.get("/api/health", async (_request, response, next) => {
    try {
      await detectionRepository.health();
      const vehicle = typeof detectionRepository.getLatestTelemetry === "function"
        ? await detectionRepository.getLatestTelemetry()
        : null;
      response.json({
        status: "online",
        service: "Disaster Drone Backend",
        storage: detectionRepository.kind ?? "unknown",
        database: detectionRepository.kind === "postgres" ? "online" : "not_configured",
        mission_execution_environment: executionEnvironment(),
        vehicle: vehicle ?? {
          connected: false,
          vehicle_source: "unavailable",
          timestamp: null,
        },
      });
    } catch (error) { next(error); }
  });

  if (systemOrchestrator) {
    const requireLauncherAuthorization = (request, response, next) => (
      systemOrchestrator.isAuthorized(request)
        ? next()
        : response.status(401).json({ error: "launcher_authorization_required" })
    );
    app.get("/api/launcher/status", async (_request, response, next) => {
      try { response.json(await systemOrchestrator.status()); } catch (error) { next(error); }
    });
    app.get("/api/launcher/config", (_request, response) => response.json(systemOrchestrator.snapshot().config));
    app.put("/api/launcher/config", requireLauncherAuthorization, async (request, response, next) => {
      if (process.env.DEPLOYMENT_MODE === "cloud") return response.status(409).json({ error: "edge_runtime_is_local" });
      try {
        const result = await systemOrchestrator.saveConfig(request.body);
        return result.success ? response.json(result.data) : response.status(400).json({ error: "validation_failed", details: result.errors });
      } catch (error) { return next(error); }
    });
    app.post("/api/launcher/start", requireLauncherAuthorization, (_request, response) => (
      process.env.DEPLOYMENT_MODE === "cloud" ? response.status(409).json({ error: "edge_runtime_is_local" }) : response.status(202).json(systemOrchestrator.startSystem())
    ));
    app.post("/api/launcher/stop", requireLauncherAuthorization, (_request, response) => (
      process.env.DEPLOYMENT_MODE === "cloud" ? response.status(409).json({ error: "edge_runtime_is_local" }) : response.status(202).json(systemOrchestrator.stopSystem())
    ));
    app.post("/api/launcher/restart-failed", requireLauncherAuthorization, (_request, response) => (
      process.env.DEPLOYMENT_MODE === "cloud" ? response.status(409).json({ error: "edge_runtime_is_local" }) : response.status(202).json(systemOrchestrator.restartFailed())
    ));
  }

  const evidenceDir = path.resolve(configuredEvidenceDir ?? path.resolve(__dirname, "../../logs/evidence"));
  app.put(
    "/api/evidence/:filename",
    requireIngestAuthorization,
    ...createEvidenceUpload({ evidenceDir, maxBytes: maxEvidenceBytes }),
  );
  app.get("/api/evidence/:filename", (request, response, next) => {
    try {
      const filename = request.params.filename;
      if (!validateEvidenceFilename(filename)) {
        return response.status(400).json({ error: "invalid_filename" });
      }
      const safePath = path.resolve(evidenceDir, filename);
      if (!fs.existsSync(safePath)) {
        return response.status(404).json({ error: "evidence_not_found" });
      }
      response.sendFile(safePath);
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/detections", requireIngestAuthorization, async (request, response, next) => {
    const result = validateDetection(request.body);
    if (!result.success) return response.status(400).json({ error: "validation_failed", details: result.errors });
    try {
      const stored = await detectionRepository.create(result.data);
      return response.status(stored.created ? 201 : 200).json({ success: true, duplicate: !stored.created, detection_id: stored.detection.detection_id });
    } catch (error) { return next(error); }
  });
  app.get("/api/detections", async (request, response, next) => {
    const parsed = Number.parseInt(request.query.limit ?? "100", 10);
    const limit = Number.isInteger(parsed) ? Math.min(Math.max(parsed, 1), 500) : 100;
    try { response.json({ detections: await detectionRepository.list(limit) }); } catch (error) { next(error); }
  });
  app.get("/api/detections/:id", async (request, response, next) => {
    try {
      const detection = await detectionRepository.get(request.params.id);
      if (!detection) return response.status(404).json({ error: "detection_not_found" });
      return response.json(detection);
    } catch (error) { return next(error); }
  });

  app.get("/api/summary", async (_request, response, next) => {
    try { response.json(await detectionRepository.getSummary()); } catch (error) { next(error); }
  });
  app.get("/api/missions", async (_request, response, next) => {
    try {
      response.json({ missions: await detectionRepository.listMissions(), execution_environment: executionEnvironment() });
    } catch (error) { next(error); }
  });
  app.post("/api/missions", async (request, response, next) => {
    const result = validateMission(request.body);
    if (!result.success) return response.status(400).json({ error: "validation_failed", details: result.errors });
    try { return response.status(201).json(await detectionRepository.createMission(result.data)); } catch (error) { return next(error); }
  });
  app.post("/api/missions/claim", async (request, response, next) => {
    if (request.body?.environment !== "px4_sitl" || executionEnvironment() !== "px4_sitl") {
      return response.status(403).json({ error: "sitl_execution_only" });
    }
    try {
      const mission = await detectionRepository.claimMission("px4_sitl");
      return mission ? response.json(mission) : response.status(204).send();
    } catch (error) { return next(error); }
  });
  app.get("/api/missions/:id", async (request, response, next) => {
    if (!isMissionId(request.params.id)) return response.status(400).json({ error: "invalid_mission_id" });
    try {
      const mission = await detectionRepository.getMission(request.params.id);
      return mission ? response.json(mission) : response.status(404).json({ error: "mission_not_found" });
    } catch (error) { return next(error); }
  });
  app.put("/api/missions/:id", async (request, response, next) => {
    if (!isMissionId(request.params.id)) return response.status(400).json({ error: "invalid_mission_id" });
    const validated = validateMission(request.body);
    if (!validated.success) return response.status(400).json({ error: "validation_failed", details: validated.errors });
    try {
      const result = await detectionRepository.updateMission(request.params.id, validated.data);
      if (!result.ok) return response.status(result.reason === "not_found" ? 404 : 409).json({ error: result.reason });
      return response.json(result.mission);
    } catch (error) { return next(error); }
  });
  app.post("/api/missions/:id/execute", async (request, response, next) => {
    if (!isMissionId(request.params.id)) return response.status(400).json({ error: "invalid_mission_id" });
    if (executionEnvironment() !== "px4_sitl") return response.status(403).json({ error: "sitl_execution_only" });
    try {
      const mission = await detectionRepository.getMission(request.params.id);
      if (!mission) return response.status(404).json({ error: "mission_not_found" });
      if (mission.environment !== "px4_sitl") return response.status(403).json({ error: "sitl_execution_only" });
      const result = await detectionRepository.requestMissionExecution(request.params.id);
      if (!result.ok) return response.status(409).json({ error: result.reason });
      return response.status(result.duplicate ? 200 : 202).json({ duplicate: result.duplicate, mission: result.mission });
    } catch (error) { return next(error); }
  });
  app.post("/api/missions/:id/cancel", async (request, response, next) => {
    if (!isMissionId(request.params.id)) return response.status(400).json({ error: "invalid_mission_id" });
    try {
      const result = await detectionRepository.requestMissionCancellation(request.params.id);
      if (!result.ok) return response.status(result.reason === "not_found" ? 404 : 409).json({ error: result.reason });
      return response.status(result.mission.status === "cancelled" ? 200 : 202).json({ duplicate: result.duplicate, mission: result.mission });
    } catch (error) { return next(error); }
  });
  app.patch("/api/missions/:id/status", async (request, response, next) => {
    if (!isMissionId(request.params.id)) return response.status(400).json({ error: "invalid_mission_id" });
    if (executionEnvironment() !== "px4_sitl") return response.status(403).json({ error: "sitl_execution_only" });
    const validated = validateMissionStatus(request.body);
    if (!validated.success) return response.status(400).json({ error: "validation_failed", details: validated.errors });
    try {
      const result = await detectionRepository.updateMissionStatus(request.params.id, validated.data);
      if (!result.ok) return response.status(result.reason === "not_found" ? 404 : 409).json({ error: result.reason });
      return response.json(result.mission);
    } catch (error) { return next(error); }
  });
  app.get("/api/telemetry", async (request, response, next) => {
    const parsed = Number.parseInt(request.query.limit ?? "100", 10);
    const limit = Number.isInteger(parsed) ? Math.min(Math.max(parsed, 1), 500) : 100;
    try { response.json({ telemetry: await detectionRepository.listTelemetry(limit) }); } catch (error) { next(error); }
  });
  app.post("/api/telemetry", requireIngestAuthorization, async (request, response, next) => {
    const result = validateTelemetry(request.body);
    if (!result.success) return response.status(400).json({ error: "validation_failed", details: result.errors });
    try {
      const stored = await detectionRepository.createTelemetry(result.data);
      return response.status(stored.created ? 201 : 200).json({
        success: true,
        duplicate: !stored.created,
        telemetry_id: result.data.telemetry_id,
      });
    } catch (error) { return next(error); }
  });

  app.use((error, _request, response, _next) => {
    if (error instanceof multer.MulterError) {
      const status = error.code === "LIMIT_FILE_SIZE" ? 413 : 400;
      const code = error.code === "LIMIT_FILE_SIZE" ? "evidence_too_large" : "invalid_multipart_upload";
      return response.status(status).json({ error: code });
    }
    if (error.status && error.publicCode) {
      return response.status(error.status).json({ error: error.publicCode });
    }
    console.error(error);
    return response.status(500).json({ error: "internal_server_error" });
  });
  return app;
}

module.exports = { createApp };
