const fs = require("node:fs");
const path = require("node:path");

const ALLOWED_SECRET_NAMES = new Set(["PI_AGENT_TOKEN", "LAUNCHER_CONTROL_TOKEN"]);

function parseSecretEnvironment(contents) {
  const values = {};
  for (const rawLine of String(contents).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const separator = line.indexOf("=");
    if (separator < 1) throw new Error("invalid launcher secret file line");
    const name = line.slice(0, separator).trim();
    const value = line.slice(separator + 1).trim();
    if (!ALLOWED_SECRET_NAMES.has(name)) throw new Error(`unsupported launcher secret: ${name}`);
    if (value.length < 32) throw new Error(`${name} must contain at least 32 characters`);
    values[name] = value;
  }
  if (!values.PI_AGENT_TOKEN) throw new Error("PI_AGENT_TOKEN is missing from launcher secret file");
  return values;
}

function loadLauncherSecrets(rootDir, environ = process.env) {
  const configured = environ.LAUNCHER_SECRETS_FILE;
  const secretPath = configured
    ? path.resolve(rootDir, configured)
    : path.join(rootDir, "config", "launcher-secrets.env");
  if (!fs.existsSync(secretPath)) return { loaded: false, path: secretPath };
  const values = parseSecretEnvironment(fs.readFileSync(secretPath, "utf8"));
  for (const [name, value] of Object.entries(values)) environ[name] = value;
  return { loaded: true, path: secretPath };
}

module.exports = { loadLauncherSecrets, parseSecretEnvironment };
