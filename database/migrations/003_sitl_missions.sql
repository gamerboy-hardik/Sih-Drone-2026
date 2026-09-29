BEGIN;

ALTER TABLE missions
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now(),
    ADD COLUMN IF NOT EXISTS environment text NOT NULL DEFAULT 'px4_sitl',
    ADD COLUMN IF NOT EXISTS completion_action text NOT NULL DEFAULT 'rtl',
    ADD COLUMN IF NOT EXISTS execution_requested_at timestamptz,
    ADD COLUMN IF NOT EXISTS cancel_requested_at timestamptz,
    ADD COLUMN IF NOT EXISTS claimed_at timestamptz,
    ADD COLUMN IF NOT EXISTS execution_token uuid,
    ADD COLUMN IF NOT EXISTS progress_current integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS progress_total integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS last_error text;

ALTER TABLE missions DROP CONSTRAINT IF EXISTS missions_status_check;
UPDATE missions SET status = CASE status
    WHEN 'planned' THEN 'draft'
    WHEN 'paused' THEN 'failed'
    WHEN 'aborted' THEN 'cancelled'
    ELSE status
END;
ALTER TABLE missions ALTER COLUMN status SET DEFAULT 'draft';
ALTER TABLE missions ADD CONSTRAINT missions_status_check CHECK (
    status IN ('draft', 'ready', 'uploading', 'uploaded', 'starting', 'active', 'completed', 'failed', 'cancelled')
);
ALTER TABLE missions DROP CONSTRAINT IF EXISTS missions_environment_check;
ALTER TABLE missions ADD CONSTRAINT missions_environment_check CHECK (environment = 'px4_sitl');
ALTER TABLE missions DROP CONSTRAINT IF EXISTS missions_completion_action_check;
ALTER TABLE missions ADD CONSTRAINT missions_completion_action_check CHECK (completion_action = 'rtl');
ALTER TABLE missions DROP CONSTRAINT IF EXISTS missions_progress_check;
ALTER TABLE missions ADD CONSTRAINT missions_progress_check CHECK (
    progress_current >= 0 AND progress_total >= 0 AND progress_current <= progress_total
);

CREATE TABLE IF NOT EXISTS mission_waypoints (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    mission_id uuid NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
    sequence integer NOT NULL CHECK (sequence >= 0),
    latitude double precision NOT NULL CHECK (latitude BETWEEN -90 AND 90),
    longitude double precision NOT NULL CHECK (longitude BETWEEN -180 AND 180),
    relative_altitude_m double precision NOT NULL CHECK (relative_altitude_m BETWEEN 2 AND 120),
    acceptance_radius_m double precision CHECK (acceptance_radius_m BETWEEN 0.5 AND 50),
    speed_mps double precision CHECK (speed_mps BETWEEN 0.5 AND 20),
    location geography(Point, 4326) NOT NULL,
    UNIQUE (mission_id, sequence)
);
CREATE INDEX IF NOT EXISTS mission_waypoints_location_gix ON mission_waypoints USING gist (location);
CREATE INDEX IF NOT EXISTS missions_execution_queue_idx
    ON missions (execution_requested_at, created_at) WHERE status = 'ready';

COMMIT;
