const DETECTION_ID = /^(?:[0-9]{8}_[0-9]{6}_[0-9]{6}|[0-9a-fA-F-]{36})$/;
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const finiteNumber = (value) => typeof value === "number" && Number.isFinite(value);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const VEHICLE_SOURCES = new Set(["unavailable", "px4_sitl", "px4_hardware"]);

function validateOptionalNumber(value, name, errors, minimum, maximum) {
  if (value === null || value === undefined) return null;
  if (!finiteNumber(value) || (minimum !== undefined && value < minimum) || (maximum !== undefined && value > maximum)) {
    errors.push(`${name} is out of range`);
    return null;
  }
  return value;
}

function validateVehicleState(value, source, errors) {
  if (value === null || value === undefined) return {};
  if (!isObject(value)) { errors.push("vehicle_state must be an object or null"); return {}; }
  if (value.vehicle_source !== undefined && value.vehicle_source !== source) errors.push("vehicle_state source must match vehicle_source");
  if (value.connected !== undefined && typeof value.connected !== "boolean") errors.push("vehicle_state.connected must be boolean");
  if (value.fresh !== undefined && typeof value.fresh !== "boolean") errors.push("vehicle_state.fresh must be boolean");
  if (value.timestamp !== undefined && (typeof value.timestamp !== "string" || Number.isNaN(Date.parse(value.timestamp)))) {
    errors.push("vehicle_state.timestamp must be ISO 8601");
  }
  const latitude = validateOptionalNumber(value.latitude, "vehicle_state.latitude", errors, -90, 90);
  const longitude = validateOptionalNumber(value.longitude, "vehicle_state.longitude", errors, -180, 180);
  if ((latitude === null) !== (longitude === null)) errors.push("vehicle_state latitude and longitude must both be null or present");
  const numeric = {
    absolute_altitude_m: validateOptionalNumber(value.absolute_altitude_m, "vehicle_state.absolute_altitude_m", errors),
    relative_altitude_m: validateOptionalNumber(value.relative_altitude_m, "vehicle_state.relative_altitude_m", errors),
    heading_deg: validateOptionalNumber(value.heading_deg, "vehicle_state.heading_deg", errors, 0, 360),
    velocity_mps: validateOptionalNumber(value.velocity_mps, "vehicle_state.velocity_mps", errors, 0),
    battery_percentage: validateOptionalNumber(value.battery_percentage, "vehicle_state.battery_percentage", errors, 0, 100),
  };
  if (value.armed !== null && value.armed !== undefined && typeof value.armed !== "boolean") errors.push("vehicle_state.armed must be boolean or null");
  for (const field of ["flight_mode", "gps_fix"]) {
    if (value[field] !== null && value[field] !== undefined && (typeof value[field] !== "string" || !value[field].trim() || value[field].length > 100)) {
      errors.push(`vehicle_state.${field} must be a non-empty string up to 100 characters or null`);
    }
  }
  return {
    timestamp: value.timestamp ?? null,
    connected: value.connected ?? false,
    vehicle_source: source,
    latitude,
    longitude,
    ...numeric,
    armed: value.armed ?? null,
    flight_mode: value.flight_mode ?? null,
    gps_fix: value.gps_fix ?? null,
    fresh: value.fresh ?? false,
  };
}

