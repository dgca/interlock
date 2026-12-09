import { spawn } from 'node:child_process';
import {
  jsonSchema,
  type EnvironmentMode,
  type Json,
  type WorkflowNode,
} from '@interlock/core';
import { parseScriptRetryRequest, withScriptOutcome } from './scriptRetry.js';

type ScriptLanguage = Extract<WorkflowNode, { kind: 'script' }>['language'];

export function javascriptRunner(command: string) {
  const source = `(async function(input, require) {\n${command}\n})`;
  return `
const input = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
// Electron needs this variable to start as Node; keep it from Script code and its children.
if (process.versions.electron) delete process.env.ELECTRON_RUN_AS_NODE;
console.log = console.info = console.debug = console.error;
const { Script, constants } = require('node:vm');
const execute = new Script(${JSON.stringify(source)}, {
  filename: 'script.js',
  lineOffset: -1,
  importModuleDynamically: constants.USE_MAIN_CONTEXT_DEFAULT_LOADER,
}).runInThisContext();
execute(input, require)
  .then(output => {
    const json = JSON.stringify(output);
    if (json === undefined) throw new Error('JavaScript must return a JSON value');
    process.stdout.write(json);
  })
  .catch(error => { console.error(error); process.exitCode = 1; });
`;
}

interface EnvironmentPolicy {
  environmentMode?: EnvironmentMode;
  environmentPassthrough?: string[];
}
const minimalName = /^(?:PATH|HOME|LANG|LANGUAGE|LC_\w+|INTERLOCK_\w*)$/;

/**
 * Server environment a Script or custom executor process starts from. Minimal
 * mode filters only the server environment; a runtime-supplied environment,
 * such as a local Git trial's hardened one, is already clean and kept intact.
 */
export function baseEnvironment(
  policy: EnvironmentPolicy,
  supplied?: NodeJS.ProcessEnv,
  enforceMinimal = false,
): NodeJS.ProcessEnv {
  if (supplied) return { ...supplied };
  if (!enforceMinimal && policy.environmentMode !== 'minimal')
    return { ...process.env };
  const passthrough = new Set(policy.environmentPassthrough);
  return Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => minimalName.test(name) || passthrough.has(name),
    ),
  );
}

/**
 * Server variables withheld in minimal mode that a failed process's source or
 * error output mentions. Only names are reported, never values.
 */
export function withheldEnvironmentNames(
  policy: EnvironmentPolicy,
  texts: string[],
  explicit: string[],
  supplied?: NodeJS.ProcessEnv,
  enforceMinimal = false,
) {
  if ((!enforceMinimal && policy.environmentMode !== 'minimal') || supplied)
    return [];
  const delivered = baseEnvironment(policy, undefined, enforceMinimal);
  const text = texts.join('\n');
  return Object.keys(process.env)
    .filter(
      (name) =>
        /^[A-Za-z_]\w+$/.test(name) &&
        !(name in delivered) &&
        !explicit.includes(name) &&
        new RegExp(`(?<!\\w)${name}(?!\\w)`).test(text),
    )
    .sort();
}

/** Appends the withheld variables and their fix to a failed Script's error. */
export function scriptFailure(
  operation: EnvironmentPolicy & {
    kind: string;
    command?: string;
    environment?: { name: string }[];
  },
  error: string,
  supplied?: NodeJS.ProcessEnv,
  enforceMinimal = false,
) {
  if (operation.kind !== 'script') return error;
  const names = withheldEnvironmentNames(
    operation,
    [operation.command ?? '', error],
    (operation.environment ?? []).map((entry) => entry.name),
    supplied,
    enforceMinimal,
  );
  if (!names.length) return error;
  const target = names.length > 1 ? 'these names' : 'it';
  return enforceMinimal
    ? `${error} Minimal environment mode is enforced by operator config and did not pass ${names.join(', ')} from the server environment. Add ${target} to the Script's environmentPassthrough list or bind a saved variable.`
    : `${error} Minimal environment mode did not pass ${names.join(', ')} from the server environment. Add ${target} to the Script's environmentPassthrough list, bind a saved variable, or set environmentMode to inherit.`;
}

