import { parseArgs } from 'node:util';
import type { createClient } from '@interlock/client';
import { runnerHarnessSchema, type RunnerHarness } from '@interlock/core';

const runnerUsage =
  'Usage: interlock runner <pair <url> [--name NAME] [--root PATH] [--harness claude-code|codex|pi] [--config PATH] | start [--config PATH] | pending | approve <code> [--profile ID] [--name NAME] [--harness claude-code|codex|pi] | deny <code>>. Only the runner operator can opt into sharedRunFolders in the private config.';

function parseHarnessOption(
  value: string | undefined,
): RunnerHarness | undefined {
  if (value === undefined) return undefined;
  const parsed = runnerHarnessSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error(
      `Invalid --harness "${value}". Choose claude-code, codex, or pi.`,
    );
  }
  return parsed.data;
}

export type RunnerLocalCommand =
  | {
      action: 'pair';
      url: string;
      name?: string;
      root?: string;
      harness?: RunnerHarness;
      configPath?: string;
    }
  | {
      action: 'start';
      configPath?: string;
    };

/** Parse local remote-runner daemon subcommands (`pair` and `start`). */
export function parseRunnerLocalArgs(args: string[]): RunnerLocalCommand {
  const [action, ...rest] = args;
  if (action === 'pair') {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        name: { type: 'string' },
        root: { type: 'string' },
        harness: { type: 'string' },
        config: { type: 'string' },
      },
    });
    if (positionals.length !== 1 || !positionals[0].trim()) {
      throw new Error(
        'Usage: interlock runner pair <url> [--name NAME] [--root PATH] [--harness claude-code|codex|pi] [--config PATH]',
      );
    }
    if (values.root !== undefined && !values.root.trim()) {
      throw new Error('--root must not be empty.');
    }
    if (values.config !== undefined && !values.config.trim()) {
      throw new Error('--config must not be empty.');
    }
    return {
      action: 'pair',
      url: positionals[0].trim(),
      name: values.name,
      root: values.root?.trim(),
      harness: parseHarnessOption(values.harness),
      configPath: values.config?.trim(),
    };
  }
  if (action === 'start') {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        config: { type: 'string' },
      },
    });
    if (positionals.length !== 0) {
      throw new Error('Usage: interlock runner start [--config PATH]');
    }
    if (values.config !== undefined && !values.config.trim()) {
      throw new Error('--config must not be empty.');
    }
    return {
      action: 'start',
      configPath: values.config?.trim(),
    };
  }
  throw new Error(runnerUsage);
}

/** Admin remote-runner pairing commands (`pending`, `approve`, `deny`). */
export async function runRunnerAdminCommand(
  client: ReturnType<typeof createClient>,
  args: string[],
) {
  const [action, ...rest] = args;
  if (action === 'pending') {
    if (rest.length !== 0) {
      throw new Error('Usage: interlock runner pending');
    }
    return await client.runners.pending.query();
  }
  if (action === 'approve') {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        profile: { type: 'string' },
        name: { type: 'string' },
        harness: { type: 'string' },
      },
    });
    if (positionals.length !== 1 || !positionals[0].trim()) {
      throw new Error(
        'Usage: interlock runner approve <code> [--profile ID] [--name NAME] [--harness claude-code|codex|pi]',
      );
    }
    const runnerHarness = parseHarnessOption(values.harness);
    return await client.runners.approve.mutate({
      code: positionals[0].trim(),
      ...(values.profile ? { profileId: values.profile } : {}),
      ...(values.name ? { name: values.name } : {}),
      ...(runnerHarness ? { runnerHarness } : {}),
    });
  }
  if (action === 'deny') {
    if (rest.length !== 1 || !rest[0].trim()) {
      throw new Error('Usage: interlock runner deny <code>');
    }
    return await client.runners.deny.mutate({ code: rest[0].trim() });
  }
  throw new Error(runnerUsage);
}
