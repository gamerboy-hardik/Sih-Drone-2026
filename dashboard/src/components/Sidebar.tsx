'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import styles from './Sidebar.module.css';

const navItems = [
  { name: 'System Launcher', href: '/launcher' },
  { name: 'Overview', href: '/' },
  { name: 'Live Operations', href: '/live' },
  { name: 'Detections', href: '/detections' },
  { name: 'Map', href: '/map' },
  { name: 'Missions', href: '/missions' },
  { name: 'Telemetry', href: '/telemetry' },
  { name: 'Reports', href: '/reports' },
  { name: 'System Status', href: '/status' },
];

export default function Sidebar() {
  const pathname = usePathname();

  return (
    <div className={styles.sidebar}>
      <div className={styles.logo}>
        <div className={styles.logoIcon}></div>
        <span>COMMAND CENTER</span>
      </div>
      <nav className={styles.nav}>
        {navItems.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className={`${styles.navItem} ${pathname === item.href ? styles.active : ''}`}
          >
            {item.name}
          </Link>
        ))}
      </nav>
      <div className={styles.footer}>
        <div className={styles.connectionStatus}>
          <div className={styles.statusDot}></div>
          <span>Drone Placeholder</span>
        </div>
      </div>
    </div>
  );
}