/**
 * Environment for spawning process.execPath as Node. Inside Electron that
 * binary runs as headless Node only with ELECTRON_RUN_AS_NODE, so it is added
 * there and nowhere else.
 */
export function nodeRuntimeEnv(
  env: NodeJS.ProcessEnv | undefined = process.env,
): NodeJS.ProcessEnv {
  const base = env ?? process.env;
  return process.versions.electron || process.env.ELECTRON_RUN_AS_NODE
    ? { ...base, ELECTRON_RUN_AS_NODE: '1' }
    : { ...base };
}

/** Scripts read JSON on stdin and return JSON on stdout. Automatic retry is opt-in per node. */
export function executeScript(
  command: string,
  input: Json,
  timeoutMs: number,
  cwd: string,
  signal?: AbortSignal,
  language: ScriptLanguage = 'bash',
  env?: NodeJS.ProcessEnv,
  sanitizeError?: (text: string) => string,
): Promise<Json> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const child = spawn(
      language === 'javascript' ? process.execPath : '/bin/bash',
      language === 'javascript'
        ? ['--input-type=commonjs', '-e', javascriptRunner(command)]
        : ['-c', command],
      {
        cwd,
        env: language === 'javascript' ? nodeRuntimeEnv(env) : env,
        stdio: ['pipe', 'pipe', 'pipe'],
        detached: true,
      },
    );
    let stdout = '',
      stderr = '',
      failure: string | undefined,
      failureKind: 'aborted' | 'timeout' | 'output-limit' | undefined;
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    const kill = () => {
      if (child.pid) {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {
          /* Process already exited. */
        }
      }
    };
    const abort = () => {
      failure = 'Script cancelled';
      failureKind = 'aborted';
      kill();
    };
    signal?.addEventListener('abort', abort, { once: true });
    const timeout = setTimeout(() => {
      failure = `Script exceeded ${timeoutMs}ms`;
      failureKind = 'timeout';
      kill();
    }, timeoutMs);
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      if (stdout.length > 1024 * 1024) {
        failure = 'Script output exceeded 1 MiB';
        failureKind = 'output-limit';
        kill();
      }
    });
    child.stderr.on('data', (chunk) => {
      if (sanitizeError) {
        stderr += chunk;
        if (stderr.length > 1024 * 1024) {
          failure = 'Script error output exceeded 1 MiB';
          failureKind = 'output-limit';
          kill();
        }
      } else stderr = (stderr + chunk).slice(-8192);
    });
    child.stdin.on('error', () => {
      /* Early process exits are reported by close. */
    });
    child.on('error', (error) => {
      clearTimeout(timeout);
      reject(
        withScriptOutcome(error, {
          kind: 'spawn',
          code: (error as NodeJS.ErrnoException).code,
        }),
      );
    });
    child.on('close', (code, closedSignal) => {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', abort);
      if (failure)
        return reject(
          withScriptOutcome(
            new Error(failure),
            failureKind === 'aborted'
              ? { kind: 'aborted' }
              : failureKind === 'output-limit'
                ? { kind: 'output-limit' }
                : { kind: 'timeout' },
          ),
        );
      if (code !== 0) {
        // Redact before truncating, so a cut can never expose part of a Secret.
        const excerpt = (text: string) =>
          (sanitizeError ? sanitizeError(text) : text).slice(-8192);
        const message = `Script exited ${code}: ${excerpt(stderr)}`;
        return reject(
          withScriptOutcome(
            new Error(message),
            code === null
              ? {
                  kind: 'signal',
                  exitCode: code,
                  signal: closedSignal,
                  stdout: excerpt(stdout),
                  stderr: excerpt(stderr),
                }
              : {
                  kind: 'exit',
                  exitCode: code,
                  stdout: excerpt(stdout),
                  stderr: excerpt(stderr),
                  retryRequest: parseScriptRetryRequest(stdout, stderr),
                },
          ),
        );
      }
      try {
        resolve(jsonSchema.parse(JSON.parse(stdout)));
      } catch {
        reject(
          withScriptOutcome(
            new Error('Script stdout must contain one JSON value'),
            {
              kind: 'invalid-json',
            },
          ),
        );
      }
    });
    child.stdin.end(JSON.stringify(input));
  });
}