function validateDetection(value) {
  const errors = [];
  if (!isObject(value)) return { success: false, errors: ["body must be an object"] };
  if (typeof value.detection_id !== "string" || !DETECTION_ID.test(value.detection_id)) errors.push("detection_id has an unsupported format");
  if (typeof value.timestamp !== "string" || Number.isNaN(Date.parse(value.timestamp))) errors.push("timestamp must be ISO 8601");
  for (const field of ["source", "camera", "evidence_image"]) {
    if (typeof value[field] !== "string" || value[field].trim() === "") errors.push(`${field} is required`);
  }
  if (!Array.isArray(value.detections)) {
    errors.push("detections must be an array");
  } else {
    value.detections.forEach((item, index) => {
      if (!isObject(item)) { errors.push(`detections[${index}] must be an object`); return; }
      if (typeof item.type !== "string" || item.type.trim() === "") errors.push(`detections[${index}].type is required`);
      if (!finiteNumber(item.confidence) || item.confidence < 0 || item.confidence > 1) errors.push(`detections[${index}].confidence must be between 0 and 1`);
      const bbox = item.bbox;
      if (!isObject(bbox)) {
        errors.push(`detections[${index}].bbox is required`);
      } else if (!Number.isInteger(bbox.x) || bbox.x < 0 || !Number.isInteger(bbox.y) || bbox.y < 0 ||
        !Number.isInteger(bbox.width) || bbox.width <= 0 || !Number.isInteger(bbox.height) || bbox.height <= 0) {
        errors.push(`detections[${index}].bbox must contain non-negative integer coordinates and positive dimensions`);
      }
    });
  }
  if (!Number.isInteger(value.person_count) || value.person_count < 0) {
    errors.push("person_count must be a non-negative integer");
  } else if (Array.isArray(value.detections)) {
    const actual = value.detections.filter((item) => item && item.type === "person").length;
    if (actual !== value.person_count) errors.push("person_count must match person detections");
  }
  const latitude = value.latitude ?? null;
  const longitude = value.longitude ?? null;
  if ((latitude === null) !== (longitude === null)) errors.push("latitude and longitude must both be null or both be present");
  if (latitude !== null && (!finiteNumber(latitude) || latitude < -90 || latitude > 90)) errors.push("latitude must be between -90 and 90");
  if (longitude !== null && (!finiteNumber(longitude) || longitude < -180 || longitude > 180)) errors.push("longitude must be between -180 and 180");
  if (value.altitude !== null && value.altitude !== undefined && !finiteNumber(value.altitude)) errors.push("altitude must be a finite number or null");
  const vehicleSource = value.vehicle_source ?? "unavailable";
  if (!VEHICLE_SOURCES.has(vehicleSource)) errors.push("vehicle_source is unsupported");
  const vehicleState = validateVehicleState(value.vehicle_state, vehicleSource, errors);
  return errors.length ? { success: false, errors } : {
    success: true,
    data: { ...value, vehicle_source: vehicleSource, vehicle_state: vehicleState },
  };
}

function validateTelemetry(value) {
  const errors = [];
  if (!isObject(value)) return { success: false, errors: ["body must be an object"] };
  if (typeof value.telemetry_id !== "string" || !UUID.test(value.telemetry_id)) errors.push("telemetry_id must be a UUID");
  if (typeof value.timestamp !== "string" || Number.isNaN(Date.parse(value.timestamp))) errors.push("timestamp must be ISO 8601");
  if (!VEHICLE_SOURCES.has(value.vehicle_source)) errors.push("vehicle_source is unsupported");
  if (typeof value.connected !== "boolean") errors.push("connected must be boolean");
  const latitude = validateOptionalNumber(value.latitude, "latitude", errors, -90, 90);
  const longitude = validateOptionalNumber(value.longitude, "longitude", errors, -180, 180);
  if ((latitude === null) !== (longitude === null)) errors.push("latitude and longitude must both be null or both be present");
  const optional = {
    absolute_altitude_m: validateOptionalNumber(value.absolute_altitude_m, "absolute_altitude_m", errors),
    relative_altitude_m: validateOptionalNumber(value.relative_altitude_m, "relative_altitude_m", errors),
    heading_deg: validateOptionalNumber(value.heading_deg, "heading_deg", errors, 0, 360),
    velocity_mps: validateOptionalNumber(value.velocity_mps, "velocity_mps", errors, 0),
    battery_percentage: validateOptionalNumber(value.battery_percentage, "battery_percentage", errors, 0, 100),
  };
  for (const field of ["armed"]) {
    if (value[field] !== null && value[field] !== undefined && typeof value[field] !== "boolean") errors.push(`${field} must be boolean or null`);
  }
  for (const field of ["flight_mode", "gps_fix"]) {
    if (value[field] !== null && value[field] !== undefined && (typeof value[field] !== "string" || !value[field].trim() || value[field].length > 100)) {
      errors.push(`${field} must be a non-empty string up to 100 characters or null`);
    }
  }
  if (errors.length) return { success: false, errors };
  return {
    success: true,
    data: {
      telemetry_id: value.telemetry_id,
      timestamp: value.timestamp,
      vehicle_source: value.vehicle_source,
      connected: value.connected,
      latitude,
      longitude,
      ...optional,
      armed: value.armed ?? null,
      flight_mode: value.flight_mode ?? null,
      gps_fix: value.gps_fix ?? null,
    },
  };
}

module.exports = { validateDetection, validateTelemetry };
