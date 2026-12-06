const CAMERA_MODES = new Set(["v4l2", "android_usb", "network", "none"]);
const VEHICLE_MODES = new Set(["px4_sitl", "px4_hardware"]);
const NETWORK_MODES = new Set(["normal", "field"]);
const SITL_TELEMETRY_ADDRESS = "udpin://0.0.0.0:14550";
const SITL_MISSION_ADDRESS = "udpin://0.0.0.0:14540";
const BACKEND_DETECTIONS_URL = `http://${process.env.HOST ?? "192.168.1.5"}:3010/api/detections`;

const DEFAULT_CONFIG = Object.freeze({
  network: {
    mode: "normal",
  },
  camera: {
    mode: "network",
    device: "/dev/video0",
    url: "http://10.39.8.132:8080/shot.jpg",
  },
  vehicle: {
    mode: "px4_sitl",
    system_address: "udpin://0.0.0.0:14540",
  },
  pi: {
    base_url: process.env.DISASTER_PI_AGENT_URL ?? "http://10.39.8.197:8765",
    backend_url: BACKEND_DETECTIONS_URL,
  },
  sitl: {
    distribution: "Ubuntu-24.04",
    px4_path: "/home/paltr/PX4-Autopilot",
    project_path: "/mnt/c/Users/paltr/Documents/Codex/2026-11-29/okay/work/Sih-Drone-2026-main/Sih-Drone-2026-main",
    telemetry_address: SITL_TELEMETRY_ADDRESS,
    mission_address: SITL_MISSION_ADDRESS,
    backend_url: BACKEND_DETECTIONS_URL,
    headless: true,
  },
  dashboard_url: "http://127.0.0.1:3011",
});

function cloneDefaults() { return structuredClone(DEFAULT_CONFIG); }
function object(value) { return value !== null && typeof value === "object" && !Array.isArray(value); }
function text(value, maximum = 500) { return typeof value === "string" && value.trim() && value.length <= maximum; }

function validHttpUrl(value) {
  if (!text(value, 1000)) return false;
  try { return ["http:", "https:"].includes(new URL(value).protocol); } catch { return false; }
}

function validMavsdkAddress(value) {
  if (!text(value, 300)) return false;
  const udp = /^(?:udpin|udpout):\/\/[A-Za-z0-9._-]+:(\d{1,5})$/.exec(value);
  if (udp) {
    const port = Number.parseInt(udp[1], 10);
    return port >= 1024 && port <= 65535;
  }
  return /^serial:\/\/[A-Za-z0-9._/:-]+(?:\?[A-Za-z0-9._=&-]+)?$/.test(value);
}

function migratePersistedLauncherConfig(value) {
  if (!object(value)) return value;
  const defaults = cloneDefaults();
  return {
    ...defaults,
    ...value,
    network: { ...defaults.network, ...(object(value.network) ? value.network : {}) },
    camera: { ...defaults.camera, ...(object(value.camera) ? value.camera : {}) },
    vehicle: { ...defaults.vehicle, ...(object(value.vehicle) ? value.vehicle : {}) },
    pi: { ...defaults.pi, ...(object(value.pi) ? value.pi : {}) },
    sitl: {
      ...defaults.sitl,
      ...(object(value.sitl) ? value.sitl : {}),
      telemetry_address: SITL_TELEMETRY_ADDRESS,
      mission_address: SITL_MISSION_ADDRESS,
    },
  };
}

function validateLauncherConfig(value) {
  const errors = [];
  if (!object(value)) return { success: false, errors: ["configuration must be an object"] };
  const network = value.network;
  const camera = value.camera;
  const vehicle = value.vehicle;
  const pi = value.pi;
  const sitl = value.sitl;
  if (!object(network) || !NETWORK_MODES.has(network.mode)) errors.push("network.mode is unsupported");
  if (!object(camera) || !CAMERA_MODES.has(camera.mode)) errors.push("camera.mode is unsupported");
  if (!text(camera?.device, 100)) errors.push("camera.device is required");
  if (!text(camera?.url, 1000)) errors.push("camera.url is required");
  if (camera?.mode === "v4l2" && (!text(camera.device, 100) || !/^\/dev\/video\d+$/.test(camera.device))) {
    errors.push("camera.device must be a /dev/videoN path");
  }
  if (["android_usb", "network"].includes(camera?.mode) && !validHttpUrl(camera.url)) {
    errors.push("camera.url must be an HTTP(S) URL");
  }
  if (!object(vehicle) || !VEHICLE_MODES.has(vehicle.mode)) errors.push("vehicle.mode is unsupported");
  if (!validMavsdkAddress(vehicle?.system_address)) errors.push("vehicle.system_address is invalid");
  if (!object(pi) || !validHttpUrl(pi.base_url)) errors.push("pi.base_url must be an HTTP(S) URL");
  if (!validHttpUrl(pi?.backend_url)) errors.push("pi.backend_url must be an HTTP(S) URL reachable from the Pi");
  if (!object(sitl)) errors.push("sitl configuration is required");
  for (const field of ["distribution", "px4_path", "project_path"]) {
    if (!text(sitl?.[field], 500)) errors.push(`sitl.${field} is required`);
  }
  if (sitl?.telemetry_address !== SITL_TELEMETRY_ADDRESS) errors.push(`sitl.telemetry_address must be ${SITL_TELEMETRY_ADDRESS}`);
  if (sitl?.mission_address !== SITL_MISSION_ADDRESS) errors.push(`sitl.mission_address must be ${SITL_MISSION_ADDRESS}`);
  if (!validHttpUrl(sitl?.backend_url)) errors.push("sitl.backend_url must be an HTTP(S) URL");
  if (typeof sitl?.headless !== "boolean") errors.push("sitl.headless must be boolean");
  if (!validHttpUrl(value.dashboard_url)) errors.push("dashboard_url must be an HTTP(S) URL");
  if (errors.length) return { success: false, errors };
  return {
    success: true,
    data: {
      network: { mode: network.mode },
      camera: { mode: camera.mode, device: camera.device.trim(), url: camera.url.trim() },
      vehicle: { mode: vehicle.mode, system_address: vehicle.system_address.trim() },
      pi: { base_url: pi.base_url.replace(/\/$/, ""), backend_url: pi.backend_url.replace(/\/$/, "") },
      sitl: {
        distribution: sitl.distribution.trim(), px4_path: sitl.px4_path.trim(), project_path: sitl.project_path.trim(),
        telemetry_address: sitl.telemetry_address.trim(), mission_address: sitl.mission_address.trim(),
        backend_url: sitl.backend_url.replace(/\/$/, ""), headless: sitl.headless,
      },
      dashboard_url: value.dashboard_url.replace(/\/$/, ""),
    },
  };
}

module.exports = {
  CAMERA_MODES, VEHICLE_MODES, NETWORK_MODES, SITL_TELEMETRY_ADDRESS, SITL_MISSION_ADDRESS,
  cloneDefaults, migratePersistedLauncherConfig, validateLauncherConfig, validMavsdkAddress,
};
