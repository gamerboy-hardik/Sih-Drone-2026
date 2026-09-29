'use client';

import { useEffect, useMemo } from 'react';
import Link from 'next/link';
import L from 'leaflet';
import { MapContainer, Marker, Polyline, Popup, TileLayer, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import 'leaflet-defaulticon-compatibility/dist/leaflet-defaulticon-compatibility.css';
import 'leaflet-defaulticon-compatibility';
import type { DetectionRecord, MissionRecord, VehicleTelemetryRecord } from '../lib/api';
import styles from './MapComponent.module.css';

const FALLBACK_CENTER: [number, number] = [37.7749, -122.4194];
const TELEMETRY_MAX_AGE_MS = 30_000;

function hasValidCoordinate(latitude: number | null, longitude: number | null): boolean {
  return latitude !== null && longitude !== null
    && Number.isFinite(latitude) && Number.isFinite(longitude)
    && latitude >= -90 && latitude <= 90
    && longitude >= -180 && longitude <= 180;
}

function isFreshTelemetry(telemetry: VehicleTelemetryRecord): boolean {
  const observedAt = Date.parse(telemetry.timestamp);
  if (!Number.isFinite(observedAt)) return false;
  const age = Date.now() - observedAt;
  return age >= -5_000 && age <= TELEMETRY_MAX_AGE_MS;
}

function ViewportController({ positions }: { positions: [number, number][] }) {
  const map = useMap();
  const coordinateKey = positions.map(([latitude, longitude]) => `${latitude},${longitude}`).join('|');

  useEffect(() => {
    map.invalidateSize();
    if (positions.length === 0) {
      map.setView(FALLBACK_CENTER, 13);
    } else if (positions.length === 1) {
      map.setView(positions[0], 15);
    } else {
      map.fitBounds(L.latLngBounds(positions), { padding: [48, 48], maxZoom: 15 });
    }
  }, [coordinateKey, map, positions]);

  return null;
}

interface MapComponentProps {
  detections: DetectionRecord[];
  latestTelemetry: VehicleTelemetryRecord | null;
  mission: MissionRecord | null;
}

export default function MapComponent({ detections, latestTelemetry, mission }: MapComponentProps) {
  const validDetections = useMemo(
    () => detections.filter((detection) => hasValidCoordinate(detection.latitude, detection.longitude)),
    [detections],
  );
  const telemetryFresh = latestTelemetry ? isFreshTelemetry(latestTelemetry) : false;
  const aircraftVisible = Boolean(
    latestTelemetry?.connected
    && telemetryFresh
    && hasValidCoordinate(latestTelemetry.latitude, latestTelemetry.longitude),
  );
  const missionPositions = useMemo<[number, number][]>(
    () => mission?.waypoints
      .filter((waypoint) => hasValidCoordinate(waypoint.latitude, waypoint.longitude))
      .map((waypoint) => [waypoint.latitude, waypoint.longitude]) ?? [],
    [mission],
  );
  const positions = useMemo<[number, number][]>(() => {
    const points = validDetections.map<[number, number]>((detection) => [detection.latitude!, detection.longitude!]);
    if (aircraftVisible && latestTelemetry) points.push([latestTelemetry.latitude!, latestTelemetry.longitude!]);
    points.push(...missionPositions);
    return points;
  }, [aircraftVisible, latestTelemetry, missionPositions, validDetections]);

  const initialCenter = positions[0] ?? FALLBACK_CENTER;
  const aircraftLabel = latestTelemetry?.vehicle_source === 'px4_sitl'
    ? 'SIMULATION · PX4 SITL'
    : latestTelemetry?.vehicle_source === 'px4_hardware'
      ? 'PX4 hardware aircraft'
      : 'Aircraft position unavailable';

  const aircraftIcon = useMemo(() => L.divIcon({
    className: latestTelemetry?.vehicle_source === 'px4_sitl' ? styles.simAircraftMarker : styles.aircraftMarker,
    html: `<span>${latestTelemetry?.vehicle_source === 'px4_sitl' ? 'SITL' : 'AIR'}</span>`,
    iconSize: [48, 48],
    iconAnchor: [24, 24],
    popupAnchor: [0, -22],
  }), [latestTelemetry?.vehicle_source]);

  let telemetryStatus = 'No vehicle telemetry received';
  if (latestTelemetry && !latestTelemetry.connected) telemetryStatus = 'Vehicle link disconnected';
  else if (latestTelemetry && !telemetryFresh) telemetryStatus = 'Vehicle telemetry stale';
  else if (latestTelemetry?.connected && !aircraftVisible) telemetryStatus = 'Vehicle position unavailable';

  return (
    <div className={styles.mapShell}>
      <div className={`${styles.aircraftReadout} ${aircraftVisible && latestTelemetry?.vehicle_source === 'px4_sitl' ? styles.simReadout : ''}`}>
        <span className={styles.readoutEyebrow}>Aircraft position</span>
        {aircraftVisible && latestTelemetry ? (
          <>
            <strong>{aircraftLabel}</strong>
            <span className={styles.coordinates}>{latestTelemetry.latitude!.toFixed(6)}, {latestTelemetry.longitude!.toFixed(6)}</span>
          </>
        ) : (
          <strong className={styles.unavailable}>{telemetryStatus}</strong>
        )}
      </div>
      {mission && missionPositions.length > 0 && (
        <div className={styles.missionReadout}>
          <span>SIMULATION MISSION PATH</span>
          <strong>{mission.name}</strong>
          <small>{missionPositions.length} aircraft waypoints · {mission.status} · RTL</small>
        </div>
      )}

      <MapContainer center={initialCenter} zoom={positions.length ? 15 : 13} className={styles.map}>
        <ViewportController positions={positions} />
        <TileLayer
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        />

        {missionPositions.length > 1 && (
          <Polyline positions={missionPositions} pathOptions={{ color: '#22d3ee', weight: 4, opacity: 0.9, dashArray: '8 7' }} />
        )}
        {mission && missionPositions.map((position, index) => (
          <Marker
            key={`${mission.id}:${index}`}
            position={position}
            icon={L.divIcon({ className: styles.missionWaypoint, html: `<span>${index + 1}</span>`, iconSize: [30, 30], iconAnchor: [15, 15] })}
          >
            <Popup>
              <div className={styles.popupContent}>
                <div className={styles.missionLabel}>SIMULATION · AIRCRAFT WAYPOINT</div>
                <strong>{mission.name} / WP {index + 1}</strong>
                <div>Coordinates: {position[0].toFixed(7)}, {position[1].toFixed(7)}</div>
                <div>Relative altitude: {mission.waypoints[index].relative_altitude_m} m</div>
                <div className={styles.positionNotice}>Planned flight coordinate—not a survivor location.</div>
              </div>
            </Popup>
          </Marker>
        ))}

        {aircraftVisible && latestTelemetry && (
          <Marker
            position={[latestTelemetry.latitude!, latestTelemetry.longitude!]}
            icon={aircraftIcon}
            zIndexOffset={1000}
          >
            <Popup>
              <div className={styles.popupContent}>
                <div className={latestTelemetry.vehicle_source === 'px4_sitl' ? styles.simLabel : styles.aircraftLabel}>
                  {aircraftLabel}
                </div>
                <strong>Current aircraft position</strong>
                <div>Updated: {new Date(latestTelemetry.timestamp).toLocaleString()}</div>
                <div>Coordinates: {latestTelemetry.latitude!.toFixed(7)}, {latestTelemetry.longitude!.toFixed(7)}</div>
                <div>Altitude: {latestTelemetry.absolute_altitude_m === null ? 'Unavailable' : `${latestTelemetry.absolute_altitude_m.toFixed(2)} m MSL`}</div>
                <div>Heading: {latestTelemetry.heading_deg === null ? 'Unavailable' : `${latestTelemetry.heading_deg.toFixed(1)}°`}</div>
                <div className={styles.positionNotice}>Aircraft GPS—not a survivor location.</div>
              </div>
            </Popup>
          </Marker>
        )}

        {validDetections.map((detection) => (
          <Marker
            key={detection.detection_id}
            position={[detection.latitude!, detection.longitude!]}
            icon={detection.vehicle_source === 'px4_sitl' ? L.divIcon({ className: styles.simMarker, html: '<span>SIM</span>', iconSize: [38, 38], iconAnchor: [19, 19] }) : undefined}
          >
            <Popup>
              <div className={styles.popupContent}>
                <div style={{ fontWeight: 'bold' }}>Detection: {detection.detection_id.split('-')[0]}…</div>
                <div>Time: {new Date(detection.timestamp).toLocaleString()}</div>
                <div>People: {detection.person_count}</div>
                <div className={detection.vehicle_source === 'px4_sitl' ? styles.simLabel : styles.positionLabel}>
                  {detection.vehicle_source === 'px4_sitl'
                    ? 'SIMULATION · aircraft position at detection time'
                    : 'Detection coordinate'}
                </div>
                <div style={{ marginTop: '8px' }}>
                  <Link href={`/detections/${detection.detection_id}`} style={{ color: '#2563eb', textDecoration: 'underline' }}>
                    View detection details
                  </Link>
                </div>
              </div>
            </Popup>
          </Marker>
        ))}
      </MapContainer>
    </div>
  );
}
