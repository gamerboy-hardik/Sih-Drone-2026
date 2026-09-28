const express = require("express");
const path = require("path");
const fs = require("fs");
const { validateDetection } = require("./validation");

function createApp({ detectionRepository }) {
  if (!detectionRepository) throw new Error("detectionRepository is required");
  const app = express();
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    res.header("Access-Control-Allow-Origin", "*");
    res.header("Access-Control-Allow-Headers", "Origin, X-Requested-With, Content-Type, Accept");
    next();
  });
  app.use(express.json({ limit: "1mb" }));
  app.get("/api/health", async (_request, response, next) => {
    try {
      await detectionRepository.health();
      response.json({
        status: "online",
        service: "Disaster Drone Backend",
        storage: detectionRepository.kind ?? "unknown",
        database: detectionRepository.kind === "postgres" ? "online" : "not_configured",
      });
    } catch (error) { next(error); }
  });

  const evidenceDir = path.resolve(__dirname, "../../logs/evidence");
  app.get("/api/evidence/:filename", (request, response, next) => {
    try {
      const filename = request.params.filename;
      if (!/^[a-zA-Z0-9_.-]+$/.test(filename) || filename.includes("..")) {
        return response.status(400).json({ error: "invalid_filename" });
      }
      const safePath = path.join(evidenceDir, filename);
      if (!safePath.startsWith(evidenceDir)) {
        return response.status(403).json({ error: "forbidden" });
      }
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

  app.use((error, _request, response, _next) => {
    console.error(error);
    response.status(500).json({ error: "internal_server_error" });
  });
  return app;
}

module.exports = { createApp };
