import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './buddy.css';
import { DesktopBuddyOverlay } from '@/widgets/buddy-companion/DesktopBuddyOverlay';

const container = document.getElementById('root');
if (!container) throw new Error('#root is missing from buddy.html');

createRoot(container).render(
  <StrictMode>
    <DesktopBuddyOverlay />
  </StrictMode>,
);
