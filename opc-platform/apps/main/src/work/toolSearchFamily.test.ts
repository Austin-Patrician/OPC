import { describe, expect, it } from 'vitest';
import type { ToolExecutionApi } from '@earendil-works/pi-durable';
import { createFamilyAwareToolSearchExtension } from './toolSearchFamily';

interface MockDeferredTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

function makeDeferred(name: string, description: string): MockDeferredTool {
  return {
    name,
    description,
    parameters: { type: 'object', properties: {} },
  };
}

function mockApi(deferred: MockDeferredTool[]): ToolExecutionApi {
  return {
    agent: async () => ({ deferred }),
  } as unknown as ToolExecutionApi;
}

describe('createFamilyAwareToolSearchExtension', () => {
  it('loads the entire enabled built-in family when tool_search matches a browser_* tool', async () => {
    const ext = createFamilyAwareToolSearchExtension();
    expect(ext.name).toBe('tool-search');
    const tool = ext.tools![0]!;

    const deferred = [
      makeDeferred('browser_open', 'Open a URL in browser'),
      makeDeferred('browser_snapshot', 'Capture accessibility tree'),
      makeDeferred('browser_screenshot', 'Take a screenshot of the active page'),
      makeDeferred('browser_batch', 'Execute multiple browser actions'),
      makeDeferred('desktop_list', 'List desktop windows'),
      makeDeferred('mcp__notion__search', 'Search Notion workspace'),
    ];

    const res = (await tool.execute(
      { query: 'browser open', limit: 1 } as never,
      mockApi(deferred),
      {} as never,
    )) as {
      output?: Array<{ type: string; text?: string }>;
      control?: { addTools?: string[] };
      details?: { loaded?: string[] };
    };

    expect(res.control?.addTools).toEqual([
      'browser_open',
      'browser_snapshot',
      'browser_screenshot',
      'browser_batch',
    ]);
    expect(res.details?.loaded).toEqual(res.control?.addTools);
    expect(res.output?.[0]?.text).toContain('browser_screenshot');
    expect(res.output?.[0]?.text).not.toContain('desktop_list');
    expect(res.output?.[0]?.text).not.toContain('mcp__notion__search');
  });

  it('auto-expands same-server MCP tools when remaining <= 12 without touching other servers or built-ins', async () => {
    const ext = createFamilyAwareToolSearchExtension();
    const tool = ext.tools![0]!;

    const deferred = [
      makeDeferred('mcp__notion__search', 'Search Notion pages'),
      makeDeferred('mcp__notion__create_page', 'Create a Notion page'),
      makeDeferred('mcp__linear__list_issues', 'List Linear issues'),
      makeDeferred('browser_open', 'Open a URL in browser'),
    ];

    const res = (await tool.execute(
      { query: 'notion search', limit: 1 } as never,
      mockApi(deferred),
      {} as never,
    )) as {
      control?: { addTools?: string[] };
    };

    expect(res.control?.addTools).toEqual(['mcp__notion__search', 'mcp__notion__create_page']);
  });

  it('does not auto-expand oversized MCP servers with > 12 remaining deferred tools', async () => {
    const ext = createFamilyAwareToolSearchExtension();
    const tool = ext.tools![0]!;

    const deferred = [
      makeDeferred('mcp__huge__search', 'Search huge server'),
      ...Array.from({ length: 13 }, (_, idx) =>
        makeDeferred(`mcp__huge__op_${idx}`, `Operation ${idx}`),
      ),
    ];

    const res = (await tool.execute(
      { query: 'huge search', limit: 1 } as never,
      mockApi(deferred),
      {} as never,
    )) as {
      control?: { addTools?: string[] };
    };

    expect(res.control?.addTools).toEqual(['mcp__huge__search']);
  });

  it('loads github_* and skill-management families in one shot and awaits ensureDeferredReady', async () => {
    const deferred: MockDeferredTool[] = [
      makeDeferred('github_list_repos', 'List GitHub repos'),
      makeDeferred('github_get_pr_diff', 'Get PR diff'),
      makeDeferred('save_skill', 'Save custom skill'),
      makeDeferred('install_skill', 'Install external skill'),
    ];

    const ext = createFamilyAwareToolSearchExtension({
      ensureDeferredReady: async (query) => {
        if (query.includes('notion')) {
          deferred.push(
            makeDeferred('mcp__notion__search', 'Search Notion workspace'),
            makeDeferred('mcp__notion__read', 'Read Notion page'),
          );
        }
      },
    });
    const tool = ext.tools![0]!;

    const ghRes = (await tool.execute(
      { query: 'github repos', limit: 1 } as never,
      mockApi(deferred),
      {} as never,
    )) as { control?: { addTools?: string[] } };
    expect(ghRes.control?.addTools).toEqual(['github_list_repos', 'github_get_pr_diff']);

    const skillRes = (await tool.execute(
      { query: 'install skill', limit: 1 } as never,
      mockApi(deferred),
      {} as never,
    )) as { control?: { addTools?: string[] } };
    expect(skillRes.control?.addTools).toEqual(['install_skill', 'save_skill']);

    const mcpRes = (await tool.execute(
      { query: 'notion search', limit: 1 } as never,
      mockApi(deferred),
      {} as never,
    )) as { control?: { addTools?: string[] } };
    expect(mcpRes.control?.addTools).toEqual(['mcp__notion__search', 'mcp__notion__read']);
  });
});
