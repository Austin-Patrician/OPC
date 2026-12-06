import { useCallback, useEffect, useRef, useState } from 'react';
import type { ConnectionPhase } from '../transport/remoteOpcBridge';
import type { RemoteOpcBridge } from '../transport/remoteOpcBridge';
import {
  deleteCachedMediaUrl,
  getCachedMediaUrl,
  setCachedMediaUrl,
} from './mediaUrlCache';

export type RemoteMediaKind = 'image' | 'video' | 'audio';

export interface UseRemoteMediaInput {
  enabled?: boolean;
  cacheKey: string | null;
  kind?: RemoteMediaKind;
  url?: string;
  taskId?: string;
  relPath?: string;
  messageId?: string;
  attachmentId?: string;
  conversationId?: string;
  directFallbackUrl?: string;
  bridge: RemoteOpcBridge;
  connectionPhase: ConnectionPhase;
}

const MAX_BLOB_FETCH_BYTES = 25 * 1024 * 1024;

/**
 * Resolves chat images, videos, and audio from desktop Buddy with automatic retry,
 * Relay E2EE RPC fallback (`chatMedia.read` / `artifacts.read`), and `fetch -> Blob` fallback
 * for Android WebView `<video>` / `<audio>` elements.
 */
export function useRemoteMediaSource({
  enabled = true,
  cacheKey,
  kind,
  url,
  taskId,
  relPath,
  messageId,
  attachmentId,
  conversationId,
  directFallbackUrl,
  bridge,
  connectionPhase,
}: UseRemoteMediaInput) {
  const [src, setSrc] = useState<string | null>(() =>
    enabled && cacheKey ? getCachedMediaUrl(cacheKey) : null,
  );
  const [failed, setFailed] = useState(false);
  const [retryState, setRetryState] = useState<{ key: string | null; step: number }>({
    key: null,
    step: 0,
  });

  const retryStep = retryState.key === cacheKey ? retryState.step : 0;
  const fromCacheRef = useRef(false);
  const blobUrlRef = useRef<string | null>(null);

  const revokeOwnedBlob = useCallback(() => {
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
  }, []);

  useEffect(() => revokeOwnedBlob, [revokeOwnedBlob]);

  useEffect(() => {
    if (!enabled || !cacheKey || !kind) {
      setSrc(null);
      setFailed(false);
      return undefined;
    }

    const hasSource = Boolean(
      url || (taskId && relPath) || (messageId && attachmentId),
    );
    if (!hasSource) {
      setSrc(null);
      setFailed(true);
      return undefined;
    }

    if (retryStep === 0) {
      const cached = getCachedMediaUrl(cacheKey);
      if (cached) {
        fromCacheRef.current = true;
        setSrc(cached);
        setFailed(false);
        return undefined;
      }
    }

    if (connectionPhase !== 'connected') {
      if (directFallbackUrl && retryStep > 0) {
        setSrc(directFallbackUrl);
        setFailed(false);
      } else {
        setFailed(false);
      }
      return undefined;
    }

    let active = true;
    setFailed(false);

    const params: Record<string, unknown> = { kind };
    if (url) {
      params.url = url;
    } else if (messageId && attachmentId) {
      params.messageId = messageId;
      params.attachmentId = attachmentId;
      if (conversationId) params.conversationId = conversationId;
    } else if (taskId && relPath) {
      params.taskId = taskId;
      params.relPath = relPath;
    }

    const tryRpcFallback = async (registeredToken?: string, httpFallbackUrl?: string): Promise<boolean> => {
      // 1. E2EE WebSocket RPC read handles Relay connections and bypasses Android MediaPlayer cleartext issues.
      try {
        const readRes = await bridge.call<{ ok: boolean; dataUrl?: string }>(
          'chatMedia.read',
          registeredToken ? { token: registeredToken } : params,
          35_000,
        );
        if (!active) return true;
        if (readRes.ok && readRes.dataUrl) {
          fromCacheRef.current = false;
          setCachedMediaUrl(cacheKey, readRes.dataUrl, Number.POSITIVE_INFINITY);
          setSrc(readRes.dataUrl);
          setFailed(false);
          return true;
        }
      } catch {
        if (!active) return true;
      }

      // 2. Fallback to artifacts.read for image workspace files not explicitly listed in task.artifacts.
      if (kind === 'image' && taskId && relPath) {
        try {
          const imgRes = await bridge.call<{ ok: boolean; dataUrl?: string }>(
            'artifacts.read',
            { taskId, relPath },
            25_000,
          );
          if (!active) return true;
          if (imgRes.ok && imgRes.dataUrl) {
            fromCacheRef.current = false;
            setCachedMediaUrl(cacheKey, imgRes.dataUrl, Number.POSITIVE_INFINITY);
            setSrc(imgRes.dataUrl);
            setFailed(false);
            return true;
          }
        } catch {
          if (!active) return true;
        }
      }

      // 3. For larger HTTP assets (>12 MB) where `<video>`/`<audio>` rejected direct streaming,
      // fetch inside WebView's Chromium stack (`allowMixedContent: true`) into a local Blob URL.
      if (httpFallbackUrl) {
        try {
          const response = await fetch(httpFallbackUrl);
          if (!active) return true;
          if (response.ok) {
            const declared = Number(response.headers.get('content-length') ?? 0);
            if (!Number.isFinite(declared) || declared <= MAX_BLOB_FETCH_BYTES) {
              const blob = await response.blob();
              if (!active) return true;
              if (blob.size > 0 && blob.size <= MAX_BLOB_FETCH_BYTES) {
                revokeOwnedBlob();
                const objUrl = URL.createObjectURL(blob);
                blobUrlRef.current = objUrl;
                fromCacheRef.current = false;
                setSrc(objUrl);
                setFailed(false);
                return true;
              }
            }
          }
        } catch {
          if (!active) return true;
        }
      }

      if (directFallbackUrl) {
        fromCacheRef.current = false;
        setSrc(directFallbackUrl);
        setFailed(false);
        return true;
      }

      return false;
    };

    const load = async () => {
      try {
        const forceRpcOrBlob = retryStep >= 2;
        const reg = await bridge.call<{ ok: boolean; token?: string; url?: string }>(
          'chatMedia.register',
          params,
        );
        if (!active) return;

        const hasHttpBase = Boolean(bridge.getState().activeEndpoint?.httpBaseUrl);
        const fullHttpUrl = reg.ok && reg.url && hasHttpBase ? bridge.resolveAssetUrl(reg.url) : undefined;

        if (!forceRpcOrBlob && fullHttpUrl) {
          fromCacheRef.current = false;
          setCachedMediaUrl(cacheKey, fullHttpUrl);
          setSrc(fullHttpUrl);
          setFailed(false);
          return;
        }

        const recovered = await tryRpcFallback(reg.token, fullHttpUrl);
        if (active && !recovered) {
          setFailed(true);
        }
      } catch {
        if (!active) return;
        const recovered = await tryRpcFallback();
        if (active && !recovered) {
          setFailed(true);
        }
      }
    };

    void load();

    return () => {
      active = false;
    };
  }, [
    attachmentId,
    bridge,
    cacheKey,
    connectionPhase,
    conversationId,
    directFallbackUrl,
    enabled,
    kind,
    messageId,
    relPath,
    retryStep,
    revokeOwnedBlob,
    taskId,
    url,
  ]);

  const handleMediaError = useCallback(() => {
    if (!cacheKey) {
      setFailed(true);
      return;
    }
    deleteCachedMediaUrl(cacheKey);
    revokeOwnedBlob();

    // If URL was from cache, step 1 refreshes signed URL; if already fresh HTTP, jump straight to step 2 (RPC/Blob).
    const nextStep = fromCacheRef.current && retryStep === 0 ? 1 : retryStep < 2 ? 2 : 3;
    fromCacheRef.current = false;

    if (nextStep <= 2) {
      setSrc(null);
      setFailed(false);
      setRetryState({ key: cacheKey, step: nextStep });
      return;
    }
    setFailed(true);
  }, [cacheKey, retryStep, revokeOwnedBlob]);

  const retryLoad = useCallback(() => {
    if (!cacheKey) return;
    deleteCachedMediaUrl(cacheKey);
    revokeOwnedBlob();
    fromCacheRef.current = false;
    setSrc(null);
    setFailed(false);
    setRetryState({ key: cacheKey, step: 0 });
  }, [cacheKey, revokeOwnedBlob]);

  return { src, failed, handleMediaError, retryLoad };
}
