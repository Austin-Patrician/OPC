import { useState } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { loadPairedHost } from '../transport/endpointManager';
import { MobileChatPage } from '../pages/MobileChatPage';
import { MobileSchedulesPage } from '../pages/MobileSchedulesPage';
import { MobileSettingsPage } from '../pages/MobileSettingsPage';
import { HostSettingsPage } from '../pages/HostSettingsPage';
import { PairingPage } from '../pages/PairingPage';
import { RemoteBrowserPage } from '../pages/RemoteBrowserPage';
import { MobileShell } from './MobileShell';
import { RemoteProvider, useRemote } from './RemoteContext';

function MobileRouterView() {
  const { connection } = useRemote();
  const [paired, setPaired] = useState<boolean>(() => Boolean(loadPairedHost()));

  if (!paired || connection.phase === 'revoked') {
    return (
      <PairingPage
        onPaired={() => {
          window.history.replaceState(null, '', '#/chat');
          setPaired(true);
        }}
      />
    );
  }

  return (
    <HashRouter>
      <Routes>
        <Route element={<MobileShell />}>
          <Route index element={<Navigate to="/chat" replace />} />
          <Route path="/chat" element={<MobileChatPage />} />
          <Route path="/schedules" element={<MobileSchedulesPage />} />
          <Route path="/settings" element={<MobileSettingsPage />} />
          <Route path="/settings/:section" element={<MobileSettingsPage />} />
          <Route path="/host" element={<HostSettingsPage onUnpaired={() => setPaired(false)} />} />
        </Route>
        <Route path="/browser" element={<RemoteBrowserPage />} />
        <Route path="*" element={<Navigate to="/chat" replace />} />
      </Routes>
    </HashRouter>
  );
}

export function MobileApp() {
  return (
    <RemoteProvider>
      <MobileRouterView />
    </RemoteProvider>
  );
}
