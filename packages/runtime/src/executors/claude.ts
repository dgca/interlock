import {
  createSdkMcpServer,
  query,
  tool,
} from '@anthropic-ai/claude-agent-sdk/core';
import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { MessageInput } from './messageInput.js';
import { transcriptText } from './transcriptEvents.js';
import { anthropicStreamUsage } from './budgetStops.js';
import { jsonSchema, type ModelUsage } from '@interlock/core';
import {
  HarnessAuthError,
  HarnessResultError,
  HarnessModelError,
  isAuthFailure,
  isModelRefusal,
  assignmentPrompt,
  resultEnvelope,
  type HarnessAdapter,
  type HarnessRun,
} from './contracts.js';
import {
  detectExecutable,
  findExecutable,
  spawnManagedProcess,
} from './process.js';
import { claudeAction } from './permissionPolicy.js';
import { randomUUID } from 'node:crypto';
import type { InterlockTools } from './interlockTools.js';

/** The in-process MCP server name; distinct from a configured Interlock server. */
const serverName = 'interlock_assignment';
const ownName = (name: string) => `mcp__${serverName}__${name}`;
/** Native Claude Code tools allowed when a profile runs in Read only mode. */
const readOnlyTools = new Set([
  'Read',
  'Glob',
  'Grep',
  'WebSearch',
  'WebFetch',
  'AskUserQuestion',
  // Synthetic tool used by the Agent SDK for outputFormat: json_schema.
  'StructuredOutput',
]);

/**
 * Interlock's tools as an in-process SDK MCP server. Calls run in Interlock
 * against the claim the host holds; the session receives no credential. The
 * random version identifies this server in Claude Code's status report.
 */
function interlockServer(
  tools: InterlockTools,
  signal: AbortSignal,
  version: string,
) {
  return createSdkMcpServer({
    name: serverName,
    version,
    tools: tools.tools.map((definition) =>
      tool(
        definition.name,
        definition.description,
        definition.shape,
        async (args) => {
          const result = await tools.invoke(definition.name, args, signal);
          return {
            content: [{ type: 'text' as const, text: result.text }],
            ...(result.isError ? { isError: true } : {}),
          };
        },
        { alwaysLoad: true },
      ),
    ),
  });
}

