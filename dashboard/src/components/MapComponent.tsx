'use client';
import { useEffect, useState } from 'react';
import { MapContainer, TileLayer, Marker, Popup } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import 'leaflet-defaulticon-compatibility/dist/leaflet-defaulticon-compatibility.css';
import 'leaflet-defaulticon-compatibility';
import Link from 'next/link';

interface Detection {
  detection_id: string;
  timestamp: string;
  person_count: number;
  latitude: number | null;
  longitude: number | null;
}

export default function MapComponent({ detections }: { detections: Detection[] }) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) return <div style={{ height: '600px', backgroundColor: '#1a1c23' }}>Loading map...</div>;

  const validDetections = detections.filter(d => d.latitude !== null && d.longitude !== null);

  // default to a generic center if no points, else use first point
  const center: [number, number] = validDetections.length > 0
    ? [validDetections[0].latitude!, validDetections[0].longitude!]
    : [37.7749, -122.4194]; // San Francisco as fallback

  return (
    <MapContainer center={center} zoom={13} style={{ height: '600px', width: '100%', zIndex: 1 }}>
      <TileLayer
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
      />
      {validDetections.map((d) => (
        <Marker key={d.detection_id} position={[d.latitude!, d.longitude!]}>
          <Popup>
            <div style={{ color: '#000' }}>
              <div style={{ fontWeight: 'bold' }}>Detection: {d.detection_id.split('-')[0]}...</div>
              <div>Time: {new Date(d.timestamp).toLocaleString()}</div>
              <div>People: {d.person_count}</div>
              <div style={{ marginTop: '8px' }}>
                <Link href={`/detections/${d.detection_id}`} style={{ color: '#3b82f6', textDecoration: 'underline' }}>
                  View Details
                </Link>
              </div>
            </div>
          </Popup>
        </Marker>
      ))}
    </MapContainer>
  );
}
