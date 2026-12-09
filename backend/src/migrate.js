const fs = require("node:fs/promises");
const path = require("node:path");
const { Pool } = require("pg");

async function runMigrations({
  connectionString = process.env.DATABASE_URL,
  migrationsDir = process.env.MIGRATIONS_DIR ?? path.resolve(__dirname, "../../database/migrations"),
} = {}) {
  if (!connectionString) throw new Error("DATABASE_URL is required to run database migrations");
  const pool = new Pool({ connectionString });
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    const files = (await fs.readdir(migrationsDir))
      .filter((name) => /^\d+_.+\.sql$/i.test(name))
      .sort((left, right) => left.localeCompare(right, "en", { numeric: true }));
    for (const filename of files) {
      const client = await pool.connect();
      try {
        const applied = await client.query("SELECT 1 FROM schema_migrations WHERE version = $1", [filename]);
        if (applied.rowCount > 0) continue;
        const source = await fs.readFile(path.join(migrationsDir, filename), "utf8");
        const sql = source
          .replace(/^\s*BEGIN\s*;?/i, "")
          .replace(/COMMIT\s*;?\s*$/i, "");
        await client.query("BEGIN");
        try {
          await client.query(sql);
          await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [filename]);
          await client.query("COMMIT");
          console.log(`Applied database migration ${filename}`);
        } catch (error) {
          await client.query("ROLLBACK");
          throw error;
        }
      } finally {
        client.release();
      }
    }
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  runMigrations().catch((error) => {
    console.error("Database migration failed:", error.message);
    process.exitCode = 1;
  });
}

module.exports = { runMigrations };