export const claudeAdapter: HarnessAdapter = {
  id: 'claude-code',
  available: (override) => !!findExecutable('claude', override),
  detect: (override) => detectExecutable('claude', override),
  async models(input) {
    const abortController = new AbortController();
    const abort = () => abortController.abort(input.signal.reason);
    input.signal.addEventListener('abort', abort, { once: true });
    if (input.signal.aborted) abort();
    let owned: ReturnType<typeof spawnManagedProcess> | undefined;
    let stream: ReturnType<typeof query> | undefined;
    try {
      // Initialize the native session without ever sending a user message or starting a turn.
      async function* noMessages(): AsyncGenerator<never> {
        if (!abortController.signal.aborted)
          await new Promise<void>((resolve) =>
            abortController.signal.addEventListener('abort', () => resolve(), {
              once: true,
            }),
          );
      }
      stream = query({
        prompt: noMessages(),
        options: {
          pathToClaudeCodeExecutable: input.command,
          cwd: input.cwd,
          abortController,
          settingSources: ['user', 'project', 'local'],
          persistSession: false,
          tools: [],
          mcpServers: {},
          strictMcpConfig: true,
          settings: { disableAllHooks: true },
          canUseTool: async () => ({
            behavior: 'deny',
            message: 'Model discovery does not execute tools',
          }),
          spawnClaudeCodeProcess: (options) => {
            owned = spawnManagedProcess(options.command, options.args, {
              cwd: options.cwd,
              env: options.env,
            });
            owned.child.stderr.resume();
            return owned.child;
          },
        },
      });
      const models = await stream.supportedModels();
      return {
        models: models.slice(0, 100).map((m) => ({
          id: m.value,
          name: m.displayName,
          description: m.description,
          ...(m.supportsEffort === false
            ? { effortLevels: [] }
            : m.supportedEffortLevels
              ? { effortLevels: m.supportedEffortLevels }
              : {}),
        })),
        truncated: models.length > 100,
      };
    } finally {
      input.signal.removeEventListener('abort', abort);
      abortController.abort();
      stream?.close();
      await owned?.close();
    }
  },
  recordsPrompt: true,
  async run(input: HarnessRun) {
    const messages = new MessageInput<SDKUserMessage>();
    const tools = input.interlockTools;
    const version = randomUUID();
    // Filled only once Claude Code reports this session's own server connected.
    const ownTools = new Set<string>();
    let taskStarted = false;
    let modelRefused = false;
    let authError: string | undefined;
    let lastAssistantText: string | undefined;
    let stderrTail = '';
    let capturedSessionId: string | undefined = input.sessionId;
    const streamedUsage = anthropicStreamUsage();
    const abortController = new AbortController();
    const abort = () => abortController.abort();
    input.signal.addEventListener('abort', abort, { once: true });
    if (input.signal.aborted) abort();
    let owned: ReturnType<typeof spawnManagedProcess> | undefined;
    let stream: ReturnType<typeof query> | undefined;
    try {
      stream = query({
        prompt: (async function* () {
          // Describe Interlock's tools only once they are confirmed attached.
          const reason = tools
            ? await serverProblem(() => stream!.mcpServerStatus(), version)
            : undefined;
          if (tools && !reason)
            for (const t of tools.tools) ownTools.add(ownName(t.name));
          const prompt = assignmentPrompt(
            input.work,
            undefined,
            Object.fromEntries(
              (reason ? [] : (tools?.tools ?? [])).map((t) => [
                t.name,
                ownName(t.name),
              ]),
            ),
          );
          input.onTranscript?.({ kind: 'user', text: prompt });
          if (tools)
            input.onInterlockTools?.({
              state: reason ? 'unavailable' : 'attached',
              tools: tools.tools.map((t) => t.name),
              ...(reason ? { reason } : {}),
            });
          yield {
            type: 'user' as const,
            message: {
              role: 'user' as const,
              content: prompt,
            },
            parent_tool_use_id: null,
            session_id: input.sessionId ?? '',
          };
          yield* messages;
        })(),
        options: {
          spawnClaudeCodeProcess: (options) => {
            owned = spawnManagedProcess(options.command, options.args, {
              cwd: options.cwd,
              env: options.env,
            });
            owned.child.stderr.on('data', (chunk: Buffer) => {
              stderrTail = (stderrTail + chunk.toString('utf8')).slice(-2000);
            });
            return owned.child;
          },
          pathToClaudeCodeExecutable: input.command,
          cwd: input.cwd,
          // Added to the user's configured MCP servers, not replacing them.
          ...(tools
            ? {
                mcpServers: {
                  [serverName]: interlockServer(
                    tools,
                    abortController.signal,
                    version,
                  ),
                },
              }
            : {}),
          ...(input.profile.model ? { model: input.profile.model } : {}),
          ...(input.profile.effort
            ? {
                effort: input.profile.effort as
                  'low' | 'medium' | 'high' | 'xhigh' | 'max',
              }
            : {}),
          ...(input.sessionId ? { resume: input.sessionId } : {}),
          abortController,
          settingSources: ['user', 'project', 'local'],
          // Policy paths resolve from the session directory, so Bash returns there.
          env: {
            ...process.env,
            ...(input.permissionPolicy
              ? { CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR: '1' }
              : {}),
          },
          permissionMode:
            input.profile.permissions === 'read-only'
              ? 'plan'
              : input.profile.permissions === 'full-access'
                ? 'bypassPermissions'
                : 'default',
          ...(input.profile.permissions === 'full-access'
            ? { allowDangerouslySkipPermissions: true }
            : {}),
          permissionPrompts: 'host',
          outputFormat: {
            type: 'json_schema',
            schema: resultEnvelope(input.work),
          },
          canUseTool: async (name, parameters) => {
            taskStarted = true;
            // StructuredOutput carries the assignment's json_schema result.
            if (name === 'StructuredOutput')
              return { behavior: 'allow', updatedInput: parameters };
            // Interlock's own tools, confirmed attached, never ask: the
            // workflow's author granted the tool steps they run.
            if (ownTools.has(name))
              return { behavior: 'allow', updatedInput: parameters };
            if (tools && name.startsWith(ownName('')))
              return {
                behavior: 'deny',
                message: 'Interlock tools are unavailable in this session',
              };
            if (
              input.profile.permissions === 'read-only' &&
              !readOnlyTools.has(name)
            )
              return {
                behavior: 'deny',
                message: 'This Interlock profile is read-only',
              };
            if (name === 'AskUserQuestion') {
              const questions = Array.isArray(parameters.questions)
                ? parameters.questions
                : [];
              const answer = await input.request({
                kind: 'question',
                title: 'Claude Code needs your input',
                detail: '',
                questions: questions.map((q: any) => ({
                  id: q.question,
                  text: q.question,
                  options: q.options?.map((o: any) => o.label),
                  multiple: !!q.multiSelect,
                  allowOther: true,
                })),
              });
              return {
                behavior: 'allow',
                updatedInput: {
                  ...parameters,
                  answers: Object.fromEntries(
                    Object.entries(answer.answers ?? {}).map(
                      ([key, values]) => [key, values.join(', ')],
                    ),
                  ),
                },
              };
            }
            const answer = await input.request({
              kind: 'permission',
              title: `Claude Code requests ${name}`,
              detail: JSON.stringify(parameters, null, 2),
              action: claudeAction(name, parameters, input.cwd),
            });
            return answer.allow
              ? { behavior: 'allow', updatedInput: parameters }
              : {
                  behavior: 'deny',
                  message: 'User denied this action in Interlock',
                };
          },
          // Read-only profiles also constrain calls that native rules would auto-approve.
          ...(input.profile.permissions === 'read-only'
            ? {
                hooks: {
                  PreToolUse: [
                    {
                      hooks: [
                        async (event: any) =>
                          readOnlyTools.has(event.tool_name)
                            ? {}
                            : {
                                hookSpecificOutput: {
                                  hookEventName: 'PreToolUse',
                                  permissionDecision: 'deny' as const,
                                  permissionDecisionReason:
                                    'This Interlock profile is read-only',
                                },
                              },
                      ],
                    },
                  ],
                },
              }
            : {}),
        },
      });
      for await (const message of stream) {
        // A result that arrives after a stop is returned; the host decides.
        if (input.signal.aborted && message.type !== 'result')
          throw new Error('Execution stopped');
        if (message.type === 'system' && message.subtype === 'init') {
          if (input.sessionId && message.session_id !== input.sessionId)
            throw new Error(
              'Claude Code did not resume the required native session',
            );
          capturedSessionId = message.session_id;
          input.onSession(message.session_id, message.model);
          input.onMessageChannel?.((text) =>
            messages.send({
              type: 'user',
              message: { role: 'user', content: text },
              parent_tool_use_id: null,
              session_id: message.session_id,
              client_composed: true,
              priority: 'next',
              origin: { kind: 'human' },
            }),
          );
        }
        if (message.type === 'user') {
          for (const block of typeof message.message.content === 'string'
            ? []
            : message.message.content) {
            if (block.type === 'tool_result')
              input.onTranscript?.({
                kind: 'tool_result',
                callId: block.tool_use_id,
                key: `result:${block.tool_use_id}`,
                text: transcriptText(block.content),
              });
          }
        }
        if (message.type === 'auth_status') {
          if (message.error) authError = message.error;
          else if (!message.isAuthenticating) authError = undefined;
          continue;
        }
        if (message.type === 'assistant') {
          const text = message.message.content
            .filter((b) => b.type === 'text')
            .map((b) => b.text)
            .join('\n')
            .trim();
          if (text) lastAssistantText = text.slice(0, 2000);
          if (message.error === 'model_not_found') modelRefused = true;
          else if (
            message.error === 'authentication_failed' ||
            message.error === 'oauth_org_not_allowed' ||
            message.error === 'cloud_credential_error'
          )
            authError = text || message.error;
          else if (!message.error) taskStarted = true;
          const usage = streamedUsage(message.message);
          if (usage) input.onUsage?.(usage, 'attempt');
          for (const [index, block] of message.message.content.entries()) {
            if (block.type === 'text')
              input.onTranscript?.({
                kind: 'assistant',
                text: block.text,
                key: `assistant:${message.uuid}:${index}`,
              });
            if (block.type === 'tool_use') {
              input.onTranscript?.({
                kind: 'tool_call',
                tool: block.name,
                callId: block.id,
                key: `call:${block.id}`,
                text: transcriptText(block.input),
              });
              taskStarted = true;
              input.onProgress(`Using ${block.name}`);
            }
          }
        }
        if (message.type !== 'result') continue;
        const resultDetail =
          ('result' in message && typeof message.result === 'string'
            ? message.result.trim()
            : '') ||
          ('errors' in message && Array.isArray(message.errors)
            ? message.errors.join('; ').trim()
            : '') ||
          lastAssistantText ||
          '';
        if (message.subtype !== 'success' && modelRefused && !taskStarted)
          throw new HarnessModelError(
            'Claude Code rejected the selected model (model_not_found)',
          );
        if (message.subtype !== 'success') {
          if (
            !taskStarted &&
            (authError ||
              ('api_error_status' in message &&
                message.api_error_status === 401) ||
              isAuthFailure(resultDetail))
          )
            throw new HarnessAuthError(
              `Claude Code authentication failed: ${(authError ?? resultDetail).slice(0, 2000)}`,
            );
          throw new HarnessResultError(
            `Claude Code ended with ${message.subtype}${'errors' in message ? ': ' + message.errors.join('; ').slice(0, 2000) : ''}`,
          );
        }
        if (message.is_error) {
          if (
            !taskStarted &&
            (authError ||
              message.api_error_status === 401 ||
              isAuthFailure(resultDetail))
          )
            throw new HarnessAuthError(
              `Claude Code authentication failed: ${(authError ?? resultDetail).slice(0, 2000)}`,
            );
          throw new HarnessResultError(
            `Claude Code returned an error: ${(resultDetail || 'unknown error').slice(0, 2000)}`,
          );
        }
        const envelope = message.structured_output;
        if (
          !envelope ||
          typeof envelope !== 'object' ||
          !Object.hasOwn(envelope, 'result')
        ) {
          if (!taskStarted && (authError || message.api_error_status === 401))
            throw new HarnessAuthError(
              `Claude Code authentication failed: ${(authError ?? resultDetail).slice(0, 2000)}`,
            );
          throw new HarnessResultError(
            'Claude Code completed without a structured assignment result',
          );
        }
        const usage: ModelUsage[] = Object.entries(message.modelUsage).map(
          ([model, u]) => ({
            provider:
              u.provider === 'firstParty'
                ? 'anthropic'
                : (u.provider ?? 'unknown'),
            model,
            inputTokens:
              u.inputTokens +
              u.cacheReadInputTokens +
              u.cacheCreationInputTokens,
            outputTokens: u.outputTokens,
            cachedInputTokens: u.cacheReadInputTokens,
            cacheWriteInputTokens: u.cacheCreationInputTokens,
            ...(u.thinkingTokens !== undefined
              ? { reasoningOutputTokens: u.thinkingTokens }
              : {}),
            ...(u.costBasis !== 'unknown' &&
            Number.isSafeInteger(Math.round(u.costUSD * 1e6))
              ? {
                  cost: {
                    amountMicros: Math.round(u.costUSD * 1e6),
                    currency: 'USD',
                    source: 'Claude Code estimated usage',
                  },
                }
              : {}),
          }),
        );
        return {
          output: jsonSchema.parse(
            (envelope as Record<string, unknown>).result,
          ),
          usage,
          resumeCommand: capturedSessionId
            ? `claude resume ${capturedSessionId}`
            : undefined,
        };
      }
      if (!taskStarted && authError)
        throw new HarnessAuthError(
          `Claude Code authentication failed: ${authError.slice(0, 2000)}`,
        );
      const stderrAuth = !taskStarted ? authLine(stderrTail) : undefined;
      if (stderrAuth)
        throw new HarnessAuthError(
          `Claude Code authentication failed: ${stderrAuth}`,
        );
      throw new Error('Claude Code ended without an assignment result');
    } catch (error) {
      if (error instanceof HarnessAuthError) throw error;
      if (
        !input.signal.aborted &&
        !taskStarted &&
        !(error instanceof HarnessModelError) &&
        isAuthFailure(error)
      )
        throw new HarnessAuthError(
          error instanceof Error ? error.message : String(error),
        );
      if (
        !input.signal.aborted &&
        !taskStarted &&
        !(error instanceof HarnessModelError) &&
        !(error instanceof HarnessResultError)
      ) {
        const stderrAuth = authLine(stderrTail);
        if (stderrAuth)
          throw new HarnessAuthError(
            `Claude Code authentication failed: ${stderrAuth}`,
          );
      }
      if (
        !taskStarted &&
        error instanceof HarnessResultError &&
        isModelRefusal(error)
      )
        throw new HarnessModelError(
          error instanceof Error ? error.message : String(error),
        );
      throw error;
    } finally {
      input.onMessageChannel?.(undefined);
      messages.close();
      input.signal.removeEventListener('abort', abort);
      stream?.close();
      await owned?.close();
    }
  },
};

