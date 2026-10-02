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
    if (existing && this.isRunning(name)) return existing.child;
    if (existing) this.processes.delete(name);
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: { ...process.env, ...(options.env ?? {}) },
      windowsHide: true,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const record = { child, error: null, exitCode: null, signal: null, lastMessage: "" };
    this.processes.set(name, record);
    const capture = (stream, chunk) => {
      const message = chunk.toString().trimEnd();
      if (message) record.lastMessage = message.split(/\r?\n/).at(-1).slice(0, 500);
      this.onLog(name, stream, message);
    };
    child.stdout.on("data", (chunk) => capture("stdout", chunk));
    child.stderr.on("data", (chunk) => capture("stderr", chunk));
    child.on("error", (error) => {
      record.error = error.message;
      record.lastMessage = error.message;
      this.onLog(name, "stderr", error.message);
    });
    child.on("exit", (code, signal) => {
      record.exitCode = code;
      record.signal = signal;
      this.onLog(name, "system", `exited code=${code} signal=${signal ?? "none"}`);
    });
    return child;
  }

  isRunning(name) {
    const record = this.processes.get(name);
    return Boolean(record && !record.error && record.child.exitCode === null && record.child.signalCode === null);
  }

  getStatus(name) {
    const record = this.processes.get(name);
    if (!record) return { known: false, running: false, detail: "process is not registered" };
    const exitCode = record.child.exitCode ?? record.exitCode;
    const signal = record.child.signalCode ?? record.signal;
    const terminal = record.error
      || (exitCode !== null ? `exit code ${exitCode}` : null)
      || (signal ? `signal ${signal}` : null);
    const reason = terminal && record.lastMessage && record.lastMessage !== terminal
      ? `${terminal}; last output: ${record.lastMessage}`
      : terminal || record.lastMessage || "process is not running";
    return { known: true, running: this.isRunning(name), pid: record.child.pid, exitCode, signal, detail: reason };
  }

  async stop(name, graceMs = 5000) {
    const record = this.processes.get(name);
    if (!record) return false;
    const child = record.child;
    try {
      if (this.isRunning(name)) {
        child.kill("SIGTERM");
        await Promise.race([
          new Promise((resolve) => child.once("exit", resolve)),
          new Promise((resolve) => setTimeout(resolve, graceMs)),
        ]);
        if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      }
      return true;
    } finally {
      this.processes.delete(name);
    }
  }
}

module.exports = { LocalProcessRunner };
