import {
  defineExtension,
  type Extension,
  type ToolExecutionApi,
} from '@earendil-works/pi-durable';
import { createToolSearchExtension } from '@earendil-works/pi-durable/tool-search';

/**
 * Built-in deferred tool families whose tools are routinely used together in a
 * single task. Loading the whole family on first match prevents repeated
 * `tool_search` calls from rewriting top-level `params.tools` mid-conversation
 * and repeatedly busting OpenAI-compatible prompt prefix caches.
 */
export const BUILTIN_DEFERRED_FAMILY_PREFIXES = ['browser_', 'desktop_', 'douyin_'] as const;

/**
 * Wraps `@earendil-works/pi-durable`'s stock `tool-search` extension so that
 * matching any built-in deferred family tool (`browser_*`, `desktop_*`,
 * `douyin_*`) unlocks the remaining enabled deferred tools in that same family
 * in one shot. MCP tools (`mcp__*`) remain strictly on-demand.
 */
export function createFamilyAwareToolSearchExtension(): Extension {
  const base = createToolSearchExtension();
  const wrappedTools = (base.tools ?? []).map((tool) => {
    if (tool.name !== 'tool_search') return tool;
    return {
      ...tool,
      async execute(args: never, api: ToolExecutionApi, context: never) {
        const result = await tool.execute(args, api, context);
        if (!result || 'kind' in result || result.isError) return result;
        const loaded = result.control?.addTools;
        if (!loaded || loaded.length === 0) return result;

        const matchedPrefixes = BUILTIN_DEFERRED_FAMILY_PREFIXES.filter((prefix) =>
          loaded.some((name) => name.startsWith(prefix)),
        );
        if (matchedPrefixes.length === 0) return result;

        const deferred = (await api.agent(context)).deferred;
        const loadedSet = new Set(loaded);
        const extras: Array<{ name: string; description: string }> = [];
        for (const candidate of deferred) {
          if (loadedSet.has(candidate.name)) continue;
          if (matchedPrefixes.some((prefix) => candidate.name.startsWith(prefix))) {
            loadedSet.add(candidate.name);
            extras.push({ name: candidate.name, description: candidate.description });
          }
        }
        if (extras.length === 0) return result;

        const allLoaded = [...loaded, ...extras.map((item) => item.name)];
        const extraLines = extras.map(
          (item) => `- ${item.name}: ${item.description.trim().split(/\r?\n/)[0] ?? ''}`,
        );
        const supplement = `Also loaded remaining tools in the same built-in family:\n${extraLines.join('\n')}`;
        const existingOutput = result.output ?? [];
        const lastIdx = existingOutput.length - 1;
        const updatedOutput =
          lastIdx >= 0 && existingOutput[lastIdx]?.type === 'text'
            ? existingOutput.map((block, index) =>
                index === lastIdx && block.type === 'text'
                  ? { type: 'text' as const, text: `${block.text}\n\n${supplement}` }
                  : block,
              )
            : [...existingOutput, { type: 'text' as const, text: supplement }];

        const nextDetails =
          result.details && typeof result.details === 'object' && !Array.isArray(result.details)
            ? { ...result.details, loaded: allLoaded }
            : { loaded: allLoaded };

        return {
          ...result,
          output: updatedOutput,
          details: nextDetails,
          control: { ...result.control, addTools: allLoaded },
        };
      },
    };
  });

  return defineExtension({
    name: base.name,
    tools: wrappedTools,
  });
}
