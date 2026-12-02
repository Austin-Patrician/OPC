import QRCode from 'qrcode';
import type { QrCodeChatBlock } from '@opc/shared/domain';

export interface ValidatedQrBlock {
  value: string;
  openUrl?: string;
  title?: string;
  amount?: string;
  orderNo?: string;
  note?: string;
  host?: string;
  scheme?: string;
  isOpenableHttpUrl: boolean;
}

export interface QrSvgModel {
  size: number;
  margin: number;
  viewBoxSize: number;
  path: string;
}

const MAX_QR_PAYLOAD_LENGTH = 1800;

const BLOCKED_SCHEMES = new Set(['javascript', 'vbscript', 'data', 'file', 'blob', 'about']);

const ALLOWED_NON_HTTP_SCHEMES = new Set([
  'weixin',
  'alipays',
  'alipay',
  'luckincoffee',
  'mcdonalds',
  'diditaxi',
  'meituanwaimai',
  'imeituan',
  'taobao',
  'openapp.jdmobile',
]);

function classifyPayload(raw: string): {
  valid: boolean;
  host?: string;
  scheme?: string;
  isOpenableHttpUrl: boolean;
} {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_QR_PAYLOAD_LENGTH) {
    return { valid: false, isOpenableHttpUrl: false };
  }

  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(trimmed);
  if (!schemeMatch) {
    return { valid: true, isOpenableHttpUrl: false };
  }

  const scheme = schemeMatch[1]!.toLowerCase();
  if (BLOCKED_SCHEMES.has(scheme)) {
    return { valid: false, isOpenableHttpUrl: false };
  }

  if (scheme === 'https' || scheme === 'http') {
    try {
      const parsed = new URL(trimmed);
      if (!parsed.hostname) return { valid: false, isOpenableHttpUrl: false };
      return {
        valid: true,
        host: parsed.hostname.toLowerCase(),
        scheme,
        isOpenableHttpUrl: true,
      };
    } catch {
      return { valid: false, isOpenableHttpUrl: false };
    }
  }

  if (ALLOWED_NON_HTTP_SCHEMES.has(scheme)) {
    return { valid: true, scheme, isOpenableHttpUrl: false };
  }

  return { valid: false, isOpenableHttpUrl: false };
}

/** Validates a typed `QrCodeChatBlock` before rendering and extracts verified host/scheme metadata. */
export function validateQrCodeBlock(block: QrCodeChatBlock): ValidatedQrBlock | null {
  const value = block.url?.trim();
  if (!value) return null;

  const primary = classifyPayload(value);
  if (!primary.valid) return null;

  let validOpenUrl: string | undefined;
  let openHost: string | undefined;
  if (block.openUrl?.trim()) {
    const secondary = classifyPayload(block.openUrl.trim());
    if (secondary.valid && secondary.isOpenableHttpUrl) {
      validOpenUrl = block.openUrl.trim();
      openHost = secondary.host;
    }
  }

  return {
    value,
    ...(validOpenUrl ? { openUrl: validOpenUrl } : {}),
    ...(block.title?.trim() ? { title: block.title.trim() } : {}),
    ...(block.amount?.trim() ? { amount: block.amount.trim() } : {}),
    ...(block.orderNo?.trim() ? { orderNo: block.orderNo.trim() } : {}),
    ...(block.note?.trim() ? { note: block.note.trim() } : {}),
    ...(primary.host ?? openHost ? { host: primary.host ?? openHost } : {}),
    ...(primary.scheme ? { scheme: primary.scheme } : {}),
    isOpenableHttpUrl: primary.isOpenableHttpUrl || Boolean(validOpenUrl),
  };
}

/**
 * Generates a pure vector SVG path model synchronously using local QR matrix encoding
 * (zero network calls, safe to render directly in React without `dangerouslySetInnerHTML`).
 */
export function buildQrSvgModel(value: string, margin = 4): QrSvgModel | null {
  try {
    const qr = QRCode.create(value, { errorCorrectionLevel: 'M' });
    const size = qr.modules.size;
    const segments: string[] = [];

    for (let row = 0; row < size; row += 1) {
      let col = 0;
      while (col < size) {
        if (!qr.modules.get(row, col)) {
          col += 1;
          continue;
        }
        const runStart = col;
        while (col < size && qr.modules.get(row, col)) {
          col += 1;
        }
        const runLen = col - runStart;
        segments.push(`M${runStart + margin},${row + margin}h${runLen}v1h-${runLen}z`);
      }
    }

    return {
      size,
      margin,
      viewBoxSize: size + margin * 2,
      path: segments.join(''),
    };
  } catch {
    return null;
  }
}
