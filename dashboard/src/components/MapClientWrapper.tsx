'use client';
import dynamic from 'next/dynamic';
import type { DetectionRecord, VehicleTelemetryRecord } from '../lib/api';

const MapComponent = dynamic(() => import('./MapComponent'), {
  ssr: false,
});

interface MapClientWrapperProps {
  detections: DetectionRecord[];
  latestTelemetry?: VehicleTelemetryRecord | null;
}

export default function MapClientWrapper({ detections, latestTelemetry }: MapClientWrapperProps) {
  return <MapComponent detections={detections} latestTelemetry={latestTelemetry ?? null} />;
}
