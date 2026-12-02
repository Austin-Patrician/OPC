import { useEffect, useState } from 'react';
import { Plug, Terminal } from 'lucide-react';
import { cn } from '@/shared/lib/cn';
import { extractTargetHost, resolveMcpBrandIcon } from './mcpVisuals';

const BOX_SIZE = {
  sm: 'size-8 rounded-lg',
  md: 'size-10 rounded-[11px]',
  lg: 'size-11 rounded-xl',
} as const;

const INSET = {
  sm: 'p-1.5',
  md: 'p-1.5',
  lg: 'p-2',
} as const;

const faviconCache = new Map<string, string | null>();
const faviconPending = new Map<string, Promise<string | null>>();

function fetchMcpFavicon(host: string): Promise<string | null> {
  if (faviconCache.has(host)) return Promise.resolve(faviconCache.get(host) ?? null);
  const existing = faviconPending.get(host);
  if (existing) return existing;

  const getFavicon = window.opc?.app?.getFavicon;
  if (!getFavicon) return Promise.resolve(null);

  const pending = getFavicon(host)
    .then((result) => {
      const safeSrc = typeof result === 'string' && result.startsWith('data:image/') ? result : null;
      faviconCache.set(host, safeSrc);
      return safeSrc;
    })
    .catch(() => {
      faviconCache.set(host, null);
      return null;
    })
    .finally(() => {
      faviconPending.delete(host);
    });

  faviconPending.set(host, pending);
  return pending;
}

export function McpConnectorIcon({
  iconId,
  serverName,
  target,
  transport,
  active = true,
  size = 'md',
}: {
  iconId?: string;
  serverName?: string;
  target?: string;
  transport?: 'http' | 'stdio';
  active?: boolean;
  size?: keyof typeof BOX_SIZE;
}) {
  const brand = resolveMcpBrandIcon({ iconId, serverName, target });
  const host = !brand ? extractTargetHost(target) : null;

  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [resolvedFavicon, setResolvedFavicon] = useState<{ host: string; src: string | null } | null>(
    null,
  );

  const cachedFavicon = host ? faviconCache.get(host) : undefined;
  const faviconSrc =
    cachedFavicon !== undefined
      ? cachedFavicon
      : resolvedFavicon?.host === host
        ? resolvedFavicon.src
        : null;

  useEffect(() => {
    if (!host || brand || cachedFavicon !== undefined) return undefined;
    if (!window.opc?.app?.getFavicon) return undefined;

    let cancelled = false;
    void fetchMcpFavicon(host).then((src) => {
      if (!cancelled) setResolvedFavicon({ host, src });
    });
    return () => {
      cancelled = true;
    };
  }, [brand, cachedFavicon, host]);

  const activeSrc = brand?.src ?? faviconSrc ?? undefined;
  const showImage = Boolean(activeSrc) && failedSrc !== activeSrc;
  const fullBleed = showImage && Boolean(brand?.fullBleed);

  const FallbackIcon = transport === 'stdio' ? Terminal : Plug;

  return (
    <span
      aria-hidden="true"
      className={cn(
        BOX_SIZE[size],
        'relative flex shrink-0 items-center justify-center overflow-hidden transition-opacity',
        showImage
          ? fullBleed
            ? 'bg-transparent ring-1 ring-black/[0.06] dark:ring-white/10'
            : 'bg-white ring-1 ring-black/[0.07] dark:ring-white/10'
          : 'border border-line bg-surface-muted text-ink-tertiary',
        !active && 'opacity-50 grayscale-[45%]',
      )}
    >
      {showImage ? (
        <img
          src={activeSrc}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setFailedSrc(activeSrc ?? null)}
          className={cn(
            'size-full',
            fullBleed ? 'object-cover' : cn('object-contain', INSET[size]),
          )}
        />
      ) : (
        <FallbackIcon className={size === 'sm' ? 'size-4' : 'size-[18px]'} />
      )}
    </span>
  );
}
