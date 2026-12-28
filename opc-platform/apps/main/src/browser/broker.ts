import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { execFilePlatform } from '../process/execFilePlatform';
import type { BrowserConnectionTestResult, BrowserInstallProgress, BrowserPreviewResult } from '@opc/shared/ipc';
import type { BrowserInstallService, BrowserSettings, BrowserStatus } from './install';

export interface BrowserSessionInput {
  taskId: string;
  threadId?: string;
  workerId: string;
  userId?: string;
}

export interface BrowserResult {
  ok: boolean;
  text: string;
  details?: Record<string, unknown>;
}

export interface BrowserArtifact {
  ok: boolean;
  path?: string;
  relPath?: string;
  text: string;
}

export interface BrowserArtifactRegistration {
  (taskId: string, absolutePath: string): void;
}

export interface QrLoginSwitchResult {
  switched: boolean;
  method?: 'snapshot' | 'dom';
  label?: string;
  passwordOnly?: boolean;
  hasCrossOriginLoginIframe?: boolean;
  qrVisible?: boolean;
}

export interface BrowserLoginGateDetection {
  detected: boolean;
  kind: 'login' | 'captcha';
  reason: string;
  hasQrHint: boolean;
  hasCredentialInput: boolean;
  isAuthUrl: boolean;
}

interface Session extends BrowserSessionInput {
  id: string;
  profile: string;
  lastUsedAt: number;
}

interface ManagedRuntimeState {
  port: number;
  pid?: number;
  headed: boolean;
  executablePath: string;
  profileDir: string;
  startedAt: number;
  ownedByProcess: boolean;
}

interface CdpVersionInfo {
  Browser?: string;
  webSocketDebuggerUrl?: string;
}

interface CdpTargetInfo {
  id: string;
  type?: string;
  title?: string;
  url?: string;
  webSocketDebuggerUrl?: string;
}

export interface BrowserCdpPageTarget {
  id: string;
  title: string;
  url: string;
  webSocketDebuggerUrl: string;
}

const NAVIGATION_COMMANDS = new Set(['click', 'dblclick', 'press', 'back', 'forward', 'reload', 'tab', 'batch']);
/** Commands that can alter DOM structure/refs and therefore require refreshing the snapshot cache afterwards. */
const STRUCTURE_MUTATING_COMMANDS = new Set([
  'open',
  'click',
  'dblclick',
  'press',
  'scroll',
  'back',
  'forward',
  'reload',
  'tab',
  'upload',
  'batch',
  'frame',
  'dialog',
  'mouse',
]);
const SNAPSHOT_CACHE_TTL_MS = 20_000;
const ALWAYS_RISKY_ACTION_WORDS =
  /(?:\b(?:buy|purchase|checkout|delete|remove|pay|transfer|sign\s*out|log\s*out)\b|购买|结算|下单|删除|移除|支付|付款|转账|退出登录|注销)/i;
const SUBMIT_RISKY_ACTION_WORDS =
  /(?:\b(?:submit|publish|approve|send\s+(?:email|mail|message|reply|form)|post\s+(?:comment|reply|article)|confirm\s+(?:order|payment|purchase|delete|submit|send|transfer))\b|提交|发布(?:文章|笔记|评论|帖子|内容|动态)?|发送(?:邮件|消息|短信|评论|回复)|确认(?:支付|付款|下单|提交|删除|转账|购买|发布|注销)|批准)/i;
const BUTTON_ACTION_ROLE_RE = /(?:\b(?:button|submit|menuitem)\b|按钮)/i;
const NON_ACTION_DISPLAY_ROLE_RE = /\b(?:link|tab|heading|textbox|searchbox|combobox|listitem|article|navigation|img)\b/i;
const CREDENTIAL_INPUT_RE =
  /(?:密码|password|手机号|手机|账号|用户名|邮箱|验证码|phone|mobile|account|username|email|verification)/i;
const INTERACTIVE_INPUT_ROLE_RE = /\b(?:textbox|input|searchbox|combobox|password)\b/i;
const SELECTED_STATE_RE = /(?:^|\s|\[)(?:selected|active|checked|pressed)(?:\]|\b)/i;
const CREDENTIAL_SELECTED_TAB_RE = /(?:密码|账号|手机|短信|password|phone|sms)/i;
const QR_TEXT_RE = /(?:扫码|二维码|\bqr\b|qr\s*code|scan\s*qr)/i;
const QR_STRONG_SWITCH_RE =
  /(?:扫码登录|二维码登录|微信扫码|app\s*扫码|手机扫码|使用二维码|qr\s*code\s*log\s*in|scan\s*qr|log\s*in\s*with\s*qr|sign\s*in\s*with\s*qr)/i;
const QR_ALREADY_RENDERED_RE =
  /(?:刷新二维码|重新获取二维码|二维码已失效|二维码已过期|refresh\s*qr|扫一扫登录|App\s*扫码|手机扫码登录|请使用.*?(?:扫码|扫一扫)|打开.*?(?:扫一扫|扫码)|scan\s*(?:the\s*)?qr\s*code\s*to)/i;
const QR_NEGATIVE_RE =
  /(?:刷新|重新获取|失效|过期|下载|download|帮助|help|隐私|协议|注册|register|忘记|forgot)/i;
const INTERACTIVE_CLICKABLE_ROLE_RE =
  /\b(?:button|tab|link|img|generic|menuitem|switch|radio)\b/i;
const AUTH_HOST_PREFIX_RE =
  /^(?:login|signin|sign-in|passport|sso|oauth2?|auth|accounts|cas|iam|uac|qrlogin)\./i;
const AUTH_EXACT_HOSTS = new Set([
  'open.weixin.qq.com',
  'graph.qq.com',
  'xui.ptlogin2.qq.com',
  'ptlogin2.qq.com',
  'ssl.ptlogin2.qq.com',
  'auth.alipay.com',
  'qr.alipay.com',
  'login.dingtalk.com',
  'login.work.weixin.qq.com',
]);
const AUTH_PATH_RE =
  /(?:^|\/)(?:login|log-in|signin|sign-in|passport|oauth2?|authorize|sso|qr[-_]?login|scan[-_]?login|user\/login|account\/login|member\/login|connect\/qrconnect|connect\/oauth2)(?:\/|$|\.)/i;
const CAPTCHA_GATE_RE =
  /(?:请完成安全验证|滑动验证|拖动滑块|人机验证|行为验证|点击图中|verify\s+you\s+are\s+human|recaptcha|hcaptcha|turnstile|\bcaptcha\b)/i;
const STRICT_CREDENTIAL_INPUT_RE =
  /(?:密码|password|passcode|pin码|验证码|图形码|短信码|captcha|otp|sms\s*code|verification\s*code|security\s*code)/i;
const SENSITIVE_INPUT_PREVIEW_RE =
  /(?:密码|password|passcode|pin码|验证码|图形码|短信码|captcha|otp|sms\s*code|verification\s*code|security\s*code|cvv|卡号|银行卡|支付密码|secret|token|api[-_\s]?key)/i;
const EXPLICIT_LOGIN_ACTION_RE =
  /(?:扫码登录|二维码登录|微信扫码|手机扫码|验证码登录|密码登录|立即登录|账号登录|手机号登录|sign\s*in|log\s*in)/i;
