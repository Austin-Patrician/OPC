import type {
  RealtimeFlowDryRunResult,
  RealtimeFlowSpec,
  RealtimeSample,
} from '@opc/shared/domain';
import type { NetworkClient } from '../network/networkClient';
import {
  probeBrowserCdpOnce,
  RealtimeGateBlockedError,
  type BrowserCdpObserverBridge,
} from './adapters/browserCdpAdapter';
import { probeFsOnce } from './adapters/fsAdapter';
import { probeHttpOnce } from './adapters/httpAdapter';
import { probeSseOnce } from './adapters/sseAdapter';
import type { RealtimeWebhookServer } from './adapters/webhookServer';
import { probeWsOnce } from './adapters/wsAdapter';
import { collectReferencedFields, RealtimeEvaluator } from './evaluator';
import { extractSample, type RawObservation } from './extractor';
import { validateRealtimeFlowSpec } from './validation';

export interface DryRunDeps {
  network: NetworkClient;
  browserBridge?: BrowserCdpObserverBridge;
  webhookServer?: RealtimeWebhookServer;
  wsTimeoutMs?: number;
  sseTimeoutMs?: number;
  signal?: AbortSignal;
}

function extractsHttpStatus(spec: RealtimeFlowSpec): boolean {
  return spec.extract.fields.some((f) => f.kind === 'meta' && f.prop === 'status');
}

function checkReferencedFields(
  spec: RealtimeFlowSpec,
  sample: RealtimeSample,
  warnings: string[],
): { hasNullRequired: boolean } {
  const referenced = collectReferencedFields(spec.evaluate);
  let hasNullRequired = false;
  for (const field of referenced) {
    if (!(field in sample)) {
      warnings.push(`条件引用了未在 extract 中定义的字段 "${field}"`);
      hasNullRequired = true;
    } else if (sample[field] === null) {
      hasNullRequired = true;
    }
  }
  return { hasNullRequired };
}

/**
 * Validates and probes a generic `RealtimeFlowSpec` once using real transport,
 * verifying sample extraction and condition evaluation before activating it.
 */
export async function dryRunRealtimeFlow(
  spec: RealtimeFlowSpec,
  deps: DryRunDeps,
): Promise<RealtimeFlowDryRunResult> {
  const startedAt = Date.now();
  const warnings: string[] = [];

  try {
    validateRealtimeFlowSpec(spec);
  } catch (err) {
    return {
      ok: false,
      warnings,
      error: err instanceof Error ? err.message : String(err),
      latencyMs: Math.max(0, Date.now() - startedAt),
    };
  }

  if (spec.source.kind === 'webhook') {
    const endpoint =
      deps.webhookServer?.endpointUrlFor(spec.source.pathKey) ??
      `http://127.0.0.1:19876/hooks/${encodeURIComponent(spec.source.pathKey)}`;
    warnings.push(
      `Webhook 为被动推入数据源，激活后可向 ${endpoint} 发送 POST JSON 请求触发。`,
    );
    return {
      ok: true,
      webhookEndpointUrl: endpoint,
      warnings,
      latencyMs: Math.max(0, Date.now() - startedAt),
    };
  }

  let probed: { raw: RawObservation; preview: string };
  try {
    if (spec.source.kind === 'http') {
      probed = await probeHttpOnce(spec.source, deps.network, deps.signal);
    } else if (spec.source.kind === 'websocket') {
      probed = await probeWsOnce(spec.source, deps.wsTimeoutMs ?? 8_000, deps.signal);
    } else if (spec.source.kind === 'sse') {
      probed = await probeSseOnce(spec.source, deps.network, deps.sseTimeoutMs ?? 8_000, deps.signal);
    } else if (spec.source.kind === 'browser_cdp') {
      if (!deps.browserBridge) {
        throw new Error('当前运行时未挂载受控浏览器观测桥接，无法使用 browser_cdp');
      }
      probed = await probeBrowserCdpOnce(spec.source, spec.extract, deps.browserBridge, deps.signal);
    } else {
      probed = await probeFsOnce(spec.source);
    }
  } catch (err) {
    if (err instanceof RealtimeGateBlockedError) {
      return {
        ok: false,
        warnings,
        error: `页面需要人工接管（${err.reason}），请先在浏览器完成登录或验证后再试跑。`,
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    }
    return {
      ok: false,
      warnings,
      error: `数据源探测失败：${err instanceof Error ? err.message : String(err)}`,
      latencyMs: Math.max(0, Date.now() - startedAt),
    };
  }

  const extracted = extractSample(probed.raw, spec.extract);
  warnings.push(...extracted.warnings);

  const { hasNullRequired } = checkReferencedFields(spec, extracted.sample, warnings);

  // If an HTTP source returned a >=400 error status while the flow wasn't explicitly checking status
  // and required condition fields ended up null, surface that as a hard dry-run failure.
  if (
    spec.source.kind === 'http' &&
    probed.raw.meta.status !== undefined &&
    probed.raw.meta.status >= 400 &&
    !extractsHttpStatus(spec) &&
    hasNullRequired
  ) {
    return {
      ok: false,
      rawPreview: probed.preview,
      sample: extracted.sample,
      warnings,
      error: `HTTP 探测返回异常状态码 ${probed.raw.meta.status}，且未提取到有效条件字段`,
      latencyMs: Math.max(0, Date.now() - startedAt),
    };
  }

  const evaluator = new RealtimeEvaluator(spec);
  const outcome = evaluator.evaluateSample(extracted.sample, probed.raw.observedAt);

  return {
    ok: true,
    rawPreview: probed.preview,
    sample: extracted.sample,
    matched: outcome.matched,
    matchedReasons: outcome.reasons,
    warnings,
    latencyMs: Math.max(0, Date.now() - startedAt),
  };
}
