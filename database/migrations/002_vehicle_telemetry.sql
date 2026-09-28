BEGIN;

ALTER TABLE detections
    ADD COLUMN IF NOT EXISTS vehicle_source text NOT NULL DEFAULT 'unavailable',
    ADD COLUMN IF NOT EXISTS vehicle_state jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE detections DROP CONSTRAINT IF EXISTS detections_vehicle_source_check;
ALTER TABLE detections ADD CONSTRAINT detections_vehicle_source_check
    CHECK (vehicle_source IN ('unavailable', 'px4_sitl', 'px4_hardware'));

ALTER TABLE telemetry
    ADD COLUMN IF NOT EXISTS telemetry_id uuid,
    ADD COLUMN IF NOT EXISTS connected boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS relative_altitude_m double precision,
    ADD COLUMN IF NOT EXISTS battery_percentage double precision,
    ADD COLUMN IF NOT EXISTS armed boolean,
    ADD COLUMN IF NOT EXISTS flight_mode text,
    ADD COLUMN IF NOT EXISTS gps_fix text;

CREATE UNIQUE INDEX IF NOT EXISTS telemetry_telemetry_id_uidx ON telemetry (telemetry_id);
ALTER TABLE telemetry DROP CONSTRAINT IF EXISTS telemetry_source_check;
ALTER TABLE telemetry ADD CONSTRAINT telemetry_source_check
    CHECK (source IN ('unavailable', 'px4_sitl', 'px4_hardware'));
ALTER TABLE telemetry DROP CONSTRAINT IF EXISTS telemetry_battery_percentage_check;
ALTER TABLE telemetry ADD CONSTRAINT telemetry_battery_percentage_check
    CHECK (battery_percentage IS NULL OR battery_percentage BETWEEN 0 AND 100);

COMMIT;