const LOGIN_SUBMIT_BUTTON_RE =
  /\b(?:button|submit)\b.*?(?:["“'`]\s*(?:登录|登录\s*\/\s*注册|注册\s*\/\s*登录|获取验证码|发送验证码|获取短信验证码|sign\s*in|log\s*in)\s*["”'`])/i;
const MULTI_PART_PUBLIC_SUFFIXES = new Set([
  'com.cn',
  'net.cn',
  'org.cn',
  'gov.cn',
  'edu.cn',
  'co.uk',
  'co.jp',
  'com.hk',
  'com.tw',
  'com.au',
  'co.kr',
  'com.sg',
]);

export function isLoginAuthUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const hostname = parsed.hostname.toLowerCase();
    if (AUTH_EXACT_HOSTS.has(hostname) || AUTH_HOST_PREFIX_RE.test(hostname)) {
      return true;
    }
    if (AUTH_PATH_RE.test(parsed.pathname)) {
      return true;
    }
    if (parsed.hash.startsWith('#/')) {
      const hashPath = parsed.hash.slice(1).split('?')[0] ?? '';
      if (AUTH_PATH_RE.test(hashPath)) return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function isSensitiveInputPreview(preview: string): boolean {
  return SENSITIVE_INPUT_PREVIEW_RE.test(preview);
}

export function detectLoginGate(input: { url?: string; snapshotText?: string }): BrowserLoginGateDetection {
  const snapshot = input.snapshotText ?? '';
  const isAuthUrl = Boolean(input.url && isLoginAuthUrl(input.url));
  const hasQrHint = Boolean(snapshot && hasRenderedQrHint(snapshot));
  const hasCredentialInput = Boolean(snapshot && hasCredentialLoginInput(snapshot));
  const hasCaptchaCue = Boolean(snapshot && CAPTCHA_GATE_RE.test(snapshot));
  const lines = snapshot ? snapshot.split(/\r?\n/) : [];
  const hasStrictCredentialGate =
    lines.some((line) => INTERACTIVE_INPUT_ROLE_RE.test(line) && STRICT_CREDENTIAL_INPUT_RE.test(line)) ||
    (hasCredentialInput &&
      (EXPLICIT_LOGIN_ACTION_RE.test(snapshot) || lines.some((line) => LOGIN_SUBMIT_BUTTON_RE.test(line))));

  if (hasCaptchaCue && !isAuthUrl && !hasQrHint) {
    return {
      detected: true,
      kind: 'captcha',
      reason: '页面出现人机/安全验证',
      hasQrHint,
      hasCredentialInput,
      isAuthUrl,
    };
  }
  if (isAuthUrl) {
    return {
      detected: true,
      kind: 'login',
      reason: '页面已跳转至平台登录/认证页',
      hasQrHint,
      hasCredentialInput,
      isAuthUrl,
    };
  }
  if (hasQrHint) {
    return {
      detected: true,
      kind: 'login',
      reason: '页面出现扫码/二维码登录界面',
      hasQrHint,
      hasCredentialInput,
      isAuthUrl,
    };
  }
  if (hasStrictCredentialGate) {
    return {
      detected: true,
      kind: 'login',
      reason: '页面出现登录/验证码表单',
      hasQrHint,
      hasCredentialInput,
      isAuthUrl,
    };
  }
  return {
    detected: false,
    kind: 'login',
    reason: '',
    hasQrHint,
    hasCredentialInput,
    isAuthUrl,
  };
}

export function extractSnapshotRef(line: string): string | null {
  const atMatch = line.match(/@e(\d+)\b/);
  if (atMatch?.[1]) return `@e${atMatch[1]}`;
  const bracketMatch = line.match(/\[ref=(e\d+)\]/i);
  if (bracketMatch?.[1]) return `@${bracketMatch[1]}`;
  return null;
}

export function hasCredentialLoginInput(snapshotText: string): boolean {
  return snapshotText.split(/\r?\n/).some((line) => {
    if (INTERACTIVE_INPUT_ROLE_RE.test(line) && CREDENTIAL_INPUT_RE.test(line)) {
      return true;
    }
    return SELECTED_STATE_RE.test(line) && CREDENTIAL_SELECTED_TAB_RE.test(line);
  });
}

export function hasRenderedQrHint(snapshotText: string): boolean {
  return snapshotText.split(/\r?\n/).some((line) => {
    if (SELECTED_STATE_RE.test(line) && QR_TEXT_RE.test(line)) return true;
    if (QR_ALREADY_RENDERED_RE.test(line)) return true;
    return /\bimg\b/i.test(line) && /(?:二维码|扫码|qr\s*code|qrcode)/i.test(line);
  });
}

export function findQrLoginSwitchRef(snapshotText: string): { ref: string; label: string } | null {
  if (!snapshotText || !hasCredentialLoginInput(snapshotText) || hasRenderedQrHint(snapshotText)) {
    return null;
  }

  let best: { ref: string; label: string; score: number } | null = null;
  for (const line of snapshotText.split(/\r?\n/)) {
    const ref = extractSnapshotRef(line);
    if (!ref) continue;
    if (/\[(?:selected|active|checked|pressed|disabled)\]/i.test(line)) continue;
    if (isBrowserActionRisky(line) || QR_NEGATIVE_RE.test(line)) continue;

    let score = 0;
    if (QR_STRONG_SWITCH_RE.test(line)) {
      score = 100;
    } else if (INTERACTIVE_CLICKABLE_ROLE_RE.test(line) && QR_TEXT_RE.test(line)) {
      score = 60;
    }
    if (score > 0 && (!best || score > best.score)) {
      best = { ref, label: line.trim().slice(0, 120), score };
    }
  }

  return best ? { ref: best.ref, label: best.label } : null;
}

const QR_ATTR_PATTERN_SOURCE =
  '(?:qr[-_]?code|qr[-_]?login|login[-_]?qr|switch[-_]?qr|scan[-_]?login|icon[-_]?qr|erweima|saoma|qrcode)';
const CROSS_ORIGIN_IFRAME_PATTERN_SOURCE =
  '(?:login|signin|passport|auth|oauth|qr|qrcode|scan|ptlogin|weixin|wechat|alipay|sso)';

function buildQrProbeScript(mode: 'switch' | 'check'): string {
  return `(() => {
  const mode = ${JSON.stringify(mode)};
  const docs = [document];
  const isVisible = (el, win) => {
    if (!el || !(el instanceof win.Element)) return false;
    const style = win.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 4 && rect.height > 4;
  };

  let hasCrossOriginLoginIframe = false;
  const crossOriginIframeRe = new RegExp(${JSON.stringify(CROSS_ORIGIN_IFRAME_PATTERN_SOURCE)}, 'i');
  for (const frame of document.querySelectorAll('iframe')) {
    try {
      if (frame.contentDocument) docs.push(frame.contentDocument);
    } catch {
      if (isVisible(frame, window)) {
        const rect = frame.getBoundingClientRect();
        if (rect.width >= 140 && rect.height >= 140) {
          const frameMeta = [
            frame.getAttribute('src') || '',
            frame.id || '',
            typeof frame.className === 'string' ? frame.className : (frame.getAttribute('class') || ''),
            frame.getAttribute('title') || '',
            frame.getAttribute('name') || '',
          ].join(' ');
          if (crossOriginIframeRe.test(frameMeta)) {
            hasCrossOriginLoginIframe = true;
          }
        }
      }
    }
  }

  const strongLabelRe = /(?:扫码登录|二维码登录|微信扫码|app\\s*扫码|扫码更安全|qr\\s*code|scan\\s*qr)/i;
  const attrQrRe = new RegExp(${JSON.stringify(QR_ATTR_PATTERN_SOURCE)}, 'i');
  const negativeRe = /(?:刷新|过期|失效|下载|协议|隐私|注册|忘记|refresh|download|help|terms|privacy)/i;
  const credentialSelector = [
    'input[type="password"]',
    'input[autocomplete*="password"]',
    'input[name*="pass" i]',
    'input[placeholder*="密码"]',
    'input[placeholder*="手机号"]',
    'input[placeholder*="验证码"]',
  ].join(',');

  const hasVisibleQr = (root, win) =>
    Array.from(root.querySelectorAll('img, canvas, svg')).some((el) => {
      if (!isVisible(el, win)) return false;
      const rect = el.getBoundingClientRect();
      if (rect.width < 90 || rect.height < 90) return false;
      const src = el.getAttribute('src') || '';
      const meta = [
        src,
        el.getAttribute('alt') || '',
        typeof el.className === 'string' ? el.className : (el.getAttribute('class') || ''),
        el.id || '',
        el.getAttribute('aria-label') || '',
      ].join(' ');
      if (/(?:qr|qrcode|erweima|scan)/i.test(meta)) return true;
      const ratio = rect.height > 0 ? rect.width / rect.height : 0;
      const isSquareQrSize = rect.width >= 110 && rect.width <= 420 && ratio >= 0.85 && ratio <= 1.18;
      return isSquareQrSize && (el.tagName === 'CANVAS' || /^(?:data:image\\/|blob:)/i.test(src));
    });

  if (mode === 'check') {
    let qrVisible = false;
    let loading = false;
    const loadingSelector = '.loading, [aria-busy="true"], .el-loading-mask, .ant-spin-spinning, [class*="loading" i], [class*="spinner" i]';
    for (const doc of docs) {
      const win = doc.defaultView || window;
      if (hasVisibleQr(doc, win)) {
        qrVisible = true;
        break;
      }
      if (Array.from(doc.querySelectorAll(loadingSelector)).some((el) => isVisible(el, win))) {
        loading = true;
      }
    }
    return JSON.stringify({ qrVisible, hasCrossOriginLoginIframe, loading });
  }

  let sawCredentialInput = false;

  for (const doc of docs) {
    const win = doc.defaultView || window;
    const inputs = Array.from(doc.querySelectorAll(credentialSelector)).filter((el) => isVisible(el, win));
    if (inputs.length === 0) continue;
    sawCredentialInput = true;

    if (hasVisibleQr(doc, win)) {
      return JSON.stringify({
        clicked: false,
        hasCredentialInput: true,
        qrVisible: true,
        hasCrossOriginLoginIframe,
        reason: 'qr-already-visible',
      });
    }

    const anchorInput = inputs[0];
    let card = anchorInput.closest('form');
    if (!card) {
      let cur = anchorInput.parentElement;
      while (cur && cur !== doc.body) {
        const r = cur.getBoundingClientRect();
        if (r.width >= 200 && r.width <= 760 && r.height >= 160 && r.height <= 760) {
          card = cur;
        } else if (r.width > 760 || r.height > 760) {
          break;
        }
        cur = cur.parentElement;
      }
    }
    const cardRect = (card || doc.documentElement).getBoundingClientRect();

    let best = null;
    const candidates = doc.querySelectorAll('button, [role="button"], [role="tab"], a, i, svg, img, span, div');
    for (const el of candidates) {
      if (!isVisible(el, win)) continue;
      if (el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-disabled') === 'true') continue;
      const rect = el.getBoundingClientRect();
      if (rect.width > 260 || rect.height > 120) continue;

      const text = (el.textContent || '').replace(/\\s+/g, ' ').trim();
      const labelMeta = [
        text.length <= 40 ? text : '',
        el.getAttribute('title') || '',
        el.getAttribute('aria-label') || '',
        el.getAttribute('alt') || '',
      ].join(' ').trim();
      if (negativeRe.test(labelMeta)) continue;

      const useHref = el.querySelector('use')?.getAttribute('href') || el.querySelector('use')?.getAttribute('xlink:href') || '';
      const techMeta = [
        typeof el.className === 'string' ? el.className : (el.getAttribute('class') || ''),
        el.id || '',
        el.getAttribute('data-testid') || '',
        el.getAttribute('data-spm') || '',
        el.getAttribute('src') || '',
        useHref,
      ].join(' ');

      let score = 0;
      if (labelMeta && labelMeta.length <= 24 && strongLabelRe.test(labelMeta)) {
        score = Math.max(score, 100);
      }
      if (attrQrRe.test(techMeta) && Math.max(rect.width, rect.height) <= 96) {
        score = Math.max(score, 75);
      }
      if (score === 0) continue;

      const inTopRight = rect.right >= cardRect.left + cardRect.width * 0.55 && rect.top <= cardRect.top + cardRect.height * 0.45;
      if (inTopRight) score += 30;

      const style = win.getComputedStyle(el);
      const isNativeClickable = el.matches('button, a, [role="tab"], [role="button"]');
      if (isNativeClickable || style.cursor === 'pointer') score += 15;

      if (!best || score > best.score) {
        best = { el, score, label: (labelMeta || techMeta).trim().slice(0, 80) };
      }
    }

    if (best && best.score >= 75) {
      let target = best.el;
      const style = win.getComputedStyle(target);
      const isClickable = (node) => {
        const s = win.getComputedStyle(node);
        return s.pointerEvents !== 'none' && (node.matches('button, a, [role="tab"], [role="button"]') || s.cursor === 'pointer');
      };
      if (style.pointerEvents === 'none' || !isClickable(target)) {
        let parent = target.parentElement;
        while (parent && parent !== doc.body) {
          const pr = parent.getBoundingClientRect();
          if (pr.width <= 240 && pr.height <= 100 && isClickable(parent)) {
            target = parent;
            break;
          }
          parent = parent.parentElement;
        }
        if (target === best.el && best.el.parentElement) {
          const sibling = Array.from(best.el.parentElement.children).find((child) => {
            if (child === best.el || !isVisible(child, win)) return false;
            const cr = child.getBoundingClientRect();
            return Math.max(cr.width, cr.height) <= 96 && isClickable(child);
          });
          if (sibling) target = sibling;
        }
      }
      if (typeof target.click === 'function') {
        target.click();
      } else {
        target.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));
      }
      return JSON.stringify({
        clicked: true,
        label: best.label,
        hasCredentialInput: true,
        qrVisible: false,
        hasCrossOriginLoginIframe,
      });
    }
  }

  return JSON.stringify({
    clicked: false,
    hasCredentialInput: sawCredentialInput,
    qrVisible: false,
    hasCrossOriginLoginIframe,
    reason: hasCrossOriginLoginIframe
      ? 'cross-origin-login-iframe'
      : sawCredentialInput
        ? 'no-switch-found'
        : 'no-credential-input',
  });
})()`;
}

const TRY_SWITCH_QR_LOGIN_SCRIPT = buildQrProbeScript('switch');
const CHECK_QR_READY_SCRIPT = buildQrProbeScript('check');

function parseEvalJson<T>(raw: string): T | null {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    try {
      const first = JSON.parse(lines[i]!);
      if (typeof first === 'string') {
        return JSON.parse(first) as T;
      }
      if (first && typeof first === 'object') {
        return first as T;
      }
    } catch {
      // Keep searching lines
    }
  }
  return null;
}

export function isBrowserActionRisky(preview: string): boolean {
  if (!preview) return false;
  if (ALWAYS_RISKY_ACTION_WORDS.test(preview)) return true;
  if (!SUBMIT_RISKY_ACTION_WORDS.test(preview)) return false;
  if (BUTTON_ACTION_ROLE_RE.test(preview)) return true;
  // Avoid false positives on plain links/tabs/headings like `link "最新发布"` or `tab "已发布"`
  if (NON_ACTION_DISPLAY_ROLE_RE.test(preview)) return false;
  return true;
}

/**
 * Truncates oversized browser output on a clean line boundary so `@eN` refs are never sliced in half,
 * appending an explicit notice telling the model how to narrow the snapshot.
 */
export function truncateBrowserOutput(text: string, maxBytes: number): string {
  if (text.length <= maxBytes) return text;
  const noticeReserve = 120;
  const budget = Math.max(256, maxBytes - noticeReserve);
  const cut = text.slice(0, budget);
  const lastNewline = cut.lastIndexOf('\n');
  const cleanCut = lastNewline >= Math.floor(budget * 0.5) ? cut.slice(0, lastNewline) : cut;
  const omitted = Math.max(1, text.length - cleanCut.length);
  return `${cleanCut}\n…[内容过长已截断，省略约 ${omitted} 字符；可使用 browser_snapshot({ selector }) 缩小范围或滚动查看]`;
}

interface ParsedBatchRow {
  ok: boolean;
  text: string;
  error?: string;
}

function extractBatchRowText(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (!value || typeof value !== 'object') return '';
  const rec = value as Record<string, unknown>;
  if (typeof rec.snapshot === 'string') return rec.snapshot.trim();
  if (typeof rec.url === 'string' && typeof rec.title === 'string') return `${rec.title}\n${rec.url}`.trim();
  if (typeof rec.url === 'string') return rec.url.trim();
  if (typeof rec.text === 'string') return rec.text.trim();
  if (typeof rec.output === 'string') return rec.output.trim();
  if (typeof rec.message === 'string') return rec.message.trim();
  try {
    return JSON.stringify(value);
  } catch {
    return '';
  }
}

export function parseBatchJsonRows(raw: string): ParsedBatchRow[] | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('[')) return null;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (!Array.isArray(parsed)) return null;
    return parsed.map((entry) => {
      if (!entry || typeof entry !== 'object') {
        return { ok: true, text: typeof entry === 'string' ? entry.trim() : '' };
      }
      const rec = entry as Record<string, unknown>;
      const ok = rec.success !== false && rec.ok !== false && typeof rec.error !== 'string';
      const error = typeof rec.error === 'string' ? rec.error.trim() : undefined;
      const payload = rec.result ?? rec.data ?? rec.output ?? rec.text;
      const text = extractBatchRowText(payload);
      return { ok, text: text || error || '', ...(error ? { error } : {}) };
    });
  } catch {
    return null;
  }
}

