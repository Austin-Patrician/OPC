import { useEffect, useRef, useState } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { loadPairedHost } from '../transport/endpointManager';
import type { ConnectionPhase } from '../transport/remoteOpcBridge';
import { HostSettingsPage } from '../pages/HostSettingsPage';
import { MobileChatPage } from '../pages/MobileChatPage';
import { MobileIdeasPage } from '../pages/MobileIdeasPage';
import { MobileLibraryPage } from '../pages/MobileLibraryPage';
import { MobileReconnectingPage } from '../pages/MobileReconnectingPage';
import { MobileSchedulesPage } from '../pages/MobileSchedulesPage';
import { MobileSettingsPage } from '../pages/MobileSettingsPage';
import { PairingPage } from '../pages/PairingPage';
import { MobileShell } from './MobileShell';
import { RemoteProvider, useRemote } from './RemoteContext';

export type MobileGateView = 'pairing' | 'reconnecting' | 'app';

export type MobileConnectionBannerMode = 'hidden' | 'reconnecting' | 'offline' | 'stalled';

/**
 * Pure gate resolver deciding whether mobile shows Pairing, the full-screen
 * Reconnecting Buddy stage (cold start / explicit offline), or the main workspace shell.
 *
 * Once the user has connected at least once (`hasConnectedOnce`), mid-session Wi-Fi <-> 5G
 * handovers stay inside `'app'` with a non-blocking top status pill instead of covering chat.
 */
export function resolveMobileGateView(input: {
  paired: boolean;
  phase: ConnectionPhase;
  forcePairing: boolean;
  hasConnectedOnce: boolean;
  disconnectGraceElapsed?: boolean;
}): MobileGateView {
  if (!input.paired || input.phase === 'revoked' || input.forcePairing) {
    return 'pairing';
  }
  if (input.phase === 'connected') {
    return 'app';
  }
  if (!input.hasConnectedOnce || input.phase === 'offline') {
    return 'reconnecting';
  }
  return 'app';
}

/**
 * Pure resolver for the lightweight, non-blocking top connection pill shown inside `'app'`
 * during mid-session network transitions (`0~1.5s` stays silent so fast handovers feel seamless).
 */
export function resolveConnectionBannerMode(input: {
  phase: ConnectionPhase;
  networkOffline: boolean;
  graceElapsed: boolean;
  stalled: boolean;
}): MobileConnectionBannerMode {
  if (input.phase === 'connected') return 'hidden';
  if (input.networkOffline) return 'offline';
  if (!input.graceElapsed) return 'hidden';
  if (input.stalled) return 'stalled';
  return 'reconnecting';
}

function MobileRouterView() {
  const { connection } = useRemote();
  const [paired, setPaired] = useState<boolean>(() => Boolean(loadPairedHost()));
  const [savedHostName, setSavedHostName] = useState<string | null>(
    () => loadPairedHost()?.hostName ?? null,
  );
  const [forcePairing, setForcePairing] = useState(false);
  const [hasConnectedOnce, setHasConnectedOnce] = useState(
    () => connection.phase === 'connected',
  );

  const routerContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (connection.phase === 'connected') {
      setHasConnectedOnce(true);
      setForcePairing(false);
      if (connection.host?.hostName) {
        setSavedHostName(connection.host.hostName);
      }
    }
  }, [connection.host?.hostName, connection.phase]);

  const gateView = resolveMobileGateView({
    paired,
    phase: connection.phase,
    forcePairing,
    hasConnectedOnce,
  });

  const showReconnectingOverlay = hasConnectedOnce && gateView === 'reconnecting';

  useEffect(() => {
    const el = routerContainerRef.current;
    if (el) el.inert = showReconnectingOverlay;
  }, [showReconnectingOverlay]);

  if (gateView === 'pairing') {
    return (
      <PairingPage
        onPaired={() => {
          window.history.replaceState(null, '', '#/chat');
          const latest = loadPairedHost();
          setSavedHostName(latest?.hostName ?? null);
          setPaired(true);
          setForcePairing(false);
          setHasConnectedOnce(false);
        }}
        onCancel={
          paired && connection.phase !== 'revoked'
            ? () => {
                setForcePairing(false);
              }
            : undefined
        }
      />
    );
  }

  const hostFallback = connection.host?.hostName ?? savedHostName;

  if (!hasConnectedOnce && gateView === 'reconnecting') {
    return (
      <MobileReconnectingPage
        hostNameFallback={hostFallback}
        onOpenPairing={() => setForcePairing(true)}
      />
    );
  }

  return (
    <>
      <div ref={routerContainerRef} className="h-full min-h-0">
        <HashRouter>
          <Routes>
            <Route element={<MobileShell />}>
              <Route index element={<Navigate to="/chat" replace />} />
              <Route path="/chat" element={<MobileChatPage />} />
              <Route path="/ideas" element={<MobileIdeasPage />} />
              <Route path="/tasks" element={<Navigate to="/ideas" replace />} />
              <Route path="/schedules" element={<MobileSchedulesPage />} />
              <Route path="/library" element={<MobileLibraryPage />} />
              <Route path="/settings" element={<MobileSettingsPage />} />
              <Route path="/settings/:section" element={<MobileSettingsPage />} />
              <Route
                path="/host"
                element={
                  <HostSettingsPage
                    onUnpaired={() => {
                      setPaired(false);
                      setHasConnectedOnce(false);
                      setForcePairing(false);
                      setSavedHostName(null);
                    }}
                  />
                }
              />
            </Route>
            <Route path="*" element={<Navigate to="/chat" replace />} />
          </Routes>
        </HashRouter>
      </div>

      {showReconnectingOverlay ? (
        <div className="fixed inset-0 z-50 flex flex-col bg-[var(--m-bg)]">
          <MobileReconnectingPage
            hostNameFallback={hostFallback}
            onOpenPairing={() => setForcePairing(true)}
          />
        </div>
      ) : null}
    </>
  );
}

export function MobileApp() {
  return (
    <RemoteProvider>
      <MobileRouterView />
    </RemoteProvider>
  );
}