/** Extract only the matching authentication error line(s) from stderr. */
function authLine(stderr: string): string | undefined {
  const lines = stderr
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && isAuthFailure(line));
  return lines.length ? lines.slice(-2).join(' ').slice(0, 400) : undefined;
}

/**
 * Why this session's Interlock server is not usable, or undefined when Claude
 * Code reports it connected. A server the user configured under the same name
 * reports another version or source, so it is never mistaken for Interlock's.
 */
async function serverProblem(
  status: () => Promise<
    {
      name: string;
      status: string;
      error?: string;
      serverInfo?: { version: string };
      source?: string;
    }[]
  >,
  version: string,
) {
  try {
    for (let attempt = 0; attempt < 50; attempt++) {
      const server = (await status()).find((s) => s.name === serverName);
      if (!server) return `Claude Code did not list the ${serverName} server`;
      if (server.status === 'pending') {
        await new Promise((resolve) => setTimeout(resolve, 200));
        continue;
      }
      if (server.status !== 'connected')
        return `${serverName} is ${server.status}${server.error ? `: ${server.error.slice(0, 200)}` : ''}`;
      return server.serverInfo?.version === version &&
        (server.source === undefined || server.source === 'sdk')
        ? undefined
        : `another MCP server named ${serverName} replaced Interlock's`;
    }
    return `${serverName} did not connect in time`;
  } catch (error) {
    return `could not read MCP server status: ${(error instanceof Error ? error.message : String(error)).slice(0, 200)}`;
  }
}
