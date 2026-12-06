'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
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
const DEMO_REPLAY_DURATION_MS = 36_000;
const DEMO_REPLAY_PHASES = [
  { start: 0, label: 'Launch from coordination point' },
  { start: 0.14, label: 'Surveying the affected sector' },
  { start: 0.42, label: 'Routing around mapped hazards' },
  { start: 0.68, label: 'Reporting a simulated survivor location' },
  { start: 0.88, label: 'Returning to base · RTL' },
];
const MISSION_LOCALITY_LIMIT_M = 5_000;
type MapFocus = 'flight' | 'mission' | 'detections' | 'presentation';

function pointAlongRoute(progress: number): [number, number] {
  const routeProgress = Math.min(1, Math.max(0, progress)) * (DEMO_ROUTE.length - 1);
  const segment = Math.min(Math.floor(routeProgress), DEMO_ROUTE.length - 2);
  const fraction = Math.min(1, routeProgress - segment);
  const start = DEMO_ROUTE[segment];
  const end = DEMO_ROUTE[segment + 1];
  return [
    start[0] + (end[0] - start[0]) * fraction,
    start[1] + (end[1] - start[1]) * fraction,
  ];
}

function routeTrail(progress: number): [number, number][] {
  const routeProgress = Math.min(1, Math.max(0, progress)) * (DEMO_ROUTE.length - 1);
  const segment = Math.min(Math.floor(routeProgress), DEMO_ROUTE.length - 2);
  return [...DEMO_ROUTE.slice(0, segment + 1), pointAlongRoute(progress)];
}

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

function distanceMeters(from: [number, number], to: [number, number]): number {
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const latitudeDelta = radians(to[0] - from[0]);
  const longitudeDelta = radians(to[1] - from[1]);
  const fromLatitude = radians(from[0]);
  const toLatitude = radians(to[0]);
  const haversine = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(fromLatitude) * Math.cos(toLatitude) * Math.sin(longitudeDelta / 2) ** 2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
}

function ViewportController({
  positions, viewKey, followPosition,
}: { positions: [number, number][]; viewKey: string; followPosition: [number, number] | null }) {
  const map = useMap();
  const latestPositions = useRef(positions);
  useEffect(() => {
    latestPositions.current = positions;
  }, [positions]);

  useEffect(() => {
    map.invalidateSize();
    const points = latestPositions.current;
    if (points.length === 0) {
      map.setView(FALLBACK_CENTER, 13);
    } else if (points.length === 1) {
      map.setView(points[0], 15);
    } else {
      map.fitBounds(L.latLngBounds(points), { padding: [64, 64], maxZoom: 15 });
    }
  }, [map, viewKey]);

  const followLatitude = followPosition?.[0];
  const followLongitude = followPosition?.[1];
  useEffect(() => {
    if (followLatitude !== undefined && followLongitude !== undefined) {
      map.panTo([followLatitude, followLongitude], { animate: true, duration: 0.45 });
    }
  }, [followLatitude, followLongitude, map]);

  return null;
}

interface MapComponentProps {
  detections: DetectionRecord[];
  latestTelemetry: VehicleTelemetryRecord | null;
  mission: MissionRecord | null;
}

