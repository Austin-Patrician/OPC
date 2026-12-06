import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Camera, ChevronLeft, Globe, Link2, Loader2, QrCode, X } from 'lucide-react';
import { decodePairingQrUri } from '@opc/remote-protocol';
import { useRemote } from '../app/RemoteContext';
import { MobileBuddyMark } from '../components/MobileBuddyMark';
import { hapticTap } from '../native/androidBridge';
import { useMobileI18n } from '../shared/mobileI18n';
import type { RemoteOpcBridge } from '../transport/remoteOpcBridge';

const SCAN_INTERVAL_MS = 125;
const MAX_SCAN_SIZE = 900;
type PairingInput = Omit<Parameters<RemoteOpcBridge['pairWithHost']>[0], 'deviceName'>;

function defaultAndroidName(isEn: boolean): string {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const match = ua.match(/Android [^;]+;\s*([^)]+)\)/i);
  const model = match?.[1]?.replace(/\s+Build\/.*$/i, '').trim();
  return model ? `${model} (Android)` : isEn ? 'Android Phone' : 'Android 手机';
}

export function PairingPage({
  onPaired,
  onCancel,
}: {
  onPaired: () => void;
  onCancel?: () => void;
}) {
  const { bridge } = useRemote();
  const { isEn, t } = useMobileI18n();
  const [mode, setMode] = useState<'scan' | 'manual'>('scan');
  const [scanning, setScanning] = useState(false);
  const [startingCamera, setStartingCamera] = useState(false);
  const [pairing, setPairing] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [deviceName, setDeviceName] = useState(() => defaultAndroidName(isEn));
  const [manualEndpoint, setManualEndpoint] = useState('');
  const [manualCode, setManualCode] = useState('');
  const [rawQrInput, setRawQrInput] = useState('');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const cameraRequestRef = useRef(0);
  const cameraStartingRef = useRef(false);
  const pairingRef = useRef(false);

  const releaseCamera = useCallback(() => {
    cameraRequestRef.current += 1;
    cameraStartingRef.current = false;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }, []);

  const stopCamera = useCallback(() => {
    releaseCamera();
    setScanning(false);
    setStartingCamera(false);
  }, [releaseCamera]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden && streamRef.current) stopCamera();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      releaseCamera();
    };
  }, [releaseCamera, stopCamera]);

  const submitPairing = async (input: PairingInput) => {
    if (pairingRef.current) return;
    pairingRef.current = true;
    stopCamera();
    setError(null);
    setPairing(true);
    setStatusText(
      input.qrPayload
        ? t(
            `正在向「${input.qrPayload.hostName}」发起配对，请在电脑端点击「允许接入」…`,
            `Pairing with “${input.qrPayload.hostName}”. Tap Allow on desktop…`,
          )
        : t(
            '正在连接电脑端 Buddy，请在电脑端点击「允许接入」…',
            'Connecting to desktop Buddy. Tap Allow on desktop…',
          ),
    );
    try {
      await bridge.pairWithHost({ ...input, deviceName });
      onPaired();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      pairingRef.current = false;
      setPairing(false);
      setStatusText(null);
    }
  };

  const onScanned = useEffectEvent((uri: string) => {
    if (!uri.startsWith('buddy-pair://')) return false;
    const payload = decodePairingQrUri(uri);
    if (!payload) {
      setError(
        t(
          '请将电脑端 Buddy 生成的配对二维码对准扫描框',
          'Point the camera at the pairing QR code shown on desktop Buddy',
        ),
      );
      return false;
    }
    void hapticTap('medium');
    void submitPairing({ qrPayload: payload });
    return true;
  });

  const onCameraError = useEffectEvent(() => {
    stopCamera();
    setError(
      t(
        '相机预览已中断，请重试或用地址和 6 位配对码连接',
        'Camera preview stopped. Retry or switch to manual pairing.',
      ),
    );
  });

  useEffect(() => {
    const stream = streamRef.current;
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!scanning || !stream || !video || !canvas) return undefined;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    let frame = 0;
    let lastScanAt = -Infinity;
    let lastVideoTime = -1;

    const scan = (now: number) => {
      if (streamRef.current !== stream || !context) return;
      if (now - lastScanAt >= SCAN_INTERVAL_MS && video.readyState >= video.HAVE_CURRENT_DATA &&
          video.currentTime !== lastVideoTime && video.videoWidth && video.videoHeight) {
        lastScanAt = now;
        lastVideoTime = video.currentTime;
        // The square preview uses object-cover. Decode the same centered square.
        const sourceSize = Math.min(video.videoWidth, video.videoHeight);
        const outputSize = Math.min(sourceSize, MAX_SCAN_SIZE);
        if (canvas.width !== outputSize) canvas.width = outputSize;
        if (canvas.height !== outputSize) canvas.height = outputSize;
        context.drawImage(video,
          (video.videoWidth - sourceSize) / 2, (video.videoHeight - sourceSize) / 2,
          sourceSize, sourceSize, 0, 0, outputSize, outputSize);
        const { data } = context.getImageData(0, 0, outputSize, outputSize);
        const result = jsQR(data, outputSize, outputSize, { inversionAttempts: 'dontInvert' });
        if (result?.data && onScanned(result.data)) return;
      }
      frame = requestAnimationFrame(scan);
    };

    if (!context) {
      onCameraError();
      return undefined;
    }
    const tracks = stream.getVideoTracks();
    tracks.forEach((track) => track.addEventListener('ended', onCameraError));
    video.srcObject = stream;
    void video.play().then(() => {
      if (streamRef.current === stream && video.srcObject === stream) frame = requestAnimationFrame(scan);
    }).catch(() => {
      if (streamRef.current === stream && video.srcObject === stream) onCameraError();
    });

    return () => {
      cancelAnimationFrame(frame);
      tracks.forEach((track) => track.removeEventListener('ended', onCameraError));
      video.srcObject = null;
    };
  }, [scanning, stopCamera]);

  const startCameraScanner = async () => {
    if (cameraStartingRef.current || streamRef.current || pairingRef.current) return;
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setError(
        t(
          '当前环境不支持相机扫码，请输入地址与 6 位配对码',
          'Camera scanning is unavailable here. Enter desktop URL and 6-digit code.',
        ),
      );
      setMode('manual');
      return;
    }
    const request = ++cameraRequestRef.current;
    cameraStartingRef.current = true;
    setStartingCamera(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      if (request !== cameraRequestRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      setScanning(true);
    } catch {
      if (request !== cameraRequestRef.current) return;
      setError(
        t(
          '无法访问相机，请在系统设置授权后重试，或使用地址与 6 位配对码',
          'Camera permission denied. Enable camera access or pair manually.',
        ),
      );
      setMode('manual');
    } finally {
      if (request === cameraRequestRef.current) {
        cameraStartingRef.current = false;
        setStartingCamera(false);
      }
    }
  };

  const handleManualPair = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (rawQrInput.trim().startsWith('buddy-pair://')) {
      const payload = decodePairingQrUri(rawQrInput);
      if (!payload) {
        setError(
          t(
            '配对链接无效，请复制电脑端生成的 Buddy 配对链接',
            'Invalid pairing URI. Copy the buddy-pair:// link generated on desktop.',
          ),
        );
        return;
      }
      await submitPairing({ qrPayload: payload });
      return;
    }
    const cleanUrl = manualEndpoint.trim();
    if (!/^https?:\/\//i.test(cleanUrl)) {
      setError(
        t(
          '请输入以 http:// 或 https:// 开头的桌面主机地址（如 http://192.168.1.20:18790 或 Tailscale 地址）',
          'Enter a desktop URL starting with http:// or https:// (e.g. LAN IP or Tailscale URL).',
        ),
      );
      return;
    }
    if (!/^\d{6}$/.test(manualCode.trim())) {
      setError(
        t(
          '请输入电脑端二维码下方显示的 6 位配对码',
          'Enter the 6-digit pairing code shown beneath the desktop QR code.',
        ),
      );
      return;
    }
    await submitPairing({ manualEndpointUrl: cleanUrl, manualCode: manualCode.trim() });
  };

  return (
    <div className="m-scroll mobile-safe-top mobile-safe-bottom flex h-full min-h-0 flex-col justify-between overflow-y-auto bg-[var(--m-settings-bg)] px-5 py-6">
      <div className="mx-auto w-full max-w-md space-y-6">
        {onCancel ? (
          <div className="flex items-center justify-start">
            <button
              type="button"
              aria-label={t('返回重连页面', 'Back to reconnecting')}
              onClick={() => {
                void hapticTap('light');
                stopCamera();
                onCancel();
              }}
              className="m-float-btn inline-flex size-[44px] items-center justify-center rounded-full text-[var(--m-ink)] transition active:scale-95"
            >
              <ChevronLeft size={22} strokeWidth={2} />
            </button>
          </div>
        ) : null}

        <div className={`space-y-2 text-center ${onCancel ? 'pt-0' : 'pt-3'}`}>
          <div className="flex justify-center">
            <MobileBuddyMark
              size="lg"
              phase={pairing ? 'thinking' : 'idle'}
              animated
              interactive
            />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-[var(--m-ink)]">
            {t('连接你的电脑 Buddy', 'Pair Desktop Buddy')}
          </h1>
          <p className="text-sm leading-relaxed text-[var(--m-ink-secondary)]">
            {t(
              '端到端加密直连（ECDH + AES-256-GCM），支持局域网扫码直连与 Tailscale / Cloudflare Tunnel 外网地址。',
              'End-to-end encrypted (ECDH + AES-256-GCM) via LAN QR scan or Tailscale / Cloudflare Tunnel.',
            )}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-1 rounded-full bg-[var(--m-surface)] p-1 shadow-[var(--m-shadow-card)]">
          <button
            type="button"
            onClick={() => {
              setMode('scan');
              setError(null);
            }}
            className={`mobile-touch-target inline-flex items-center justify-center gap-1.5 rounded-full text-sm font-medium transition ${
              mode === 'scan'
                ? 'bg-[var(--m-ink)] text-[var(--m-bg)] shadow-2xs'
                : 'text-[var(--m-ink-tertiary)]'
            }`}
          >
            <QrCode size={16} />
            {t('扫码连接', 'QR Scan')}
          </button>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              setMode('manual');
              setError(null);
            }}
            className={`mobile-touch-target inline-flex items-center justify-center gap-1.5 rounded-full text-sm font-medium transition ${
              mode === 'manual'
                ? 'bg-[var(--m-ink)] text-[var(--m-bg)] shadow-2xs'
                : 'text-[var(--m-ink-tertiary)]'
            }`}
          >
            <Link2 size={16} />
            {t('手动地址', 'Manual')}
          </button>
        </div>

        {error ? (
          <div className="rounded-[20px] bg-red-500/10 px-4 py-3 text-xs leading-relaxed text-[var(--m-danger)]">
            {error}
          </div>
        ) : null}

        {pairing ? (
          <div className="m-muse-card flex flex-col items-center gap-3 p-6 text-center">
            <Loader2 size={28} className="animate-spin text-[var(--m-action-link)]" />
            <p className="text-sm font-medium text-[var(--m-ink)]">
              {statusText || t('正在配对...', 'Pairing...')}
            </p>
            <p className="text-xs text-[var(--m-ink-tertiary)]">
              {t(
                '如果电脑在后台，请打开 Buddy 设置 → 手机远程连接',
                'Open desktop Buddy Settings → Mobile Remote if needed',
              )}
            </p>
          </div>
        ) : mode === 'scan' ? (
          <div className="m-muse-card space-y-4 p-5">
            {scanning ? (
              <div className="relative overflow-hidden rounded-xl bg-black">
                <video ref={videoRef} playsInline muted className="aspect-square w-full object-cover" />
                <canvas ref={canvasRef} className="hidden" />
                <span className="pointer-events-none absolute inset-x-2 bottom-3 text-center text-xs text-white">
                  {t('将完整二维码对准扫描框', 'Align the full QR code inside the frame')}
                </span>
                <div className="pointer-events-none absolute inset-8 rounded-2xl border border-white/35 shadow-[0_0_0_9999px_rgba(0,0,0,0.48)]">
                  <span className="absolute -top-px -left-px size-5 rounded-tl-xl border-t-2 border-l-2 border-[var(--m-accent)]" />
                  <span className="absolute -top-px -right-px size-5 rounded-tr-xl border-t-2 border-r-2 border-[var(--m-accent)]" />
                  <span className="absolute -bottom-px -left-px size-5 rounded-bl-xl border-b-2 border-l-2 border-[var(--m-accent)]" />
                  <span className="absolute -right-px -bottom-px size-5 rounded-br-xl border-r-2 border-b-2 border-[var(--m-accent)]" />
                </div>
                <button
                  type="button"
                  aria-label={t('停止扫码', 'Stop camera')}
                  onClick={stopCamera}
                  className="mobile-touch-target absolute top-3 right-3 inline-flex items-center justify-center rounded-full bg-black/60 px-2.5 text-white"
                >
                  <X size={18} />
                </button>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-4 py-5 text-center">
                <div className="flex size-16 items-center justify-center rounded-2xl bg-[var(--m-accent-soft)] text-[var(--m-accent)]">
                  <Camera size={30} />
                </div>
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-[var(--m-ink)]">
                    {t('扫描电脑端 Buddy 的配对二维码', 'Scan the desktop Buddy QR code')}
                  </p>
                  <p className="text-xs text-[var(--m-ink-tertiary)]">
                    {t(
                      '在电脑打开「设置 → 手机远程连接 → 添加安卓手机」',
                      'On desktop open Settings → Mobile Remote → Add Android',
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void startCameraScanner()}
                  disabled={startingCamera}
                  className="buddy-send-button mobile-touch-target inline-flex w-full items-center justify-center gap-2 rounded-full px-4 py-3 text-sm font-semibold"
                >
                  <QrCode size={18} />
                  {startingCamera ? t('正在启动相机…', 'Starting camera…') : t('开始扫码', 'Start QR Scan')}
                </button>
              </div>
            )}
          </div>
        ) : (
          <form
            onSubmit={(e) => void handleManualPair(e)}
            className="m-muse-card space-y-4 p-5"
          >
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-[var(--m-ink-secondary)]">
                {t('本机显示名称', 'Device Name')}
              </span>
              <input
                type="text"
                value={deviceName}
                onChange={(e) => setDeviceName(e.target.value)}
                className="mobile-touch-target w-full rounded-2xl bg-[var(--m-surface-muted)] px-3.5 text-sm text-[var(--m-ink)] outline-none"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="flex items-center gap-1 text-xs font-medium text-[var(--m-ink-secondary)]">
                <Globe size={13} />
                {t(
                  '电脑端地址（局域网 IP / Tailscale / Cloudflare Tunnel）',
                  'Desktop URL (LAN IP / Tailscale / Cloudflare Tunnel)',
                )}
              </span>
              <input
                type="url"
                placeholder={t(
                  'http://192.168.1.20:18790 或 https://pc.tail1234.ts.net',
                  'http://192.168.1.20:18790 or https://pc.tail1234.ts.net',
                )}
                value={manualEndpoint}
                onChange={(e) => setManualEndpoint(e.target.value)}
                className="mobile-touch-target w-full rounded-2xl bg-[var(--m-surface-muted)] px-3.5 font-mono text-sm text-[var(--m-ink)] outline-none"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-[var(--m-ink-secondary)]">
                {t('6 位配对码', '6-Digit Code')}
              </span>
              <div className="relative">
                <div aria-hidden="true" className="grid grid-cols-6 gap-2">
                  {[0, 1, 2, 3, 4, 5].map((idx) => {
                    const digit = manualCode[idx] ?? '';
                    const isFocusedSlot = idx === Math.min(manualCode.length, 5);
                    return (
                      <div
                        key={idx}
                        className={`flex h-11 items-center justify-center rounded-xl border font-mono text-base font-semibold transition ${
                          digit
                            ? 'border-[var(--m-border-strong)] bg-[var(--m-bg)] text-[var(--m-ink)]'
                            : isFocusedSlot
                              ? 'border-[var(--m-accent)] bg-[var(--m-bg)] text-[var(--m-ink-quaternary)]'
                              : 'border-[var(--m-border)] bg-[var(--m-surface-muted)] text-[var(--m-ink-quaternary)]'
                        }`}
                      >
                        {digit || '·'}
                      </div>
                    );
                  })}
                </div>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  aria-label={t('6 位配对码', '6-digit pairing code')}
                  placeholder={t('输入 6 位配对码', 'Enter 6-digit code')}
                  value={manualCode}
                  onChange={(e) => setManualCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  className="absolute inset-0 size-full cursor-text opacity-0"
                />
              </div>
            </label>

            <details className="rounded-xl bg-[var(--m-surface-muted)] px-3 py-2 text-xs text-[var(--m-ink-secondary)]">
              <summary className="cursor-pointer font-medium">
                {t('或者直接粘贴配对链接（buddy-pair://...）', 'Or paste pairing URI (buddy-pair://...)')}
              </summary>
              <textarea
                rows={2}
                value={rawQrInput}
                onChange={(e) => setRawQrInput(e.target.value)}
                placeholder="buddy-pair://v1?data=..."
                className="mt-2 w-full rounded-lg border border-[var(--m-border)] bg-[var(--m-surface)] p-2 font-mono text-xs text-[var(--m-ink)] outline-none"
              />
            </details>

            <button
              type="submit"
              className="buddy-send-button mobile-touch-target w-full rounded-full py-3 text-sm font-semibold"
            >
              {t('发起安全配对', 'Pair Securely')}
            </button>
          </form>
        )}
      </div>

      <p className="pt-4 text-center text-xs text-[var(--m-ink-tertiary)]">
        {t(
          'Buddy Android · 仅连接你本人的桌面设备',
          'Buddy Android · Connects only to your paired desktop',
        )}
      </p>
    </div>
  );
}
