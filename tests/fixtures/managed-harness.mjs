#!/usr/bin/env node
// Deterministic native-protocol stand-in. Never invokes a model or executes a tool.
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
if (process.argv.includes('--version')) {
  console.log('test-harness 1.0');
  process.exit(0);
}
if (process.argv.includes('generate-json-schema')) {
  // The protocol schema probe for Codex dynamic tools.
  const { mkdirSync, writeFileSync } = await import('node:fs');
  const out = process.argv[process.argv.indexOf('--out') + 1];
  mkdirSync(`${out}/v2`, { recursive: true });
  writeFileSync(
    `${out}/v2/ThreadStartParams.json`,
    JSON.stringify({ properties: { dynamicTools: {} } }),
  );
  writeFileSync(`${out}/ServerRequest.json`, '{"enum":["item/tool/call"]}');
  process.exit(0);
}
const codex = process.argv.includes('app-server');
const send = (value) => process.stdout.write(JSON.stringify(value) + '\n');
function flag(name) {
  const equals = process.argv.find((value) => value.startsWith(name + '='));
  const index = process.argv.indexOf(name);
  return equals
    ? equals.slice(name.length + 1)
    : index >= 0
      ? process.argv[index + 1]
      : undefined;
}
let session = flag('--resume') ?? randomUUID();
async function diagnostics() {
  await new Promise((resolve) =>
    process.stderr.write('test diagnostic\n'.repeat(300000), resolve),
  );
}
if (flag('--model') === 'diagnostic-flood') await diagnostics();
let waiting = false,
  model = 'test-model';
let awaitingGuidance = false;
let encodedResult = false;
let experimental = false;
// Interlock tool results and whether a credential reached this process.
const extra = {};
const leak = () =>
  'INTERLOCK_TOOL_TOKEN' in process.env ||
  Object.values(process.env).some((v) => v?.includes('claim-token'));
// Claude Code's calls to the host's in-process MCP server.
const mcp = (id, body) =>
  send({
    type: 'control_request',
    request_id: id,
    request: {
      subtype: 'mcp_message',
      server_name: 'interlock_assignment',
      message: { jsonrpc: '2.0', ...body },
    },
  });
