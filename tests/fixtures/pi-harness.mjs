#!/usr/bin/env node
// Exercise the real generated permission extension, without a provider or tool execution.
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
if (process.argv.includes('--version')) {
  console.log('pi fixture 1.1.0');
  process.exit(0);
}
const flag = (name) => process.argv[process.argv.indexOf(name) + 1];
const send = (value) => process.stdout.write(JSON.stringify(value) + '\n');
const commands = [],
  tools = [],
  handlers = {},
  answers = new Map();
if (process.argv.includes('--extension')) {
  const extension = await import(pathToFileURL(flag('--extension')).href);
  extension.default({
    registerCommand: (name) => commands.push({ name, source: 'extension' }),
    registerTool: (tool) => tools.push(tool),
    getAllTools: () =>
      tools.map((tool) => ({
        name: tool.name,
        sourceInfo: { path: flag('--extension') },
      })),
    on: (name, handler) => {
      handlers[name] = handler;
    },
  });
} else if (
  !process.argv.includes('--no-session') ||
  !process.argv.includes('--no-mcp')
) {
  throw Error('Discovery must be ephemeral and disable MCP');
}
const sessionId = flag(
  process.argv.includes('--session') ? '--session' : '--session-id',
);
let model = { provider: 'fixture', id: 'model', name: 'Fixture Model' },
  thinkingLevel = 'off';
let awaitingSteer = false;
const response = (message, data) =>
  send({
    type: 'response',
    id: message.id,
    command: message.type,
    success: true,
    data,
  });
