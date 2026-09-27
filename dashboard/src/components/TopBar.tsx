'use client';
import { useEffect, useState } from 'react';
import { fetchSystemStatus } from '../lib/api';
import styles from './TopBar.module.css';

export default function TopBar() {
  const [time, setTime] = useState('');
  const [apiStatus, setApiStatus] = useState('checking');

  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      setTime(now.toLocaleTimeString() + ' | ' + now.toLocaleDateString());
    };
    updateTime();
    const timer = setInterval(updateTime, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const checkStatus = async () => {
      const status = await fetchSystemStatus();
      setApiStatus(status?.status === 'online' ? 'online' : 'offline');
    };
    checkStatus();
    const statusTimer = setInterval(checkStatus, 10000);
    return () => clearInterval(statusTimer);
  }, []);

  return (
    <header className={styles.topbar}>
      <div className={styles.title}>
        <h1>DISASTER RESPONSE COMMAND CENTER</h1>
      </div>
      <div className={styles.info}>
        <div className={styles.time}>{time}</div>
        <div className={styles.statusGroup}>
          <span className={styles.statusLabel}>API</span>
          <div className={`${styles.statusDot} ${styles[apiStatus]}`}></div>
        </div>
      </div>
    </header>
  );
}