let statusRequest;
let preToolUseCallbackId;
const ownCall = {
  name: 'save_memory_note',
  arguments: { content: 'Fixture note' },
};
const end = (allowed) => {
  if (model === 'wait') return;
  if (
    model === 'auth-failed' ||
    model === 'auth-401-result' ||
    model === 'auth-until-signed-in' ||
    model === 'auth-plain-prose' ||
    model === 'late-auth-failed'
  ) {
    const signedIn =
      model === 'auth-until-signed-in' &&
      existsSync(join(process.cwd(), '.signed-in'));
    if (!signedIn) {
      if (codex) {
        // Real codex app-server emits userMessage items before calling the API.
        send({
          method: 'item/started',
          params: {
            threadId: session,
            turnId: 'turn',
            item: { type: 'userMessage', id: 'user-1' },
          },
        });
        send({
          method: 'item/completed',
          params: {
            threadId: session,
            turnId: 'turn',
            item: { type: 'userMessage', id: 'user-1' },
          },
        });
        send({
          method: 'turn/completed',
          params: {
            threadId: session,
            turn: {
              id: 'turn',
              status: 'failed',
              error: {
                message:
                  '401 Unauthorized: Not logged in. Please run codex login.',
              },
            },
          },
        });
      } else if (model === 'auth-plain-prose') {
        send({
          type: 'assistant',
          session_id: session,
          message: {
            role: 'assistant',
            content: [
              {
                type: 'text',
                text: 'The service returned 401 Unauthorized (Invalid API key).',
              },
            ],
          },
        });
        send({
          type: 'result',
          subtype: 'success',
          session_id: session,
          is_error: false,
          result: 'The service returned 401 Unauthorized (Invalid API key).',
        });
      } else if (model === 'late-auth-failed') {
        send({
          type: 'assistant',
          session_id: session,
          message: {
            role: 'assistant',
            content: [{ type: 'text', text: 'Working on the task...' }],
          },
        });
        send({
          type: 'result',
          subtype: 'success',
          session_id: session,
          is_error: true,
          api_error_status: 401,
          result: 'OAuth token has expired · Please run /login',
        });
      } else if (model === 'auth-401-result') {
        send({
          type: 'result',
          subtype: 'success',
          session_id: session,
          is_error: true,
          api_error_status: 401,
          result: 'Not logged in · Please run /login',
        });
      } else {
        send({
          type: 'assistant',
          session_id: session,
          error: 'authentication_failed',
          message: {
            role: 'assistant',
            content: [
              { type: 'text', text: 'Invalid API key · Please run /login' },
            ],
          },
        });
        send({
          type: 'result',
          subtype: 'success',
          session_id: session,
          is_error: true,
          result: 'Invalid API key · Please run /login',
        });
      }
      return;
    }
  }
  if (model === 'model-refusal' || model === 'late-model-refusal') {
    if (codex) {
      if (model === 'late-model-refusal')
        send({
          method: 'item/started',
          params: {
            threadId: session,
            turnId: 'turn',
            item: { type: 'commandExecution', id: 'action' },
          },
        });
      send({
        method: 'turn/completed',
        params: {
          threadId: session,
          turn: {
            id: 'turn',
            status: 'failed',
            error: {
              message: 'The requested model does not exist (model_not_found)',
            },
          },
        },
      });
    } else {
      send({
        type: 'assistant',
        session_id: session,
        error: 'model_not_found',
        message: {
          role: 'assistant',
          content: [{ type: 'text', text: 'Model not found' }],
        },
      });
      send({
        type: 'result',
        subtype: 'error_during_execution',
        session_id: session,
        is_error: true,
        errors: ['model_not_found'],
      });
    }
    return;
  }
  const result = { result: { ok: allowed, ...extra } };
  if (codex && encodedResult) {
    result.result = JSON.stringify(result.result);
    if (model === 'schema-fallback') result.result += ' take';
  }
  if (codex) {
    send({
      method: 'thread/tokenUsage/updated',
      params: {
        threadId: session,
        turnId: 'turn',
        tokenUsage: {
          total: {
            inputTokens: 13,
            cachedInputTokens: 2,
            outputTokens: 4,
            reasoningOutputTokens: 1,
          },
        },
      },
    });
    send({
      method: 'item/completed',
      params: {
        threadId: session,
        turnId: 'turn',
        item: {
          id: 'answer',
          type: 'agentMessage',
          text: JSON.stringify(result),
        },
      },
    });
    send({
      method: 'turn/completed',
      params: { threadId: session, turn: { id: 'turn', status: 'completed' } },
    });
  } else
    send({
      type: 'result',
      subtype: 'success',
      session_id: session,
      is_error: false,
      num_turns: 1,
      structured_output: result,
      total_cost_usd: 0.00004,
      usage: { input_tokens: 10, output_tokens: 4 },
      modelUsage: {
        'test-model': {
          inputTokens: 10,
          outputTokens: 4,
          cacheReadInputTokens: 2,
          cacheCreationInputTokens: 1,
          thinkingTokens: 1,
          costUSD: 0.00004,
          provider: 'firstParty',
          costBasis: 'list',
        },
      },
    });
};
for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line);
  if (codex) {
    if (message.method === 'initialize') {
      experimental = message.params.capabilities?.experimentalApi === true;
      send({ id: message.id, result: { userAgent: 'test' } });
    }
    if (message.method === 'model/list') {
      send({
        id: message.id,
        result: {
          data: [
            {
              model: message.params.cursor ? 'fixture-fast' : 'fixture-model',
              supportedReasoningEfforts: [
                { reasoningEffort: 'low' },
                { reasoningEffort: 'high' },
              ],
              defaultReasoningEffort: 'high',
              displayName: message.params.cursor
                ? 'Fixture Fast'
                : 'Fixture Model',
            },
          ],
          nextCursor: message.params.cursor ? null : 'page-two',
        },
      });
    }
    if (['thread/start', 'thread/resume'].includes(message.method)) {
      if (
        message.method === 'thread/resume' &&
        message.params.excludeTurns !== true
      ) {
        send({
          id: message.id,
          error: {
            code: -32602,
            message: 'Resume requested the full thread history',
          },
        });
        continue;
      }
      if (message.method === 'thread/start' && 'excludeTurns' in message.params)
        throw Error('excludeTurns only applies to resume');
      model = message.params.model ?? model;
      session = message.params.threadId ?? session;
      if (model.startsWith('permissions-')) {
        const mode = model.slice('permissions-'.length);
        const expectedSandbox =
          mode === 'read-only'
            ? 'read-only'
            : mode === 'full-access'
              ? 'danger-full-access'
              : 'workspace-write';
        const expectedApprovals = mode === 'standard' ? 'untrusted' : 'never';
        if (
          message.params.writableRoots !== undefined ||
          message.params.sandbox !== expectedSandbox ||
          message.params.approvalPolicy !== expectedApprovals
        )
          throw Error('Unexpected native Codex permission configuration');
      }
      if (model === 'diagnostic-flood') await diagnostics();
      if (model === 'unknown-model') {
        if (!message.params.dynamicTools)
          throw Error('An unrelated error must not retry without tools');
        send({
          id: message.id,
          error: { code: -32600, message: 'model unknown-model not found' },
        });
        continue;
      }
      if (message.params.dynamicTools && model === 'no-dynamic-tools') {
        send({
          id: message.id,
          error: { code: -32600, message: 'dynamicTools is not supported' },
        });
        continue;
      }
      if (
        model === 'interlock-tools' &&
        (!experimental ||
          message.params.dynamicTools?.[0]?.name !==
            `interlock_${ownCall.name}`)
      )
        throw Error('Interlock dynamic tools were not attached');
      send({
        id: message.id,
        result: {
          thread: { id: message.params.threadId ?? session },
          model,
          modelProvider: 'openai',
        },
      });
    }
    if (message.method === 'turn/start') {
      encodedResult =
        message.params.outputSchema?.properties?.result?.type === 'string' &&
        message.params.input[0].text.includes(
          'JSON-encoded string of your assignment result',
        );
      if (model === 'schema-fallback') {
        if (!encodedResult || !message.params.input[0].text.includes('"allOf"'))
          throw Error(
            'Unsupported contract was not retained in the encoded-result prompt',
          );
      }
      if (model === 'effort-check' && message.params.effort !== 'high')
        throw Error('Missing native Codex effort');
      if (message.params.outputSchema?.properties?.result === undefined)
        throw Error('Missing result schema');
      send({
        id: message.id,
        result: { turn: { id: 'turn', status: 'inProgress' } },
      });
      if (model === 'transcript-steer') {
        send({
          method: 'item/started',
          params: {
            threadId: session,
            turnId: 'turn',
            item: {
              id: 'checks',
              type: 'commandExecution',
              command: 'pnpm test',
            },
          },
        });
        continue;
      }
      if (
        model === 'auth-failed' ||
        model === 'auth-401-result' ||
        model === 'auth-until-signed-in' ||
        model === 'auth-plain-prose' ||
        model === 'late-auth-failed'
      ) {
        end(true);
        continue;
      }
      if (model === 'model-refusal') {
        end(false);
        continue;
      }
      if (model === 'interlock-tools') {
        extra.prompt = message.params.input[0].text.includes(ownCall.name);
        extra.leak = leak();
        // A call that names no thread is refused before the real one.
        send({
          id: 902,
          method: 'item/tool/call',
          params: {
            callId: 'stray',
            tool: `interlock_${ownCall.name}`,
            arguments: ownCall.arguments,
          },
        });
        continue;
      }
      if (model === 'interlock-tools-resume') {
        extra.prompt = message.params.input[0].text.includes(ownCall.name);
        send({
          id: 901,
          method: 'item/tool/call',
          params: {
            threadId: session,
            turnId: 'turn',
            callId: 'own',
            tool: `interlock_${ownCall.name}`,
            arguments: ownCall.arguments,
          },
        });
        continue;
      }
      if (model === 'no-dynamic-tools') {
        extra.prompt = message.params.input[0].text.includes(ownCall.name);
        end(true);
        continue;
      }
      if (model === 'permissions-full-access') {
        end(true);
        continue;
      }
      if (model === 'foreign-event')
        send({
          method: 'turn/completed',
          params: {
            threadId: 'foreign',
            turn: { id: 'foreign-turn', status: 'failed' },
          },
        });
      const file = model.startsWith('file-');
      if (model === 'file-approval')
        send({
          method: 'item/started',
          params: {
            threadId: session,
            turnId: 'turn',
            item: {
              id: 'tool',
              type: 'fileChange',
              changes: [
                {
                  path: 'example.txt',
                  kind: { type: 'update' },
                  diff: '-old\n+new',
                },
              ],
            },
          },
        });
      send({
        id: 900,
        method:
          model === 'secret-question'
            ? 'item/tool/requestUserInput'
            : file
              ? 'item/fileChange/requestApproval'
              : 'item/commandExecution/requestApproval',
        params: {
          threadId: session,
          turnId: 'turn',
          itemId: 'tool',
          ...(model === 'secret-question'
            ? {
                questions: [
                  {
                    id: 'key',
                    question: 'Enter a token',
                    isSecret: true,
                    options: null,
                    isOther: false,
                  },
                ],
              }
            : file
              ? {
                  reason: 'Update example file',
                  ...(model === 'file-grant' ? { grantRoot: '/private' } : {}),
                }
              : { command: 'test command' }),
        },
      });
      waiting = true;
    }
    if (message.id === 902) {
      if (!message.error) throw Error('A call outside the thread was answered');
      extra.strayRefused = true;
      send({
        id: 901,
        method: 'item/tool/call',
        params: {
          threadId: session,
          turnId: 'turn',
          callId: 'own',
          tool: `interlock_${ownCall.name}`,
          arguments: ownCall.arguments,
        },
      });
    }
    if (message.id === 901 && message.result) {
      extra.tool = message.result.contentItems[0].text;
      end(message.result.success);
    }
    if (message.id === 900 && message.result && waiting) {
      waiting = false;
      end(message.result.decision === 'accept');
    }
    if (message.method === 'turn/interrupt') {
      send({ id: message.id, result: {} });
      send({
        method: 'turn/completed',
        params: { turn: { id: 'turn', status: 'interrupted' } },
      });
    }
    if (message.method === 'turn/steer') {
      if (
        message.params.expectedTurnId !== 'turn' ||
        message.params.threadId !== session
      )
        throw Error('Incorrect steering identity');
      send({ id: message.id, result: { turnId: 'turn' } });
      send({
        method: 'item/completed',
        params: {
          threadId: session,
          turnId: 'turn',
          item: {
            id: 'checks',
            type: 'commandExecution',
            command: 'pnpm test',
            aggregatedOutput: 'Checks passed',
            exitCode: 0,
            status: 'completed',
          },
        },
      });
      end(true);
    }
  } else {
    if (message.request?.subtype === 'mcp_status') {
      if (flag('--model') === 'interlock-tools-failed')
        send({
          type: 'control_response',
          response: {
            subtype: 'success',
            request_id: message.request_id,
            response: {
              mcpServers: [
                {
                  name: 'interlock_assignment',
                  status: 'failed',
                  error: 'fixture failure',
                },
              ],
            },
          },
        });
      else {
        // Connect to the server to learn what it reports, as the CLI would.
        statusRequest = message.request_id;
        mcp('status-init', {
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-06-18',
            capabilities: {},
            clientInfo: { name: 'fixture', version: '1' },
          },
        });
      }
      continue;
    }
    if (
      message.type === 'control_response' &&
      message.response.request_id === 'status-init'
    ) {
      send({
        type: 'control_response',
        response: {
          subtype: 'success',
          request_id: statusRequest,
          response: {
            mcpServers: [
              {
                name: 'interlock_assignment',
                status: 'connected',
                serverInfo:
                  message.response.response.mcp_response.result.serverInfo,
                source: 'sdk',
              },
            ],
          },
        },
      });
      continue;
    }
    if (message.type === 'control_request') {
      if (message.request?.subtype === 'initialize') {
        preToolUseCallbackId =
          message.request?.hooks?.PreToolUse?.[0]?.hookCallbackIds?.[0];
      }
      send({
        type: 'control_response',
        response: {
          subtype: 'success',
          request_id: message.request_id,
          response: {
            commands: [],
            agents: [],
            models: [
              {
                value: 'fixture-model',
                supportsEffort: true,
                supportedEffortLevels: ['low', 'high'],
                displayName: 'Fixture Model',
                description: 'Native catalog fixture',
              },
            ],
            account: {},
            output_style: 'default',
            available_output_styles: [],
          },
        },
      });
    }
    if (message.type === 'user') {
      if (awaitingGuidance) {
        awaitingGuidance = false;
        send({
          type: 'user',
          uuid: randomUUID(),
          session_id: session,
          parent_tool_use_id: null,
          message: {
            role: 'user',
            content: [
              {
                type: 'tool_result',
                tool_use_id: 'checks',
                content: 'Checks passed',
              },
            ],
          },
        });
        send({
          type: 'assistant',
          uuid: randomUUID(),
          session_id: session,
          parent_tool_use_id: null,
          message: {
            role: 'assistant',
            content: [{ type: 'text', text: 'Using your guidance.' }],
          },
        });
        model = 'test-model';
        end(true);
        continue;
      }
      if (process.argv.includes('--strict-mcp-config'))
        throw Error('Discovery must not send a user message');
      model = flag('--model') ?? model;
      if (model === 'effort-check' && flag('--effort') !== 'high')
        throw Error('Missing native Claude effort');
      send({
        type: 'system',
        subtype: 'init',
        session_id: session,
        model,
        tools: ['Bash'],
        mcp_servers: [],
        skills: [],
        apiKeySource: 'none',
        permissionMode: 'default',
      });
      if (model === 'large-assistant-event') {
        send({
          type: 'assistant',
          uuid: randomUUID(),
          session_id: session,
          parent_tool_use_id: null,
          message: {
            role: 'assistant',
            content: [{ type: 'text', text: 'é'.repeat(1500000) }],
          },
        });
        end(true);
        continue;
      }
      if (model === 'transcript-message') {
        awaitingGuidance = true;
        send({
          type: 'assistant',
          uuid: randomUUID(),
          session_id: session,
          parent_tool_use_id: null,
          message: {
            role: 'assistant',
            content: [
              {
                type: 'tool_use',
                id: 'checks',
                name: 'Bash',
                input: { command: 'pnpm test' },
              },
            ],
          },
        });
        continue;
      }
      if (
        model === 'auth-failed' ||
        model === 'auth-401-result' ||
        model === 'auth-until-signed-in' ||
        model === 'auth-plain-prose' ||
        model === 'late-auth-failed'
      ) {
        end(true);
        continue;
      }
      if (model === 'model-refusal') {
        end(false);
        continue;
      }
      if (model === 'interlock-tools' || model === 'interlock-tools-failed') {
        // The CLI asks the host first, then calls the in-process MCP server.
        extra.leak = leak();
        send({
          type: 'control_request',
          request_id: 'own-permission',
          request: {
            subtype: 'can_use_tool',
            tool_name: `mcp__interlock_assignment__${ownCall.name}`,
            input: ownCall.arguments,
            tool_use_id: 'own',
          },
        });
        continue;
      }
      if (model === 'read-only-structured-output') {
        if (!preToolUseCallbackId)
          throw Error('Missing PreToolUse hook callback in read-only mode');
        send({
          type: 'control_request',
          request_id: 'ro-hook-bash',
          request: {
            subtype: 'hook_callback',
            callback_id: preToolUseCallbackId,
            input: {
              hook_event_name: 'PreToolUse',
              tool_name: 'Bash',
              tool_input: { command: 'git diff' },
            },
            tool_use_id: 'ro-bash',
          },
        });
        continue;
      }
      if (model.startsWith('permissions-')) {
        const mode = model.slice('permissions-'.length);
        const expected =
          mode === 'read-only'
            ? 'plan'
            : mode === 'full-access'
              ? 'bypassPermissions'
              : 'default';
        if (
          process.argv.includes('--add-dir') ||
          flag('--permission-mode') !== expected
        )
          throw Error('Unexpected native Claude permission configuration');
      }
      if (flag('--permission-mode') === 'bypassPermissions') {
        if (
          !process.argv.some(
            (value) =>
              value === '--allow-dangerously-skip-permissions' ||
              value === '--allow-dangerously-skip-permissions=true',
          )
        )
          throw Error('Missing explicit bypass enablement');
        end(true);
        continue;
      }
      send({
        type: 'control_request',
        request_id: 'permission',
        request: {
          subtype: 'can_use_tool',
          tool_name: 'Bash',
          input: { command: 'test command' },
          tool_use_id: 'tool',
        },
      });
      waiting = true;
    }
    if (
      message.type === 'control_response' &&
      message.response.request_id === 'own-permission'
    ) {
      const behavior = message.response.response?.behavior;
      // An unconfirmed server's tools are refused, not offered for approval.
      if (model === 'interlock-tools-failed') end(behavior === 'deny');
      else if (behavior !== 'allow')
        throw Error('Interlock tool was not allowed');
      else mcp('own-call', { id: 2, method: 'tools/call', params: ownCall });
    }
    if (
      message.type === 'control_response' &&
      message.response.request_id === 'own-call'
    ) {
      const reply = message.response.response.mcp_response.result;
      extra.tool = reply.content[0].text;
      end(!reply.isError);
    }
    if (
      message.type === 'control_response' &&
      message.response.request_id === 'ro-hook-bash'
    ) {
      extra.bashHookDenied =
        message.response.response?.hookSpecificOutput?.permissionDecision ===
        'deny';
      send({
        type: 'control_request',
        request_id: 'ro-canuse-bash',
        request: {
          subtype: 'can_use_tool',
          tool_name: 'Bash',
          input: { command: 'git diff' },
          tool_use_id: 'ro-bash',
        },
      });
    }
    if (
      message.type === 'control_response' &&
      message.response.request_id === 'ro-canuse-bash'
    ) {
      extra.bashCanUseDenied = message.response.response?.behavior === 'deny';
      send({
        type: 'control_request',
        request_id: 'ro-hook-structured',
        request: {
          subtype: 'hook_callback',
          callback_id: preToolUseCallbackId,
          input: {
            hook_event_name: 'PreToolUse',
            tool_name: 'StructuredOutput',
            tool_input: { result: { ok: true } },
          },
          tool_use_id: 'ro-structured',
        },
      });
    }
    if (
      message.type === 'control_response' &&
      message.response.request_id === 'ro-hook-structured'
    ) {
      extra.structuredHookAllowed =
        message.response.response?.hookSpecificOutput?.permissionDecision !==
        'deny';
      send({
        type: 'control_request',
        request_id: 'ro-canuse-structured',
        request: {
          subtype: 'can_use_tool',
          tool_name: 'StructuredOutput',
          input: { result: { ok: true } },
          tool_use_id: 'ro-structured',
        },
      });
    }
    if (
      message.type === 'control_response' &&
      message.response.request_id === 'ro-canuse-structured'
    ) {
      extra.structuredCanUseAllowed =
        message.response.response?.behavior === 'allow';
      end(
        Boolean(
          extra.bashHookDenied &&
          extra.bashCanUseDenied &&
          extra.structuredHookAllowed &&
          extra.structuredCanUseAllowed,
        ),
      );
    }
    if (
      message.type === 'control_response' &&
      message.response.request_id === 'permission' &&
      waiting
    ) {
      waiting = false;
      end(message.response.response?.behavior === 'allow');
    }
  }
}
