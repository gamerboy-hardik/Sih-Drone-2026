'use client';
import dynamic from 'next/dynamic';
import type { DetectionRecord, MissionRecord, VehicleTelemetryRecord } from '../lib/api';

const MapComponent = dynamic(() => import('./MapComponent'), {
  ssr: false,
});

interface MapClientWrapperProps {
  detections: DetectionRecord[];
  latestTelemetry?: VehicleTelemetryRecord | null;
  mission?: MissionRecord | null;
}

export default function MapClientWrapper({ detections, latestTelemetry, mission }: MapClientWrapperProps) {
  return <MapComponent detections={detections} latestTelemetry={latestTelemetry ?? null} mission={mission ?? null} />;
}
