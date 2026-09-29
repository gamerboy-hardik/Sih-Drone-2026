const MISSION_STATES = new Set([
  "draft", "ready", "uploading", "uploaded", "starting", "active", "completed", "failed", "cancelled",
]);
const WORKER_STATES = new Set(["uploading", "uploaded", "starting", "active", "completed", "failed", "cancelled"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const finite = (value) => typeof value === "number" && Number.isFinite(value);
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function validateWaypoints(value, errors) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 100) {
    errors.push("waypoints must contain between 1 and 100 items");
    return [];
  }
  return value.map((waypoint, index) => {
    if (!object(waypoint)) {
      errors.push(`waypoints[${index}] must be an object`);
      return null;
    }
    const checks = [
      ["latitude", -90, 90], ["longitude", -180, 180],
      ["relative_altitude_m", 2, 120], ["acceptance_radius_m", 0.5, 50], ["speed_mps", 0.5, 20],
    ];
    for (const [field, minimum, maximum] of checks) {
      const fieldValue = waypoint[field];
      if ((field === "acceptance_radius_m" || field === "speed_mps") && (fieldValue === undefined || fieldValue === null)) continue;
      if (!finite(fieldValue) || fieldValue < minimum || fieldValue > maximum) {
        errors.push(`waypoints[${index}].${field} must be between ${minimum} and ${maximum}`);
      }
    }
    return {
      sequence: index,
      latitude: waypoint.latitude,
      longitude: waypoint.longitude,
      relative_altitude_m: waypoint.relative_altitude_m,
      acceptance_radius_m: waypoint.acceptance_radius_m ?? null,
      speed_mps: waypoint.speed_mps ?? null,
    };
  }).filter(Boolean);
}

function validateMission(value) {
  const errors = [];
  if (!object(value)) return { success: false, errors: ["body must be an object"] };
  if (typeof value.name !== "string" || !value.name.trim() || value.name.trim().length > 120) {
    errors.push("name must be between 1 and 120 characters");
  }
  const environment = value.environment ?? "px4_sitl";
  if (environment !== "px4_sitl") errors.push("environment must be px4_sitl");
  const completionAction = value.completion_action ?? "rtl";
  if (completionAction !== "rtl") errors.push("completion_action must be rtl");
  const waypoints = validateWaypoints(value.waypoints, errors);
  return errors.length ? { success: false, errors } : {
    success: true,
    data: { name: value.name.trim(), environment, completion_action: completionAction, waypoints },
  };
}

function validateMissionStatus(value) {
  const errors = [];
  if (!object(value)) return { success: false, errors: ["body must be an object"] };
  if (!WORKER_STATES.has(value.status)) errors.push("status is not a worker-controlled mission state");
  if (typeof value.execution_token !== "string" || !UUID.test(value.execution_token)) errors.push("execution_token must be a UUID");
  const current = value.progress_current ?? 0;
  const total = value.progress_total ?? 0;
  if (!Number.isInteger(current) || !Number.isInteger(total) || current < 0 || total < 0 || current > total) {
    errors.push("mission progress must be non-negative integers with current <= total");
  }
  if (value.error !== undefined && value.error !== null && (typeof value.error !== "string" || value.error.length > 1000)) {
    errors.push("error must be a string up to 1000 characters or null");
  }
  return errors.length ? { success: false, errors } : {
    success: true,
    data: { status: value.status, execution_token: value.execution_token, progress_current: current, progress_total: total, error: value.error ?? null },
  };
}

function isMissionId(value) { return typeof value === "string" && UUID.test(value); }

module.exports = { MISSION_STATES, isMissionId, validateMission, validateMissionStatus };
