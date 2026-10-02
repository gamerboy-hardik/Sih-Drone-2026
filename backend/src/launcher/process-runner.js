const { execFile, spawn } = require("node:child_process");

class LocalProcessRunner {
  constructor(onLog = () => {}) {
    this.onLog = onLog;
    this.processes = new Map();
  }

  async run(command, args, options = {}) {
    return new Promise((resolve, reject) => {
      execFile(command, args, { cwd: options.cwd, windowsHide: true, timeout: options.timeout ?? 60_000 }, (error, stdout, stderr) => {
        if (stdout) this.onLog(options.name ?? command, "stdout", stdout.trim());
        if (stderr) this.onLog(options.name ?? command, "stderr", stderr.trim());
        if (error) reject(error); else resolve({ stdout, stderr });
      });
    });
  }

  start(name, command, args, options = {}) {
    const existing = this.processes.get(name);
    if (existing && existing.exitCode === null) return existing;
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: { ...process.env, ...(options.env ?? {}) },
      windowsHide: true,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
    });
    this.processes.set(name, child);
    child.stdout.on("data", (chunk) => this.onLog(name, "stdout", chunk.toString().trimEnd()));
    child.stderr.on("data", (chunk) => this.onLog(name, "stderr", chunk.toString().trimEnd()));
    child.on("error", (error) => this.onLog(name, "stderr", error.message));
    child.on("exit", (code, signal) => this.onLog(name, "system", `exited code=${code} signal=${signal ?? "none"}`));
    return child;
  }

  isRunning(name) { return this.processes.get(name)?.exitCode === null; }

  async stop(name, graceMs = 5000) {
    const child = this.processes.get(name);
    if (!child || child.exitCode !== null) return false;
    child.kill("SIGTERM");
    await Promise.race([
      new Promise((resolve) => child.once("exit", resolve)),
      new Promise((resolve) => setTimeout(resolve, graceMs)),
    ]);
    if (child.exitCode === null) child.kill("SIGKILL");
    return true;
  }
}

module.exports = { LocalProcessRunner };
