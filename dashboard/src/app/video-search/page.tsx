import { ExternalLink, Search } from 'lucide-react';
import styles from './video-search.module.css';

const VIDEO_SEARCH_URL = 'https://godlike.web.app/search';

export default function VideoSearchPage() {
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.heading}>
          <span className={styles.kicker}><Search aria-hidden="true" /> Optional analysis tool</span>
          <h1>Semantic video search</h1>
          <p>Search a recorded clip by describing what appears in it.</p>
        </div>
        <a className={styles.openLink} href={VIDEO_SEARCH_URL} target="_blank" rel="noopener noreferrer">
          Open in a separate tab <ExternalLink aria-hidden="true" />
        </a>
      </header>

      <aside className={styles.notice}>
        <strong>Separate external service</strong>
        <span>
          This tool is hosted outside RAKSHA AI. Any footage you select or upload is handled by that service;
          it is not sent to the RAKSHA backend or stored with disaster detections by this dashboard.
        </span>
      </aside>

      <div className={styles.frameShell}>
        <iframe
          className={styles.frame}
          src={VIDEO_SEARCH_URL}
          title="External semantic video search"
          loading="lazy"
          referrerPolicy="no-referrer"
          allow="fullscreen"
        />
      </div>
    </div>
  );
}
