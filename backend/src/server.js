const { createApp } = require("./app");
const { MemoryDetectionRepository } = require("./repositories/memory-detections");
const { PostgresDetectionRepository } = require("./repositories/postgres-detections");

const port = Number.parseInt(process.env.PORT ?? "3000", 10);
const host = process.env.HOST ?? "0.0.0.0";
const repository = process.env.DATABASE_URL
  ? new PostgresDetectionRepository(process.env.DATABASE_URL)
  : new MemoryDetectionRepository();
if (!process.env.DATABASE_URL) console.warn("DATABASE_URL is unset; detections will be kept in memory and lost on restart.");
createApp({ detectionRepository: repository }).listen(port, host, () => console.log(`Disaster Drone Backend running on http://${host}:${port}`));
