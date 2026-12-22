import { VERSION } from '@interlock/core/version';
import { type ModelUsage } from '@interlock/core';
import {
  HarnessAuthError,
  HarnessResultError,
  HarnessModelError,
  HarnessRequestError,
  isAuthFailure,
  isModelRefusal,
  assignmentPrompt,
  type HarnessAdapter,
  type HarnessRun,
} from './contracts.js';
import {
  detectExecutable,
  findExecutable,
  JsonLinesProcess,
} from './process.js';
import { codexAction } from './permissionPolicy.js';
import { transcriptText } from './transcriptEvents.js';
import { codexResult } from './codexResult.js';
import { prefixedToolName } from './interlockTools.js';
import {
  codexDynamicTools,
  dynamicToolResult,
  dynamicToolSpecs,
} from './codexTools.js';

export const codexAdapter: HarnessAdapter = {
  id: 'codex',
  available: (override) => !!findExecutable('codex', override),
  detect: (override) => detectExecutable('codex', override),
  async models(input) {
    const rpc = new JsonLinesProcess(
      input.command,
      ['app-server', '--listen', 'stdio://'],
      input.cwd,
    );
    const abort = () => {
      void rpc.close().catch(() => {});
    };
    input.signal.addEventListener('abort', abort, { once: true });
    try {
      if (input.signal.aborted) throw input.signal.reason;
      await rpc.request('initialize', {
        clientInfo: { name: 'interlock', version: VERSION },
        capabilities: { experimentalApi: false },
      });
      rpc.send({ method: 'initialized' });
      const models = [];
      const cursors = new Set<string>();
      let cursor: string | undefined;
      do {
        const page = await rpc.request('model/list', {
          limit: 100 - models.length,
          includeHidden: false,
          ...(cursor ? { cursor } : {}),
        });
        if (!Array.isArray(page.data))
          throw new Error('Codex returned an invalid model catalog');
        models.push(
          ...page.data.slice(0, 100 - models.length).map((m: any) => ({
            id: m.model,
            name: m.displayName ?? m.model,
            description: m.description,
            ...(Array.isArray(m.supportedReasoningEfforts)
              ? {
                  effortLevels: m.supportedReasoningEfforts
                    .map((e: any) => e.reasoningEffort)
                    .filter((e: unknown): e is string => typeof e === 'string'),
                }
              : {}),
            ...(typeof m.defaultReasoningEffort === 'string'
              ? { defaultEffort: m.defaultReasoningEffort }
              : {}),
          })),
        );
        cursor = page.nextCursor || undefined;
        if (cursor && cursors.has(cursor))
          throw new Error('Codex model catalog repeated its cursor');
        if (cursor) cursors.add(cursor);
      } while (cursor && models.length < 100 && cursors.size < 10);
      return { models, truncated: !!cursor };
    } finally {
      input.signal.removeEventListener('abort', abort);
      await rpc.close();
    }
  },
  recordsPrompt: true,
  async run(input: HarnessRun) {
    const resultFormat = codexResult(input.work);
    let taskStarted = false;
    // Interlock's tools need Codex's experimental dynamic tools, attached when
    // a thread starts. Without them the session runs as it always has.
    // `tools` are answered; `advertise` says they are attached to this thread
    // and described in the prompt.
    let tools = input.interlockTools;
    let unavailable: string | undefined;
    if (tools) {
      unavailable = await codexDynamicTools(input.command, input.signal);
      if (unavailable) tools = undefined;
    }
    let advertise = !!tools && !input.sessionId;
    if (tools && input.sessionId)
      // The resumed thread keeps the tools it started with; keep answering.
      unavailable =
        'Codex attaches dynamic tools only when a thread starts; calls from the resumed thread are still answered';
    const rpc = new JsonLinesProcess(
      input.command,
      ['app-server', '--listen', 'stdio://'],
      input.cwd,
      'json-rpc',
    );
    let turnId: string | undefined,
      threadId: string | undefined,
      finalText: string | undefined;
    const fileChanges = new Map<string, unknown>();
    let usage: ModelUsage[] | undefined,
      model = input.profile.model ?? '',
      provider = 'openai';
    let complete!: (value: any) => void;
    const completed = new Promise<any>((r) => {
      complete = r;
    });
    const abort = () => {
      if (threadId && turnId)
        void rpc
          .request('turn/interrupt', { threadId, turnId }, 2000)
          .catch(() => {});
      void rpc.close().catch(() => {});
    };
    input.signal.addEventListener('abort', abort, { once: true });
    rpc.onMessage = (message) => {
      const params = message.params ?? {};
      const foreign =
        (threadId && params.threadId && params.threadId !== threadId) ||
        (turnId &&
          (params.turnId ?? params.turn?.id) &&
          (params.turnId ?? params.turn?.id) !== turnId);
      if (foreign) {
        if (message.id !== undefined)
          rpc.send({
            id: message.id,
            error: {
              code: -32602,
              message: 'Request does not belong to this assignment',
            },
          });
        return;
      }
      if (
        message.method === 'item/started' ||
        message.method === 'item/completed'
      ) {
        const item = params.item;
        if (
          item?.type === 'agentMessage' &&
          message.method === 'item/completed'
        )
          input.onTranscript?.({
            kind: 'assistant',
            text: item.text ?? '',
            key: `assistant:${item.id}`,
          });
        const tool = [
          'commandExecution',
          'mcpToolCall',
          'dynamicToolCall',
          'fileChange',
          'webSearch',
        ].includes(item?.type);
        if (tool) {
          input.onTranscript?.({
            kind: 'tool_call',
            tool: item.tool ?? item.type,
            callId: item.id,
            key: `call:${item.id}`,
            text: transcriptText(
              item.command ?? item.arguments ?? item.changes ?? item.action,
            ),
          });
          if (message.method === 'item/completed')
            input.onTranscript?.({
              kind: 'tool_result',
              tool: item.tool ?? item.type,
              callId: item.id,
              key: `result:${item.id}`,
              text: transcriptText(
                item.aggregatedOutput ??
                  item.result ??
                  item.contentItems ?? {
                    status: item.status,
                    exitCode: item.exitCode,
                  },
              ),
            });
        }
      }
      const itemType = (params as { item?: { type?: unknown } }).item?.type;
      if (
        ['item/started', 'item/completed'].includes(message.method) &&
        itemType !== 'userMessage'
      )
        taskStarted = true;
      if (
        message.method === 'item/started' &&
        params.item?.type === 'fileChange'
      ) {
        if (fileChanges.size >= 20)
          fileChanges.delete(fileChanges.keys().next().value!);
        if (JSON.stringify(params.item.changes ?? null).length <= 16000)
          fileChanges.set(params.item.id, params.item.changes);
      }
      if (message.id !== undefined && message.method) {
        void (async () => {
          let result: unknown;
          if (message.method === 'item/tool/call' && tools) {
            const call = params as {
              tool?: unknown;
              arguments?: unknown;
              threadId?: unknown;
              turnId?: unknown;
            };
            // Only this session's thread and turn may use the attempt's tools;
            // anything else gets the error reply below.
            if (
              !threadId ||
              call.threadId !== threadId ||
              // A call can arrive before turn/start's reply names the turn.
              (call.turnId !== undefined &&
                turnId !== undefined &&
                call.turnId !== turnId)
            )
              throw new Error('Request does not belong to this assignment');
            // No approval: save_memory_note writes only to Interlock, and
            // call_workflow_tool runs the steps the workflow's author attached.
            taskStarted = true;
            input.onProgress(
              `Using ${tools.tools.find((t) => prefixedToolName(t.name) === call.tool)?.name ?? 'an Interlock tool'}`,
            );
            result = await dynamicToolResult(tools, call, input.signal);
          } else if (
            message.method === 'item/commandExecution/requestApproval' ||
            message.method === 'item/fileChange/requestApproval'
          ) {
            if (input.profile.permissions === 'read-only') {
              rpc.send({ id: message.id, result: { decision: 'decline' } });
              return;
            }
            const commandRequest = message.method.includes('commandExecution');
            const changes = fileChanges.get(params.itemId);
            if (
              params.grantRoot ||
              (commandRequest ? !params.command : !changes)
            ) {
              rpc.send({ id: message.id, result: { decision: 'decline' } });
              input.onProgress(
                'Declined an approval with missing action details or a broader write grant',
              );
              return;
            }
            const native = params as {
              command?: unknown;
              networkApprovalContext?: unknown;
            };
            const detail = commandRequest
              ? [
                  params.kind ? `Action: ${params.kind}` : '',
                  `Working directory: ${params.cwd ?? input.cwd}`,
                  params.environmentId
                    ? `Environment: ${params.environmentId}`
                    : '',
                  params.reason ?? '',
                  params.command,
                  params.networkApprovalContext
                    ? JSON.stringify(params.networkApprovalContext, null, 2)
                    : '',
                ]
                  .filter(Boolean)
                  .join('\n\n')
              : JSON.stringify({ reason: params.reason, changes }, null, 2);
            const answer = await input.request({
              kind: 'permission',
              title: message.method.includes('commandExecution')
                ? 'Codex requests a command'
                : 'Codex requests file changes',
              detail: String(detail),
              ...(commandRequest &&
              typeof native.command === 'string' &&
              !native.networkApprovalContext
                ? { commandLength: native.command.length }
                : {}),
              action: codexAction(params, changes, input.cwd),
            });
            result = { decision: answer.allow ? 'accept' : 'decline' };
          } else if (message.method === 'item/tool/requestUserInput') {
            if (params.questions?.some((q: any) => q.isSecret)) {
              rpc.send({ id: message.id, result: { answers: {} } });
              input.onProgress(
                'Declined a secret-input request; use native authentication outside this workflow',
              );
              return;
            }
            const answer = await input.request({
              kind: 'question',
              title: 'Codex needs your input',
              detail: '',
              questions: (params.questions ?? []).map((q: any) => ({
                id: q.id,
                allowOther: !!q.isOther,
                text: q.question,
                options: q.options?.map((o: any) => o.label),
              })),
            });
            result = {
              answers: Object.fromEntries(
                Object.entries(answer.answers ?? {}).map(([id, answers]) => [
                  id,
                  { answers },
                ]),
              ),
            };
          } else if (message.method === 'item/permissions/requestApproval') {
            // Additional sandbox grants require a separately designed scope UI. Never grant them implicitly.
            result = { permissions: {}, scope: 'turn' };
            input.onProgress(
              'Declined an unsupported additional-permissions request',
            );
          } else if (message.method === 'mcpServer/elicitation/request') {
            result = { action: 'decline', content: null };
            input.onProgress(
              'Declined an MCP elicitation that requires the native client',
            );
          } else {
            rpc.send({
              id: message.id,
              error: { code: -32601, message: 'Unsupported host request' },
            });
            return;
          }
          if (!input.signal.aborted) rpc.send({ id: message.id, result });
        })().catch(() => {
          if (!input.signal.aborted) {
            try {
              rpc.send({
                id: message.id,
                error: {
                  code: -32603,
                  message: 'Interlock could not answer this request',
                },
              });
            } catch {}
          }
        });
        return;
      }
      if (
        message.method === 'item/completed' &&
        params.item?.type === 'agentMessage'
      )
        finalText = params.item.text;
      if (
        message.method === 'item/started' &&
        !['agentMessage', 'reasoning', 'userMessage'].includes(
          params.item?.type,
        )
      )
        input.onProgress(`Using ${params.item?.type ?? 'tool'}`);
      if (
        message.method === 'thread/tokenUsage/updated' &&
        model &&
        params.tokenUsage?.total
      ) {
        const t = params.tokenUsage.total;
        usage = [
          {
            provider,
            model,
            inputTokens: t.inputTokens,
            outputTokens: t.outputTokens,
            cachedInputTokens: t.cachedInputTokens,
            reasoningOutputTokens: t.reasoningOutputTokens,
          },
        ];
        input.onUsage?.(usage);
      }
      if (message.method === 'turn/completed') complete(params.turn);
    };
    try {
      if (input.signal.aborted) throw new Error('Execution stopped');
      await rpc.request('initialize', {
        clientInfo: { name: 'interlock', title: 'Interlock', version: VERSION },
        // initialize is sent once per connection, so a later fallback cannot
        // turn this back off; the fallback thread carries no experimental fields.
        capabilities: { experimentalApi: !!tools },
      });
      rpc.send({ method: 'initialized' });
      const options = {
        cwd: input.cwd,
        approvalPolicy:
          input.profile.permissions === 'read-only' ||
          input.profile.permissions === 'full-access'
            ? 'never'
            : 'untrusted',
        approvalsReviewer: 'user',
        sandbox:
          input.profile.permissions === 'read-only'
            ? 'read-only'
            : input.profile.permissions === 'full-access'
              ? 'danger-full-access'
              : 'workspace-write',
        ...(input.profile.model ? { model: input.profile.model } : {}),
      };
      const begin = (extra: object) =>
        rpc.request(
          input.sessionId ? 'thread/resume' : 'thread/start',
          input.sessionId
            ? // Keep the native context, but don't transfer prior turns back to us.
              { threadId: input.sessionId, excludeTurns: true, ...options }
            : { ...options, ...extra },
        ) as Promise<{
          thread: { id: string };
          model: string;
          modelProvider?: string;
        }>;
      let thread;
      try {
        thread = await begin(
          advertise && tools ? { dynamicTools: dynamicToolSpecs(tools) } : {},
        );
      } catch (error) {
        // Only a rejection of the experimental field falls back; anything
        // else, such as an unknown model, surfaces as itself.
        if (
          !advertise ||
          !(error instanceof HarnessRequestError) ||
          !/dynamic|experimental/i.test(error.message)
        )
          throw error;
        unavailable = `Codex rejected dynamic tools: ${error.message.slice(0, 300)}`;
        tools = undefined;
        advertise = false;
        thread = await begin({});
      }
      if (input.interlockTools)
        input.onInterlockTools?.(
          advertise && tools
            ? { state: 'attached', tools: tools.tools.map((t) => t.name) }
            : {
                state: 'unavailable',
                tools: input.interlockTools.tools.map((t) => t.name),
                reason: unavailable ?? 'unknown',
              },
        );
      threadId = thread.thread.id;
      if (input.sessionId && threadId !== input.sessionId)
        throw new Error('Codex did not resume the required native session');
      model = thread.model;
      provider = thread.modelProvider ?? 'openai';
      input.onSession(threadId, model);
      const prompt = assignmentPrompt(
        input.work,
        resultFormat.instructions,
        Object.fromEntries(
          (advertise && tools ? tools.tools : []).map((t) => [
            t.name,
            prefixedToolName(t.name),
          ]),
        ),
      );
      input.onTranscript?.({ kind: 'user', text: prompt });
      const turn = await rpc.request('turn/start', {
        threadId,
        input: [{ type: 'text', text: prompt, text_elements: [] }],
        ...(input.profile.effort ? { effort: input.profile.effort } : {}),
        outputSchema: resultFormat.schema,
      });
      turnId = turn.turn.id;
      input.onMessageChannel?.(async (message) => {
        if (!threadId || !turnId || input.signal.aborted)
          throw new Error('Codex turn is not active');
        await rpc.request(
          'turn/steer',
          {
            threadId,
            expectedTurnId: turnId,
            input: [{ type: 'text', text: message, text_elements: [] }],
          },
          10000,
        );
      });
      const finished = await Promise.race([completed, rpc.ended()]);
      // A turn that completed before a stop keeps its result; the host decides.
      if (
        input.signal.aborted &&
        (finished as { status?: string } | undefined)?.status !== 'completed'
      )
        throw new Error('Execution stopped');
      if (finished.id !== turnId)
        throw new Error('Codex completed an unexpected native turn');
      if (finished.status !== 'completed') {
        const turnError = (
          finished as {
            error?: { message?: string; codexErrorInfo?: string };
          }
        ).error;
        if (!taskStarted && turnError?.codexErrorInfo === 'unauthorized')
          throw new HarnessAuthError(
            turnError.message ?? 'Codex authentication failed (unauthorized)',
          );
        throw new HarnessResultError(
          turnError?.message ?? `Codex turn ${String(finished.status)}`,
        );
      }
      if (!finalText)
        throw new HarnessResultError(
          'Codex completed without a structured assignment result',
        );
      let envelope;
      try {
        envelope = JSON.parse(finalText);
      } catch {
        throw new HarnessResultError('Codex returned invalid result JSON');
      }
      if (!envelope || !Object.hasOwn(envelope, 'result'))
        throw new HarnessResultError(
          'Codex returned an invalid result envelope',
        );
      return { output: resultFormat.decode(envelope.result), usage };
    } catch (error) {
      if (error instanceof HarnessAuthError) throw error;
      if (!taskStarted && isAuthFailure(error))
        throw new HarnessAuthError(
          error instanceof Error ? error.message : String(error),
        );
      if (
        !taskStarted &&
        (error instanceof HarnessRequestError ||
          error instanceof HarnessResultError) &&
        isModelRefusal(error)
      )
        throw new HarnessModelError(
          error instanceof Error ? error.message : String(error),
        );
      throw error;
    } finally {
      input.onMessageChannel?.(undefined);
      input.signal.removeEventListener('abort', abort);
      await rpc.close();
    }
  },
};
