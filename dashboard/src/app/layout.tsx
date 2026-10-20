import type { Metadata } from 'next';
import './globals.css';
import Sidebar from '../components/Sidebar';
import TopBar from '../components/TopBar';

export const metadata: Metadata = {
  title: 'RAKSHA AI · Disaster Command Center',
  description: 'Autonomous disaster intelligence and drone operations',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>
        <div className="app-layout">
          <TopBar />
          <div className="app-workspace">
            <Sidebar />
            <div className="main-content">
              <main className="page-content" id="main-content">{children}</main>
            </div>
          </div>
          <footer className="raksha-footer">
            <span>RAKSHA AI · HUMAN-IN-THE-LOOP DISASTER OPERATIONS</span>
            <div><span>LIVE AND PRESENTATION DATA ARE LABELLED</span><span>FLIGHT ACTIONS REQUIRE EXPLICIT CONTROL</span></div>
          </footer>
        </div>
      </body>
    </html>
  );
}
