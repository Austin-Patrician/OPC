import { memo } from 'react';
import { ChevronRight, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ChatContentBlock, McpApprovalArgItem, McpApprovalMetadata } from '@opc/shared/domain';
import {
  findMcpConnectorById,
  findMcpConnectorByServerName,
} from '@opc/shared/mcpCatalog';
import { McpConnectorIcon } from '@/features/settings/ui/pages/McpConnectorIcon';
import { cn } from '@/shared/lib/cn';

type ApprovalBlock = Extract<ChatContentBlock, { type: 'approval' }>;

const COORD_KEYS = new Set(['latitude', 'longitude', 'lat', 'lng', 'lon']);

const ARG_LABEL_ZH: Record<string, string> = {
  productlist: '商品',
  items: '项目',
  skucode: '规格编码',
  deptid: '门店',
  storeid: '门店',
  shopid: '门店',
  storename: '门店',
  shopname: '门店',
  couponcodelist: '优惠券',
  couponid: '优惠券',
  couponcode: '优惠券',
  remark: '备注',
  note: '备注',
  address: '地址',
  origin: '出发地',
  destination: '目的地',
  amount: '数量/金额',
  price: '金额',
  quantity: '数量',
  orderid: '订单号',
  orderno: '订单号',
  title: '标题',
  name: '名称',
  content: '内容',
  text: '内容',
  body: '正文',
  query: '关键词',
  url: '链接',
  path: '路径',
  to: '接收方',
  recipient: '接收方',
  subject: '主题',
  date: '日期',
  time: '时间',
};

const ACTION_LABEL_ZH: ReadonlyArray<readonly [RegExp, string]> = [
  [/create[_-]?order|place[_-]?order/i, '创建订单'],
  [/submit[_-]?order/i, '提交订单'],
  [/cancel[_-]?order/i, '取消订单'],
  [/claim[_-]?coupon|redeem[_-]?coupon/i, '领取优惠券'],
  [/call[_-]?car|book[_-]?ride|dispatch/i, '发起叫车'],
  [/checkout|pay/i, '发起支付'],
  [/book|reserve/i, '提交预订'],
  [/create[_-]?page|create[_-]?doc/i, '创建页面'],
  [/update[_-]?page|edit[_-]?page/i, '更新页面'],
  [/create[_-]?task|add[_-]?task/i, '创建任务'],
  [/update[_-]?task|complete[_-]?task/i, '更新任务'],
  [/delete|remove|trash/i, '删除操作'],
  [/send|post|publish|reply/i, '发送内容'],
  [/create|add|new|insert/i, '创建内容'],
  [/update|edit|modify|patch|set|write/i, '修改内容'],
];

function parseLegacyMcpTool(tool: string): { serverName: string; toolName: string } | null {
  const match = /^mcp__([A-Za-z0-9_-]+)__(.+)$/.exec(tool);
  if (!match) return null;
  return { serverName: match[1]!, toolName: match[2]! };
}

function resolveMcpMeta(block: ApprovalBlock): McpApprovalMetadata | null {
  if (block.mcp) return block.mcp;
  const legacy = parseLegacyMcpTool(block.tool);
  if (!legacy) return null;
  const preset = findMcpConnectorByServerName(legacy.serverName);
  return {
    serverName: legacy.serverName,
    ...(preset ? { connectorId: preset.id } : {}),
    serviceTitle: preset?.nameZh ?? legacy.serverName,
    toolName: legacy.toolName,
    risk: preset?.approvalToolPatterns?.length ? ['guard'] : ['openWorld'],
  };
}

function formatActionLabel(toolName: string, toolTitle: string | undefined, isZh: boolean): string {
  const trimmedTitle = toolTitle?.trim();
  if (trimmedTitle && trimmedTitle.toLowerCase() !== toolName.toLowerCase()) {
    return trimmedTitle;
  }
  if (isZh) {
    for (const [pattern, label] of ACTION_LABEL_ZH) {
      if (pattern.test(toolName)) return label;
    }
  }
  return toolName
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .trim();
}

function formatArgKey(key: string, isZh: boolean): string {
  if (!isZh) return key;
  const mapped = ARG_LABEL_ZH[key.toLowerCase().replace(/[_-]/g, '')];
  return mapped ?? key;
}

function selectDisplayArgs(args: readonly McpApprovalArgItem[] | undefined): McpApprovalArgItem[] {
  if (!args || args.length === 0) return [];
  const nonCoords = args.filter((item) => !COORD_KEYS.has(item.key.toLowerCase()));
  const chosen = nonCoords.length > 0 ? nonCoords : [...args];
  return chosen.slice(0, 6);
}

/**
 * Checks whether an approval block represents an MCP tool permission request
 * (either via structured `block.mcp` metadata or a legacy `mcp__<server>__<tool>` name).
 */
export function isMcpApprovalBlock(block: ApprovalBlock): boolean {
  return Boolean(block.mcp) || block.tool.startsWith('mcp__');
}

/**
 * Unified, brand-consistent approval card for all built-in and custom MCP connectors.
 * Replaces raw `[slug] toolName` debug prose with official Brand Icon, human-readable
 * service/action labels, sanitized parameter preview, and collapsible technical details.
 */
