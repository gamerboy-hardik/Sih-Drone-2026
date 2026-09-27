const DETECTION_ID = /^(?:[0-9]{8}_[0-9]{6}_[0-9]{6}|[0-9a-fA-F-]{36})$/;
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const finiteNumber = (value) => typeof value === "number" && Number.isFinite(value);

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
  return errors.length ? { success: false, errors } : { success: true, data: value };
}

module.exports = { validateDetection };