async function run(message) {
  if (message.type === 'extension_ui_response') {
    answers.get(message.id)?.(message);
    return;
  }
  if (message.type === 'get_available_models')
    response(message, {
      models: [{ provider: 'fixture', id: 'model', name: 'Fixture Model' }],
    });
  else if (message.type === 'get_available_thinking_levels')
    response(message, { levels: ['off', 'low', 'high'] });
  else if (message.type === 'get_commands') response(message, { commands });
  else if (message.type === 'get_state')
    response(message, { sessionId, model, thinkingLevel });
  else if (message.type === 'set_model') {
    model = { provider: message.provider, id: message.modelId };
    response(message, model);
  } else if (message.type === 'set_thinking_level') {
    thinkingLevel = message.level;
    response(message);
  } else if (message.type === 'prompt') {
    if (!handlers.tool_call) throw Error('Discovery sent an assignment');
    if (!message.message.includes('Result envelope schema:'))
      throw Error('Missing result schema');
    response(message, { disposition: 'started' });
    if (message.message.includes('LARGE_TOOL_EVENT'))
      send({
        type: 'tool_execution_end',
        toolName: 'read',
        result: { content: [{ type: 'text', text: 'é'.repeat(1500000) }] },
      });
    if (message.message.includes('MALFORMED_MODEL_EVENT')) {
      process.stdout.write('model_not_found\n');
      return;
    }
    if (message.message.includes('AUTH_FAILED')) {
      send({
        type: 'message_end',
        message: {
          role: 'assistant',
          stopReason: 'error',
          errorMessage: '401 Unauthorized: No API key found for anthropic',
          content: [],
        },
      });
      send({ type: 'agent_settled', aborted: false });
      return;
    }
    if (message.message.includes('MODEL_REFUSAL')) {
      if (message.message.includes('LATE_MODEL_REFUSAL'))
        send({ type: 'tool_execution_start', toolName: 'write' });
      send({
        type: 'message_end',
        message: {
          role: 'assistant',
          stopReason: 'error',
          errorMessage: 'OpenAI API error (400): {"code":"model_not_found"}',
          content: [],
        },
      });
      send({ type: 'agent_settled', aborted: false });
      return;
    }
    if (message.message.includes('TRANSCRIPT_STEER')) {
      awaitingSteer = true;
      send({
        type: 'tool_execution_start',
        toolName: 'bash',
        toolCallId: 'checks',
        args: { command: 'pnpm test' },
      });
      return;
    }
    if (message.message.includes('INTERLOCK_TOOLS')) {
      // Call Interlock's registered tool the way Pi would: gate, then execute.
      const own = tools.find(
        (tool) => tool.name === 'interlock_save_memory_note',
      );
      const args = { content: 'Fixture note' };
      if (
        !own ||
        (await handlers.tool_call(
          { toolName: own.name, input: args },
          { hasUI: false },
        ))
      )
        throw Error('Interlock tool missing or gated');
      const output = await own.execute('own', args, undefined, undefined, {
        hasUI: true,
        ui: {
          editor: (title, prefill) =>
            new Promise((resolve) => {
              answers.set('own', (answer) => resolve(answer.value));
              send({
                type: 'extension_ui_request',
                id: 'own',
                method: 'editor',
                title,
                prefill,
              });
            }),
        },
      });
      send({
        type: 'message_end',
        message: {
          role: 'assistant',
          stopReason: 'stop',
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                result: {
                  ok: true,
                  tool: output.content[0].text,
                  leak:
                    'INTERLOCK_TOOL_TOKEN' in process.env ||
                    Object.values(process.env).some((v) =>
                      v?.includes('claim-token'),
                    ),
                },
              }),
            },
          ],
        },
      });
      send({ type: 'agent_settled', aborted: false });
      return;
    }
    const blocked = await handlers.tool_call(
      { toolName: 'bash', input: { command: 'test command' } },
      {
        hasUI: true,
        ui: {
          confirm: (title, detail) =>
            new Promise((resolve) => {
              answers.set('permission', (answer) => resolve(answer.confirmed));
              send({
                type: 'extension_ui_request',
                id: 'permission',
                method: 'confirm',
                title,
                message: detail,
              });
            }),
        },
      },
    );
    if (message.message.includes('WAIT_FOREVER')) return;
    if (message.message.includes('QUESTION')) {
      const answer = await new Promise((resolve) => {
        answers.set('question', resolve);
        send({
          type: 'extension_ui_request',
          id: 'question',
          method: 'select',
          title: 'Pick one',
          options: ['One', 'Two'],
        });
      });
      if (answer.value !== 'Two') throw Error('Question answer lost');
    }
    const assistant = (text, stopReason = 'stop') =>
      send({
        type: 'message_end',
        message: {
          role: 'assistant',
          provider: model.provider,
          model: model.id,
          stopReason,
          content: [{ type: 'text', text }],
          usage: {
            input: 10,
            output: 4,
            cacheRead: 2,
            cacheWrite: 1,
            reasoning: 1,
            cost: { total: 0.00004 },
          },
        },
      });
    assistant('Retrying', 'error');
    send({ type: 'agent_end', willRetry: true });
    // Never accept the intermediate agent_end as completion.
    await new Promise((resolve) => setTimeout(resolve, 20));
    assistant(
      message.message.includes('BAD_JSON')
        ? 'invalid'
        : JSON.stringify({ result: { ok: !blocked?.block } }),
      message.message.includes('PROVIDER_ERROR') ? 'error' : 'stop',
    );
    send({ type: 'agent_settled', aborted: false });
  } else if (message.type === 'steer' && awaitingSteer) {
    awaitingSteer = false;
    response(message, { disposition: 'queued' });
    send({
      type: 'tool_execution_end',
      toolName: 'bash',
      toolCallId: 'checks',
      result: { content: [{ type: 'text', text: 'Checks passed' }] },
    });
    send({
      type: 'message_end',
      message: {
        id: 'answer',
        role: 'assistant',
        provider: model.provider,
        model: model.id,
        stopReason: 'stop',
        content: [
          { type: 'text', text: JSON.stringify({ result: { ok: true } }) },
        ],
      },
    });
    send({ type: 'agent_settled', aborted: false });
  } else
    send({
      type: 'response',
      id: message.id,
      command: message.type,
      success: false,
      error: 'Unknown command',
    });
}
for await (const line of createInterface({ input: process.stdin })) {
  void run(JSON.parse(line));
}