export function extractExecFailureText(error: unknown): { stdout: string; stderr: string } {
  const rec = error && typeof error === 'object' ? (error as { stdout?: unknown; stderr?: unknown }) : undefined;
  const stdout = typeof rec?.stdout === 'string' ? rec.stdout.trim() : '';
  const stderr = typeof rec?.stderr === 'string' ? rec.stderr.trim() : '';
  if (stdout || stderr) {
    return { stdout, stderr };
  }
  return {
    stdout: '',
    stderr: error instanceof Error ? error.message : String(error),
  };
}

export function isTabGoneError(text: string): boolean {
  return /\btab_gone\b|pinned\s+tab.*(?:gone|closed|missing|not\s+found)|target\s+closed|no\s+page\s+found|page\s+has\s+been\s+closed/i.test(
    text,
  );
}

export function isStaleDaemonError(text: string): boolean {
  return /\b(?:timed?\s*out|timeout|ETIMEDOUT|ECONNREFUSED|ECONNRESET|EPIPE|socket\s+hang\s+up|daemon\s+(?:not\s+responding|failed|timed?\s*out|disconnected)|connection\s+(?:closed|refused|reset|lost)|websocket\s+(?:closed|error)|failed\s+to\s+connect|cdp\s+(?:connection|session)\s+(?:closed|lost|failed))\b/i.test(
    text,
  );
}

export function browserDomainAllowed(
  settings: Pick<BrowserSettings, 'allowAllDomains' | 'allowedDomains' | 'blockedDomains'>,
  url: string,
): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const hostname = parsed.hostname.toLowerCase();
    if (settings.blockedDomains.some((rule) => matchesDomain(hostname, rule))) return false;
    if (settings.allowAllDomains) return true;
    return settings.allowedDomains.some((rule) => matchesDomain(hostname, rule));
  } catch {
    return false;
  }
}

function matchesDomain(hostname: string, rule: string): boolean {
  const normalized = rule.toLowerCase().replace(/^https?:\/\//, '').split('/')[0] ?? '';
  return normalized.startsWith('*.')
    ? hostname === normalized.slice(2) || hostname.endsWith(`.${normalized.slice(2)}`)
    : hostname === normalized;
}

function isUrlBlocked(settings: Pick<BrowserSettings, 'blockedDomains'>, url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const hostname = parsed.hostname.toLowerCase();
    return settings.blockedDomains.some((rule) => matchesDomain(hostname, rule));
  } catch {
    return false;
  }
}

export function extractSiteDomain(hostname: string): string {
  const normalized = hostname.trim().toLowerCase().replace(/\.$/, '');
  if (!normalized) return normalized;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(normalized) || normalized.includes(':')) {
    return normalized;
  }
  const parts = normalized.split('.').filter(Boolean);
  if (parts.length < 2) return normalized;
  if (parts.length >= 3 && MULTI_PART_PUBLIC_SUFFIXES.has(parts.slice(-2).join('.'))) {
    return parts.slice(-3).join('.');
  }
  return parts.slice(-2).join('.');
}

export function buildAgentBrowserArgs(input: {
  sessionId: string;
  settings: Pick<BrowserSettings, 'mode' | 'attachMethod' | 'cdpEndpoint' | 'pinTab' | 'inputMode'>;
  profilePath: string;
  downloadPath: string;
  managedCdpPort?: number;
  executablePath?: string;
  command: readonly string[];
}): string[] {
  const { sessionId, settings, profilePath, downloadPath, managedCdpPort, executablePath, command } = input;
  const inputMode = settings.inputMode || 'instant';

  if (settings.mode === 'managed' && managedCdpPort !== undefined) {
    return [
      '--session',
      sessionId,
      '--cdp',
      String(managedCdpPort),
      ...(settings.pinTab ? ['--pin-tab'] : []),
      '--input-mode',
      inputMode,
      '--download-path',
      downloadPath,
      ...command,
    ];
  }

  if (settings.mode === 'attach') {
    const connectionArgs =
      settings.attachMethod === 'auto-connect'
        ? ['--auto-connect']
        : ['--cdp', settings.cdpEndpoint?.trim() || '9222'];
    return [
      '--session',
      sessionId,
      ...connectionArgs,
      ...(settings.pinTab ? ['--pin-tab'] : []),
      '--input-mode',
      inputMode,
      '--download-path',
      downloadPath,
      ...command,
    ];
  }

  return [
    '--session',
    sessionId,
    '--profile',
    profilePath,
    ...(executablePath ? ['--executable-path', executablePath] : []),
    '--input-mode',
    inputMode,
    '--download-path',
    downloadPath,
    ...command,
  ];
}

function cdpHttpBase(endpoint: string): string | null {
  const trimmed = endpoint.trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) return `http://127.0.0.1:${trimmed}`;
  if (/^https?:\/\//i.test(trimmed)) return trimmed.replace(/\/+$/, '');
  return null;
}

async function probeCdpVersion(endpoint: string, timeoutMs = 1_200): Promise<CdpVersionInfo | null> {
  const base = cdpHttpBase(endpoint);
  if (!base) return null;
  try {
    const response = await fetch(`${base}/json/version`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) return null;
    return (await response.json()) as CdpVersionInfo;
  } catch {
    return null;
  }
}

async function probeCdpTargets(endpoint: string, timeoutMs = 1_200): Promise<CdpTargetInfo[]> {
  const base = cdpHttpBase(endpoint);
  if (!base) return [];
  try {
    const response = await fetch(`${base}/json/list`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) return [];
    const list = (await response.json()) as CdpTargetInfo[];
    return Array.isArray(list) ? list.filter((item) => item.type === 'page') : [];
  } catch {
    return [];
  }
}

async function activateCdpTarget(endpoint: string, targetId: string): Promise<boolean> {
  const base = cdpHttpBase(endpoint);
  if (!base || !targetId) return false;
  try {
    const response = await fetch(`${base}/json/activate/${encodeURIComponent(targetId)}`, {
      signal: AbortSignal.timeout(1_200),
    });
    return response.ok;
  } catch {
    return false;
  }
}

async function closeCdpTarget(endpoint: string, targetId: string): Promise<boolean> {
  const base = cdpHttpBase(endpoint);
  if (!base || !targetId) return false;
  try {
    const response = await fetch(`${base}/json/close/${encodeURIComponent(targetId)}`, {
      signal: AbortSignal.timeout(1_500),
    });
    return response.ok;
  } catch {
    return false;
  }
}

async function createCdpTarget(endpoint: string, url: string): Promise<CdpTargetInfo | null> {
  const base = cdpHttpBase(endpoint);
  if (!base) return null;
  const reqUrl = `${base}/json/new?${encodeURIComponent(url || 'about:blank')}`;
  for (const method of ['PUT', 'GET'] as const) {
    try {
      const response = await fetch(reqUrl, { method, signal: AbortSignal.timeout(2_500) });
      if (!response.ok) continue;
      const info = (await response.json()) as CdpTargetInfo;
      if (info && typeof info.id === 'string' && info.id.length > 0) {
        return info;
      }
    } catch {
      // Try fallback method.
    }
  }
  return null;
}

async function openCdpTab(endpoint: string, url?: string): Promise<boolean> {
  const base = cdpHttpBase(endpoint);
  if (!base) return false;
  const targetUrl = url?.trim() || 'about:blank';
  const reqUrl = `${base}/json/new?${encodeURIComponent(targetUrl)}`;
  for (const method of ['PUT', 'GET'] as const) {
    try {
      const response = await fetch(reqUrl, { method, signal: AbortSignal.timeout(1_500) });
      if (response.ok) return true;
    } catch {
      // Try fallback method.
    }
  }
  return false;
}

async function isPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.once('listening', () => {
      server.close(() => resolve(true));
    });
    server.listen(port, '127.0.0.1');
  });
}

