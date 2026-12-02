import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it } from 'vitest';
import type { ChatContentBlock } from '@opc/shared/domain';
import i18n from '@/shared/i18n';
import { isMcpApprovalBlock, McpApprovalCard } from './McpApprovalCard';

type ApprovalBlock = Extract<ChatContentBlock, { type: 'approval' }>;

describe('McpApprovalCard', () => {
  it('renders official brand icon, localized service name, parameter summary, and collapsible tech details without raw task UUIDs', () => {
    const block: ApprovalBlock = {
      type: 'approval',
      reportId: 'rep-1',
      threadId: 'thr-1',
      taskId: 'task-05b5f60d-3ab5-4315-b95d-230767257420',
      tool: 'mcp__luckin__createOrder',
      title: '瑞幸咖啡 · createOrder',
      body: '提交瑞幸待支付订单',
      state: 'pending',
      mcp: {
        serverName: 'luckin',
        connectorId: 'luckin',
        serviceTitle: '瑞幸咖啡',
        toolName: 'createOrder',
        toolDescription: '创建瑞幸待支付订单并返回支付二维码',
        risk: ['guard'],
        args: [
          { key: 'deptId', value: '388900' },
          { key: 'productList', value: 'SP2077-00193 ×1' },
          { key: 'remark', value: '自提，冰饮，少甜，大杯' },
          { key: 'latitude', value: '31.091334' },
        ],
        rawArgsJson: '{\n  "deptId": 388900\n}',
        taskTitle: '瑞幸咖啡点单（松江洞泾附近）',
      },
    };

    expect(isMcpApprovalBlock(block)).toBe(true);

    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <McpApprovalCard block={block} submitting={false} error={null} onAnswer={() => undefined} />
      </I18nextProvider>,
    );

    expect(html).toContain('data-testid="chat-mcp-approval-card"');
    expect(html).toContain('./mcp-icons/luckin.png');
    expect(html).toContain('瑞幸咖啡');
    expect(html).toContain('创建订单');
    expect(html).toContain('交易确认');
    expect(html).toContain('SP2077-00193 ×1');
    expect(html).toContain('自提，冰饮，少甜，大杯');
    expect(html).toContain('<details');
    expect(html).toContain('查看技术详情');
    expect(html).toContain('瑞幸咖啡点单（松江洞泾附近）');
    expect(html).not.toContain('task-05b5f60d-3ab5-4315-b95d-230767257420');
    expect(html).not.toContain('伸到外面去');
    expect(html).not.toMatch(/chat\.mcpApproval\.[a-z]/i);
  });

  it('gracefully upgrades legacy mcp__ approval blocks without block.mcp metadata', () => {
    const legacyBlock: ApprovalBlock = {
      type: 'approval',
      reportId: 'rep-2',
      threadId: 'thr-2',
      taskId: 'task-legacy',
      tool: 'mcp__mcdonalds__claim_coupon',
      title: '要你点头：[mcdonalds] claim_coupon',
      body: '它要调 mcp__mcdonalds__claim_coupon',
      state: 'pending',
    };

    expect(isMcpApprovalBlock(legacyBlock)).toBe(true);

    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n.cloneInstance({ lng: 'zh-CN' })}>
        <McpApprovalCard block={legacyBlock} submitting={false} error={null} onAnswer={() => undefined} />
      </I18nextProvider>,
    );

    expect(html).toContain('./mcp-icons/mcdonalds.svg');
    expect(html).toContain('麦当劳中国');
    expect(html).toContain('领取优惠券');
  });
});
