'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import L from 'leaflet';
import { Circle, MapContainer, Marker, Polyline, Popup, Rectangle, TileLayer, Tooltip, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import 'leaflet-defaulticon-compatibility/dist/leaflet-defaulticon-compatibility.css';
import 'leaflet-defaulticon-compatibility';
import type { DetectionRecord, MissionRecord, VehicleTelemetryRecord } from '../lib/api';
import { formatUtcDateTime } from '../lib/format';
import styles from './MapComponent.module.css';

const FALLBACK_CENTER: [number, number] = [19.0427005, 73.0203303];
const TELEMETRY_MAX_AGE_MS = 30_000;

// Presentation-only illustration ported from the Raksha tactical map. These
// points are deliberately kept separate from backend detections and telemetry.
const DEMO_HQ: [number, number] = [19.04125, 73.01685];
const DEMO_ROUTE: [number, number][] = [
  DEMO_HQ,
  [19.04055, 73.01845],
  [19.04115, 73.02035],
  [19.04375, 73.02175],
];
const DEMO_SURVIVORS = [
  { id: 'S-014', priority: 96, people: 3, position: [19.04375, 73.02175] as [number, number], critical: true },
  { id: 'S-018', priority: 78, people: 1, position: [19.0408, 73.02265] as [number, number], critical: false },
];
const DEMO_HAZARDS = [
  { id: 'HAZ-001', label: 'Electrical hazard', symbol: '⚡', color: '#eab308', radius: 125, position: [19.04205, 73.01875] as [number, number] },
  { id: 'HAZ-003', label: 'Flood breach', symbol: '🌊', color: '#0ea5e9', radius: 105, position: [19.04445, 73.0194] as [number, number] },
];
const DEMO_EXCLUSION_BOUNDS: [[number, number], [number, number]] = [
  [19.04055, 73.01725],
  [19.04355, 73.02025],
];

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
  const [tilesReady, setTilesReady] = useState(false);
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

  const viewportPositions = positions.length > 0 ? positions : [FALLBACK_CENTER];
  const initialCenter = viewportPositions[0];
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

  const demoHqIcon = useMemo(() => L.divIcon({
    className: styles.demoHqMarker,
    html: '<span>⌂</span><strong>HQ</strong>',
    iconSize: [46, 48],
    iconAnchor: [23, 24],
    popupAnchor: [0, -22],
  }), []);

  let telemetryStatus = 'No vehicle telemetry received';
  if (latestTelemetry && !latestTelemetry.connected) telemetryStatus = 'Vehicle link disconnected';
  else if (latestTelemetry && !telemetryFresh) telemetryStatus = 'Vehicle telemetry stale';
  else if (latestTelemetry?.connected && !aircraftVisible) telemetryStatus = 'Vehicle position unavailable';

  useEffect(() => {
    const fallback = window.setTimeout(() => setTilesReady(true), 4500);
    return () => window.clearTimeout(fallback);
  }, []);

  return (
    <div className={styles.mapShell}>
      {!tilesReady && (
        <div className={styles.mapLoader} role="status">
          <span className={styles.mapLoaderDrone} aria-hidden="true">◆</span>
          <div><strong>Preparing tactical map</strong><small>Acquiring map tiles and operational layers</small></div>
        </div>
      )}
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
      <div className={styles.demoReadout}>
        <span>RAKSHA PRESENTATION OVERLAY</span>
        <strong>Shortest rescue path + disaster detections</strong>
        <small>Illustration only · live data remains separately identified</small>
      </div>

      <MapContainer center={initialCenter} zoom={15} className={styles.map}>
        <ViewportController positions={viewportPositions} />
        <TileLayer
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          eventHandlers={{ load: () => setTilesReady(true) }}
        />

        <Rectangle
          bounds={DEMO_EXCLUSION_BOUNDS}
          pathOptions={{ color: '#d97706', weight: 1, dashArray: '3 4', fillColor: '#d97706', fillOpacity: 0.06 }}
        >
          <Tooltip>Presentation hazard exclusion buffer</Tooltip>
        </Rectangle>

        {DEMO_HAZARDS.map((hazard) => (
          <Circle
            key={hazard.id}
            center={hazard.position}
            radius={hazard.radius}
            pathOptions={{ color: hazard.color, weight: 1, opacity: 0.8, fillColor: hazard.color, fillOpacity: 0.15, dashArray: '4 4' }}
          >
            <Tooltip>{hazard.label} · presentation detection</Tooltip>
          </Circle>
        ))}

        <Polyline positions={DEMO_ROUTE} pathOptions={{ color: '#ffffff', weight: 8, opacity: 0.9, interactive: false }} />
        <Polyline positions={DEMO_ROUTE} pathOptions={{ color: '#15803d', weight: 4, opacity: 1, dashArray: '10 6' }}>
          <Tooltip>Simulated hazard-avoiding shortest corridor · access unverified</Tooltip>
        </Polyline>

        <Marker position={DEMO_HQ} icon={demoHqIcon}>
          <Popup>
            <div className={styles.popupContent}>
              <div className={styles.demoLabel}>PRESENTATION · PROPOSED HQ</div>
              <strong>Rescue coordination point</strong>
              <div>Start of the illustrated shortest safe path.</div>
              <div className={styles.positionNotice}>Demo planning marker—not live telemetry.</div>
            </div>
          </Popup>
        </Marker>

        {DEMO_HAZARDS.map((hazard) => (
          <Marker
            key={`${hazard.id}-marker`}
            position={hazard.position}
            icon={L.divIcon({
              className: styles.demoHazardMarker,
              html: `<span>${hazard.symbol}</span><strong>${hazard.label}</strong>`,
              iconSize: [34, 34],
              iconAnchor: [17, 17],
            })}
          >
            <Popup>
              <div className={styles.popupContent}>
                <div className={styles.demoLabel}>PRESENTATION · DISASTER DETECTION</div>
                <strong>{hazard.id} · {hazard.label}</strong>
                <div>Illustrated danger radius: {hazard.radius} m</div>
                <div className={styles.positionNotice}>Demo marker—not a backend detection.</div>
              </div>
            </Popup>
          </Marker>
        ))}

        {DEMO_SURVIVORS.map((survivor) => (
          <Marker
            key={survivor.id}
            position={survivor.position}
            icon={L.divIcon({
              className: survivor.critical ? styles.demoCriticalMarker : styles.demoSurvivorMarker,
              html: `<span>👤</span><strong>${survivor.id} (${survivor.priority})</strong>`,
              iconSize: [34, 34],
              iconAnchor: [17, 17],
            })}
          >
            <Popup>
              <div className={styles.popupContent}>
                <div className={styles.demoLabel}>PRESENTATION · SURVIVOR DETECTION</div>
                <strong>{survivor.id} · priority {survivor.priority}</strong>
                <div>Illustrated people count: {survivor.people}</div>
                <div className={styles.positionNotice}>Demo marker—not a live AI detection.</div>
              </div>
            </Popup>
          </Marker>
        ))}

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
                <div>Updated: {formatUtcDateTime(latestTelemetry.timestamp)}</div>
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
                <div>Time: {formatUtcDateTime(detection.timestamp)}</div>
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