async function findFreeLoopbackPort(start = 19_222, end = 19_260): Promise<number> {
  for (let port = start; port <= end; port += 1) {
    if (await isPortFree(port)) return port;
  }
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 19_222;
      server.close(() => resolve(port));
    });
  });
}

function extractMacAppName(executablePath?: string): string | undefined {
  if (!executablePath) return undefined;
  const match = executablePath.match(/([^/\\]+)\.app(?:[\\/]|$)/i);
  const candidate = match?.[1]?.trim();
  return candidate && /^[\w .+-]+$/.test(candidate) ? candidate : undefined;
}

function tryFocusProcessWindow(target?: {
  pid?: number;
  executablePath?: string;
  fallbackAppName?: string;
}): void {
  if (!target) return;
  const { pid, executablePath, fallbackAppName } = target;
  if (process.platform === 'win32') {
    if (!pid) return;
    const psScript =
      `$wshell = New-Object -ComObject WScript.Shell; ` +
      `[void]$wshell.AppActivate(${pid})`;
    void execFilePlatform('powershell', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
      timeout: 1_800,
      windowsHide: true,
    }).catch(() => undefined);
    return;
  }
  if (process.platform !== 'darwin') return;

  const fallbackOpenApp = () => {
    const appName =
      extractMacAppName(executablePath) ??
      (fallbackAppName && /^[\w .+-]+$/.test(fallbackAppName) ? fallbackAppName : undefined);
    if (!appName) return;
    void execFilePlatform('open', ['-a', appName], {
      timeout: 1_800,
    }).catch(() => undefined);
  };

  if (typeof pid === 'number' && Number.isFinite(pid) && pid > 0) {
    const script = `tell application "System Events" to set frontmost of (first process whose unix id is ${Math.floor(pid)}) to true`;
    void execFilePlatform('osascript', ['-e', script], {
      timeout: 1_800,
    }).catch(() => {
      fallbackOpenApp();
    });
    return;
  }
  fallbackOpenApp();
}

export class BrowserBroker {
  private readonly sessions = new Map<string, Session>();
  private readonly sessionEpoch = new Map<string, number>();
  private readonly snapshotCache = new Map<string, { text: string; at: number }>();
  private readonly sessionApprovedHosts = new Map<string, Set<string>>();
  private readonly locks = new Map<string, Promise<void>>();
  private readonly observerLeases = new Set<string>();
  private managedRuntime?: ManagedRuntimeState;
  private managedLastUsedAt = 0;
  private managedLaunchPromise?: Promise<ManagedRuntimeState | null>;

  private static readonly MANAGED_BROWSER_IDLE_MS = 15 * 60_000;

  private terminateManagedRuntime(): void {
    const runtime = this.managedRuntime;
    this.managedRuntime = undefined;
    this.managedLastUsedAt = 0;
    if (runtime?.ownedByProcess && runtime.pid) {
      try {
        process.kill(runtime.pid);
      } catch {
        // Already exited.
      }
      try {
        fs.rmSync(this.install.managedRuntimeFile(), { force: true });
      } catch {
        // Ignore stale runtime marker cleanup errors.
      }
    }
  }
  private visibleTask?: string;
  private taskWorkspace?: (taskId: string) => string | undefined;
  private registerArtifact?: BrowserArtifactRegistration;
  private readonly cleanupTimer: ReturnType<typeof setInterval>;

  constructor(private readonly install: BrowserInstallService, private readonly artifactsRoot?: string) {
    this.cleanupTimer = setInterval(() => {
      void this.cleanupIdleSessions();
    }, 10 * 60_000);
    this.cleanupTimer.unref?.();
  }

  status = (): BrowserStatus => {
    const base = this.install.status();
    return {
      ...base,
      managedRunning: Boolean(this.managedRuntime),
      ...(this.managedRuntime ? { cdpPort: this.managedRuntime.port } : {}),
    };
  };

  settings = (): BrowserSettings => this.install.settings();

  setSettings = (patch: Partial<BrowserSettings>): BrowserSettings => {
    const prev = this.install.settings();
    const next = this.install.setSettings(patch);
    const connectionChanged =
      prev.mode !== next.mode ||
      prev.attachMethod !== next.attachMethod ||
      prev.cdpEndpoint !== next.cdpEndpoint ||
      prev.executablePath !== next.executablePath ||
      prev.headed !== next.headed ||
      prev.pinTab !== next.pinTab;

    if (connectionChanged) {
      this.snapshotCache.clear();
      this.sessions.clear();
      this.sessionEpoch.clear();
      const binary = this.install.binaryPath();
      if (binary) {
        void execFilePlatform(binary, ['close', '--all'], { timeout: 5_000, windowsHide: true }).catch(() => undefined);
      }
      if (prev.headed !== next.headed || prev.executablePath !== next.executablePath || prev.mode !== next.mode) {
        if (this.managedRuntime?.ownedByProcess && this.managedRuntime.pid) {
          try {
            process.kill(this.managedRuntime.pid);
          } catch {
            // Process already exited.
          }
        }
        this.managedRuntime = undefined;
        try {
          fs.rmSync(this.install.managedRuntimeFile(), { force: true });
        } catch {
          // Ignore file removal errors.
        }
      }
    }
    return next;
  };

  setTaskWorkspaceResolver = (resolver: (taskId: string) => string | undefined): void => {
    this.taskWorkspace = resolver;
  };

  setArtifactRegistrar = (registrar: BrowserArtifactRegistration): void => {
    this.registerArtifact = registrar;
  };

  installBrowser = (onProgress?: (progress: BrowserInstallProgress) => void): Promise<BrowserStatus> =>
    this.install.install(onProgress);

  uninstallBrowser = async (deleteProfile = false, deleteBrowserCache = false): Promise<BrowserStatus> => {
    for (const session of [...this.sessions.values()]) {
      await this.run(session, ['close']).catch(() => undefined);
      this.sessions.delete(session.id);
    }
    this.snapshotCache.clear();
    this.sessionEpoch.clear();
    this.sessionApprovedHosts.clear();
    if (this.managedRuntime?.ownedByProcess && this.managedRuntime.pid) {
      try {
        process.kill(this.managedRuntime.pid);
      } catch {
        // Already exited.
      }
    }
    this.managedRuntime = undefined;
    this.visibleTask = undefined;
    return this.install.uninstall(deleteProfile, deleteBrowserCache);
  };

  doctor = (): BrowserStatus => {
    this.install.refresh();
    return this.status();
  };

  /** Resolves the active local Chrome DevTools HTTP endpoint (`http://127.0.0.1:<port>`). */
  async getCdpBaseUrl(options: { launchManagedIfStopped?: boolean } = {}): Promise<string | null> {
    const current = this.settings();
    if (!current.enabled) return null;
    if (current.mode === 'managed') {
      let port = await this.existingManagedPort();
      if (!port && options.launchManagedIfStopped) {
        const launched = await this.ensureManagedBrowser();
        port = launched?.port;
      }
      return port ? `http://127.0.0.1:${port}` : null;
    }
    if (current.mode === 'attach') {
      if (current.attachMethod === 'cdp') {
        return cdpHttpBase(current.cdpEndpoint);
      }
      const diag = await this.testConnection();
      if (diag.ok && diag.cdpUrl) {
        const wsMatch = diag.cdpUrl.match(/^ws:\/\/([^/]+)/i);
        if (wsMatch?.[1]) return `http://${wsMatch[1]}`;
        return cdpHttpBase(diag.cdpUrl);
      }
    }
    return null;
  }

  /** Lists live CDP page targets with their direct page-level WebSocket debugger URLs. */
  async listCdpPageTargets(options: { launchManagedIfStopped?: boolean } = {}): Promise<BrowserCdpPageTarget[]> {
    const base = await this.getCdpBaseUrl(options);
    if (!base) return [];
    const targets = await probeCdpTargets(base, 2_000);
    return targets
      .filter((t): t is CdpTargetInfo & { webSocketDebuggerUrl: string } =>
        Boolean(t.id && typeof t.webSocketDebuggerUrl === 'string' && /^wss?:\/\//i.test(t.webSocketDebuggerUrl)),
      )
      .map((t) => ({
        id: t.id,
        title: t.title ?? '',
        url: t.url ?? 'about:blank',
        webSocketDebuggerUrl: t.webSocketDebuggerUrl,
      }));
  }

  /** Activates a specific CDP tab by targetId. */
  async activateCdpPageTarget(targetId: string): Promise<boolean> {
    const base = await this.getCdpBaseUrl();
    if (!base) return false;
    return activateCdpTarget(base, targetId);
  }

  /** Prevents idle reclamation of managed Chrome while an active real-time page observer is running. */
  acquireObserverLease(leaseId: string): void {
    this.observerLeases.add(leaseId);
    this.managedLastUsedAt = Date.now();
  }

  releaseObserverLease(leaseId: string): void {
    this.observerLeases.delete(leaseId);
    this.managedLastUsedAt = Date.now();
  }

  /** Opens a dedicated CDP page target without acquiring the worker `agent-browser` lock. */
  async openCdpPageTarget(
    url: string,
    options: { launchManagedIfStopped?: boolean } = {},
  ): Promise<BrowserCdpPageTarget | null> {
    const current = this.settings();
    if (!current.enabled || isUrlBlocked(current, url)) return null;
    const base = await this.getCdpBaseUrl(options);
    if (!base) return null;
    const created = await createCdpTarget(base, url);
    if (!created?.id) return null;
    if (
      typeof created.webSocketDebuggerUrl === 'string' &&
      /^wss?:\/\//i.test(created.webSocketDebuggerUrl)
    ) {
      return {
        id: created.id,
        title: created.title ?? '',
        url: created.url ?? url,
        webSocketDebuggerUrl: created.webSocketDebuggerUrl,
      };
    }
    const list = await this.listCdpPageTargets({ launchManagedIfStopped: false });
    return list.find((item) => item.id === created.id) ?? null;
  }

  /** Closes an observer CDP tab on stop or teardown. */
  async closeCdpPageTarget(targetId: string): Promise<boolean> {
    const base = await this.getCdpBaseUrl();
    if (!base) return false;
    return closeCdpTarget(base, targetId);
  }

  /** Activates a dedicated CDP observer tab and focuses the hosting browser window for user handoff. */
  async focusCdpPageTarget(targetId: string): Promise<boolean> {
    const current = this.settings();
    const base = await this.getCdpBaseUrl();
    if (!base) return false;
    const activated = await activateCdpTarget(base, targetId);
    if (current.mode === 'managed' && this.managedRuntime) {
      tryFocusProcessWindow({
        pid: this.managedRuntime.pid,
        executablePath: this.managedRuntime.executablePath,
        fallbackAppName: 'Google Chrome',
      });
    } else if (current.mode === 'attach' && process.platform === 'darwin') {
      tryFocusProcessWindow({
        executablePath: this.install.resolvedBrowser()?.executablePath,
        fallbackAppName: 'Google Chrome',
      });
    }
    return activated;
  }

  isUrlAllowed(url: string): boolean {
    return browserDomainAllowed(this.settings(), url);
  }

  isUrlAllowedForSession(input: BrowserSessionInput, url: string): boolean {
    const settings = this.settings();
    let hostname: string;
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
      hostname = parsed.hostname.toLowerCase();
    } catch {
      return false;
    }
    if (settings.blockedDomains.some((rule) => matchesDomain(hostname, rule))) {
      return false;
    }
    if (browserDomainAllowed(settings, url)) {
      return true;
    }
    const approved = this.sessionApprovedHosts.get(this.stableSessionKey(input));
    if (!approved || approved.size === 0) return false;
    for (const rule of approved) {
      if (matchesDomain(hostname, rule)) return true;
    }
    return false;
  }

