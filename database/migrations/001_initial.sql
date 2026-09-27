BEGIN;
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE missions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL,
    status text NOT NULL CHECK (status IN ('planned', 'active', 'paused', 'completed', 'aborted')),
    started_at timestamptz,
    ended_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (ended_at IS NULL OR started_at IS NULL OR ended_at >= started_at)
);

CREATE TABLE detections (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    detection_id text NOT NULL UNIQUE,
    mission_id uuid REFERENCES missions(id) ON DELETE SET NULL,
    observed_at timestamptz NOT NULL,
    source text NOT NULL,
    camera text NOT NULL,
    person_count integer NOT NULL CHECK (person_count >= 0),
    latitude double precision CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90),
    longitude double precision CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180),
    altitude_m double precision,
    location geography(Point, 4326),
    evidence_path text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((latitude IS NULL) = (longitude IS NULL))
);
CREATE INDEX detections_observed_at_idx ON detections (observed_at DESC);
CREATE INDEX detections_mission_id_idx ON detections (mission_id);
CREATE INDEX detections_location_gix ON detections USING gist (location);

CREATE TABLE detection_objects (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    detection_id uuid NOT NULL REFERENCES detections(id) ON DELETE CASCADE,
    object_type text NOT NULL,
    confidence double precision NOT NULL CHECK (confidence BETWEEN 0 AND 1),
    bbox_x integer NOT NULL CHECK (bbox_x >= 0),
    bbox_y integer NOT NULL CHECK (bbox_y >= 0),
    bbox_width integer NOT NULL CHECK (bbox_width > 0),
    bbox_height integer NOT NULL CHECK (bbox_height > 0)
);
CREATE INDEX detection_objects_detection_id_idx ON detection_objects (detection_id);

CREATE TABLE telemetry (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    mission_id uuid REFERENCES missions(id) ON DELETE CASCADE,
    observed_at timestamptz NOT NULL,
    source text NOT NULL,
    latitude double precision CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90),
    longitude double precision CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180),
    altitude_m double precision,
    location geography(Point, 4326),
    heading_deg double precision CHECK (heading_deg IS NULL OR heading_deg BETWEEN 0 AND 360),
    groundspeed_mps double precision CHECK (groundspeed_mps IS NULL OR groundspeed_mps >= 0),
    payload jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((latitude IS NULL) = (longitude IS NULL))
);
CREATE INDEX telemetry_mission_time_idx ON telemetry (mission_id, observed_at DESC);
CREATE INDEX telemetry_location_gix ON telemetry USING gist (location);

CREATE TABLE incidents (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    mission_id uuid REFERENCES missions(id) ON DELETE SET NULL,
    title text NOT NULL,
    severity text NOT NULL CHECK (severity IN ('low', 'medium', 'high', 'critical')),
    status text NOT NULL CHECK (status IN ('open', 'acknowledged', 'resolved')),
    created_at timestamptz NOT NULL DEFAULT now(),
    resolved_at timestamptz
);

CREATE TABLE reports (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    mission_id uuid REFERENCES missions(id) ON DELETE SET NULL,
    incident_id uuid REFERENCES incidents(id) ON DELETE SET NULL,
    report_type text NOT NULL,
    content jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
COMMIT;
