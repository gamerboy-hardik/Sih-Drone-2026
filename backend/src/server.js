const { createApp } = require("./app");
const { MemoryDetectionRepository } = require("./repositories/memory-detections");
const { PostgresDetectionRepository } = require("./repositories/postgres-detections");
const path = require("node:path");
const { LauncherOrchestrator } = require("./launcher/orchestrator");
const { loadLauncherSecrets } = require("./launcher/secrets");

const port = Number.parseInt(process.env.PORT ?? "3000", 10);
const host = process.env.HOST ?? "0.0.0.0";
const parsedMaxEvidenceBytes = Number.parseInt(process.env.MAX_EVIDENCE_BYTES ?? "10485760", 10);
const maxEvidenceBytes = Number.isSafeInteger(parsedMaxEvidenceBytes) && parsedMaxEvidenceBytes > 0
  ? parsedMaxEvidenceBytes
  : 10 * 1024 * 1024;
const repository = process.env.DATABASE_URL
  ? new PostgresDetectionRepository(process.env.DATABASE_URL)
  : new MemoryDetectionRepository();
if (!process.env.DATABASE_URL) console.warn("DATABASE_URL is unset; detections will be kept in memory and lost on restart.");

async function main() {
  const rootDir = path.resolve(__dirname, "../..");
  try {
    const secretState = loadLauncherSecrets(rootDir);
    if (secretState.loaded) console.log(`Loaded launcher credentials from ${secretState.path}`);
  } catch (error) {
    console.warn(`Launcher credential file could not be loaded (${error.code ?? error.name}); Pi control will remain disabled until access is fixed.`);
  }
  const orchestrator = await new LauncherOrchestrator({
    rootDir,
    repositoryHealth: () => repository.health(),
    latestTelemetry: () => repository.getLatestTelemetry(),
    latestDetection: async () => (await repository.list(1))[0] ?? null,
  }).initialize();
  const server = createApp({
    detectionRepository: repository,
    evidenceDir: process.env.EVIDENCE_DIR,
    maxEvidenceBytes,
    // Static opt-in remains as a backwards-compatible fallback for tests/custom embedding.
    missionExecutionEnvironment: process.env.MISSION_EXECUTION_ENVIRONMENT ?? "unavailable",
    systemOrchestrator: orchestrator,
  }).listen(port, host, () => console.log(`Disaster Drone Backend running on http://${host}:${port}`));
  const shutdown = async () => {
    await orchestrator.stopSystem();
    await orchestrator.waitForIdle();
    server.close(() => process.exit(0));
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
