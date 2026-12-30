import { defineExtension, hook, ToolTask } from '@earendil-works/pi-durable';
import { buildPolicy, defaultDeniedRoots, detectBackend, type SandboxStatus } from './detect';
import { isInside, resolveRealPathOrAncestor, resolveToolPath } from './policy';
import { sandboxedShellCommand, workspaceOf } from './workspaces';

const WRITE_PATH_TOOLS = new Set(['write', 'edit']);
const SHELL_TOOLS = new Set(['bash', 'powershell']);

export interface SandboxExtensionOptions {
  enforce?: boolean;
  /** Isolates `conversationId` workspace lookups per worker/runtime SQLite file. */
  scopeKey?: string;
  readOnlyRoots?: () => readonly string[];
  /** Optional backend override for deterministic unit testing across platforms. */
  backend?: SandboxStatus;
}

function isReadablePath(
  target: string,
  workspace: string,
  getReadOnlyRoots: () => readonly string[],
): boolean {
  const resolved = resolveToolPath(workspace, target);
  const resolvedReal = resolveRealPathOrAncestor(resolved);
  const workspaceReal = resolveRealPathOrAncestor(workspace);

  if (isInside(workspace, resolved) && isInside(workspaceReal, resolvedReal)) {
    return true;
  }

  const denied = defaultDeniedRoots();
  const inDenied = (candidate: string) => denied.some((root) => isInside(root, candidate));
  if (inDenied(resolved) || inDenied(resolvedReal)) {
    return false;
  }

  return getReadOnlyRoots().some((root) => {
    if (!root) return false;
    const rootReal = resolveRealPathOrAncestor(root);
    return isInside(root, resolved) && isInside(rootReal, resolvedReal);
  });
}

/**
 * The sandbox as a pi extension.
 *
 * pi's extension API gives exactly one place where every tool call passes through
 * (`beforeTool`), which is where a security policy belongs:
 *   - `write` / `edit` may not leave the conversation's workspace;
 *   - `read` allows the workspace (including `inputs/` copies) and non-denied `readOnlyRoots`;
 *   - `bash` / `powershell` run under `sandbox-exec` (macOS), `bwrap` (Linux), or
 *     Win32 `CreateRestrictedToken(WRITE_RESTRICTED)` (`windows-restricted`, enforced in `OpcExecutionEnv`).
 */
export function createSandboxExtension(options: SandboxExtensionOptions = {}) {
  const status = options.backend ?? detectBackend();
  const enforce = options.enforce ?? process.env.OPC_SANDBOX !== 'off';

  return defineExtension({
    name: 'opc.sandbox',
    hooks: [
      hook(ToolTask, {
        beforeTool: (call, api) => {
          if (!enforce) return undefined;

          const workspace = workspaceOf(api.conversationId, options.scopeKey);
          if (!workspace) {
            return { block: '沙箱未就绪：该会话没有登记工作区，拒绝执行工具' };
          }

          const args = (call.arguments ?? {}) as Record<string, unknown>;

          if (WRITE_PATH_TOOLS.has(call.name)) {
            const target = typeof args.path === 'string' ? args.path : '';
            if (!target) return { block: '拒绝：缺少 path 参数' };
            const resolved = resolveToolPath(workspace, target);
            const resolvedReal = resolveRealPathOrAncestor(resolved);
            const workspaceReal = resolveRealPathOrAncestor(workspace);
            if (!isInside(workspace, resolved) || !isInside(workspaceReal, resolvedReal)) {
              return { block: `拒绝越界访问：${target}` };
            }
            return undefined;
          }

          if (call.name === 'read') {
            const target = typeof args.path === 'string' ? args.path : '';
            if (!target) return { block: '拒绝：缺少 path 参数' };
            if (!isReadablePath(target, workspace, () => options.readOnlyRoots?.() ?? [])) {
              return { block: `拒绝越界访问：${target}` };
            }
            return undefined;
          }

          if (SHELL_TOOLS.has(call.name)) {
            if (status.backend === 'none') {
              return { block: `沙箱不可用：${status.detail}` };
            }
            const command = typeof args.command === 'string' ? args.command : '';
            if (!command) return { block: '拒绝：缺少 command 参数' };

            // On Windows, `OpcExecutionEnv` wraps every shell invocation in
            // `opc-win-sandbox.exe --workspace <ws> --cwd <cwd> -- ...` at the OS layer,
            // so both `bash` and `powershell` execute directly inside the restricted token.
            if (status.backend === 'windows-restricted') {
              return undefined;
            }

            if (call.name === 'powershell') {
              return { block: '当前系统不支持 powershell 工具，请使用 bash' };
            }

            const readOnlyRoots = options.readOnlyRoots?.() ?? [];
            return {
              arguments: {
                ...args,
                command: sandboxedShellCommand(
                  status.backend,
                  buildPolicy(workspace, false, readOnlyRoots),
                  command,
                ),
              },
            };
          }

          return undefined;
        },
      }),
    ],
  });
}
