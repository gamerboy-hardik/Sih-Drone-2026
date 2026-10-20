'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { ChevronRight, Info, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { navigationItems } from '../lib/navigation';
import styles from './Sidebar.module.css';

export default function Sidebar() {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const [explainedHref, setExplainedHref] = useState<string | null>(null);

  return (
    <aside className={`${styles.sidebar} ${collapsed ? styles.collapsed : ''}`} aria-label="Application navigation">
      <div className={styles.heading}>
        <div>
          <span>Operator workspaces</span>
          {!collapsed && <small>Select a page. Use <Info aria-hidden="true" /> for guidance.</small>}
        </div>
      </div>

      <nav className={styles.nav} aria-label="Primary navigation">
        {navigationItems.map((item, index) => {
          const Icon = item.icon;
          const active = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
          const explained = explainedHref === item.href;
          return (
            <div key={item.href} className={`${styles.navGroup} ${active ? styles.activeGroup : ''}`}>
              <div className={styles.navRow}>
                <Link
                  href={item.href}
                  className={styles.navItem}
                  aria-current={active ? 'page' : undefined}
                  title={collapsed ? `${item.label} — ${item.description}` : undefined}
                >
                  <span className={styles.index}>{String(index + 1).padStart(2, '0')}</span>
                  <Icon className={styles.icon} aria-hidden="true" />
                  <span className={styles.navCopy}>
                    <strong>{item.label}</strong>
                    <small>{item.description}</small>
                  </span>
                  {item.badge && <span className={styles.badge}>{item.badge}</span>}
                  <ChevronRight className={styles.chevron} aria-hidden="true" />
                </Link>
                <button
                  type="button"
                  className={styles.infoButton}
                  aria-label={`What is ${item.label}?`}
                  aria-expanded={explained}
                  onClick={() => setExplainedHref(explained ? null : item.href)}
                >
                  <Info aria-hidden="true" />
                </button>
              </div>
              {explained && (
                <div className={styles.explanation} role="note">
                  <strong>{item.label}</strong>
                  <span>{item.description}</span>
                </div>
              )}
            </div>
          );
        })}
      </nav>

      <div className={styles.safetyNote}>
        <span className={styles.statusDot} />
        {!collapsed && <div><strong>Human-in-the-loop</strong><small>Starting the system never arms or launches a vehicle.</small></div>}
      </div>

      <button
        type="button"
        aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'}
        aria-expanded={!collapsed}
        onClick={() => setCollapsed((value) => !value)}
        className={styles.collapseButton}
      >
        {collapsed ? <PanelLeftOpen aria-hidden="true" /> : <PanelLeftClose aria-hidden="true" />}
        {!collapsed && <span>Collapse navigation</span>}
      </button>
    </aside>
  );
}
