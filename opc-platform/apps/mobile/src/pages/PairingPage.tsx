import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Camera, Globe, Link2, Loader2, QrCode, X } from 'lucide-react';
import { decodePairingQrUri } from '@opc/remote-protocol';
import { useRemote } from '../app/RemoteContext';
import { MobileBuddyMark } from '../components/MobileBuddyMark';
import { hapticTap } from '../native/androidBridge';
import type { RemoteOpcBridge } from '../transport/remoteOpcBridge';

const SCAN_INTERVAL_MS = 125;
const MAX_SCAN_SIZE = 900;
type PairingInput = Omit<Parameters<RemoteOpcBridge['pairWithHost']>[0], 'deviceName'>;

function defaultAndroidName(): string {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const match = ua.match(/Android [^;]+;\s*([^)]+)\)/i);
  const model = match?.[1]?.replace(/\s+Build\/.*$/i, '').trim();
  return model ? `${model} (Android)` : 'Android 手机';
}

export function PairingPage({ onPaired }: { onPaired: () => void }) {
  const { bridge } = useRemote();
  const [mode, setMode] = useState<'scan' | 'manual'>('scan');
  const [scanning, setScanning] = useState(false);
  const [startingCamera, setStartingCamera] = useState(false);
  const [pairing, setPairing] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [deviceName, setDeviceName] = useState(defaultAndroidName);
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
    setStatusText(input.qrPayload
      ? `正在向「${input.qrPayload.hostName}」发起配对，请在电脑端点击「允许接入」…`
      : '正在连接电脑端 Buddy，请在电脑端点击「允许接入」…');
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
      setError('请将电脑端 Buddy 生成的配对二维码对准扫描框');
      return false;
    }
    void hapticTap('medium');
    void submitPairing({ qrPayload: payload });
    return true;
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

    const onCameraError = () => {
      stopCamera();
      setError('相机预览已中断，请重试或用地址和 6 位配对码连接');
    };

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
      setError('当前环境不支持相机扫码，请输入地址与 6 位配对码');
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
      setError('无法访问相机，请在系统设置授权后重试，或使用地址与 6 位配对码');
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
        setError('配对链接无效，请复制电脑端生成的 Buddy 配对链接');
        return;
      }
      await submitPairing({ qrPayload: payload });
      return;
    }
    const cleanUrl = manualEndpoint.trim();
    if (!/^https?:\/\//i.test(cleanUrl)) {
      setError('请输入以 http:// 或 https:// 开头的桌面主机地址（如 http://192.168.1.20:18790 或 Tailscale 地址）');
      return;
    }
    if (!/^\d{6}$/.test(manualCode.trim())) {
      setError('请输入电脑端二维码下方显示的 6 位配对码');
      return;
    }
    await submitPairing({ manualEndpointUrl: cleanUrl, manualCode: manualCode.trim() });
  };

  return (
    <div className="mobile-safe-top mobile-safe-bottom flex min-h-dvh flex-col justify-between bg-[var(--m-bg)] px-5 py-6">
      <div className="mx-auto w-full max-w-md space-y-6">
        <div className="space-y-2 pt-3 text-center">
          <div className="flex justify-center">
            <MobileBuddyMark
              size="lg"
              phase={pairing ? 'thinking' : 'idle'}
              animated
              interactive
            />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-[var(--m-ink)]">连接你的电脑 Buddy</h1>
          <p className="text-sm leading-relaxed text-[var(--m-ink-secondary)]">
            端到端加密直连（ECDH + AES-256-GCM），支持局域网扫码直连与 Tailscale / Cloudflare Tunnel 外网地址。
          </p>
        </div>

        <div className="grid grid-cols-2 gap-1 rounded-xl bg-[var(--m-surface-muted)] p-1">
          <button
            type="button"
            onClick={() => {
              setMode('scan');
              setError(null);
            }}
            className={`mobile-touch-target inline-flex items-center justify-center gap-1.5 rounded-lg text-sm font-medium transition ${
              mode === 'scan'
                ? 'bg-[var(--m-surface)] text-[var(--m-ink)] shadow-xs'
                : 'text-[var(--m-ink-tertiary)]'
            }`}
          >
            <QrCode size={16} />
            扫码连接
          </button>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              setMode('manual');
              setError(null);
            }}
            className={`mobile-touch-target inline-flex items-center justify-center gap-1.5 rounded-lg text-sm font-medium transition ${
              mode === 'manual'
                ? 'bg-[var(--m-surface)] text-[var(--m-ink)] shadow-xs'
                : 'text-[var(--m-ink-tertiary)]'
            }`}
          >
            <Link2 size={16} />
            手动地址
          </button>
        </div>

        {error ? (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs leading-relaxed text-[var(--m-danger)]">
            {error}
          </div>
        ) : null}

        {pairing ? (
          <div className="flex flex-col items-center gap-3 rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface)] p-6 text-center shadow-[var(--m-shadow-card)]">
            <Loader2 size={28} className="animate-spin text-[var(--m-accent)]" />
            <p className="text-sm font-medium text-[var(--m-ink)]">{statusText || '正在配对...'}</p>
            <p className="text-xs text-[var(--m-ink-tertiary)]">如果电脑在后台，请打开 Buddy 设置 → 手机远程连接</p>
          </div>
        ) : mode === 'scan' ? (
          <div className="space-y-4 rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface)] p-5 shadow-[var(--m-shadow-card)]">
            {scanning ? (
              <div className="relative overflow-hidden rounded-xl bg-black">
                <video ref={videoRef} playsInline muted className="aspect-square w-full object-cover" />
                <canvas ref={canvasRef} className="hidden" />
                <span className="pointer-events-none absolute inset-x-2 bottom-3 text-center text-xs text-white">将完整二维码对准扫描框</span>
                <div className="pointer-events-none absolute inset-8 rounded-2xl border border-white/35 shadow-[0_0_0_9999px_rgba(0,0,0,0.48)]">
                  <span className="absolute -top-px -left-px size-5 rounded-tl-xl border-t-2 border-l-2 border-[var(--m-accent)]" />
                  <span className="absolute -top-px -right-px size-5 rounded-tr-xl border-t-2 border-r-2 border-[var(--m-accent)]" />
                  <span className="absolute -bottom-px -left-px size-5 rounded-bl-xl border-b-2 border-l-2 border-[var(--m-accent)]" />
                  <span className="absolute -right-px -bottom-px size-5 rounded-br-xl border-r-2 border-b-2 border-[var(--m-accent)]" />
                </div>
                <button
                  type="button"
                  aria-label="停止扫码"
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
                  <p className="text-sm font-semibold text-[var(--m-ink)]">扫描电脑端 Buddy 的配对二维码</p>
                  <p className="text-xs text-[var(--m-ink-tertiary)]">
                    在电脑打开「设置 → 手机远程连接 → 添加安卓手机」
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void startCameraScanner()}
                  disabled={startingCamera}
                  className="buddy-send-button mobile-touch-target inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold"
                >
                  <QrCode size={18} />
                  {startingCamera ? '正在启动相机…' : '开始扫码'}
                </button>
              </div>
            )}
          </div>
        ) : (
          <form
            onSubmit={(e) => void handleManualPair(e)}
            className="space-y-4 rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface)] p-5 shadow-[var(--m-shadow-card)]"
          >
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-[var(--m-ink-secondary)]">本机显示名称</span>
              <input
                type="text"
                value={deviceName}
                onChange={(e) => setDeviceName(e.target.value)}
                className="mobile-touch-target w-full rounded-xl border border-[var(--m-border)] bg-[var(--m-bg)] px-3 text-sm text-[var(--m-ink)] outline-none focus:border-[var(--m-border-strong)]"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="flex items-center gap-1 text-xs font-medium text-[var(--m-ink-secondary)]">
                <Globe size={13} />
                电脑端地址（局域网 IP / Tailscale / Cloudflare Tunnel）
              </span>
              <input
                type="url"
                placeholder="http://192.168.1.20:18790 或 https://pc.tail1234.ts.net"
                value={manualEndpoint}
                onChange={(e) => setManualEndpoint(e.target.value)}
                className="mobile-touch-target w-full rounded-xl border border-[var(--m-border)] bg-[var(--m-bg)] px-3 font-mono text-sm text-[var(--m-ink)] outline-none focus:border-[var(--m-border-strong)]"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-[var(--m-ink-secondary)]">6 位配对码</span>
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
                  aria-label="6 位配对码"
                  placeholder="输入 6 位配对码"
                  value={manualCode}
                  onChange={(e) => setManualCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  className="absolute inset-0 size-full cursor-text opacity-0"
                />
              </div>
            </label>

            <details className="rounded-xl bg-[var(--m-surface-muted)] px-3 py-2 text-xs text-[var(--m-ink-secondary)]">
              <summary className="cursor-pointer font-medium">或者直接粘贴配对链接（buddy-pair://...）</summary>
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
              className="buddy-send-button mobile-touch-target w-full rounded-xl py-3 text-sm font-semibold"
            >
              发起安全配对
            </button>
          </form>
        )}
      </div>

      <p className="pt-4 text-center text-xs text-[var(--m-ink-tertiary)]">
        Buddy Android · 仅连接你本人的桌面设备
      </p>
    </div>
  );
}