  private stableSessionKey(input: BrowserSessionInput): string {
    return `${input.userId ?? 'default'}:${input.threadId || input.taskId}`;
  }

  private recordApprovedUrl(input: BrowserSessionInput, url?: string): void {
    if (!url) return;
    const settings = this.settings();
    let hostname: string;
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return;
      hostname = parsed.hostname.toLowerCase();
    } catch {
      return;
    }
    if (settings.blockedDomains.some((rule) => matchesDomain(hostname, rule))) return;
    const key = this.stableSessionKey(input);
    let set = this.sessionApprovedHosts.get(key);
    if (!set) {
      set = new Set<string>();
      this.sessionApprovedHosts.set(key, set);
    }
    set.add(hostname);
    const siteDomain = extractSiteDomain(hostname);
    if (siteDomain && siteDomain.includes('.')) {
      set.add(`*.${siteDomain}`);
    }
  }

  sessionId(input: BrowserSessionInput): string {
    return this.session(input).id;
  }

  async open(input: BrowserSessionInput, url: string, options: { allowUnlisted?: boolean } = {}): Promise<BrowserResult> {
    if (!this.isUrlAllowedForSession(input, url) && !options.allowUnlisted) {
      return { ok: false, text: '该网址不在浏览器允许域名中' };
    }
    return this.withLock(this.sessionLockKey(input), async () => {
      const session = this.session(input);
      this.snapshotCache.delete(session.id);
      let result = await this.run(input, ['open', url]);
      if (!result.ok && isTabGoneError(result.text)) {
        const reopened = await this.run(input, ['tab', 'new', url]);
        result = reopened;
      }
      if (!result.ok && isStaleDaemonError(result.text)) {
        this.resetSessionDaemon(input);
        const retried = await this.run(input, ['open', url]);
        if (retried.ok) {
          result = retried;
        } else {
          return {
            ok: false,
            text: `浏览器连接超时或已断开（已自动重置会话重试仍失败）：${retried.text}`,
            details: retried.details,
          };
        }
      }
      if (result.ok) {
        const settings = this.settings();
        if (options.allowUnlisted || this.isUrlAllowedForSession(input, url)) {
          this.recordApprovedUrl(input, url);
        }
        const landedUrl = extractUrl(result.text);
        if (
          landedUrl &&
          !isUrlBlocked(settings, landedUrl) &&
          (options.allowUnlisted || this.isUrlAllowedForSession(input, landedUrl))
        ) {
          this.recordApprovedUrl(input, landedUrl);
        }
      }
      return result;
    });
  }

  /**
   * Executes one action (or `open`) together with `get url` and compact `snapshot -i -c`
   * in a single `agent-browser batch --bail --json` round-trip, cutting CLI spawns and LLM
   * turns in half while keeping `snapshotCache` warm for subsequent risk lookups.
   */
  async commandWithObserve(
    input: BrowserSessionInput,
    command: string,
    args: readonly string[] = [],
    options: { allowUnlisted?: boolean; delta?: boolean; interactiveOnly?: boolean } = {},
  ): Promise<BrowserResult> {
    const isOpen = command === 'open' && typeof args[0] === 'string';
    if (isOpen && !this.isUrlAllowedForSession(input, args[0]!) && !options.allowUnlisted) {
      return { ok: false, text: '该网址不在浏览器允许域名中' };
    }
    const snapshotArgs = [
      'snapshot',
      ...(options.interactiveOnly === false ? [] : ['-i']),
      '-c',
      ...(options.delta ? ['--delta'] : []),
    ];
    const commands: string[][] = [[command, ...args], ['get', 'url'], snapshotArgs];
    return this.withLock(this.sessionLockKey(input), async () => {
      const session = this.session(input);
      let result = await this.run(input, ['batch', '--bail', '--json'], {
        stdin: JSON.stringify(commands),
        rawJson: true,
      });
      if (!result.ok && isTabGoneError(result.text)) {
        if (isOpen && args[0]) {
          result = await this.run(input, ['batch', '--bail', '--json'], {
            stdin: JSON.stringify([['tab', 'new', args[0]], ['get', 'url'], snapshotArgs]),
            rawJson: true,
          });
        } else {
          return {
            ok: false,
            text: `之前锁定的浏览器标签页已被关闭（tab_gone），请先调用 browser_open 重新打开目标网页。\n原始错误：${result.text}`,
            details: result.details,
          };
        }
      }
      if (!result.ok && isStaleDaemonError(result.text)) {
        this.resetSessionDaemon(input);
        if (isOpen) {
          const retried = await this.run(input, ['batch', '--bail', '--json'], {
            stdin: JSON.stringify(commands),
            rawJson: true,
          });
          if (retried.ok) {
            result = retried;
          } else {
            return {
              ok: false,
              text: `浏览器连接超时或已断开（已自动重置会话重试仍失败）：${retried.text}`,
              details: retried.details,
            };
          }
        } else {
          return {
            ok: false,
            text: `浏览器会话超时或连接中断，已自动重置会话。请调用 browser_open 重新打开页面继续。\n原始错误：${result.text}`,
            details: result.details,
          };
        }
      }
      if (!result.ok) {
        if (STRUCTURE_MUTATING_COMMANDS.has(command)) {
          this.snapshotCache.delete(session.id);
        }
        return result;
      }

      const rows = parseBatchJsonRows(result.text);
      if (rows && rows.length > 0 && !rows[0]!.ok) {
        if (STRUCTURE_MUTATING_COMMANDS.has(command)) {
          this.snapshotCache.delete(session.id);
        }
        return {
          ok: false,
          text: rows[0]!.error || rows[0]!.text || result.text,
          details: result.details,
        };
      }

      const actionText = rows?.[0]?.text ?? result.text;
      const urlRowText = rows?.[1]?.ok ? rows[1]!.text : '';
      const rawSnapText = rows?.[2]?.ok ? rows[2]!.text : '';
      const settings = this.settings();
      const snapRowText = rawSnapText ? truncateBrowserOutput(rawSnapText, settings.maxOutputBytes) : '';
      const currentUrl = extractUrl(urlRowText) ?? extractUrl(actionText) ?? (isOpen ? args[0] : undefined);
      if (options.allowUnlisted && isOpen && args[0]) {
        this.recordApprovedUrl(input, args[0]);
      }
      if (options.allowUnlisted && command === 'tab' && args[0] === 'new' && args[1]) {
        this.recordApprovedUrl(input, args[1]);
      }

      if (currentUrl && currentUrl !== 'about:blank') {
        const allowed = options.allowUnlisted || this.isUrlAllowedForSession(input, currentUrl);
        if (!allowed) {
          if (!isUrlBlocked(settings, currentUrl) && isLoginAuthUrl(currentUrl)) {
            if (snapRowText) {
              this.snapshotCache.set(session.id, { text: snapRowText, at: Date.now() });
            } else {
              this.snapshotCache.delete(session.id);
            }
            return {
              ok: true,
              text: actionText || currentUrl,
              details: {
                ...(result.details ?? {}),
                url: currentUrl,
                ...(snapRowText ? { snapshotText: snapRowText } : {}),
                authRedirectUrl: currentUrl,
              },
            };
          }
          this.snapshotCache.delete(session.id);
          await this.run(input, ['back']).catch(() => undefined);
          return {
            ok: false,
            text: `浏览器阻止了未允许的页面跳转：${currentUrl}`,
            details: result.details,
          };
        }
        if (isOpen && !isUrlBlocked(settings, currentUrl)) {
          this.recordApprovedUrl(input, currentUrl);
        }
      }

      if (snapRowText && !options.delta) {
        this.snapshotCache.set(session.id, { text: snapRowText, at: Date.now() });
      } else if (STRUCTURE_MUTATING_COMMANDS.has(command)) {
        this.snapshotCache.delete(session.id);
      }

      const authRedirectUrl =
        currentUrl && !isUrlBlocked(settings, currentUrl) && isLoginAuthUrl(currentUrl)
          ? currentUrl
          : undefined;
      const parts = [
        actionText && actionText !== currentUrl ? actionText : '',
        currentUrl ? `当前页面 URL：${currentUrl}` : '',
        snapRowText ? `当前页面交互快照：\n${snapRowText}` : '',
      ].filter(Boolean);

      return {
        ok: true,
        text: parts.join('\n\n') || result.text,
        details: {
          ...(result.details ?? {}),
          ...(currentUrl ? { url: currentUrl } : {}),
          ...(snapRowText ? { snapshotText: snapRowText } : {}),
          ...(authRedirectUrl ? { authRedirectUrl } : {}),
        },
      };
    });
  }

  async command(
    input: BrowserSessionInput,
    command: string,
    args: readonly string[] = [],
    options: { allowUnlisted?: boolean } = {},
  ): Promise<BrowserResult> {
    return this.withLock(this.sessionLockKey(input), async () => {
      const session = this.session(input);
      const result = await this.run(input, [command, ...args]);
      if (STRUCTURE_MUTATING_COMMANDS.has(command)) {
        this.snapshotCache.delete(session.id);
      }
      if (result.ok && command === 'snapshot' && args.includes('-i') && !args.includes('--delta')) {
        this.snapshotCache.set(session.id, { text: result.text, at: Date.now() });
      }
      if (!result.ok) {
        if (isTabGoneError(result.text)) {
          return {
            ok: false,
            text: `之前锁定的浏览器标签页已被关闭（tab_gone），请先调用 browser_open 重新打开目标网页。\n原始错误：${result.text}`,
            details: result.details,
          };
        }
        if (command !== 'close' && isStaleDaemonError(result.text)) {
          this.resetSessionDaemon(input);
          return {
            ok: false,
            text: `浏览器会话超时或连接中断，已自动重置会话。请调用 browser_open 重新打开页面继续。\n原始错误：${result.text}`,
            details: result.details,
          };
        }
        return result;
      }
      if (options.allowUnlisted && command === 'tab' && args[0] === 'new' && args[1]) {
        this.recordApprovedUrl(input, args[1]);
      }
      if (!NAVIGATION_COMMANDS.has(command)) return result;

      const urlResult = await this.run(input, ['get', 'url']);
      const currentUrl = extractUrl(urlResult.text);
      const settings = this.settings();
      if (
        options.allowUnlisted ||
        !currentUrl ||
        currentUrl === 'about:blank' ||
        this.isUrlAllowedForSession(input, currentUrl)
      ) {
        if (currentUrl && !isUrlBlocked(settings, currentUrl) && isLoginAuthUrl(currentUrl)) {
          return {
            ...result,
            details: { ...(result.details ?? {}), url: currentUrl, authRedirectUrl: currentUrl },
          };
        }
        return currentUrl ? { ...result, details: { ...(result.details ?? {}), url: currentUrl } } : result;
      }
      if (!isUrlBlocked(settings, currentUrl) && isLoginAuthUrl(currentUrl)) {
        return {
          ok: true,
          text: result.text,
          details: { ...(result.details ?? {}), url: currentUrl, authRedirectUrl: currentUrl },
        };
      }
      this.snapshotCache.delete(session.id);
      await this.run(input, ['back']).catch(() => undefined);
      return {
        ok: false,
        text: `浏览器阻止了未允许的页面跳转：${currentUrl}`,
        details: result.details,
      };
    });
  }

  async batch(
    input: BrowserSessionInput,
    commands: readonly string[][],
    options: { allowUnlisted?: boolean; bail?: boolean; observeAfter?: boolean } = {},
  ): Promise<BrowserResult> {
    return this.withLock(this.sessionLockKey(input), async () => {
      const session = this.session(input);
      const observeAfter = options.observeAfter === true;
      const effectiveCommands: string[][] = [
        ...commands.map((step) => [...step]),
        ['get', 'url'],
        ...(observeAfter ? [['snapshot', '-i', '-c']] : []),
      ];
      const flags = ['batch', ...(options.bail !== false ? ['--bail'] : []), '--json'];
      let result = await this.run(input, flags, { stdin: JSON.stringify(effectiveCommands), rawJson: true });
      if (!result.ok && isTabGoneError(result.text)) {
        if (commands[0]?.[0] === 'open' && commands[0]?.[1]) {
          const recoveredCommands: string[][] = [
            ['tab', 'new', commands[0][1]],
            ...effectiveCommands.slice(1),
          ];
          result = await this.run(input, flags, { stdin: JSON.stringify(recoveredCommands), rawJson: true });
        } else {
          return {
            ok: false,
            text: `之前锁定的浏览器标签页已被关闭（tab_gone），请先调用 browser_open 重新打开目标网页。\n原始错误：${result.text}`,
            details: result.details,
          };
        }
      }
      if (!result.ok && isStaleDaemonError(result.text)) {
        this.resetSessionDaemon(input);
        return {
          ok: false,
          text: `浏览器批量操作超时或连接中断，已自动重置会话。请调用 browser_open 重新打开页面继续。\n原始错误：${result.text}`,
          details: result.details,
        };
      }
      if (!result.ok) {
        this.snapshotCache.delete(session.id);
        return result;
      }

      if (options.allowUnlisted) {
        for (const step of commands) {
          if (step[0] === 'open' && step[1]) {
            this.recordApprovedUrl(input, step[1]);
          }
        }
      }

      const rows = parseBatchJsonRows(result.text);
      const urlRowIndex = commands.length;
      const snapRowIndex = observeAfter ? commands.length + 1 : -1;
      const failedActionRow = rows?.slice(0, commands.length).find((row) => !row.ok);
      if (failedActionRow) {
        this.snapshotCache.delete(session.id);
        return {
          ok: false,
          text: failedActionRow.error || failedActionRow.text || result.text,
          details: result.details,
        };
      }

      let currentUrl = rows?.[urlRowIndex]?.ok ? extractUrl(rows[urlRowIndex]!.text) : undefined;
      if (!currentUrl && !rows) {
        const urlResult = await this.run(input, ['get', 'url']);
        currentUrl = extractUrl(urlResult.text);
      }
      const settings = this.settings();
      const rawSnapText = snapRowIndex >= 0 && rows?.[snapRowIndex]?.ok ? rows[snapRowIndex]!.text : undefined;
      const snapshotText = rawSnapText ? truncateBrowserOutput(rawSnapText, settings.maxOutputBytes) : undefined;
      const displayText = truncateBrowserOutput(result.text, settings.maxOutputBytes);
      if (
        options.allowUnlisted ||
        !currentUrl ||
        currentUrl === 'about:blank' ||
        this.isUrlAllowedForSession(input, currentUrl)
      ) {
        if (snapshotText) {
          this.snapshotCache.set(session.id, { text: snapshotText, at: Date.now() });
        } else {
          this.snapshotCache.delete(session.id);
        }
        const authRedirectUrl =
          currentUrl && !isUrlBlocked(settings, currentUrl) && isLoginAuthUrl(currentUrl)
            ? currentUrl
            : undefined;
        return {
          ...result,
          text: displayText,
          details: {
            ...(result.details ?? {}),
            ...(currentUrl ? { url: currentUrl } : {}),
            ...(snapshotText ? { snapshotText } : {}),
            ...(authRedirectUrl ? { authRedirectUrl } : {}),
          },
        };
      }
      if (!isUrlBlocked(settings, currentUrl) && isLoginAuthUrl(currentUrl)) {
        if (snapshotText) {
          this.snapshotCache.set(session.id, { text: snapshotText, at: Date.now() });
        } else {
          this.snapshotCache.delete(session.id);
        }
        return {
          ok: true,
          text: displayText,
          details: {
            ...(result.details ?? {}),
            url: currentUrl,
            ...(snapshotText ? { snapshotText } : {}),
            authRedirectUrl: currentUrl,
          },
        };
      }
      this.snapshotCache.delete(session.id);
      await this.run(input, ['back']).catch(() => undefined);
      return {
        ok: false,
        text: `浏览器批量操作触发了未允许的页面跳转：${currentUrl}`,
        details: result.details,
      };
    });
  }

  private async lookupSnapshotElement(
    input: BrowserSessionInput,
    ref: string,
  ): Promise<{ snapshotText?: string; line?: string }> {
    const session = this.session(input);
    const cached = this.snapshotCache.get(session.id);
    let snapshotText: string | undefined;
    if (cached && Date.now() - cached.at <= SNAPSHOT_CACHE_TTL_MS) {
      snapshotText = cached.text;
    } else {
      const snapshot = await this.command(input, 'snapshot', ['-i']);
      if (snapshot.ok) snapshotText = snapshot.text;
    }
    if (!snapshotText) return {};
    const normalizedRef = /^e\d+$/i.test(ref.trim()) ? `@${ref.trim()}` : ref.trim();
    const line = snapshotText
      .split(/\r?\n/)
      .find((candidate) => extractSnapshotRef(candidate) === normalizedRef || candidate.includes(normalizedRef));
    return { snapshotText, line };
  }

  async clickRisk(input: BrowserSessionInput, ref: string): Promise<{ consequential: boolean; preview?: string }> {
    const { line } = await this.lookupSnapshotElement(input, ref);
    return {
      consequential: Boolean(line && isBrowserActionRisky(line)),
      ...(line ? { preview: line.trim().slice(0, 240) } : {}),
    };
  }

  async inputFieldRisk(input: BrowserSessionInput, ref: string): Promise<{ sensitive: boolean; preview?: string }> {
    const { snapshotText, line } = await this.lookupSnapshotElement(input, ref);
    if (!line) return { sensitive: false };
    const gate = snapshotText ? detectLoginGate({ snapshotText }) : undefined;
    const sensitive =
      isSensitiveInputPreview(line) ||
      Boolean(gate?.detected && INTERACTIVE_INPUT_ROLE_RE.test(line) && CREDENTIAL_INPUT_RE.test(line));
    return {
      sensitive,
      preview: line.trim().slice(0, 240),
    };
  }

  async screenshot(
    input: BrowserSessionInput,
    options: { annotate?: boolean; fullPage?: boolean; selector?: string } = {},
  ): Promise<BrowserArtifact> {
    const taskDir = this.taskDirectory(input);
    fs.mkdirSync(taskDir, { recursive: true });
    const target = path.join(taskDir, 'browser', `screenshot-${Date.now()}-${crypto.randomBytes(2).toString('hex')}.png`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const selector = options.selector?.trim();
    const args = [
      ...(options.annotate ? ['--annotate'] : []),
      ...(options.fullPage && !selector ? ['--full'] : []),
      ...(selector ? [selector] : []),
      target,
    ];
    const result = await this.command(input, 'screenshot', args);
    const relPath = path.relative(taskDir, target).replace(/\\/g, '/');
    if (result.ok) {
      try {
        this.registerArtifact?.(input.taskId, target);
      } catch (error) {
        return {
          ok: false,
          text: error instanceof Error ? error.message : '浏览器截图产物登记失败',
        };
      }
    }
    return { ok: result.ok, text: result.text, ...(result.ok ? { path: target, relPath } : {}) };
  }

  async download(input: BrowserSessionInput, selector: string, filename?: string): Promise<BrowserArtifact> {
    const taskDir = this.taskDirectory(input);
    fs.mkdirSync(taskDir, { recursive: true });
    const safeName =
      path.basename(filename || `download-${Date.now()}`).replace(/[^\w.-]+/g, '_') || `download-${Date.now()}`;
    const target = path.join(taskDir, 'browser', safeName);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const result = await this.command(input, 'download', [selector, target]);
    if (result.ok) this.registerArtifact?.(input.taskId, target);
    return { ok: result.ok, text: result.text, ...(result.ok ? { path: target } : {}) };
  }

  async upload(input: BrowserSessionInput, selector: string, absolutePath: string): Promise<BrowserResult> {
    return this.withLock(this.sessionLockKey(input), async () => this.run(input, ['upload', selector, absolutePath]));
  }

  async openWindow(url?: string): Promise<{ ok: boolean; error?: string }> {
    const current = this.settings();
    if (!current.enabled) {
      return { ok: false, error: '请先在设置中启用 Personal Agent 浏览器。' };
    }
    if (current.mode === 'attach') {
      const diag = await this.testConnection();
      if (!diag.ok) return { ok: false, error: diag.message };
      const cdpBase = current.attachMethod === 'cdp' ? current.cdpEndpoint : diag.cdpUrl;
      if (cdpBase && url) {
        await openCdpTab(cdpBase, url);
      }
      if (process.platform === 'darwin') {
        tryFocusProcessWindow({
          executablePath: this.install.resolvedBrowser()?.executablePath,
          fallbackAppName: 'Google Chrome',
        });
      }
      return { ok: true };
    }

    const runtime = await this.ensureManagedBrowser({
      requireHeaded: true,
      ...(url ? { initialUrl: url } : {}),
    });
    if (!runtime) {
      return {
        ok: false,
        error: '未找到可用的本地 Chrome/Edge 浏览器，请在设置中选择浏览器可执行文件路径。',
      };
    }
    if (url) {
      const targets = await probeCdpTargets(String(runtime.port));
      const alreadyOpen = targets.find((t) => t.url === url);
      if (alreadyOpen) {
        await activateCdpTarget(String(runtime.port), alreadyOpen.id);
      } else {
        await openCdpTab(String(runtime.port), url);
      }
    } else {
      const targets = await probeCdpTargets(String(runtime.port));
      const first = targets[0];
      if (first) await activateCdpTarget(String(runtime.port), first.id);
    }
    tryFocusProcessWindow({
      pid: runtime.pid,
      executablePath: runtime.executablePath,
      fallbackAppName: 'Google Chrome',
    });
    return { ok: true };
  }

  async show(taskId: string): Promise<void> {
    this.visibleTask = taskId;
    const current = this.settings();
    const session = [...this.sessions.values()].find((item) => item.taskId === taskId || item.threadId === taskId);

    if (current.mode === 'managed') {
      const runtime = await this.ensureManagedBrowser({ requireHeaded: true });
      if (runtime) {
        if (session) {
          const urlRes = await this.run(session, ['get', 'url']).catch(() => undefined);
          const url = urlRes?.ok ? extractUrl(urlRes.text) : undefined;
          const targets = await probeCdpTargets(String(runtime.port));
          const matched = (url ? targets.find((t) => t.url === url) : undefined) ?? targets[0];
          if (matched) {
            await activateCdpTarget(String(runtime.port), matched.id);
          }
        }
        tryFocusProcessWindow({
          pid: runtime.pid,
          executablePath: runtime.executablePath,
          fallbackAppName: 'Google Chrome',
        });
      }
      return;
    }

    if (current.mode === 'attach') {
      if (session && current.attachMethod === 'cdp') {
        const urlRes = await this.run(session, ['get', 'url']).catch(() => undefined);
        const url = urlRes?.ok ? extractUrl(urlRes.text) : undefined;
        const targets = await probeCdpTargets(current.cdpEndpoint);
        const matched = url ? targets.find((t) => t.url === url) : targets[0];
        if (matched) {
          await activateCdpTarget(current.cdpEndpoint, matched.id);
        }
      }
      if (process.platform === 'darwin') {
        tryFocusProcessWindow({
          executablePath: this.install.resolvedBrowser()?.executablePath,
          fallbackAppName: 'Google Chrome',
        });
      }
    }
  }

  async hide(taskId?: string): Promise<void> {
    if (!taskId || this.visibleTask === taskId) {
      this.visibleTask = undefined;
    }
  }

  async capturePreview(taskId: string, selector?: string): Promise<BrowserPreviewResult> {
    const session = [...this.sessions.values()].find((item) => item.taskId === taskId || item.threadId === taskId);
    const input: BrowserSessionInput = session
      ? {
          taskId,
          ...(session.threadId ? { threadId: session.threadId } : {}),
          workerId: session.workerId,
          ...(session.userId ? { userId: session.userId } : {}),
        }
      : { taskId, workerId: 'preview' };

    const trimmedSelector = selector?.trim();
    let shot = await this.screenshot(input, trimmedSelector ? { selector: trimmedSelector } : {});
    if (!shot.ok && trimmedSelector) {
      shot = await this.screenshot(input);
    }
    if (!shot.ok || !shot.relPath) {
      return { ok: false, error: shot.text || '无法截取当前浏览器画面' };
    }

    const urlRes = await this.command(input, 'get', ['url']).catch(() => undefined);
    const url = urlRes?.ok ? extractUrl(urlRes.text) : undefined;
    return {
      ok: true,
      taskId,
      relPath: shot.relPath,
      ...(url ? { url } : {}),
    };
  }

  private async waitForQrReady(input: BrowserSessionInput): Promise<void> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const checkRes = await this.withLock(this.sessionLockKey(input), () =>
        this.run(input, ['eval', '--stdin'], { stdin: CHECK_QR_READY_SCRIPT }),
      ).catch(() => ({ ok: false, text: '' }));
      const checkParsed = checkRes.ok
        ? parseEvalJson<{ qrVisible?: boolean; hasCrossOriginLoginIframe?: boolean; loading?: boolean }>(checkRes.text)
        : null;
      if (
        !checkParsed ||
        typeof checkParsed.qrVisible !== 'boolean' ||
        checkParsed.qrVisible ||
        checkParsed.hasCrossOriginLoginIframe
      ) {
        return;
      }
      await this.command(input, 'wait', ['700']).catch(() => undefined);
    }
  }

  async trySwitchToQrLogin(input: BrowserSessionInput): Promise<QrLoginSwitchResult> {
    const session = this.session(input);
    const cached = this.snapshotCache.get(session.id);
    let snapshotText: string | undefined;
    if (cached && Date.now() - cached.at <= SNAPSHOT_CACHE_TTL_MS) {
      snapshotText = cached.text;
    } else {
      const snapRes = await this.command(input, 'snapshot', ['-i']).catch(() => undefined);
      if (snapRes?.ok) snapshotText = snapRes.text;
    }

    if (snapshotText) {
      const candidate = findQrLoginSwitchRef(snapshotText);
      if (candidate) {
        const clicked = await this.command(input, 'click', [candidate.ref]).catch(() => ({ ok: false, text: '' }));
        if (clicked.ok) {
          await this.command(input, 'wait', ['900']).catch(() => undefined);
          await this.waitForQrReady(input);
          return { switched: true, method: 'snapshot', label: candidate.label };
        }
      }
      if (hasRenderedQrHint(snapshotText)) {
        return { switched: false, passwordOnly: false, qrVisible: true };
      }
    }

    const evalRes = await this.withLock(this.sessionLockKey(input), () =>
      this.run(input, ['eval', '--stdin'], { stdin: TRY_SWITCH_QR_LOGIN_SCRIPT }),
    ).catch(() => ({ ok: false, text: '' }));

    const parsed = evalRes.ok
      ? parseEvalJson<{
          clicked?: boolean;
          label?: string;
          hasCredentialInput?: boolean;
          qrVisible?: boolean;
          hasCrossOriginLoginIframe?: boolean;
        }>(evalRes.text)
      : null;

    const hasCrossOriginLoginIframe = Boolean(parsed?.hasCrossOriginLoginIframe);

    if (parsed?.clicked) {
      this.snapshotCache.delete(session.id);
      await this.command(input, 'wait', ['900']).catch(() => undefined);
      await this.waitForQrReady(input);
      return {
        switched: true,
        method: 'dom',
        ...(parsed.label ? { label: parsed.label } : {}),
        ...(hasCrossOriginLoginIframe ? { hasCrossOriginLoginIframe: true } : {}),
      };
    }

    if (hasCrossOriginLoginIframe && !parsed?.hasCredentialInput) {
      return {
        switched: false,
        passwordOnly: false,
        hasCrossOriginLoginIframe: true,
      };
    }

    const passwordOnly = Boolean(
      (parsed?.hasCredentialInput && !parsed?.qrVisible) ||
        (snapshotText && hasCredentialLoginInput(snapshotText) && !hasRenderedQrHint(snapshotText)),
    );
    return {
      switched: false,
      passwordOnly,
      ...(parsed?.qrVisible ? { qrVisible: true } : {}),
      ...(hasCrossOriginLoginIframe ? { hasCrossOriginLoginIframe: true } : {}),
    };
  }

  async testConnection(): Promise<BrowserConnectionTestResult> {
    const current = this.settings();
    if (current.mode === 'managed') {
      const browser = this.install.resolvedBrowser();
      const runningPort = await this.existingManagedPort();
      if (!browser) {
        return {
          ok: Boolean(this.install.binaryPath()),
          mode: 'managed',
          browserName: 'Chrome for Testing',
          message: this.install.binaryPath()
            ? '未探测到系统 Chrome/Edge，将回退使用内置 Chrome for Testing。'
            : '未检测到本地浏览器且尚未安装运行时。',
        };
      }
      const version = runningPort ? await probeCdpVersion(String(runningPort)) : null;
      const tabs = runningPort ? await probeCdpTargets(String(runningPort)) : [];
      return {
        ok: true,
        mode: 'managed',
        browserName: browser.name,
        ...(runningPort ? { cdpUrl: `http://127.0.0.1:${runningPort}`, tabCount: tabs.length } : {}),
        message: version
          ? `已连接 ${browser.name}（${version.Browser ?? '运行中'}，${tabs.length} 个标签页）。`
          : `已就绪：将使用本机正版 ${browser.name}（独立持久化档案，首次打开时自动启动）。`,
      };
    }

    if (current.mode === 'attach') {
      const binary = this.install.binaryPath();
      if (!binary) {
        return {
          ok: false,
          mode: 'attach',
          message: '请先安装浏览器运行时（agent-browser CLI）。',
        };
      }
      if (current.attachMethod === 'auto-connect') {
        const res = await execFilePlatform(binary, ['--auto-connect', 'get', 'cdp-url'], {
          timeout: 6_000,
          windowsHide: true,
        }).catch((err: unknown) => ({ stdout: '', stderr: err instanceof Error ? err.message : String(err), error: true }));
        const out = `${res.stdout ?? ''} ${res.stderr ?? ''}`.trim();
        const wsMatch = out.match(/ws:\/\/[^\s"']+/i);
        if (!('error' in res) && wsMatch) {
          return {
            ok: true,
            mode: 'attach',
            browserName: '日常 Chrome',
            cdpUrl: wsMatch[0],
            message: `已发现正在运行的日常 Chrome（Auto-Connect 就绪）。`,
          };
        }
        return {
          ok: false,
          mode: 'attach',
          browserName: '日常 Chrome',
          message:
            '未检测到开启远程调试的 Chrome。请在日常 Chrome 地址栏打开 chrome://inspect/#remote-debugging 并开启远程调试，或在设置中改用 CDP 端口模式。',
        };
      }

      const info = await probeCdpVersion(current.cdpEndpoint);
      if (!info) {
        return {
          ok: false,
          mode: 'attach',
          browserName: '日常 Chrome',
          message: `无法连接 CDP 端点（${current.cdpEndpoint}）。请确认 Chrome 已带 --remote-debugging-port=${current.cdpEndpoint} 启动。`,
        };
      }
      const tabs = await probeCdpTargets(current.cdpEndpoint);
      return {
        ok: true,
        mode: 'attach',
        browserName: info.Browser ?? 'Chrome',
        ...(info.webSocketDebuggerUrl ? { cdpUrl: info.webSocketDebuggerUrl } : {}),
        tabCount: tabs.length,
        message: `连接成功：${info.Browser ?? 'Chrome'}，当前共有 ${tabs.length} 个打开的标签页。`,
      };
    }

    return {
      ok: Boolean(this.install.binaryPath()),
      mode: 'headless',
      browserName: this.install.activeBrowserName(),
      message: this.install.binaryPath() ? '后台静默模式已就绪。' : '请先安装浏览器运行时。',
    };
  }

  async resetProfile(userId: string): Promise<void> {
    for (const session of [...this.sessions.values()]) {
      if ((session.userId ?? 'default') === userId) this.sessions.delete(session.id);
    }
    this.snapshotCache.clear();
    this.sessionEpoch.clear();
    this.sessionApprovedHosts.clear();
    if (this.managedRuntime?.ownedByProcess && this.managedRuntime.pid) {
      try {
        process.kill(this.managedRuntime.pid);
      } catch {
        // Already exited.
      }
    }
    this.managedRuntime = undefined;
    fs.rmSync(this.install.managedRuntimeFile(), { force: true });
    fs.rmSync(this.install.profilePath(userId), { recursive: true, force: true });
    fs.rmSync(this.install.personalProfilePath(), { recursive: true, force: true });
  }

  async dispose(): Promise<void> {
    clearInterval(this.cleanupTimer);
    try {
      const closePromises = [...this.sessions.values()].map((session) =>
        this.run(session, ['close']).catch(() => undefined),
      );
      if (closePromises.length > 0) {
        await Promise.race([
          Promise.allSettled(closePromises),
          new Promise<void>((resolve) => setTimeout(resolve, 1_500)),
        ]);
      }
    } finally {
      this.sessions.clear();
      this.snapshotCache.clear();
      this.sessionEpoch.clear();
      this.sessionApprovedHosts.clear();
      this.terminateManagedRuntime();
    }
  }

  private async existingManagedPort(): Promise<number | undefined> {
    if (this.managedRuntime) {
      const alive = await probeCdpVersion(String(this.managedRuntime.port));
      if (alive) return this.managedRuntime.port;
      this.managedRuntime = undefined;
    }
    const persisted = this.readManagedRuntimeFile();
    if (persisted) {
      const alive = await probeCdpVersion(String(persisted.port));
      if (alive) {
        this.managedRuntime = persisted;
        return persisted.port;
      }
    }
    return undefined;
  }

  private readManagedRuntimeFile(): ManagedRuntimeState | undefined {
    try {
      const raw = fs.readFileSync(this.install.managedRuntimeFile(), 'utf8');
      const parsed = JSON.parse(raw) as Partial<ManagedRuntimeState>;
      if (typeof parsed.port === 'number' && Number.isFinite(parsed.port)) {
        return {
          port: parsed.port,
          ...(typeof parsed.pid === 'number' ? { pid: parsed.pid } : {}),
          headed: parsed.headed !== false,
          executablePath: typeof parsed.executablePath === 'string' ? parsed.executablePath : '',
          profileDir: typeof parsed.profileDir === 'string' ? parsed.profileDir : '',
          startedAt: typeof parsed.startedAt === 'number' ? parsed.startedAt : Date.now(),
          ownedByProcess: false,
        };
      }
    } catch {
      // Missing or invalid state file.
    }
    return undefined;
  }

  private async ensureManagedBrowser(options: {
    requireHeaded?: boolean;
    initialUrl?: string;
  } = {}): Promise<ManagedRuntimeState | null> {
    const current = this.settings();
    const wantHeaded = options.requireHeaded === true || current.headed;

    let preservedUrls: string[] = [];
    const existingPort = await this.existingManagedPort();
    if (existingPort && this.managedRuntime) {
      if (!wantHeaded || this.managedRuntime.headed) {
        this.managedLastUsedAt = Date.now();
        return this.managedRuntime;
      }
      // Preserve open tabs when transitioning from headless to headed so the user does not
      // lose active pages/forms when taking over.
      const existingTargets = await probeCdpTargets(String(existingPort)).catch(() => []);
      preservedUrls = existingTargets
        .map((target) => target.url?.trim())
        .filter((url): url is string => Boolean(url && /^https?:\/\//i.test(url)));
      this.terminateManagedRuntime();
    }

    if (this.managedLaunchPromise) {
      return this.managedLaunchPromise;
    }

    this.managedLaunchPromise = (async () => {
      const executablePath = this.install.resolvedExecutablePath();
      if (!executablePath) return null;

      const port = await findFreeLoopbackPort();
      const profileDir = this.install.personalProfilePath();
      const initialUrl = options.initialUrl ?? preservedUrls[0];
      const extraRestoreUrls = preservedUrls.filter((url) => url !== initialUrl).slice(0, 6);
      const launchArgs = [
        `--user-data-dir=${profileDir}`,
        `--remote-debugging-port=${port}`,
        '--remote-debugging-address=127.0.0.1',
        '--no-first-run',
        '--no-default-browser-check',
        ...(wantHeaded ? [] : ['--headless=new']),
        ...(initialUrl ? [initialUrl] : ['about:blank']),
      ];

      const child = spawn(executablePath, launchArgs, {
        detached: true,
        stdio: 'ignore',
        windowsHide: !wantHeaded,
      });
      child.unref();

      const deadline = Date.now() + 8_000;
      while (Date.now() < deadline) {
        const info = await probeCdpVersion(String(port), 500);
        if (info) {
          const runtime: ManagedRuntimeState = {
            port,
            ...(typeof child.pid === 'number' ? { pid: child.pid } : {}),
            headed: wantHeaded,
            executablePath,
            profileDir,
            startedAt: Date.now(),
            ownedByProcess: true,
          };
          this.managedRuntime = runtime;
          this.managedLastUsedAt = Date.now();
          for (const restoreUrl of extraRestoreUrls) {
            await openCdpTab(String(port), restoreUrl).catch(() => undefined);
          }
          try {
            fs.mkdirSync(path.dirname(this.install.managedRuntimeFile()), { recursive: true });
            fs.writeFileSync(this.install.managedRuntimeFile(), JSON.stringify(runtime, null, 2));
          } catch {
            // Best-effort runtime file persistence.
          }
          return runtime;
        }
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      return null;
    })().finally(() => {
      this.managedLaunchPromise = undefined;
    });

    return this.managedLaunchPromise;
  }

  private async cleanupIdleSessions(): Promise<void> {
    const now = Date.now();
    const cutoff = now - 30 * 60_000;
    for (const session of [...this.sessions.values()]) {
      if (session.lastUsedAt >= cutoff) continue;
      await this.run(session, ['close']).catch(() => undefined);
      this.sessions.delete(session.id);
      this.snapshotCache.delete(session.id);
      this.sessionEpoch.delete(session.id);
      this.sessionApprovedHosts.delete(session.id);
      if (this.visibleTask === session.taskId) this.visibleTask = undefined;
    }
    // Reclaim idle managed Chrome process (300–800 MB) once all sessions & observers have closed.
    if (
      this.sessions.size === 0 &&
      this.observerLeases.size === 0 &&
      this.managedRuntime?.ownedByProcess &&
      this.managedLastUsedAt > 0 &&
      now - this.managedLastUsedAt >= BrowserBroker.MANAGED_BROWSER_IDLE_MS
    ) {
      this.terminateManagedRuntime();
    }
  }

  private async run(
    input: BrowserSessionInput,
    command: readonly string[],
    options: { stdin?: string; rawJson?: boolean } = {},
  ): Promise<BrowserResult> {
    const binary = this.install.binaryPath();
    if (!binary || !this.install.status().healthy || !this.settings().enabled) {
      return { ok: false, text: '浏览器未安装或未启用' };
    }
    const session = this.session(input);
    const settings = this.settings();

    let managedCdpPort: number | undefined;
    if (settings.mode === 'managed') {
      const runtime = await this.ensureManagedBrowser();
      managedCdpPort = runtime?.port;
    }

    const executablePath = settings.mode === 'headless' ? this.install.resolvedExecutablePath() : undefined;
    const args = buildAgentBrowserArgs({
      sessionId: session.id,
      settings,
      profilePath: session.profile,
      downloadPath: this.taskDirectory(input),
      ...(managedCdpPort !== undefined ? { managedCdpPort } : {}),
      ...(executablePath ? { executablePath } : {}),
      command,
    });

    const task = execFilePlatform(binary, args, {
      timeout: 45_000,
      maxBuffer: Math.max(2 * 1024 * 1024, settings.maxOutputBytes * 8),
      windowsHide: true,
    });
    if (options.stdin !== undefined) {
      task.child?.stdin?.end(options.stdin);
    }

    const output = await task.catch((error: unknown) => ({
      ...extractExecFailureText(error),
      error,
    }));
    const text = `${output.stdout ?? ''}${output.stderr ? `\n${output.stderr}` : ''}`.trim();
    return {
      ok: !('error' in output),
      text: options.rawJson ? text : truncateBrowserOutput(text, settings.maxOutputBytes),
      details: { sessionId: session.id, command: command[0] },
    };
  }

  private resetSessionDaemon(input: BrowserSessionInput): void {
    const scopeKey = input.threadId || input.taskId;
    const oldSession = this.session(input);
    const oldId = oldSession.id;
    this.sessions.delete(oldId);
    this.snapshotCache.delete(oldId);
    if (this.visibleTask === input.taskId) {
      this.visibleTask = undefined;
    }
    this.sessionEpoch.set(scopeKey, (this.sessionEpoch.get(scopeKey) ?? 0) + 1);
    const binary = this.install.binaryPath();
    if (binary) {
      void execFilePlatform(binary, ['--session', oldId, 'close'], {
        timeout: 5_000,
        windowsHide: true,
      }).catch(() => undefined);
    }
  }

  private taskDirectory(input: BrowserSessionInput): string {
    const resolved = this.taskWorkspace?.(input.taskId);
    if (resolved) return resolved;
    return path.join(
      this.artifactsRoot ?? path.resolve(this.install.profilePath(input.userId ?? 'default'), '..', '..', 'artifacts'),
      input.taskId,
    );
  }

  private session(input: BrowserSessionInput): Session {
    const scopeKey = input.threadId || input.taskId;
    const readable = scopeKey.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40) || 'task';
    const digest = crypto.createHash('sha256').update(scopeKey).digest('hex').slice(0, 12);
    const epoch = this.sessionEpoch.get(scopeKey) ?? 0;
    const id = epoch > 0 ? `opc-${readable}-${digest}-r${epoch}` : `opc-${readable}-${digest}`;
    const existing = this.sessions.get(id);
    if (existing) {
      existing.taskId = input.taskId;
      existing.lastUsedAt = Date.now();
      return existing;
    }
    const settings = this.settings();
    const profile =
      settings.mode === 'managed' && typeof this.install.personalProfilePath === 'function'
        ? this.install.personalProfilePath()
        : this.install.profilePath(input.userId ?? 'default');
    const session: Session = { ...input, id, profile, lastUsedAt: Date.now() };
    this.sessions.set(id, session);
    return session;
  }

  private sessionLockKey(input: BrowserSessionInput): string {
    return `${input.userId ?? 'default'}:${input.threadId || input.taskId}`;
  }

  private async withLock(key: string, work: () => Promise<BrowserResult>): Promise<BrowserResult> {
    const previous = this.locks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chain = previous.then(() => current);
    this.locks.set(key, chain);
    await previous;
    try {
      return await work();
    } finally {
      release();
      if (this.locks.get(key) === chain) this.locks.delete(key);
    }
  }
}

function extractUrl(text: string): string | undefined {
  return text
    .trim()
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => /^https?:\/\//i.test(line) || line === 'about:blank');
}