export default function MapComponent({ detections, latestTelemetry, mission }: MapComponentProps) {
  const [tileStatus, setTileStatus] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const [mapFocus, setMapFocus] = useState<MapFocus>('flight');
  const [followAircraft, setFollowAircraft] = useState(true);
  const [demoPlaying, setDemoPlaying] = useState(false);
  const [demoProgress, setDemoProgress] = useState(0);
  const demoProgressRef = useRef(demoProgress);
  useEffect(() => { demoProgressRef.current = demoProgress; }, [demoProgress]);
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
  const presentationPositions = useMemo<[number, number][]>(
    () => [...DEMO_ROUTE, ...DEMO_HAZARDS.map((hazard) => hazard.position), ...DEMO_SURVIVORS.map((survivor) => survivor.position)],
    [],
  );
  const aircraftPosition: [number, number] | null = aircraftVisible && latestTelemetry
    ? [latestTelemetry.latitude!, latestTelemetry.longitude!]
    : null;
  const missionStartDistance = aircraftPosition && missionPositions.length > 0
    ? distanceMeters(aircraftPosition, missionPositions[0])
    : null;
  const missionIsRemote = missionStartDistance !== null && missionStartDistance > MISSION_LOCALITY_LIMIT_M;
  const detectionPositions = useMemo<[number, number][]>(
    () => validDetections.map((detection) => [detection.latitude!, detection.longitude!]),
    [validDetections],
  );
  const viewportPositions = mapFocus === 'flight'
    ? (aircraftPosition ? [aircraftPosition] : [])
    : mapFocus === 'mission'
      ? (missionPositions.length ? [...missionPositions, ...(!missionIsRemote && aircraftPosition ? [aircraftPosition] : [])] : [])
      : mapFocus === 'detections'
        ? detectionPositions
        : presentationPositions;
  const viewKey = mapFocus === 'flight'
    ? 'flight'
    : `${mapFocus}:${viewportPositions.map(([latitude, longitude]) => `${latitude.toFixed(6)},${longitude.toFixed(6)}`).join('|')}`;
  const followPosition = mapFocus === 'flight' && followAircraft ? aircraftPosition : null;
  const showingDemo = mapFocus === 'presentation';
  const showingMission = mapFocus === 'mission';
  const showingDetections = mapFocus === 'detections';
  const showingAircraft = mapFocus === 'flight' || (showingMission && !missionIsRemote);
  const initialCenter = mapFocus === 'flight'
    ? (aircraftPosition ?? FALLBACK_CENTER)
    : mapFocus === 'mission'
      ? (missionPositions[0] ?? FALLBACK_CENTER)
      : mapFocus === 'detections'
        ? (detectionPositions[0] ?? FALLBACK_CENTER)
        : DEMO_HQ;
  const demoAircraftPosition = useMemo(() => pointAlongRoute(demoProgress), [demoProgress]);
  const demoTrail = useMemo(() => routeTrail(demoProgress), [demoProgress]);
  const activeDemoPhase = [...DEMO_REPLAY_PHASES].reverse().find((phase) => demoProgress >= phase.start)?.label ?? DEMO_REPLAY_PHASES[0].label;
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
  const presentationDroneIcon = useMemo(() => L.divIcon({
    className: styles.presentationDroneMarker,
    html: '<span>DEMO</span>',
    iconSize: [48, 48],
    iconAnchor: [24, 24],
  }), []);

  useEffect(() => {
    if (!demoPlaying) return;
    const timer = window.setInterval(() => {
      const progress = Math.min(1, demoProgressRef.current + 250 / DEMO_REPLAY_DURATION_MS);
      demoProgressRef.current = progress;
      setDemoProgress(progress);
      if (progress >= 1) setDemoPlaying(false);
    }, 250);
    return () => window.clearInterval(timer);
  }, [demoPlaying]);

  let telemetryStatus = 'No vehicle telemetry received';
  if (latestTelemetry && !latestTelemetry.connected) telemetryStatus = 'Vehicle link disconnected';
  else if (latestTelemetry && !telemetryFresh) telemetryStatus = 'Vehicle telemetry stale';
  else if (latestTelemetry?.connected && !aircraftVisible) telemetryStatus = 'Vehicle position unavailable';

  useEffect(() => {
    if (tileStatus !== 'loading') return;
    const fallback = window.setTimeout(() => setTileStatus('unavailable'), 12_000);
    return () => window.clearTimeout(fallback);
  }, [tileStatus]);

  return (
    <div className={styles.mapShell}>
      {tileStatus === 'loading' && (
        <div className={styles.mapLoader} role="status">
          <span className={styles.mapLoaderDrone} aria-hidden="true">◆</span>
          <div><strong>Preparing tactical map</strong><small>Acquiring map tiles and operational layers</small></div>
        </div>
      )}
      {tileStatus === 'unavailable' && (
        <div className={styles.tileWarning} role="status">
          <strong>Map imagery unavailable</strong>
          <span>Check the internet connection. Coordinates and selected overlays remain available on the plain map.</span>
        </div>
      )}
      <div className={styles.mapFocusPanel} role="group" aria-label="Choose map focus">
        <span>MAP FOCUS</span>
        <div className={styles.mapFocusButtons}>
          {([
            ['flight', 'Live flight'],
            ['mission', 'Mission route'],
            ['detections', 'Detections'],
            ['presentation', 'Response demo'],
          ] as const).map(([focus, label]) => (
            <button key={focus} type="button" aria-pressed={mapFocus === focus} onClick={() => { setMapFocus(focus); if (focus !== 'presentation') setDemoPlaying(false); }}>
              {label}
            </button>
          ))}
        </div>
        {mapFocus === 'flight' && (
          <button className={styles.followToggle} type="button" aria-pressed={followAircraft} onClick={() => setFollowAircraft((value) => !value)}>
            {followAircraft ? 'Following aircraft · click to pause' : 'Follow aircraft'}
          </button>
        )}
        {mapFocus === 'mission' && (
          <div className={styles.focusContext}>
            <strong>{mission?.name ?? 'No mission route available'}</strong>
            <span>{mission ? `${missionPositions.length} waypoints · ${mission.status} · RTL` : 'Create a SITL mission to display its route.'}</span>
          </div>
        )}
        {mapFocus === 'detections' && <div className={styles.focusContext}><strong>{validDetections.length} mapped records</strong><span>Stored event coordinates · not a live survivor track</span></div>}
        {mapFocus === 'presentation' && <div className={styles.focusContext}><strong>Presentation sector · Maharashtra scenario</strong><span>Illustrative markers and route only · isolated from live data</span></div>}
        {mapFocus === 'mission' && missionIsRemote && missionStartDistance !== null && (
          <div className={styles.missionDistanceWarning} role="alert">
            Route start is {missionStartDistance >= 1_000 ? `${(missionStartDistance / 1_000).toFixed(0)} km` : `${Math.round(missionStartDistance)} m`} from the current aircraft. Check that the SITL home and waypoints share a local area before queueing flight.
          </div>
        )}
      </div>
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
      {showingDemo && <div className={styles.demoReadout}>
        <span>RAKSHA PRESENTATION OVERLAY</span>
        <strong>Illustrative rescue-response scenario</strong>
        <small>{demoPlaying ? activeDemoPhase : demoProgress >= 1 ? 'Replay complete · return-to-launch shown' : 'Illustrative route · no flight command is sent'}</small>
        <div className={styles.demoProgressTrack} role="progressbar" aria-label="Presentation replay progress" aria-valuenow={Math.round(demoProgress * 100)} aria-valuemin={0} aria-valuemax={100}>
          <span style={{ width: `${demoProgress * 100}%` }} />
        </div>
        <div className={styles.demoControls}>
          <button
            type="button"
            onClick={() => {
              setMapFocus('presentation');
              if (demoProgress >= 1) setDemoProgress(0);
              setDemoPlaying((playing) => !playing || demoProgress >= 1);
            }}
          >
            {demoPlaying ? 'Pause replay' : demoProgress >= 1 ? 'Replay scenario' : 'Start map replay'}
          </button>
          <button type="button" onClick={() => { setDemoPlaying(false); setDemoProgress(0); }} aria-label="Reset presentation replay">Reset</button>
        </div>
      </div>}

      <MapContainer center={initialCenter} zoom={15} className={styles.map}>
        <ViewportController positions={viewportPositions} viewKey={viewKey} followPosition={followPosition} />
        <TileLayer
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          eventHandlers={{ load: () => setTileStatus('ready'), tileerror: () => setTileStatus((status) => status === 'ready' ? 'ready' : status) }}
        />

        {showingDemo && <Rectangle
          bounds={DEMO_EXCLUSION_BOUNDS}
          pathOptions={{ color: '#d97706', weight: 1, dashArray: '3 4', fillColor: '#d97706', fillOpacity: 0.06 }}
        >
          <Tooltip>Presentation hazard exclusion buffer</Tooltip>
        </Rectangle>}

        {showingDemo && DEMO_HAZARDS.map((hazard) => (
          <Circle
            key={hazard.id}
            center={hazard.position}
            radius={hazard.radius}
            pathOptions={{ color: hazard.color, weight: 1, opacity: 0.8, fillColor: hazard.color, fillOpacity: 0.15, dashArray: '4 4' }}
          >
            <Tooltip>{hazard.label} · presentation detection</Tooltip>
          </Circle>
        ))}

        {showingDemo && <Polyline positions={DEMO_ROUTE} pathOptions={{ color: '#ffffff', weight: 8, opacity: 0.9, interactive: false }} />}
        {showingDemo && <Polyline positions={DEMO_ROUTE} pathOptions={{ color: '#15803d', weight: 4, opacity: 1, dashArray: '10 6' }}>
          <Tooltip>Illustrative hazard-aware route · not calculated or safety-validated</Tooltip>
        </Polyline>}
        {showingDemo && demoProgress > 0 && <Polyline positions={demoTrail} pathOptions={{ color: '#ffffff', weight: 9, opacity: 0.95, interactive: false }} />}
        {showingDemo && demoProgress > 0 && <Polyline positions={demoTrail} pathOptions={{ color: '#2563eb', weight: 5, opacity: 1, dashArray: '5 5' }} />}
        {showingDemo && (demoPlaying || demoProgress > 0) && (
          <Marker position={demoAircraftPosition} icon={presentationDroneIcon} zIndexOffset={900}>
            <Tooltip direction="top" offset={[0, -22]} permanent>DEMO DRONE · PRESENTATION ONLY</Tooltip>
            <Popup>
              <div className={styles.popupContent}>
                <div className={styles.demoLabel}>PRESENTATION REPLAY · NOT A LIVE AIRCRAFT</div>
                <strong>{activeDemoPhase}</strong>
                <div>Illustrative route progress: {Math.round(demoProgress * 100)}%</div>
                <div className={styles.positionNotice}>This animation does not control PX4 or a physical drone.</div>
              </div>
            </Popup>
          </Marker>
        )}

        {showingDemo && <Marker position={DEMO_HQ} icon={demoHqIcon}>
          <Popup>
            <div className={styles.popupContent}>
              <div className={styles.demoLabel}>PRESENTATION · PROPOSED HQ</div>
              <strong>Rescue coordination point</strong>
              <div>Start of the illustrative response route.</div>
              <div className={styles.positionNotice}>Demo planning marker—not live telemetry.</div>
            </div>
          </Popup>
        </Marker>}

        {showingDemo && DEMO_HAZARDS.map((hazard) => (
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

        {showingDemo && DEMO_SURVIVORS.map((survivor) => (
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

        {showingMission && missionPositions.length > 1 && (
          <Polyline positions={missionPositions} pathOptions={{ color: '#22d3ee', weight: 4, opacity: 0.9, dashArray: '8 7' }} />
        )}
        {showingMission && mission && missionPositions.map((position, index) => (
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

        {showingAircraft && aircraftVisible && latestTelemetry && (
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

        {showingDetections && validDetections.map((detection) => (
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
