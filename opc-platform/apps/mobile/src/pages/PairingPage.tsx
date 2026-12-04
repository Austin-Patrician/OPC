import { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Camera, Globe, Link2, Loader2, QrCode, X } from 'lucide-react';
import { decodePairingQrUri } from '@opc/remote-protocol';
import { useRemote } from '../app/RemoteContext';
import { MobileBuddyMark } from '../components/MobileBuddyMark';
import { hapticTap } from '../native/androidBridge';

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
  const rafRef = useRef<number | null>(null);

  const stopCamera = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) track.stop();
      streamRef.current = null;
    }
    setScanning(false);
  };

  useEffect(() => () => stopCamera(), []);

  const submitQrUri = async (uri: string) => {
    const payload = decodePairingQrUri(uri);
    if (!payload) {
      setError('二维码格式无效，请扫描电脑端 Buddy「设置 → 手机远程连接」生成的配对二维码');
      return;
    }
    stopCamera();
    void hapticTap('medium');
    setError(null);
    setPairing(true);
    setStatusText(`正在向「${payload.hostName}」发起加密配对，请在电脑端点击「允许接入」...`);
    try {
      await bridge.pairWithHost({ qrPayload: payload, deviceName });
      onPaired();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPairing(false);
      setStatusText(null);
    }
  };

  const startCameraScanner = async () => {
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('当前环境不支持摄像头扫码，请切换到「手动连接」输入地址与 6 位配对码');
      setMode('manual');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      streamRef.current = stream;
      setScanning(true);
      await new Promise((r) => setTimeout(r, 80));
      const video = videoRef.current;
      if (!video) {
        stopCamera();
        return;
      }
      video.srcObject = stream;
      await video.play();

      const tick = () => {
        if (!streamRef.current || !videoRef.current || !canvasRef.current) return;
        const v = videoRef.current;
        if (v.readyState === v.HAVE_ENOUGH_DATA && v.videoWidth > 0) {
          const canvas = canvasRef.current;
          canvas.width = v.videoWidth;
          canvas.height = v.videoHeight;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
            const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const decoded = jsQR(img.data, img.width, img.height);
            if (decoded?.data && decoded.data.startsWith('buddy-pair://')) {
              void submitQrUri(decoded.data);
              return;
            }
          }
        }
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    } catch {
      setError('无法打开相机权限，请在系统设置中授权相机或改用「手动连接」');
      setMode('manual');
    }
  };

  const handleManualPair = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (rawQrInput.trim().startsWith('buddy-pair://')) {
      await submitQrUri(rawQrInput.trim());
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
    setPairing(true);
    setStatusText('正在连接电脑端 Buddy，请在电脑弹窗点击「允许接入」...');
    try {
      await bridge.pairWithHost({
        manualEndpointUrl: cleanUrl,
        manualCode: manualCode.trim(),
        deviceName,
      });
      onPaired();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPairing(false);
      setStatusText(null);
    }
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
                  <p className="text-sm font-semibold text-[var(--m-ink)]">3 秒扫码配对电脑端 Buddy</p>
                  <p className="text-xs text-[var(--m-ink-tertiary)]">
                    在电脑打开「设置 → 手机远程连接 → 添加安卓手机」
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void startCameraScanner()}
                  className="buddy-send-button mobile-touch-target inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold"
                >
                  <QrCode size={18} />
                  打开相机扫码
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
