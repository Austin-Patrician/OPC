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

  it('does not auto-expand unrelated MCP tools when tool_search matches an MCP tool', async () => {
    const ext = createFamilyAwareToolSearchExtension();
    const tool = ext.tools![0]!;

    const deferred = [
      makeDeferred('mcp__notion__search', 'Search Notion pages'),
      makeDeferred('mcp__notion__create_page', 'Create a Notion page'),
      makeDeferred('browser_open', 'Open a URL in browser'),
    ];

    const res = (await tool.execute(
      { query: 'notion search', limit: 1 } as never,
      mockApi(deferred),
      {} as never,
    )) as {
      control?: { addTools?: string[] };
    };

    expect(res.control?.addTools).toEqual(['mcp__notion__search']);
  });
});
