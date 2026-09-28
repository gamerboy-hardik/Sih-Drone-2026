const express = require("express");
const path = require("path");
const fs = require("fs");
const multer = require("multer");
const { validateDetection, validateTelemetry } = require("./validation");
const {
  DEFAULT_MAX_EVIDENCE_BYTES,
  createEvidenceUpload,
  validateEvidenceFilename,
} = require("./evidence");

function createApp({
  detectionRepository,
  evidenceDir: configuredEvidenceDir,
  maxEvidenceBytes = DEFAULT_MAX_EVIDENCE_BYTES,
}) {
  if (!detectionRepository) throw new Error("detectionRepository is required");
  const app = express();
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    res.header("Access-Control-Allow-Origin", "*");
    res.header("Access-Control-Allow-Headers", "Origin, X-Requested-With, Content-Type, Accept, X-Evidence-SHA256");
    res.header("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS");
    if (req.method === "OPTIONS") return res.sendStatus(204);
    next();
  });
  app.use(express.json({ limit: "1mb" }));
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
        vehicle: vehicle ?? {
          connected: false,
          vehicle_source: "unavailable",
          timestamp: null,
        },
      });
    } catch (error) { next(error); }
  });

  const evidenceDir = path.resolve(configuredEvidenceDir ?? path.resolve(__dirname, "../../logs/evidence"));
  app.put(
    "/api/evidence/:filename",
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

  app.post("/api/detections", async (request, response, next) => {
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
    try { response.json({ missions: await detectionRepository.listMissions() }); } catch (error) { next(error); }
  });
  app.get("/api/telemetry", async (request, response, next) => {
    const parsed = Number.parseInt(request.query.limit ?? "100", 10);
    const limit = Number.isInteger(parsed) ? Math.min(Math.max(parsed, 1), 500) : 100;
    try { response.json({ telemetry: await detectionRepository.listTelemetry(limit) }); } catch (error) { next(error); }
  });
  app.post("/api/telemetry", async (request, response, next) => {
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
