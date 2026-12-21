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
export const BUILTIN_DEFERRED_FAMILY_PREFIXES = ['browser_', 'desktop_', 'douyin_', 'github_'] as const;

const SKILL_MANAGEMENT_FAMILY = new Set([
  'save_skill',
  'prepare_skill_update',
  'list_installable_skills',
  'install_skill',
]);

/** Max remaining deferred tools on the same MCP server to batch-load in one shot. */
export const MCP_SAME_SERVER_AUTO_EXPAND_MAX_EXTRA = 12;

export interface FamilyAwareToolSearchOptions {
  /**
   * Optional hook invoked before searching `api.agent(context).deferred`, allowing
   * background-connecting MCP servers to finish connecting and attach on demand.
   */
  ensureDeferredReady?: (query: string) => Promise<void>;
}

function mcpServerPrefix(toolName: string): string | null {
  if (!toolName.startsWith('mcp__')) return null;
  const secondSep = toolName.indexOf('__', 5);
  return secondSep > 5 ? toolName.slice(0, secondSep + 2) : null;
}

/**
 * Wraps `@earendil-works/pi-durable`'s stock `tool-search` extension so that:
 * 1. Matching any built-in deferred family tool (`browser_*`, `desktop_*`, `douyin_*`,
 *    `github_*`, or skill management tools) unlocks the remaining enabled deferred tools
 *    in that family in one shot.
 * 2. Matching an MCP tool (`mcp__<server>__<tool>`) unlocks the remaining deferred tools
 *    from that *same* MCP server when the remaining count is `<= 12` (never touching other
 *    MCP servers or unrelated built-ins), avoiding repeated tool_search turns & cache busts.
 */
export function createFamilyAwareToolSearchExtension(
  options?: FamilyAwareToolSearchOptions,
): Extension {
  const base = createToolSearchExtension();
  const wrappedTools = (base.tools ?? []).map((tool) => {
    if (tool.name !== 'tool_search') return tool;
    return {
      ...tool,
      async execute(args: never, api: ToolExecutionApi, context: never) {
        if (options?.ensureDeferredReady) {
          const query =
            args && typeof args === 'object' && typeof (args as { query?: unknown }).query === 'string'
              ? (args as { query: string }).query
              : '';
          await options.ensureDeferredReady(query);
        }

        const result = await tool.execute(args, api, context);
        if (!result || 'kind' in result || result.isError) return result;
        const loaded = result.control?.addTools;
        if (!loaded || loaded.length === 0) return result;

        const matchedPrefixes = BUILTIN_DEFERRED_FAMILY_PREFIXES.filter((prefix) =>
          loaded.some((name) => name.startsWith(prefix)),
        );
        const matchedSkillMgmt = loaded.some((name) => SKILL_MANAGEMENT_FAMILY.has(name));
        const matchedMcpPrefixes = [
          ...new Set(
            loaded
              .map((name) => mcpServerPrefix(name))
              .filter((prefix): prefix is string => prefix !== null),
          ),
        ];

        if (matchedPrefixes.length === 0 && !matchedSkillMgmt && matchedMcpPrefixes.length === 0) {
          return result;
        }

        const deferred = (await api.agent(context)).deferred;
        const loadedSet = new Set(loaded);
        const extras: Array<{ name: string; description: string }> = [];

        for (const candidate of deferred) {
          if (loadedSet.has(candidate.name)) continue;
          const matchesBuiltin = matchedPrefixes.some((prefix) => candidate.name.startsWith(prefix));
          const matchesSkill = matchedSkillMgmt && SKILL_MANAGEMENT_FAMILY.has(candidate.name);
          if (matchesBuiltin || matchesSkill) {
            loadedSet.add(candidate.name);
            extras.push({ name: candidate.name, description: candidate.description });
          }
        }

        for (const prefix of matchedMcpPrefixes) {
          const sameServerRemaining = deferred.filter(
            (candidate) => !loadedSet.has(candidate.name) && candidate.name.startsWith(prefix),
          );
          if (
            sameServerRemaining.length > 0 &&
            sameServerRemaining.length <= MCP_SAME_SERVER_AUTO_EXPAND_MAX_EXTRA
          ) {
            for (const candidate of sameServerRemaining) {
              loadedSet.add(candidate.name);
              extras.push({ name: candidate.name, description: candidate.description });
            }
          }
        }

        if (extras.length === 0) return result;

        const allLoaded = [...loaded, ...extras.map((item) => item.name)];
        const extraLines = extras.map(
          (item) => `- ${item.name}: ${item.description.trim().split(/\r?\n/)[0] ?? ''}`,
        );
        const supplement = `Also loaded remaining tools in the same family:\n${extraLines.join('\n')}`;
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