export const McpApprovalCard = memo(function McpApprovalCard({
  block,
  submitting,
  error,
  onAnswer,
}: {
  block: ApprovalBlock;
  submitting: boolean;
  error: string | null;
  onAnswer: (allow: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const isZh = i18n.language.toLowerCase().startsWith('zh');

  const meta = resolveMcpMeta(block);
  if (!meta) return null;

  const preset =
    findMcpConnectorById(meta.connectorId) ?? findMcpConnectorByServerName(meta.serverName);
  const serviceTitle = preset ? (isZh ? preset.nameZh : preset.nameEn) : meta.serviceTitle;
  const actionLabel = formatActionLabel(meta.toolName, meta.toolTitle, isZh);

  const isDestructive = meta.risk.includes('destructive');
  const isGuard = meta.risk.includes('guard');
  const riskLabel = isDestructive
    ? t('chat.mcpApproval.riskDestructive')
    : isGuard
      ? t('chat.mcpApproval.riskTransaction')
      : t('chat.mcpApproval.riskExternal');

  const displayArgs = selectDisplayArgs(meta.args);
  const summaryText =
    meta.toolDescription ||
    (isGuard
      ? t('chat.mcpApproval.fallbackTransactionDesc', { service: serviceTitle })
      : t('chat.mcpApproval.fallbackExternalDesc', { service: serviceTitle }));

  return (
    <section
      data-testid="chat-mcp-approval-card"
      aria-label={`${serviceTitle} · ${actionLabel}`}
      className="buddy-approval relative my-1.5 w-full max-w-[41.25rem] overflow-hidden rounded-2xl border border-line bg-surface text-sm text-ink shadow-card transition-[border-color,box-shadow,transform] duration-200 motion-safe:animate-[buddy-approval-in_.24s_ease-out]"
    >
      <div className="space-y-3 px-4 py-4 sm:px-5">
        <div className="flex items-start gap-3">
          <McpConnectorIcon
            iconId={preset?.iconId ?? meta.connectorId}
            serverName={meta.serverName}
            size="md"
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="truncate text-[13px] font-semibold text-ink">{serviceTitle}</span>
              <span
                className={cn(
                  'inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium',
                  isDestructive
                    ? 'bg-danger/10 text-danger'
                    : 'bg-warning/12 text-warning',
                )}
              >
                {isDestructive ? (
                  <ShieldAlert className="size-3" aria-hidden="true" />
                ) : (
                  <ShieldCheck className="size-3" aria-hidden="true" />
                )}
                <span>{riskLabel}</span>
              </span>
            </div>

            <h3 className="mt-1 text-[14.5px] leading-snug font-semibold tracking-[-0.01em] text-ink">
              {actionLabel}
            </h3>

            <p className="mt-1 text-[12.5px] leading-[1.6] text-ink-secondary">{summaryText}</p>
          </div>
        </div>

        {displayArgs.length > 0 ? (
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 rounded-xl border border-line/80 bg-surface-muted/45 px-3.5 py-2.5 text-[12px]">
            {displayArgs.map((item) => (
              <div key={item.key} className="contents">
                <dt
                  className="shrink-0 font-medium text-ink-tertiary"
                  title={item.key}
                >
                  {formatArgKey(item.key, isZh)}
                </dt>
                <dd className="min-w-0 break-words text-ink">{item.value}</dd>
              </div>
            ))}
          </dl>
        ) : null}

        <details className="group rounded-lg text-[11.5px] text-ink-tertiary">
          <summary className="inline-flex cursor-pointer list-none items-center gap-1 select-none font-medium text-ink-tertiary transition-colors hover:text-ink [&::-webkit-details-marker]:hidden">
            <ChevronRight
              className="size-3.5 transition-transform duration-150 group-open:rotate-90"
              aria-hidden="true"
            />
            <span>{t('chat.mcpApproval.technicalDetails')}</span>
          </summary>
          <div className="mt-2 space-y-1.5 rounded-xl border border-line/70 bg-surface-muted/40 px-3 py-2.5 font-mono text-[11px] text-ink-secondary">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>
                {t('chat.mcpApproval.techService')}: {meta.serverName}
              </span>
              <span className="break-all">
                {t('chat.mcpApproval.techTool')}: {meta.toolName}
              </span>
            </div>
            {meta.rawArgsJson ? (
              <pre className="m-0 max-h-40 overflow-auto whitespace-pre-wrap break-all border-t border-line/60 pt-2 text-[11px] leading-relaxed text-ink-tertiary">
                {meta.rawArgsJson}
              </pre>
            ) : null}
          </div>
        </details>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-surface-muted/35 px-4 py-3 sm:px-5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-ink-tertiary">
          {meta.taskTitle ? (
            <span className="max-w-[16rem] truncate" title={meta.taskTitle}>
              {meta.taskTitle}
            </span>
          ) : null}
          {meta.taskTitle ? <span aria-hidden="true">·</span> : null}
          <span>{t('chat.mcpApproval.scopeTaskOnly')}</span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            disabled={submitting}
            onClick={() => onAnswer(false)}
            className="rounded-lg border border-line bg-surface px-3 py-1.5 text-[12px] font-medium text-ink-secondary transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50"
          >
            {t('chat.mcpApproval.deny')}
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => onAnswer(true)}
            className="inline-flex items-center rounded-lg bg-[var(--primary-btn-bg)] px-3.5 py-1.5 text-[12px] font-medium text-[var(--primary-btn-text)] transition-[background,transform] hover:bg-[var(--primary-btn-hover)] active:scale-[.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50"
          >
            {t('chat.mcpApproval.allow')}
          </button>
        </div>
      </div>

      {error ? (
        <p role="alert" className="border-t border-danger/25 bg-danger/5 px-5 py-2 text-[11px] text-danger">
          {error}
        </p>
      ) : null}
    </section>
  );
});
