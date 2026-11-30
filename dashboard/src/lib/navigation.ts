import {
  Activity, BarChart3, Eye, FileText, LayoutDashboard, Map, Navigation,
  Plane, Search, Settings, ShieldAlert, Users, type LucideIcon,
} from 'lucide-react';

export type NavigationItem = {
  label: string;
  shortLabel: string;
  href: string;
  icon: LucideIcon;
  description: string;
  badge?: string;
};

export const navigationItems: NavigationItem[] = [
  { label: 'Overview', shortLabel: 'Overview', href: '/', icon: LayoutDashboard, description: 'Mission snapshot: system health, detections, map and highest-priority actions.' },
  { label: 'Live Disaster Map', shortLabel: 'Map', href: '/map', icon: Map, description: 'Compare aircraft GPS, real detections, mission paths and the labeled Raksha demo overlay.' },
  { label: 'Drone Fleet', shortLabel: 'Fleet', href: '/telemetry', icon: Plane, badge: 'VEHICLE', description: 'Inspect current vehicle connection, GPS fix, flight mode and flight telemetry.' },
  { label: 'AI Detection Center', shortLabel: 'Detections', href: '/detections', icon: Eye, description: 'Review person detections, confidence, bounding boxes and captured evidence.' },
  { label: 'Video Search', shortLabel: 'Video Search', href: '/video-search', icon: Search, badge: 'EXTERNAL', description: 'Search uploaded footage in the separate semantic video-search service.' },
  { label: 'Survivors', shortLabel: 'Survivors', href: '/survivors', icon: Users, description: 'Use the clearly labeled Raksha triage scenario to understand rescue prioritization.' },
  { label: 'Emergency Alerts', shortLabel: 'Alerts', href: '/alerts', icon: ShieldAlert, badge: 'OPS', description: 'See service failures and disaster-response alerts that require operator attention.' },
  { label: 'Live Vision', shortLabel: 'Vision', href: '/live', icon: Activity, description: 'View the configured camera stream and recent visual evidence sources.' },
  { label: 'Autonomous Nav', shortLabel: 'Missions', href: '/missions', icon: Navigation, description: 'Prepare and monitor mission plans; flight actions remain behind explicit safety controls.' },
  { label: 'SITREP Reports', shortLabel: 'Reports', href: '/reports', icon: FileText, description: 'Create a concise situation report from detections, missions and system status.' },
  { label: 'System Analytics', shortLabel: 'Status', href: '/status', icon: BarChart3, description: 'Diagnose backend, database, network, vehicle and evidence-pipeline health.' },
  { label: 'Edge AI Gateway', shortLabel: 'Launcher', href: '/launcher', icon: Settings, description: 'Configure, start and stop only the services owned by the launcher.' },
];

export function navigationItemForPath(pathname: string): NavigationItem {
  return navigationItems.find((item) => item.href === '/' ? pathname === '/' : pathname.startsWith(item.href))
    ?? navigationItems[0];
}
